/**
 * The reader's approved OAuth connections to /api/mcp: list, disconnect, and
 * the re-approval that undoes a disconnect.
 *
 * Session-authenticated, like /api/mcp/tokens. The user id every query is
 * scoped by is the session's, and the consent list comes from Neon Auth for
 * that same session, so a client id in the request can only name one of the
 * reader's own connections. See lib/mcp/oauthConnections.js for why a
 * disconnect is a Luku-side revocation and not only a deleted consent.
 */
import * as Sentry from "@sentry/nextjs";
import { getAuth } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import { oauthEnabled } from "@/lib/mcp/oauth";
import {
  disconnectClient, isWellFormedClientId, liftRevocation, listConnections, listConsents,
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

/** Disconnect: `?client_id=`. */
export async function DELETE(request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!oauthEnabled()) return off();

  const clientId = new URL(request.url).searchParams.get("client_id");
  if (!isWellFormedClientId(clientId)) return Response.json({ error: "Missing client_id" }, { status: 400 });

  const auth = getAuth();
  let consents;
  try {
    consents = await listConsents(auth);
  } catch (e) {
    Sentry.captureException(e);
    return Response.json({ error: "Could not reach sign-in" }, { status: 502 });
  }

  const result = await disconnectClient(auth, getDb(), user.id, clientId, consents);
  if (!result.found) return Response.json({ error: "Not found" }, { status: 404 });
  // The reader is told only that the row stayed; why Neon kept it is the
  // operator's to find.
  if (result.consentsLeft > 0) {
    Sentry.captureMessage(`deleteConsent failed for ${result.consentsLeft} consent(s)`, "warning");
  }
  // The client is refused from here on whatever happened to the consent. The
  // reply says whether it is still listed, so the panel can say why it is
  // still there instead of looking like the button did nothing.
  return Response.json({ ok: true, still_listed: result.consentsLeft > 0 });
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
