// Egyptian phone validation + normalization.
// Accepts: 01X-XXXX-XXXX (national), +201X…, 00201X…, with spaces, dashes or
// parentheses, Arabic-Indic digits (٠-٩), and a missing leading 0. WhatsApp/iPhone
// copy-paste often wraps the number in invisible Unicode direction marks and
// non-breaking spaces; those are stripped before validation.
// Only real Egyptian mobile operator prefixes are accepted: 010, 011, 012, 015
// (013/014/016/017/018/019 are not assigned to mobile operators and are
// rejected instead of silently stored).

// Real Egyptian mobile operator prefixes (010/011/012/015) + 8 more digits.
const NATIONAL_MOBILE_REGEX = /^0(10|11|12|15)[0-9]{8}$/;

// Invisible Unicode direction/format marks and non-breaking space that arrive
// with copy-pasted numbers (LRM/RLM, bidi embeddings/overrides/isolates, NBSP).
const INVISIBLE_MARKS_REGEX = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\u00A0]/g;

const ARABIC_DIGIT_MAP = Object.fromEntries(
  [..."٠١٢٣٤٥٦٧٨٩"].map((d, i) => [d, String(i)]),
);

function toAsciiDigits(value) {
  return String(value).replace(/[٠-٩]/g, (d) => ARABIC_DIGIT_MAP[d]);
}

export function validatePhone(input) {
  if (input === null || input === undefined) {
    return { valid: false, normalized: null, error: "رقم الموبايل مطلوب" };
  }
  if (typeof input !== "string") {
    return { valid: false, normalized: null, error: "رقم الموبايل غير صحيح" };
  }
  // Strip invisible direction marks, parentheses, spaces and dashes first:
  // "(01001234567)" and "‎+20 100 123 4567‎" are the same number.
  const cleaned = input
    .replace(INVISIBLE_MARKS_REGEX, "")
    .replace(/[()\s-]/g, "")
    .trim();
  const ascii = toAsciiDigits(cleaned);
  if (!ascii) {
    return { valid: false, normalized: null, error: "رقم غير صحيح" };
  }

  const digits = ascii.replace(/[^0-9]/g, "");
  let national;
  if (digits.startsWith("0020")) {
    // 00201XXXXXXXXX → 01XXXXXXXXX
    national = `0${digits.slice(4)}`;
  } else if (digits.startsWith("20") && digits.length === 12) {
    // +201XXXXXXXXX → 01XXXXXXXXX
    national = `0${digits.slice(2)}`;
  } else if (digits.startsWith("0")) {
    national = digits;
  } else if (digits.length === 10) {
    // Missing leading 0 ("1001234567" typed/pasted without the trunk prefix).
    national = `0${digits}`;
  } else {
    return { valid: false, normalized: null, error: "رقم غير صحيح" };
  }

  if (!NATIONAL_MOBILE_REGEX.test(national)) {
    return { valid: false, normalized: null, error: "رقم غير صحيح" };
  }
  return { valid: true, normalized: national, error: null };
}

export function isValidEgyptianPhone(input) {
  return validatePhone(input).valid;
}

export function normalizeEgyptianPhone(input) {
  const result = validatePhone(input);
  return result.valid ? result.normalized : null;
}
