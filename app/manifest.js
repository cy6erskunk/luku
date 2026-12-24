/**
 * The web app manifest, served at /manifest.webmanifest and linked by Next.
 *
 * `display: "standalone"` is what lets iOS open the Home Screen icon as an app
 * instead of a Safari tab, and iOS gives push notifications only to an app.
 */
export default function manifest() {
  return {
    id: "/",
    name: "Luku — AI Finnish Reader",
    short_name: "Luku",
    description: "Photograph Finnish text, tap words to translate them, and review them with flashcards.",
    lang: "en",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0f1117",
    theme_color: "#0f1117",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
