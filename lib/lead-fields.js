// Industry-agnostic lead fields.
// Every template asks for a name, a phone and one topic field (real estate asks
// for propertyType, a clinic for specialty, a restaurant for cuisine, ...).
// These helpers resolve the topic without hardcoding real-estate semantics.

export const LEAD_TOPIC_KEYS = [
  "propertyType",
  "specialty",
  "cuisine",
  "service",
  "subject",
  "goal",
];

export const LEAD_CORE_KEYS = ["name", "phone", "clientId", "source", "tenantId"];

/**
 * Resolve the topic answer of a lead (first present topic field).
 *
 * @param {object} lead
 * @returns {{ key: string, value: string } | null}
 */
export function resolveLeadTopic(lead) {
  if (!lead || typeof lead !== "object") return null;
  for (const key of LEAD_TOPIC_KEYS) {
    const value = lead[key];
    if (typeof value === "string" && value.trim()) {
      return { key, value: value.trim() };
    }
  }
  return null;
}

/**
 * Collect the industry-specific answers of a lead into a plain object.
 * Budget objects are kept as-is so the storage layer can map them.
 *
 * @param {object} lead
 * @returns {object}
 */
export function collectLeadAttributes(lead) {
  if (!lead || typeof lead !== "object") return {};
  const attributes = {};
  for (const [key, value] of Object.entries(lead)) {
    if (LEAD_CORE_KEYS.includes(key)) continue;
    if (key === "score" || key === "classification" || key === "status" || key === "Timestamp") continue;
    if (value === undefined || value === null || value === "") continue;
    attributes[key] = value;
  }
  return attributes;
}

/**
 * Normalise a raw lead body for validation, scoring and storage.
 *
 * @param {object} lead
 * @returns {{ topic: { key: string, value: string } | null, propertyType: string | null, attributes: object }}
 */
export function normalizeLead(lead) {
  const topic = resolveLeadTopic(lead);
  return {
    topic,
    propertyType: lead?.propertyType || topic?.value || null,
    attributes: collectLeadAttributes(lead),
  };
}
