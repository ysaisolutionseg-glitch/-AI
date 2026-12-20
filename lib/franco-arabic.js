// Franco/Arabizi support: Latin-script Egyptian Arabic ("ismi Ahmed",
// "shaka", "maskan") mapped to the qualification flow's Arabic vocabulary.
//
// The map is deliberately small and word-level: only unambiguous words of the
// flow vocabulary (name prefixes, property types, purposes, locations) are
// translated. Unknown Latin tokens — names, emails, amounts like "3 million" —
// pass through untouched so extraction keeps working exactly as before.

export const FRANCO_TO_ARABIC = {
  // Name prefixes ("ismi Ahmed" → "اسمي Ahmed").
  ismi: "اسمي",
  esmi: "اسمي",
  ismy: "اسمي",
  esmy: "اسمي",
  ana: "أنا",

  // Property types.
  shaka: "شقة",
  sha9a: "شقة",
  sha2a: "شقة",
  sh9a: "شقة",
  cha9a: "شقة",
  chaqa: "شقة",
  villa: "فيلا",
  duplex: "دوبلكس",
  townhouse: "تاون هاوس",
  studio: "استوديو",

  // Purposes (سكن feeds the existing /سكن/ purpose rule → "سكني").
  sakan: "سكن",
  maskan: "سكن",

  // Locations.
  tagamoa: "التجمع",
  tagamo3: "التجمع",
  tagam3: "التجمع",
  tajamo3: "التجمع",
  khamsa: "الخامس",
  khamsah: "الخامس",
  "5amsa": "الخامس",
};

// Name-prefix words only ("ismi Ahmed" → "اسمي Ahmed"). Name extraction uses
// this subset so a customer's typed name is never translated: at the name
// step, "shaka" the name must stay "shaka" instead of becoming "شقة".
export const FRANCO_NAME_PREFIXES = {
  ismi: "اسمي",
  esmi: "اسمي",
  ismy: "اسمي",
  esmy: "اسمي",
  ana: "أنا",
};

function mapWords(text, map) {
  const value = String(text ?? "").trim();
  if (!value) return "";
  return value
    .split(/\s+/)
    .map((token) => map[token.toLowerCase()] || token)
    .join(" ");
}

/**
 * Translate known franco/Arabizi words, word by word, leaving everything else
 * (Arabic text, unknown Latin words, digits) untouched. Mapping keys are
 * matched case-insensitively; unmapped tokens keep their original casing.
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeFranco(text) {
  return mapWords(text, FRANCO_TO_ARABIC);
}

/**
 * Name-step variant: maps only the franco name prefixes, keeping the name
 * itself exactly as the customer typed it.
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeFrancoNamePrefixes(text) {
  return mapWords(text, FRANCO_NAME_PREFIXES);
}
