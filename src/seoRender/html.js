// Turns a page description into the HTML a crawler receives. Pure: no network, no clock.

export const SITE_URL = "https://www.bindalscreations.com";
export const SITE_NAME = "Bindal's Creation";

export const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

// "<" is the only character that can end a <script> early, and JSON allows it escaped.
const jsonLdTag = (data) =>
  `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;

// Not data-ssr: the app removes those once a page's <Seo> mounts, and these must outlast that for it to use the download.
const preloadTag = ({ href, media }) =>
  `<link rel="preload" as="image" href="${esc(href)}"${media ? ` media="${esc(media)}"` : ""} fetchpriority="high"/>`;

function headTags({ title, description, canonical, image, type, noindex }) {
  const fullTitle = title ? `${title} — ${SITE_NAME}` : SITE_NAME;
  const ogImage = image || `${SITE_URL}/logo512.png`;
  // data-ssr: the app's own <Seo> removes these when it takes over.
  const tags = [
    `<title data-ssr>${esc(fullTitle)}</title>`,
    description && `<meta data-ssr name="description" content="${esc(description)}"/>`,
    `<meta data-ssr name="robots" content="${noindex ? "noindex" : "index, follow"}"/>`,
    canonical && `<link data-ssr rel="canonical" href="${esc(SITE_URL + canonical)}"/>`,
    `<meta data-ssr property="og:site_name" content="${esc(SITE_NAME)}"/>`,
    `<meta data-ssr property="og:title" content="${esc(fullTitle)}"/>`,
    description && `<meta data-ssr property="og:description" content="${esc(description)}"/>`,
    `<meta data-ssr property="og:type" content="${esc(type || "website")}"/>`,
    `<meta data-ssr property="og:image" content="${esc(ogImage)}"/>`,
    canonical && `<meta data-ssr property="og:url" content="${esc(SITE_URL + canonical)}"/>`,
    `<meta data-ssr name="twitter:card" content="summary_large_image"/>`,
  ];
  return tags.filter(Boolean).join("");
}

// The shell's own title, description and robots tags would otherwise compete with the page's.
const SHELL_HEAD_TAGS = [
  /<title[^>]*>[\s\S]*?<\/title>/,
  /<meta\s+data-ssr\s+name="description"[\s\S]*?\/?>/,
];
const ROOT_DIV = '<div id="root"></div>';
// Swapping this text for the app would shift the whole page, which Google scores as poor. Anything
// that runs JS gets the app and skips it; anything that does not (many crawlers) reads it as normal.
// If the app's main bundle fails to load, the text comes back: otherwise the page would be blank. Only
// main is watched, because a failed lazy chunk happens while the app is already on screen. Capturing,
// since script load errors do not bubble. This sits first in <head> so it is listening before the
// bundle's <script> can fail.
const HIDE_WHEN_JS =
  `<script>document.documentElement.classList.add("js");` +
  `addEventListener("error",function(e){var s=e.target;` +
  `if(s&&s.tagName==="SCRIPT"&&s.src.indexOf("/static/js/main.")>-1)document.documentElement.classList.remove("js")},true)</script>` +
  `<style>.js [data-ssr-body]{display:none}html:not(.js) [data-ssr-hero]{display:none}</style>`;

// Starts the page's first database read while the app's script downloads; the app picks the answer up
// in src/lib/supabaseFetch.js. Skipped for a signed-in shopper, whose reads carry their own login. The
// time limit matters: a request that never ends would otherwise hold the page on its loading state.
const EARLY_READ_TIMEOUT_MS = 8000;
function earlyReadTag(read, anonKey) {
  if (!read || !anonKey) return "";
  const json = (value) => JSON.stringify(value).replace(/</g, "\\u003c");
  return (
    `<script>try{if(!Object.keys(localStorage).some(function(k){return/-auth-token$/.test(k)})){` +
    `var u=${json(`/sb-rest/${read.query}`)},r=fetch(u,{headers:${json({ ...read.headers, apikey: anonKey })},` +
    `signal:AbortSignal.timeout(${EARLY_READ_TIMEOUT_MS})}).then(function(a){if(a.status>=500)throw a.status;return a});` +
    `r.catch(function(){});(window.__earlyReads={})[u]=r}}catch(e){}</script>`
  );
}

// Text the server draws would fetch the web fonts (about 200 KB) ahead of the app's script and hold it back
// by a second on a slow phone. So on those pages they wait until the script has run, which is when they
// were fetched before the server drew any text. DOMContentLoaded comes after deferred scripts, run or failed.
// `window.` is needed: a bare addEventListener in an inline handler is the link's own.
const FONT_LINK_ONLOAD = /onload=(["'])this\.onload=null[;,]\s*this\.rel=(["'])stylesheet\2\1/;
const FONT_LINK_WAITS =
  `onload="var l=this,f=function(){l.rel='stylesheet'};l.onload=null;` +
  `performance.getEntriesByType('navigation')[0].domContentLoadedEventStart?f():window.addEventListener('DOMContentLoaded',f)"`;

export function renderHtml(shell, page, anonKey) {
  if (!shell.includes(ROOT_DIV) || !shell.includes("<head>") || !shell.includes("</head>")) {
    throw new Error("shell is missing the root div or head");
  }
  const stripped = SHELL_HEAD_TAGS.reduce((html, tag) => html.replace(tag, ""), shell);
  const head =
    (page.preloadImages || []).map(preloadTag).join("") +
    headTags(page) +
    (page.jsonLd || []).map(jsonLdTag).join("");
  // Function replacers: page text may hold "$&", which a plain string replacement would expand.
  return (page.fontsWait ? stripped.replace(FONT_LINK_ONLOAD, () => FONT_LINK_WAITS) : stripped)
    .replace("<head>", () => `<head>${HIDE_WHEN_JS}${earlyReadTag(page.earlyRead, anonKey)}`)
    .replace("</head>", () => `${head}</head>`)
    .replace(ROOT_DIV, () => `<div id="root">${page.bodyHtml || ""}</div>`);
}
