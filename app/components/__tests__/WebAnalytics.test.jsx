import { describe, it, expect } from "vitest";
import { stripQuery } from "../WebAnalytics.jsx";

describe("stripQuery", () => {
  it("drops the OAuth request from a consent page's URL", () => {
    const event = { type: "pageview", url: "https://luku.example/oauth/consent?client_id=c1&redirect_uri=https%3A%2F%2Fx&state=s&sig=secret#frag" };
    expect(stripQuery(event)).toEqual({ type: "pageview", url: "https://luku.example/oauth/consent" });
  });

  it("leaves a plain path as it was", () => {
    const event = { type: "pageview", url: "https://luku.example/" };
    expect(stripQuery(event)).toEqual(event);
  });
});
