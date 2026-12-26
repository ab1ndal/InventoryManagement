// The home page's first banner, drawn by the server so it shows while the app's code downloads. React
// then replaces it with the real header and slider (HeroSlider.jsx), which must look identical in the
// same place, or the page would jump. HeroSlider's first slide is compared with this in
// __tests__/homeHero.test.jsx; the blank bars are the heights of StorefrontHeader and CategoryBand.

import { HERO_SECTION_SIZE, HERO_SLIDES, heroSources } from "../storefront/lib/heroSlides";
import { esc } from "./html";

const attributes = (pairs) =>
  Object.entries(pairs)
    .map(([name, value]) => ` ${name.toLowerCase()}="${esc(value)}"`)
    .join("");

export const HEADER_SPACE =
  `<div class="h-8 bg-storefront-charcoal"></div>` +
  `<div class="border-b border-transparent md:border-storefront-border"><div class="h-14 md:h-[72px]"></div></div>` +
  `<div class="hidden md:block border-b border-storefront-border bg-storefront-card"><div class="h-11"></div></div>` +
  `<div class="md:hidden border-b border-storefront-border pb-2.5"><div class="h-9"></div></div>`;

const CATEGORY_BAND_SPACE =
  `<div class="md:hidden short:hidden border-b border-storefront-border/70 bg-white">` +
  `<div class="py-3"><div class="h-[91.75px]"></div></div></div>`;

const ARROW =
  `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
  `stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"></path>` +
  `<path d="m12 5 7 7-7 7"></path></svg>`;

export function firstSlideHtml(slide = HERO_SLIDES[0]) {
  const [image] = slide.images;
  return (
    `<picture>${heroSources(image).map((source) => `<source${attributes(source)}>`).join("")}` +
    `<img src="${esc(image.url)}" alt="" decoding="sync" fetchpriority="high" class="absolute inset-0 h-full w-full object-cover object-top"></picture>` +
    `<div class="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent banner:hidden" aria-hidden="true"></div>` +
    `<div class="absolute inset-0 hidden bg-gradient-to-r from-black/65 via-black/25 to-transparent banner:block" aria-hidden="true"></div>` +
    `<div class="absolute inset-x-0 bottom-0 px-5 pb-11 text-white banner:inset-y-0 banner:right-auto banner:flex banner:w-[max(42%,400px)] banner:flex-col banner:justify-center banner:px-[clamp(1.5rem,4.5vw,4rem)] banner:pb-0">` +
    `<h2 class="font-display font-semibold leading-[1.05] text-[clamp(2rem,4.2vw,3.5rem)] text-balance text-inherit">${esc(slide.headline)}</h2>` +
    `<p class="mt-2.5 max-w-sm text-pretty font-sans text-sm leading-relaxed text-white/90 sm:text-base [@media(max-height:700px)]:hidden">${esc(slide.subline)}</p>` +
    `<div class="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">` +
    `<a href="${esc(slide.href)}" class="group inline-flex min-h-11 items-center gap-2 bg-storefront-gold px-6 font-sans text-[15px] font-semibold text-white transition-colors hover:bg-storefront-gold-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">${esc(slide.cta)}${ARROW}</a>` +
    `<a href="/contact" class="group hidden banner:inline-flex short:hidden items-center font-sans text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">` +
    `<span class="underline decoration-white/50 underline-offset-4 group-hover:decoration-white">Visit our store</span></a>` +
    `</div></div>`
  );
}

// Taller than any screen, so a desktop scrollbar is there from the start and the banner keeps its width.
export function homeHeroHtml() {
  return (
    `<div data-ssr-hero class="min-h-[150vh] bg-storefront-cream font-sans text-storefront-charcoal">` +
    `${HEADER_SPACE}${CATEGORY_BAND_SPACE}` +
    `<section class="relative w-full overflow-hidden bg-storefront-charcoal ${HERO_SECTION_SIZE}">${firstSlideHtml()}</section></div>`
  );
}
