# Luku — AI Finnish Reader

Photograph a Finnish text, tap any word to get its translation and dictionary form, build a review list, and do a flashcard session.

## Deploy to Vercel (5 minutes)

1. Push this folder to a GitHub repo
2. Go to [vercel.com](https://vercel.com) → New Project → import your repo
3. Add the Neon integration, which provides `DATABASE_URL` and the Neon Auth
   variables, then run `db/schema.sql` once in the Neon SQL editor. When it
   asks for a region, pick the one nearest the people who will use the app
4. Set `regions` in [`vercel.json`](vercel.json) to the Vercel region in the
   same place as that database — this repository's says `lhr1` because its
   database is `aws-eu-west-2` (London); `aws-us-east-1` pairs with `iad1`.
   Compare [Neon's regions](https://neon.com/docs/introduction/regions) with
   [Vercel's](https://vercel.com/docs/regions). Loading the word list,
   grading a card and checking a lapsed session each call the database or
   Neon Auth, so a function an ocean away pays a round trip across it every
   time: warm API requests that take over 200 ms are the sign. Once
   deployed, the `x-vercel-id` response header reads
   `<edge>::<function region>::<id>`, which shows where a request actually
   ran. Hobby allows one region, which is all this needs
5. Add `NEON_AUTH_COOKIE_SECRET` (`openssl rand -base64 32`) unless the
   integration already set it. Without it sign-in says "Sign-in is
   unavailable right now", and the deployment's logs (and Sentry) say
   "cookies.secret must be at least 32 characters long"
6. Click Deploy

See `.env.local.example` for the full list of variables.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000

## How it works

- Users enter their Anthropic API key on first load, kept in `localStorage`. It is sent to this deployment's own `/api/claude` route, which forwards it to Anthropic — so the server handling your traffic does see the key in transit; it is never stored server-side.
- The key is sent to `/api/claude` — a Next.js server route that forwards requests to Anthropic
- The API key is **never exposed in the browser bundle**
- OCR and word translation both go through this server route
- Reverse practice (English → Finnish) has a schedule of its own, separate from the forward one, and every graded review is appended to `review_log`. Both tables come from `db/schema.sql`: re-run it before deploying this. Until then the word list still loads, but reverse grades fail. With nothing left to grade, reverse practice carries on as an ungraded pass that saves nothing.
- Each successful call's token counts (input, output, cache) are logged per account to the `claude_usage` table for cost analysis — counts and the model name only, never the text sent or received. Re-run `db/schema.sql` to create it; until then calls still work and each failed insert is reported to Sentry. Cost is tokens × the model's current price, computed when you query.

## Telegram review bot (optional)

Review your saved words from a Telegram chat and get one reminder a day when
something is due. Grading in the chat writes to the same SRS schedule the web
app reads, so the two stay in sync. Reviewing needs no Anthropic key.

### 1. Create the bot

Talk to [@BotFather](https://t.me/BotFather) → `/newbot` → keep the token it
gives you.

### 2. Set the environment variables

These go in **two places** — the deployment runs the bot, but the setup script in
step 3 runs on your machine and cannot see your hosting provider's variables.

**In your deployment** (Vercel → Settings → Environment Variables), enabled for
the environment you are targeting — Production, Preview, or both:

```
TELEGRAM_BOT_TOKEN=123456:ABC-DEF...     # from BotFather
TELEGRAM_BOT_USERNAME=YourLukuBot        # without the leading @
TELEGRAM_WEBHOOK_SECRET=...              # openssl rand -hex 32
CRON_SECRET=...                          # openssl rand -hex 32; Production only, see step 4
APP_URL=https://your-deployment.vercel.app
```

**On your machine**, so the setup script can reach the Bot API:

```bash
cp .env.local.example .env.local
# fill in TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME, TELEGRAM_WEBHOOK_SECRET
```

Use `-hex`, not `-base64`: Telegram restricts `TELEGRAM_WEBHOOK_SECRET` to
`A-Za-z0-9_-` (max 256 chars), and base64 output contains `+`, `/` and `=`, which
`setWebhook` rejects.

`.env.local` is gitignored. Only those three are needed locally —
`CRON_SECRET` and `APP_URL` are read by the running app, not the script.
`TELEGRAM_WEBHOOK_SECRET` must be **identical** to the deployment's: it is what
Telegram echoes back on every update, and a mismatch means the app rejects every
delivery and the bot silently does nothing.

Prefer not to keep a file? Pass them for a single run instead:

```bash
TELEGRAM_BOT_TOKEN=… TELEGRAM_BOT_USERNAME=… TELEGRAM_WEBHOOK_SECRET=… \
  npm run telegram:webhook -- https://your-deployment.vercel.app
```

> **The bot token is the most sensitive secret in this project.** Anyone holding
> it can re-point the webhook, read every message sent to the bot, and send
> messages as it. Keep it out of the repo, and rotate it via BotFather if it
> ever leaks.

### 3. Register the webhook

**Deploying does not do this.** Until it runs, Telegram holds no URL for your bot
and will never contact your app — the bot simply never replies. Run it once per
deployment URL:

```bash
npm run telegram:webhook -- https://your-deployment.vercel.app
```

This points Telegram at `/api/telegram/webhook`, attaches the secret token, and
registers the command list. It refuses to run if `TELEGRAM_BOT_USERNAME` doesn't
match the bot the token belongs to.

Pass a base URL; the endpoint path is appended for you, and any query string —
such as a protection-bypass token — is preserved. Re-running keeps whatever
Telegram has already queued; add `--reset` to discard pending updates instead.

To check what is currently registered, without changing anything:

```bash
npm run telegram:status
```

#### Testing against a preview deployment

Three things differ from production:

- **Use the branch alias**, the stable `…-git-<branch>-<scope>.vercel.app` URL —
  not the per-deployment URL, which changes on every push and leaves the webhook
  pointing at a dead deploy.
- **Deployment Protection is on by default for previews**, so Telegram's POST gets
  an authentication page instead of your route. `npm run telegram:status` reports
  this as `401 Unauthorized`. Either disable protection for previews, or enable
  Protection Bypass for Automation and register the webhook with the token in the
  query string, which Telegram preserves:
  `npm run telegram:webhook -- "https://<branch-alias>?x-vercel-protection-bypass=<token>"`
- **Scope the variables to Preview**, all but `CRON_SECRET`
  ([step 4](#4-schedule-the-reminders) says why) — a variable set only for
  Production is absent from a preview deployment, and `DATABASE_URL` should point at the Neon
  branch you migrated.

#### When the bot doesn't answer

Work down this ladder; each step isolates one layer.

| Step | Proves |
|---|---|
| `npm run telegram:status` shows your URL and no last error | registration and reachability |
| `/help` replies | webhook secret, bot token, outgoing messages — no database |
| `/start` replies | `DATABASE_URL` and the migrated schema |

`/help` deliberately answers before touching the database, so if `/help` works and
`/start` is silent, the problem is the database connection. Anything that fails
after authentication is captured in Sentry, including a mismatched secret.

### 4. Schedule the reminders

The reminder endpoint is called hourly rather than daily so each user can pick
their own reminder time and timezone. The endpoint decides who is actually due
and stamps `last_reminded_on`, so it won't message anyone twice in the same
local day — which means extra or overlapping triggers are harmless.

**Vercel Schedules** calls it, from the `schedules` entry in
[`vercel.json`](vercel.json), so deploying to production sets it up. The one
thing to add is the secret:

1. Run `openssl rand -hex 32` and add the result to Vercel as `CRON_SECRET`,
   for **Production only**. Vercel fixes that name and sends the value with
   every run.
2. Redeploy, since a new variable reaches only new deployments.
3. To try it without waiting for the hour, run
   `npx vercel schedules invoke reminders` in a checkout linked to the project
   (`npx vercel link`). This is a real run: anyone who is
   due gets their reminder.

Leave `CRON_SECRET` off Preview. Schedules can run in preview environments too,
and a preview with its own copy of the database would send everyone a second
reminder. Without the secret it answers 401 and sends nothing.

On the Hobby plan a run starts up to 15 minutes after the hour, and the
5,000 runs a team gets per billing period are far more than the 744 an hourly
schedule needs in a 31-day month. Schedules is in beta.

Each run reports to a Sentry cron monitor called `reminders`, which the first
run creates. It raises an issue when a run fails or does not arrive, which
matters because a run that never happened leaves no error anywhere else. Look
for the monitor after the first run: if it is not there, the schedule is not
running, `CRON_SECRET` is not set or the Sentry plan has no monitor to spare.

**Moving from Val Town:** it shuts down on 10 January 2027. Until then the route
also accepts the old `TELEGRAM_CRON_SECRET`, so keep that variable while the val
still runs; both triggers together send nothing twice. Afterwards, delete it.

<details>
<summary>Alternatives that were tried and rejected</summary>

**GitHub Actions — do not use.** This repo ran the reminder cron from a
`schedule:` workflow and it did not work. GitHub deprioritizes scheduled
workflows on the shared runner pool and, past a point, drops runs outright
rather than queueing them. Measured over three days on an hourly schedule: 15
runs one day, **2** the next, **1** by mid-afternoon of the third — against 24
requested. One 9.6-hour gap covered a user's entire reminder window, so no
reminder was sent at all that day.

The failure mode is worse than the rate. Every run that *did* execute finished
green, and a skipped run leaves no record whatsoever — no failed job, no log,
just an absence. There is nothing to alert on. If you are debugging a missing
reminder and reach for the Actions tab, note that a clean history is not
evidence the endpoint was called.

The workflow was a single `curl` step. This is it verbatim, on the schedule the
measurements above were taken under:

```yaml
name: telegram-reminders

on:
  schedule:
    - cron: "5 * * * *"
  workflow_dispatch:

permissions: {}

jobs:
  remind:
    runs-on: ubuntu-latest

    steps:
      - name: Trigger reminder run
        env:
          APP_URL: ${{ secrets.LUKU_APP_URL }}
          CRON_SECRET: ${{ secrets.CRON_SECRET }}
        run: |
          set -euo pipefail

          if [ -z "${APP_URL}" ] || [ -z "${CRON_SECRET}" ]; then
            echo "LUKU_APP_URL or CRON_SECRET is not configured" >&2
            exit 1
          fi

          status=$(curl -sS --fail-with-body \
            --retry 3 --retry-delay 5 --retry-all-errors \
            -o response.json -w '%{http_code}' \
            -X POST "${APP_URL%/}/api/telegram/cron" \
            -H "Authorization: Bearer ${CRON_SECRET}")

          echo "HTTP ${status}"
          cat response.json
```

It needs `LUKU_APP_URL` and `CRON_SECRET` as repository secrets. Since
the endpoint is idempotent per user per local day, adding this back alongside
Vercel Schedules would be safe — it just is not worth the maintenance for a
scheduler that misses most of its runs.

Minute `:05` is a contended slot, and moving to an odd minute is the usual
advice. Do not expect it to rescue this: a shortfall from 24 runs to 1 is an
order of magnitude beyond what slot contention explains, and the runs that
survived were themselves scattered across the hour rather than landing near
:05, which is what a queue being shed looks like rather than one being
delayed.

**Vercel Cron Jobs.** The older feature that Schedules replaces (`crons` in
`vercel.json`). On Hobby it allows only one run per day, which collapses
everyone onto a single reminder time and defeats the point of per-user
`reminder_hour` and timezone.

</details>

### 5. Connect an account

Sign into Luku, tap **☰ → Telegram** in the header, and hit *Connect Telegram*. That opens
the bot with a one-time code; tapping **START** binds the two accounts. The bot
confirms with the email of the account it linked.

### Commands

| Command | Behaviour |
|---|---|
| `/review` | Start a review session |
| `/due` | How many words are waiting |
| `/settings` | Show the reminder schedule, timezone, and the current time there |
| `/pause`, `/resume` | Turn daily reminders off and on |
| `/settime 21` | Reminder hour, in your local time |
| `/settz Europe/Helsinki` | Set your timezone |
| `/disconnect` | Unlink the chat; your words are untouched |

## Push reminders (optional)

One notification a day, at an hour the reader picks, when words are due — from
the app itself, with no Telegram. On an iPhone or iPad this works only once
Luku is on the Home Screen (iOS 16.4 or later); a Safari tab cannot do it at
all. On Android and on computers a normal browser tab is enough.

### Set it up on the deployment

1. Re-run [`db/schema.sql`](db/schema.sql) in the Neon SQL editor. It adds the
   `push_subscriptions` table and is safe to run again.
2. Run `openssl rand -base64 32` and keep the 44-character line it prints. In
   Vercel, under Settings → Environment Variables, add for Production:

   ```
   VAPID_PRIVATE_KEY=...                       # that line, with the = at its end; mark it Sensitive
   APP_URL=https://your-deployment.vercel.app  # must be https; may be set already
   ```

   [What the key is for](#what-vapid_private_key-is) is below.

3. Make sure the hourly trigger is running. It is the same one the Telegram bot
   uses: the schedule in `vercel.json` and `CRON_SECRET` on the deployment,
   from [step 4 of the bot's setup](#4-schedule-the-reminders). If the bot's
   reminders already arrive, there is nothing to do. Without the bot, set just
   that secret.
4. Redeploy, since a new variable reaches only new deployments.

Until `VAPID_PRIVATE_KEY` is set, **☰ → Reminders** says that reminders are
not set up here, and nothing else changes.

### What `VAPID_PRIVATE_KEY` is

Luku cannot reach a phone directly. It hands each notification to the browser
maker's push service (Apple's, Google's, Mozilla's or Microsoft's), which
delivers it. VAPID ([RFC 8292](https://www.rfc-editor.org/rfc/rfc8292)) is the
web standard by which that service knows who is sending, and this key is
Luku's identity in it. You make it yourself: there is nothing to register and
no Apple developer account involved.

- **When a reader turns reminders on**, the server derives the matching public
  key and the browser subscribes with it. From then on the push service
  accepts messages for that device only from the holder of the private key.
- **When a reminder is sent**, the server signs a short-lived token with the
  private key, and the push service checks it before delivering.
- **It does not encrypt the message.** Keys each device makes for itself do
  that, so the push service cannot read the text.

Only the public key ever leaves the server. Keep the private one out of the
repo, and replace it if it leaks: whoever holds it can sign as Luku, though
reaching a device also takes that device's row in `push_subscriptions`.

Otherwise leave it alone. Every subscription is tied to it, so after a change
no reminder arrives on a device until Luku has been opened there once more;
opening it subscribes again by itself.

### Turn it on, on an iPhone

1. Open Luku in Safari and tap **Share**. If you don't see it, tap **•••** first.
2. Choose **Add to Home Screen**. Leave **Open as Web App** on if it is there,
   and tap **Add**.
3. Open Luku from the Home Screen. It keeps its own storage, apart from
   Safari's, so sign in and enter your API key again. Your words are there.
4. Tap **☰ → Reminders**, pick an hour, tap **Turn on reminders** and allow
   notifications. **Send a test** shows one straight away.

The app gives the same steps under **☰ → Reminders** in Safari. If Luku was
already on your Home Screen before this feature existed, remove that icon and
add it again so that it picks up the new icon and app settings.

### How it behaves

- Reminders are per device: each has its own hour and follows the timezone it
  was last opened in. Signing out stops them on that device.
- The first one comes at the next occurrence of the hour. If nothing is due
  then, it comes at the first later hour of that day when something is.
- Tapping one opens the review. If Luku is already open with a page you
  scanned, that page is left alone.
- While reminders are on, the app's icon shows how many words are due.
- The Telegram bot's reminders are separate. With both on, you get both; send
  `/pause` to the bot to keep only these.

### When none arrives

| Check | If it fails |
|---|---|
| **Reminders** in the menu offers to turn them on | "Not set up": `VAPID_PRIVATE_KEY` or an https `APP_URL` is missing or malformed; the server log names which |
| Turning them on succeeds | `db/schema.sql` has not been re-run; the cause is in Sentry |
| **Send a test** arrives | A Focus, or iOS Settings → Notifications → Luku. A refusal by the push service goes to Sentry |
| Vercel's runtime logs have a `Reminder run:` line from the last hour, with `"push":{…}` | `"push":null` means the deployment has no usable key. A 401 on `/api/telegram/cron` means `CRON_SECRET` is missing or was added after the last deploy. No request at all means the schedule is not running: `npx vercel schedules list` |

In that log line, `considered` is the devices whose hour has passed and that
have had none today, and `skipped` those with nothing due.

## Refining word cards with Claude (optional)

A card is created from one tap on one word, so some come out thin: a translation
the model guessed from the wrong sense, a part of speech that never parsed, an
example sentence that pins the word to nothing. Luku runs an MCP server so you
can point Claude at your own vocabulary and have it fix those in bulk — *"go
through my cards, correct any translation that looks wrong, and give the ones
with no example a good one."*

Nothing to deploy: the server is `/api/mcp`, and with panel tokens it needs no
environment variables. Run `db/schema.sql` if you have not since this landed —
the `mcp_tokens` table is where the credential lives. Connecting with only the
URL, signing in through Luku instead of pasting a token, is optional and needs
a little Neon setup: see [Connect with sign-in](#connect-with-sign-in-oauth).

### Connect a client

Sign into Luku, tap **☰** in the header and pick **Refine with Claude**. Name
what is connecting, hit *Create a token*, and copy it — the server stores only a
hash, so the panel cannot show it to you twice. Then:

```bash
claude mcp add --transport http luku https://your-app.vercel.app/api/mcp \
  --header "Authorization: Bearer mcp_pat_..."
```

`/mcp` in Claude Code should then list five tools: `list_words`, `get_word`,
`update_word`, `list_skills` and `read_skill`. The panel will show you that command with the token already in
it, so it is one copy rather than two.

**Claude Desktop, claude.ai and mobile** take the endpoint directly, through a
custom connector rather than a config file — `claude_desktop_config.json` only
launches local stdio servers. Go to **Customize → Connectors → Add custom
connector** and give it:

| Field | Value |
|---|---|
| MCP server URL | `https://your-app.vercel.app/api/mcp` |
| Authentication | **No sign-in** |
| Request headers | name `authorization`, value `Bearer mcp_pat_...` |

"No sign-in" is the right answer even though the server does require a token:
it means *no OAuth*, and the token travels in the header instead. Enter the
value with `Bearer ` and the trailing space included — Claude sends the header
verbatim and adds no scheme of its own, so a bare token arrives as
`Authorization: mcp_pat_...` and is refused.

Three things that will bite otherwise:

- **Request headers is in beta**, for a limited set of organizations. If the
  section is not in the dialog, your account cannot use it yet — see the
  `mcp-remote` fallback below.
- **Authentication settings cannot be edited afterwards.** Rotating a token
  means removing the connector and adding it again.
- **The connection comes from Anthropic's servers**, not your machine
  (egress `160.79.104.0/21`), so the URL has to be publicly reachable. A
  `localhost` URL works in Claude Code, which runs on your machine, and cannot
  work as a connector.

If the **Request headers** section is missing, bridge the endpoint locally with
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote) in
`claude_desktop_config.json` instead:

```json
{
  "mcpServers": {
    "luku": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote",
        "https://your-app.vercel.app/api/mcp",
        "--header", "Authorization: Bearer mcp_pat_..."
      ]
    }
  }
}
```

Check the flags against `mcp-remote`'s own README — they have moved before.

### Connect with sign-in (OAuth)

Neon Auth can act as an OAuth authorization server for Luku's MCP endpoint. With
it on, a client that supports OAuth needs only the URL — no token, no request
headers. Its first call is refused with a challenge naming where to sign in,
and the client sends you to Luku to sign in and approve, then calls with the
token Neon Auth issued. Panel tokens keep working alongside it.

It is off until you turn it on, because it takes configuration on both sides
that must agree exactly:

1. **In the Neon Console**, on the branch your deployment uses, go to
   **Settings → Better Auth** and turn on **Enable OAuth provider** in the
   **OAuth provider** section.
2. **Set the MCP server URL**: in the **MCP server** section, put
   `https://your-app.vercel.app/api/mcp` — your production URL, exactly — in
   **Server URL**. It becomes every token's audience. Use that field, not
   **Resource URLs**, which is for other APIs: a client that registers itself
   (step 4) can only get tokens for the MCP server URL, so Luku's URL listed
   under Resource URLs leaves those clients without a token for it.
3. **Point it at Luku's pages**: the login page is
   `https://your-app.vercel.app/oauth/login`, the consent page
   `https://your-app.vercel.app/oauth/consent`.
4. **Client registration**: **Client ID Metadata Documents**, which is what the
   MCP specification recommends, is on by default once the server URL is set.
   If a client fails at the registration step, also turn on **Dynamic client
   registration (legacy)** — older clients still use it, and it is off by
   default.
5. **In Vercel**, set `MCP_OAUTH_RESOURCE` to the same URL as step 2, for
   Production, and redeploy.

Then check it from a terminal:

```bash
curl -si -X POST https://your-app.vercel.app/api/mcp | grep -i www-authenticate
# Bearer realm="mcp", resource_metadata="https://your-app.vercel.app/.well-known/oauth-protected-resource/api/mcp"
curl -s https://your-app.vercel.app/.well-known/oauth-protected-resource/api/mcp
# {"resource":"https://your-app.vercel.app/api/mcp","authorization_servers":["https://…neonauth…/neondb/auth"]}
```

Without `resource_metadata` in the first answer, `MCP_OAUTH_RESOURCE` is not set
on the deployment you are calling. Once connected, ask the client to list your
cards: you should see your own. An empty list for an account that has cards
means the token's user id is not the one Luku stores cards under — please open
an issue rather than working around it.

Preview deployments have their own URLs, which are not the registered server URL,
so leave `MCP_OAUTH_RESOURCE` unset there: they fall back to panel tokens.

### What it can and cannot change

It writes four columns: `translations`, `pos`, `example` and
`example_translation`. It **cannot** move a card's review schedule, rename its
base form, touch its recorded inflections, or delete anything — so a refining
pass never costs you progress on a word you have been drilling. `update_word`
names those four columns and no others, and there is a test that fails if that
stops being true.

Four filters are there for the cards most likely to need work:
`filter: "suspect"` finds the ones whose translation or part of speech failed to
save (`(unavailable)`, or a `pos` of `?`), `filter: "missing_example"` the
ones with no example sentence, `filter: "difficult"` everything you have lost
ground on — hardest first, which may be most of the list — and
`filter: "lapsed"` the narrower set you failed at their *last* review, which is
the one to use for "what should I work on now".
`filter: "due"` lists every card by when it next comes up — the most overdue
first, then the ones coming due soonest — and its `due_now` says how many are
due already, since a chat client has no reliable clock to tell overdue from
upcoming by itself.

Every card comes back with its `labels`, and `label: "Luku 3"` narrows any
filter to the cards carrying that label (matched regardless of case), so "what
did I fail from chapter 3" is one call. Labels are read-only here: they are
added and renamed in the app.

### Skills it shares

The server also publishes [Agent Skills](https://agentskills.io/): workflows
for practising with your cards rather than editing them. There is one so far,
`luku-story-practice`, which builds a read-aloud story from your most overdue
words and then sets translation sentences from it. Ask for *"a story from my
due words"*; the tool descriptions tell Claude to check for a skill before a
practice session, and if it doesn't, ask it to use `luku-story-practice`.

They live in `skills/` as ordinary skill folders, and reach a client two ways,
because support differs between clients:

- **As tools**, `list_skills` and `read_skill`. Every client shows a model its
  tools, so this works everywhere today.
- **Through the MCP Skills extension**
  ([SEP-2640](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2640-skills-extension.md)):
  each file is a `skill://` resource, and `skills/list` and `skills/get` return
  each skill's frontmatter with a digest for every file. A client that loads MCP
  skills natively uses this route instead.

To add one, put a folder with a `SKILL.md` under `skills/`. The folder name must
match the `name` in its frontmatter, and the frontmatter is flat `key: "value"`
lines; the tests refuse anything else, because a client checks it against its
own parse. The same folder zips up as-is for uploading to claude.ai.

### What it knows about your reviews

Cards come back with `review_count`, `ease_factor` and `next_review_at`, and the
server explains all three at connect time so you do not have to. Two of them are
easy to misread, which is the reason the explanation exists:

- **`review_count` is a streak, not a tally.** It counts *consecutive* passes.
  Answering *Again* resets it to 0 along with the interval, so a word you have
  drilled for months reads `0` the moment you fail it — identical to a word you
  have never seen. It also comes back in 10 minutes rather than tomorrow, so
  its `next_review_at` reads as due again almost at once.
- **`ease_factor` is how hard a card has proved overall.** 2.5 to begin with,
  `+0.1` for Easy, `-0.14` for Hard,
  `-0.54` for Again, floored at 1.3 and uncapped upwards. Under 2.5 means the
  card has lost ground overall, which is what `filter: "difficult"` returns,
  sorted. The reverse does not hold — a card you have answered easily sits
  *above* 2.5, and a long enough mix lands back on it exactly, since seven
  Easy cancel five Hard — so 2.5 is not a reliable sign of a card you have
  never reviewed.
  What is reliable: `review_count` of 0 together with an ease factor under 2.5
  means you failed that card last time.
- **`lapses` counts failures**, which is the one thing neither of the others
  can. It exists because the ease factor *saturates*: an *Again* costs 0.54, so
  three failures reach the 1.3 floor and every later one moves nothing. On a
  333-card collection that left about 170 cards sitting at the floor,
  indistinguishable from each other — so `difficult` sorts by ease factor and
  then by `lapses` to separate them. It started counting when the column was
  added and **cannot be back-filled**: each failure had already overwritten the
  only count there was.

So *"which words do I keep forgetting?"* is answerable now, and *"how many times
have I pressed Again on this one?"* becomes answerable as you review from here
on. For everything before the `lapses` column it stays unanswerable, and no
migration can recover it.

### When it does not work

- **`404 Not Found` on every call.** That is the URL, not the token. The usual
  cause is a connector still pointed at a preview deployment — the
  `…-git-<branch>-….vercel.app` alias dies with the branch it was named after,
  so merging and deleting a branch takes its alias with it. Point the connector
  at production. Authentication settings cannot be edited after the fact, so
  this means removing the connector and adding it again.

- **The server vanishes from `/mcp`, with no error.** That is a `401`: the token
  is wrong, or it has been revoked. A client treats an unauthorised server as
  one that is simply not there, so check the panel rather than looking for a
  message. `curl` tells you plainly:

  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' https://your-app.vercel.app/api/mcp \
    -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
  # 401 with no Authorization header; 200 with a good one
  ```

- **Every request fails, `initialize` included,** with a JSON-RPC error whose
  code is `-32603`. That is `db/schema.sql` not having been re-run: without
  `mcp_tokens` the token lookup throws before any tool is reached, so nothing
  works rather than some things working. The cause is in Sentry.

- **A card you refined still looks wrong in the browser.** An MCP write does not
  reach an open tab; reload it.

- **The connector dialog has no Request headers section.** That part is in beta
  and not on every account yet. Use the `mcp-remote` bridge above, or Claude
  Code, which takes the header directly.

- **"Couldn't reach the MCP server" from a connector, while `curl` works.** The
  request comes from Anthropic's egress range rather than your machine, so a
  URL only you can reach — `localhost`, a VPN, a preview deployment with
  protection on — fails there and succeeds locally.

- **Sign-in fails anywhere in the flow — an error from Neon before or after
  approval, or a client that keeps asking you to sign in again.** Before
  anything else, check that `MCP_OAUTH_RESOURCE` on the deployment you are
  calling and **Server URL** in Neon's MCP server section match character for
  character: scheme, host, path, no trailing slash on one side only. Neon only
  issues tokens to self-registering clients for its Server URL, and Luku only
  accepts tokens for `MCP_OAUTH_RESOURCE`, so any difference stops the flow.
  The second `curl` under *Connect with sign-in* shows the value Luku
  advertises.

- **Signing in through a connector loops back to the sign-in page, or ends on
  "This page is where an app … sends you".** The second means Luku's login page
  was opened without the signed query Neon adds, so the authorization has
  nothing to resume: start again from the connector. A loop usually means the
  login or consent page URL registered in Neon is not the deployment you are
  signed into.

- **Sign-in and approval succeed, then the client asks you to sign in again,
  over and over.** The client is not sending the `resource` parameter the MCP
  specification requires, so Neon issues it a token meant for no particular
  API, which Luku refuses. Use a panel token with that client instead.

- **Connected with sign-in, every call fails with `-32603`.** The deployment
  could not reach Neon Auth to check the token; it answers an error rather than
  a `401` so the client keeps its token. The cause is in Sentry.

Revoking a token in the panel takes effect on the client's next call. An
approved OAuth connection cannot be revoked yet: it is not listed in the panel
(which says so when OAuth is on), and Luku accepts its access tokens on their
signature alone, with no record on Luku's side to withdraw. Removing the
connector from a client deletes only that client's copy. Per Neon's docs,
access tokens last an hour and refresh tokens 30 days, rotating on use, so a
client that keeps refreshing keeps its access: it can read your cards and
rewrite their four writable fields, though never delete or reschedule them. If
you may need to cut a client off, connect it with a panel token instead.

## Skipping the key screen while developing

Put your key in `.env.local` and the app stops asking for it locally:

```
ANTHROPIC_API_KEY=sk-ant-...
```

`/api/claude` falls back to it, the key screen is skipped for signed-in users,
and a key entered in the UI still wins over it. The key screen stays reachable
from the header menu.

**This works in development only** — `NODE_ENV=production` ignores the variable
entirely, so setting it in Vercel does nothing. That is deliberate: a deployed
fallback is spent by whoever is signed in rather than by whoever owns the key,
with no per-user visibility and no limit. Locally, the key, the browser and the
person paying are the same person.

On a deployment, everyone brings their own key. If you want a shared one badly
enough to pay for it, the honest version is a per-user quota and a bill you can
read — not this variable.
