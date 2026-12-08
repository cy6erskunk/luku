/**
 * The reader's OAuth connections. Every case is about a disconnect holding and
 * staying the reader's own: it is scoped by the session, it refuses the
 * client on Luku's side before asking Neon anything, a half-done disconnect
 * or a Neon outage still refuses the client, and only the session's user can
 * lift a refusal.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fakeSql } from "@/lib/__tests__/helpers/fakeSql.js";

const mocks = vi.hoisted(() => ({ session: null, sql: null, oauth2: null, order: [] }));

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    getSession: () => Promise.resolve({ data: mocks.session }),
    oauth2: mocks.oauth2,
  }),
  authBaseUrl: () => "https://auth.test/neondb/auth",
}));
vi.mock("@/lib/db", () => ({ getDb: () => mocks.sql }));
vi.mock("@neon/oauth/mcp", () => ({ createMcpAuth: () => ({}) }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

const { GET, DELETE, POST } = await import("../route.js");
const Sentry = await import("@sentry/nextjs");

const CONSENTS = [
  { id: "k1", clientId: "c-claude", userId: "u1", createdAt: "2026-11-02T00:00:00Z" },
  { id: "k2", clientId: "c-claude", userId: "u1", createdAt: "2026-11-01T00:00:00Z" },
  { id: "k3", clientId: "c-other", userId: "u1", createdAt: "2026-11-03T00:00:00Z" },
];

const del = (clientId) =>
  ({ url: `https://luku.test/api/mcp/connections${clientId === undefined ? "" : `?client_id=${encodeURIComponent(clientId)}`}` });
const post = (body) => ({ json: () => Promise.resolve(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("MCP_OAUTH_RESOURCE", "https://luku.test/api/mcp");
  mocks.session = { user: { id: "u1" } };
  mocks.order = [];
  const sql = fakeSql();
  mocks.sql = (...args) => { mocks.order.push("sql"); return sql(...args); };
  mocks.sql.calls = sql.calls;
  mocks.sql.queue = sql.queue;
  mocks.oauth2 = {
    getConsents: vi.fn(async () => ({ data: CONSENTS, error: null })),
    deleteConsent: vi.fn(async () => { mocks.order.push("deleteConsent"); return { data: {}, error: null }; }),
    publicClient: vi.fn(async ({ query }) => ({ data: query.client_id === "c-claude" ? { client_name: "Claude" } : {}, error: null })),
  };
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/mcp/connections", () => {
  it("returns 401 when signed out, without asking Neon", async () => {
    mocks.session = null;
    const res = await GET();
    expect(res.status).toBe(401);
    expect(mocks.oauth2.getConsents).not.toHaveBeenCalled();
  });

  it("lists nothing, without asking Neon, when OAuth is off", async () => {
    vi.stubEnv("MCP_OAUTH_RESOURCE", "");
    const res = await GET();
    expect(await res.json()).toEqual({ connections: [] });
    expect(mocks.oauth2.getConsents).not.toHaveBeenCalled();
  });

  it("lists one entry per client, named where the client gave a name, dated by its first approval", async () => {
    const res = await GET();
    const { connections } = await res.json();
    expect(connections).toEqual([
      { client_id: "c-claude", name: "Claude", created_at: "2026-11-01T00:00:00Z" },
      { client_id: "c-other", name: null, created_at: "2026-11-03T00:00:00Z" },
    ]);
  });

  it("keeps a client whose name lookup fails, unnamed", async () => {
    mocks.oauth2.publicClient.mockRejectedValue(new Error("network"));
    const { connections } = await (await GET()).json();
    expect(connections.map((c) => [c.client_id, c.name])).toEqual([["c-claude", null], ["c-other", null]]);
  });

  it("answers an error, not an empty list, when Neon refuses the list, and reports why", async () => {
    mocks.oauth2.getConsents.mockResolvedValue({ data: null, error: { status: 404, message: "Not found" } });
    const res = await GET();
    expect(res.status).toBe(502);
    expect(Sentry.captureException).toHaveBeenCalled();
  });

  it("reads a snake_case consent row too, rather than listing nothing", async () => {
    mocks.oauth2.getConsents.mockResolvedValue({
      data: [{ id: "k9", client_id: "c-claude", created_at: "2026-10-01T00:00:00Z" }], error: null,
    });
    const { connections } = await (await GET()).json();
    expect(connections).toEqual([{ client_id: "c-claude", name: "Claude", created_at: "2026-10-01T00:00:00Z" }]);
  });
});

describe("DELETE /api/mcp/connections", () => {
  it("returns 401 when signed out, writing nothing", async () => {
    mocks.session = null;
    const res = await DELETE(del("c-claude"));
    expect(res.status).toBe(401);
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("returns 400 without a client id", async () => {
    const res = await DELETE(del());
    expect(res.status).toBe(400);
  });

  it("refuses a client that has no consent left, which may still hold working tokens", async () => {
    const res = await DELETE(del("c-unlisted"));

    expect(await res.json()).toEqual({ ok: true, still_listed: false });
    expect(mocks.sql.calls[0].values).toEqual(["u1", "c-unlisted"]);
    expect(mocks.oauth2.deleteConsent).not.toHaveBeenCalled();
  });

  it("refuses the client for the session's user first, then deletes each of its consents", async () => {
    const res = await DELETE(del("c-claude"));

    expect(await res.json()).toEqual({ ok: true, still_listed: false });
    expect(mocks.sql.calls[0].text).toContain("INSERT INTO mcp_oauth_revocations");
    expect(mocks.sql.calls[0].values).toEqual(["u1", "c-claude"]);
    expect(mocks.oauth2.deleteConsent.mock.calls.map(([a]) => a.id)).toEqual(["k1", "k2"]);
    // The refusal is what stops the client; a consent deleted first and a
    // failed insert after it would leave a client unlisted and still working.
    expect(mocks.order).toEqual(["sql", "deleteConsent", "deleteConsent"]);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it("still refuses the client when Neon will not delete a consent, and says it is still listed", async () => {
    mocks.oauth2.deleteConsent
      .mockResolvedValueOnce({ data: null, error: { status: 500, message: "boom" } })
      .mockRejectedValueOnce(new Error("network"));
    const res = await DELETE(del("c-claude"));

    expect(await res.json()).toEqual({ ok: true, still_listed: true });
    expect(mocks.sql.calls).toHaveLength(1);
    expect(Sentry.captureException).toHaveBeenCalled();
  });

  it("deletes no consent when the refusal cannot be written", async () => {
    mocks.sql.queue(new Error("connection refused"));
    await expect(DELETE(del("c-claude"))).rejects.toThrow("connection refused");
    expect(mocks.oauth2.deleteConsent).not.toHaveBeenCalled();
  });

  it("still refuses the client when Neon cannot list consents, and says it may still be listed", async () => {
    // An outage at Neon must not keep a client connected.
    mocks.oauth2.getConsents.mockResolvedValue({ data: null, error: { status: 502, message: "Bad Gateway" } });
    const res = await DELETE(del("c-claude"));

    expect(await res.json()).toEqual({ ok: true, still_listed: true });
    expect(mocks.sql.calls[0].text).toContain("INSERT INTO mcp_oauth_revocations");
    expect(Sentry.captureException).toHaveBeenCalled();
  });
});

describe("POST /api/mcp/connections (re-approval)", () => {
  it("returns 401 when signed out, writing nothing", async () => {
    mocks.session = null;
    const res = await POST(post({ client_id: "c-claude" }));
    expect(res.status).toBe(401);
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("returns 404 when OAuth is off", async () => {
    vi.stubEnv("MCP_OAUTH_RESOURCE", "");
    const res = await POST(post({ client_id: "c-claude" }));
    expect(res.status).toBe(404);
  });

  it("returns 400 without a client id", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
  });

  it("lifts the session user's refusal of that client, and no one else's", async () => {
    const res = await POST(post({ client_id: "c-claude", user_id: "u-victim" }));

    expect(res.status).toBe(200);
    expect(mocks.sql.calls[0].text).toContain("DELETE FROM mcp_oauth_revocations");
    expect(mocks.sql.calls[0].values).toEqual(["u1", "c-claude"]);
  });
});
