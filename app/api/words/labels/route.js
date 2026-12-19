import { getAuth } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import { normalizeLabel } from "@/lib/shared/labels";

/**
 * Renames a label on every word of the reader's that carries it, in one
 * statement, so a rename cannot land on some words and not others. Body:
 * `{ from, to }`, matched case-insensitively.
 *
 * Renaming onto a label a word already carries merges the two on that word
 * rather than listing it twice; the merged label keeps the place and spelling
 * of the one that was already there. A rename that only changes case rewrites
 * the spelling everywhere, which is also how words that disagree on case are
 * brought back into line.
 *
 * Answers `{ words: [{ id, labels }] }` for the words it changed, and nothing
 * else, so the browser merges labels alone into rows that may have been graded
 * meanwhile.
 */
export async function PATCH(request) {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const from = normalizeLabel(body?.from);
  const to = normalizeLabel(body?.to);
  if (from == null || to == null) return Response.json({ error: "Invalid label" }, { status: 400 });

  const sql = getDb();
  const words = await sql`
    UPDATE words SET labels = CASE
        WHEN EXISTS (SELECT 1 FROM unnest(labels) AS l WHERE lower(l) = lower(${to}) AND lower(l) <> lower(${from}))
          THEN ARRAY(
            SELECT l FROM unnest(labels) WITH ORDINALITY AS t(l, n)
            WHERE lower(l) <> lower(${from})
            ORDER BY n
          )
        ELSE ARRAY(
          SELECT CASE WHEN lower(l) = lower(${from}) THEN ${to} ELSE l END
          FROM unnest(labels) WITH ORDINALITY AS t(l, n)
          ORDER BY n
        )
      END
    WHERE user_id = ${user.id}
      AND EXISTS (SELECT 1 FROM unnest(labels) AS l WHERE lower(l) = lower(${from}))
    RETURNING id, labels
  `;
  return Response.json({ words });
}

/**
 * Takes a label off every word of the reader's that carries it, in one
 * statement. The label is `?name=`, matched case-insensitively. The words
 * themselves stay. Answers like PATCH.
 */
export async function DELETE(request) {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const name = normalizeLabel(new URL(request.url).searchParams.get("name"));
  if (name == null) return Response.json({ error: "Invalid label" }, { status: 400 });

  const sql = getDb();
  const words = await sql`
    UPDATE words SET labels = ARRAY(
        SELECT l FROM unnest(labels) WITH ORDINALITY AS t(l, n)
        WHERE lower(l) <> lower(${name})
        ORDER BY n
      )
    WHERE user_id = ${user.id}
      AND EXISTS (SELECT 1 FROM unnest(labels) AS l WHERE lower(l) = lower(${name}))
    RETURNING id, labels
  `;
  return Response.json({ words });
}
