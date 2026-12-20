// Arabic text helpers — normalization, Levenshtein distance, and fuzzy matching
// used to tolerate typos and dialect spellings in chatbot answers.

import { PROPERTY_TYPES, PURPOSES } from "./utils.js";

export const propertyTypes = PROPERTY_TYPES;
export const purposes = PURPOSES;

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

/**
 * Normalize Arabic text so common spelling variants compare equal:
 * إ/أ/آ/ٱ → ا, ة → ه, ى → ي, diacritics removed.
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeArabic(text) {
  return String(text ?? "")
    .replace(DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Compute the Levenshtein edit distance between two strings.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function levenshtein(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;

  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);
  let current = new Array(right.length + 1);

  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost,
      );
    }
    [previous, current] = [current, previous];
  }

  return previous[right.length];
}

/**
 * Match user input against a list of canonical options, tolerating typos.
 * Exact and substring matches win before the edit-distance fallback.
 *
 * @param {string} input
 * @param {string[]} options
 * @param {number} [threshold=2]
 * @returns {string | null}
 */
export function fuzzyMatch(input, options = [], threshold = 2) {
  const normalizedInput = normalizeArabic(input);
  if (!normalizedInput) return null;
  if (!Array.isArray(options) || options.length === 0) return null;

  const normalizedOptions = options.map((option) => ({
    option,
    normalized: normalizeArabic(option),
  }));

  for (const entry of normalizedOptions) {
    if (entry.normalized === normalizedInput) return entry.option;
  }

  // Prefer the longest substring match so "عايز شقة" resolves to شقة.
  let substring = null;
  for (const entry of normalizedOptions) {
    if (entry.normalized && normalizedInput.includes(entry.normalized)) {
      if (!substring || entry.normalized.length > normalizeArabic(substring).length) {
        substring = entry.option;
      }
    }
  }
  if (substring) return substring;

  let best = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const entry of normalizedOptions) {
    const distance = levenshtein(normalizedInput, entry.normalized);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = entry.option;
    }
  }

  return bestDistance <= threshold ? best : null;
}

/**
 * Match input against multi-word canonical options word by word. An option
 * matches only when EVERY one of its words appears in the input — exactly
 * (after normalization) or, for words of 4+ characters, within a small edit
 * distance (typos like "الخمسه" → "الخامس"). The longest fully matched option
 * wins. A partial mention ("الخمسه" alone) never canonicalizes: callers keep
 * the customer's own wording instead of guessing a default location.
 *
 * @param {string} input
 * @param {string[]} options
 * @returns {string | null}
 */
export function fuzzyMatchWords(input, options = []) {
  const inputWords = normalizeArabic(input).split(" ").filter(Boolean);
  if (inputWords.length === 0 || !Array.isArray(options) || options.length === 0) return null;

  let best = null;
  let bestLength = 0;
  for (const option of options) {
    const normalized = normalizeArabic(option);
    const optionWords = normalized.split(" ").filter(Boolean);
    if (optionWords.length === 0) continue;
    const fullyMatched = optionWords.every((word) =>
      inputWords.some(
        (candidate) =>
          candidate === word ||
          (word.length >= 4 && candidate.length >= 4 && levenshtein(candidate, word) <= 2),
      ),
    );
    if (fullyMatched && normalized.length > bestLength) {
      best = option;
      bestLength = normalized.length;
    }
  }
  return best;
}
