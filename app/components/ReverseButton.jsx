import { Bg } from "../lib/styles.js";

const TAG_STYLE = { fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "#9e8a7a", background: "rgba(158,138,122,0.12)", border: "1px solid rgba(158,138,122,0.3)", borderRadius: 10, padding: "2px 7px", fontFamily: "monospace", whiteSpace: "nowrap" };

// The tag a graded reverse pass carries: reverse cards are graded on a
// schedule of their own, newer than the forward one.
export function BetaTag() {
  return <span style={TAG_STYLE}>beta</span>;
}

// The tag the ungraded practice pass carries, so nobody reads a pass that
// writes nothing as progress on the schedule.
export function NotGradedTag() {
  return <span style={TAG_STYLE}>not graded</span>;
}

/**
 * Starts a reverse pass (app/lib/reverse.js): the graded one, or with
 * `graded` false the ungraded practice pass offered once nothing is left to
 * grade.
 */
export default function ReverseButton({ count, onClick, label = "Reverse practice", graded = true, style }) {
  return (
    <button
      onClick={onClick}
      style={{ ...Bg, padding: "9px 20px", fontSize: 13, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap", ...style }}
    >
      {/* Due reverse cards have no cap, so a long break could stand the
          count at three digits and wrap the tag at phone width. */}
      <span>{label}: English → Finnish ({count > 99 ? "99+" : count}) →</span>
      {graded ? <BetaTag /> : <NotGradedTag />}
    </button>
  );
}
