// Screenshot harness for the pre-PR review's UI step (SKILL.md, step 5).
//
// It drives the real app from `next dev` with every outside call answered in
// the browser: Neon Auth, /api/claude, the word routes and Tesseract. No
// database, no API key and no network beyond localhost are needed, so a
// reviewer can reach any screen with fixture data.
//
// A review writes its own small scenario script that imports this module,
// walks to each screen the diff changed and calls shot() there. See
// screenshots.md beside this file for the steps and for what to look for.

import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);

function loadPlaywright() {
  try {
    return require("playwright");
  } catch {
    throw new Error(
      "Playwright is not installed. It is not a project dependency; use a global install " +
      "(cloud sessions have one), or run `npm i -g playwright && npx playwright install chromium`.",
    );
  }
}

export const USER_ID = "u1";
export const day = (d) => new Date(Date.now() + d * 864e5).toISOString();

/** A row as GET /api/words returns it. `extra` overrides any column. */
export function word(id, base, translations, pos, extra = {}) {
  return {
    id, user_id: USER_ID, base, translations, pos, forms: [], labels: [],
    example: null, example_translation: null,
    ease_factor: 2.5, interval_days: 3, review_count: 2, lapses: 0,
    next_review_at: day(2), added_at: day(-10), reverse: null,
    ...extra,
  };
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const json = (route, body, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/**
 * Open the app signed in as a fixture user.
 *
 * - words: the list GET /api/words serves. POST, PATCH, DELETE and the label
 *   routes change it in place, so a scenario sees its own writes.
 * - translations: { tappedWord: { base, translations, pos, ... } } for the
 *   popup's lookup; anything else gets a placeholder.
 * - storage: extra localStorage entries, e.g. { "active_label:u1": "Ch 1" }.
 *   The API key entry is set already, so the key screen is skipped.
 * - push: what GET /api/push answers. Off by default, which also keeps the
 *   reminder offer off every other screen; pass { configured: true, publicKey }
 *   to see it.
 * - ocrText: what the stubbed Tesseract "reads" from any image.
 * - routes(context): add or override routes; registered last, so it wins.
 * - viewport: defaults to a phone, 390×844, at deviceScaleFactor 2 because a
 *   person will look at these.
 */
export async function openApp({
  baseUrl = "http://localhost:3123",
  out,
  words = [],
  translations = {},
  storage = {},
  ocrText = "Koira juoksi metsään.",
  push = { configured: false },
  routes,
  viewport = { width: 390, height: 844 },
  deviceScaleFactor = 2,
} = {}) {
  if (!out) throw new Error("openApp needs `out`, the directory screenshots are written to");
  mkdirSync(out, { recursive: true });
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport, deviceScaleFactor });
  const state = { words: structuredClone(words), nextId: Math.max(100, ...words.map((w) => w.id + 1)) };

  await context.addInitScript(({ userId, storage, ocrText }) => {
    localStorage.setItem(`anthropic_api_key:${userId}`, "sk-ant-screenshot");
    for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
    window.Tesseract = {
      createWorker: async () => ({
        setParameters: async () => {},
        recognize: async () => ({ data: { text: ocrText } }),
        terminate: async () => {},
      }),
    };
  }, { userId: USER_ID, storage, ocrText });

  // Only the outside hosts. A broader pattern (say /sentry/) also matches
  // Next's own chunk names and leaves the page blank.
  await context.route(/cdn\.jsdelivr\.net|ingest\.[a-z.]*sentry\.io|va\.vercel-scripts\.com|\/_vercel\/insights/, (r) => r.abort());
  await context.route("**/api/auth/**", (r) => json(r, {
    session: { id: "s1", userId: USER_ID, expiresAt: day(7), token: "t" },
    user: { id: USER_ID, name: "Screenshot", email: "reader@example.com", emailVerified: true, createdAt: day(-30), updatedAt: day(-1) },
  }));
  await context.route("**/api/claude", (r) => {
    if (r.request().method() === "GET") return json(r, { serverKey: false });
    const prompt = JSON.stringify(r.request().postDataJSON()?.messages ?? "");
    const tapped = /Finnish word: \\"(.*?)\\"/.exec(prompt)?.[1];
    const entry = translations[tapped] ?? { base: tapped?.toLowerCase() ?? "sana", translations: ["(fixture)"], pos: "noun" };
    return json(r, { content: [{ type: "text", text: JSON.stringify({ alt_base: null, ...entry }) }], usage: {} });
  });
  await context.route("**/api/words/labels**", (r) => {
    const req = r.request();
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    let changed = [];
    if (req.method() === "PATCH") {
      const { from, to } = req.postDataJSON();
      for (const w of state.words) if (w.labels.some((l) => same(l, from))) {
        w.labels = [...w.labels.filter((l) => !same(l, from) && !same(l, to)), to];
        changed.push({ id: w.id, labels: w.labels });
      }
    } else if (req.method() === "DELETE") {
      const name = new URL(req.url()).searchParams.get("name");
      for (const w of state.words) if (w.labels.some((l) => same(l, name))) {
        w.labels = w.labels.filter((l) => !same(l, name));
        changed.push({ id: w.id, labels: w.labels });
      }
    }
    return json(r, { words: changed });
  });
  await context.route("**/api/words**", (r) => {
    const req = r.request();
    const method = req.method();
    if (method === "GET") return json(r, { words: state.words });
    if (method === "POST") {
      const b = req.postDataJSON();
      const w = word(state.nextId++, b.base, b.translations, b.pos, { labels: b.labels ?? [], review_count: 0, next_review_at: day(0), added_at: day(0) });
      state.words = [...state.words.filter((x) => x.base !== w.base), w];
      return json(r, { word: w });
    }
    if (method === "PATCH") {
      const b = req.postDataJSON();
      const w = state.words.find((x) => x.id === b.id);
      if (!w) return json(r, { error: "Not found" }, 404);
      if (b.addLabels || b.removeLabels) {
        const drop = (b.removeLabels ?? []).map((l) => l.toLowerCase());
        w.labels = [...w.labels.filter((l) => !drop.includes(l.toLowerCase())), ...(b.addLabels ?? [])];
        return json(r, { word: { id: w.id, labels: w.labels } });
      }
      Object.assign(w, { example: b.example ?? w.example, example_translation: b.example_translation ?? w.example_translation });
      return json(r, { word: w });
    }
    if (method === "DELETE") {
      const id = Number(new URL(req.url()).searchParams.get("id"));
      state.words = state.words.filter((x) => x.id !== id);
      return json(r, { ok: true });
    }
    return json(r, {});
  });
  await context.route("**/api/reviews", (r) => {
    const { wordId } = r.request().postDataJSON();
    return json(r, { id: wordId, next_review_at: day(3), interval_days: 3, review_count: 3, ease_factor: 2.5, lapses: 0 });
  });
  await context.route("**/api/push**", (r) => json(r, r.request().method() === "GET" ? push : { ok: true }));
  if (routes) await routes(context);

  const page = await context.newPage();
  await page.goto(baseUrl);
  // The Next dev indicator would otherwise sit in the corner of every shot.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });

  const shot = async (name, opts = {}) => {
    const path = `${out}/${name}.png`;
    await page.waitForTimeout(opts.settle ?? 300); // let transitions finish
    const { settle: _settle, ...rest } = opts;
    await page.screenshot({ path, ...rest });
    return path;
  };

  return { browser, context, page, state, shot, close: () => browser.close() };
}

/** From the home screen to the read stage: "upload" an image, skip the crop, wait for the text. */
export async function scanText(page, firstWord) {
  await page.waitForSelector('input[type="file"]', { state: "attached" });
  await page.setInputFiles('input[type="file"] >> nth=0', { name: "page.png", mimeType: "image/png", buffer: PNG });
  await page.getByRole("button", { name: "Skip crop" }).click();
  if (firstWord) await page.getByText(firstWord, { exact: true }).first().waitFor();
}
