import React, { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { imageColor, imageUrl } from "../../lib/productImage";
import { productImageAlt } from "../../lib/seoText";

const SWIPE_MIN_PX = 50;
const ZOOM = 2.5;

// Full-screen, uncropped view of the gallery. Controlled by the PDP so the
// lightbox and the page gallery stay on the same photo. A tap zooms in on that spot and dragging then
// moves around the photo; a swipe changes photo only while it is not zoomed.
export default function ImageLightbox({ open, onOpenChange, paths, index, onIndexChange, name }) {
  const count = paths.length;
  const [zoomed, setZoomed] = useState(false);
  const scrollerRef = useRef(null);
  const tapPoint = useRef({ x: 0.5, y: 0.5 });
  const touchStart = useRef(null);

  useEffect(() => setZoomed(false), [index, open]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!zoomed || !scroller) return;
    scroller.scrollLeft = tapPoint.current.x * scroller.scrollWidth - scroller.clientWidth / 2;
    scroller.scrollTop = tapPoint.current.y * scroller.scrollHeight - scroller.clientHeight / 2;
  }, [zoomed]);

  if (count === 0) return null;
  const hasMany = count > 1;
  const step = (dir) => onIndexChange((index + dir + count) % count);

  function onKeyDown(e) {
    if (!hasMany) return;
    if (e.key === "ArrowRight") step(1);
    if (e.key === "ArrowLeft") step(-1);
  }

  function onTouchStart(e) {
    touchStart.current =
      zoomed || e.touches.length !== 1 ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }

  function onTouchEnd(e) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || !hasMany) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  }

  function toggleZoom(e) {
    const box = e.currentTarget.getBoundingClientRect();
    // A keyboard press has no position (detail 0): zoom to the middle.
    tapPoint.current =
      e.detail && box.width && box.height
        ? { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height }
        : { x: 0.5, y: 0.5 };
    setZoomed((z) => !z);
  }

  const navButton =
    "absolute top-1/2 -translate-y-1/2 p-3 text-white/80 hover:text-white bg-white/10 hover:bg-white/20 transition-colors cursor-pointer";

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-storefront-charcoal/95" />
        <Dialog.Content
          aria-describedby={undefined}
          onKeyDown={onKeyDown}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 sm:p-12 focus:outline-none"
        >
          <Dialog.Title className="sr-only">{name}</Dialog.Title>
          <div
            ref={scrollerRef}
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
            onTouchCancel={() => (touchStart.current = null)}
            className={`h-full w-full ${zoomed ? "overflow-auto overscroll-contain" : "overflow-hidden"}`}
          >
            {/* No transition: the scroll to the tapped spot needs the full zoomed size at once. */}
            <button
              type="button"
              aria-label={zoomed ? "Zoom out" : "Zoom in"}
              onClick={toggleZoom}
              style={zoomed ? { width: `${ZOOM * 100}%`, height: `${ZOOM * 100}%` } : undefined}
              className={`!transition-none flex h-full w-full items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white ${
                zoomed ? "cursor-zoom-out" : "cursor-zoom-in"
              }`}
            >
              <img
                key={paths[index]}
                src={imageUrl(paths[index], { width: 1200 })}
                alt={productImageAlt(name, imageColor(paths[index]), index + 1, count)}
                draggable={false}
                className={zoomed ? "h-full w-full object-contain" : "max-h-full max-w-full object-contain"}
              />
            </button>
          </div>
          {hasMany && (
            <>
              <button
                type="button"
                aria-label="Previous image"
                onClick={() => step(-1)}
                className={`${navButton} left-2 sm:left-6`}
              >
                <ChevronLeft size={22} />
              </button>
              <button
                type="button"
                aria-label="Next image"
                onClick={() => step(1)}
                className={`${navButton} right-2 sm:right-6`}
              >
                <ChevronRight size={22} />
              </button>
              <span className="absolute bottom-4 left-1/2 -translate-x-1/2 text-white/80 text-xs font-sans tracking-wide tabular-nums">
                {index + 1} / {count}
              </span>
            </>
          )}
          <Dialog.Close
            aria-label="Close"
            className="absolute top-3 right-3 sm:top-5 sm:right-5 p-2 text-white/80 hover:text-white cursor-pointer"
          >
            <X size={22} />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
