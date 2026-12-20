"use client";
import { useState, useCallback, useEffect, useRef } from "react";
import { authClient } from "./lib/authClient.js";
import { SKIP_KEY, SERVER_KEY, hasApiKey, tokenize, sentenceOf, findExistingWord, savedWordEntry, isDue, shuffle } from "./lib/utils.js";
import { translateWord, suggestExample } from "./lib/api.js";
import { reportClientError } from "./lib/report.js";
import { resetTesseractWorker } from "./lib/ocr.js";
import { reverseOffer, reverseUnlocked, pickReversePass, pickReversePractice } from "./lib/reverse.js";
import SignIn from "./components/SignIn.jsx";
import ApiKeyScreen from "./components/ApiKeyScreen.jsx";
import WordList from "./components/WordList.jsx";
import TelegramConnect from "./components/TelegramConnect.jsx";
import McpConnect from "./components/McpConnect.jsx";
import RemindersPanel from "./components/RemindersPanel.jsx";
import ReminderNudge from "./components/ReminderNudge.jsx";
import BrandMark from "./components/BrandMark.jsx";
import { headerBar } from "./lib/styles.js";
import LoadingSkeleton from "./components/LoadingSkeleton.jsx";
import Notice from "./components/Notice.jsx";
import HeaderMenu from "./components/HeaderMenu.jsx";
import ScanStage from "./components/ScanStage.jsx";
import ReadStage from "./components/ReadStage.jsx";
import ReviewStage from "./components/ReviewStage.jsx";
import { useApiKey } from "./hooks/useApiKey.js";
import { useServerKey } from "./hooks/useServerKey.js";
import { useSession } from "./hooks/useSession.js";
import { useWords } from "./hooks/useWords.js";
import { useReview } from "./hooks/useReview.js";
import { useImageProcessing } from "./hooks/useImageProcessing.js";
import { useActiveLabel } from "./hooks/useActiveLabel.js";
import { useAppBadge, useReminders } from "./hooks/useReminders.js";
import { useReviewRequest } from "./hooks/useReviewRequest.js";
import { isInstalledApp } from "./lib/push.js";
import { allLabels, hasLabel, sameLabel } from "../lib/shared/labels.js";

const D = "#0f1117";

/** How long a tapped reminder waits for due words to turn up in a list that has none. */
const REVIEW_REQUEST_WAIT_MS = 10_000;

/**
 * The auth gate, and nothing else.
 *
 * Every piece of reader state — the scanned photograph and its text, the
 * translation cache, the API key, the word list — belongs to one account, and
 * state declared above a gate outlives the gate closing. Held in LukuApp
 * instead, signing out unmounts it; keyed by the user id, a session that flips
 * straight from one account to another mounts a fresh one rather than showing
 * the previous reader's page to whoever signed in next.
 */
export default function Luku() {
  const authSession = authClient.useSession();
  const user = authSession.data?.user ?? null;

  if (authSession.isPending) return <LoadingSkeleton />;
  if (!user) return <SignIn />;
  return <LukuApp key={user.id} user={user} />;
}

function LukuApp({ user }) {
  const { savedKey, setSavedKey } = useApiKey(user.id);
  const [changingKey, setChangingKey] = useState(false);
  // Probe only when the answer can change what renders: either there is no
  // saved key, or the key screen is open and needs to know whether to offer
  // the development one. Someone who has typed their own key and never opens
  // that screen — the common case — costs no request at all.
  const probeFor = !savedKey || changingKey ? user.id : null;
  const { serverKey, checking: checkingServerKey } = useServerKey(probeFor);
  // A key the user typed wins over the development one, so someone who wants
  // to spend their own credit still can.
  const effectiveKey = savedKey || (serverKey ? SERVER_KEY : "");
  const { session, setSession } = useSession(user.id);

  const [stage, setStage] = useState(0);
  const [text, setText] = useState("");
  const [tokens, setTokens] = useState([]);
  const [popup, setPopup] = useState(null);
  const [xlating, setXlating] = useState(null);
  const [showWordList, setShowWordList] = useState(false);
  // Composed here rather than in a hook: the failures come from three of them,
  // and the reader is only ever told about the newest. `stage` is the screen
  // the message is about, or null for one true anywhere.
  const [notice, setNotice] = useState(null);
  const [showTelegram, setShowTelegram] = useState(false);
  const [showMcp, setShowMcp] = useState(false);
  const [showReminders, setShowReminders] = useState(false);
  // Ids added during this reading session, and nothing more: the rows are
  // already in the database. The bucket only holds them out of the regular
  // due queue long enough to offer a Remove, so losing it to a refresh or a
  // new scan costs the offer, not the words. For a word added fresh, Keep is
  // deliberately a no-op — an untriaged word and a kept one end up identical,
  // which is the invariant the "saved · remove?" wording in ReviewStage is
  // there to tell the reader. A re-added word is offered Skip (nothing
  // changes) and Again (a real Again grade) instead.
  const [newWordIds, setNewWordIds] = useState(() => new Set());
  // Subset of newWordIds: words that already existed in the DB when the user
  // re-added them this session. Kept separate so Remove can retire them from
  // the new-words bucket without destroying their SRS history.
  const [preexistingNewIds, setPreexistingNewIds] = useState(() => new Set());
  // Ids with an in-flight DELETE. deletingRef is the synchronous re-entry
  // guard (React state updates are batched, so a state Set alone can't stop
  // a rapid second click); deletingIds mirrors it so ReviewStage can disable
  // Remove / Skip / Keep for the card whose delete is pending. WordList runs
  // its own two-step confirm flow and doesn't consume this.
  const [deletingIds, setDeletingIds] = useState(() => new Set());
  const deletingRef = useRef(new Set());
  // A save outlives the scan that started it. Its bookkeeping — the queue of
  // new words, the ✓, the notice — belongs to that scan, so a late arrival
  // must not write any of it into the next one.
  const scanIdRef = useRef(0);
  // Words already drawn into an ungraded reverse practice pass, so "another
  // session" moves on to different ones. Lives as long as LukuApp — a
  // sitting, not a scan — and is emptied by pickReversePractice once every
  // word in the pool has had a turn.
  const reversePracticeSeenRef = useRef(new Set());

  const words = useWords(user.id);
  // The label every word added while reading is tagged with, if any.
  const { activeLabel, setActiveLabel } = useActiveLabel(user.id);
  // Words whose "+ Label" from the popup is out, so their popup can say so.
  // A set: the reader can tap on to the next word before one lands.
  const [taggingIds, setTaggingIds] = useState(() => new Set());
  // The label review is narrowed to, chosen on the home screen; null for every
  // word. Held for the sitting, not stored: a narrowed list left over from
  // yesterday would read "all caught up" while other words wait.
  const [reviewLabel, setReviewLabel] = useState(null);

  const handleTextReady = useCallback((rawText, { resetSession = false } = {}) => {
    setText(rawText);
    setTokens(tokenize(rawText));
    setStage(1);
    if (resetSession) { setSession({}); setPopup(null); }
  }, [setSession]);

  const image = useImageProcessing({ savedKey: effectiveKey, onTextReady: handleTextReady });
  const review = useReview({
    dbWords: words.dbWords,
    applySchedule: words.applySchedule,
    stage,
    onGradeError: () => setNotice({ stage: 2, message: "Couldn't confirm that answer was saved." }),
    // Not "elsewhere": an earlier answer from this tab whose reply was lost
    // ends here too, once the reader tries again.
    onGradeStale: () => setNotice({ stage: 2, message: "That card was already graded, so this answer wasn't counted." }),
  });

  useEffect(() => () => resetTesseractWorker(), []);

  const reminders = useReminders(user.id);
  // Every due word, as the reminder counts them; null until the list is known.
  useAppBadge(
    reminders.status === "on",
    words.loadingWords || words.loadError ? null : words.dbWords.filter((w) => isDue(w)).length,
  );

  // A review asked for by tapping a reminder. Starting one needs what is
  // worked out below the key screen's early return, so the way to do it is
  // left here by the render that gets that far, and the request waits for it.
  // With nothing due it waits a little longer: the tap also brought the tab
  // into view, and the refresh that sets off may be about to bring the words.
  const reviewRequest = useReviewRequest();
  const openDueReviewRef = useRef(null);
  openDueReviewRef.current = null;
  useEffect(() => {
    const openDueReview = openDueReviewRef.current;
    if (!reviewRequest.requested || words.loadingWords || words.loadError || !openDueReview) return undefined;
    if (openDueReview()) { reviewRequest.clear(); return undefined; }
    const timer = setTimeout(reviewRequest.clear, REVIEW_REQUEST_WAIT_MS);
    return () => clearTimeout(timer);
  });

  // Reminders can be opened from the offer of them, which is gone once they
  // are on, and focus has nowhere to go back to. The menu is always there.
  const menuButtonRef = useRef(null);
  const focusMenuButton = () => menuButtonRef.current?.focus({ preventScroll: true });
  useEffect(() => {
    if (!showReminders) return undefined;
    // Runs after the dialog's own cleanup has tried to put focus back.
    return () => { if (document.activeElement === document.body) focusMenuButton(); };
  }, [showReminders]);

  // A notice is about the screen that raised it, so leaving that screen retires
  // it. That covers a failure still in flight as well: it lands tagged with a
  // stage the reader is no longer on, and nothing renders it.
  useEffect(() => { setNotice(null); }, [stage]);

  // Held until the probe answers, so a deployment with its own key never
  // flashes a key screen the user does not need. Only when there is no saved
  // key: someone who already has one is not waiting on an answer that cannot
  // change what they see, and blocking them on a network round-trip would put
  // a spinner in front of every visit.
  if (checkingServerKey && !savedKey) return <LoadingSkeleton />;
  if (changingKey || !effectiveKey) {
    return (
      <ApiKeyScreen
        stage={stage}
        serverKey={serverKey}
        onSave={(k) => { setSavedKey(k); setChangingKey(false); }}
        onSkip={() => { setSavedKey(SKIP_KEY); setChangingKey(false); }}
        onUseServerKey={() => { setSavedKey(""); setChangingKey(false); }}
      />
    );
  }

  // A dialog traps focus and declares the rest of the page inert, so this
  // banner would be visible, unreachable and unannounced beneath one. It waits
  // instead; a failure raised inside a dialog is that dialog's to report.
  const dialogOpen = showWordList || showTelegram || showMcp || showReminders;
  const noticeMessage = !notice || dialogOpen || (notice.stage != null && notice.stage !== stage) ? "" : notice.message;
  // Every pass drawn from the home screen comes from these: the whole list,
  // or the words carrying the label review is narrowed to. A label no word
  // carries any more (removed from each, say) falls back to the whole list.
  const labels = allLabels(words.dbWords);
  const scopeLabel = reviewLabel ? labels.find((l) => sameLabel(l.name, reviewLabel))?.name ?? null : null;
  const inScope = scopeLabel ? (w) => hasLabel(w, scopeLabel) : null;
  const scopedWords = inScope ? words.dbWords.filter(inScope) : words.dbWords;
  const allDueWords = scopedWords.filter((w) => isDue(w));
  const newWords = words.dbWords.filter((w) => newWordIds.has(w.id));
  // Words freshly added this session get their own review pass, so keep them
  // out of the regular due queue until the user is done triaging them.
  const dueWords = allDueWords.filter((w) => !newWordIds.has(w.id));
  // Each label with its count of words due, for the home screen's scope row:
  // those with the most due first, so the ones with work waiting are in view
  // before the row has to scroll; the rest keep allLabels' alphabetical order.
  const reviewLabels = labels
    .map((l) => ({
      name: l.name,
      due: words.dbWords.filter((w) => hasLabel(w, l.name) && isDue(w) && !newWordIds.has(w.id)).length,
    }))
    .sort((a, b) => b.due - a.due);
  const savedBases = new Set(words.dbWords.map((w) => w.base));
  // The saved word the popup shows, if it is on the list, and whether it
  // carries the active label: the popup offers to add it, or says it has it.
  const popupWord = popup && !popup.loading && (popup.base || popup.word)
    ? findExistingWord(words.dbWords, { form: popup.word, base: popup.base })
    : null;
  const labelOffer = activeLabel
    ? {
        label: activeLabel,
        saved: !!popupWord,
        has: !!popupWord && hasLabel(popupWord, activeLabel),
        pending: popupWord != null && taggingIds.has(popupWord.id),
        onAdd: popupWord ? () => handleTagWord(popupWord) : undefined,
      }
    : null;
  const repeatWords = allDueWords.length === 0
    ? [...scopedWords].sort((a, b) => (a.interval_days ?? 0) - (b.interval_days ?? 0)).slice(0, 5)
    : [];

  const startDuePass = (due) => {
    if (words.loadingWords || review.grading) return;
    // Shuffled, because cards graded in one sitting come due together in the
    // order they were graded, and would otherwise replay it every pass. The
    // bot draws at random too (listDueWords in lib/reviews.js).
    review.startReview(shuffle(due));
    setPopup(null);
    setStage(2);
  };
  const handleStartReview = () => startDuePass(dueWords);

  // Only from a screen with nothing on it to lose: home, or a finished pass
  // left open since yesterday. A reader in the middle of a page or a review
  // gets the app brought forward as they left it.
  //
  // Words added earlier in this sitting are in the reminder's count, so they
  // are in its review too: the app may have been open since yesterday. Their
  // bucket is emptied, as reloading would have done.
  //
  // Returns whether the request has been dealt with, which it has not while
  // nothing is due yet.
  openDueReviewRef.current = () => {
    const idle = stage === 0 ? !image.busy && !image.cropImage : stage === 2 && review.revIdx >= review.queue.length;
    if (!idle || dialogOpen || review.grading) return true;
    if (allDueWords.length === 0) return false;
    setNewWordIds(new Set());
    setPreexistingNewIds(new Set());
    startDuePass(allDueWords);
    return true;
  };

  const handleStartNewReview = () => {
    if (words.loadingWords || review.grading || newWords.length === 0) return;
    review.startNewReview(newWords);
    setPopup(null);
    setStage(2);
  };

  const retireFromNew = (id) => {
    setNewWordIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setPreexistingNewIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  // Each attempt clears the last one's complaint, so it cannot outlive the
  // card it was about.
  const handleGrade = (grade) => {
    setNotice(null);
    return review.gradeWord(grade);
  };

  const handleKeepNew = (id) => {
    retireFromNew(id);
    review.gradeWord(5);
  };

  // A re-added word the reader marks Again is graded exactly as in the due
  // queue. It leaves the new-words bucket only once the grade lands; a failed
  // grade keeps the card on screen with the usual "Couldn't confirm" notice.
  const handleAgainNew = async (id) => {
    setNotice(null);
    if (await review.gradeWord(1, { persist: true })) retireFromNew(id);
  };

  const handleRemoveNew = async (id) => {
    if (preexistingNewIds.has(id)) {
      // Word predates this session: just retire it from the new-words bucket.
      // Its SRS history stays intact.
      review.removeWordFromQueue(id);
      retireFromNew(id);
      return;
    }
    if (!await handleDeleteWord(id)) {
      setNotice({ stage: 2, message: "Couldn't confirm that deletion — the word may still be on your list." });
    }
  };

  // Failures are told inside the example popup itself; these only add the
  // cause for Sentry and hand the rejection back to it.
  const handleSuggestExample = async (word, avoid) => {
    try { return await suggestExample(effectiveKey, word, avoid); }
    catch (e) { reportClientError("suggest example", e); throw e; }
  };

  const handleAcceptExample = async (id, { example, example_translation }) => {
    try { await words.saveExample(id, example, example_translation); }
    catch (e) { reportClientError("save example", e); throw e; }
  };

  // Only when the popup was closed before the save failed — the reader left
  // the card or the stage. Not tied to a stage, since leaving one is exactly
  // how the popup went away. "Confirm", because a refusal and a lost response
  // look the same from here.
  const handleExampleSaveLost = () =>
    setNotice({ stage: null, message: "Couldn't confirm the new example was saved." });

  // Read during render, like isDue above: the counts follow the clock. One
  // entry point serves both passes: the graded one while it has cards, and
  // the ungraded practice pass once nothing is left to grade.
  const { graded: reverseGraded, count: reverseCount } = reverseOffer(words.dbWords, undefined, { scope: inScope });

  const handleStartReverse = () => {
    if (words.loadingWords || review.grading) return;
    if (reverseGraded) {
      const pool = pickReversePass(words.dbWords, { scope: inScope });
      if (pool.length === 0) return;
      review.startReverse(pool);
    } else {
      const pool = pickReversePractice(words.dbWords, reversePracticeSeenRef.current, { scope: inScope });
      if (pool.length === 0) return;
      review.startReversePractice(pool);
    }
    setPopup(null);
    setStage(2);
  };

  const handleStartRepeat = () => {
    if (words.loadingWords || review.grading || scopedWords.length === 0) return;
    const pool = [...scopedWords]
      .sort((a, b) => (a.interval_days ?? 0) - (b.interval_days ?? 0))
      .slice(0, 15);
    review.startRepeat(shuffle(pool).slice(0, 5));
    setPopup(null);
    setStage(2);
  };

  // Home without discarding the scan: the same as tapping the logo.
  const handleGoHome = () => {
    setStage(0);
    image.reset();
  };

  const handleScanAnother = () => {
    scanIdRef.current++;
    setStage(0);
    setSession({});
    setNewWordIds(new Set());
    setPreexistingNewIds(new Set());
    // Drop any in-flight delete bookkeeping. If a pending DELETE resolves
    // after this reset, its finally block's functional setters are no-ops
    // because the ids are already gone from both the ref and the state.
    deletingRef.current = new Set();
    setDeletingIds(new Set());
    review.reset();
    image.reset();
    setText("");
    setTokens([]);
    setPopup(null);
  };

  const onWord = async (e, tok, containerRef) => {
    e.stopPropagation(); if (xlating) return;
    // A word hyphenated across a line break is two tokens on screen but one
    // word to look up; both halves carry the whole word in `w`.
    const form = tok.w || tok.v;
    const r = e.target.getBoundingClientRect();
    const pr = containerRef?.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const x = r.left - pr.left + r.width / 2, y = r.top - pr.top;
    // A word already on the list carries its own translation, so it can be
    // answered from local state — no key needed, and nothing to wait for.
    const savedByForm = findExistingWord(words.dbWords, { form });
    if (!hasApiKey(effectiveKey)) {
      setPopup(savedByForm
        ? { ...savedWordEntry(savedByForm, form), word: form, k: tok.k, x, y, existsInDb: true }
        : { word: form, k: tok.k, x, y, noKey: true });
      return;
    }
    if (session[tok.k]) {
      const cached = session[tok.k];
      const existing = findExistingWord(words.dbWords, { form, base: cached.base });
      setPopup({ ...cached, word: form, k: tok.k, x, y, existsInDb: !!existing });
      return;
    }
    // The saved translation shows straight away while the lookup of this
    // particular form runs; the fresh result replaces it when it lands.
    setXlating(tok.k);
    setPopup({
      ...(savedByForm ? savedWordEntry(savedByForm, form) : {}),
      word: form, k: tok.k, x, y, loading: true, existsInDb: !!savedByForm,
    });
    try {
      const d = await translateWord(effectiveKey, form, sentenceOf(text, form));
      const entry = { base: d.base, translations: d.translations, formTranslation: d.formTranslation, pos: d.pos, example: d.example, example_translation: d.example_translation, altBase: d.altBase, original: form, added: false };
      setSession((s) => ({ ...s, [tok.k]: entry }));
      const existing = findExistingWord(words.dbWords, { form, base: d.base });
      // The reader may have dismissed the popup while the request was in
      // flight; the answer belongs to the popup that asked for it, so a closed
      // one stays closed. The session cache is written either way, which is
      // what marks the word as seen in the text.
      setPopup((p) => p?.k === tok.k ? { ...entry, word: form, k: tok.k, x, y, existsInDb: !!existing } : p);
    } catch (e) {
      setPopup((p) => {
        if (p?.k !== tok.k) return p;
        // A word from the list keeps the translation it already had: the
        // failure only concerns the extra lookup of this particular form.
        return p.translations?.length
          ? { ...p, loading: false, formError: e.message || "error" }
          : { ...p, loading: false, translations: [`(${e.message || "error"})`] };
      });
    }
    finally { setXlating(null); }
  };

  /**
   * Re-files the tapped word under the popup's alternative dictionary form —
   * the verb behind a participle, say — before it is added. Only an entry not
   * yet added can switch: afterwards it would quietly make a second card.
   */
  const handleSwitchBase = async () => {
    if (!popup?.k || xlating) return;
    const key = popup.k;
    const entry = session[key];
    if (!entry?.altBase || entry.added) return;
    const form = entry.original;
    setXlating(key);
    setPopup((p) => p?.k === key ? { ...p, switching: true, switchError: null } : p);
    try {
      const d = await translateWord(effectiveKey, form, sentenceOf(text, form), { forceBase: entry.altBase.base });
      // A model that ignored the forced base would leave the chip offering
      // the base already on screen.
      if (!d.base || d.base.toLowerCase() === entry.base?.toLowerCase()) throw new Error("no other entry found");
      const next = {
        ...entry,
        base: d.base,
        translations: d.translations,
        formTranslation: d.formTranslation ?? entry.formTranslation,
        pos: d.pos,
        example: d.example,
        example_translation: d.example_translation,
        // The way back is the entry just left, whatever the model says: a
        // switch the reader regrets must stay one tap from undone.
        altBase: { base: entry.base, pos: entry.pos ?? null, relation: null },
      };
      // Written only over the entry the switch started from. A rescan or a new
      // scan replaces the session and can reuse this token key for another
      // word; an entry that changed under us is not ours to overwrite.
      setSession((s) => s[key] === entry ? { ...s, [key]: next } : s);
      // `switching` marks the popup that asked. A rescan closes it, and taps
      // are refused while `xlating` is set, so no other popup can carry it.
      // By base alone: matching the tapped form would find a card saved under
      // the base just left and badge the new one "in your list". A card for
      // the new base that recorded this form still matches on its base.
      const existing = findExistingWord(words.dbWords, { base: next.base });
      setPopup((p) => p?.k === key && p.switching
        ? { ...next, word: p.word, k: key, x: p.x, y: p.y, existsInDb: !!existing }
        : p);
    } catch (e) {
      // Nothing was written, so a popup closed meanwhile has lost nothing.
      reportClientError("switch base", e);
      setPopup((p) => p?.k === key && p.switching ? { ...p, switching: false, switchError: e.message || "error" } : p);
    }
    finally { setXlating(null); }
  };

  const handleAddWord = async () => {
    // Mid-switch the entry is about to be replaced; adding now would save
    // the one the reader just asked to leave.
    if (!popup?.k || popup.switching) return;
    const entry = session[popup.k];
    if (!entry) return;
    // Snapshot preexistence BEFORE the save so we can distinguish "brand new to
    // the DB" from "re-added something already there".
    const wasPreexisting = !!findExistingWord(words.dbWords, { base: entry.base });
    const key = popup.k;
    const scanId = scanIdRef.current;
    setSession((s) => ({ ...s, [key]: { ...s[key], added: true } }));
    setPopup((p) => ({ ...p, added: true }));
    setNotice(null);
    try {
      // The label as it was when Add was pressed, not when the save lands.
      const saved = await words.saveWord(activeLabel ? { ...entry, labels: [activeLabel] } : entry);
      if (scanIdRef.current !== scanId) return;
      if (saved?.id != null) {
        setNewWordIds((prev) => {
          if (prev.has(saved.id)) return prev;
          const next = new Set(prev);
          next.add(saved.id);
          return next;
        });
        if (wasPreexisting) {
          setPreexistingNewIds((prev) => {
            if (prev.has(saved.id)) return prev;
            const next = new Set(prev);
            next.add(saved.id);
            return next;
          });
        }
      }
    } catch (e) {
      reportClientError("save word", e);
      if (scanIdRef.current !== scanId) return;
      // The ✓ was optimistic, and the word list is the only other place the
      // reader would ever find out it did not land.
      setSession((s) => s[key] ? { ...s, [key]: { ...s[key], added: false } } : s);
      setPopup((p) => p?.k === key ? { ...p, added: false } : p);
      // A refused save leaves an already-saved base form exactly where it was:
      // only the new inflection is lost, and saying otherwise is a lie the
      // reader would find contradicted by their own list.
      // Neither message asserts what the catch cannot distinguish: a refusal and
      // a lost response look identical here. The base form is safe either way,
      // and the insert is an upsert, so re-adding costs nothing.
      setNotice({
        stage: 1,
        message: wasPreexisting
          ? "Couldn't confirm that form was added — the word itself is still on your review list."
          : "Couldn't confirm that word was saved. Adding it again is safe.",
      });
    }
  };

  // Label writes resolve false when they did not land, and the caller says so
  // where the reader is: the word list in its own panel, the popup through
  // Notice. The cause goes to Sentry here.
  const labelWrite = (what, write) => async (...args) => {
    try { await write(...args); return true; }
    catch (e) { reportClientError(what, e); return false; }
  };
  const handleSetLabels = labelWrite("set labels", words.setLabels);
  // The active label follows a rename and goes with a removal: left behind,
  // the next word added while reading would bring the old name back.
  const handleRenameLabel = labelWrite("rename label", async (from, to) => {
    await words.renameLabel(from, to);
    setActiveLabel((current) => current && sameLabel(current, from) ? to : current);
    setReviewLabel((current) => current && sameLabel(current, from) ? to : current);
  });
  const handleDeleteLabel = labelWrite("delete label", async (name) => {
    await words.deleteLabel(name);
    setActiveLabel((current) => current && sameLabel(current, name) ? null : current);
    setReviewLabel((current) => current && sameLabel(current, name) ? null : current);
  });

  /**
   * Tags a word already on the list with the active label, from the popup.
   * Told through Notice, since the reader may close the popup before it lands.
   */
  const handleTagWord = async (word) => {
    const label = activeLabel;
    if (!label || taggingIds.has(word.id)) return;
    setTaggingIds((prev) => new Set(prev).add(word.id));
    setNotice(null);
    const ok = await handleSetLabels(word.id, { add: [label] });
    setTaggingIds((prev) => {
      const next = new Set(prev);
      next.delete(word.id);
      return next;
    });
    if (!ok) setNotice({ stage: 1, message: `Couldn't confirm “${label}” was added to ${word.base}.` });
  };

  /** Resolves false only when the delete was refused; the caller reports it. */
  const handleDeleteWord = async (id) => {
    // Synchronous guard against rapid double-clicks: React state updates are
    // async, so a Set stored only in useState can't stop the second click
    // before its own render cycle. A ref lets us reject re-entry immediately.
    if (deletingRef.current.has(id)) return true;
    const deletedWord = words.dbWords.find((w) => w.id === id);
    if (!deletedWord) return true;
    deletingRef.current.add(id);
    setDeletingIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setNotice(null);
    const wasNew = newWordIds.has(id);
    const wasPreexisting = preexistingNewIds.has(id);
    const { queueIndices, revIdxAdjust } = review.removeWordFromQueue(id);
    words.removeWord(id);
    if (wasNew) {
      setNewWordIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
    if (wasPreexisting) {
      setPreexistingNewIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
    let ok = true;
    try {
      const res = await fetch(`/api/words?id=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    } catch (e) {
      ok = false;
      reportClientError("delete word", e);
      words.restoreWord(deletedWord);
      review.restoreWordInQueue(id, queueIndices, revIdxAdjust);
      if (wasNew) {
        setNewWordIds((prev) => {
          if (prev.has(id)) return prev;
          const next = new Set(prev);
          next.add(id);
          return next;
        });
      }
      if (wasPreexisting) {
        setPreexistingNewIds((prev) => {
          if (prev.has(id)) return prev;
          const next = new Set(prev);
          next.add(id);
          return next;
        });
      }
    } finally {
      deletingRef.current.delete(id);
      setDeletingIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
    return ok;
  };

  const reminderNudge = <ReminderNudge reminders={reminders} onOpen={() => setShowReminders(true)} onDismiss={focusMenuButton} />;

  const handleSignOut = async () => {
    await reminders.release();
    try {
      const result = await authClient.signOut();
      if (result?.error) throw result.error;
    } catch (e) {
      reportClientError("sign out", e);
      setNotice({ stage: null, message: "Couldn't confirm you were signed out." });
      // Still signed in, as far as anyone knows, so the reminders just
      // stopped are wanted after all.
      if (reminders.status === "on") reminders.check();
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: D, color: "#e8e0d5", fontFamily: "Georgia,serif" }} onClick={() => setPopup(null)}>

      {/* Header */}
      <div style={{ ...headerBar, justifyContent: "space-between" }}>
        <BrandMark onClick={(e) => { e.stopPropagation(); handleGoHome(); }} />
        <div className="luku-steps" style={{ display: "flex", gap: 4, alignItems: "center", flexShrink: 0 }}>
          {["Scan", "Read", "Review"].map((l, i) => (
            <div key={l} style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <div style={{ width: 20, height: 20, borderRadius: "50%", fontSize: 9, fontFamily: "monospace", display: "flex", alignItems: "center", justifyContent: "center", background: stage === i ? "#4a7c9e" : "rgba(255,255,255,0.05)", border: `1.5px solid ${stage === i ? "#4a7c9e" : "rgba(255,255,255,0.1)"}`, color: stage === i ? "#fff" : "#444" }}>{i + 1}</div>
              {i < 2 && <div className="luku-step-line" style={{ width: 14, height: 1, background: "rgba(255,255,255,0.08)" }} />}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {words.dbWords.length > 0 && (
            <div style={{ display: "flex", gap: 5 }}>
              <button onClick={(e) => { e.stopPropagation(); setShowWordList(true); }} style={{ fontSize: 11, color: "#7a9e7e", background: "rgba(122,158,126,0.1)", padding: "3px 9px", borderRadius: 20, border: "1px solid rgba(122,158,126,0.2)", cursor: "pointer", fontFamily: "Georgia,serif", whiteSpace: "nowrap" }}>{words.dbWords.length} words</button>
              {/* The due-review launcher used to live here too; it is dropped in
                  favour of the ScanStage entry point, which the header had no
                  room for on a phone. */}
              {newWords.length > 0 && <button onClick={(e) => { e.stopPropagation(); handleStartNewReview(); }} style={{ fontSize: 11, color: "#7ab4d4", background: "rgba(74,124,158,0.12)", padding: "3px 9px", borderRadius: 20, border: "1px solid rgba(74,124,158,0.25)", cursor: "pointer", fontFamily: "Georgia,serif", whiteSpace: "nowrap" }}>{newWords.length} new</button>}
            </div>
          )}
          <HeaderMenu
            onReminders={() => setShowReminders(true)}
            onTelegram={() => setShowTelegram(true)}
            onMcp={() => setShowMcp(true)}
            onChangeKey={() => setChangingKey(true)}
            onSignOut={handleSignOut}
            buttonRef={menuButtonRef}
          />
        </div>
      </div>

      {stage === 0 && <ScanStage image={image} loadingWords={words.loadingWords} dueWords={dueWords} onStartReview={handleStartReview} repeatWords={repeatWords} onStartRepeat={handleStartRepeat} reverseCount={reverseCount} reverseGraded={reverseGraded} reverseUnlocked={reverseUnlocked(words.dbWords)} onStartReverse={handleStartReverse} labels={reviewLabels} reviewLabel={scopeLabel} onReviewLabel={setReviewLabel}
        // Someone who has just put the app on a Home Screen most likely came
        // for this; in a browser tab it waits until a review is finished.
        nudge={isInstalledApp() && !words.loadingWords ? reminderNudge : null} />}
      {stage === 1 && (
        <ReadStage
          tokens={tokens}
          session={session}
          savedBases={savedBases}
          xlating={xlating}
          popup={popup}

          ocrSource={image.ocrSource}
          busy={image.busy}
          err={image.err}
          loadingWords={words.loadingWords}
          dueWords={dueWords}
          newWords={newWords}
          onWord={onWord}
          onAddWord={handleAddWord}
          onSwitchBase={handleSwitchBase}
          onRescanWithAI={image.rescanWithAI}
          onStartReview={handleStartReview}
          onStartNewReview={handleStartNewReview}
          onAddApiKey={() => setChangingKey(true)}
          activeLabel={activeLabel}
          labelNames={labels.map((l) => l.name)}
          onSetActiveLabel={setActiveLabel}
          labelOffer={labelOffer}
        />
      )}
      {stage === 2 && (
        <ReviewStage
          queue={review.queue}
          revIdx={review.revIdx}
          showAnswer={review.showAnswer}
          setShowAnswer={review.setShowAnswer}
          grading={review.grading}
          isRepeat={review.isRepeat}
          isNewReview={review.isNewReview}
          isReverse={review.isReverse}
          isReversePractice={review.isReversePractice}
          scopeLabel={review.isNewReview ? null : scopeLabel}
          reverseCount={reverseCount}
          reverseGraded={reverseGraded}
          onStartReverse={handleStartReverse}
          dbWords={words.dbWords}
          loadingWords={words.loadingWords}
          onGrade={handleGrade}
          onKeepNew={handleKeepNew}
          onAgainNew={handleAgainNew}
          onRemoveNew={handleRemoveNew}
          preexistingNewIds={preexistingNewIds}
          deletingIds={deletingIds}
          onScanAnother={handleScanAnother}
          onGoHome={handleGoHome}
          dueWords={dueWords}
          onStartReview={handleStartReview}
          repeatWords={repeatWords}
          onStartRepeat={handleStartRepeat}
          onSuggestExample={hasApiKey(effectiveKey) ? handleSuggestExample : undefined}
          onAcceptExample={handleAcceptExample}
          onExampleSaveLost={handleExampleSaveLost}
          nudge={reminderNudge}
        />
      )}

      {showWordList && (
        <WordList
          words={words.dbWords}
          onClose={() => setShowWordList(false)}
          onDelete={handleDeleteWord}
          onSetLabels={handleSetLabels}
          onRenameLabel={handleRenameLabel}
          onDeleteLabel={handleDeleteLabel}
          // A label write that failed after the list was closed. Not tied to
          // a stage: the list opens from the header, which is on every stage.
          onLost={(message) => setNotice({ stage: null, message })}
        />
      )}

      {showTelegram && <TelegramConnect onClose={() => setShowTelegram(false)} />}
      {showReminders && (
        <RemindersPanel
          reminders={reminders}
          onClose={() => setShowReminders(false)}
          onLost={(message) => setNotice({ stage: null, message })}
        />
      )}
      {showMcp && (
        <McpConnect
          endpoint={`${typeof window === "undefined" ? "" : window.location.origin}/api/mcp`}
          onClose={() => setShowMcp(false)}
          // A token minted after the panel closed is one the reader never saw
          // and cannot use. Not stage-scoped: the panel opens from the header,
          // which is on every stage.
          onLost={() => setNotice({ stage: null, message: "A token was created but not shown — revoke it and make another." })}
        />
      )}

      {/* Fixed above the overlays: a delete refused from inside the word list
          has to be readable from inside it. A failed load outranks the rest
          and cannot be dismissed — the page behind it would go straight back
          to looking like an account with no words in it. */}
      {words.loadError
        ? <Notice message="Couldn't load your word list." onRetry={words.reloadWords} />
        : <Notice message={noticeMessage} onDismiss={() => setNotice(null)} />}

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes fadeUp { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        /* The header carries a logo, a stage indicator, word-count chips and
           the menu; on a phone the tagline (BrandMark's own rule) and the
           stage indicator give way so the chips and the menu never collide. */
        @media (max-width: 460px) {
          .luku-step-line { width: 8px !important; }
        }
        @media (max-width: 400px) {
          .luku-steps { display: none !important; }
        }
        input:focus { outline: 1px solid rgba(74,124,158,0.5); }
      `}</style>
    </div>
  );
}
