// Budget parsing: Arabic numerals, Egyptian word numbers, duals, fractions,
// ranges, and Latin M/K suffixes.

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

const NEGATIVE_PATTERN = /(مش|(?:^|\s)ما(?=\s|$)|مستعد|مستني|مستعجل|مش عايز|ما عايزش|مش هداف|ما هدافش|مش بدي|ما بدي|مش عايزو|ما عايزهم|مش بدو|ما بدو)/;
const MIN_AMOUNT_WITHOUT_UNIT = 10_000;

const UNIT_MULTIPLIERS = {
  مليون: 1_000_000,
  ممليون: 1_000_000,
  مليار: 1_000_000_000,
  ألف: 1_000,
  الف: 1_000,
  الألف: 1_000,
  m: 1_000_000,
  k: 1_000,
};

const WORD_NUMBERS = {
  واحد: 1,
  واحدة: 1,
  اتنين: 2,
  اثنين: 2,
  تلاتة: 3,
  تلاته: 3,
  ثلاثة: 3,
  اربعه: 4,
  اربعة: 4,
  أربعه: 4,
  أربعة: 4,
  خمسة: 5,
  خمسه: 5,
  ستة: 6,
  سته: 6,
  سبعة: 7,
  سبعه: 7,
  تمانية: 8,
  تمانيه: 8,
  ثمانية: 8,
  تسعة: 9,
  تسعه: 9,
  عشرة: 10,
  عشره: 10,
  نص: 0.5,
  نصف: 0.5,
};

const UNIT_SOURCE = "ممليون|مليار|مليون|الألف|ألف|الف";
const WORD_SOURCE = Object.keys(WORD_NUMBERS)
  .sort((a, b) => b.length - a.length)
  .join("|");
const NUMERIC_PATTERN = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNIT_SOURCE}|[mMkK])?`);
const WORD_PATTERN = new RegExp(`(?:^|\\s)(${WORD_SOURCE})(?=\\s|$)(?:\\s*(${UNIT_SOURCE}|[mMkK]))?`);
const UNIT_ONLY_PATTERN = new RegExp(`(?:^|\\s)(${UNIT_SOURCE})(?=\\s|$)`);
const DUAL_MILLION_PATTERN = /(?:^|\s)(مليونين)(?=\s|$)/;
const FRACTION_PATTERN = /(?:^|\s)(ونص|وانص|ونصان|ونصف|وند|نص|نصف)(?=\s|$)/g;
const RANGE_PATTERN = /(?:^|\s)من\s+(.+?)\s+(?:الى|إلى|الي|إلي|ل)\s*(.+)$/;

function unitMultiplier(token) {
  if (!token) return 1;
  return UNIT_MULTIPLIERS[token] || UNIT_MULTIPLIERS[token.toLowerCase()] || 1;
}

function hasTrailingFraction(text, expressionEnd) {
  FRACTION_PATTERN.lastIndex = 0;
  let match;
  while ((match = FRACTION_PATTERN.exec(text))) {
    if (match.index >= expressionEnd) return true;
  }
  return false;
}

function expression(base, unitToken, text, expressionEnd) {
  return {
    base,
    multiplier: unitMultiplier(unitToken),
    hasUnitContext: Boolean(unitToken),
    hasFraction: hasTrailingFraction(text, expressionEnd),
  };
}

function parseExpression(text) {
  const valueText = toAsciiDigits(text).replace(/(\d),(?=\d)/g, "$1");

  const dual = valueText.match(DUAL_MILLION_PATTERN);
  if (dual) {
    return expression(2, "مليون", valueText, dual.index + dual[0].length);
  }

  const numeric = valueText.match(NUMERIC_PATTERN);
  const word = valueText.match(WORD_PATTERN);
  const useNumeric = numeric && (!word || numeric.index <= word.index);
  const match = useNumeric ? numeric : word;
  if (match) {
    const base = useNumeric ? Number(match[1]) : WORD_NUMBERS[match[1]];
    if (!Number.isFinite(base)) return null;
    return expression(base, match[2], valueText, match.index + match[0].length);
  }

  const unitOnly = valueText.match(UNIT_ONLY_PATTERN);
  if (!unitOnly) return null;
  return expression(1, unitOnly[1], valueText, unitOnly.index + unitOnly[0].length);
}

function amountFor(parsed, inheritedMultiplier = 1) {
  const multiplier = parsed.hasUnitContext ? parsed.multiplier : inheritedMultiplier;
  return parsed.base * multiplier + (parsed.hasFraction ? multiplier * 0.5 : 0);
}

function computeAmount(cleaned) {
  const norm = toAsciiDigits(cleaned.replace(/[ـ]/g, ""));
  const range = norm.match(RANGE_PATTERN);
  if (range) {
    const from = parseExpression(range[1]);
    const to = parseExpression(range[2]);
    if (!from || !to) return null;

    const inherited = from.hasUnitContext
      ? from.multiplier
      : to.hasUnitContext
        ? to.multiplier
        : 1;
    const min = amountFor(from, inherited);
    const max = amountFor(to, inherited);
    return {
      min,
      max,
      amount: (min + max) / 2,
      hasUnitContext: from.hasUnitContext || to.hasUnitContext,
    };
  }

  const parsed = parseExpression(norm);
  if (!parsed) return null;
  const amount = amountFor(parsed);
  return { min: amount, max: amount, amount, hasUnitContext: parsed.hasUnitContext };
}

function notReady() {
  return { min: null, max: null, ready: false, amount: null, currency: "EGP" };
}

export function parseBudget(input) {
  const text = normalize(input);
  if (!text) return notReady();
  const negative = NEGATIVE_PATTERN.test(text);
  const cleaned = text
    .split(" ")
    .filter((token) => !NEGATIVE_PATTERN.test(token))
    .join(" ")
    .replace(/[ـ]/g, "");
  const parsed = computeAmount(cleaned);
  if (!parsed) return notReady();

  const ready =
    !negative && parsed.amount > 0 && (parsed.amount >= MIN_AMOUNT_WITHOUT_UNIT || parsed.hasUnitContext);
  if (!ready) return notReady();
  return {
    min: parsed.min,
    max: parsed.max,
    amount: parsed.amount,
    ready: true,
    currency: "EGP",
  };
}
