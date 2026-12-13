import * as Sentry from "@sentry/nextjs";
import { getAuth } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import { isValidWordId } from "@/lib/reviews";
// The same caps the MCP server writes examples through, so neither path can
// store what the other refuses.
import { MAX_EXAMPLE, isExampleText } from "@/lib/words";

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
    words = await sql`
      SELECT w.*,
        CASE WHEN c.word_id IS NULL THEN NULL ELSE json_build_object(
          'ease_factor', c.ease_factor, 'interval_days', c.interval_days,
          'review_count', c.review_count, 'lapses', c.lapses,
          'next_review_at', c.next_review_at, 'created_at', c.created_at
        ) END AS reverse
      FROM words w
      LEFT JOIN cards c ON c.word_id = w.id AND c.user_id = w.user_id AND c.direction = 'reverse'
      WHERE w.user_id = ${user.id}
      ORDER BY w.next_review_at ASC
    `;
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

  const { word, base, translations, pos, formTranslation, example, example_translation } = await request.json();
  const sql = getDb();

  const baseForm = base ?? word;
  const forms = word && baseForm && word.toLowerCase() !== baseForm.toLowerCase()
    ? [{ word, translation: formTranslation ?? null }]
    : [];

  const rows = await sql`
    INSERT INTO words (user_id, base, translations, pos, forms, example, example_translation)
    VALUES (${user.id}, ${baseForm}, ${translations}, ${pos ?? "other"}, ${JSON.stringify(forms)}::jsonb, ${example ?? null}, ${example_translation ?? null})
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
  return Response.json({ word: rows[0] ?? null });
}

/**
 * Replaces a saved word's example. Only the two example columns are written,
 * so a grade landing at the same moment keeps its schedule.
 */
export async function PATCH(request) {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const { id, example, example_translation } = await request.json();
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
