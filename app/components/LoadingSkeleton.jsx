"use client";
import { useEffect, useState } from "react";
import LukuLogo from "./LukuLogo.jsx";

/**
 * How long the first screen stays plain before the skeleton appears. Most
 * loads that finish inside it would only flash the skeleton; past it, a
 * page-shaped placeholder reads as "nearly there" where a lone "Loading…"
 * read as nothing happening.
 */
export const SKELETON_DELAY_MS = 200;

const D = "#0f1117";
const bar = { background: "rgba(255,255,255,0.06)", borderRadius: 12, animation: "luku-skeleton-pulse 1.4s ease-in-out infinite" };
const label = { ...bar, width: 56, height: 10, borderRadius: 4, marginBottom: 8 };
const hidden = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" };

// Two loading screens can follow each other — sign-in in `Luku`, then the
// server-key probe in `LukuApp` for a reader with no saved key — and each is
// a fresh mount. Once the skeleton has been drawn in this page load, a later
// one starts drawn, or the reader would see it blink out for the delay.
// Nothing account-specific is held, so it may outlive the auth gate.
let drawnThisLoad = false;

/**
 * The first screen, shown while sign-in is checked. Shaped like the home
 * screen a returning reader lands on: the header matches LukuApp's, so the
 * logo does not move when the app replaces it, and the blocks stand where
 * the Review and Scan sections will be.
 *
 * The status text is there from the start, so a screen reader hears
 * "Loading…" at once; only the drawing waits for the delay.
 */
export default function LoadingSkeleton() {
  const [shown, setShown] = useState(() => drawnThisLoad);

  useEffect(() => {
    if (shown) return undefined;
    const t = setTimeout(() => { drawnThisLoad = true; setShown(true); }, SKELETON_DELAY_MS);
    return () => clearTimeout(t);
  }, [shown]);

  return (
    <div role="status" style={{ minHeight: "100vh", background: D, color: "#e8e0d5", fontFamily: "Georgia,serif" }}>
      <span style={hidden}>Loading…</span>
      {shown && (
        <div aria-hidden="true" data-testid="loading-skeleton">
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 20px", borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
            <LukuLogo size={32} />
            <div>
              <div style={{ fontSize: 15, fontWeight: 600 }}>Luku</div>
              <div className="luku-tagline" style={{ fontSize: 9, color: "#555", letterSpacing: "0.1em", textTransform: "uppercase", whiteSpace: "nowrap" }}>AI Finnish Reader</div>
            </div>
          </div>
          <div style={{ padding: "28px 20px 36px", display: "flex", justifyContent: "center" }}>
            <div style={{ width: "100%", maxWidth: 400 }}>
              <div style={{ marginBottom: 32 }}>
                <div style={label} />
                <div style={{ ...bar, height: 54 }} />
                <div style={{ ...bar, height: 44, marginTop: 10 }} />
              </div>
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.07)", paddingTop: 24 }}>
                <div style={label} />
                <div style={{ display: "flex", gap: 10 }}>
                  <div style={{ ...bar, flex: 1, height: 46 }} />
                  <div style={{ ...bar, flex: 1, height: 46 }} />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      <style>{`
        @keyframes luku-skeleton-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
        /* LukuApp hides its tagline on a phone; the same rule here keeps the
           name from shifting when the app replaces the skeleton. */
        @media (max-width: 460px) { .luku-tagline { display: none; } }
        @media (prefers-reduced-motion: reduce) {
          [data-testid="loading-skeleton"] * { animation: none !important; }
        }
      `}</style>
    </div>
  );
}
