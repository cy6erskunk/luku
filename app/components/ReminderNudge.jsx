"use client";
import { useEffect } from "react";
import { Bg } from "../lib/styles.js";
import BellIcon from "./BellIcon.jsx";

/**
 * A quiet offer of reminders, for a reader who has not turned them on. Put
 * where it is most use — after a review, and on the home screen of the
 * installed app — and always last on the screen, because it appears only once
 * the check has answered and must not move anything when it does.
 *
 * `onDismiss` is for putting focus elsewhere: the button that had it is gone.
 */
export default function ReminderNudge({ reminders, onOpen, onDismiss }) {
  const { status, check, nudgeDismissed, dismissNudge } = reminders;

  useEffect(() => { if (!nudgeDismissed && status === "idle") check(); }, [nudgeDismissed, status, check]);

  // Nothing for a check that failed, either: the reader did not ask for one.
  if (nudgeDismissed || (status !== "off" && status !== "install")) return null;

  return (
    <section
      aria-label="Reminders"
      style={{ marginTop: 28, padding: "14px 16px", textAlign: "left", background: "rgba(74,124,158,0.08)", border: "1px solid rgba(74,124,158,0.25)", borderRadius: 12 }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: "#c8c0b5" }}>
        <BellIcon size={15} style={{ color: "#7ab4d4", flexShrink: 0 }} />
        Get a reminder when words are due
      </div>
      <p style={{ fontSize: 12, color: "#9a9288", lineHeight: 1.6, margin: "6px 0 12px" }}>
        At most one notification a day, at a time you pick.
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={(e) => { e.stopPropagation(); onOpen(); }} style={{ ...Bg, flex: 1, padding: "9px 14px", fontSize: 13, borderColor: "rgba(74,124,158,0.4)", color: "#7ab4d4" }}>Set up</button>
        <button onClick={() => { onDismiss?.(); dismissNudge(); }} style={{ ...Bg, flex: 1, padding: "9px 14px", fontSize: 13, color: "#9a9288" }}>Not now</button>
      </div>
    </section>
  );
}
