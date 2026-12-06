// Query normalization for the knowledge base search.
//
// The same normalization is applied when rows are indexed and when a query is
// tokenized, so Arabic letter variants and diacritics do not split matches.

const ARABIC_DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;

const STOPWORDS = new Set([
  // Arabic function words and request verbs.
  "من",
  "في",
  "على",
  "عن",
  "الى",
  "او",
  "و",
  "يا",
  "مع",
  "لو",
  "ممكن",
  "سمحت",
  "بكام",
  "كام",
  "ايه",
  "هو",
  "هي",
  "فين",
  "عندكم",
  "عندك",
  "متاح",
  "متاحه",
  "فيه",
  "فيها",
  "مفيش",
  "لي",
  "انا",
  "انت",
  "احنا",
  "عايز",
  "عاوز",
  "عايزه",
  "عاوزه",
  "محتاج",
  "محتاجه",
  "ابحث",
  "دور",
  "اريد",
  "اشتري",
  "عايزين",
  "سعر",
  "السعر",
  "اسعار",
  "الاسعار",
  // English function words and request verbs.
  "the",
  "a",
  "an",
  "of",
  "in",
  "on",
  "for",
  "with",
  "and",
  "or",
  "is",
  "are",
  "do",
  "does",
  "you",
  "your",
  "i",
  "we",
  "have",
  "has",
  "want",
  "need",
  "looking",
  "please",
  "what",
  "where",
  "how",
  "much",
  "price",
  "cost",
  "available",
]);

/**
 * Normalize Arabic/English text for substring matching.
 *
 * @param {string} value
 * @returns {string}
 */
export function normalizeArabicText(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(ARABIC_DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Turn a free-text query into the meaningful terms used to search rows.
 *
 * @param {string} query
 * @returns {string[]}
 */
export function extractSearchTerms(query) {
  const normalized = normalizeArabicText(query);
  const tokens = normalized
    .split(/[^\p{L}\p{N}]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2)
    .filter((token) => !STOPWORDS.has(token));
  return [...new Set(tokens)].slice(0, 8);
}
