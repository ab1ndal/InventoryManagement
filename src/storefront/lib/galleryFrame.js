// The main photo's frame, shared with the loading state and the server's
// first screen (src/seoRender/firstScreen.js) so the page holds the
// same space before and after the product arrives. Beside the thumbnail rail
// (sm+) self-start stops the row stretching it to the rail's height. Stacked on
// phones it must keep the default stretch: self-start there sizes the frame
// from its contents, so it stays collapsed until the photo has downloaded.
// Phones cap the frame's height so the name and price show on the first
// screen, not only the photo (half of phone product views lasted under 10s);
// the frame stays full width and BlurFillImage picks the fit for the new shape.
// The 18rem floor keeps the photo large on short screens. The reserve includes
// the 2rem trust line above the name. Short screens (landscape phones) have no
// sticky header, so the frame fits the screen above the sticky cart bar instead.
export const GALLERY_FRAME =
  "flex-1 sm:self-start aspect-[3/4] max-h-[max(18rem,calc(100svh-35rem))] sm:max-h-none md:max-w-[calc((100svh-182px)*0.75)] short:max-h-[calc(100svh-7rem)] short:md:max-w-none bg-storefront-cream";
