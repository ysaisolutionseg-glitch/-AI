// Follow-up sequencing: tenant settings, quiet-hour arithmetic and scheduling.
// A lead gets one job per sequential touch; touches are shifted out of quiet
// hours so automated messages never land at night in the tenant timezone.

export const DEFAULT_QUIET_HOURS = Object.freeze({
  start: "22:00",
  end: "08:00",
  timezone: "Africa/Cairo",
});

export const DEFAULT_FOLLOWUP_MAX_TOUCHES = 5;
export const MAX_FOLLOWUP_SEQUENCE = 20;

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function toTimeParts(date, timezone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value || 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value || 0);
  return { hour, minute, minutes: hour * 60 + minute };
}

function toMinutes(value) {
  const match = TIME_PATTERN.exec(String(value || ""));
  if (!match) return null;
  const [hour, minute] = match[0].split(":").map(Number);
  return hour * 60 + minute;
}

function isValidTimezone(value) {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/**
 * Validate and normalize a quiet-hours object.
 *
 * @param {object} value
 * @returns {{ok: true, quietHours: object} | {ok: false, error: string}}
 */
export function validateQuietHours(value) {
  if (value === undefined || value === null) {
    return { ok: true, quietHours: { ...DEFAULT_QUIET_HOURS } };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "Quiet hours must be an object" };
  }
  const start = String(value.start ?? DEFAULT_QUIET_HOURS.start);
  const end = String(value.end ?? DEFAULT_QUIET_HOURS.end);
  const timezone = String(value.timezone ?? DEFAULT_QUIET_HOURS.timezone);
  if (toMinutes(start) === null || toMinutes(end) === null) {
    return { ok: false, error: "Quiet hours must use HH:MM between 00:00 and 23:59" };
  }
  if (!isValidTimezone(timezone)) {
    return { ok: false, error: "Unknown timezone" };
  }
  return { ok: true, quietHours: { start, end, timezone } };
}

/**
 * Normalize one sequence entry. Returns null for unusable entries.
 *
 * @param {object} entry
 * @param {number} index
 * @returns {object | null}
 */
export function normalizeFollowupTouch(entry, index = 0) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const delayHours = Number(entry.delayHours ?? entry.delay_hours);
  const messageAr = String(entry.messageAr ?? entry.message_ar ?? "").trim();
  if (!Number.isFinite(delayHours) || delayHours < 0 || !messageAr) return null;
  const messageEn = String(entry.messageEn ?? entry.message_en ?? "").trim();
  const channel = String(entry.channel ?? "email").trim().toLowerCase() || "email";
  return {
    touchIndex: index + 1,
    delayHours,
    messageAr,
    messageEn,
    channel: channel === "sms" || channel === "whatsapp" ? channel : "email",
  };
}

/**
 * Validate the configured sequence. Invalid entries reject the whole update so
 * a tenant can never persist half a sequence.
 *
 * @param {unknown} value
 * @returns {{ok: true, sequence: object[]} | {ok: false, error: string}}
 */
export function validateFollowupSequence(value) {
  if (value === undefined || value === null) return { ok: true, sequence: [] };
  if (!Array.isArray(value)) return { ok: false, error: "Sequence must be an array" };
  if (value.length > MAX_FOLLOWUP_SEQUENCE) {
    return { ok: false, error: `Sequence cannot exceed ${MAX_FOLLOWUP_SEQUENCE} touches` };
  }
  const sequence = [];
  for (const entry of value) {
    const touch = normalizeFollowupTouch(entry, sequence.length);
    if (!touch) return { ok: false, error: "Every touch needs a non-negative delay and an Arabic message" };
    sequence.push(touch);
  }
  sequence.sort((a, b) => a.delayHours - b.delayHours);
  sequence.forEach((touch, index) => {
    touch.touchIndex = index + 1;
  });
  return { ok: true, sequence };
}

/**
 * Normalize a stored sequence without rejecting it, capped by maxTouches.
 *
 * @param {unknown} sequence
 * @param {number} maxTouches
 * @returns {object[]}
 */
export function normalizeFollowupSequence(sequence, maxTouches = DEFAULT_FOLLOWUP_MAX_TOUCHES) {
  const limit = Math.max(Number(maxTouches) || DEFAULT_FOLLOWUP_MAX_TOUCHES, 0);
  if (!Array.isArray(sequence) || limit === 0) return [];
  const normalized = [];
  for (const entry of sequence) {
    if (normalized.length >= limit) break;
    const touch = normalizeFollowupTouch(entry, normalized.length);
    if (touch) normalized.push(touch);
  }
  normalized.sort((a, b) => a.delayHours - b.delayHours);
  normalized.forEach((touch, index) => {
    touch.touchIndex = index + 1;
  });
  return normalized;
}

/**
 * Whether a date falls inside the tenant's quiet window.
 *
 * @param {Date | string} date
 * @param {object} [quietHours]
 * @returns {boolean}
 */
export function isQuietTime(date, quietHours = DEFAULT_QUIET_HOURS) {
  const settings = quietHours || DEFAULT_QUIET_HOURS;
  const start = toMinutes(settings.start);
  const end = toMinutes(settings.end);
  if (start === null || end === null) return false;
  if (start === end) return false;
  const timezone = isValidTimezone(settings.timezone) ? settings.timezone : DEFAULT_QUIET_HOURS.timezone;
  const { minutes } = toTimeParts(date instanceof Date ? date : new Date(date), timezone);
  if (start < end) return minutes >= start && minutes < end;
  return minutes >= start || minutes < end;
}

/**
 * Return the first non-quiet minute at or after the supplied date.
 *
 * @param {Date | string} date
 * @param {object} [quietHours]
 * @returns {Date}
 */
export function nextAllowedTime(date, quietHours = DEFAULT_QUIET_HOURS) {
  const settings = quietHours || DEFAULT_QUIET_HOURS;
  const cursor = date instanceof Date ? new Date(date.getTime()) : new Date(date);
  if (Number.isNaN(cursor.getTime())) return new Date();
  if (cursor.getUTCSeconds() !== 0 || cursor.getUTCMilliseconds() !== 0) {
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1, 0, 0);
  }
  for (let i = 0; i < 48 * 60 && isQuietTime(cursor, settings); i += 1) {
    cursor.setTime(cursor.getTime() + MINUTE_MS);
  }
  return cursor;
}

/**
 * Build the send schedule for a lead. Each touch fires `delayHours` after the
 * lead capture time, shifted to the next allowed hour when it lands in quiet
 * hours.
 *
 * @param {object} params
 * @param {object[]} params.sequence
 * @param {number} [params.maxTouches]
 * @param {Date | string} [params.startAt]
 * @param {object} [params.quietHours]
 * @returns {Array<{touchIndex: number, delayHours: number, scheduledAt: Date, messageAr: string, messageEn: string, channel: string}>}
 */
export function buildFollowupSchedule({
  sequence,
  maxTouches = DEFAULT_FOLLOWUP_MAX_TOUCHES,
  startAt = new Date(),
  quietHours = DEFAULT_QUIET_HOURS,
} = {}) {
  const start = startAt instanceof Date ? startAt : new Date(startAt);
  const base = Number.isNaN(start.getTime()) ? new Date() : start;
  const touches = normalizeFollowupSequence(sequence, maxTouches);
  return touches.map((touch) => ({
    ...touch,
    scheduledAt: nextAllowedTime(new Date(base.getTime() + touch.delayHours * HOUR_MS), quietHours),
  }));
}

/**
 * Map a tenant row to the public follow-up settings shape.
 *
 * @param {object} tenant
 * @returns {{enabled: boolean, sequence: object[], quietHours: object, maxTouches: number}}
 */
export function serializeFollowup(tenant) {
  const quietValidation = validateQuietHours(tenant?.followupQuietHours ?? tenant?.followup_quiet_hours);
  const sequenceValidation = validateFollowupSequence(tenant?.followupSequence ?? tenant?.followup_sequence);
  const maxTouches = Number(tenant?.followupMaxTouches ?? tenant?.followup_max_touches);
  return {
    enabled: Boolean(tenant?.followupEnabled ?? tenant?.followup_enabled),
    sequence: sequenceValidation.ok ? sequenceValidation.sequence : [],
    quietHours: quietValidation.ok ? quietValidation.quietHours : { ...DEFAULT_QUIET_HOURS },
    maxTouches:
      Number.isFinite(maxTouches) && maxTouches >= 0
        ? Math.min(Math.floor(maxTouches), MAX_FOLLOWUP_SEQUENCE)
        : DEFAULT_FOLLOWUP_MAX_TOUCHES,
  };
}

/**
 * Resolve the approved WhatsApp template used for follow-up delivery
 * (design §9.2). The template name lives in the tenant's
 * `config.whatsapp_template_id` (snake_case as operators configure it) with a
 * camelCase alias.
 *
 * @param {object} [tenantConfig] tenant.config
 * @returns {string | null}
 */
export function whatsappFollowupTemplateName(tenantConfig) {
  if (!tenantConfig || typeof tenantConfig !== "object" || Array.isArray(tenantConfig)) return null;
  const value = tenantConfig.whatsapp_template_id ?? tenantConfig.whatsappTemplateId;
  const name = String(value ?? "").trim();
  return name || null;
}
