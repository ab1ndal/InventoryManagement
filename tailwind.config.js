module.exports = {
  content: ["./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      // Order matters: later screens win, so `short:` overrides `banner:`.
      screens: {
        // Home hero's wide layout: tablets, desktops and landscape phones. Must match
        // the opposite of HERO_PORTRAIT_MEDIA in src/storefront/lib/heroSlides.js.
        banner: { raw: "(min-width: 768px), (orientation: landscape)" },
        // Landscape phones: too short for sticky chrome to leave room for the page.
        short: { raw: "(max-height: 500px)" },
        // Phones in portrait (below `sm`). Tailwind's own `max-sm:` does not exist here:
        // the raw screens above switch the max-* variants off.
        phone: { max: "639px" },
      },
      colors: {
        primary: {
          DEFAULT: "#0066cc",
          foreground: "#ffffff",
        },
        secondary: {
          DEFAULT: "#f4f4f5",
          foreground: "#1f2937",
        },
        destructive: {
          DEFAULT: "#dc2626",
        },
        accent: {
          DEFAULT: "#f5f3ff",
          foreground: "#1f2937",
        },
        muted: {
          DEFAULT: "#f9fafb",
          foreground: "#374151",
        },
        background: "#ffffff",
        foreground: "#1f2937",
        card: {
          DEFAULT: "#ffffff",
          foreground: "#1f2937",
        },
        border: "#e5e7eb",
        input: "#f9fafb",
        ring: "#e5e7eb",
        storefront: {
          charcoal: "#1C1917",
          gold: "#A16207",
          "gold-dark": "#92400E",
          cream: "#FAFAF9",
          warm: "#44403C",
          muted: "#78716C",
          border: "#D6D3D1",
          card: "#FFFFFF",
          whatsapp: "#25D366",
        },
      },
      fontFamily: {
        display: ['"Fraunces"', "Georgia", "serif"],
        sans: [
          '"Inter"',
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "sans-serif",
        ],
        // Devanagari accents only. Loaded on demand for the glyphs in use (see loadHindiFont).
        hindi: ['"Tiro Devanagari Hindi"', '"Noto Serif Devanagari"', "serif"],
        // Back-compat aliases (old class names still resolve to new fonts)
        cormorant: ['"Fraunces"', "Georgia", "serif"],
        montserrat: ['"Inter"', "sans-serif"],
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
