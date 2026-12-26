export const Bp = { padding: "13px 18px", borderRadius: 12, fontSize: 14, cursor: "pointer", border: "none", fontFamily: "Georgia,serif", background: "linear-gradient(135deg,#4a7c9e,#2d5a7a)", color: "#fff" };
export const Bg = { ...Bp, background: "transparent", border: "1px solid rgba(255,255,255,0.12)", color: "#6b645e" };

// The header bar: LukuApp's, and the loading skeleton's, which must match it.
export const headerBar = { display: "flex", alignItems: "center", gap: 10, padding: "16px 20px", borderBottom: "1px solid rgba(255,255,255,0.07)" };

// A label you can pick, pressed or not: the word list's filter and the home
// screen's review scope.
export const pickChip = (on) => ({ fontSize: 11, padding: "3px 9px", borderRadius: 20, cursor: "pointer", fontFamily: "Georgia,serif", whiteSpace: "nowrap", flexShrink: 0, background: on ? "rgba(74,124,158,0.25)" : "rgba(255,255,255,0.03)", border: `1px solid ${on ? "rgba(74,124,158,0.6)" : "rgba(255,255,255,0.08)"}`, color: on ? "#b8d6e8" : "#8a837c" });
