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

// Documented ceiling (Agent B F5): this product qualifies Egyptian
// real-estate/clinic/restaurant buyers — a stated budget in the tens of
// billions of EGP is a hallucination or an abuse pattern, never a real lead.
// Values above the ceiling parse as NOT ready (the same outcome as an
// unparseable budget), so both the deterministic engine and the LLM-slot
// merge (api/chat.js) reject them consistently through this single shared
// source. The ceiling is 2 billion EGP — the repo's own pinned parse behavior
// (tests/p2-fixes.test.js: "من 1 إلى 2 مليار" is a valid range) treats up to
// 2e9 as legitimate, so the ceiling must not reject it; Agent B's bypass
// ("عشرة مليار" = 1e10) is far above and stays rejected.
export const MAX_BUDGET_AMOUNT = 2_000_000_000;

// Upper-bound qualifiers: the buyer states a CEILING, not a refusal. The old
// code treated the leading "مش" of "مش أكتر من 2 مليون" as a budget denial and
// discarded the amount; these phrases must parse as max-only budgets instead.
const UPPER_BOUND_PATTERNS = [
  /(?:^|\s)(?:مش|ما)\s*(?:عايز|عايزين|عايزش)?\s*(?:أكتر|اكتر|يزيد|هيزيد|هزياد)\s*(?:من|عن)?/,
  /لا\s*يزيد\s*عن/,
  /حد\s*(?:أقصى|اقصي)/,
  /لحد\s*(?:أقصى|اقصي)/,
  /(?:^|\s)تحت(?=\s|$)/,
  /(?:^|\s)(?:أقل|اقل)\s*من(?=\s|$)/,
  /مالوش\s*(?:أكتر|اكتر)/,
];

// Lower-bound qualifiers: "فوق الـ 4 مليون" / "أكتر من 4 مليون" state a FLOOR.
const LOWER_BOUND_PATTERNS = [
  /(?:^|\s)فوق(?=\s|$)/,
  /(?:^|\s)(?:أكتر|اكتر)\s*من(?=\s|$)/,
  /(?:^|\s)(?:أعلى|اعلي)\s*من(?=\s|$)/,
  /(?:^|\s)زيادة\s*عن/,
];

function matchBound(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match;
  }
  return null;
}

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
// Additive fractions: "ونص" family = +0.5×unit, "وربع"/"واربع" = +0.25×unit.
const FRACTION_PATTERN = /(?:^|\s)(ونص|وانص|ونصان|ونصف|وند|نص|نصف|وربع|واربع)(?=\s|$)/g;
// Subtractive quarter: "إلا ربع" / "الا ربع" = -0.25×unit ("4 مليون إلا ربع"
// → 3,750,000). Checked before the additive pattern so "ربع" inside it never
// counts as "+ربع" (the additive alternation only matches the و-prefixed forms).
const QUARTER_SUB_PATTERN = /(?:^|\s)(?:إلا|الا)\s*ربع(?=\s|$)/g;
const RANGE_PATTERN = /(?:^|\s)من\s+(.+?)\s+(?:الى|إلى|الي|إلي|ل)\s*(.+)$/;

function unitMultiplier(token) {
  if (!token) return 1;
  return UNIT_MULTIPLIERS[token] || UNIT_MULTIPLIERS[token.toLowerCase()] || 1;
}

// Trailing fractional qualifiers after the amount expression:
// "ونص/نص" → +0.5×unit, "وربع/واربع" → +0.25×unit, "إلا ربع" → -0.25×unit.
function trailingFractionDelta(text, expressionEnd) {
  let delta = 0;
  QUARTER_SUB_PATTERN.lastIndex = 0;
  let match;
  while ((match = QUARTER_SUB_PATTERN.exec(text))) {
    if (match.index >= expressionEnd) delta -= 0.25;
  }
  FRACTION_PATTERN.lastIndex = 0;
  while ((match = FRACTION_PATTERN.exec(text))) {
    if (match.index >= expressionEnd) {
      delta += match[1].includes("ربع") ? 0.25 : 0.5;
    }
  }
  return delta;
}

function expression(base, unitToken, text, expressionEnd) {
  return {
    base,
    multiplier: unitMultiplier(unitToken),
    hasUnitContext: Boolean(unitToken),
    fractionDelta: trailingFractionDelta(text, expressionEnd),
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
  return parsed.base * multiplier + parsed.fractionDelta * multiplier;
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

  // Bound qualifiers take precedence over negation: "مش أكتر من 2 مليون" is
  // an upper bound (max only), NOT a declined budget — the old code let the
  // leading "مش" discard the amount. "فوق الـ 4 مليون" is a lower bound.
  const upper = matchBound(text, UPPER_BOUND_PATTERNS);
  const lower = upper ? null : matchBound(text, LOWER_BOUND_PATTERNS);

  let amountText;
  let negative = false;
  if (upper || lower) {
    amountText = text.replace((upper || lower)[0], " ").trim();
  } else {
    negative = NEGATIVE_PATTERN.test(text);
    amountText = text
      .split(" ")
      .filter((token) => !NEGATIVE_PATTERN.test(token))
      .join(" ")
      .replace(/[ـ]/g, "");
  }

  const parsed = computeAmount(amountText);
  if (!parsed) return notReady();

  // F5 ceiling: the largest stated value of the budget (single amount or the
  // top of a range) must stay within the documented ceiling — anything above
  // it is a hallucination/abuse pattern, rejected exactly like an unparseable
  // budget.
  const largest = Math.max(parsed.amount ?? 0, parsed.max ?? 0);
  if (largest > MAX_BUDGET_AMOUNT) return notReady();

  const ready =
    parsed.amount > 0 && (parsed.amount >= MIN_AMOUNT_WITHOUT_UNIT || parsed.hasUnitContext);
  if (!ready) return notReady();

  if (upper) {
    return { min: null, max: parsed.amount, amount: parsed.amount, ready: true, currency: "EGP" };
  }
  if (lower) {
    return { min: parsed.amount, max: null, amount: parsed.amount, ready: true, currency: "EGP" };
  }
  if (negative) return notReady();
  return {
    min: parsed.min,
    max: parsed.max,
    amount: parsed.amount,
    ready: true,
    currency: "EGP",
  };
}
