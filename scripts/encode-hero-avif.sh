#!/bin/bash
# Makes the small AVIF copies of the home banners that most browsers download (heroSources in
# src/storefront/lib/heroSlides.js). Run after adding or replacing a .webp in public/hero.
# Needs: brew install imagemagick libavif
set -euo pipefail
cd "$(dirname "$0")/../public/hero"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

encode() { # <name> <width>
  magick "$1.webp" -resize "${2}x" "$tmp/frame.png"
  avifenc -q 50 -s 3 -j 4 "$tmp/frame.png" "$1-$2.avif" >/dev/null
}

for f in *-mobile.webp; do encode "${f%.webp}" 828; done
for f in *-desktop.webp; do
  encode "${f%.webp}" 1440
  encode "${f%.webp}" 2560
done
