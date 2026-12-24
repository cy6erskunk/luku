"use client";
import { useEffect, useRef, useState } from "react";
import { Bp, Bg } from "../lib/styles.js";
import { isIos } from "../lib/push.js";
import { reportClientError } from "../lib/report.js";
import { useDialog } from "../hooks/useDialog.js";

const text = { fontSize: 13, color: "#c8c0b5", lineHeight: 1.6 };
const small = { fontSize: 12, color: "#9a9288", lineHeight: 1.6 };

const HOURS = Array.from({ length: 24 }, (_, h) => h);
export const formatHour = (h) => `${String(h).padStart(2, "0")}:00`;

/** The day the next reminder falls on; an hour already begun has had its turn (saveSubscription). */
export const nextReminderDay = (hour, now = new Date()) => (hour > now.getHours() ? "today" : "tomorrow");

const glyph = { width: 17, height: 17, viewBox: "0 0 24 24", fill: "none", stroke: "#7ab4d4", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, style: { verticalAlign: "-3px", margin: "0 2px" } };
const ShareIcon = () => <svg {...glyph}><path d="M8 9H5v12h14V9h-3M12 15V3M8.5 6 12 2.5 15.5 6" /></svg>;
const AddIcon = () => <svg {...glyph}><rect x="3.5" y="3.5" width="17" height="17" rx="4" /><path d="M12 8v8M8 12h8" /></svg>;
const Name = ({ children }) => <strong style={{ color: "#e8e0d5", fontWeight: 600 }}>{children}</strong>;

function Steps({ children }) {
  return (
    <ol style={{ listStyle: "none", margin: "16px 0 0", padding: 0 }}>
      {children.map((step, i) => (
        <li key={i} style={{ ...text, display: "flex", gap: 12, marginBottom: 12 }}>
          <span aria-hidden="true" style={{ flexShrink: 0, width: 22, height: 22, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, lineHeight: 1, fontFamily: "monospace", color: "#7ab4d4", background: "rgba(74,124,158,0.15)", border: "1px solid rgba(74,124,158,0.35)" }}>{i + 1}</span>
          <span style={{ flex: 1, minWidth: 0 }}>{step}</span>
        </li>
      ))}
    </ol>
  );
}

function HourSelect({ value, onChange, disabled }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 18 }}>
      <label htmlFor="reminder-hour" style={text}>Remind me at</label>
      {/* 16px, because iOS zooms the page into any smaller field. */}
      <select
        id="reminder-hour"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        disabled={disabled}
        style={{ fontSize: 16, fontFamily: "Georgia,serif", padding: "9px 12px", borderRadius: 10, background: "#0f1117", color: "#e8e0d5", border: "1px solid rgba(255,255,255,0.16)", colorScheme: "dark", opacity: disabled ? 0.5 : 1 }}
      >
        {HOURS.map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}
      </select>
    </div>
  );
}

/** On iOS the app has to be on the Home Screen before it may ask for anything. */
function InstallSteps() {
  return (
    <>
      <div style={text}>
        On iPhone and iPad, notifications come only from an app on your Home Screen.
        Adding Luku takes a few taps:
      </div>
      <Steps>
        {[
          <>Tap <ShareIcon /> <Name>Share</Name>. If you don&apos;t see it in Safari, tap <Name>•••</Name> first.</>,
          <>Choose <AddIcon /> <Name>Add to Home Screen</Name>. You may need to scroll down to it.</>,
          <>Leave <Name>Open as Web App</Name> on if it is there, and tap <Name>Add</Name>.</>,
          <>Open <Name>Luku</Name> from your Home Screen, then tap <Name>☰</Name> → <Name>Reminders</Name>.</>,
        ]}
      </Steps>
      <div style={{ ...small, marginTop: 4 }}>
        The app keeps its own sign-in, so you may have to sign in and enter your API key
        once more. Your words come with your account. Needs iOS 16.4 or later.
      </div>
    </>
  );
}

function Blocked({ onRetry }) {
  return (
    <>
      <div style={text}>Notifications are blocked for Luku, so it can&apos;t ask again from here.</div>
      {isIos() ? (
        <Steps>
          {[
            <>Open the <Name>Settings</Name> app and tap <Name>Notifications</Name>.</>,
            <>Find <Name>Luku</Name> and turn on <Name>Allow Notifications</Name>.</>,
            <>Come back here to turn reminders on.</>,
          ]}
        </Steps>
      ) : (
        <Steps>
          {[
            <>Open this site&apos;s settings, from the icon beside the address, and allow <Name>Notifications</Name>.</>,
            <>Come back here to turn reminders on.</>,
          ]}
        </Steps>
      )}
      <button onClick={onRetry} style={{ ...Bg, width: "100%", marginTop: 6, color: "#9a9288" }}>Check again</button>
    </>
  );
}

/**
 * Daily reminders on this device: what stands in the way of them, the switch,
 * the time, and a test.
 *
 * Failures are told in here, as in the other dialogs. One that arrives after
 * the panel was closed goes to `onLost` instead, since the reader left
 * believing it had worked.
 */
export default function RemindersPanel({ reminders, onClose, onLost }) {
  const { status, hour, check, turnOn, turnOff, changeHour, sendTest } = reminders;
  // The time being chosen before reminders are on; afterwards `hour` is it.
  const [draftHour, setDraftHour] = useState(hour);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const panelRef = useDialog(onClose);
  const mountedRef = useRef(true);

  // Set on setup as well as cleared on cleanup, for Strict Mode's second run.
  useEffect(() => {
    const mounted = mountedRef;
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // On opening, and on coming back: the way out of "blocked" is a trip to
  // another app.
  useEffect(() => {
    check();
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [check]);

  // Turning reminders on or off removes the very button that was pressed.
  // Focus goes to the panel rather than falling out of the dialog. The same
  // goes for a button disabled while its request is out.
  useEffect(() => {
    if (!busy && document.activeElement === document.body) panelRef.current?.focus();
  }, [status, busy, panelRef]);

  const run = (name, action, lost) => async () => {
    setErr("");
    setNote("");
    setBusy(name);
    try {
      return await action();
    } catch (e) {
      reportClientError(`reminders: ${name}`, e);
      const message = e.status === 409 ? "Reminders are already on for too many devices. Turn them off on one you no longer use." : lost;
      if (mountedRef.current) setErr(message);
      // A test that failed out of sight has cost nothing worth a banner.
      else if (name !== "test") onLost?.(message);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
    return undefined;
  };

  const handleTurnOn = run("on", async () => {
    if (!(await turnOn(draftHour)) && mountedRef.current) setNote("Notifications weren't allowed, so reminders are still off.");
  }, "Couldn't confirm reminders were turned on.");
  const handleTurnOff = run("off", turnOff, "Couldn't confirm reminders were turned off.");
  const handleTest = run("test", async () => {
    await sendTest();
    if (mountedRef.current) setNote(`Sent. If nothing appears in a few seconds, check that ${isIos() ? "a Focus isn't silencing it" : "Do Not Disturb is off"}.`);
  }, "Couldn't send a test notification.");
  const handleHour = (h) => run("hour", () => changeHour(h), "Couldn't confirm the new reminder time.")();

  const loading = status === "idle" || status === "checking";

  return (
    <div
      data-testid="reminders-backdrop"
      onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center" }}
    >
      <div
        role="dialog"
        aria-modal="true"
        ref={panelRef}
        tabIndex={-1}
        aria-labelledby="reminders-heading"
        onClick={(e) => e.stopPropagation()}
        style={{ background: "#181d2a", borderRadius: 18, width: "100%", maxWidth: 440, margin: 16, maxHeight: "90vh", overflowY: "auto", outline: "none" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "18px 20px 14px", borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
          <div id="reminders-heading" style={{ fontSize: 14, fontWeight: 600 }}>Reminders</div>
          <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", color: "#8a837c", fontSize: 18, cursor: "pointer", lineHeight: 1, padding: "0 4px" }}>✕</button>
        </div>

        <div style={{ padding: 20 }}>
          {err && (
            <div role="alert" style={{ padding: "10px 12px", marginBottom: 14, fontSize: 12, color: "#c48a8a", background: "rgba(180,80,80,0.1)", border: "1px solid rgba(180,80,80,0.25)", borderRadius: 8 }}>
              ⚠ {err}
            </div>
          )}

          {loading && <div style={small}>Loading…</div>}

          {status === "error" && (
            <>
              <div style={text}>Couldn&apos;t check reminders on this device.</div>
              <button onClick={check} style={{ ...Bg, width: "100%", marginTop: 16, color: "#9a9288" }}>Try again</button>
            </>
          )}

          {status === "unconfigured" && (
            <div style={text}>
              Push reminders aren&apos;t set up for this deployment yet. The README&apos;s
              section on push reminders says how.
            </div>
          )}

          {status === "unsupported" && (
            <div style={text}>
              {isIos()
                ? "Reminders need iOS 16.4 or later. Update in Settings → General → Software Update, then open Luku again."
                : "This browser can't show notifications from Luku. A current version of Chrome, Edge, Firefox or Safari can."}
            </div>
          )}

          {status === "install" && <InstallSteps />}
          {status === "denied" && <Blocked onRetry={check} />}

          {status === "off" && (
            <>
              <div style={text}>
                Get a notification when you have words to review. At most one a day, and none
                when nothing is due.
              </div>
              <HourSelect value={draftHour} onChange={setDraftHour} disabled={busy != null} />
              <button onClick={handleTurnOn} disabled={busy != null} style={{ ...Bp, width: "100%", marginTop: 18, opacity: busy ? 0.5 : 1 }}>
                {busy === "on" ? "Turning on…" : "Turn on reminders"}
              </button>
              <div style={{ ...small, marginTop: 12 }}>You&apos;ll be asked to allow notifications.</div>
            </>
          )}

          {status === "on" && (
            <>
              <div style={text}><span aria-hidden="true" style={{ color: "#7a9e7e" }}>✓ </span>Reminders are on for this device.</div>
              <HourSelect value={hour} onChange={handleHour} disabled={busy != null} />
              <div style={{ ...small, marginTop: 12 }}>
                Next: {nextReminderDay(hour)} at {formatHour(hour)}. If nothing is due then, it waits until something is.
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
                <button onClick={handleTest} disabled={busy != null} style={{ ...Bg, flex: 1, borderColor: "rgba(74,124,158,0.4)", color: "#7ab4d4", opacity: busy ? 0.5 : 1 }}>
                  {busy === "test" ? "Sending…" : "Send a test"}
                </button>
                <button onClick={handleTurnOff} disabled={busy != null} style={{ ...Bg, flex: 1, color: "#9a9288", opacity: busy ? 0.5 : 1 }}>
                  {busy === "off" ? "Turning off…" : "Turn off"}
                </button>
              </div>
            </>
          )}

          {/* Always mounted, so a screen reader announces the text when it appears. */}
          <div role="status" style={small}>
            {note && <div style={{ marginTop: 14 }}>{note}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
