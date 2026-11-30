// Egyptian phone validation + normalization.
// Regex: ^(\+?20|0020|0)?1[0-9]{9}$
// Normalize: strip spaces/dashes, convert Arabic-Indic digits, return national format.

const PHONE_REGEX = /^(\+?20|0020|0)?1[0-9]{9}$/;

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
  const cleaned = input.replace(/[\s-]/g, "").trim();
  const ascii = toAsciiDigits(cleaned);
  if (!PHONE_REGEX.test(ascii)) {
    return { valid: false, normalized: null, error: "رقم غير صحيح" };
  }
  let digits = ascii.replace(/[^0-9]/g, "");
  let national = digits;
  if (digits.startsWith("0020")) {
    national = `0${digits.slice(4)}`;
  } else if (digits.startsWith("20")) {
    national = `0${digits.slice(2)}`;
  } else {
    national = digits;
  }
  if (!/^0[0-9]{10}$/.test(national)) {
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
