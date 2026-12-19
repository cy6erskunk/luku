# UI screenshots in the pre-PR review

Tests show that a control exists and works. They can't show that it wraps
onto its own line on a phone, that an icon sits off-centre, or that a popup
covers the button under it. Every one of those has reached a human reviewer
before. This step catches them before the human looks, then shows the human
anyway, because some things are a matter of taste.

## When

Whenever the diff changes what is drawn: `app/components/**`, `app/page.jsx`,
`app/layout.jsx`, `app/lib/styles.js`, or a hook whose state a component
renders. Skip it for changes with no visible effect (a reply merge, a route,
a test), and say so in the report.

## 1. List the screens

From the diff, list every screen and state it changes. Include the states
around it:

- empty, one item, many items, and a long value (a 40-character label, a
  long Finnish compound), which is where wrapping goes wrong;
- open and closed, while a request is out, and after it fails;
- what the change replaced or moved, so nothing next to it broke.

## 2. Write a scenario

A scenario is a short script in the scratchpad, not in the repository. It
imports `harness.mjs`, which signs in a fixture user and answers every API
call in the browser. No database, API key or network are needed.

```js
import { openApp, scanText, word } from "<repo>/.claude/skills/pre-pr-review/screenshots/harness.mjs";

const app = await openApp({
  out: "<scratchpad>/shots",
  words: [word(1, "juosta", ["to run"], "verb", { labels: ["Verbit"] })],
  translations: { Koira: { base: "koira", translations: ["dog"], pos: "noun" } },
  storage: { "luku_active_label:u1": "Seitsemän veljestä 1" },
  ocrText: "Koira juoksi metsään.",
});
try {
  await scanText(app.page, "Koira");           // home → read stage
  await app.shot("01-read");
  await app.page.getByText("Koira", { exact: true }).click();
  await app.shot("02-popup");
  await app.shot("02b-popup-zoom", { clip: { x: 0, y: 120, width: 390, height: 200 } });
} finally {
  await app.close();
}
```

Find controls by role and accessible name, as the tests do. A scenario that
can't find a control by name has found an accessibility problem.

## 3. Run it

```bash
npx next dev -p 3123
```

Run the dev server in the background, wait until `curl -s localhost:3123`
answers, then run `node <scratchpad>/scenario.mjs`. Afterwards, stop the
server by its process id. Also delete `AGENTS.md` if `next dev` created one
in the repository root; it is not ours. Check `git status` is clean.

## 4. Look at every image yourself

Open each PNG with the Read tool before anyone else sees it. For small
details (an icon, a border, a chip), take a zoomed `clip` and look at that.
At full-screen size, a glyph a few pixels off centre is invisible. Check for:

- text that wraps where it shouldn't, is cut off without an ellipsis, or
  overflows its box;
- icons and glyphs off centre in their circle or button (a typed `×` sits on
  the text baseline, not the middle; draw it as an SVG);
- things overlapping: a popup over the control it belongs to, a banner over
  content, two rows sharing a line;
- alignment and spacing that differ from neighbouring controls of the same
  kind;
- a state that looks the same as another one it should differ from
  (pressed vs not, disabled vs enabled);
- contrast: small text needs 4.5:1 against the `#0f1117` background.
  The muted grey `#8a837c` is 5.0:1, while `#6a645e` is only 3.2:1. Compute
  the ratio for a new colour rather than judging it by eye;
- leftovers: the Next dev indicator, an error overlay, placeholder data.

Each problem you find is a finding in the report (step 6 of SKILL.md), with
the screenshot named. Fix it, shoot again and look again.

**What the harness can't show:** native browser UI is drawn outside the page,
so `<datalist>` suggestions, `<select>` menus, `confirm()` dialogs and the
on-screen keyboard never appear in a screenshot. Say so instead of implying
they were checked.

## 5. Show them to the human

Send the screenshots with `SendUserFile` (`display: "render"`). Send the ones
for changed screens first, in the order a reader meets them, with one line
saying what each shows and what you checked. Say which states you didn't
capture, and why. Then ask whether they look right.

This is a look, not a sign-off gate. If the human is away, carry on and
record the pass. If they answer with changes, those are should-fix findings:
fix, re-run the checks, shoot again, and show the new images.

When the PR is opened, list the screenshots in its description. GitHub's API
can't upload images, so the human attaches them; send the final set as files
so they have them to hand.
