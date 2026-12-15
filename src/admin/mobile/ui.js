// Shared look for the phone admin (/admin/m), in the shop's own palette (the storefront
// colours in tailwind.config.js): cream page, white cards, charcoal text and primary
// buttons, gold for focus and the active highlight. Passed to shadcn <Button> through
// className (its cn() lets these override the blue admin defaults).

const focus =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-storefront-gold focus-visible:ring-offset-2 focus-visible:ring-offset-storefront-cream";

/** The one main action on a screen. */
export const primaryButton = `rounded-xl bg-storefront-charcoal text-storefront-cream shadow-sm hover:bg-storefront-warm active:bg-storefront-warm disabled:bg-storefront-muted ${focus}`;

/** Other actions: white with a stone border. */
export const secondaryButton = `rounded-xl border border-storefront-border bg-white text-storefront-charcoal shadow-none hover:bg-stone-100 active:bg-stone-100 ${focus}`;

/** A white panel on the cream page. */
export const card = "rounded-2xl border border-storefront-border bg-white";

/** Text inputs and the colour picker trigger. */
export const field = `h-12 w-full rounded-xl border border-storefront-border bg-white px-3 text-base text-storefront-charcoal placeholder:text-storefront-muted ${focus}`;

/** Secondary text: stone, readable on white and cream. */
export const mutedText = "text-storefront-muted";

/** Messages for something that went wrong / went right. */
export const errorText = "text-base text-red-700";
export const successText = "text-base text-emerald-700";
