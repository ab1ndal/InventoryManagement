// The first screen of a product or list page, drawn by the server so the photo, name and price show while
// the app's code downloads. The app then keeps the part marked data-ssr-keep on screen until its own read
// arrives (src/storefront/lib/serverPage.js) and replaces it with ProductDetailPage or ProductCard, which
// must look the same in the same place. __tests__/firstScreen.test.jsx compares the two.

import { GALLERY_FRAME } from "../storefront/lib/galleryFrame";
import { PRICE_NOTE } from "../storefront/lib/deliveryEstimate";
import { TALL_TOLERANCE } from "../storefront/lib/imageFit";
import { esc } from "./html";
import { HEADER_SPACE } from "./homeHero";

// Two rows on a phone and at least one on a desktop. Photos only for a phone's first row, which the page
// preloads anyway: each further photo held the app's script back by about 0.4 s on a slow phone.
export const FIRST_CARDS = 8;
const FIRST_CARD_PHOTOS = 2;

// BlurFillImage's onLoad (chooseFit): a photo taller than its frame is shown whole over a blurred copy.
// Runs without the app, so it is written out here. Removes itself, so a second load event
// cannot add a second blurred copy.
const fitOnLoad = (blurSrc) =>
  `var i=this,c=i.classList;if(i.clientWidth&&i.clientHeight&&i.naturalHeight/i.naturalWidth>` +
  `i.clientHeight/i.clientWidth*${1 + TALL_TOLERANCE}){var b=new Image;b.alt='';b.draggable=false;` +
  `b.setAttribute('aria-hidden','true');` +
  `b.className='absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-80';b.src='${blurSrc}';` +
  `i.before(b);c.remove('object-cover','object-top');c.add('object-contain')}` +
  `c.replace('opacity-0','opacity-100');i.removeAttribute('onload')`;

// A quote or backslash would end the handler's own string; esc() alone is undone by the HTML parser.
const jsString = (url) => url.replace(/['\\]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);

export function photoHtml({ src, blurSrc, alt, priority }) {
  return (
    `<div class="relative w-full h-full overflow-hidden bg-storefront-cream ">` +
    `<img alt="${esc(alt)}" loading="eager" decoding="sync"${priority ? ` fetchpriority="high"` : ""} draggable="false" ` +
    `onload="${esc(fitOnLoad(jsString(blurSrc)))}" src="${esc(src)}" ` +
    `class="relative w-full h-full object-cover object-top  opacity-0"></div>`
  );
}

const screen = (content) =>
  `<div data-ssr-hero class="min-h-[150vh] bg-storefront-cream font-sans text-storefront-charcoal">${HEADER_SPACE}${content}</div>`;

const BACK_ARROW =
  `<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
  `stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"></path>` +
  `<path d="M19 12H5"></path></svg>`;

// The thumbnails are empty frames: their photos would compete with the main one.
const thumbnails = (count) =>
  count > 1
    ? `<div class="flex sm:flex-col gap-2 overflow-x-auto sm:overflow-visible md:max-h-[calc(100svh-182px)] md:overflow-y-auto sm:w-[72px] flex-shrink-0">` +
      Array.from(
        { length: count },
        (_, i) =>
          `<div class="relative w-12 sm:w-full aspect-[3/4] flex-shrink-0 overflow-hidden border ${
            i === 0 ? "border-storefront-gold" : "border-storefront-border/60"
          }"></div>`
      ).join("") +
      `</div>`
    : "";

// `photo` is photoHtml's input. The shop facts above the name need a live count, so only their space is kept.
export function productScreenHtml({ backTo, backLabel, photo, photoCount, name, price, soldOut }) {
  const priceHtml = soldOut
    ? `<p class="font-sans text-2xl font-semibold text-storefront-muted mb-6">Sold out</p>`
    : `<p class="font-sans text-2xl font-semibold text-storefront-charcoal tabular-nums mb-1">${esc(price)}</p>` +
      `<p class="text-xs text-storefront-muted font-sans tracking-wide mb-6">${esc(PRICE_NOTE)}</p>`;
  return screen(
    `<div data-ssr-keep><div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-8 pb-28">` +
      `<a class="inline-flex items-center gap-1.5 text-[10px] font-sans tracking-[0.15em] uppercase text-storefront-muted hover:text-storefront-charcoal transition-colors mb-4 sm:mb-8" href="${esc(backTo)}">${BACK_ARROW}${esc(backLabel)}</a>` +
      `<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[1.1fr_1fr] gap-6 sm:gap-10 lg:gap-16">` +
      `<div class="md:sticky md:top-[166px] md:self-start short:static"><div class="flex flex-col-reverse sm:flex-row gap-3">` +
      thumbnails(photoCount) +
      `<div class="group relative overflow-hidden ${GALLERY_FRAME}"><div class="block w-full h-full">${photoHtml({ ...photo, priority: true })}</div></div>` +
      `</div></div>` +
      `<div class="flex flex-col"><div class="h-5 mb-3"></div>` +
      `<h1 class="font-display text-3xl max-sm:text-2xl max-sm:leading-tight lg:text-4xl font-semibold text-storefront-charcoal leading-tight mb-3">${esc(name)}</h1>` +
      `${priceHtml}</div></div></div></div>`
  );
}

function cardHtml({ href, photo, name, price, fabric, soldOut }, index) {
  const picture =
    photo && index < FIRST_CARD_PHOTOS
      ? `<div class="flex h-full w-full ${soldOut ? "opacity-60" : ""}"><div class="w-full h-full flex-shrink-0">${photoHtml(photo)}</div></div>`
      : `<span class="sr-only">${esc(name)}</span>`;
  const badge = soldOut
    ? `<div class="absolute top-2 left-2 sm:top-3 sm:left-3 z-10"><span class="block text-[9px] tracking-[0.14em] uppercase px-2 sm:px-2.5 py-1 font-sans font-semibold bg-storefront-charcoal text-storefront-cream">Sold out</span></div>`
    : "";
  return (
    `<a class="group block bg-white overflow-hidden border border-storefront-border/60 hover:border-storefront-gold/60 transition-colors duration-200" href="${esc(href)}">` +
    `<div class="relative aspect-[3/4] overflow-hidden bg-storefront-cream">${picture}${badge}</div>` +
    `<div class="p-3 sm:px-4"><div class="flex items-baseline justify-between gap-2 min-h-6">` +
    (soldOut ? "" : `<span class="font-sans text-base font-semibold text-storefront-charcoal tabular-nums">${esc(price)}</span>`) +
    (fabric ? `<span class="text-[10px] text-storefront-muted font-sans tracking-[0.12em] uppercase truncate">${esc(fabric)}</span>` : "") +
    `</div></div></a>`
  );
}

// The filter and sort row is left blank: neither works before the app is there.
export function listScreenHtml({ title, cards }) {
  return screen(
    `<div class="border-b border-storefront-border bg-storefront-cream"><div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 sm:py-6">` +
      `<h1 class="font-display font-semibold text-2xl sm:text-4xl text-storefront-charcoal leading-none">${esc(title)}</h1></div></div>` +
      `<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 sm:py-6 lg:flex lg:gap-10">` +
      `<div class="hidden lg:block w-[220px] flex-shrink-0"></div><div class="flex-1 min-w-0">` +
      `<div class="mb-3 pb-3 sm:mb-5 sm:pb-4 border-b border-storefront-border"><div class="h-[31px]"></div></div>` +
      `<div data-ssr-keep><div class="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 lg:gap-5">` +
      `${cards.slice(0, FIRST_CARDS).map(cardHtml).join("")}</div></div></div></div>`
  );
}
