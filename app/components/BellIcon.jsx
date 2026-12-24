/** Drawn rather than typed: the emoji bell is yellow and sits off the text baseline. */
export default function BellIcon({ size = 14, style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: "block", ...style }}>
      <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9" />
      <path d="M10 20.5a2.3 2.3 0 0 0 4 0" />
    </svg>
  );
}
