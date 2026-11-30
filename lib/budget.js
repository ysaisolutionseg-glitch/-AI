// Budget parsing: Arabic numerals + words ("معايا 3 مليون", "من 2 لـ 3 مليون", "مليون ونص").

const ARABIC_DIGIT_MAP = Object.fromEntries(
  [..."٠١٢٣٤٥٦٧٨٩"].map((d, i) => [d, String(i)]),
);

function toAsciiDigits(value) {
  return String(value).replace(/[٠-٩]/g, (d) => ARABIC_DIGIT_MAP[d]);
}

function normalize(text) {
  return String(text || "")
    .replace(/[ـ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const NEGATIVE_PATTERN = /(مش|ما|مستعد|مستني|مستعجل|مش عايز|ما عايزش|مش هداف|ما هدافش|مش بدي|ما بدي|مش عايزو|ما عايزهم|مش بدو|ما بدو)/;

const UNIT_MULTIPLIERS = {
  مليون: 1_000_000,
  ممليون: 1_000_000,
  مليار: 1_000_000_000,
  ألف: 1_000,
  الف: 1_000,
  الألف: 1_000,
};

const FRACTION_WORDS = new Set(["ونص", "وانص", "ونصان", "ونصف", "وند", "نص", "نصف"]);

const DIGITS = "٠-٩\\d.,";
const RANGE_PATTERN = new RegExp(`من\\s+([${DIGITS}]+)\\s*(?:الى|إلى|الي|إلي|ل)\\s*([${DIGITS}]+)`);
const UNIT_PATTERN = /(ممليون|مليار|مليون|الألف|ألف|الف)/;

function computeAmount(cleaned) {
  const norm = cleaned.replace(/[ـ]/g, "");
  const range = norm.match(RANGE_PATTERN);
  if (range) {
    const from = Number(toAsciiDigits(range[1]).replace(/,/g, "")) || 0;
    const to = Number(toAsciiDigits(range[2]).replace(/,/g, "")) || 0;
    const unitToken = (norm.match(UNIT_PATTERN) || [])[1];
    const mult = unitToken ? UNIT_MULTIPLIERS[unitToken] || 1 : 1;
    const min = from * mult;
    const max = to * mult;
    return { min, max, amount: (min + max) / 2 };
  }

  const amountMatch = norm.match(new RegExp(`([${DIGITS}]+)\\s*(ممليون|مليار|مليون|الألف|ألف|الف)?`));
  let base;
  let mult = 1;
  if (amountMatch) {
    base = Number(toAsciiDigits(amountMatch[1]).replace(/,/g, ""));
    if (!Number.isFinite(base)) return null;
    if (amountMatch[2]) mult = UNIT_MULTIPLIERS[amountMatch[2]] || 1;
  } else {
    const unitOnly = norm.match(UNIT_PATTERN);
    if (!unitOnly) return null;
    base = 1;
    mult = UNIT_MULTIPLIERS[unitOnly[1]] || 1;
  }

  const tokens = norm.split(/\s+/).filter(Boolean);
  const hasFraction = tokens.some((t) => FRACTION_WORDS.has(t));
  const amount = base * mult;
  const finalAmount = hasFraction ? amount + mult * 0.5 : amount;
  return { min: finalAmount, max: finalAmount, amount: finalAmount };
}

export function parseBudget(input) {
  const text = normalize(input);
  if (!text) return { min: null, max: null, ready: false, amount: null };
  const negative = NEGATIVE_PATTERN.test(text);
  const cleaned = text
    .split(" ")
    .filter((t) => !NEGATIVE_PATTERN.test(t))
    .join(" ")
    .replace(/[ـ]/g, "");
  const parsed = computeAmount(cleaned);
  if (!parsed) {
    return { min: null, max: null, ready: false, amount: null };
  }
  const ready = !negative && parsed.amount > 0;
  return {
    min: ready ? parsed.min : null,
    max: ready ? parsed.max : null,
    amount: ready ? parsed.amount : null,
    ready,
  };
}
