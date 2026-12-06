import { useEffect, useState } from "react";

// Below this the header is always full: the top of the page shows the whole
// header (promo line, logo row, search row: about 136px on a phone).
export const COLLAPSE_AFTER_PX = 140;
// Scroll distance in one direction before the header changes, so finger
// jitter and momentum wobble don't make it flicker.
export const DIRECTION_DELTA_PX = 8;

// One scroll step. `anchorY` is where the last direction change was counted
// from; it only moves once the scroll has travelled DIRECTION_DELTA_PX.
export function headerScrollStep(state, y) {
  if (y <= COLLAPSE_AFTER_PX) {
    return { collapsed: false, anchorY: y };
  }
  const travelled = y - state.anchorY;
  if (travelled > DIRECTION_DELTA_PX) {
    return { collapsed: true, anchorY: y };
  }
  if (travelled < -DIRECTION_DELTA_PX) return { collapsed: false, anchorY: y };
  return state;
}

// True while the page is scrolling down past the top: the header shows only
// its logo row. Scrolling up brings the rest back. `disabled` (an open menu)
// keeps it full.
export default function useHeaderCollapse(disabled = false) {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    let state = { collapsed: false, anchorY: window.scrollY };
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        state = headerScrollStep(state, window.scrollY);
        setCollapsed(state.collapsed);
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return collapsed && !disabled;
}
