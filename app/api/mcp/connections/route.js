/**
 * The reader's approved OAuth connections to /api/mcp: list, disconnect, and
 * the re-approval that undoes a disconnect.
 *
 * Session-authenticated, like /api/mcp/tokens. The user id every query is
 * scoped by is the session's, and the consent list comes from Neon Auth for
 * that same session, so whatever client id a request names, it can only
 * refuse or restore a client for the reader's own account. See lib/mcp/oauthConnections.js for why a
 * disconnect is a Luku-side revocation and not only a deleted consent.
 */
import * as Sentry from "@sentry/nextjs";
import { getAuth } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import { oauthEnabled } from "@/lib/mcp/oauth";
import {
  disconnectClient, isWellFormedClientId, liftRevocation, listConnections,
} from "@/lib/mcp/oauthConnections";

async function requireUser() {
  const { data: session } = await getAuth().getSession();
  return session?.user ?? null;
}

const off = () => Response.json({ error: "OAuth is not enabled" }, { status: 404 });

export async function GET() {
  const user = await requireUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!oauthEnabled()) return Response.json({ connections: [] });

  try {
    return Response.json({ connections: await listConnections(getAuth()) });
  } catch (e) {
    // A failed list must not look like an empty one: the panel would say
    // nothing is connected when it has no idea.
    Sentry.captureException(e);
    return Response.json({ error: "Could not load sign-in connections" }, { status: 502 });
  }
}

/**
 * Disconnect: `?client_id=`. Also what Luku's consent page calls to put a
 * refusal back when an Allow it lifted the refusal for then fails.
 */
export async function DELETE(request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!oauthEnabled()) return off();

  const clientId = new URL(request.url).searchParams.get("client_id");
  if (!isWellFormedClientId(clientId)) return Response.json({ error: "Missing client_id" }, { status: 400 });

  const result = await disconnectClient(getAuth(), getDb(), user.id, clientId);
  // The reader is told only that the row may have stayed; why is the
  // operator's to find.
  if (result.error) Sentry.captureException(result.error);
  // The client is refused from here on whatever happened to the consent. The
  // reply says whether it may still be listed, so the panel can say why it is
  // still there instead of looking like the button did nothing.
  return Response.json({ ok: true, still_listed: result.stillListed });
}

/**
 * Re-approval: `{ client_id }`, sent by Luku's consent page just before it
 * accepts. The reader is approving that client right now, so a revocation
 * left over from an earlier disconnect must not refuse what they approve.
 * Without this call, the new token would be refused and the client would
 * send them back through sign-in forever.
 */
export async function POST(request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!oauthEnabled()) return off();

  let body = {};
  try { body = (await request.json()) ?? {}; } catch { body = {}; }
  const clientId = body.client_id;
  if (!isWellFormedClientId(clientId)) return Response.json({ error: "Missing client_id" }, { status: 400 });

  await liftRevocation(getDb(), user.id, clientId);
  return Response.json({ ok: true });
}
