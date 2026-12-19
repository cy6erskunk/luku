"use client";

import { Analytics } from "@vercel/analytics/next";

/**
 * Vercel Web Analytics, sent page paths only. An event's `url` is the whole
 * address, and the OAuth screens carry the signed authorization request
 * (`client_id`, `redirect_uri`, `state`, `sig`) in theirs. No page here is
 * told apart by its query, so dropping it costs no report anything.
 *
 * A client component because `beforeSend` is a function, which the server
 * layout cannot hand across.
 */
export function stripQuery(event) {
  const url = new URL(event.url);
  url.search = "";
  url.hash = "";
  return { ...event, url: url.toString() };
}

export default function WebAnalytics() {
  return <Analytics beforeSend={stripQuery} />;
}
