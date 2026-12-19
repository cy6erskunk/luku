import * as Sentry from "@sentry/nextjs";
import { getAuth } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import { isValidWordId } from "@/lib/reviews";
// The same caps the MCP server writes examples through, so neither path can
// store what the other refuses.
import { MAX_EXAMPLE, isExampleText } from "@/lib/words";
import { MAX_LABELS_PER_WORD, normalizeLabels } from "@/lib/shared/labels";

// The per-word label cap is a CHECK on the column (db/schema.sql), so it
// arrives as Postgres' check_violation rather than from validation: only the
// database sees the total once two adds race onto one row.
const CHECK_VIOLATION = "23514";
const tooManyLabels = () =>
  Response.json({ error: `A word can carry at most ${MAX_LABELS_PER_WORD} labels` }, { status: 422 });

export async function GET() {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const sql = getDb();
  // Each word carries its reverse card's schedule under `reverse`, or null
  // when it has never been reviewed in reverse (db/schema.sql, cards). Nested
  // so the forward fields keep the names every reader of this list uses.
  let words;
  try {
    // Selected flat and nested here rather than with json_build_object: JSON
    // spells timestamps with microseconds and an offset, which a browser's
    // Date need not parse, while the driver hands these back as Dates like
    // the forward ones.
    const rows = await sql`
      SELECT w.*,
        c.word_id        AS reverse_word_id,
        c.ease_factor    AS reverse_ease_factor,
        c.interval_days  AS reverse_interval_days,
        c.review_count   AS reverse_review_count,
        c.lapses         AS reverse_lapses,
        c.next_review_at AS reverse_next_review_at,
        c.created_at     AS reverse_created_at
      FROM words w
      LEFT JOIN cards c ON c.word_id = w.id AND c.user_id = w.user_id AND c.direction = 'reverse'
      WHERE w.user_id = ${user.id}
      ORDER BY w.next_review_at ASC
    `;
    words = rows.map(nestReverse);
  } catch (e) {
    // 42P01, undefined_table: a deployment whose database has not had
    // db/schema.sql re-run since cards arrived. The list is the whole app, so
    // it is served without reverse schedules rather than not at all; reverse
    // grades fail until the schema is run, and Sentry says why.
    if (e?.code !== "42P01") throw e;
    Sentry.captureException(e);
    words = await sql`
      SELECT * FROM words WHERE user_id = ${user.id} ORDER BY next_review_at ASC
    `;
  }
  return Response.json({ words });
}

const REVERSE_PREFIX = "reverse_";

function nestReverse(row) {
  const word = {};
  const card = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.startsWith(REVERSE_PREFIX)) card[key.slice(REVERSE_PREFIX.length)] = value;
    else word[key] = value;
  }
  const { word_id, ...schedule } = card;
  word.reverse = word_id == null ? null : schedule;
  return word;
}

export async function DELETE(request) {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const idParam = searchParams.get("id");
  if (!idParam) return Response.json({ error: "Missing id" }, { status: 400 });

  const id = Number.parseInt(idParam, 10);
  if (!isValidWordId(id) || String(id) !== idParam) {
    return Response.json({ error: "Invalid id" }, { status: 400 });
  }

  const sql = getDb();
  const rows = await sql`DELETE FROM words WHERE id = ${id} AND user_id = ${user.id} RETURNING id`;
  if (!rows[0]) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ ok: true });
}

export async function POST(request) {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { word, base, translations, pos, formTranslation, example, example_translation } = body;

  const baseForm = base ?? word;
  const forms = word && baseForm && word.toLowerCase() !== baseForm.toLowerCase()
    ? [{ word, translation: formTranslation ?? null }]
    : [];

  const labels = normalizeLabels(body.labels ?? []);
  if (labels == null) return Response.json({ error: "Invalid labels" }, { status: 400 });

  const sql = getDb();
  const values = { userId: user.id, base: baseForm, translations, pos: pos ?? "other", forms: JSON.stringify(forms), example: example ?? null, exampleTranslation: example_translation ?? null };
  let rows;
  try {
    rows = labels.length === 0 ? await insertWord(sql, values) : await insertLabelledWord(sql, values, labels);
  } catch (e) {
    if (e?.code === CHECK_VIOLATION) return tooManyLabels();
    throw e;
  }
  return Response.json({ word: rows[0] ?? null });
}

/**
 * The save as it was before labels: it does not name the column, so a word
 * saved without a label still saves on a database that has not had
 * db/schema.sql re-run since labels arrived. Naming it there would fail every
 * insert while the list, read with SELECT *, went on loading as if all were
 * well.
 */
function insertWord(sql, v) {
  return sql`
    INSERT INTO words (user_id, base, translations, pos, forms, example, example_translation)
    VALUES (${v.userId}, ${v.base}, ${v.translations}, ${v.pos}, ${v.forms}::jsonb, ${v.example}, ${v.exampleTranslation})
    ON CONFLICT (user_id, base) DO UPDATE
      SET translations = EXCLUDED.translations, pos = EXCLUDED.pos,
          forms = CASE
            WHEN jsonb_array_length(EXCLUDED.forms) = 0 THEN words.forms
            WHEN EXISTS (
              SELECT 1 FROM jsonb_array_elements(words.forms) AS f
              WHERE lower(f->>'word') = lower(EXCLUDED.forms->0->>'word')
            ) THEN words.forms
            ELSE words.forms || EXCLUDED.forms
          END,
          example = COALESCE(EXCLUDED.example, words.example),
          example_translation = COALESCE(EXCLUDED.example_translation, words.example_translation)
    RETURNING *
  `;
}

/**
 * The same save, carrying labels (the reader's active label, while reading).
 * A second whole statement rather than a second step, so a word is never
 * saved without the label it was saved under. A word saved again keeps every
 * label it had and gains only those it lacks, matched case-insensitively, in
 * the order given.
 */
function insertLabelledWord(sql, v, labels) {
  return sql`
    INSERT INTO words (user_id, base, translations, pos, forms, example, example_translation, labels)
    VALUES (${v.userId}, ${v.base}, ${v.translations}, ${v.pos}, ${v.forms}::jsonb, ${v.example}, ${v.exampleTranslation}, ${labels}::text[])
    ON CONFLICT (user_id, base) DO UPDATE
      SET translations = EXCLUDED.translations, pos = EXCLUDED.pos,
          forms = CASE
            WHEN jsonb_array_length(EXCLUDED.forms) = 0 THEN words.forms
            WHEN EXISTS (
              SELECT 1 FROM jsonb_array_elements(words.forms) AS f
              WHERE lower(f->>'word') = lower(EXCLUDED.forms->0->>'word')
            ) THEN words.forms
            ELSE words.forms || EXCLUDED.forms
          END,
          example = COALESCE(EXCLUDED.example, words.example),
          example_translation = COALESCE(EXCLUDED.example_translation, words.example_translation),
          labels = words.labels || ARRAY(
            SELECT a FROM unnest(EXCLUDED.labels) WITH ORDINALITY AS t(a, n)
            WHERE lower(a) NOT IN (SELECT lower(l) FROM unnest(words.labels) AS l)
            ORDER BY n
          )
    RETURNING *
  `;
}

/**
 * Changes one saved word: either its example (`example`,
 * `example_translation`) or its labels (`addLabels`, `removeLabels`), never
 * both in one request. Each writes only its own columns, so a grade landing
 * at the same moment keeps its schedule.
 */
export async function PATCH(request) {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  // `in` throws on a primitive, which would answer a malformed body with a 500.
  if (body == null || typeof body !== "object") return Response.json({ error: "Invalid body" }, { status: 400 });
  const labelEdit = "addLabels" in body || "removeLabels" in body;
  if (labelEdit && ("example" in body || "example_translation" in body)) {
    return Response.json({ error: "Change the example and the labels separately" }, { status: 400 });
  }
  return labelEdit ? patchLabels(user, body) : patchExample(user, body);
}

async function patchExample(user, { id, example, example_translation }) {
  if (!isValidWordId(id)) return Response.json({ error: "Invalid id" }, { status: 400 });
  if (!isExampleText(example)) return Response.json({ error: "Invalid example" }, { status: 400 });
  if (example_translation != null && (typeof example_translation !== "string" || example_translation.length > MAX_EXAMPLE)) {
    return Response.json({ error: "Invalid example_translation" }, { status: 400 });
  }

  const sql = getDb();
  const rows = await sql`
    UPDATE words SET example = ${example.trim()}, example_translation = ${example_translation?.trim() || null}
    WHERE id = ${id} AND user_id = ${user.id}
    RETURNING id, example, example_translation
  `;
  if (!rows[0]) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ word: rows[0] });
}

/**
 * Adds and removes labels on one word, in one statement. Sent as changes
 * rather than as the whole list, so two edits made at once (the active label
 * from the reader, a chip from the word list, another tab) both land instead
 * of the later overwriting the earlier. The new list is computed from the
 * row's own column inside the UPDATE, so Postgres recomputes it if another
 * write gets to the row first.
 *
 * A label already on the word, in any case, is not added again and keeps its
 * spelling. Labels keep the order they were added in.
 */
async function patchLabels(user, { id, addLabels, removeLabels }) {
  if (!isValidWordId(id)) return Response.json({ error: "Invalid id" }, { status: 400 });
  const add = normalizeLabels(addLabels ?? []);
  const remove = normalizeLabels(removeLabels ?? []);
  if (add == null || remove == null) return Response.json({ error: "Invalid labels" }, { status: 400 });
  if (add.length === 0 && remove.length === 0) return Response.json({ error: "No labels to change" }, { status: 400 });
  // Both at once would make the result depend on which is applied first.
  const removing = new Set(remove.map((l) => l.toLowerCase()));
  if (add.some((l) => removing.has(l.toLowerCase()))) {
    return Response.json({ error: "A label cannot be added and removed at once" }, { status: 400 });
  }

  const sql = getDb();
  let rows;
  try {
    rows = await sql`
      UPDATE words SET labels = ARRAY(
          SELECT l FROM unnest(labels) WITH ORDINALITY AS t(l, n)
          WHERE lower(l) NOT IN (SELECT lower(r) FROM unnest(${remove}::text[]) AS r)
          ORDER BY n
        ) || ARRAY(
          SELECT a FROM unnest(${add}::text[]) WITH ORDINALITY AS t(a, n)
          WHERE lower(a) NOT IN (SELECT lower(l) FROM unnest(labels) AS l)
          ORDER BY n
        )
      WHERE id = ${id} AND user_id = ${user.id}
      RETURNING id, labels
    `;
  } catch (e) {
    if (e?.code === CHECK_VIOLATION) return tooManyLabels();
    throw e;
  }
  if (!rows[0]) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ word: rows[0] });
}
