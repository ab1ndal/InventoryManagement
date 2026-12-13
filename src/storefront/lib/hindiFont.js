// Tiro Devanagari Hindi, for the few Hindi words on the home page. Google Fonts' `text=` returns a
// font holding only the letters asked for (a few KB), and the link is added when the section that
// needs it mounts, below the hero, so it never competes with the hero image. `display=swap` shows
// the phone's own Devanagari font until it arrives.
const FAMILY = "Tiro+Devanagari+Hindi";

export function hindiFontHref(text) {
  const letters = [...new Set(text)].sort().join("");
  return `https://fonts.googleapis.com/css2?family=${FAMILY}&display=swap&text=${encodeURIComponent(letters)}`;
}

export function loadHindiFont(text) {
  const href = hindiFontHref(text);
  if (document.querySelector(`link[href="${href}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.appendChild(link);
}
