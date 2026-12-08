/**
 * Approved OAuth connections to /api/mcp: listing them, cutting one off, and
 * lifting that again when the reader re-approves the same client.
 *
 * Neon Auth stores the approval as a consent row and exposes
 * oauth2.getConsents / oauth2.deleteConsent for the signed-in user. Deleting
 * the consent is not enough on its own. Neon's provider (better-auth's
 * oauth-provider) leaves the client's refresh tokens in place, and its
 * refresh grant checks neither the consent nor anything else that the reader
 * can withdraw, so a client that keeps refreshing keeps getting fresh access
 * tokens for up to 30 days. Luku verifies those tokens itself, so Luku is
 * where the cut-off has to hold: mcp_oauth_revocations names the (user,
 * client) pairs that resolveAccessToken (lib/mcp/oauth.js) refuses.
 *
 * The consent is still deleted, for two reasons: it takes the client out of
 * the panel's list, and it means a later authorization by that client goes
 * through Luku's consent page again. That page is the one place a revocation
 * is lifted. If the reader approves the same client there, they want it back.
 * Without the deletion, Neon would skip the page and the client would loop on
 * 401s with nothing to show the reader why.
 */

/** Whether this user has cut this client off. */
export async function isRevoked(sql, userId, clientId) {
  const rows = await sql`
    SELECT 1 FROM mcp_oauth_revocations
    WHERE user_id = ${userId} AND client_id = ${clientId}
  `;
  return rows.length > 0;
}

/** Records the cut-off. Doing it twice is harmless and moves the timestamp. */
export async function revokeClient(sql, userId, clientId) {
  await sql`
    INSERT INTO mcp_oauth_revocations (user_id, client_id)
    VALUES (${userId}, ${clientId})
    ON CONFLICT (user_id, client_id) DO UPDATE SET revoked_at = NOW()
  `;
}

/** Lifts a cut-off, for a reader who has just approved the client again. */
export async function liftRevocation(sql, userId, clientId) {
  await sql`
    DELETE FROM mcp_oauth_revocations
    WHERE user_id = ${userId} AND client_id = ${clientId}
  `;
}

/** A client_id as it may come from a request: a non-empty string of sane length. */
export function isWellFormedClientId(clientId) {
  return typeof clientId === "string" && clientId.length > 0 && clientId.length <= 512;
}

/**
 * A consent row's client id. better-auth names the field `clientId`, and so
 * does Neon's SDK, but that is read from package code, not from a live Neon
 * reply. A snake_case reply would otherwise make every consent look
 * malformed and the panel say nothing is connected.
 */
export function clientIdOf(consent) {
  return consent?.clientId ?? consent?.client_id;
}

/**
 * The reader's consents, from Neon Auth, for the session in the request's
 * cookies. Throws when Neon answers with an error. A failed list must not
 * read as "nothing is connected".
 */
export async function listConsents(auth) {
  const { data, error } = await auth.oauth2.getConsents();
  if (error) throw new Error(`getConsents failed (${error.status ?? "?"}): ${error.message ?? ""}`);
  return Array.isArray(data) ? data : [];
}

/**
 * One entry per client, with the name the client registered under. A client
 * can hold more than one consent row, and the reader thinks in clients, not
 * rows. A name that fails to load is left null. The panel then shows the
 * client id rather than failing the whole list.
 */
export async function listConnections(auth) {
  const byClient = new Map();
  for (const c of await listConsents(auth)) {
    const clientId = clientIdOf(c);
    if (!isWellFormedClientId(clientId)) continue;
    const prev = byClient.get(clientId);
    const created = c.createdAt ?? c.created_at ?? null;
    if (!prev || (created && (!prev.created_at || created < prev.created_at))) {
      byClient.set(clientId, { client_id: clientId, created_at: created });
    }
  }
  return Promise.all(
    [...byClient.values()].map(async (entry) => {
      let name = null;
      try {
        const { data } = await auth.oauth2.publicClient({ query: { client_id: entry.client_id } });
        if (typeof data?.client_name === "string" && data.client_name) name = data.client_name;
      } catch {
        // The name is a label; the id still identifies the client.
      }
      return { ...entry, name };
    }),
  );
}

/**
 * Cuts a client off for this user: the Luku-side revocation first, because
 * that is what actually stops the client, then every consent row it holds.
 *
 * The revocation does not wait on Neon and does not require a consent row.
 * It is scoped by the session's user, so the client id can name nothing of
 * anyone else's, and a client with working tokens but no consent left (an
 * Allow whose consent call failed after the lift) must still be refusable.
 * An outage at Neon must not keep a client connected either.
 *
 * The HTTP driver has no transactions, so each half-way state has to be safe.
 * If the revocation write fails, it throws before anything else has changed.
 * If listing or deleting the consents fails, the client is already refused
 * and `stillListed` says its row may remain, so the reader can press
 * Disconnect again. Returns `{ stillListed, error }`, `error` being the
 * cause for the operator when one is known.
 */
export async function disconnectClient(auth, sql, userId, clientId) {
  await revokeClient(sql, userId, clientId);

  let consents;
  try {
    consents = await listConsents(auth);
  } catch (e) {
    return { stillListed: true, error: e };
  }

  let left = 0;
  let error = null;
  for (const c of consents.filter((row) => clientIdOf(row) === clientId)) {
    try {
      const res = await auth.oauth2.deleteConsent({ id: c.id });
      if (res.error) { left += 1; error ??= new Error(`deleteConsent failed (${res.error.status ?? "?"}): ${res.error.message ?? ""}`); }
    } catch (e) {
      left += 1;
      error ??= e;
    }
  }
  return { stillListed: left > 0, error };
}
