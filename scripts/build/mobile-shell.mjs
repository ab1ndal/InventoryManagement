// Writes build/shell-mobile.html: the app shell for the phone admin (/admin/m), pointing at
// the phone manifest. "Add to Home Screen" reads the manifest from the HTML the server sent
// (iPhone does not see the in-page swap in MobileLayout), so the static file must already
// name the phone app, or the icon opens the desktop admin.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DESKTOP_MANIFEST = '<link rel="manifest" href="/manifest.json"/>';
const PHONE_HEAD =
  '<link rel="manifest" href="/manifest-mobile.json"/>' +
  '<meta name="apple-mobile-web-app-capable" content="yes"/>' +
  '<meta name="apple-mobile-web-app-title" content="BC Add Item"/>';

export function mobileShell(html) {
  const count = html.split(DESKTOP_MANIFEST).length - 1;
  if (count !== 1) {
    throw new Error(`mobile-shell: expected the desktop manifest link once in shell.html, found ${count}`);
  }
  return html.replace(DESKTOP_MANIFEST, PHONE_HEAD);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [src = "build/shell.html", dest = "build/shell-mobile.html"] = process.argv.slice(2);
  writeFileSync(dest, mobileShell(readFileSync(src, "utf8")));
}
