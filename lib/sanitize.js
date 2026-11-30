// Input sanitization — strip HTML, enforce field limits, sanitize phone.

export const INPUT_LIMITS = {
  message: 1000,
  name: 50,
  propertyType: 50,
  purpose: 50,
  location: 100,
  status: 50,
};

/**
 * Strip HTML tags from a string value.
 *
 * @param {string} value
 * @returns {string}
 */
function stripHtml(value) {
  return String(value).replace(/<[^>]*>/g, "");
}

function sanitizeText(value, maxLength) {
  const cleaned = stripHtml(value).replace(/\s+/g, " ").trim().slice(0, maxLength);
  return cleaned;
}

/**
 * Sanitize a text field with an optional max length.
 *
 * @param {string} value
 * @param {number} maxLength
 * @returns {string}
 */
export function sanitizeTextField(value, maxLength) {
  return sanitizeText(value, maxLength);
}

/**
 * Sanitize a phone value keeping digits and an optional leading plus.
 *
 * @param {string} value
 * @returns {string}
 */
export function sanitizePhone(value) {
  const str = String(value || "");
  const hasPlus = str.includes("+");
  const digits = str.replace(/\D/g, "");
  return hasPlus ? `+${digits}` : digits;
}

/**
 * Express middleware that sanitizes request body string fields and enforces limits.
 *
 * @param {object} req
 * @param {object} res
 * @param {Function} next
 * @returns void
 */
export function sanitizeRequest(req, res, next) {
  if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
    for (const [key, value] of Object.entries(req.body)) {
      if (typeof value !== "string") continue;
      const maxLength = INPUT_LIMITS[key];
      if (maxLength && value.length > maxLength) {
        return res.status(400).json({
          error: { code: "SANITIZATION_FAILED", field: key, message: "المدخلات أكبر من المسموح." },
          message: "المدخلات أكبر من المسموح.",
        });
      }
      if (key === "phone") {
        req.body[key] = sanitizePhone(value);
      } else if (maxLength) {
        req.body[key] = sanitizeText(value, maxLength);
      }
    }
  }
  return next();
}
