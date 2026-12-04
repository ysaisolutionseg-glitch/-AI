// Lead status lifecycle. Canonical values are lower-case; legacy dashboard
// labels are still accepted so existing data and clients keep working.

export const LEAD_STATUSES = ["new", "contacted", "qualified", "won", "lost"];

const STATUS_ALIASES = {
  new: "new",
  "new lead": "new",
  contacted: "contacted",
  interested: "contacted",
  qualified: "qualified",
  meeting: "qualified",
  won: "won",
  lost: "lost",
  deleted: "deleted",
};

const TRANSITIONS = {
  new: new Set(["new", "contacted", "lost"]),
  contacted: new Set(["contacted", "qualified", "won", "lost"]),
  qualified: new Set(["qualified", "won", "lost"]),
  won: new Set(["won"]),
  lost: new Set(["lost"]),
  deleted: new Set(["deleted"]),
};

/**
 * Convert a status label to its canonical lower-case value.
 *
 * @param {string} value
 * @returns {string | null}
 */
export function normalizeStatus(value) {
  if (value === null || value === undefined) return null;
  const key = String(value).trim().toLowerCase().replace(/\s+/g, " ");
  return STATUS_ALIASES[key] || null;
}

/**
 * Whether a status label is known. `Deleted` is accepted for soft deletes but
 * is not part of the sales lifecycle.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isValidStatus(value) {
  return normalizeStatus(value) !== null;
}

/**
 * Whether a lifecycle transition is allowed.
 *
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
export function canTransition(from, to) {
  const current = normalizeStatus(from);
  const next = normalizeStatus(to);
  if (!current || !next) return false;
  return Boolean(TRANSITIONS[current]?.has(next));
}

/**
 * Validate a lifecycle transition and return a stable API error.
 *
 * @param {string} from
 * @param {string} to
 * @returns {{ok: boolean, code?: string, message?: string, status?: string}}
 */
export function validateStatusTransition(from, to) {
  const next = normalizeStatus(to);
  if (!next || next === "deleted") {
    return { ok: false, code: "INVALID_STATUS", message: "حالة غير معروفة" };
  }
  if (!canTransition(from, to)) {
    return {
      ok: false,
      code: "INVALID_STATUS_TRANSITION",
      message: "مش مسموح تغيير الحالة بالشكل ده",
    };
  }
  return { ok: true, status: next };
}

/**
 * All stored labels that represent a status. Used for database and memory
 * filtering so `contacted`, `Contacted` and legacy labels stay queryable.
 *
 * @param {string} value
 * @returns {string[]}
 */
export function statusVariants(value) {
  const canonical = normalizeStatus(value);
  if (!canonical) return [String(value)];
  const variants = new Set([String(value).trim(), canonical]);
  if (canonical === "new") variants.add("New Lead");
  if (canonical === "contacted") variants.add("Contacted");
  if (canonical === "qualified") {
    variants.add("Qualified");
    variants.add("Interested");
    variants.add("Meeting");
  }
  if (canonical === "won") variants.add("Won");
  if (canonical === "lost") variants.add("Lost");
  if (canonical === "deleted") variants.add("Deleted");
  return [...variants].filter(Boolean);
}
