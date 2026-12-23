import { useCallback, useEffect, useState } from "react";

/**
 * A reader arriving from a reminder, who asked for a review by tapping it.
 *
 * Either the app was started by the tap, at `/?review=due`, or it was already
 * running and the service worker sent it a message (public/sw.js). `requested`
 * stays true until `clear()`, since the word list may not have loaded yet.
 */
export function useReviewRequest() {
  const [requested, setRequested] = useState(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("review") === "due");

  // Taken out of the address, or reloading the page would start a review
  // again.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("review")) return;
    url.searchParams.delete("review");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);

  useEffect(() => {
    const worker = navigator.serviceWorker;
    if (!worker) return undefined;
    const onMessage = (e) => { if (e.data?.type === "luku:review-due") setRequested(true); };
    worker.addEventListener("message", onMessage);
    return () => worker.removeEventListener("message", onMessage);
  }, []);

  const clear = useCallback(() => setRequested(false), []);
  return { requested, clear };
}
