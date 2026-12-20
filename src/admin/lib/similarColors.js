// Finds colours already in the list that a newly typed name probably means, so one colour does
// not enter the list under two spellings ("Mehandi Green", "Mehndi", "Yellow-Red").
// The first colour is the main one, so "Black Red" and "Red Black" are different colours.
import { editDistance } from "./products.js";

const MAX_SUGGESTIONS = 3;

const SHADES = new Set(["light", "dark", "bright", "deep", "pale"]);

function wordsOf(name) {
  const words = String(name ?? "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w && w !== "and");
  // "Grey Light" is "Light Grey": a shade word at the end names no second colour.
  return SHADES.has(words[words.length - 1]) ? [words.pop(), ...words] : words;
}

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

// Number of misspelled words when the names match word for word, or null when they do not. A
// single typed word may match any word of the listed colour.
function misspellings(typed, listed) {
  if (typed.length === 1) {
    const gaps = listed.map((word) => wordGap(typed[0], word)).filter((gap) => gap !== null);
    return gaps.length > 0 ? Math.min(...gaps) : null;
  }
  const gaps = typed.map((word, i) => wordGap(word, listed[i]));
  return gaps.includes(null) ? null : gaps.reduce((sum, gap) => sum + gap, 0);
}

/**
 * Up to three codes from `codes` that `name` probably means, best first: the same words in the
 * same order, allowing small misspellings. A single typed word also finds the colours that contain it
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
