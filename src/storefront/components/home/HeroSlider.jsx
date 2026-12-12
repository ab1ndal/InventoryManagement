import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronLeft, ChevronRight, MapPin, RotateCcw } from "lucide-react";
import { HERO_SLIDES, HERO_PORTRAIT_MEDIA } from "../../lib/heroSlides";
import { useTrustStats } from "../../hooks/useTrustStats";

const SWIPE_THRESHOLD_PX = 40;
// The next slide's image waits for the first one, so the first (the LCP) has
// the connection to itself. This only matters if it never reports back.
const FIRST_IMAGE_WAIT_MS = 8000;

// Upright phones: the hero fills what is left of the first screen after the
// header (promo line 32px, logo row 57px, search row 46px) and the category
// band (118px), less 72px so the first row of the trust band below (the
// order, customer and design counts) shows before any scroll. 125vw is the
// portrait banner's own 4:5 shape, so tall phones never stretch it. Browsers
// without svh drop the height and keep the 4:5 aspect ratio.
// Wide layout: the banner's 2.6:1 shape, capped so the counts row still shows
// under the 150px desktop header; landscape phones (`short:`) have no room for
// it and keep only the header above the hero.
const SECTION_SIZE =
  "aspect-[4/5] h-[clamp(330px,calc(100svh-325px),125vw)] " +
  "banner:h-auto banner:aspect-[2.6/1] banner:min-h-[340px] banner:max-h-[min(740px,calc(100svh-235px))] " +
  "short:min-h-0 short:max-h-[calc(100svh-150px)]";

// One line that says who we are before the campaign does: a real shop, where
// and since when, and the return promise (policyContent.js). Kept to two items
// so it stays one line on a 360px phone.
function HeroProof() {
  const { since_year: since } = useTrustStats();
  const items = [
    { icon: MapPin, label: `Sihani Gate store since ${since}` },
    { icon: RotateCcw, label: "7-day returns" },
  ];
  return (
    <ul
      data-hero-proof
      aria-label="About Bindal's Creation"
      className="flex flex-wrap items-center gap-x-3.5 gap-y-1 font-sans text-[13px] font-medium leading-tight text-white"
    >
      {items.map(({ icon: Icon, label }) => (
        <li key={label} className="flex items-center gap-1.5 whitespace-nowrap">
          <Icon size={14} strokeWidth={2} className="flex-shrink-0 text-storefront-cream/90" aria-hidden="true" />
          {label}
        </li>
      ))}
    </ul>
  );
}

// Wide screens have room for the strongest proof we have: the shop itself.
// Landscape phones (`short:`) do not.
function VisitStore() {
  return (
    <Link
      to="/contact"
      className="group hidden banner:inline-flex short:hidden items-center gap-3 font-sans text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
    >
      <img
        src="/store/store-front-thumb.webp"
        alt=""
        width={192}
        height={128}
        decoding="async"
        className="h-11 w-[66px] rounded-sm object-cover ring-1 ring-white/40"
      />
      <span className="underline decoration-white/50 underline-offset-4 group-hover:decoration-white">
        Visit our store
      </span>
    </Link>
  );
}

function Slide({ slide, index, count, active, loadImage, onImageDone }) {
  const { url, mobileUrl } = slide.images[0];
  // Matches the preload in the server's home page (src/seoRender/pages.js).
  const priority = index === 0;
  return (
    <div
      role="group"
      aria-roledescription="slide"
      aria-label={`${index + 1} of ${count}: ${slide.headline}`}
      aria-hidden={!active}
      inert={!active}
      className={`absolute inset-0 transition-opacity duration-300 ease-out motion-reduce:transition-none ${
        active ? "opacity-100 z-10" : "opacity-0 z-0"
      }`}
    >
      {loadImage ? (
        <picture>
          {mobileUrl && <source media={HERO_PORTRAIT_MEDIA} srcSet={mobileUrl} />}
          <img
            src={url}
            alt=""
            decoding={priority ? "sync" : "async"}
            fetchPriority={priority ? "high" : undefined}
            onLoad={onImageDone}
            onError={onImageDone}
            className="absolute inset-0 h-full w-full object-cover object-top"
          />
        </picture>
      ) : (
        <div className="absolute inset-0 bg-storefront-gold/10" />
      )}

      {/* Scrims keep the copy readable on any photo. */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent banner:hidden"
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 hidden bg-gradient-to-r from-black/65 via-black/25 to-transparent banner:block"
        aria-hidden="true"
      />

      <div className="absolute inset-x-0 bottom-0 px-5 pb-11 text-white banner:inset-y-0 banner:right-auto banner:flex banner:w-[max(42%,400px)] banner:flex-col banner:justify-center banner:px-[clamp(1.5rem,4.5vw,4rem)] banner:pb-0">
        <HeroProof />
        <h2 className="mt-3 font-display font-semibold leading-[1.05] text-[clamp(2rem,4.2vw,3.5rem)] text-balance text-inherit">
          {slide.headline}
        </h2>
        {/* The subline gives way first when the screen is short. */}
        <p className="mt-2.5 max-w-sm text-pretty font-sans text-sm leading-relaxed text-white/90 sm:text-base [@media(max-height:700px)]:hidden">
          {slide.subline}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
          <Link
            to={slide.href}
            className="group inline-flex min-h-11 items-center gap-2 bg-storefront-gold px-6 font-sans text-[13px] font-semibold uppercase tracking-wider text-white transition-colors hover:bg-storefront-gold-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {slide.cta}
            <ArrowRight
              size={15}
              className="transition-transform motion-reduce:transition-none group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
          <VisitStore />
        </div>
      </div>
    </div>
  );
}

// Below lg, arrows would collide with the copy; touch and tablet use swipe and dots.
const arrowClass =
  "absolute top-1/2 z-20 -translate-y-1/2 hidden lg:flex h-10 w-10 items-center justify-center rounded-full bg-white/85 text-storefront-charcoal shadow-sm transition-colors hover:bg-white hover:text-storefront-gold cursor-pointer";

// The first slide stays until the visitor moves on: no autoplay, because
// rotating heroes are skipped and move the headline out from under a reader.
export default function HeroSlider({ slides = HERO_SLIDES }) {
  const count = slides.length;
  const [index, setIndex] = useState(0);
  const touchStart = useRef(null);
  const [firstImageDone, setFirstImageDone] = useState(false);
  // Only grows, so a slide fading out keeps its image and a return visit is instant.
  const slidesToLoad = useRef(new Set());

  useEffect(() => {
    const t = setTimeout(() => setFirstImageDone(true), FIRST_IMAGE_WAIT_MS);
    return () => clearTimeout(t);
  }, []);

  // Downloading every slide at once made a phone wait about 10 seconds for the
  // first. The next slide is fetched once the first image is done, ready for a swipe.
  slidesToLoad.current.add(index);
  if (firstImageDone && count > 0) slidesToLoad.current.add((index + 1) % count);

  const go = (dir) => setIndex((i) => (i + dir + count) % count);

  function onTouchStart(e) {
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  }

  function onTouchEnd(e) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy)) return;
    go(dx < 0 ? 1 : -1);
  }

  if (count === 0) return null;

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured collections"
      className={`relative w-full overflow-hidden bg-storefront-charcoal ${SECTION_SIZE}`}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div aria-live="polite" className="absolute inset-0">
        {slides.map((slide, i) => (
          <Slide
            key={slide.id}
            slide={slide}
            index={i}
            count={count}
            active={i === index}
            loadImage={slidesToLoad.current.has(i)}
            onImageDone={i === 0 ? () => setFirstImageDone(true) : undefined}
          />
        ))}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous slide"
            className={`${arrowClass} left-3 md:left-5`}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Next slide"
            className={`${arrowClass} right-3 md:right-5`}
          >
            <ChevronRight size={20} aria-hidden="true" />
          </button>

          <div className="absolute inset-x-0 bottom-0 z-20 flex justify-center gap-1">
            {slides.map((slide, i) => (
              <button
                key={slide.id}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Go to slide ${i + 1}: ${slide.headline}`}
                aria-current={i === index ? "true" : undefined}
                className="flex h-9 items-center px-1.5 cursor-pointer"
              >
                <span
                  className={`block h-1 rounded-full transition-all duration-300 motion-reduce:transition-none ${
                    i === index ? "w-7 bg-storefront-cream" : "w-3 bg-white/55"
                  }`}
                />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
