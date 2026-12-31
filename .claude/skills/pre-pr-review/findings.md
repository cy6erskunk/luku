# Review findings log

What reviews of Luku PRs actually found, kept so the pre-PR review can ask
the question next time instead of a reviewer asking it after the push.
`SKILL.md` (*Mode: learn*) says how entries are added and promoted.

**Learned from:** #107, #108, #109, #120, #137, #140, #152, #153, #155, #156, #161, #165

Status is one of:

- `promoted` — its check is in `checklist.md`, which cites this number
- `open` — seen once, not yet a checklist item; the review still reads it
- `declined` — not worth code; it lives on as a **Proportion** line

Entry format:

```
## F<n> — <the pattern, in a line>
PR #<n> · <reviewer> · <area> · <fixed|declined|wrong> · <status>
What happened: <the concrete defect and its worst outcome>
Missed because: <why the author didn't see it>
Check: <the question that would have caught it, phrased for the class of bug>
```

---

## F1 — A persisted value read before React computed it
PR #107 · Copilot · hooks / localStorage · fixed · promoted
What happened: `useSession` wrote to localStorage inside its setter wrapper,
before React ran the functional updater, so it stored the literal string
`"undefined"` and every scan's cache was lost on reload.
Missed because: in-memory state was always right; only the stored copy was
wrong, and no test parsed it back.
Check: is anything derived from new state read before React has applied it?
Persist from an effect keyed on the state, and test what was stored, not what
is rendered.

## F2 — A client-side catch that reaches nobody
PR #109 · Copilot · client error reporting · fixed (4 sites) · promoted
What happened: client catches only called `console.error`; the browser config
has no console integration and `onRequestError` never sees a fetch that
failed in the browser, so the failures the PR promised to report weren't.
Missed because: the docs said they were reported.
Check: does every new browser-side `catch` call `reportClientError()`?

## F3 — A failure message that asserts what the catch cannot know
PR #109 · Copilot · Notice wording · fixed · promoted
What happened: "it is not on your list" shown when the base form was already
saved (`wasPreexisting`); "the card stays due" and an invitation to retry
when the response, not the write, may be what was lost — a retry then grades
twice.
Missed because: the message was written for the refusal case only.
Check: for each failure message, is it true both if the write was refused and
if it committed and the reply was lost? Is it true for an already-saved row?

## F4 — A late reply writes onto a screen the reader has left
PR #109 · Copilot · async UI · fixed · promoted
What happened: a failed grade's notice appeared on the scan screen after the
reader moved on; the save path was guarded against a new scan but not a stage
change.
Missed because: one exit path was guarded, the others weren't enumerated.
Check: list every way the reader can leave while the request is out; does a
reply (and a failure) arriving after each one land somewhere true?

## F5 — An error banner outside the modal that raised it
PR #109 · Copilot · accessibility · fixed · promoted
What happened: a delete failure from inside `WordList` rendered as a page
`Notice` beneath an `aria-modal` overlay — visible, but unannounced and
unreachable by keyboard. Introduced by the fix to an earlier finding.
Missed because: checked visually, not with the focus trap in mind.
Check: if this failure can be raised while a dialog is open, is it reported
inside that dialog?

## F6 — UI state keyed on queue position collides across passes
PR #137 · Copilot · async UI · fixed · promoted
What happened: the example picker's open state was keyed on queue index; the
same word at the same index in the next pass reopened it on reveal and sent a
paid Claude request with no click.
Missed because: exits were wrapped one by one and the pass transition was
never one of them.
Check: what decides whether this UI is open, and does every path off the card
— grade, skip, delete, restart, stage switch, next pass — reset it? Prefer one
rule over wrapping each exit.

## F7 — A reply applied wholesale over a column another write owns
PR #137 (follow-ups #140, #153) · Copilot · async UI / API shape · fixed · promoted
What happened: grading while an accepted example's PATCH was in flight; the
grade reply replaced the whole local row and put the old example back.
Missed because: the reply was treated as "the row" rather than "what this
write changed".
Check: does each reply update only the columns its own write owns, merged —
never a replaced row? Does the endpoint return only those columns?

## F8 — A paid request started from an effect, doubled by Strict Mode
PR #137 · Copilot · React effects · fixed · promoted
What happened: the picker fetched in a mount effect; Strict Mode's
setup → cleanup → setup sent two Claude requests in development, and ignoring
the first reply did not unsend it.
Missed because: the cleanup ignored the reply, which looked like enough.
Check: can an effect that starts a billable request be cancelled before it is
sent (cleared zero-delay timer), not just have its reply ignored?

## F9 — A second global key listener
PR #137 · Copilot · keyboard · fixed · promoted
What happened: Escape on `window` in the picker fired after `HeaderMenu`'s
`document` listener, closing both with one press and moving focus wrongly.
Missed because: the existing listener wasn't looked for.
Check: are keys handled on the element? Does anything else (`HeaderMenu`,
`useDialog`) already hear this key?

## F10 — Remount race through deliberate navigation
PR #137 · Copilot · async UI · declined · declined
What happened: a sub-second PATCH would have to outlast leaving review,
returning and revealing the same card; worst case a stale local copy until the
next load, database correct.
Why declined: per-word serialization in `useWords` or versioned writes cost
far more than that window. Same finding raised twice from different entry
points.
Check: (Proportion) trace the path and state the worst outcome before
building for a race.

## F11 — The likeliest failure happens above the `try` that handles it
PR #156 · Claude review · API route · fixed · promoted
What happened: `/api/mcp` resolved the bearer token before its `try`; on a
deployment missing `mcp_tokens` (schema not re-run — the usual case) every
request, `initialize` included, got Next's HTML 500 instead of a JSON-RPC
error.
Missed because: the `try` was read as covering "the database", and the first
query was outside it.
Check: does every `await` that can throw — `getDb()`, auth, the first query —
sit inside the path that turns it into the route's error shape and reports
it? What does this route do on a database that never ran the new migration?

## F12 — An unverified claim about an external product, copied to four places
PR #156 · Claude review · docs / UI copy · fixed (twice) · promoted
What happened: "add it to Claude Desktop's config with a header" was wrong;
the correction ("connectors are OAuth-only") was also wrong. Each version sat
in the README, `CLAUDE.md`, the panel and a commit message.
Missed because: written from memory of a product that changes.
Check: is every claim about a third-party product checked against its current
docs, or tried? Where does the same claim appear, and does every copy change
together?

## F13 — A troubleshooting tip for a state this change can't produce
PR #156 · Claude review · docs · fixed · promoted
What happened: the README warned about a half-applied `words` schema; the PR
added no `words` columns. The real symptom (missing `mcp_tokens`) was
undocumented.
Missed because: reasoning copied from the `SELECT *` case in `CLAUDE.md`.
Check: can this change actually produce each symptom its docs describe, and
is its own likeliest failure among them?

## F14 — A lookup whose match rules disagree with the constraint
PR #156 · Claude review · SQL · fixed · promoted
What happened: case-insensitive `get_word` match against a case-sensitive
`UNIQUE (user_id, base)`, with `LIMIT 1` and no `ORDER BY` — "Suomi" and
"suomi" both exist, and which one came back was arbitrary.
Missed because: the constraint wasn't reread.
Check: does every `LIMIT 1` have an `ORDER BY` that makes it deterministic?
Does the match agree with the uniqueness constraint it relies on?

## F15 — A protocol error code from memory
PR #156 · Claude review · MCP protocol · fixed · open
What happened: bad params answered with `-32600` (Invalid Request) instead
of `-32602` (Invalid params).
Missed because: codes not checked against the JSON-RPC spec.
Check: is each protocol-level code or status the one the spec assigns?

## F16 — A file written through a heredoc mangled its content
PR #156 · Claude review · tooling · fixed · open
What happened: a `\` line continuation in the README collapsed into a run of
spaces.
Missed because: the rendered file wasn't reread.
Check: write files with the editor tools, not shell heredocs; reread any
code block in docs as it will render.

## F17 — A displayed value outlives the thing it describes
PR #156 · Claude review · UI state · fixed · promoted
What happened: after revoking the token just minted, the "copy it now" box
still offered the dead credential.
Missed because: the mint display and the revoke list were separate state.
Check: when this UI deletes or invalidates something, is every other place
on screen showing it cleared?

## F18 — An unbounded per-user resource
PR #156 · Claude review (optional) · API · fixed · open
What happened: no cap on live MCP tokens. Took a cap of 20, checked in the
same `INSERT … SELECT … WHERE count < 20` statement since the driver has no
transactions.
Check: does a new per-user table or list have a bound, and is it enforced in
one statement?

## F19 — Two lists that must agree, held together by a comment
PR #153 · review suggestion · tests · fixed · promoted
What happened: a comment beside `gradeWord`'s `UPDATE` said its columns
matched `SCHEDULE_FIELDS`; nothing enforced it. Now a test reads the SET
columns from the query through `fakeSql` and compares.
Check: when two places must stay in step, is there a test that fails if one
changes alone?

## F20 — A retracted claim surviving in one copy, and new prose with wrong arithmetic
PR #161 · Claude review · comments / MCP text · fixed · promoted
What happened: the change retracted "ease 2.5 means never graded", but the
comment on `DEFAULT_EASE_FACTOR` — the copy most likely to be believed — still
said it. The replacement ("easy and hard in equal measure returns to it") was
also wrong: one Easy and one Hard net −0.04.
Missed because: the claim wasn't grepped for; the arithmetic wasn't done.
Check: when a change retracts a claim, has every copy been found (grep
comments, docs, tool descriptions, tests)? Is each numeric claim in prose
computed, ideally as a test?

## F21 — A promise that outlives the state backing it
PR #137 · Claude review summary · UI state · fixed · promoted
What happened: "never offers the same example twice" kept its seen list in
the picker, so closing and reopening offered a rejected sentence again.
Check: does the state live as long as the promise the UI makes?

## F22 — A wording change that missed the other copy of the wording
PR #120 · Copilot · UI copy · fixed · promoted
What happened: the PR replaced "triaged" wording on the new-word badge but
left `New words triaged` on the pass's completion screen, and the test still
asserted it — the same implication the PR existed to remove.
Missed because: the phrase wasn't grepped for, and the test was updated to
match rather than read.
Check: same as F20 — a copy or claim change greps for every occurrence,
tests included.

## F23 — An enforcement claim tested against one path to the guarded action
PR #165 · user report, then self-review · tooling / docs · fixed (claim narrowed; the button is still ungated) · promoted
What happened: this skill's own hook was documented as "blocks PR creation"
in four places. The first PR it guarded was opened from the Claude app's
Create PR button, which calls GitHub without a tool call, so no hook ran and
the PR went up unreviewed.
Missed because: the hook was tested against the two tool calls it matches,
not against every way a PR actually gets opened. Same root as F4 and F6 —
the exits that weren't enumerated.
Check: when a change claims to guard or enforce something, list every path
that reaches the guarded action — tool calls, UI buttons, other clients, a
second tab — and say which ones it covers. Does the documentation claim
only those?
Promoted at once: the same review found the hook's own `gh pr create` match
missing `env gh …` and `/usr/bin/gh …`, and the marker checked against the
local branch while GitHub opens the PR from the remote one — three paths to
the guarded action in one change, with F4 and F6 behind them.

## F24 — A major dependency bump turns a security option into a silent no-op
PR #132 · self-review · dependencies / error reporting · fixed · promoted
What happened: Renovate's `@sentry/nextjs` 10 → 11 bump failed only on
Vercel, at `next.config.mjs` (`withSentryConfig` moved to
`@sentry/nextjs/config`). Fixing just that would have shipped a green build
in which `beforeSendTransaction` — the hook that strips the Telegram bot
token from fetch spans — never ran, because v11 streams spans. The same
release removed `sendDefaultPii` and widened default collection to every
HTTP body and outgoing header, which would have sent the readers' Anthropic
keys from the browser and the database password from `Neon-Connection-String`.
Missed because: CI was green — the tests mock `@sentry/nextjs`, and an
unknown or no-op init option neither throws nor warns. The one visible
failure invited a one-line fix.
Check: for a major version bump, read the migration guide against every
option, hook and default the repo configures for that package, not just the
error in front of you. Which of them would now be ignored, renamed, or
widened — and is any of them what keeps a credential out?
Promoted at once: a security property (credentials reaching a third party).

## F25 — A behaviour change leaves copy that described the old behaviour
PR (this branch, Again in ten minutes) · self-review (`/code-review`) · Telegram copy / UI · fixed · promoted
What happened: moving Again from one day to ten minutes left the bot's
closing message saying "nothing else is due today" after a session whose last
card had just been failed — due again in minutes — and a code comment saying
grading always moves a card a day out. The web answer side hid the ease line
for failed cards, because it was gated on `interval_days > 0`.
Missed because: the grep for the old claim searched for its *wording*
("1 day", "tomorrow") near "again/fail", and the stale copy said neither; it
stated a consequence ("nothing else today") that only held under the old rule.
Check: when a behaviour changes, list what the old behaviour *guaranteed*
(here: "a graded card leaves the due set for the rest of the day"), then find
every message, comment and display gate that relied on that guarantee — not
only the ones that restate the rule.

## F26 — A whole-set count read off a page that can be empty
PR (this branch, `list_words` filter "due") · self-review (`/code-review`) · MCP / database · fixed · open
What happened: `due_now`, a window count over every matching card, was read
off the first row of the page and defaulted to 0 when the page was empty. An
`offset` past the end then told a paging client that nothing was due, even
though the tool description tells it to rely on that number to separate
overdue cards from upcoming ones.
Missed because: it copied the existing `total ?? 0` pattern, where the same
gap had gone unremarked because nothing tells a client to act on `total`
alone.
Check: does any count that describes the whole result ride on the page's
rows, and what does the reply claim when the page is empty but the set is
not? Prefer leaving the field out to stating a value the query never computed.

## F27 — An optional feature's bad setting takes the required path down with it
PR (this branch, MCP OAuth) · self-review (`/code-review`) · MCP / config · fixed · open
What happened: the OAuth challenge was built at the top of the MCP route's
auth `try`, so a malformed `MCP_OAUTH_RESOURCE` threw on every request and
panel-token callers — who never touch OAuth — got `-32603` on every call.
Missed because: the code was placed for the no-header case (where the
verifier is first built) without asking who else passes through that line.
Check: when an optional feature is configured wrong, does only its own path
fail? Trace a request that does not use the feature through every line the
feature added.

## F28 — A trust prompt that shows only what the other party says about itself
PR (this branch, MCP OAuth) · self-review (`/code-review`) · OAuth consent · fixed · promoted
What happened: the consent page named the client by `client_name`, which a
dynamically registered client chooses freely, so anyone could ask for access
as "Claude" and the reader had nothing else to go on. Now it also shows the
host of the signed `redirect_uri` — where the code actually goes.
Missed because: the client_id host was added for metadata-document clients,
and dynamically registered ids, which are not URLs, fell through silently.
Check: on any screen asking the reader to grant access, is something shown
that the requesting party cannot choose for itself?
Promoted at once: a security property (who receives access to the cards).

## F29 — A resumed flow drops a parameter that sends it straight back
PR (this branch, MCP OAuth) · self-review (`/code-review`) · OAuth login · fixed · open
What happened: "Continue" on the login page replayed the authorization with
the existing session, which cannot satisfy `prompt=login` or `max_age`, so
such a request would bounce back to the same page forever.
Missed because: the happy path was read from the library's README, not from
the code that decides when authorize redirects to the login page.
Check: for a step that resumes someone else's protocol flow, which request
parameters make that flow return to this step, and does the step satisfy
them rather than only re-sending?

## F30 — A hand-rolled reader of a format that a real parser will check
PR (this branch, MCP skills) · self-review (`/code-review`) · MCP · fixed · open
What happened: `parseFrontmatter` exists so `skills/list` returns exactly
what a host's YAML parser reads from the same file, but its refusal list was
written from the cases that came to mind (`true`, `2.1`). A bare date, `0x1F`,
`.inf`, `#…` and `foo:` all passed as strings where YAML reads a timestamp,
number, null or error, and a `__proto__` key vanished on assignment. The
same pass found the directory walk publishing dotfiles and silently dropping
symlinks, and common text types served as binary.
Missed because: the parser was tested against what it should accept, not
against the other parser's view of what it accepted.
Check: when your output must match another implementation's reading of the
same input, is the accepted shape defined positively (a whitelist), and is
each edge of it tested against how the real parser reads it?

## F31 — A count in prose updated by adding to the old figure
PR (this branch, MCP skills) · self-review (`/code-review`) · CLAUDE.md · fixed · promoted
What happened: CLAUDE.md said the server was "five JSON-RPC methods". Adding
five, the first fix wrote nine, counting only `case` labels; the original
five had included `notifications/initialized`. It took a second review to
reach ten.
Missed because: the new figure was derived from the old one without
recounting what the old one counted.
Check: is the figure recounted from the code, by listing the items, rather
than adjusted from the previous figure?

## F32 — A control meant for repeated taps, left open to double-tap zoom
PR (this branch, crop nudge buttons) · self-review · UI / touch · fixed · open
What happened: the ▮ / ▬ buttons beside the crop-shape slider nudge it one
step per tap, so the natural use is several taps in a row. With no
`touch-action: manipulation`, a phone reads two quick taps as a double-tap
zoom: the second nudge is lost and the page zooms under the crop box.
Missed because: the buttons were checked for size and accessible name, as
single-press controls, and the change was only tried with a mouse.
Check: is this control meant to be pressed several times in quick
succession (a stepper, a nudge, a counter)? Then does it set
`touch-action: manipulation`, so a phone doesn't take the second tap as a
zoom?

## F33 — A model swap that kept limits measured in the old model's tokens
PR (this branch, Sonnet 5) · self-review · Claude calls · fixed · open
What happened: moving `/api/claude` from Sonnet 4.6 to Sonnet 5 changed only
the model id, but Sonnet 5's tokenizer counts the same text as ~30% more
tokens. The AI-rescan OCR call's 1500 `max_tokens` was then near enough a
dense page to truncate it with no error, and the "a third cheaper" price
claim was really nearer 13% once the extra tokens were counted.
Missed because: the change was read as a one-line id swap; the migration
notes for the target model were checked for request-shape breaks (thinking
default) but not for what a token means.
Check: does the new model share the old one's tokenizer? If not, is every
`max_tokens` and every token-based cost or budget claim rescaled with it?

## F34 — A background refetch overwrites the state a guard or a pending reply relies on
PR (this branch, stale-tab grading) · self-review (`/code-review`) · Async UI · fixed · open
What happened: adding a quiet refresh of the word list on tab focus made two
other pieces wrong at once. The grade's compare-and-swap value was read from
the live row, so a refresh that brought in a schedule set on the bot would
have let the double grade through. The new "skip a card that moved on"
check could fire while the card's own grade was in flight, because the
refresh could deliver the row that grade wrote before its reply did, and
the reply's advance would then skip a second card. Separately, the refresh
started its throttle when it was sent, so a reply it threw away still held
off the next try for 30 seconds.
Missed because: "What else writes this row while my request is out?" was
asked of the refresh's own reply, not of every other reader of the state it
replaces.
Check: when a change starts replacing state in the background, list every
value read from that state as a *baseline* (CAS guards, "has this changed?"
comparisons, throttle stamps) and every request in flight whose reply
assumes the old value. Does each one still hold when the refresh lands
first, and when it lands second?

## F35 — Input validated with `new Date()`, which parses almost anything
PR (this branch, stale-tab grading) · self-review (`/code-review`) · API · fixed · promoted
What happened: `/api/reviews` accepted `expectedNextReviewAt` if
`new Date(value)` was valid, so `"1"` passed as 2001-01-01. The guard then
missed, and a client bug was reported as "already graded" with a 409.
Missed because: "input validated before the first query" was satisfied in
form. Nobody asked what the validator lets through.
Check: for each validator, try a few junk inputs (`"1"`, `"2024"`, `""`)
and ask what the route reports for them. Where a wrong value turns into a
plausible domain answer rather than a 400, check the format, not just
whether it parses.

## F36 — A message names a cause, but its query selects only by a symptom
PR (this branch, Telegram closing message) · user report · Telegram copy / database · fixed · promoted
What happened: F25's fix told the reader "3 words you missed come back in
10 min" by counting every card due in the next ten minutes. Cards passed
days ago that happened to fall due then were counted as missed, after a
session with no misses. Once that was fixed, "nothing else is due today"
was still false for the same cards.
Missed because: F25's check asked what the old behaviour guaranteed, and
then fixed the message using the very property that guarantee had covered
("a graded card leaves the window"). Nobody asked which other rows match
the window too.
Check: when copy states *why* rows are counted ("you missed", "new", "due
today"), does the query select by that property, or only by a symptom that
other rows share? List every kind of row that can match.
Promoted: a recurrence of F25's class, reported by the user.

## F37 — SQL semantics checked only through the fake driver
PR (this branch, Telegram closing message) · self-review · database · fixed · open
What happened: `(date + 1) AT TIME ZONE tz` passed every test, because
`fakeSql` only records the text. Postgres casts a `date` to `timestamptz`
before `AT TIME ZONE` and so converts the wrong way: "local midnight" came
out at 02:00 the next day for Helsinki. A real Postgres 16 caught it before
the push; it needed `::timestamp`.
Missed because: the tests assert the query's text and values, and nothing
in the suite runs SQL.
Check: does the diff add date, time zone, interval or cast arithmetic in
SQL? Run it against a real Postgres (`/usr/lib/postgresql/*/bin` is in the
cloud container) with rows on both sides of each boundary.

## F38 — Validated by one runtime, consumed by another
PR (this branch, Telegram closing message) · self-review (`/code-review`) · Telegram / database · fixed · promoted
What happened: `isValidTimezone` accepted whatever Intl accepts, including
"+03:00". Postgres reads that in `AT TIME ZONE` with the POSIX sign, east as
west, so the local-day boundary (and the reminder cron's hour check) was
off by twice the offset.
Missed because: F35's check asks what a validator lets through, but this
validator was correct for the runtime it ran in. The value was used
somewhere else.
Check: where does a validated value actually get *interpreted*? If that's a
different runtime (Postgres vs Node, a third-party API), try the edge
inputs there.
Promoted: a recurrence of F35's class.

## F39 — A model reply trusted to have obeyed the instruction it was given
PR (this branch, alternative base form) · self-review (`/code-review`) · Claude calls · fixed · open
What happened: switching a word to its alternative dictionary form re-asked
the model with that base forced, then took the reply as obeying. A reply
that kept the old base would have left the chip offering the base already on
screen, one paid call per tap. A reply that parsed but carried no
translations would have replaced a good entry with an empty one, although
the code only guarded against JSON that didn't parse.
Missed because: the fallback was designed for "unreadable", and "readable
but not what was asked" was never considered as its own case.
Check: for each instruction a prompt gives ("use this base", "don't repeat
these"), what does the code do with a well-formed reply that ignores it? And
for each field the UI relies on, what does it do when that field is missing
from JSON that otherwise parses?

## F40 — A shared match helper asked a broader question than the new caller meant
PR (this branch, alternative base form) · self-review (`/code-review`) · UI state · fixed · open
What happened: after a switch, the "in your list" badge was computed with
`findExistingWord({ form, base })`, copied from `onWord`. The form match
found a card saved under the base just left, so the badge sat under a base
that wasn't on the list.
Missed because: the call was copied along with its arguments. In `onWord`
the form is the question asked; after a switch the question is about the
new base.
Check: when a lookup is copied to a new call site, does every key passed
still belong to the question this caller is asking?

## F41 — A redesign nests an unconditional control under new conditions
PR (this branch, review-first home) · self-review · UI / layout · fixed · open
What happened: the scan stage showed reverse practice whenever words were
eligible. The new review section rendered it only beside a due or repeat
entry, and both lists are empty while every due word is one added this
session — so the button vanished in exactly that state.
Missed because: tests and screenshots covered the states the new layout was
designed around, not every state the old one handled.
Check: for each control a layout change moves, what condition showed it
before, and is that condition still the only one gating it now?

## F42 — Invisible duplicate content satisfies a test's text query
PR #246 · self-review · tests / layout · fixed · open
What happened: the home screen's review section gained `aria-hidden`
sizer copies of its tallest layouts. `page.test.jsx`'s
`findByText("All caught up")` then resolved on the hidden copy while the list
was still loading, so the test passed without the visible state ever
appearing. The suite stayed green, which hid it.
Missed because: the author fixed the ScanStage test that broke on the
duplicate text, but a query that found *one* match (the hidden one, before the
real one rendered) did not break, so it was not looked at.
Check: when a change renders hidden or duplicate copies of text, grep every
test that queries that text — including other files — and move it to a role
query, which skips `aria-hidden` content.

## F43 — A sizer laid out in a different formatting context from what it sizes
PR #246 · second agent review · UI / layout · fixed · open
What happened: the review section's visible cell became a flex column to
centre the loader, while its invisible sizers stayed in block flow. Flex
items' margins don't collapse, so the caught-up paragraph's default top
margin stood the real content 4px taller than its sizer, and the scan
section moved on load — the jump the PR existed to remove. The re-measure
after the change skipped exactly that state.
Missed because: the change looked like it only touched the loader, so only
the loader and a few states were measured again.
Check: when content is sized by a hidden copy (or any stand-in), do both lay
out in the same formatting context — display, margins, line boxes — and was
every state measured again after the change, not just the one it was for?

## F44 — A value reaches the browser through a different serializer than its siblings
PR (this branch, reverse cards) · self-review (`/code-review`) · API / database · fixed · open
What happened: the word list nested each reverse card with
`json_build_object`, so its timestamps arrived as Postgres JSON text
(`…17.418769+00:00`) while the forward ones, returned as Dates by the driver,
arrived as `…17.418Z`. ECMAScript only promises to parse three fractional
digits; where a browser refuses more, every reverse card reads NaN — never
due, and dropped from a pass as "moved on".
Missed because: the query was checked against real Postgres, which showed the
string, and Node parsed it, so it looked fine; nobody asked which runtime
would parse it last.
Check: does each new field reach the client in the same form as the existing
fields of its type — timestamps as the driver's Dates, numbers as numbers —
or, if it takes another path (JSON built in SQL, a string column), is it
parsed only where the format is guaranteed? (Related: F38.)

## F45 — A layout stand-in sized by a cap the change removed
PR (this branch, reverse cards) · self-review (`/code-review`) · UI / layout · fixed · open
What happened: the home screen's hidden sizers held the reverse count at the
old per-session cap. The change made the count uncapped (every due card), so
after a long break a three-digit count would wrap the tag and resize the
section the sizers exist to keep still. The count is now shown as "99+".
Missed because: the sizer comment named the cap, but the cap was removed in
another file (`app/lib/reverse.js`).
Check: when a change removes or raises a limit, grep for what was sized or
validated against it — sizers, maxLength, column widths, comments naming it.

## F46 — A best-effort write awaited on the reply's path
PR (this branch, reverse cards) · self-review (`/code-review`) · API · fixed · open
What happened: the review-log append, whose failure is deliberately ignored,
was awaited before the grade's reply, adding a database round trip to every
grade. `CLAUDE.md` already puts `claude_usage` in `after()` for this reason.
Missed because: the write was correctly made non-fatal, which looked like
enough; its latency was not considered.
Check: a write whose failure the reply ignores — does the reply also not wait
for it (`after()` on the web)?

## F47 — A delayed indicator remounted by the next loading gate
PR (this branch, loading skeleton) · self-review · UI state · fixed · open
What happened: the skeleton waits 200 ms before drawing, and two gates render
it in turn (sign-in in `Luku`, then the server-key probe in `LukuApp`). Each
is a fresh mount, so for a reader with no saved key the skeleton blinked out
for the delay between them. It now starts drawn once drawn in the page load.
Missed because: each call site was right on its own; nobody traced the two
loading screens as one sequence.
Check: a component with mount-time state (a delay, an animation, a timer)
rendered from more than one place — can those places follow each other, and
does the remount reset something the reader can see?

## F48 — A third-party script sent the whole page URL, query string included
PR (this branch, Vercel Web Analytics) · self-review · dependencies / privacy · fixed · open
What happened: `<Analytics />` reports each page's full `url`, and the OAuth
consent and login screens carry the signed authorization request (`client_id`,
`redirect_uri`, `state`, `sig`) in their query string. A `beforeSend` now
strips query and hash; no page is told apart by its query.
Missed because: adding the component is a two-line change, and what it
collects was not asked about.
Check: a script or SDK that reports page loads, errors or traces — which
routes put something in the URL (a query, a hash, a path segment) that should
not leave for that vendor, and is it redacted before sending?

## F49 — Remembered state names a thing a rename or delete changed
PR (this branch, labels UI) · self-review (`/code-review`) · UI state · fixed · promoted
What happened: renaming or removing a label in the word list left the
reader's active label (`useActiveLabel`, also in localStorage) on the old
name, so the next word added while reading brought the old label back.
Missed because: the rename updated every row that showed the label; the one
place that *remembered* it was a different hook. A recurrence of F17.
Check: when this UI renames, deletes or invalidates something, is every
other place that shows *or remembers* it (other state, localStorage)
updated in the same handler?

## F50 — A focus target that the write itself takes off screen
PR (this branch, labels UI) · self-review (`/code-review`) · Accessibility · fixed · promoted
What happened: in the word list filtered to a label, removing that label
from a row removed the row, and with it the "+ label" button focus was meant
to return to; focus fell to `<body>` inside the modal.
Missed because: the return target was chosen for the unfiltered list; the
filter that hides the row after the write was not considered.
Check: where does focus go if the element it returns to is gone after the
write lands (filtered away, deleted, last of its kind)? Fall back to
something always present.
Recurred on the push reminders branch: turning reminders on removed the offer
the panel had been opened from.

## F51 — A one-slot in-flight guard silently refuses the next item
PR (this branch, labels UI) · self-review · Async UI · fixed · open
What happened: the popup's "+ Label" kept one in-flight word id and returned
early while it was set, so tapping on to the next word and pressing it did
nothing and said nothing.
Missed because: the guard was written against a double click on one word,
not two words in quick succession.
Check: an in-flight guard — is it keyed per item it protects, and does
anything it refuses say so?

## F52 — A credential redacted in the one shape the author thought of
PR (this branch, push reminders) · self-review (`/code-review`) · error reporting · fixed · promoted
What happened: a device's push endpoint was redacted wherever it appeared as
a whole URL, and a test said so. Sentry's fetch spans also record the host,
path and query as separate attributes, so the address could be put back
together from any sampled reminder.
Missed because: the test used the shape the pattern was written for, not
the attributes the SDK writes.
Check: for a new credential in an outbound request, which attributes does the
SDK in `node_modules` record for it, and does a test feed `redactDeep` those?
Promoted at once: a security property (a credential reaching a third party).

## F53 — State held by the browser outlives the account that made it
PR (this branch, push reminders) · self-review (`/code-review`) · Push / sessions · fixed · promoted
What happened: a push subscription was dropped by the header menu's sign-out
only. The MCP page's "Use a different account" and an expired session left
the first reader's due count arriving for the second, whose own panel said
reminders were off.
Missed because: the per-account localStorage key looked like enough; the
subscription itself belongs to the browser and has no account.
Check: does this change leave anything in the browser that is not keyed by
account (a subscription, a cache, a worker)? List every way a session ends —
each sign-out button, expiry — and what clears it after each.
Promoted at once: cross-account data.

## F54 — A one-shot request spent before its condition was known
PR (this branch, push reminders) · self-review (`/code-review`) · Async UI · fixed · open
What happened: tapping a reminder set a request that was cleared as soon as
loading ended, and only then checked for due words. After a failed load, or
with a refresh still out, the list was empty and the tap did nothing.
Missed because: "not loading" was read as "loaded".
Check: when an intent is consumed once, is it consumed only after what it
depends on is known — loaded, not failed, not about to be refreshed?

## F55 — A count that promises more than the button behind it delivers
PR (this branch, push reminders) · self-review (`/code-review`) · UI state · fixed · open
What happened: a reminder counted every due word, while the review it opened
left out words added in the current session, so "5 words are due, tap to
review them" could open nothing.
Missed because: the server's count and the client's list were each right on
their own terms.
Check: where one surface shows a count and another acts on it, do the two use
the same definition of what is counted?

## F56 — Work done ahead of a step that can fail, and never undone
PR (this branch, push reminders) · self-review (`/code-review`) · Async UI · fixed · open
What happened: signing out stopped reminders first and then ignored the
sign-out's result, so a failed one left the reader signed in with reminders
silently off.
Missed because: the auth client resolves with `{ error }` instead of
rejecting, and the old handler had nothing to lose by ignoring it.
Check: when something new runs before an existing step, what happens to it if
that step fails, and does the caller even see the failure?

## F57 — A platform default that makes the second one silent
PR (this branch, push reminders) · self-review (`/code-review`) · Push · fixed · open
What happened: every reminder used one notification tag without `renotify`,
so one arriving while yesterday's was still in the tray replaced it without
a sound or a banner.
Missed because: only the first notification was ever tried.
Check: was a thing that repeats (a notification, a toast, an announcement)
tried a second time with the first still showing?

## F58 — Telemetry whose loss reads as the failure it watches for
PR (this branch, Vercel Schedules) · self-review · API / monitoring · fixed · open
What happened: the reminder route queued a Sentry cron check-in and replied.
Nothing flushed it, so a function frozen after the reply could lose it, and
the monitor would have reported a healthy run as one that never came.
Missed because: the tests mock `@sentry/nextjs`, so queued and sent look the
same, and `/api/claude` had already needed the same flush.
Check: does anything sent near the end of a request (a check-in, an event, a
log) have something holding the function open until it leaves, and what does
its absence tell whoever is watching?

## F59 — A read that names a new column on every call
PR (this branch, MCP label filter) · self-review (`/code-review`) · MCP / database · fixed · open
What happened: `list_words` and `get_word` started selecting `labels`, and
the label condition names it even when no label is passed, so a database
without the labels migration failed every MCP read. The schema comment
promised only that `POST` still works, and the docs said nothing.
Missed because: the Database section asks whether a migration is safe to
re-run, not what each new reference to a column does before it has run.
Check: does every new reference to a column added by a migration either work
without it or say, beside the migration, which surfaces fail until it is run?
