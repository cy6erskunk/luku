import Script from "next/script";
import WebAnalytics from "./components/WebAnalytics";

export const metadata = {
  title: "Luku — AI Finnish Reader",
  // The name under the Home Screen icon, and a status bar that matches the
  // dark page. The icon itself is app/apple-icon.png and app/manifest.js has
  // the rest.
  appleWebApp: { capable: true, title: "Luku", statusBarStyle: "black" },
};

export const viewport = { themeColor: "#0f1117" };

export default function RootLayout({ children }) {
  return (
    <html lang="fi">
      {/* The background shows around the page where nothing else is drawn: in
          the Home Screen app, under the home indicator and past either end of
          a scroll. */}
      <body style={{ margin: 0, padding: 0, background: "#0f1117" }}>
        {children}
        <WebAnalytics />
        <Script src="https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js" strategy="lazyOnload" />
      </body>
    </html>
  );
}
