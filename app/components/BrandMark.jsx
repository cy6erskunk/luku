import LukuLogo from "./LukuLogo.jsx";

/**
 * The logo, name and tagline at the left of the header. Shared by LukuApp's
 * header and the loading skeleton, which has to put them in exactly the same
 * place so nothing moves when the app replaces it. The tagline gives way on a
 * phone, and the rule for that travels with it.
 */
export default function BrandMark({ onClick }) {
  return (
    <div onClick={onClick} style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flexShrink: 0, cursor: onClick ? "pointer" : undefined }}>
      <LukuLogo size={32} />
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 600 }}>Luku</div>
        <div className="luku-tagline" style={{ fontSize: 9, color: "#555", letterSpacing: "0.1em", textTransform: "uppercase", whiteSpace: "nowrap" }}>AI Finnish Reader</div>
      </div>
      <style>{`@media (max-width: 460px) { .luku-tagline { display: none; } }`}</style>
    </div>
  );
}
