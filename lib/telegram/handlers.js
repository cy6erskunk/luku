/**
 * Update routing for the Telegram bot.
 *
 * Authentication happened before we got here: the webhook route verified
 * Telegram's secret token, so `from.id` is asserted by Telegram rather than by
 * the sender. Everything below treats it as a lookup key and scopes each query
 * by the Luku user it resolves to.
 */
import * as Sentry from "@sentry/nextjs";
import { getDb } from "../db.js";
import { AGAIN_DELAY_MINUTES } from "../srs.js";
import { countComingDue, countDueWords, getWord, gradeWord, isValidGrade, nextDueWord } from "../reviews.js";
import { answerCallbackQuery, editMessageText, isUneditableError, sendMessage } from "./api.js";
import {
  ACTION_GRADE,
  ACTION_LATER,
  ACTION_REVIEW,
  ACTION_SHOW,
  ACTION_STOP,
  parseCallback,
  verifyCard,
} from "./callback.js";
import {
  claimCodeAndLink,
  deleteLinkByTelegramId,
  getLinkByTelegramId,
  isValidReminderHour,
  isValidTimezone,
  touchLink,
  updateLinkSettings,
} from "./link.js";
import {
  allCaughtUp,
  cardBack,
  cardFront,
  DEFAULT_TIMEZONE,
  dueSummary,
  escapeHtml,
  formatHour,
  receipt,
  sessionComplete,
  sessionStopped,
  settings,
} from "./render.js";

/**
 * The deployment's public address, or null when APP_URL is unset. There is no
 * fallback domain: a guessed one would send readers to whoever owns it.
 */
export function appUrl() {
  return process.env.APP_URL || null;
}

/** "Open <url>" when the address is known, otherwise a plain "Open the app". */
function openApp() {
  const url = appUrl();
  return url ? `Open ${url}` : "Open the app";
}

/** Splits "/start@LukuBot payload" into its command and argument. */
export function parseCommand(text) {
  if (typeof text !== "string") return { command: null, arg: null };
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return { command: null, arg: null };

  const [head, ...rest] = trimmed.split(/\s+/);
  const command = head.split("@")[0].toLowerCase();
  return { command, arg: rest.join(" ") || null };
}

const HELP_LINES = [
  "Luku — Finnish vocabulary review",
  "",
  "/review — start a review session",
  "/due — how many words are waiting",
  "/pause — stop daily reminders",
  "/resume — start them again",
  "/settings — your reminder schedule",
  "/settime 21 — reminder hour, your local time",
  "/settz Europe/Helsinki — set your timezone",
  "/disconnect — unlink this chat from your Luku account",
  "/help — this message",
];

export function helpText() {
  return HELP_LINES.join("\n");
}

export function connectPrompt() {
  return [
    "This chat isn't connected to a Luku account yet.",
    "",
    `${openApp()}, sign in, and tap the Telegram button to connect.`,
  ].join("\n");
}

/** Postgres unique_violation — the Luku account is already linked elsewhere. */
function isUniqueViolation(e) {
  return e?.code === "23505" || /duplicate key|unique constraint/i.test(e?.message ?? "");
}

async function accountEmail(sql, userId) {
  try {
    const rows = await sql`SELECT email FROM neon_auth.users_sync WHERE id = ${userId}`;
    return rows[0]?.email ?? null;
  } catch {
    // The confirmation is nicer with an email but must not fail without one.
    return null;
  }
}

async function handleLinkCommand(sql, { chatId, telegramUserId, username, code }) {
  let link;
  try {
    link = await claimCodeAndLink(sql, { code, telegramUserId, chatId, username });
  } catch (e) {
    if (isUniqueViolation(e)) {
      // The statement rolled back as a unit, so the code is still unspent and
      // "try again" below is genuinely actionable.
      return sendMessage(
        chatId,
        "That Luku account is already connected to a different Telegram account. Send /disconnect from that chat first, then try again."
      );
    }
    throw e;
  }

  if (!link) {
    return sendMessage(
      chatId,
      `That connection link has expired or was already used.\n\n${openApp()} and tap Connect Telegram again.`
    );
  }

  const email = await accountEmail(sql, link.user_id);

  // State the schedule now, while the user is paying attention: the defaults are
  // 09:00 Europe/Helsinki, and this is the cheapest moment to notice that is wrong.
  const schedule = link ? settings(link).text : null;

  const confirmation = [`✅ Connected${email ? ` to ${escapeHtml(email)}` : ""}.`];
  if (schedule) confirmation.push("", schedule);
  confirmation.push("", "Send /review to start a session now, or /help for everything else.");

  return sendMessage(chatId, confirmation.join("\n"), { parse_mode: "HTML" });
}

/**
 * Sends the next due card, or a closing message when the queue is empty.
 * The queue is derived from SQL each turn rather than stored: grading pushes a
 * card out of the due set on its own — a pass at least a day, Again
 * AGAIN_DELAY_MINUTES — so a failed card comes round again only once that
 * delay has passed and any other due cards have been answered.
 */
async function sendNextCard(sql, chatId, link, { justGraded = false } = {}) {
  const userId = link.user_id;
  const word = await nextDueWord(sql, userId);
  if (!word) {
    // A finished session ends with the schedule, so "nothing else today" also
    // says when the bot will come back — and with what is still coming today,
    // failed cards and scheduled ones alike, which would otherwise make that a
    // lie.
    if (!justGraded) {
      const done = allCaughtUp(await countWords(sql, userId));
      return sendMessage(chatId, done.text, done);
    }

    let coming;
    try {
      coming = await countComingDue(sql, userId, { againMinutes: AGAIN_DELAY_MINUTES, timezone: zoneOf(link) });
    } catch (e) {
      // The grade has landed, and a session that ends in silence reads as a
      // stuck bot. Close it without the counts, then rethrow so the webhook
      // reports the cause to Sentry — a zone Node knows and Postgres does not
      // is the likeliest one.
      await sendMessage(chatId, "🎉 Session complete.");
      throw e;
    }
    const done = sessionComplete(link, coming);
    return sendMessage(chatId, done.text, done);
  }

  const remaining = (await countDueWords(sql, userId)) - 1;
  const card = cardFront(chatId, word, { remaining });
  return sendMessage(chatId, card.text, card);
}

/** The link's zone, or the default when a stored one is unusable — Postgres
 *  would throw on it, and the closing message is not worth losing over that. */
function zoneOf(link) {
  return isValidTimezone(link.timezone) ? link.timezone : DEFAULT_TIMEZONE;
}

async function countWords(sql, userId) {
  const rows = await sql`SELECT count(*)::int AS count FROM words WHERE user_id = ${userId}`;
  return rows[0]?.count ?? 0;
}

async function handleShow(sql, { chatId, messageId, link, wordId, sig, callbackId }) {
  const word = await getWord(sql, link.user_id, wordId);
  if (!word || !verifyCard(sig, chatId, word)) {
    return answerCallbackQuery(callbackId, "This card has moved on.");
  }

  const back = cardBack(chatId, word);
  await editMessageText(chatId, messageId, back.text, back);
  return answerCallbackQuery(callbackId);
}

async function handleGrade(sql, { chatId, messageId, link, wordId, grade, sig, callbackId }) {
  if (!isValidGrade(grade)) return answerCallbackQuery(callbackId, "Unknown grade.");

  const word = await getWord(sql, link.user_id, wordId);
  // The signature covers the card's current schedule, so a replayed retry or a
  // tap on an older message fails here rather than grading the card twice.
  if (!word || !verifyCard(sig, chatId, word)) {
    return answerCallbackQuery(callbackId, "This card has moved on.");
  }

  // The same next_review_at the signature covers, so a retry that slips past
  // the check above still cannot apply the grade a second time.
  const updated = await gradeWord(sql, link.user_id, wordId, grade, {
    expectedNextReviewAt: word.next_review_at,
    onLogError: (e) => Sentry.captureException(e),
  });
  if (!updated) return answerCallbackQuery(callbackId, "This card has moved on.");

  const done = receipt(updated, grade);
  await editMessageText(chatId, messageId, done.text, done);
  await answerCallbackQuery(callbackId);

  return sendNextCard(sql, chatId, link, { justGraded: true });
}

/**
 * Ends the session in place: the card's own message becomes the summary, which
 * is what clears the word the user was looking at along with its buttons. A
 * toast alone left the card sitting there looking live.
 */
async function handleStop(sql, { chatId, messageId, link, callbackId, later = false }) {
  await answerCallbackQuery(callbackId);

  const due = await countDueWords(sql, link.user_id);
  const summary = sessionStopped(link, { due, later });

  try {
    await editMessageText(chatId, messageId, summary.text, summary);
  } catch (e) {
    // A card past its edit window is the one failure a fresh message fixes, and
    // a stop that reports nothing is the bug being fixed here. Everything else —
    // a blocked chat, a rate limit — would fail the same way twice, so it goes
    // to Sentry instead of costing a second call.
    if (!isUneditableError(e)) throw e;
    await sendMessage(chatId, summary.text, summary);
  }
}

async function handleCallback(query) {
  const chatId = query.message?.chat?.id;
  const telegramUserId = query.from?.id;
  if (!chatId || !telegramUserId) return;

  const parsed = parseCallback(query.data);
  if (!parsed) return answerCallbackQuery(query.id);

  const sql = getDb();
  const link = await getLinkByTelegramId(sql, telegramUserId);
  if (!link) {
    await answerCallbackQuery(query.id);
    return sendMessage(chatId, connectPrompt());
  }

  const common = { chatId, messageId: query.message.message_id, link, callbackId: query.id };

  switch (parsed.action) {
    case ACTION_SHOW:
      return handleShow(sql, { ...common, wordId: parsed.wordId, sig: parsed.sig });
    case ACTION_GRADE:
      return handleGrade(sql, { ...common, wordId: parsed.wordId, grade: parsed.grade, sig: parsed.sig });
    case ACTION_REVIEW:
      await answerCallbackQuery(query.id);
      return sendNextCard(sql, chatId, link);
    case ACTION_STOP:
      return handleStop(sql, common);
    case ACTION_LATER:
      return handleStop(sql, { ...common, later: true });
    default:
      return answerCallbackQuery(query.id);
  }
}

async function handleMessage(message) {
  // Group chats would let one member review another's vocabulary; private only.
  if (message.chat?.type !== "private") return;
  const chatId = message.chat.id;
  const telegramUserId = message.from?.id;
  if (!telegramUserId) return;

  const { command, arg } = parseCommand(message.text);

  // Answered before any database access, which makes /help a clean isolation
  // test: it exercises the webhook secret, the bot token and sendMessage and
  // nothing else. getDb() would throw here on a missing DATABASE_URL.
  if (command === "/help") return sendMessage(chatId, helpText());

  const sql = getDb();

  // Linking is the one thing that works without an existing link.
  if ((command === "/start" || command === "/link") && arg) {
    return handleLinkCommand(sql, { chatId, telegramUserId, username: message.from.username, code: arg });
  }

  const link = await getLinkByTelegramId(sql, telegramUserId);
  if (!link) return sendMessage(chatId, connectPrompt());

  await touchLink(sql, telegramUserId);

  switch (command) {
    case "/start":
      return sendMessage(chatId, "You're already connected. Send /review to start a session, or /help to see everything.");

    case "/settings": {
      // No extra query: `link` already carries every field this renders.
      const current = settings(link);
      return sendMessage(chatId, current.text, current);
    }

    case "/review":
      return sendNextCard(sql, chatId, link);

    case "/due": {
      const summary = dueSummary(await countDueWords(sql, link.user_id));
      return sendMessage(chatId, summary.text, summary);
    }

    case "/pause":
      await updateLinkSettings(sql, telegramUserId, { remindersEnabled: false });
      return sendMessage(chatId, "Daily reminders paused. Send /resume to turn them back on.");

    case "/resume":
      await updateLinkSettings(sql, telegramUserId, { remindersEnabled: true });
      return sendMessage(chatId, `Daily reminders on, at ${formatHour(link.reminder_hour)} ${link.timezone} time.`);

    case "/settime": {
      // Number(null) and Number("") are both 0, a valid hour — so a bare
      // /settime would otherwise silently schedule midnight.
      const hour = arg === null ? NaN : Number(arg);
      if (!isValidReminderHour(hour)) {
        return sendMessage(chatId, "Give me an hour from 0 to 23 — for example /settime 21.");
      }
      await updateLinkSettings(sql, telegramUserId, { reminderHour: hour, remindersEnabled: true });
      return sendMessage(chatId, `I'll remind you at ${formatHour(hour)} ${link.timezone} time.`);
    }

    case "/settz": {
      if (!isValidTimezone(arg)) {
        return sendMessage(chatId, "I don't know that timezone. Use an IANA name, for example /settz Europe/Helsinki.");
      }
      await updateLinkSettings(sql, telegramUserId, { timezone: arg });
      return sendMessage(chatId, `Timezone set to ${arg}. Reminders at ${formatHour(link.reminder_hour)} local time.`);
    }

    case "/disconnect":
      await deleteLinkByTelegramId(sql, telegramUserId);
      return sendMessage(chatId, "Disconnected. Your words are untouched — reconnect any time from the Luku app.");

    default:
      return sendMessage(chatId, "Unknown command. Try /help.");
  }
}

export async function handleUpdate(update) {
  if (update?.message) return handleMessage(update.message);
  if (update?.callback_query) return handleCallback(update.callback_query);
  return null;
}
