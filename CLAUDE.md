# CLAUDE.md — Onboarding for Claude Code

## Project Overview

**Luku** is an AI-powered Finnish language learning app. Users photograph Finnish text, tap words for instant translations, and review vocabulary with flashcards.

## Tech Stack

- **Framework**: Next.js 16 (App Router)
- **UI**: React 19, plain JavaScript (no TypeScript)
- **Styling**: Inline CSS (no CSS framework)
- **AI**: Anthropic Claude API (`claude-sonnet-5`; AI OCR on `claude-haiku-5-5`; both set in `lib/claudeModel.js`) via server-side proxy
- **Database**: Neon Postgres over HTTP (`@neondatabase/serverless`). No ORM, no migration tool — `db/schema.sql` is run by hand and migrations are appended to it as idempotent `ALTER TABLE ... IF NOT EXISTS` statements. **The HTTP driver has no transactions**: each tagged template is its own request, so multi-step writes must be safe half-completed.
- **Auth**: Neon Auth (`@neondatabase/auth`). Every protected route starts with the same three lines — `getAuth().getSession()`, then 401 if there's no user, then scope every query by `user.id`.
- **Bot**: optional Telegram bot for reviews and reminders (`lib/telegram/`)
- **Push**: optional daily reminders as native notifications (`lib/push/`, `public/sw.js`); on iOS only for the Home Screen app

## Quick Start

```bash
npm install
npm run dev
# Open http://localhost:3000
```

## Available Commands

```bash
npm run dev    # Start dev server
npm run build  # Production build
npm start      # Start production server (run build first)
npm run lint   # oxlint (correctness and hook rules, not formatting)
npm test       # Run test suite (Vitest)
```

## Project Structure

```
app/
├── page.jsx                    # Root orchestrator — composes hooks and stage components
├── layout.jsx                  # Root layout (metadata, lang="fi", Vercel Web Analytics)
├── manifest.js                 # Web app manifest: what makes Luku installable, and iOS push possible
├── hooks/
│   ├── useApiKey.js            # Saved API key, in per-account localStorage
│   ├── useSession.js           # Per-scan translation session, in per-account localStorage
│   ├── useWords.js             # DB word list: fetch, save, update, remove/restore
│   ├── useReview.js            # Flashcard queue: grading, self-correction, reset
│   ├── useActiveLabel.js       # The label words added while reading get, in per-account localStorage
│   ├── useReminders.js         # Push reminders on this device: state, on / off / hour / test, app-icon badge
│   ├── useReviewRequest.js     # Starts the due review when a reminder is tapped
│   └── useImageProcessing.js  # File pick, crop UI, Tesseract OCR, AI rescan
├── components/
│   ├── ScanStage.jsx           # Stage 0 — home: review entry points (narrowed to a label from its scope row) first, then a compact scan section; crop UI
│   ├── ReadStage.jsx           # Stage 1 — tappable text + TranslationPopup
│   ├── ReviewStage.jsx         # Stage 2 — flashcard review (also the reverse pass)
│   ├── ReverseButton.jsx       # Entry point for reverse practice: untagged when graded, "not graded" for practice
│   ├── ExamplePicker.jsx       # Answer-side popup: request / accept / reject a new example
│   ├── TranslationPopup.jsx    # Absolutely-positioned word popup (inside ReadStage)
│   ├── WordList.jsx            # Full word-list overlay (all stages): label chips, filter, rename / remove a label
│   ├── LabelInput.jsx          # One-line label field with suggestions; Escape cancels it alone
│   ├── ApiKeyScreen.jsx        # API key entry screen
│   ├── TelegramConnect.jsx     # Telegram link/unlink overlay
│   ├── McpConnect.jsx          # MCP token mint/revoke overlay
│   ├── RemindersPanel.jsx      # Push reminder overlay: install steps on iOS, hour, test, how to unblock
│   ├── ReminderNudge.jsx       # One-time offer of reminders: after a review, and on home in the installed app
│   ├── BellIcon.jsx            # The bell both of those and the menu use
│   ├── HeaderMenu.jsx          # Header overflow menu (Reminders / Telegram / MCP / key / sign out)
│   ├── Notice.jsx              # One-line banner for a write that did not land
│   ├── SignIn.jsx              # Auth screen
│   ├── WebAnalytics.jsx        # Vercel Web Analytics, with query strings stripped (the OAuth request rides in one)
│   ├── LoadingSkeleton.jsx     # First screen while sign-in is checked: blank for 200 ms, then a home-shaped skeleton
│   ├── BrandMark.jsx           # Header logo, name and tagline; shared by LukuApp's header and LoadingSkeleton
│   └── LukuLogo.jsx            # SVG logo
└── api/
    ├── claude/route.js         # Server proxy for Anthropic API
    ├── words/route.js          # CRUD for saved vocabulary (PATCH replaces a word's example, or adds/removes its labels)
    ├── words/labels/route.js   # Rename / delete a label across every word carrying it
    ├── reviews/route.js        # SRS grading endpoint
    ├── mcp/route.js            # MCP server (bearer-token authenticated, NOT a session)
    ├── mcp/metadata/route.js   # RFC 9728 metadata, served at /.well-known/oauth-protected-resource by a rewrite
    ├── mcp/tokens/route.js     # Mint / list / revoke MCP tokens (session authenticated)
    ├── push/route.js           # Push key / turn a device on / off (session authenticated)
    ├── push/test/route.js      # Test notification to one of the reader's own devices
    ├── auth/[...path]/route.js # Neon Auth catch-all
    └── telegram/
        ├── webhook/route.js    # Telegram updates (secret-token authenticated)
        ├── link/route.js       # Mint link code / status / unlink (session authenticated)
        └── cron/route.js       # Hourly reminder pass, Telegram and push (bearer authenticated)

public/sw.js                    # Service worker: shows a push, opens the app on tap. No cache, no fetch handler

skills/                         # Agent Skills served by /api/mcp, one folder per skill (SKILL.md + files)

lib/                            # Server-only (except shared/); app/lib/ is the client half
                                #   boundary enforced by lib/__tests__/serverOnlyBoundary.test.js
├── shared/                     # The one isomorphic tier — no imports, so it is safe to bundle
│   ├── sampleRate.js           # Sentry sample-rate parsing, used by server, edge and browser configs
│   ├── schedule.js             # The columns a grade writes: /api/reviews' reply and applySchedule's merge
│   ├── exampleGuide.js         # What makes an example memorable; shared by api.js prompts and MCP tool descriptions
│   ├── plural.js               # plural(n, one, many): the one way counts are written, in the UI and in bot copy
│   └── labels.js               # Label normalization and matching (case-insensitive), shared by the routes and the browser
├── db.js                       # getDb() -> neon(DATABASE_URL)
├── srs.js                      # calcSRS() — simplified SM-2; also easeDelta/DEFAULT_EASE_FACTOR, quoted by the MCP instructions
├── reviews.js                  # Due-word queries + gradeWord, shared by web and bot
├── words.js                    # Word *content*: list/get/update the four meaning columns, shared by PATCH and MCP
├── claudeModel.js              # modelFor(kind): Haiku 5.5 for OCR, Sonnet 5 otherwise; thinking off
├── usage.js                    # recordUsage(): token counts of each /api/claude call into claude_usage (no text)
├── auth/server.js              # getAuth()
├── mcp/
│   ├── protocol.js             # JSON-RPC envelope and method dispatch (hand-rolled, no SDK)
│   ├── instructions.js         # What the server tells a client about its SRS, at handshake time
│   ├── tools.js                # list_words / get_word / update_word, plus list_skills / read_skill
│   ├── skills.js               # Serves skills/ as skill:// resources and SEP-2640 entries
│   ├── authenticate.js         # The route's one auth step: header -> user_id, for either credential
│   ├── oauth.js                # Neon Auth access tokens: verifier, challenge (off unless MCP_OAUTH_RESOURCE)
│   └── tokens.js               # Bearer tokens: mint, resolve, revoke (hashed)
├── push/
│   ├── webpush.js              # VAPID header, payload encryption, the POST (hand-rolled on node:crypto)
│   ├── subscriptions.js        # One row per device; endpoint allowlist
│   └── reminders.js            # Daily push selection and delivery, and what a notification says
└── telegram/
    ├── api.js                  # tgCall() and message helpers
    ├── handlers.js             # Update routing: commands and callbacks
    ├── link.js                 # Link codes, link CRUD, hashing
    ├── callback.js             # Signed callback_data
    ├── render.js               # Card and message text (pure)
    └── reminders.js            # Daily reminder selection and delivery
```

## Architecture

### Three-Stage Workflow

1. **Scan (stage 0)** — Upload or photograph a Finnish text image; optionally crop; OCR runs locally via Tesseract or via Claude Vision
2. **Read (stage 1)** — OCR-extracted text displayed as tappable tokens; tap any word to translate; add words to the review list
3. **Review (stage 2)** — SRS flashcard session for saved words

### State organisation

`page.jsx` splits in two: `Luku` is the auth gate and holds no state at all,
and `LukuApp` — keyed on `user.id` — holds everything else. That split is
load-bearing rather than cosmetic. State declared above a gate outlives the
gate closing, so reader state declared in `Luku` would survive a sign-out and
be inherited by whoever signed in next; held in `LukuApp` it is unmounted
instead. Keep new state inside `LukuApp`.

All domain state lives in custom hooks:

| Hook | Owns |
|------|------|
| `useApiKey` | `savedKey` + localStorage persistence, under `anthropic_api_key:<userId>` |
| `useSession` | Per-scan translation cache + localStorage persistence, under `reader_session:<userId>` |
| `useWords` | `dbWords`, `loadingWords`, `loadError`, word CRUD |
| `useReview` | `queue`, `revIdx`, `showAnswer`, `grading`, SRS grading logic; `mode` is `due` / `new` / `repeat` / `reverse` / `reverse-practice`, and only `due` and `reverse` write a schedule — `reverse` to the word's reverse card, never its forward one — apart from Again on a re-added word in the `new` pass, which is a real Again |
| `useImageProcessing` | `busy`, `step`, `err`, `preview`, `ocrProgress`, `ocrSource`, all crop state |
| `useReminders` | This device's push reminders: `status`, `hour`, on / off / test. On is remembered under `reminders:<userId>`, a dismissed offer under `reminders_nudge:<userId>` |
| `useActiveLabel` | `activeLabel`, under `active_label:<userId>`, written from state in an effect |

Cross-cutting actions that touch two hooks (`handleAddWord`, `handleDeleteWord`, `handleStartReview`, `handleScanAnother`, `onWord`) are composed in `page.jsx`.

### Key utility functions (`app/lib/`)

| Function | Purpose |
|----------|---------|
| `callClaude()` (`api.js`) | Generic wrapper for Claude API calls via `/api/claude` |
| `ocrImage()` (`api.js`) | Extracts text from image using Claude Vision |
| `translateWord()` (`api.js`) | Gets dictionary form, translations, and part of speech, plus `altBase` when the word could be filed under another entry (a participle and its verb, either way round). `{ forceBase }` re-asks under that entry; the popup offers it only before the word is added, and a forced lookup throws rather than fall back to "(unavailable)" |
| `suggestExample()` (`api.js`) | A fresh example for a saved word, avoiding the ones already seen; shares its memorability guide with `translateWord()` |
| `pickReversePass()` (`reverse.js`) | An English → Finnish pass: every due reverse card, then up to `REVERSE_NEW_PER_DAY` (10) words getting their first, from those with forward `review_count >= 2`. A word whose forward card is due is held out, since the reverse answer is the forward question |
| `pickReversePractice()` (`reverse.js`) | The ungraded pass offered once the graded one is empty (`reverseOffer()` decides): up to 12 words with a reverse card or ready for one, unseen ones first so "another session" moves on. Keeps the sibling rule; writes nothing |
| `ocrLocal()` (`ocr.js`) | Tesseract.js OCR with progress callbacks |
| `fileToBase64()` (`image.js`) | Client-side image resize/compress (max 1024px, ≤400KB) |
| `getCroppedImg()` (`image.js`) | Crops a canvas region to base64 |
| `tokenize()` (`utils.js`) | Splits text into words, punctuation, spaces, and line breaks. A word hyphenated across a line break keeps both halves visible but gives each the whole word in `w` and a shared key, so tapping either translates the whole word |
| `dehyphenate()` (`utils.js`) | Rejoins words split across lines; `sentenceOf()` runs it first so context is a whole sentence |
| `sentenceOf()` (`utils.js`) | Finds the sentence containing a given word for context |
| `isDue()` (`utils.js`) | Whether a word's `next_review_at` has passed. `page.jsx` still calls it during render, so the due list updates on every render. oxlint's `react(purity)` rule can't see into the helper, and that is deliberate. It is safe only while React Compiler is off; the component is not pure |
| `wordForms()` (`utils.js`) | Array-guarded accessor for a word's recorded inflections |
| `findExistingWord()` (`utils.js`) | Case-insensitive match on a base form or any recorded inflection |
| `savedWordEntry()` (`utils.js`) | Shapes a saved word into popup fields, so tapping a word already on the list shows its stored translation immediately — while the form lookup runs, or without an API key at all |
| `reportClientError()` (`report.js`) | Sends a browser-side failure to Sentry, which `onRequestError` cannot see; skipped while actually offline |
| `Bp` / `Bg` (`styles.js`) | Shared primary and ghost button styles; `headerBar` is the header strip LukuApp and the loading skeleton share; `pickChip(on)` is a pressable label chip (word-list filter, home scope row) |
| `authClient` (`authClient.js`) | Neon Auth browser client |

### Reverse cards

A word's forward schedule (Finnish → English) lives on its `words` row; its
reverse schedule is a row in `cards`, keyed `(word_id, direction)` — Anki's
note/card split, started with the one extra direction. The two never share a
schedule: recall is harder than recognition, and one set of columns would let
them push each other around.

- **The first grade creates the card.** There is no row until a word's first
  reverse review, and that review is one `INSERT … SELECT … FROM words … ON
  CONFLICT DO NOTHING`. Selecting from `words` scopes it to the reader's word;
  the conflict is the compare-and-swap for "no card yet". The client says it
  saw no card by sending `expectedNextReviewAt: null`, which only a reverse
  grade may send. Later grades use the same millisecond guard as forward ones,
  on `cards`. `created_at` is therefore the first review's date, and the daily
  cap on new reverse cards counts it.
- **Unlocking is a one-way door.** A word needs forward `review_count >= 2` to
  get its first reverse review; once its card exists, a forward lapse does not
  take it away. That rule and the daily cap are the browser's
  (`app/lib/reverse.js`); the server creates a card for any word of the
  reader's. A stale tab can at worst start one card early or a few over the
  cap, which is not worth a second count in the insert.
- **The browser sees it nested** as `w.reverse` (null for none), from a
  `LEFT JOIN` in `GET /api/words`, and a reverse grade answers
  `{ id, reverse: {…} }` through `pickCardSchedule`. The forward fields keep
  their names, so nothing that reads them changed. If `cards` is missing (the
  schema not re-run), the list is served without it rather than failing.
- **Not yet on the bot or MCP.** Both still see the forward schedule only, and
  their text describes only that, which stays true. The bot's callback
  signature covers word id and forward `next_review_at`; giving the bot reverse
  cards means adding the direction to it, or a forward signature could grade a
  reverse card.
- **Ungraded practice is the fallback.** Once nothing is due and today's new
  cards are used up, the same entry point offers `reverse-practice`: Again /
  Got it, a miss requeued in the pass, nothing written and no reverse
  schedule read, tagged "not graded". It keeps the sibling rule, as the old
  pass did not: a word whose forward card is due is held out of practice too. It is the pass that existed before reverse cards had
  schedules, kept because a reader with time left should not be turned away.
- **`review_log`** gets one row per landed grade, either direction, from both
  surfaces (`gradeWord` writes it; the web route defers it to `after()`). A
  failed append goes to Sentry, not to the caller: the schedule is written by
  then, and failing the request would only send the retry into the guard.
  Deleting a word deletes its rows. It exists so the next question about history — a lapse
  count, another algorithm — is not counted only from its own migration, as
  `lapses` had to be.

### Labels

Labels group words — a book chapter, a topic — so a pass can be narrowed to
one group. They are `words.labels`, a plain `TEXT[]`: the browser loads
every word and filters there, so no label needs to be a row of its own.

- **Case-insensitive, spelling kept.** A label is stored as typed, and every
  comparison (`lib/shared/labels.js`) and every statement writing the column
  matches on `lower()`. Two words can still disagree on case, because an add
  checks only its own word's labels; `allLabels()` folds them, and a rename
  rewrites the spelling everywhere.
- **Edits are changes, not lists.** `PATCH /api/words` takes `addLabels` /
  `removeLabels` and computes the new array from the row's own column inside
  the `UPDATE`, so two edits racing onto one word both land. A save carrying
  labels (`POST`) adds to a re-saved word's labels, never replaces them.
  Replies carry `{ id, labels }` and `useWords` merges only `labels`.
- **The cap is a CHECK on the column** (`MAX_LABELS_PER_WORD`, 20), because
  only the database sees the total once two adds race; the routes turn its
  `check_violation` into a 422. A test holds the constant and the schema in
  step.
- **POST names the column only when a save carries labels.** A database that
  has not had the migration still takes ordinary saves, rather than failing
  every insert while `SELECT *` keeps the list loading.
- **Tagging happens in two places.** While reading, an *active label*
  (`useActiveLabel`, set from the bar on the read stage) goes with every word
  Add saves, and a word already on the list gets "+ Label X" in its popup;
  its failure goes to `Notice`, since the popup can be closed before it lands.
  In `WordList`, each row has chips and "+ label", and the filter row narrows
  the list to one label and offers rename and remove. A label write there
  holds every other label control until it answers, is told in the list's own
  alert, and is handed to `onLost` (then `Notice`) if the list was closed
  first.
- **Escape in a field inside a dialog.** `useDialog` handles Escape on
  `document` in the capture phase, before any field sees it, so `LabelInput`
  carries `data-own-escape` and `useDialog` leaves such keys alone. Without
  it, Escape in "+ label" closed the whole word list.
- A label typed in another case is saved under the spelling already in use
  (`LabelInput` maps it), so the UI does not create near-duplicates; the
  server would merge them on one word but not across words.
- **Review can be narrowed to one label** from a row of chips on the home
  screen, each with its count of words due. `reviewLabel` in `LukuApp` is
  held for the sitting and not stored, since a narrowed list left over from
  yesterday would read "all caught up" while other words wait. Every pass
  drawn from home (due, repeat, reverse, ungraded practice) and the stage
  buttons that start them draw from the scope, and the review header names
  it. The new-words pass is not narrowed, since it is this scan's words.
  `reverse.js` takes it as a `scope` predicate, but counts the daily cap on
  new reverse cards over the whole list, or switching labels would start ten
  more per label. A rename moves the scope with it; a label no word carries
  any more falls back to every word.
- **MCP reads them, never writes them.** `list_words` returns each card's
  `labels` and takes a `label` that narrows any filter, as one more condition
  in each of its statements, written so a null label passes everything.
  `update_word` still names its four columns and no more. Unlike `POST`, its
  reads name the column on every call, so a database without the migration
  fails them, as it would without `lapses`. No index: a user's
  rows are already narrowed by `user_id`, and an `unnest` per row of one
  vocabulary costs nothing worth one. Not on the bot yet.

### Telegram bot

Optional. Setup lives in the README; the security model is what matters when
changing it:

- The webhook route's `X-Telegram-Bot-Api-Secret-Token` check is the **only**
  authentication step. It authenticates *Telegram*, not the user — which is
  what makes `from.id` trustworthy as a lookup key downstream. Never add an
  endpoint that accepts a Telegram user id from an untrusted caller.
- Inline-keyboard `callback_data` is signed with an HMAC over the card's
  *current* `next_review_at`, so grading a card invalidates its own buttons.
  That is what makes the stateless review flow safe against Telegram's retries
  and against taps on old messages.
- Link codes are single-use, 10-minute, and stored hashed.
- The webhook always returns 200 once authenticated; a non-2xx makes Telegram
  redeliver the same update on a schedule.
- `/help` is answered before `getDb()` is called, so it stays a database-free
  connectivity test when a deployment is misconfigured. Keep it that way.
- A review session keeps **no** stored state — the next card is derived from
  SQL each turn. The web app's same-session requeue of failed cards
  (`useReview.js`) is approximated by the schedule instead: *Again* makes a
  card due in `AGAIN_DELAY_MINUTES` (10, `lib/srs.js`), so it comes round
  again in a chat session still going by then; a session that runs out first
  ends by saying how many are coming back. That applies to web grades too.
  "Missed" means `review_count = 0`, never just "due within the window": a
  card passed days ago can fall due minutes after a session ends, and the
  closing message counts those separately, as due later in the reader's local
  day (`countComingDue`, `lib/reviews.js`).
- Due cards come up in **random order**, on both surfaces: cards graded in
  one sitting fall due seconds apart and would otherwise replay that order
  every session. The bot draws a random due card each turn (`listDueWords`),
  which needs no stored state because a graded card leaves the due set; cards
  failed within `SITTING_MINUTES` are held back to the end, as oldest-first
  used to do. The web due pass shuffles its queue in `handleStartReview`.

### Push reminders

Optional: on when `VAPID_PRIVATE_KEY` and an https `APP_URL` are set. Setup is
in the README. What matters when changing it:

- **iOS allows push only in the Home Screen app**, and only asks for permission
  from a tap. `pushSupport()` (`app/lib/push.js`) tells that apart from no
  support at all, and the panel shows the install steps instead of a button
  that cannot work. Never ask on load: a refusal is permanent until the reader
  digs through Settings.
- **One row per device, not per user.** Each carries its own hour, timezone and
  `last_reminded_on`. `localStorage` holds whether *this* device wants
  reminders, and every open makes the subscription and the row follow it, which
  is what repairs a changed key, a new timezone or a subscription iOS dropped.
- **A subscription belongs to the browser, not the account.** Signing out has to
  stop it (`releaseDevice()`, on every screen that signs out), and a visit by an
  account that has no reminders on here stops any it finds, for the reader whose
  session simply expired. Otherwise one reader's count goes on arriving for
  the next.
- **The server POSTs to a URL the browser supplied**, so `isPushEndpoint` allows
  only the known push services' hosts and `sendPush` refuses redirects. Without
  both, the route is a way to make the server call anything. Adding a browser
  means adding its host there.
- **The endpoint is a credential.** It goes in request bodies, never a query
  string, and `lib/redact.js` strips it from Sentry events, whole or in the
  pieces (`server.address`, `url.path`, `url.query`) a span records.
- **Every push must show something.** Safari withdraws permission from a site
  whose push shows nothing, so `public/sw.js` has a fallback for a message it
  cannot read. The text carries no words from the list; it is on a lock screen.
- **The worker has no cache and no fetch handler**, so it can never serve a
  stale app. Keep it so. It is served as is: no imports, no bundling.
- **A tap never reloads a running app.** The worker messages it, and
  `useReviewRequest` starts the review only from home or a finished pass, with
  no dialog open. Loading `/?review=due` into it would discard a scanned page.
  That is also why Declarative Web Push is not used: it can only navigate.
- **Delivery follows the bot's rules**, in the same hourly run: claim before
  sending, release only on a definite refusal, keep the claim when there was no
  answer. A 404 or 410 deletes the row. The two channels do not know about each
  other, so a reader with both gets both.
- The first reminder is never on the spot: a device whose hour has already
  begun is stamped as reminded today when it is turned on.

### MCP server

Optional, and the second non-session entry point after the Telegram webhook.
`/api/mcp` exposes the signed-in user's vocabulary to an MCP client (Claude
Desktop, Claude Code) so cards can be refined in a chat — translations, part of
speech and example sentences. Setup is in the README; the security model is
what matters when changing it:

- **The bearer token is the only authentication step.** An MCP client is not a
  browser and carries no Neon Auth cookie, so `getAuth().getSession()` cannot
  authenticate it and this route deliberately does not call it. That check is
  what makes the `user_id` it resolves trustworthy downstream, exactly as the
  webhook secret is what makes Telegram's `from.id` trustworthy. Never add an
  endpoint here that takes a user id from a caller.
- **Two credentials, one identity.** A `mcp_pat_` token is minted by
  `/api/mcp/tokens`, which *is* session-authenticated, and the `user_id` frozen
  into the row is whatever `getSession()` reported at that moment. An OAuth
  access token is issued by Neon Auth itself after the reader signs in on
  `/oauth/login` and approves on `/oauth/consent`; its `sub` is the same user
  id. Either way, signing in with Google is what decides whose vocabulary a
  credential reaches.
- **Keep the auth seam one function wide.** The route's only auth step is
  `authenticate()` (`lib/mcp/authenticate.js`): "header → `user_id`". The
  `mcp_pat_` prefix routes a token to the hashed lookup and anything else to
  the verifier, so a panel token never waits on Neon and an access token never
  touches the database. Neither `lib/mcp/protocol.js` nor `lib/mcp/tools.js`
  knows which credential it was; they take a `userId`.
- **OAuth is opt-in per deployment, through `MCP_OAUTH_RESOURCE`.** It is the
  token's audience and must equal the MCP server URL set on the Neon branch
  exactly, so it stays off until both sides are configured: unset, no challenge
  names the metadata and `/.well-known/oauth-protected-resource` is a 404. An
  unreachable Neon must surface as an error, never as a 401 — a 401 tells the
  client to discard a good token and send the reader through sign-in again.
- **The metadata route lives in `app/api/`, behind a rewrite.** RFC 9728 fixes
  the URL under `/.well-known`, but the `lib/` boundary treats everything under
  `app/` outside `app/api/` as browser code, so `next.config.mjs` rewrites the
  public URL onto `/api/mcp/metadata`. It builds the document from the verifier
  rather than using `@neon/oauth`'s handler, which matches on the request path
  and would see the rewritten one.
- Tokens are stored **hashed**, never expire, and are revoked. Only
  `left(token_hash, 8)` ever reaches the browser, so the panel can list and
  revoke without being handed a credential.
- **The writable surface is four columns**: `translations`, `pos`, `example`,
  `example_translation`. `updateWordContent` names those and no more, so
  refining a card cannot reschedule it, rename its base form or touch its
  recorded inflections. That is the promise the tool descriptions make to the
  reader, and `lib/__tests__/words.test.js` is what holds it.
- The protocol is **hand-rolled** (`lib/mcp/protocol.js`) rather than taken from
  `@modelcontextprotocol/sdk` — tools plus read-only skill resources come to
  ten JSON-RPC methods, and sessions, SSE and sampling would all go unused. The cost is ours:
  `PROTOCOL_VERSION` is what we claim to speak, and a spec revision is a
  deliberate change.
- **The server describes its own scheduling, twice over.**
  `lib/mcp/instructions.js` is returned as `InitializeResult.instructions`, the
  spec's slot for "how to use this server", and `SCHEDULE_FIELD_GUIDE` in
  `lib/mcp/tools.js` restates the field semantics in the `list_words` and
  `get_word` descriptions. The duplication is deliberate: `instructions` support
  is uneven across clients, while a tool description always arrives. What both
  exist to prevent is a specific wrong guess — Luku is **simplified SM-2, not
  FSRS**, and `review_count` is a streak of consecutive passes that *Again*
  resets to 0, not a lifetime total, so a client left to assume reads a
  just-failed card as a brand new one.
- **Every number in that text is interpolated from `lib/srs.js`**, never typed:
  `easeDelta`, `DEFAULT_EASE_FACTOR` and `MIN_EASE_FACTOR` exist to be quoted.
  Tuning the algorithm then updates its own documentation, and
  `lib/mcp/__tests__/instructions.test.js` fails if a number is pasted in as a
  literal. `calcSRS` keeps the ease arithmetic inline rather than calling
  `easeDelta` — regrouping it shifts the result by one float bit for about a
  third of inputs, and values already in the column are not worth moving for a
  tidier line; a test in `lib/__tests__/srs.test.js` holds the two in step.
- **`ease_factor` is returned although nothing can write it**, which reverses the
  first cut's judgement that it was noise. Nothing counts lapses and every
  failure resets `review_count`, so it is the only durable record of difficulty
  there was — `filter: "difficult"` orders by it and returns only cards below the
  starting value, i.e. ones that have lost ground. Don't invert that into "the
  default means never graded": easy answers push the factor above it, and a
  long mix accumulates back onto it exactly — seven Easy cancel five Hard. It is not a new
  disclosure: `SCHEDULE_FIELDS` already sends it to the browser on every grade.
- **`lapses` exists because `ease_factor` saturates.** An *Again* costs 0.54, so
  three failures put a card on the 1.3 floor and every later failure moves
  nothing; on a real 333-card collection that left ~170 cards pinned there and
  mutually indistinguishable, which is what made `difficult` rank poorly. So
  `lapses` is the **tiebreak within an ease level**
  (`ORDER BY ease_factor ASC, lapses DESC, …`), not the leading term — leading
  with it would let a card failed once since the column existed outrank one
  failed twenty times before it. It counts from its migration forward and
  cannot be back-filled, because each failure overwrote the only count there
  was. It *is* in `SCHEDULE_FIELDS`: the word list loads with `SELECT *` and so
  already carries the column, and a grade that did not return it would leave
  the browser's copy one behind.
- **`filter: "lapsed"` is the sharp question.** `difficult` answers "has ever
  lost ground", which on a well-used collection is most of the list (270 of 333
  on the author's). `review_count = 0 AND ease_factor < DEFAULT` is "failed at
  its last review" — `review_count` reaches 0 only after a failure or before
  the first review, and the ease condition rules the second out.
- **`filter: "due"` orders by `next_review_at`**, every card, so one ascending
  sort gives both "most overdue" and "coming due soonest". It also returns
  `due_now`, the count already due against the database's `NOW()`, because a
  chat client has no reliable clock to say where overdue ends.
- A tool that refuses or finds nothing answers with `isError: true` inside a
  successful result, because the model is meant to read it and try again. Only a
  broken envelope is a JSON-RPC error.
- **Every Claude surface can reach it with a panel token**, by two different
  routes, which is why the panel names both. With OAuth on, a client that
  supports it needs only the URL. Claude Code takes the `Authorization` header on the
  command line. Claude Desktop, claude.ai and mobile take it as a *custom
  connector* with authentication "No sign-in" and the token under **Request
  headers** — "no sign-in" there means no OAuth, not no credential. Their
  config files only launch local stdio servers, so the connector dialog is the
  route, and where its **Request headers** section is missing (it is in beta)
  the `mcp-remote` bridge stands in. The README has both and the failure
  symptoms.
- A connector's requests come from **Anthropic's egress range**
  (`160.79.104.0/21`), not the reader's machine, so the deployment has to be
  publicly reachable. `localhost` works in Claude Code and cannot work as a
  connector — worth knowing before debugging a connector against `npm run dev`.
- **Skills are served twice over, from one folder.** `skills/` holds ordinary
  Agent Skills directories; `lib/mcp/skills.js` serves them through the Skills
  extension (SEP-2640: `skill://` resources, `skills/list`, `skills/get`,
  sha256 digest and size per file) and `list_skills` / `read_skill` restate them
  as tools, because few clients load MCP skills yet and a tool always reaches
  the model. The
  tool descriptions are what make a model look, so they say *when* to check.
  A host verifies digests, sizes and the frontmatter against its own YAML
  parse, so `parseFrontmatter` takes only flat `key: value` lines and throws on
  anything a real parser would read differently. Skills are not per-user, so
  nothing there takes a `userId`. The folder is read at runtime, which is why
  `next.config.mjs` traces `skills/` into the route — drop that and every
  skills call on a deployment fails. A skill pointer was tried in
  `INSTRUCTIONS` and cut: the length budget there is real, and `list_skills`'
  description already carries it.
- An MCP write does **not** push to an open browser tab: a refined card shows
  stale until the tab next fetches the list, which it does when it comes back
  into view (see *A tab left open*). `useReview` self-corrects for a word
  deleted elsewhere; an edited one is not worth a subscription.

### API Key Handling

- Users enter their Anthropic API key on first load
- Key is persisted to `localStorage` (not server-side), under a key carrying
  the account's own id. Both hooks take a `userId` for that reason: one shared
  name handed the key to whoever signed in next on a shared browser, and every
  translation was then billed to its owner with nothing on screen to say so
- The server route (`route.js`) receives the key per-request and forwards it to Anthropic
- Optional, **development only**: set `ANTHROPIC_API_KEY` in `.env.local` and
  `/api/claude` falls back to it, while `useServerKey` (a `GET` on the same
  route) lets the client skip the key screen. The browser never sees the key:
  `callClaude()` simply omits `apiKey`, which the `SERVER_KEY` sentinel in
  `app/lib/utils.js` stands for client-side.
- `route.js` reads that variable only when `NODE_ENV !== "production"`, so a
  deployment ignores it however it is set. Don't "fix" that: a deployed
  fallback is spent by whoever is signed in, not by whoever owns the key, and
  the owner gets no per-user visibility or limit. If a shared key is ever
  wanted, it needs a per-user quota, not this variable.
- Each successful call's `usage` token counts go to `claude_usage`
  (`lib/usage.js`), written in `after()` so a failed insert never costs the
  reply. Tokens, not dollars — compute cost at query time. `kind` is a
  client-supplied label (`translate` / `ocr` / `example`, else `other`); no
  prompt or reply text is stored.
- **`/api/claude` requires a session** regardless, which stops the route being
  an open relay to Anthropic for anyone who finds the path.

### Styling Conventions

- Dark theme with background `#0f1117`
- Primary color gradient: `#4a7c9e` → `#2d5a7a`
- Part-of-speech colors: verb=green, noun=warm, adjective=blue, adverb=purple
- All styles are inline objects (no CSS files or CSS-in-JS library)
- Two shared button style objects (`Bp` = primary, `Bg` = ghost) are imported from `app/lib/styles.js`, beside `headerBar`

## Common Patterns

- No external state management (no Redux, Zustand, etc.)
- Claude API responses for translations are parsed as JSON with a regex fallback for markdown fences
- Optimistic UI updates for word add/delete with server-side rollback on
  failure. The rollback covers the *display* too: the popup's "✓ Added to
  review" is withdrawn when the save is refused, because the word list is the
  only other place the reader would find out
- Every write that fails leaves a line in `Notice` — what the reader lost,
  never why, and never what the `catch` cannot know: a refusal and a response
  lost after the write committed are indistinguishable there. A failure raised
  inside a dialog is reported by that dialog (`WordList` owns its delete
  error), because a page-level banner beneath an `aria-modal` overlay is
  unreachable and unannounced. The cause goes to Sentry through `reportClientError()`
  (`app/lib/report.js`), which the browser needs because `onRequestError` only
  sees requests that reached a route handler. A deployment whose database never
  had `db/schema.sql` re-run fails exactly this way, and `SELECT *` names no
  columns — so a half-applied schema serves the word list happily and rejects
  every insert, which is why the withdrawn "✓" matters
- `useReview` self-corrects the queue when a word is deleted externally (e.g. another tab)
- **A tab left open** catches up with the bot and other devices twice over.
  `useWords` fetches the list again when the tab comes back into view (at most
  every `REFRESH_MIN_INTERVAL_MS`), replacing it in place with no loading
  state, and drops the reply if any local change landed while it was out — a
  load, unlike a write's reply, has no columns of its own to merge. And every
  web grade carries `expectedNextReviewAt`, the schedule the pass showed, so
  a card graded elsewhere since is refused with a 409 and its current schedule
  instead of being graded a second time from it. That value comes from the
  pass, not the live row: guarding on a schedule a refresh just brought in
  would let the double grade through. A due or reverse pass also skips, unanswered, a
  card a refresh shows has moved on since the pass began (not while a grade is
  out, when the moved-on row may be that grade's own). Before all this, the due
  count only ever grew and a stale tab silently re-graded cards already
  reviewed on the bot
- SRS reads and writes go through `lib/reviews.js` so the web app and the bot share one path
- Tests mock at the boundary: `vi.stubGlobal("fetch", ...)` for network, and
  `lib/__tests__/helpers/fakeSql.js` for the tagged-template query function

## Before opening or pushing to a PR

Run `/pre-pr-review` (`.claude/skills/pre-pr-review/`). It walks
`checklist.md` — these practices turned into questions, selected by the paths
the diff touches — plus `/code-review`, fixes what it finds, and records the
pass for the commit. When the diff changes what is drawn, it also shoots the
affected screens at phone width (`screenshots/harness.mjs` runs the app with
fixture data and no backend), checks every image for wrapping, off-centre
icons, overlap and clipped text, and then shows them to the human. A `PreToolUse` hook (`.claude/hooks/require-review.mjs`)
refuses Claude's own PR-creation tool calls from a commit with no recorded
pass. It cannot see the Claude app's **Create PR** button or GitHub's UI, so
a PR opened that way has not been reviewed: run the skill on it. After a PR's review
lands, `/pre-pr-review learn <PR>` reads the threads and adds what the
checklist missed to `findings.md`, promoting a pattern into the checklist once
it recurs; declined findings become its *Proportion* lines.

## Before pushing UI that waits on a request

Every one of these came up in review on #137, one per round, when they could
all have been answered before the first push. Answer each one for the change
in hand; `/pre-pr-review` asks them again as its *Async UI* section.

- **What else writes this row while my request is out?** A reply must update
  only the fields its own write owns. Grading once answered with the whole
  row, and a reply swapped in whole put back an example saved in the meantime.
  Return only the columns the write touched (`/api/reviews` projects through
  `lib/shared/schedule.js`), merge only those, and never replace the local row.
- **What if the component unmounts mid-request?** A reply arriving after it
  is gone must write to nothing, and a *failure* arriving after it is gone
  must still be told. If the popup was the only place an error is shown, hand
  it to `Notice` when the popup is gone (see `onSaveLost` in `ExamplePicker`).
  Don't let the reader close the one place a pending failure would appear.
- **What decides whether this UI is open, and does every way out reset it?**
  State tied to "the current card" must clear on every path off that card:
  grade, skip, delete, a pass restarted from the header, a stage switch. Keying
  on queue position alone collides when the same word comes back at the
  same index. Prefer one rule ("closes whenever the answer hides") to wrapping
  each exit.
- **Does it survive Strict Mode?** The App Router runs every effect
  setup → cleanup → setup in development. An effect that *starts* a paid
  request must be cancellable before it is sent (a cleared zero-delay timer),
  not merely have its reply ignored.
- **Keyboard: where does focus go, and who else hears this key?** Closing
  something that holds focus must return focus to what opened it, after
  the closing render, since a still-disabled button cannot take focus. Handle
  keys on the element, not `window`: `HeaderMenu` already listens for Escape
  on `document`, so a second global listener closes two things with one
  press. (`useDialog` catches Escape on `document` in the capture phase and
  stops it, which is the one global handler that is meant to win.)
- **Does the state live as long as the UI's promise?** "Never offers the same
  example twice" needs a list that outlives the popup it was shown in.
- **Can each test fail for the reason its name gives?** Values that are meant
  to differ (request body vs stored row) must differ in the fixture, and a new
  test should be seen failing without the change it covers.

Not every finding a reviewer raises is worth code. Before building a fix for
a race, trace a realistic path to it: a sub-second request that has to outlast
deliberate human navigation, with a worst case of a stale screen until the
next load, is not worth a lifted lock or a versioned write. Say so on the
thread instead.

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | Neon pooled connection string |
| `NEON_AUTH_BASE_URL` | Yes | Neon Auth base URL. The Vercel–Neon integration sets `VITE_NEON_AUTH_URL` instead, which `lib/auth/server.js` copies across |
| `NEON_AUTH_COOKIE_SECRET` | Yes | Signs Neon Auth's session-cache cookie; at least 32 characters (`openssl rand -base64 32`). Without it sign-in reports itself unavailable and every session route returns 500; the cause is in the server log and Sentry |
| `MCP_OAUTH_RESOURCE` | No | Turns on OAuth sign-in for the MCP server. The MCP endpoint's public URL (`https://<app>/api/mcp`), set as the **Server URL** in the MCP server section of the Neon branch's OAuth provider (not under Resource URLs); it becomes the token's `aud`, so it must match exactly. Unset, panel tokens are the only credential |
| `ANTHROPIC_API_KEY` | No | **Development only.** `/api/claude` falls back to it and the client skips the key screen; a key the user typed still wins. Ignored when `NODE_ENV=production`, so a deployment never spends one key on every signed-in user |
| `TELEGRAM_BOT_TOKEN` | No | Telegram bot only. The most sensitive secret here — it grants full control of the bot |
| `TELEGRAM_BOT_USERNAME` | No | Telegram bot only; used to build the `t.me` deep link |
| `TELEGRAM_WEBHOOK_SECRET` | No | Telegram bot only; also derives the callback signing key |
| `CRON_SECRET` | No | Bearer token for `/api/telegram/cron`, which sends both the Telegram and the push reminders. Vercel fixes the name and sends it with every scheduled run. Production only: a preview with its own database copy would send reminders twice |
| `TELEGRAM_CRON_SECRET` | No | The same, as the old Val Town trigger sends it. Remove it, here and in the route, after Val Town shuts down on 10 January 2027 |
| `VAPID_PRIVATE_KEY` | No | Turns on push reminders. 32 random bytes in base64 (`openssl rand -base64 32`); the public key is derived from it. Changing it silences each device until Luku is next opened there |
| `APP_URL` | No | Public base URL, linked in bot messages; unset, they say "open the app" with no link rather than guess a domain. Push reminders need it to be https (`VERCEL_PROJECT_PRODUCTION_URL` stands in) |
| `SENTRY_TRACES_SAMPLE_RATE` | No | Server/edge trace sampling, 0–1. Defaults to 1 outside production, 0.1 in it |
| `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` | No | The browser's copy of the same, inlined at build time |

## Deployment

Designed for Vercel — connect the GitHub repo, add the Neon integration, and run
`db/schema.sql` once in the Neon SQL editor. The Telegram bot additionally needs
its webhook registered (`npm run telegram:webhook -- <url>`; `npm run
telegram:status` shows what is currently registered) and `CRON_SECRET` for the
reminder cron.

Functions are pinned to `lhr1` (London) in `vercel.json`, next to the Neon
database (`aws-eu-west-2`). The HTTP driver makes one request per query, and a
session check calls Neon Auth whenever its 5-minute session cookie has lapsed,
so a function in Vercel's default `iad1` crossed the Atlantic on each of
those. Warm API requests measured from Stockholm took about 260 ms there and
roughly half that from `lhr1`. If the database ever moves, move this with it.
The `x-vercel-id` response header names the region a request ran in
(`<edge>::<function region>::<id>`).

The reminder cron is triggered hourly by Vercel Schedules (`schedules` in
`vercel.json`), which on Hobby starts a run up to 15 minutes after the hour.
**Do not move this back to a GitHub Actions `schedule:` workflow** — that is
where it first lived and it failed badly: GitHub drops scheduled runs under
load, delivering as few as 1-2 of 24 requested runs a day, which is enough to
miss a user's reminder window entirely. The README records the measurements and
the old workflow. Val Town ran it after that, until it announced its shutdown.
Each scheduled run checks in with a Sentry cron monitor (`reminders`), sent
only for requests carrying Vercel's `x-vercel-cron-schedule` header; keep that,
because a run that was skipped or refused with a 401 is otherwise
indistinguishable from an hour with nobody due. The monitor's schedule is
restated in the route, and a test holds it to `vercel.json`.

When debugging a missing reminder, first establish that a run actually
*happened*. Reminder delivery is idempotent per user per local day
(`sendReminders` claims each user via `last_reminded_on` before sending), so
extra triggers are safe to add, but a scheduler that skipped leaves no failed
run — just an absence.
