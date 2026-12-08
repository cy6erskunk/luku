"use client";
/**
 * The login and consent pages Neon Auth sends a browser to while an MCP client
 * (claude.ai, Claude Code) asks to connect.
 *
 * Neon Auth runs the authorization server, but these two pages are ours: it
 * redirects here with a signed query (`sig`, `ba_param`, the client's
 * parameters), and the auth client attaches that query to every request made
 * from the page, so whatever the reader does next resumes the authorization.
 *
 * Login has two cases, and the second is the one that matters in practice.
 * Signed out, SignIn works unchanged: a Google round trip or an email sign-in
 * carries the query through and lands on consent or straight back at the
 * client. Signed in already — likely, since our session cookie lives on this
 * domain while the authorize endpoint lives on Neon's and cannot see it — the
 * page offers to continue as that account rather than asking for a sign-in
 * the reader has already done.
 *
 * Both actions answer `{ redirect: true, url }`. The auth client's redirect
 * plugin follows it; following it here as well costs nothing and keeps the
 * page from stalling if that plugin is ever configured away.
 */
import { useEffect, useState } from "react";
import { authClient } from "../lib/authClient.js";
import { reportClientError } from "../lib/report.js";
import { Bp, Bg } from "../lib/styles.js";
import LukuLogo from "./LukuLogo.jsx";
import SignIn, { RESTART_CONNECTION } from "./SignIn.jsx";

const D = "#0f1117";

/**
 * The authorization request Neon redirected with: the client's own parameters
 * plus `sig`, which Neon appends. Without `sig` there is no authorization to
 * resume — someone opened the page by hand.
 *
 * null until mounted: the page also renders on the server, which has no URL to
 * read, and answering "not signed" there would hydrate into a different page.
 */
function useOAuthQuery() {
  const [query, setQuery] = useState(null);
  useEffect(() => { setQuery(new URLSearchParams(window.location.search)); }, []);
  return query;
}

/** Throws rather than doing nothing on a reply with nowhere to go, so the
 *  caller's catch re-enables the buttons instead of leaving them dead. */
function follow(result) {
  if (result?.error) throw result.error;
  const url = result?.data?.url ?? result?.data?.redirect_uri;
  if (!url) throw new Error("OAuth reply carried no redirect");
  window.location.href = url;
}

/**
 * What each scope adds beyond the card access the consent screen describes.
 * `consent({ accept })` sends no `scope`, and the provider then grants every
 * scope in the signed query, so the screen lists all of them. A scope not
 * named here is shown as it was asked for: we can't say what it grants.
 */
const SCOPE_GRANTS = {
  openid: "Confirm which Luku account you signed in with",
  profile: "See your name and profile picture",
  email: "See your email address",
  offline_access: "Keep its access after this visit, renewing it without asking you again",
};

/**
 * The requested scopes, deduplicated, each as a line a reader can act on.
 * Known scopes come in SCOPE_GRANTS' order whatever order the client asked
 * in, so what it learns about you reads together; unknown ones follow, as
 * asked.
 */
function scopeGrants(scope) {
  const scopes = [...new Set((scope ?? "").split(" ").filter(Boolean))];
  const known = Object.keys(SCOPE_GRANTS);
  const rank = (s) => (known.includes(s) ? known.indexOf(s) : known.length);
  return scopes
    .sort((a, b) => rank(a) - rank(b))
    .map((s) => ({ scope: s, text: SCOPE_GRANTS[s] ?? `Other access it asked for: ${s}` }));
}

/** The host a URL names, or null for anything that is not one. */
function hostOf(value) {
  try { return new URL(value).host; } catch { return null; }
}

function Frame({ children }) {
  return (
    <div style={{ minHeight: "100vh", background: D, color: "#e8e0d5", fontFamily: "Georgia,serif", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ maxWidth: 400, width: "100%", textAlign: "center" }}>
        <LukuLogo size={48} style={{ display: "block", margin: "0 auto 20px" }} />
        {children}
      </div>
    </div>
  );
}

const text = { color: "#9a928a", fontSize: 14, lineHeight: 1.7, marginBottom: 20 };
const grantPanel = { textAlign: "left", background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 12, padding: "12px 16px", marginBottom: 20 };
const grantHeading = { fontSize: 12, color: "#6b645e", margin: "0 0 8px" };
const grantList = { listStyle: "none", margin: 0, padding: 0 };
const grantItem = { display: "flex", gap: 10, color: "#9a928a", fontSize: 13, lineHeight: 1.5, padding: "3px 0" };
const grantMark = { color: "#4a7c9e", flexShrink: 0 };
const errStyle = { marginTop: 12, padding: "10px 14px", background: "rgba(180,80,80,0.1)", border: "1px solid rgba(180,80,80,0.3)", borderRadius: 10, fontSize: 12, color: "#c48a8a" };

function Loading() {
  return <Frame><div style={{ color: "#4a7c9e", fontSize: 14 }}>Loading…</div></Frame>;
}

function NothingToResume() {
  return (
    <Frame>
      <p style={text}>This page is where an app asking to connect to your Luku cards sends you. Start from that app — Claude&apos;s connector settings, for example — and it will bring you back here.</p>
      <a href="/" style={{ ...Bg, display: "inline-block", textDecoration: "none" }}>Go to Luku</a>
    </Frame>
  );
}

export function OAuthLogin() {
  const query = useOAuthQuery();
  const session = authClient.useSession();
  const user = session.data?.user ?? null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  if (query === null || session.isPending) return <Loading />;
  if (!query.has("sig")) return <NothingToResume />;
  if (!user) return <SignIn intro="Sign in to let the app that sent you here read and refine your Luku cards." />;

  // A client asking for a fresh sign-in (prompt=login, or a max_age the
  // current session may not meet) is not answered by the existing session:
  // continuing with it would send the reader straight back here. Signing in
  // again is what satisfies it, and SignIn works while signed in.
  const prompts = (query.get("prompt") ?? "").split(" ");
  if (prompts.includes("login") || query.has("max_age")) {
    return <SignIn intro="The app that sent you here asks you to sign in again before it connects to your Luku cards." />;
  }

  const resume = async () => {
    setErr(""); setBusy(true);
    try {
      follow(await authClient.oauth2.continue({ selected: true }));
    } catch (e) {
      reportClientError("[oauth continue]", e);
      setErr(`Could not continue. ${RESTART_CONNECTION}`);
      setBusy(false);
    }
  };

  const switchAccount = async () => {
    setErr("");
    try {
      const result = await authClient.signOut();
      if (result?.error) throw result.error;
    } catch (e) {
      reportClientError("[oauth sign-out]", e);
      setErr(`Could not sign out. ${RESTART_CONNECTION}`);
    }
  };

  return (
    <Frame>
      <p style={text}>Signed in as <strong style={{ color: "#e8e0d5" }}>{user.email || user.name}</strong>.</p>
      <button onClick={resume} disabled={busy} style={{ ...Bp, width: "100%", marginBottom: 10, opacity: busy ? 0.6 : 1 }}>
        {busy ? "Continuing…" : "Continue"}
      </button>
      {/* Signing out keeps the signed query in the URL, so SignIn renders next
          and the authorization resumes under the other account. */}
      <button onClick={switchAccount} disabled={busy} style={{ ...Bg, width: "100%", fontSize: 13 }}>
        Use a different account
      </button>
      {err && <div role="alert" style={errStyle}>{err}</div>}
    </Frame>
  );
}

export function OAuthConsent() {
  const query = useOAuthQuery();
  const session = authClient.useSession();
  const user = session.data?.user ?? null;
  const [clientName, setClientName] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // Read in an effect: the page also renders on the server, where there is no
  // window. A name that fails to load is not worth blocking on — the prompt
  // falls back to "An app", and the decision is the reader's either way.
  useEffect(() => {
    const clientId = new URLSearchParams(window.location.search).get("client_id");
    if (!clientId) return;
    let live = true;
    authClient.oauth2.publicClient({ query: { client_id: clientId } })
      .then(({ data }) => { if (live && data?.client_name) setClientName(data.client_name); })
      .catch((e) => reportClientError("[oauth publicClient]", e));
    return () => { live = false; };
  }, []);

  if (query === null || session.isPending) return <Loading />;
  if (!query.has("sig")) return <NothingToResume />;
  if (!user) return <SignIn intro="Sign in to let the app that sent you here read and refine your Luku cards." />;

  // The name is whatever the client says about itself — anyone can register
  // one called "Claude". The redirect URI is the part that cannot lie: it is
  // signed into the query and it is where the code goes. Its host is shown
  // beside the name, so a reader can see who would actually receive access.
  const returnHost = hostOf(query.get("redirect_uri"));
  const grants = scopeGrants(query.get("scope"));

  const answer = async (accept) => {
    setErr(""); setBusy(true);
    // A client the reader disconnected earlier is still refused by Luku. If
    // they now approve the same one again, that refusal has to go first, or
    // the token they are approving would be refused and the client would
    // send them back here forever. First, not after consent(): the auth
    // client's redirect plugin can leave the page as soon as consent()
    // answers, and the client may call Luku with its new token before a
    // later lift lands. A 404 means this deployment has OAuth off and so has
    // no refusals to lift.
    const clientId = accept ? query.get("client_id") : null;
    let lifted = false;
    try {
      if (clientId) {
        const res = await fetch("/api/mcp/connections", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ client_id: clientId }),
        });
        if (!res.ok && res.status !== 404) throw new Error(`Re-approval failed (${res.status})`);
        lifted = res.ok;
      }
      follow(await authClient.oauth2.consent({ accept }));
    } catch (e) {
      reportClientError("[oauth consent]", e);
      // The approval did not go through, so put the refusal back. Without
      // this, a disconnected client's old tokens would work again with no
      // approval on record, which also means no row in the panel to
      // disconnect it from.
      if (lifted) {
        fetch(`/api/mcp/connections?client_id=${encodeURIComponent(clientId)}`, { method: "DELETE" })
          .then((res) => { if (!res.ok) throw new Error(`Re-refusal failed (${res.status})`); })
          .catch((e2) => reportClientError("[oauth consent re-refuse]", e2));
      }
      setErr(`Could not send your answer. ${RESTART_CONNECTION}`);
      setBusy(false);
    }
  };

  return (
    <Frame>
      <p style={{ ...text, color: "#e8e0d5", fontSize: 16 }}>
        <strong>{clientName ?? "An app"}</strong> wants to connect to your Luku cards
      </p>
      {returnHost && <p style={{ ...text, marginTop: -12, fontSize: 12 }}>Allowing sends you back to {returnHost}</p>}
      <p style={text}>
        It will be able to read your cards and their review schedule, and change a
        card&apos;s translations, part of speech and example sentence. It cannot
        reschedule, rename or delete a card. Signed in as {user.email || user.name}.
      </p>
      {grants.length > 0 && (
        // Left-aligned in a panel: centred list items leave their bullets at
        // the edge and wrap raggedly under the centred page.
        <div style={grantPanel}>
          <p id="oauth-scope-heading" style={grantHeading}>Allowing also lets it</p>
          <ul aria-labelledby="oauth-scope-heading" style={grantList}>
            {grants.map((g) => (
              <li key={g.scope} style={grantItem}>
                <span aria-hidden="true" style={grantMark}>•</span>
                <span>{g.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <button onClick={() => answer(true)} disabled={busy} style={{ ...Bp, width: "100%", marginBottom: 10, opacity: busy ? 0.6 : 1 }}>
        Allow
      </button>
      <button onClick={() => answer(false)} disabled={busy} style={{ ...Bg, width: "100%" }}>
        Deny
      </button>
      {err && <div role="alert" style={errStyle}>{err}</div>}
    </Frame>
  );
}
