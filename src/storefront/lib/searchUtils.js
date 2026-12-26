// Pure helpers for client-initiated product search. Kept separate from the
// hook so the query-building logic is unit-testable without mocking Supabase.

export const SEARCH_MIN_CHARS = 2;
export const SEARCH_MAX_WORDS = 6;
// Each colour word adds one inner join to the query; two covers "red blue".
export const SEARCH_MAX_COLOUR_WORDS = 2;

// PostgREST `.or()` uses commas to separate conditions and parentheses for
// `in.()` lists, and ilike treats `%`/`_` as wildcards. Strip those (and quote
// characters) so raw user input can't break the filter syntax or inject
// accidental wildcards.
export function sanitizeSearchQuery(raw) {
  return (raw || "")
    .replace(/[%_,()*\\"'`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

// Spellings customers use, in English, Hindi and Hindi typed in English letters, mapped to one word
// that appears in the catalogue or in CONCEPT_WORDS. Collected from Search Console and failed site
// searches (2026-12-25), plus the common Hindi colour and garment words. "sadi" is saree, "shadi" wedding.
// Kurti and kurta stay apart: they are different categories.
const SYNONYM_GROUPS = {
  saree: ["sari", "saris", "saree", "sarees", "sarie", "saaree", "sadi", "saadi", "sadiyan", "साड़ी", "साडी", "साड़ियां", "साड़ियाँ"],
  lehenga: [
    "lehnga", "lehngas", "lengha", "lenghas", "lehanga", "lehenga", "lehengas", "lahenga", "lehenge", "langa",
    "ghagra", "ghaghra", "chaniya", "bride", "dulhan", "लहंगा", "लहंगे", "लेहंगा", "घागरा", "दुल्हन",
  ],
  kurti: ["kurti", "kurtis", "kurtee", "कुर्ती", "कुर्तियां"],
  kurta: ["kurta", "kurtas", "kurte", "कुर्ता", "कुर्ते"],
  pajama: ["pajama", "pajamas", "pyjama", "pyjamas", "payjama", "पजामा", "पायजामा"],
  suit: ["suit", "suits", "सूट"],
  gown: ["gown", "gowns", "गाउन"],
  sherwani: ["sherwani", "sherwanis", "shervani", "shervanis", "shirwani", "silwani", "achkan", "शेरवानी"],
  jodhpuri: ["jodhpuri", "jodpuri", "जोधपुरी"],
  bandhgala: ["bandhgala", "bandgala", "bandhagala", "बंदगला"],
  sadri: ["sadri", "koti", "सदरी"],
  anarkali: ["anarkali", "anarkalis", "anarkalee", "अनारकली"],
  dupatta: ["dupatta", "dupattas", "chunni", "chunri", "odhni", "दुपट्टा", "चुनरी"],
  gharara: ["gharara", "garara"],
  sharara: ["sharara", "शरारा"],
  salwar: ["salwar", "shalwar", "सलवार"],
  patiala: ["patiala", "patiyala"],
  chikankari: ["chikankari", "chikan", "chiken", "chikenkari", "lucknowi", "lakhnavi", "चिकनकारी"],
  georgette: ["georgette", "jorjet", "jorjat", "जॉर्जेट"],
  resham: ["resham", "रेशम"],
  woolen: ["woolen", "woollen", "wollen"],
  kameez: ["kameez", "kamiz", "punjabi"],
  leheriya: ["leheriya", "lehariya", "lahariya", "lehriya"],
  banarasi: ["banarasi", "banarsi", "बनारसी"],
  bandhej: ["bandhej", "bandhani", "bandhni"],
  embroider: ["kadhai", "kadhayi", "embroidery", "embroidered"],
  velvet: ["velvet", "makhmal"],
  mul: ["mul", "malmal", "mulmul"],
  silk: ["silk", "सिल्क"],
  cotton: ["cotton", "कॉटन", "सूती"],
  kid: ["kid", "kids", "child", "children", "kiddies", "boy", "boys", "bacche", "bachhe", "baccho", "bachon", "बच्चे", "बच्चों"],
  women: ["women", "womens", "woman", "ladies", "lady", "girl", "girls", "ladki", "लेडीज", "महिला"],
  men: ["men", "mens", "man", "gents", "male", "ladka", "जेंट्स"],
  groom: ["groom", "grooms", "dulha", "दूल्हा"],
  // Occasion and season words shoppers type; expanded by CONCEPT_WORDS below.
  winter: ["winter", "winters", "warm", "sardi", "सर्दी"],
  wedding: ["wedding", "weddings", "shaadi", "shadi", "marriage", "bridal", "vivah", "nikah", "nikkah", "शादी", "विवाह"],
  party: ["party", "parties", "partywear", "cocktail"],
  festive: ["festive", "festival", "festivals", "diwali"],
  formal: ["formal", "formals", "office"],
  // Function colours: the haldi outfit is yellow, the mehndi one green.
  yellow: ["yellow", "haldi", "peela", "pila", "peeli", "हल्दी", "पीला", "पीली"],
  green: ["green", "mehndi", "mehendi", "mehandi", "hara", "hari", "मेहंदी", "हरा", "हरी"],
  red: ["red", "lal", "laal", "लाल"],
  blue: ["blue", "neela", "nila", "neeli", "नीला", "नीली"],
  black: ["black", "kala", "kaala", "काला", "काली"],
  white: ["white", "safed", "सफेद", "सफ़ेद"],
  pink: ["pink", "gulabi", "गुलाबी"],
  purple: ["purple", "jamuni", "baingani", "जामुनी", "बैंगनी"],
  orange: ["orange", "narangi", "kesariya", "नारंगी", "केसरिया"],
  gold: ["gold", "sunehra", "sunehri", "सुनहरा", "सुनहरी"],
  maroon: ["maroon", "mehroon", "mahroon", "मैरून"],
  firozi: ["firozi", "firoji", "फिरोजी"],
};
// Words that say nothing about the product. Every word must match, so "saree for women price" or
// "साड़ी का प्राइस" would otherwise find nothing.
const FILLER_WORDS = new Set([
  "for", "the", "and", "with", "of", "in", "on", "ka", "ki", "ke", "ko", "liye", "aur", "wala", "wali", "wale",
  "design", "designs", "new", "latest", "price", "prices", "photo", "photos", "online", "shopping",
  "का", "की", "के", "को", "लिए", "और", "वाला", "वाली", "वाले", "डिजाइन", "डिज़ाइन", "न्यू", "नई", "प्राइस",
]);
// The same Hindi letter can arrive as one character or two (ड़); compare them in one form.
const canonicalForm = (word) => word.normalize("NFC");
const SYNONYM_LOOKUP = Object.fromEntries(
  Object.entries(SYNONYM_GROUPS).flatMap(([canonical, spellings]) =>
    spellings.map((s) => [canonicalForm(s), canonical])
  )
);

// Hinglish has no fixed spelling: "saaree", "sarhi" and "sarri" are one word. This writes a word the
// way it sounds, so any of them meets a spelling listed above. "sh" stays apart from "s": "shadi" is a
// wedding and "sadi" a saree.
const soundOf = (word) =>
  word
    .replace(/ph/g, "f")
    .replace(/([bcdgjkrt])h/g, "$1")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/ee|ii|ie|ey|y/g, "i")
    .replace(/oo|ou/g, "u")
    .replace(/(.)\1+/g, "$1");
const SOUND_MIN_CHARS = 4;
const SOUND_LOOKUP = {};
Object.entries(SYNONYM_LOOKUP).forEach(([spelling, canonical]) => {
  if (!/^[a-z]+$/.test(spelling) || spelling.length < SOUND_MIN_CHARS) return;
  const sound = soundOf(spelling);
  // Two different words with one sound: guess neither.
  SOUND_LOOKUP[sound] = sound in SOUND_LOOKUP && SOUND_LOOKUP[sound] !== canonical ? null : canonical;
});
const bySound = (word) =>
  word.length >= SOUND_MIN_CHARS && /^[a-z]+$/.test(word) ? SOUND_LOOKUP[soundOf(word)] : null;

const FILLERS = new Set([...FILLER_WORDS].map(canonicalForm));

// Occasion and season words rarely appear in product text ("winter" matched
// nothing while "woolen" matched 12), so each stands for any of the catalogue
// words worn for it. Checked against live titles, fabrics and categories
// (2026-12-12). The word itself stays in the list so its own matches remain.
const CONCEPT_WORDS = {
  winter: ["winter", "wool", "velvet", "tweed", "shawl", "jacket"],
  wedding: ["wedding", "sherwani", "lehenga", "jodhpuri"],
  party: ["party", "gown", "cord"],
  festive: ["festive", "lehenga", "sharara", "sherwani"],
  formal: ["formal", "blazer", "coat", "shirt"],
  groom: ["groom", "sherwani", "jodhpuri", "indo-western"],
  bandhgala: ["bandhgala", "jodhpuri"],
  sadri: ["sadri", "nehru"],
  kameez: ["kameez", "salwar", "patiala"],
  bandhej: ["bandhej", "bandhani"],
  men: ["sherwani", "jodhpuri", "indo-western", "nehru", "pajama", "short kurta", "shirt", "blazer", "piece suit"],
  women: ["saree", "lehenga", "kurti", "gown", "dupatta", "skirt", "sharara", "anarkali"],
};

// The catalogue words a normalised search word stands for: its concept words,
// or just itself.
export function expandConcept(word) {
  return CONCEPT_WORDS[word] || [word];
}

// Lower-cases, maps known spellings to one form, and otherwise drops a plural
// "s"/"es" so "dupattas" finds "dupatta". Words with digits (product codes)
// are left alone.
export function normaliseWord(word) {
  const w = canonicalForm((word || "").toLowerCase());
  const known = SYNONYM_LOOKUP[w] || bySound(w);
  if (known) return known;
  if (/\d/.test(w) || w.length <= 3) return w;
  if (/(sses|ches|shes|xes)$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w) && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

// Words of a sanitised query, normalised, without repeats, single letters or filler words. A query of
// filler words alone keeps them, so it still searches for something.
export function splitSearchWords(clean) {
  const typed = (clean || "").split(" ").filter((w) => w.length >= 2);
  const meaningful = typed.filter((w) => !FILLERS.has(canonicalForm(w.toLowerCase())));
  const words = (meaningful.length ? meaningful : typed).map(normaliseWord);
  return [...new Set(words)].slice(0, SEARCH_MAX_WORDS);
}

// Product ids look like BC25001; matched whole and case-insensitively.
export function isProductCode(word) {
  return /^[a-z]{1,4}\d{4,}$/i.test(word || "");
}

// Category names live in a separate table; match the (small) category list
// client-side and return the ids to fold into the products query.
export function matchCategoryIds(clean, categories) {
  if (!clean) return [];
  const needle = clean.toLowerCase();
  return (categories || [])
    .filter((c) => (c.name || "").toLowerCase().includes(needle))
    .map((c) => c.categoryid);
}

// A word counts as a colour when it is a colour family ("red", "white" for
// White/Cream) or exactly a colour name ("maroon"). Returns every colour code
// in that family so "red" finds Maroon Red, Wine Red and the like; [] when the
// word is not a colour. Looser matching would turn "print" or "check" (parts of
// names like "Black Print") into colours.
export function matchColourCodes(word, colours) {
  const needle = (word || "").toLowerCase();
  if (!needle) return [];
  const rows = colours || [];
  const inFamily = (c) =>
    (c.families || []).some((f) => f.toLowerCase().split("/").includes(needle));
  const families = rows.filter(inFamily);
  if (families.length) return families.map((c) => c.code);
  return rows.filter((c) => c.code.toLowerCase() === needle).map((c) => c.code);
}

// One PostgREST `.or()` group for a text word: it must appear in the name,
// display title, description or fabric, or in a matching category. Digit words
// may also be (part of) a product id; a full code matches the id exactly.
export function buildWordOr(word, categoryIds) {
  const conditions = [
    `name.ilike.%${word}%`,
    `display_title.ilike.%${word}%`,
    `description.ilike.%${word}%`,
    `fabric.ilike.%${word}%`,
  ];
  if (/\d/.test(word)) {
    conditions.push(isProductCode(word) ? `productid.ilike.${word}` : `productid.ilike.%${word}%`);
  }
  if (categoryIds && categoryIds.length) {
    conditions.push(`categoryid.in.(${categoryIds.join(",")})`);
  }
  return conditions.join(",");
}

// Every word must match (AND). Colour words become variant colour filters
// (colour lives on product variants); the rest become `.or()` groups. A
// concept word's catalogue words share its one group, so any of them matches.
export function buildSearchFilters(clean, { categories, colours }) {
  const orGroups = [];
  const colourFilters = [];
  splitSearchWords(clean).forEach((word) => {
    const codes =
      colourFilters.length < SEARCH_MAX_COLOUR_WORDS ? matchColourCodes(word, colours) : [];
    if (codes.length) {
      colourFilters.push({ alias: `colour${colourFilters.length}`, codes });
    } else {
      orGroups.push(
        expandConcept(word)
          .map((term) => buildWordOr(term, matchCategoryIds(term, categories)))
          .join(",")
      );
    }
  });
  return { orGroups, colourFilters };
}
