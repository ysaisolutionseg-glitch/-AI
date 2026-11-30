// Generic helpers shared across lib modules.

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Strip control characters, trim, and cap length. Neutralizes control chars
// and basic HTML/script noise before text reaches the AI or the DB.
export function sanitizeText(value, maxLength = 500) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export const PROPERTY_TYPES = [
  "شقة",
  "فيلا",
  "دوبلكس",
  "تاون هاوس",
  "استوديو",
  "مكتب",
  "محل تجاري",
  "وحدة إدارية",
  "وحدة طبية",
  "أرض",
  "غير ذلك",
];

export const PURPOSES = ["سكني", "استثماري", "تجاري", "إيجار"];

export const LOCATIONS = [
  "التجمع الخامس",
  "الشيخ زايد",
  "العاصمة الإدارية",
  "مدينة نصر",
  "المعادي",
  "المهندسين",
  "أكتوبر",
  "حدائق أكتوبر",
  "الساحل الشمالي",
  "الإسكندرية",
  "العين السخنة",
  "غير ذلك",
];

export const QUICK_REPLIES = ["شقة", "فيلا", "مكتب"];

export function isQuickReplyAllowed(step, quickReply) {
  if (typeof quickReply !== "string") return false;
  const value = quickReply.trim();
  if (!Object.values(QUICK_REPLIES).includes(value)) return false;
  // Quick replies map to the property-type question.
  return step === "propertyType";
}
