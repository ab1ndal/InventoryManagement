import React, { useState } from "react";
import { imageUrl } from "../lib/productImage";
import { chooseFit } from "../lib/imageFit";

// Renders a product image fully visible (object-contain) over a blurred,
// zoomed copy of itself that fills the (typically square) container — so
// portrait garment shots never get cropped. The blur layer uses the smallest
// (150px) variant, so the fill costs almost no bandwidth.
//
// fit="auto" decides per photo once it loads. Photos as wide as the frame or
// wider fill it edge to edge, anchored to the top, with no blur layer: most
// source photos are square with the model centred on a plain backdrop, so a
// 3:4 cover crop only trims backdrop from the sides, and top anchoring keeps
// the head (owner approved after a 30-product test, 2026-10-13; gallery
// switched 2026-10-19, when ~75% of the 981 live images were 1:1). Photos
// taller than the frame (9:16, added later) lost the hem to that crop, so they
// are shown whole over the blur instead (2026-12-06). The photo stays hidden
// until it loads, so the switch is never seen. The lightbox still shows the
// full uncropped image.
//
// `eager` photos are on the first screen, so they show at once instead of fading in.
export default function BlurFillImage({
  path,
  alt,
  width = 600,
  eager = false,
  priority = false,
  className = "",
  fit = "contain",
}) {
  const [loaded, setLoaded] = useState(false);
  // Until an auto photo loads its size is unknown; it renders as cover, hidden.
  const [mode, setMode] = useState(fit === "auto" ? "cover" : "contain");
  const fg = imageUrl(path, { width });
  const bg = imageUrl(path, { width: 150 });

  function onLoad(e) {
    if (fit === "auto") {
      const img = e.currentTarget;
      setMode(chooseFit(img.naturalWidth, img.naturalHeight, img.clientWidth, img.clientHeight));
    }
    setLoaded(true);
  }

  const cover = mode === "cover";

  return (
    <div className={`relative w-full h-full overflow-hidden bg-storefront-cream ${className}`}>
      {bg && !cover && (
        <img
          src={bg}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-80"
        />
      )}
      <img
        src={fg}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : undefined}
        draggable={false}
        onLoad={onLoad}
        className={`relative w-full h-full ${
          cover ? "object-cover object-top" : "object-contain"
        } ${eager ? "" : "transition-opacity duration-500"} ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
    </div>
  );
}
