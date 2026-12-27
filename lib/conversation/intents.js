// Deterministic intent detection and side-effect-free conversation redirects.
// Intents run before step extraction so conversational messages never become lead data.

import { FIELD_LABELS, INTENT_REPLIES } from "../templates/index.js";

const GREETING_PATTERN = /^(\s*)(السلام\s*عليكم|وعليكم\s*السلام|سلام|مرحبا|أهلا|اهلا|صباح\s*الخير|مساء\s*الخير|ازيك|هاي|hi|hello)(?=\s|$|[،,.!؟?])/i;
const CORRECTION_PATTERN = /(خطأ|غلط|عدلت|غيرت|مش\s*صحيح|مش\s*مضبوط|لا\s*مش\s*ده|تغيير|عدل)/;
export const OFF_TOPIC_PATTERN = /(موقع|website|برمجة|كود|اكتبلي|اعمللي|اعملي|صمم|نكتة|قصة|مقال|شرح|خدعة|لعبة)/i;
const HANDOFF_PATTERN = /(عايز\s*(?:أتكلم|اتكلم|أكلم|اكلم|كلام)\s*(?:مع\s*)?(?:مسؤول|سيلز|مدير|بشري|إنسان|انسان|شخص)|تحويل|\bhuman\b|\bagent\b)/i;

// Greetings are often typed with diacritics ("أهلاً", "مرحبًا") that break the
// boundary lookahead and intra-word matching, so greetings are detected on a
// diacritics-stripped copy of the message.
const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;

export function detectIntent(message, state, intentOptions = []) {
  const text = String(message || "").trim();
  if (!text) return { type: "NONE", payload: {} };
  const validOptions = Array.isArray(intentOptions) ? intentOptions : [];

  const greetingText = text.replace(DIACRITICS, "");
  const matchers = [
    ["GREETING", GREETING_PATTERN, greetingText],
    ["CORRECTION", CORRECTION_PATTERN, text],
    ["OFF_TOPIC", OFF_TOPIC_PATTERN, text],
    ["HANDOFF", HANDOFF_PATTERN, text],
  ];
  for (const [type, pattern, source] of matchers) {
    const match = source.match(pattern);
    if (!match) continue;
    // A valid template answer stays in the step flow even when its wording
    // also appears in the generic off-topic pattern (for example, "برمجة").
    if (type === "OFF_TOPIC" && validOptions.includes(text)) {
      return { type: "NONE", payload: {} };
    }
    return { type, payload: { match: match[0], step: state?.step || "intro" } };
  }
  return { type: "NONE", payload: {} };
}

function formatBudget(budget) {
  const value = budget?.amount ?? budget?.min ?? budget;
  if (!value) return "—";
  if (value >= 1_000_000) {
    const millions = Number(value / 1_000_000);
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)} مليون جنيه`;
  }
  if (value >= 1_000) return `${Math.round(value / 1_000)} ألف جنيه`;
  return `${Math.round(value)} جنيه`;
}

export function buildSummary(data, template) {
  const values = {
    name: data?.name || "العميل",
    propertyType: data?.propertyType || "—",
    purposeSuffix: data?.purpose ? ` (${data.purpose})` : "",
    location: data?.location || "—",
    budget: data?.budget ? formatBudget(data.budget) : "—",
    phone: data?.phone || "—",
    specialty: data?.specialty || "—",
    concern: data?.concern || "—",
    timePreference: data?.timePreference || "—",
    cuisine: data?.cuisine || "—",
    occasion: data?.occasion || "—",
    service: data?.service || "—",
    goal: data?.goal || "—",
    subject: data?.subject || "—",
    level: data?.level || "—",
  };
  const format = template?.summaryFormat;
  if (!format) {
    return `ده ملخص طلبك يا ${values.name}: ${values.propertyType}${values.purposeSuffix} في ${values.location}، بميزانية ${values.budget}، ورقمك ${values.phone}. صح؟`;
  }
  return String(format).replace(/\{(\w+)\}/g, (_, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] : "—",
  );
}

export function currentQuestion(state, template) {
  const step = state?.step || "intro";
  if (step === "summary") return buildSummary(state?.data, template);
  if (step === "done") return template?.doneReply || "";
  if (step === "intro") return template?.greeting || "";
  const definition = template?.steps?.find((candidate) => candidate.key === step);
  return String(definition?.question || "").replace(/\{name\}/g, state?.data?.name || "");
}

export function listEditableFields(state, template) {
  const values = { ...(state?.data || {}), ...(state?.extractedData || {}) };
  const labels = { ...FIELD_LABELS, ...(template?.fieldLabels || {}) };
  return (template?.steps || [])
    .filter((step) => {
      const value = values[step.key];
      if (value === null || value === undefined || value === "") return false;
      return !(step.key === "budget" && value?.skipped);
    })
    .map((step) => ({ key: step.key, label: labels[step.key] || step.key }));
}

export function respondToIntent(intent, state = {}, template) {
  if (!intent || intent.type === "NONE") return null;

  const copy = { ...INTENT_REPLIES, ...(template?.intentReplies || {}) };
  const data = { ...(state?.data || {}) };
  const extractedData = { ...(state?.extractedData || {}) };
  const nextState = { ...state, data, extractedData };
  let reply = "";
  let quickReplies = null;

  const reask = (prefix) => {
    const question = currentQuestion(nextState, template);
    return question ? `${prefix} ${question}` : prefix;
  };

  if (intent.type === "GREETING") {
    const count = Number.isInteger(state?.greetingCount) ? state.greetingCount : 0;
    const greetings = (template?.greetings || [template?.greeting || copy.greetingAck]).filter(Boolean);
    reply = greetings[count % greetings.length] || copy.greetingAck;
    nextState.greetingCount = count + 1;
    if ((state?.step || "intro") !== "intro") {
      reply = reask(reply);
    }
  } else if (intent.type === "CORRECTION") {
    reply = copy.correctionEdit;
    if (state?.step === "summary") {
      const fields = listEditableFields(state, template);
      nextState.step = "edit";
      nextState.editMode = true;
      nextState.correctionStep = null;
      quickReplies = fields.map((field) => field.label);
    } else {
      nextState.correctionStep = state?.step || "intro";
      reply = reask(reply);
    }
  } else if (intent.type === "OFF_TOPIC") {
    reply = reask(copy.offTopic);
  } else if (intent.type === "HANDOFF") {
    nextState.handoffRequested = true;
    reply = reask(copy.handoffOffer);
  }

  return {
    reply,
    quickReplies,
    state: { ...nextState, lastActivityAt: Date.now() },
    extracted: extractedData,
    isComplete: false,
  };
}
