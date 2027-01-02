// Phase 2 real AI chat endpoint handler.

import { createAiAdapter } from "../lib/ai/index.js";
import { checkProviderRateLimit, getProviderRateLimitStore } from "../lib/ai/provider-rate-limit.js";
import { getSharedProviderRegistry } from "../lib/ai/shared-registry.js";
import { buildSystemPrompt } from "../lib/conversation/system-prompt.js";
import { evaluatePrompt, INJECTION_REPLY } from "../lib/prompt-guard.js";
import {
  getTenantConfigCached,
  getTenantByClientId,
  getTenantById,
  getTenantBySlug,
} from "../lib/tenant.js";
import { getTemplate, resolveChatBrandName } from "../lib/templates/index.js";
import { DEFAULT_TENANT_ID } from "../lib/tenant-defaults.js";
import {
  KNOWLEDGE_TOOL,
  executeKnowledgeTool,
  maybeAnswerKnowledge,
} from "../lib/knowledge/answer.js";
import { isGapWorthyQuestion, recordKnowledgeGap } from "../lib/knowledge/gaps.js";
import {
  ASK_AND_LEARN_REPLY,
  buildGuardrailSystemPrompt,
  describeQualificationSlots,
  evaluateGuardrails,
  injectTenantContext,
  recordGuardrailViolation,
  renderKnownSlotsGrounding,
} from "../lib/llm/guardrails.js";
import { selectChatPurpose } from "../lib/llm/purpose.js";
import { logError } from "../lib/monitoring.js";
import { isOriginAllowed, isTenantOriginAllowedForClient } from "../lib/security.js";
import {
  countKnowledgeFilesCached,
  createNotification,
  getChannelSession,
  getRecentConversations,
  insertLLMEvent,
  linkConversationsToLead,
  saveConversation,
  saveLead,
  upsertChannelSession,
} from "../lib/db-service.js";
import { checkRateLimit } from "../lib/llm/cost-tracking.js";
import { validatePhone } from "../lib/phones.js";
import { MAX_BUDGET_AMOUNT, parseBudget } from "../lib/budget.js";
import {
  NON_LOCATION_PATTERN,
  extractDeterministicStepSlots,
  isConfirmationReply,
} from "../lib/conversation/engine.js";
import { classifyScore, computeLeadScore } from "../lib/scoring.js";
import { normalizeLead } from "../lib/lead-fields.js";
import { runLeadHandoff, scheduleLeadFollowups } from "../lib/lead-automation.js";
import { sendLeadWebhook } from "../lib/webhook.js";

// Web chats are persisted under the "web" channel, keyed by the widget
// visitor id when present and by the embed clientId otherwise (design §7.1).
const WEB_CHANNEL = "web";

// How many prior transcript turns (user + assistant rows) of the same
// (tenant, web, visitor) key are fed to the provider as conversation history.
// Bounded: enough for multi-turn memory, small enough to keep prompts cheap.
const WEB_HISTORY_TURNS = 8;

// The provider registry is the shared singleton (lib/ai/shared-registry.js):
// one instance process-wide, wired with the health-event sink and usage hook.
// When the database wiring fails the accessor returns a mock registry that
// yields no providers, and the chat falls back to the default adapter.

// Provider rate-limit helpers live in lib/ai/provider-rate-limit.js (shared
// with the channel path, which must not import from api/); re-exported here
// for backward compatibility with existing consumers (src/server.js and the
// rate-limit isolation tests import them from this module).
export { checkProviderRateLimit, getProviderRateLimitStore };

/**
 * Resolve a tenant identifier (ID or slug) to its canonical tenant ID.
 * Returns null if not found or inactive.
 */
async function resolveTenantId(identifier) {
  if (!identifier) return null;
  let tenant = await getTenantById(identifier);
  if (!tenant) {
    tenant = await getTenantBySlug(identifier);
  }
  if (!tenant || tenant.status !== "active") {
    return null;
  }
  return tenant.id;
}

/**
 * Resolve tenant config from clientId (authoritative) or tenantId (fallback).
 * Canonicalizes both clientId and bodyTenantId through the resolver.
 * Returns { config, canonicalTenantId } or throws with { status, error }.
 */
async function resolveTenantConfig(clientId, bodyTenantId) {
  // Resolve clientId to canonical tenant ID
  let canonicalClientId = null;
  if (clientId) {
    canonicalClientId = await resolveTenantId(clientId);
    if (!canonicalClientId) {
      throw { status: 404, error: "TENANT_NOT_FOUND" };
    }
  }

  // Resolve bodyTenantId to canonical tenant ID (if provided)
  let canonicalBodyTenantId = null;
  if (bodyTenantId) {
    canonicalBodyTenantId = await resolveTenantId(bodyTenantId);
    if (!canonicalBodyTenantId) {
      throw { status: 404, error: "TENANT_NOT_FOUND" };
    }
  }

  // If both provided, they must resolve to the same canonical tenant
  if (canonicalClientId && canonicalBodyTenantId && canonicalClientId !== canonicalBodyTenantId) {
    throw { status: 400, error: "TENANT_MISMATCH" };
  }

  // Determine the authoritative canonical tenant ID
  const canonicalTenantId = canonicalClientId || canonicalBodyTenantId || DEFAULT_TENANT_ID;

  // Get config for the canonical tenant
  const config = await getTenantConfigCached(canonicalTenantId);
  if (!config) {
    throw { status: 404, error: "TENANT_NOT_FOUND" };
  }

  return { config, canonicalTenantId };
}

/**
 * Check origin authorization for the resolved tenant.
 * Returns true if allowed, false if forbidden.
 */
async function checkOriginAuthorization(req, canonicalTenantId) {
  const origin = req.headers?.origin;
  // Use req.host which honors X-Forwarded-Host under Express trust proxy
  const host = req.host;

  // Origin present: allow platform same-origin OR exact tenant origin
  if (origin) {
    if (isOriginAllowed(origin)) {
      return true; // Platform same-origin (APP_URL, ALLOWED_ORIGINS, localhost)
    }
    const tenantAllowed = await isTenantOriginAllowedForClient(origin, canonicalTenantId);
    if (tenantAllowed) {
      return true; // Exact match in tenant's allowed_origins
    }
    return false; // 403 ORIGIN_FORBIDDEN
  }

  // Origin absent: require trusted platform Host
  if (host) {
    // Check if host matches a configured platform origin
    const platformOrigins = [
      `http://localhost:${process.env.PORT || 3000}`,
      "http://localhost:3000",
    ];
    const extra = String(process.env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim().replace(/\/+$/, ""))
      .filter(Boolean);
    if (process.env.APP_URL) {
      extra.push(String(process.env.APP_URL).trim().replace(/\/+$/, ""));
    }
    // Extract host from platform origins (remove protocol)
    const platformHosts = [...platformOrigins, ...extra].map((o) => {
      try {
        return new URL(o).host;
      } catch {
        return o;
      }
    });
    if (platformHosts.includes(host)) {
      return true; // Trusted platform host
    }
    return false; // 403 ORIGIN_FORBIDDEN - unknown host
  }

  // No Origin, no Host - reject for real HTTP requests
  return false;
}

function initialWebState() {
  return { step: "intro", data: {}, extractedData: {} };
}

// ---------------------------------------------------------------------------
// Safe merge of LLM-extracted qualification slots into the engine state.
// The model is told to extract newly stated slots, but its raw JSON values
// are NEVER trusted: every slot passes the same validated parsers the
// deterministic engine uses (validatePhone, parseBudget, NON_LOCATION_PATTERN,
// template option lists), so a hallucinated phone/budget/location can never
// reach the lead row or the session state.
// ---------------------------------------------------------------------------

const LLM_SLOT_KEYS = ["name", "propertyType", "purpose", "budget", "location", "phone", "email"];
const LLM_NAME_MIN = 2;
const LLM_NAME_MAX = 60;
const LLM_TEXT_MAX = 100;
const LLM_EMAIL_MAX = 200;
const LLM_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LLM_NAME_LETTER_PATTERN = /[\u0600-\u06FFa-zA-Z]/g;
// Non-global twin for .test() — a /g regex carries lastIndex between calls.
const LLM_HAS_LETTER_PATTERN = /[\u0600-\u06FFa-zA-Z]/;

// A plausible name has at least two distinct letters (mirrors engine.js):
// keyboard junk like "هههه" is rejected while normal names pass.
function isPlausibleLlmName(value) {
  const letters = String(value).toLowerCase().match(LLM_NAME_LETTER_PATTERN) || [];
  return new Set(letters).size >= 2;
}

// Match a stated value against a template option list: an exact match, or the
// stated value containing a full option ("شقة جديدة" contains "شقة"),
// canonicalizes to the option; anything else does not match.
function matchTemplateOption(text, options) {
  if (!Array.isArray(options) || options.length === 0) return null;
  for (const option of options) {
    const value = String(option ?? "").trim();
    if (!value) continue;
    if (text === value || text.includes(value)) return value;
  }
  return null;
}

/**
 * Validate one raw LLM-extracted slot value. Returns the sanitized value, or
 * undefined when the value must be dropped (invalid phone/budget/email,
 * non-location phrases, unknown keys, overlong text).
 *
 * @param {string} key - slot key (one of LLM_SLOT_KEYS)
 * @param {*} value - raw value from the model JSON
 * @param {object} [template] - resolved template (option lists for choices)
 * @returns {*} sanitized value or undefined
 */
function validateLlmSlotValue(key, value, template) {
  if (value === null || value === undefined || value === "") return undefined;
  switch (key) {
    case "name": {
      const name = String(value).trim().slice(0, LLM_NAME_MAX);
      if (name.length < LLM_NAME_MIN) return undefined;
      if (!isPlausibleLlmName(name)) return undefined;
      return name;
    }
    case "propertyType": {
      const text = String(value).trim().slice(0, LLM_TEXT_MAX);
      if (text.length < 2) return undefined;
      const known = matchTemplateOption(text, template?.propertyTypes);
      // With a template option list, only genuine options are accepted — a
      // free-form guess never becomes the lead's property type.
      if (Array.isArray(template?.propertyTypes) && template.propertyTypes.length > 0) {
        return known || undefined;
      }
      return text;
    }
    case "purpose": {
      const text = String(value).trim().slice(0, LLM_TEXT_MAX);
      if (text.length < 2) return undefined;
      const known = matchTemplateOption(text, template?.purposes);
      if (Array.isArray(template?.purposes) && template.purposes.length > 0) {
        return known || undefined;
      }
      return text;
    }
    case "budget": {
      if (typeof value === "object") {
        // The model may echo a parsed budget object; keep only real amounts,
        // within the documented ceiling (F5 — same single source as the
        // deterministic engine's parseBudget).
        const amount = Number(value.amount ?? value.min ?? value.max);
        if (value.skipped === true) return undefined;
        if (!Number.isFinite(amount) || amount <= 0) return undefined;
        if (amount > MAX_BUDGET_AMOUNT) return undefined;
        return { ready: true, amount, min: Number(value.min) || amount, max: Number(value.max) || amount };
      }
      const budget = parseBudget(String(value));
      return budget?.ready ? budget : undefined;
    }
    case "location": {
      const text = String(value).trim().slice(0, LLM_TEXT_MAX);
      if (text.length < 2) return undefined;
      // Same filter as the deterministic engine: "مفيش ايميل" and friends are
      // never a preferred location.
      if (NON_LOCATION_PATTERN.test(text)) return undefined;
      const known = matchTemplateOption(text, template?.locations);
      if (known) return known;
      // Accept the customer's own wording (engine extractLocation fallback)
      // rather than silently dropping a real area the template doesn't list.
      return LLM_HAS_LETTER_PATTERN.test(text) ? text : undefined;
    }
    case "phone": {
      const result = validatePhone(value);
      return result.valid ? result.normalized : undefined;
    }
    case "email": {
      const text = String(value).trim();
      if (!text || text.length > LLM_EMAIL_MAX) return undefined;
      return LLM_EMAIL_PATTERN.test(text) ? text : undefined;
    }
    default:
      return undefined;
  }
}

// A merged slot counts as filled only when it carries a real value (the
// budget's explicit "skipped" marker and null placeholders are missing).
function hasMergedSlotValue(value) {
  if (value === undefined || value === null || value === "") return false;
  if (typeof value === "object") {
    if (value.skipped === true) return false;
    if (Object.prototype.hasOwnProperty.call(value, "ready")) return value.ready === true;
  }
  return true;
}

/**
 * Whether every required lead field of the resolved template is filled with a
 * real (validated) value. Used as the deterministic safety net for completion:
 * the smart path never depends on the model's `isComplete` mood alone.
 */
export function isQualificationComplete({ data, template } = {}) {
  const required =
    Array.isArray(template?.requiredLeadFields) && template.requiredLeadFields.length > 0
      ? template.requiredLeadFields
      : ["name", "propertyType", "phone"];
  const slots = data && typeof data === "object" ? data : {};
  return required.every((key) => hasMergedSlotValue(slots[key]));
}

/**
 * Merge LLM-extracted slots into the engine state with validated parsers.
 * Returns a NEW state (the input is never mutated) plus the accumulated
 * extractedData — the same shape the deterministic engine returns, so the
 * widget and the lead creation see validated values only. When new slots are
 * merged, the engine step advances to the first still-missing step (or
 * summary when the required fields are complete) so a later deterministic
 * fallback never resumes from a stale step and drops the customer's input.
 *
 * @param {object} input
 * @param {object} [input.state] - current engine state ({ step, data, extractedData })
 * @param {object} [input.extracted] - raw `extracted` object from the model JSON
 * @param {object} [input.template] - resolved template (option lists)
 * @returns {{state: object, extracted: object}} merged state + accumulated extractedData
 */
export function mergeLlmExtracted({ state, extracted, template, message, quickReply } = {}) {
  const base = state && typeof state === "object" ? state : initialWebState();
  const data = { ...(base.data && typeof base.data === "object" ? base.data : {}) };
  const extractedData = {
    ...(base.extractedData && typeof base.extractedData === "object" ? base.extractedData : {}),
  };
  const raw = extracted && typeof extracted === "object" ? extracted : {};
  let changed = false;
  for (const key of LLM_SLOT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const value = validateLlmSlotValue(key, raw[key], template);
    if (value === undefined) continue;
    data[key] = value;
    extractedData[key] = value;
    changed = true;
  }

  // Deterministic safety net for the step the customer is answering: a
  // grounded LLM reply sometimes confirms the answer and asks the next
  // question while returning `extracted: {}` (live regression: "سكني" moved
  // the chat to the phone question but the lead lost its purpose). Fill only
  // still-missing slots with the same validated parsers the rule engine uses;
  // a valid value extracted by the model always wins.
  const stepSlots = extractDeterministicStepSlots({
    state: base,
    message,
    quickReply,
    template,
  });
  for (const [key, rawValue] of Object.entries(stepSlots)) {
    if (!LLM_SLOT_KEYS.includes(key) || hasMergedSlotValue(data[key])) continue;
    const value = validateLlmSlotValue(key, rawValue, template);
    if (value === undefined) continue;
    data[key] = value;
    extractedData[key] = value;
    changed = true;
  }

  let step = base.step;
  if (changed) {
    const steps = Array.isArray(template?.steps) ? template.steps : [];
    if (isQualificationComplete({ data, template })) {
      step = "summary";
    } else if (steps.length > 0) {
      const next = steps.find((item) => item?.key && !hasMergedSlotValue(data[item.key]));
      step = next?.key || "summary";
    }
  }
  return { state: { ...base, step, data, extractedData }, extracted: extractedData };
}

/**
 * Whether a persisted session state can drive the engine. A session only
 * carries a real state once an engine turn has run; an empty session must not
 * override the state sent by the client.
 */
function hasEngineState(value) {
  return Boolean(value && typeof value === "object" && typeof value.step === "string" && value.step);
}

/**
 * Resolve the engine state for one web turn. The state sent by the client
 * wins whenever it is present (every platform widget echoes the server state
 * back, and a session is shared by everyone using the same embed clientId, so
 * a stored session must not override a state the client explicitly sent); a
 * client that sends no state resumes from the persisted session, and a
 * brand-new session starts at the template intro state.
 */
function resolveWebTurnState(session, bodyState) {
  if (bodyState && typeof bodyState === "object") return bodyState;
  if (hasEngineState(session?.state)) return session.state;
  return initialWebState();
}

/**
 * Load the web session of one client, creating it on first contact. Returns
 * null when the session can not be loaded — the turn then stays stateless
 * instead of failing the chat.
 */
async function loadWebSession(tenantId, externalUserId, nowIso) {
  try {
    const existing = await getChannelSession(tenantId, WEB_CHANNEL, externalUserId);
    if (existing) return existing;
    return await upsertChannelSession({
      tenantId,
      channel: WEB_CHANNEL,
      externalUserId,
      state: {},
      lastInboundAt: nowIso,
    });
  } catch (error) {
    logError(error);
    return null;
  }
}

/**
 * Persist one conversation row of a web turn. Persistence is best-effort: a
 * storage failure is logged and never breaks the chat reply.
 */
async function persistWebConversation({ tenantId, externalUserId, leadId, role, text, turnState }) {
  try {
    await saveConversation(leadId || null, tenantId, role, text, {
      channel: WEB_CHANNEL,
      externalUserId,
      state: turnState && typeof turnState === "object" ? turnState : {},
    });
  } catch (error) {
    logError(error);
  }
}

/**
 * Update the web session after a turn: new engine state, the lead it produced
 * (if any) and the inbound timestamp.
 */
async function updateWebSession({ tenantId, externalUserId, leadId, state, nowIso }) {
  try {
    await upsertChannelSession({
      tenantId,
      channel: WEB_CHANNEL,
      externalUserId,
      leadId: leadId || undefined,
      state,
      lastInboundAt: nowIso,
    });
  } catch (error) {
    logError(error);
  }
}

/**
 * Run the post-lead side effects of a completed web chat exactly once, the
 * same way widgetLeadHandler does: handoff, follow-ups and the tenant
 * webhook (when the tenant has one). Failures are logged and never break the
 * chat reply.
 */
async function runCompletedLeadSideEffects({ lead, tenantId, tenantConfig }) {
  try {
    await runLeadHandoff({ lead, tenantId });
    await scheduleLeadFollowups({ lead, tenantId });
    if (tenantConfig?.webhookUrl) {
      await sendLeadWebhook({
        webhookUrl: tenantConfig.webhookUrl,
        webhookSecret: tenantConfig.webhookSecret,
        event: "lead.created",
        lead,
        tenant: tenantConfig,
      });
    }
  } catch (error) {
    logError(error);
  }
  // Hot-lead portal notification: a Hot completed lead gets one notification
  // for its tenant. Its own try/catch — neither a failing side effect above
  // nor a failing notification write may break the lead flow. The mapped
  // lead carries the score as `Score` (legacy `score` accepted too).
  const score = lead?.score ?? lead?.Score;
  if (classifyScore(score) === "Hot") {
    try {
      const leadName = String(lead?.Name ?? lead?.name ?? "").trim();
      await createNotification({
        tenantId,
        type: "hot_lead",
        title: "عميل ساخن جاهز للمتابعة",
        body: leadName
          ? `العميل ${leadName} أكمل بياناته وجاهز للمتابعة.`
          : "عميل جديد أكمل بياناته وجاهز للمتابعة.",
        leadId: lead?.id ?? null,
      });
    } catch (error) {
      logError(error);
    }
  }
}

/**
 * Create the lead of a completed web chat from the extracted qualification
 * data, attach the earlier lead-less transcript rows of this user to it, and
 * return the stored lead (or null when no valid lead could be created).
 */
async function createCompletedWebLead({ tenantId, externalUserId, extracted, finalState }) {
  try {
    const data = extracted && typeof extracted === "object" ? extracted : {};
    const phone = validatePhone(data.phone);
    if (!phone.valid) return null;
    const { topic, propertyType, attributes } = normalizeLead(data);
    const scoreResult = computeLeadScore({
      budget: data.budget,
      location: data.location,
      propertyType,
      phone: phone.normalized,
      isComplete: true,
    });
    const saved = await saveLead({
      tenantId,
      name: data.name,
      propertyType,
      topicKey: topic?.key,
      topicValue: topic?.value,
      purpose: data.purpose,
      budget: data.budget,
      location: data.location,
      phone: phone.normalized,
      attributes,
      score: scoreResult.score,
      classification: scoreResult.classification,
      status: "new",
      source: WEB_CHANNEL,
      transcript: finalState && typeof finalState === "object" ? finalState : null,
    });
    const lead = saved?.lead || null;
    if (lead?.id) {
      // Linking is best-effort and must not share the saveLead failure path:
      // a transient linking error must not turn an already-saved lead into a
      // null result, which would skip the side effects, lose session.leadId
      // and let the widget submit a duplicate lead.
      try {
        await linkConversationsToLead({
          tenantId,
          channel: WEB_CHANNEL,
          externalUserId,
          leadId: lead.id,
        });
      } catch (error) {
        logError(error);
      }
    }
    return lead;
  } catch (error) {
    logError(error);
    return null;
  }
}

/**
 * Chat handler — tenant/origin authorization, server-side web persistence,
 * prompt guard, knowledge grounding, AI adapter, qualification.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function chatHandler(req, res) {
  const { message, state, quickReply } = req.body || {};
  const promptText = quickReply ? String(quickReply) : String(message || "");

  // Resolve authoritative tenant config BEFORE any knowledge/provider access
  const clientId = String(req.body?.clientId || "").trim();
  const bodyTenantId = String(req.body?.tenantId || "").trim();

  let config;
  let canonicalTenantId;
  try {
    const resolved = await resolveTenantConfig(clientId || null, bodyTenantId || null);
    config = resolved.config;
    canonicalTenantId = resolved.canonicalTenantId;
  } catch (err) {
    return res.status(err.status).json({ error: err.error });
  }

  // Origin authorization check
  const originAllowed = await checkOriginAuthorization(req, canonicalTenantId);
  if (!originAllowed) {
    return res.status(403).json({ error: "ORIGIN_FORBIDDEN" });
  }

  // Server-side persistence context (design §7.1). Only requests carrying an
  // embed clientId are keyed; a request without one stays stateless, exactly
  // as before persistence existed. The session is keyed per visitor when the
  // widget provides one, so visitors of the same tenant never share state or
  // transcripts; API clients without a visitorId keep the historical
  // clientId key (backward compatible).
  const rawVisitorId = req.body?.visitorId;
  const visitorId = typeof rawVisitorId === "string" ? rawVisitorId.trim().slice(0, 128) : "";
  const externalUserId = visitorId || clientId;
  const nowIso = new Date().toISOString();
  let session = null;
  if (clientId) {
    session = await loadWebSession(canonicalTenantId, externalUserId, nowIso);
  }
  const engineState = resolveWebTurnState(session, state);

  // Persist the inbound turn before any early reply so abandoned chats keep
  // their transcript. Saving the user row after a lead creation would cancel
  // the follow-ups scheduled for the freshly created lead.
  if (session && promptText) {
    await persistWebConversation({
      tenantId: canonicalTenantId,
      externalUserId,
      leadId: session.leadId || null,
      role: "user",
      text: promptText,
      turnState: engineState,
    });
  }

  // Human takeover (design §9.2): a paused keyed web session keeps storing
  // the inbound turn (transcript + last-activity) but the bot stays silent —
  // no engine/knowledge/provider run, no state advance, no lead creation and
  // no side effects, exactly like the channel handler. The reply is an empty
  // string with a `paused` marker so the widget renders no bot bubble.
  if (session?.botPaused) {
    await updateWebSession({
      tenantId: canonicalTenantId,
      externalUserId,
      state: session.state,
      nowIso,
    });
    // Echo the STORED session state (not the client-supplied body state
    // resolved into engineState) so the response agrees with what the server
    // keeps while the human takeover is active.
    return res.json({
      reply: "",
      quickReplies: null,
      state: session.state,
      extracted: session.state?.extractedData || {},
      isComplete: false,
      leadId: null,
      paused: true,
    });
  }

  // Prompt guard runs AFTER tenant/origin authorization
  const guard = evaluatePrompt(promptText);
  if (guard.blocked) {
    if (session) {
      await persistWebConversation({
        tenantId: canonicalTenantId,
        externalUserId,
        leadId: session.leadId || null,
        role: "assistant",
        text: INJECTION_REPLY,
        turnState: engineState,
      });
      await updateWebSession({
        tenantId: canonicalTenantId,
        externalUserId,
        leadId: session.leadId,
        state: engineState,
        nowIso,
      });
    }
    return res.json({
      reply: INJECTION_REPLY,
      quickReplies: null,
      state: engineState,
      extracted: engineState?.extractedData || {},
      isComplete: false,
    });
  }

  const template = getTemplate(config?.templateId) || getTemplate("realestate");

  // Answer catalogue questions from stored rows before calling the model. The
  // qualification state is deliberately not advanced.
  let knowledgeReply = null;
  try {
    knowledgeReply = await maybeAnswerKnowledge({ tenantId: canonicalTenantId, text: promptText });
  } catch (error) {
    logError(error);
  }
  if (knowledgeReply) {
    // A catalogue answer never advances the qualification state, but the turn
    // is persisted like any other so no chat data is lost.
    if (session) {
      await persistWebConversation({
        tenantId: canonicalTenantId,
        externalUserId,
        leadId: session.leadId || null,
        role: "assistant",
        text: knowledgeReply,
        turnState: engineState,
      });
      await updateWebSession({
        tenantId: canonicalTenantId,
        externalUserId,
        leadId: session.leadId,
        state: engineState,
        nowIso,
      });
    }
    return res.json({
      reply: knowledgeReply,
      quickReplies: null,
      state: engineState,
      extracted: engineState?.extractedData || {},
      isComplete: false,
      grounded: true,
    });
  }

  let tools;
  let executeTool;
  try {
    const knowledgeCount = await countKnowledgeFilesCached(canonicalTenantId);
    if (knowledgeCount > 0) {
      tools = [KNOWLEDGE_TOOL];
      executeTool = async (name, args) => {
        if (name !== KNOWLEDGE_TOOL.function.name) {
          return { error: "unknown_tool", name };
        }
        return executeKnowledgeTool({ tenantId: canonicalTenantId, query: args?.query });
      };
    }
  } catch (error) {
    logError(error);
  }

  // Daily usage cap (Review Focus #3/#4): once the tenant crossed
  // LLM_MAX_TOKENS/MESSAGES_PER_TENANT_PER_DAY no provider call happens for
  // the rest of the day. The cap event is recorded best-effort and the turn
  // falls through to the deterministic adapter exactly like the no-providers
  // path — the customer never sees an error. A failing cap check is logged
  // and never breaks the chat.
  let aiResult = null;
  let usageLimited = false;
  try {
    const limit = await checkRateLimit(canonicalTenantId);
    usageLimited = Boolean(limit?.limited);
    if (usageLimited) {
      try {
        await insertLLMEvent({
          tenantId: canonicalTenantId,
          eventType: "rate_limit_exceeded",
          detail: limit.reason,
        });
      } catch (error) {
        logError(error);
      }
    }
  } catch (error) {
    logError(error);
  }

  if (!usageLimited) {
    // Guardrail context for the provider path: the tenant's knowledge for
    // this turn, injected into the strict system prompt. Best-effort — a
    // failing search degrades to an empty context block (the prompt then says
    // no reference sources are available this turn — which no longer forces
    // cannotAnswer; the five-mode prompt contract handles greetings,
    // discovery, off-topic and handoff without it), never breaks the chat.
    let context = { block: "", matched: false, results: [] };
    try {
      context = await injectTenantContext({ tenantId: canonicalTenantId, query: promptText });
    } catch (error) {
      logError(error);
    }

    // Multi-turn memory: the last transcript turns of this (tenant, web,
    // visitor) key, chronological, so the model sees the recent conversation.
    // Best-effort — a failing load degrades to a stateless turn, never breaks
    // the chat. The inbound row of THIS request was persisted just above, and
    // the registry appends the current turn itself, so one trailing copy of it
    // is dropped to avoid sending the message twice.
    let history = [];
    if (session) {
      try {
        const { conversations } = await getRecentConversations({
          tenantId: canonicalTenantId,
          channel: WEB_CHANNEL,
          externalUserId,
          limit: WEB_HISTORY_TURNS,
        });
        history = (Array.isArray(conversations) ? conversations : [])
          .filter(
            (row) =>
              row &&
              (row.role === "user" || row.role === "assistant") &&
              String(row.message ?? "").trim(),
          )
          .map((row) => ({ role: row.role, content: String(row.message) }));
        if (history.length > 0) {
          const last = history[history.length - 1];
          if (last.role === "user" && last.content === promptText) history.pop();
        }
      } catch (error) {
        logError(error);
        history = [];
      }
    }

    // Try configured providers first (purpose-matched, health-filtered chain).
    // The provider path runs the guardrail prompt contract (company identity +
    // five-mode smart policy + the injected context + the known/missing
    // qualification slots); the deterministic adapter below keeps its own
    // buildSystemPrompt behaviour. The purpose is routed deterministically:
    // chat-fast for greetings/slot answers, chat-strong for comparisons,
    // financing, objections and multi-slot messages — the registry still falls
    // back across the whole healthy chain, so routing never dead-ends.
    const registry = getSharedProviderRegistry();
    const { collectedSlots, missingSlots } = describeQualificationSlots({
      state: engineState,
      template,
    });
    const purpose = selectChatPurpose({
      message: promptText,
      history,
      context,
      state: engineState,
    });
    const aiArgs = {
      message,
      quickReply,
      state: engineState,
      messages: history,
      systemPrompt: buildGuardrailSystemPrompt({
        // The tenant's real brand; the vendor placeholder (the demo tenant
        // ships as "YS AI Solutions Demo") resolves to the template's product
        // brand so buyers are never greeted with the vendor name (live defect).
        companyName: resolveChatBrandName(config, template),
        industry: config.industry || template.industry,
        contextBlock: context.block,
        state: engineState,
        collectedSlots,
        missingSlots,
        template,
      }),
      tools,
      executeTool,
    };

    aiResult = await registry.generateReplyWithProviders({
      tenantId: canonicalTenantId,
      args: aiArgs,
      checkRateLimit: (provider) => checkProviderRateLimit(provider, canonicalTenantId),
      purpose,
    });

    // Post-checks on the registry (LLM) result only — the deterministic
    // adapter path below is never gated.
    if (aiResult) {
      if (aiResult.cannotAnswer === true) {
        if (isGapWorthyQuestion({ question: promptText, intent: aiResult.intent })) {
          // The model could not answer a REAL unanswered tenant/unit/business
          // question from the tenant's context: the customer gets the
          // ask-and-learn reply and the question is recorded as a knowledge
          // gap for the team (best-effort — a failing write never breaks the
          // turn).
          aiResult.reply = ASK_AND_LEARN_REPLY;
          await recordKnowledgeGap({
            tenantId: canonicalTenantId,
            question: promptText,
            channel: WEB_CHANNEL,
            leadId: session?.leadId || null,
          });
        } else {
          // The model refused a turn that is not a real question (greeting,
          // pure thanks, meaningless ack or off-topic request): never send an
          // empty bubble and never log a knowledge gap — the deterministic
          // adapter answers instead (same args as the no-provider fallback).
          const adapter = createAiAdapter();
          aiResult = await adapter.generateReply({
            message,
            quickReply,
            state: engineState,
            systemPrompt: buildSystemPrompt(template),
            tenantConfig: config,
            template,
            tools,
            executeTool,
          });
        }
      } else {
        const verdict = evaluateGuardrails({
          reply: aiResult.reply,
          contextText: context.block,
          userText: promptText,
          knownSlotsText: renderKnownSlotsGrounding({ collectedSlots }),
        });
        if (!verdict.ok) {
          // Ungrounded / off-topic / non-Arabic output never reaches the
          // customer: the deterministic adapter answers instead (same args as
          // the no-provider fallback) and the violation is recorded
          // best-effort.
          const adapter = createAiAdapter();
          aiResult = await adapter.generateReply({
            message,
            quickReply,
            state: engineState,
            systemPrompt: buildSystemPrompt(template),
            tenantConfig: config,
            template,
            tools,
            executeTool,
          });
          await recordGuardrailViolation({
            tenantId: canonicalTenantId,
            providerName: null,
            model: null,
            violations: verdict.violations,
          });
        } else {
          // Grounded LLM reply: merge the model's extracted slots into the
          // engine state through the validated parsers, so qualification
          // progress survives across turns and the lead is created from
          // validated values only. Completion is enforced deterministically
          // from the validated required fields (name, propertyType, phone) so
          // a model that forgets isComplete never loses a qualified lead.
          const merged = mergeLlmExtracted({
            state: engineState,
            extracted: aiResult.extracted,
            template,
            message,
            quickReply,
          });
          aiResult.state = merged.state;
          aiResult.extracted = merged.extracted;
          // Summary-confirmation gate (live defect: leads were created with no
          // summary shown and no confirmation asked). The flow completes only
          // when the required data is known AND the customer just confirmed
          // the summary — the same words the deterministic engine accepts. A
          // premature model isComplete flag is demoted so no lead is ever
          // created before the customer signs off.
          const summaryConfirmed =
            merged.state.step === "done" ||
            (merged.state.step === "summary" && isConfirmationReply(promptText));
          const qualificationComplete = isQualificationComplete({
            data: merged.state.data,
            template,
          });
          if (summaryConfirmed && qualificationComplete && !aiResult.isComplete) {
            aiResult.isComplete = true;
          } else if (aiResult.isComplete && !summaryConfirmed) {
            aiResult.isComplete = false;
          }
        }
      }
    }
  }

  // Fall back to default adapter if no configured providers, all failed, or
  // the daily usage cap is hit
  if (!aiResult) {
    const adapter = createAiAdapter();
    aiResult = await adapter.generateReply({
      message,
      quickReply,
      state: engineState,
      systemPrompt: buildSystemPrompt(template),
      tenantConfig: config,
      template,
      tools,
      executeTool,
    });
  }

  // Persist the completed turn: the lead (once per session) is created before
  // the assistant row so the reply is attached to it directly, its side
  // effects run exactly once here (keyed widgets skip their own lead POST),
  // and the session stores the new engine state.
  let lead = null;
  if (session) {
    if (aiResult?.isComplete && !session.leadId) {
      lead = await createCompletedWebLead({
        tenantId: canonicalTenantId,
        externalUserId,
        extracted: aiResult?.extracted,
        finalState: aiResult?.state,
      });
      if (lead?.id) {
        await runCompletedLeadSideEffects({
          lead,
          tenantId: canonicalTenantId,
          tenantConfig: config,
        });
      }
    }
    if (aiResult?.reply) {
      await persistWebConversation({
        tenantId: canonicalTenantId,
        externalUserId,
        leadId: session.leadId || lead?.id || null,
        role: "assistant",
        text: aiResult.reply,
        turnState: aiResult?.state,
      });
    }
    await updateWebSession({
      tenantId: canonicalTenantId,
      externalUserId,
      leadId: lead?.id,
      state: aiResult?.state,
      nowIso,
    });
  }

  return res.json({
    reply: aiResult.reply,
    quickReplies: aiResult.quickReplies ?? null,
    state: aiResult.state,
    extracted: aiResult.extracted,
    isComplete: aiResult.isComplete,
    // Additive field: the lead this chat produced (or the session's existing
    // one), so keyed widgets can skip submitting a duplicate lead.
    leadId: lead?.id || session?.leadId || null,
  });
}
