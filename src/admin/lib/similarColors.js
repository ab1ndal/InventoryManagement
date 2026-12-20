// Finds colours already in the list that a newly typed name probably means, so one colour does
// not enter the list under two spellings ("Mehandi Green", "Mehndi", "Red and Yellow").
import { editDistance } from "./products.js";

const MAX_SUGGESTIONS = 3;

const wordsOf = (name) =>
  String(name ?? "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w && w !== "and");

const letters = (word) => [...word].sort().join("");

// 0 = same word, 1 = a likely misspelling, null = different words. Words under four letters must
// match exactly: one letter turns "red" into another word.
function wordGap(a, b) {
  if (a === b) return 0;
  const shortest = Math.min(a.length, b.length);
  if (shortest < 4) return null;
  if (letters(a) === letters(b)) return 1; // swapped letters: "craem"
  return editDistance(a, b) <= (shortest >= 6 ? 2 : 1) ? 1 : null;
}

// Pairs every typed word with its own word of the listed colour, in any order. Returns the number
// of misspelled words, or null when a typed word has no partner.
function misspellings(typed, listed) {
  const left = [...listed];
  let total = 0;
  for (const word of typed) {
    const gaps = left.map((other) => wordGap(word, other));
    const best = gaps.includes(0) ? gaps.indexOf(0) : gaps.indexOf(1);
    if (best === -1) return null;
    total += gaps[best];
    left.splice(best, 1);
  }
  return total;
}

/**
 * Up to three codes from `codes` that `name` probably means, best first: the same words in any
 * order or with small misspellings. A single typed word also finds the colours that contain it
 * ("Mehndi" → "Mehendi Green"), shortest first.
 */
export function similarColors(name, codes) {
  const typed = wordsOf(name);
  if (typed.length === 0) return [];
  return codes
    .map((code) => {
      const listed = wordsOf(code);
      if (listed.join("") === typed.join("")) return { code, extra: 0, wrong: 0 }; // "Offwhite"
      const extra = listed.length - typed.length;
      if (extra < 0 || (extra > 0 && typed.length > 1)) return null;
      const wrong = misspellings(typed, listed);
      return wrong === null ? null : { code, extra, wrong };
    })
    .filter(Boolean)
    .sort((a, b) => a.extra - b.extra || a.wrong - b.wrong || a.code.localeCompare(b.code))
    .slice(0, MAX_SUGGESTIONS)
    .map((m) => m.code);
}
