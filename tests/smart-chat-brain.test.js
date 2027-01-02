// Agent A — smart AI chat brain (fix/smart-ai-chat-brain).
//
// Pins the five-mode smart policy end to end on both chat paths plus every
// deterministic helper around it:
//   1. "اهلا" (empty KB): the prompt no longer mandates cannotAnswer; a warm
//      Egyptian greeting passes all guardrails and logs no knowledge gap. A
//      misbehaving cannotAnswer on a greeting falls back to the deterministic
//      adapter (never an empty bubble, never a gap).
//   2. "تفاصيل شقق" (empty KB): a helpful discovery reply asking ONE
//      qualification question is served — NOT ASK_AND_LEARN_REPLY.
//   3. Off-topic: a smart polite refusal mentioning "موقع إلكتروني" passes
//      checkOffTopic; an actual tutorial / code snippet / joke is blocked.
//   4. "كام سعر المتر في كمبوند بلوم؟" (empty KB): cannotAnswer is allowed,
//      logs exactly one knowledge gap and replies ASK_AND_LEARN_REPLY.
//   5. Multi-turn memory: the last transcript turns of the (tenant, web,
//      visitor) key are passed to generateReplyWithProviders as messages.
//   6. selectChatPurpose: chat-fast for greetings/slot answers, chat-strong
//      for comparison/installment/multi-slot messages — and the web path
//      really passes the routed purpose to the registry.
//   7. Provider failover hygiene: HTTP 429, timeout, malformed JSON and empty
//      replies all fail over to the next provider; an all-empty chain yields
//      null (the deterministic engine takes over); plain-text content is
//      tolerated.
//   8. Grounding: hallucinated price/date/unit absent from the context block
//      stay blocked.
// Plus the unit contracts: describeQualificationSlots, mergeLlmExtracted
// (validated parsers), isGapWorthyQuestion, the engine's intro-capture
// carry-over question, and the channel mirror (a greeting-intent cannotAnswer
// keeps the rule reply and logs no gap).
//
// No network, no LLM: the shared registry and the knowledge search are
// scripted stubs; the provider failover block uses the real registry factory
// with a fake query + fake fetch.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const {
  mockGetSharedProviderRegistry,
  mockGenerateReply,
  mockSearchKnowledge,
  mockLogError,
} = vi.hoisted(() => ({
  mockGetSharedProviderRegistry: vi.fn(),
  mockGenerateReply: vi.fn(),
  mockSearchKnowledge: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock("../lib/ai/shared-registry.js", () => ({
  getSharedProviderRegistry: mockGetSharedProviderRegistry,
}));

vi.mock("../lib/ai/index.js", () => ({
  createAiAdapter: vi.fn(() => ({ generateReply: mockGenerateReply })),
}));

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

vi.mock("../lib/tenant.js", () => ({
  getTenantConfig: vi.fn(),
  getTenantConfigCached: vi.fn(),
  getTenantByClientId: vi.fn(),
  getTenantById: vi.fn(),
  getTenantBySlug: vi.fn(),
}));

// The catalogue pre-check never fires in this file: the smart-brain wiring is
// exercised on the LLM branch only.
vi.mock("../lib/knowledge/answer.js", () => ({
  KNOWLEDGE_TOOL: { function: { name: "search_knowledge" } },
  executeKnowledgeTool: vi.fn(),
  maybeAnswerKnowledge: vi.fn(async () => null),
}));

// The tenant-context search behind injectTenantContext is scripted per test.
vi.mock("../lib/knowledge/service.js", () => ({
  countKnowledgeFilesForTenant: vi.fn(async () => 0),
  searchKnowledge: mockSearchKnowledge,
}));

vi.mock("../lib/monitoring.js", () => ({
  logError: mockLogError,
}));

// Partial mock: the real conversation engine also uses findBlockedPattern /
// INJECTION_REPLY from this module.
vi.mock("../lib/prompt-guard.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, evaluatePrompt: vi.fn(() => ({ blocked: false })) };
});

vi.mock("../lib/security.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    isOriginAllowed: vi.fn(() => true),
    isOriginAllowedAsync: vi.fn(async () => true),
    isTenantOriginAllowedForClient: vi.fn(async () => false),
  };
});

import { chatHandler, isQualificationComplete, mergeLlmExtracted } from "../api/chat.js";
import { handleChannelMessage } from "../lib/conversation/handler.js";
import { getLLMResponse } from "../lib/llm/hybrid-engine.js";
import { selectChatPurpose } from "../lib/llm/purpose.js";
import { isGapWorthyQuestion } from "../lib/knowledge/gaps.js";
import {
  ASK_AND_LEARN_REPLY,
  buildGuardrailSystemPrompt,
  checkCompetitor,
  checkGrounding,
  checkOffTopic,
  checkSystemLeak,
  describeQualificationSlots,
  evaluateGuardrails,
  extractArabicNumberValues,
  renderKnownSlotsGrounding,
} from "../lib/llm/guardrails.js";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { getTemplate } from "../lib/templates/index.js";
import { createProviderRegistry } from "../lib/ai/provider-registry.js";
import { encryptSecret } from "../lib/ai/provider-secrets.js";
import {
  createKnowledgeGap,
  createNotification,
  createTenant,
  insertLLMEvent,
  listKnowledgeGaps,
  resetMockDb,
  saveConversation,
} from "./helpers/mock-db.js";
import { getTenantConfigCached, getTenantById, getTenantBySlug } from "../lib/tenant.js";

const template = getTemplate("realestate");
const TENANT_ID = "test-client";
const COMPANY = "YS Aqar";
const VISITOR = "visitor-smart-1";

// The deterministic adapter's reply — what the customer sees when an LLM
// reply is discarded or a misbehaving cannotAnswer falls back.
const DETERMINISTIC_REPLY = "الرد الحتمي من المحرك";

// Scripted model replies per mode (what a well-behaved model returns under
// the five-mode contract). Every reply is Arabic, digit-free and on-topic so
// it passes the guardrail post-checks against an empty context.
const WARM_GREETING_REPLY =
  "أهلاً بيك! 👋 معاك المساعد العقاري من YS Aqar. تحت أمرك — بتدور على شقة ولا فيلا؟";
const DISCOVERY_REPLY =
  "تمام، أقدر أساعدك تلاقي العقار المناسب ليك. قولي المنطقة اللي بتدور فيها أو الميزانية المناسبة لك؟";
const SMART_OFF_TOPIC_REFUSAL =
  "معلش، عمل المواقع الإلكترونية مش تخصصي — أنا هنا أساعدك في العقارات مع YS Aqar. تحب تدور على شقة في منطقة معينة؟";

function withEmptyContext() {
  mockSearchKnowledge.mockResolvedValue({ results: [], files: [], matched: false });
}

function registryStub({ chain, reply = null } = {}) {
  return {
    selectProviderChain: vi
      .fn()
      .mockResolvedValue(chain ?? [{ id: "p1", name: "provider-1", purpose: "chat-fast" }]),
    generateReplyWithProviders: vi.fn().mockResolvedValue(reply),
  };
}

function webRequest(message, extra = {}) {
  return {
    body: {
      message,
      state: { step: "intro", data: {}, extractedData: {} },
      clientId: TENANT_ID,
      visitorId: VISITOR,
      ...extra,
    },
    headers: { origin: "https://platform.example.com" },
  };
}

function makeWebRes() {
  const json = vi.fn();
  return { json, status: vi.fn(() => ({ json })), jsonCalls: json };
}

function mockWebTenant() {
  const tenant = {
    id: TENANT_ID,
    name: COMPANY,
    slug: TENANT_ID,
    status: "active",
    subscription: "trial",
    templateId: "realestate",
    industry: "real-estate",
    config: {},
    allowed_origins: [],
  };
  getTenantById.mockResolvedValue(tenant);
  getTenantBySlug.mockResolvedValue(tenant);
  getTenantConfigCached.mockResolvedValue({
    clientId: TENANT_ID,
    tenantId: TENANT_ID,
    name: COMPANY,
    greeting: "",
    status: "active",
    subscription: "trial",
    templateId: "realestate",
    industry: "real-estate",
  });
}

beforeEach(() => {
  resetMockDb();
  mockWebTenant();
  withEmptyContext();
  mockGetSharedProviderRegistry.mockReturnValue(registryStub({ reply: null }));
  mockGenerateReply.mockResolvedValue({
    reply: DETERMINISTIC_REPLY,
    quickReplies: null,
    state: { step: "name", data: {}, extractedData: {} },
    extracted: {},
    isComplete: false,
  });
});

// ---- 1+2: the live bug — greetings and discovery on an empty KB -----------

describe("web path — greeting and discovery on an empty KB (the live bug)", () => {
  it('"اهلا" — the prompt keeps the no-context marker but drops the cannotAnswer mandate', async () => {
    const stub = registryStub({
      reply: { reply: WARM_GREETING_REPLY, extracted: {}, quickReplies: [], state: null, isComplete: false, cannotAnswer: false },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest("اهلا"), res);

    const call = stub.generateReplyWithProviders.mock.calls[0][0];
    const prompt = call.args.systemPrompt;
    // The factual marker stays (honesty about missing reference sources)…
    expect(prompt).toContain("مفيش أي سياق متاح");
    // …but the catastrophic mandate is gone, and the five modes are spelled
    // out with cannotAnswer explicitly forbidden for greetings.
    expect(prompt).not.toContain("الإجابة الوحيدة الممكنة والصادقة هي");
    expect(prompt).toContain("ممنوع ترجع بـ cannotAnswer: true في التحية أبداً");
    expect(prompt).toContain("ممنوع ترجع بـ cannotAnswer: true في الاكتشاف أبداً");
    expect(prompt).toContain("تحية / كلام عام");
    expect(prompt).toContain("اكتشاف وتأهيل عام");
    expect(prompt).toContain("طلب خارج الموضوع");
    expect(prompt).toContain("تحويل / حجز / بيانات تواصل");
    // The company identity and the five-mode JSON contract survive.
    expect(prompt).toContain(COMPANY);
    expect(prompt).toContain("greeting|discovery|knowledge_qa|off_topic|handoff|qualification");
  });

  it('"اهلا" — a warm Egyptian greeting is served verbatim with no knowledge gap', async () => {
    const stub = registryStub({
      reply: { reply: WARM_GREETING_REPLY, extracted: {}, quickReplies: [], state: null, isComplete: false, cannotAnswer: false },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest("اهلا"), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: WARM_GREETING_REPLY }));
    // No fallback, no violation, no gap — the greeting flows like a human reply.
    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();
    expect(createKnowledgeGap).not.toHaveBeenCalled();
  });

  it('"اهلا" — a misbehaving cannotAnswer falls back to the deterministic adapter (no empty bubble, no gap)', async () => {
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({ reply: { reply: "", extracted: {}, quickReplies: [], state: null, isComplete: false, cannotAnswer: true } }),
    );

    const res = makeWebRes();
    await chatHandler(webRequest("اهلا"), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: DETERMINISTIC_REPLY }));
    expect(res.json).not.toHaveBeenCalledWith(expect.objectContaining({ reply: ASK_AND_LEARN_REPLY }));
    expect(mockGenerateReply).toHaveBeenCalledTimes(1);
    // A greeting is never a knowledge gap.
    expect(createKnowledgeGap).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('"تفاصيل شقق" — a discovery reply asking one qualification question is served, NOT ask-and-learn', async () => {
    const stub = registryStub({
      reply: { reply: DISCOVERY_REPLY, extracted: {}, quickReplies: [], state: null, isComplete: false, cannotAnswer: false },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest("تفاصيل شقق"), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: DISCOVERY_REPLY }));
    const payload = res.json.mock.calls[0][0];
    expect(payload.reply).not.toBe(ASK_AND_LEARN_REPLY);
    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(createKnowledgeGap).not.toHaveBeenCalled();

    // The discovery turn asks exactly one qualification question.
    const questions = (DISCOVERY_REPLY.match(/[؟?]/g) || []).length;
    expect(questions).toBe(1);
  });
});

// ---- 3: off-topic false positives ------------------------------------------

describe("checkOffTopic — smart refusals pass, real off-topic output is blocked", () => {
  it("passes a smart polite refusal that mentions موقع إلكتروني", () => {
    expect(checkOffTopic(SMART_OFF_TOPIC_REFUSAL).ok).toBe(true);
    // The prompt's own literal refusal phrase is also a pass.
    expect(checkOffTopic(`أنا هنا أساعدك في عقارات ${COMPANY} فقط`).ok).toBe(true);
    // Other refusal framings pass too.
    expect(checkOffTopic("طلبك خارج نطاق شغلي — تحت أمرك في أي حاجة عقارية").ok).toBe(true);
    expect(checkOffTopic("الموضوع ده خارج تخصصي، لكن أقدر أساعدك في اختيار عقار مناسب").ok).toBe(true);
  });

  it("blocks an actual website-building tutorial", () => {
    const tutorial =
      "عشان تعمل موقع الكتروني: ١. اشترِ دومين ٢. استضيف الملفات ٣. استخدم HTML و CSS عشان تنسق الصفحة";
    const result = checkOffTopic(tutorial);
    expect(result.ok).toBe(false);
    expect(result.violations[0].type).toBe("off_topic");
  });

  it("blocks an actual code snippet", () => {
    const result = checkOffTopic("```python\nprint('اهلا بيك')\n```");
    expect(result.ok).toBe(false);
    expect(result.violations[0].type).toBe("off_topic");
  });

  it("blocks a joke", () => {
    const result = checkOffTopic("أنا هحكي لك نكتة: مرة دخل ضابط من غير إجازة…");
    expect(result.ok).toBe(false);
    expect(result.violations[0].type).toBe("off_topic");
  });

  it("still blocks the classic 'اعملي موقع' compliance reply", () => {
    const result = checkOffTopic("تمام، اعملي موقع ليك");
    expect(result.ok).toBe(false);
  });
});

// ---- 4: the ONLY mode allowed to say cannotAnswer ---------------------------

describe("web path — a specific unanswered factual question", () => {
  const FACTUAL_QUESTION = "كام سعر المتر في كمبوند بلوم؟";

  it("cannotAnswer becomes ASK_AND_LEARN_REPLY + exactly one gap + one notification", async () => {
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({ reply: { reply: "", extracted: {}, quickReplies: [], state: null, isComplete: false, cannotAnswer: true } }),
    );

    const res = makeWebRes();
    await chatHandler(webRequest(FACTUAL_QUESTION), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: ASK_AND_LEARN_REPLY }));

    expect(createKnowledgeGap).toHaveBeenCalledTimes(1);
    expect(createKnowledgeGap).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT_ID,
        question: FACTUAL_QUESTION,
        channel: "web",
        leadId: null,
      }),
    );
    expect(createNotification).toHaveBeenCalledTimes(1);

    const gaps = await listKnowledgeGaps({ tenantId: TENANT_ID });
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ status: "open", channel: "web", question: FACTUAL_QUESTION });
  });

  it("a grounded factual answer from the context block is served verbatim", async () => {
    mockSearchKnowledge.mockResolvedValue({
      results: [{ type: "row", data: { question: "كام سعر المتر في كمبوند بلوم؟", answer: "سعر المتر يبدأ من 45000 جنيه" } }],
      files: [{ name: "أسئلة.yaml" }],
      matched: true,
    });
    const grounded = "سعر المتر في كمبوند بلوم يبدأ من 45000 جنيه حسب آخر تحديث";
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({ reply: { reply: grounded, extracted: {}, quickReplies: [], state: null, isComplete: false, cannotAnswer: false } }),
    );

    const res = makeWebRes();
    await chatHandler(webRequest(FACTUAL_QUESTION), res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: grounded }));
    expect(createKnowledgeGap).not.toHaveBeenCalled();
  });
});

// ---- 5: multi-turn memory ----------------------------------------------------

describe("web path — multi-turn history reaches the provider", () => {
  it("passes the last transcript turns of the (tenant, web, visitor) key as messages", async () => {
    await createTenant({ id: TENANT_ID, name: COMPANY, slug: TENANT_ID });
    await saveConversation(null, TENANT_ID, "user", "مرحبا", { channel: "web", externalUserId: VISITOR });
    await saveConversation(null, TENANT_ID, "assistant", "أهلاً بيك، تحت أمرك", { channel: "web", externalUserId: VISITOR });
    await saveConversation(null, TENANT_ID, "user", "عايز شقة", { channel: "web", externalUserId: VISITOR });

    const stub = registryStub({
      reply: { reply: WARM_GREETING_REPLY, extracted: {}, quickReplies: [], state: null, isComplete: false, cannotAnswer: false },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest("اهلا"), res);

    const call = stub.generateReplyWithProviders.mock.calls[0][0];
    // Chronological prior turns only: the inbound "اهلا" row (persisted before
    // the provider call) is NOT duplicated — the registry appends it itself.
    expect(call.args.messages).toEqual([
      { role: "user", content: "مرحبا" },
      { role: "assistant", content: "أهلاً بيك، تحت أمرك" },
      { role: "user", content: "عايز شقة" },
    ]);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: WARM_GREETING_REPLY }));
  });

  it("stays stateless (no messages) when the request carries no clientId", async () => {
    const stub = registryStub({
      reply: { reply: WARM_GREETING_REPLY, extracted: {}, quickReplies: [], state: null, isComplete: false, cannotAnswer: false },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const req = webRequest("اهلا");
    delete req.body.clientId;
    delete req.body.visitorId;
    const res = makeWebRes();
    await chatHandler(req, res);

    const call = stub.generateReplyWithProviders.mock.calls[0][0];
    expect(call.args.messages).toEqual([]);
  });
});

// ---- 6: deterministic purpose routing ----------------------------------------

describe("selectChatPurpose — chat-fast vs chat-strong", () => {
  it("routes greetings and short slot answers to chat-fast", () => {
    expect(selectChatPurpose({ message: "اهلا" })).toBe("chat-fast");
    expect(selectChatPurpose({ message: "السلام عليكم" })).toBe("chat-fast");
    expect(selectChatPurpose({ message: "شقة" })).toBe("chat-fast");
    expect(selectChatPurpose({ message: "تمام" })).toBe("chat-fast");
    expect(selectChatPurpose({ message: "من 3 لـ 6 مليون" })).toBe("chat-fast");
  });

  it("routes comparisons, installments and multi-slot messages to chat-strong", () => {
    expect(
      selectChatPurpose({
        message: "ايه الفرق بين التجمع الخامس والشيخ زايد للاستثمار بميزانية 6 مليون؟",
      }),
    ).toBe("chat-strong");
    expect(selectChatPurpose({ message: "ممكن أقسط على 3 سنين؟ المقدم كام؟" })).toBe("chat-strong");
    expect(selectChatPurpose({ message: "عايز تمويل بنكي لشقة في التجمع" })).toBe("chat-strong");
    expect(selectChatPurpose({ message: "السعر غالي شوية، فيه خصم؟" })).toBe("chat-strong");
    // Multi-slot statement (property type + location + budget).
    expect(selectChatPurpose({ message: "عايز شقة في التجمع الخامس بميزانية 6 مليون" })).toBe("chat-strong");
    // Multi-part question.
    expect(selectChatPurpose({ message: "الوحدات كام؟ والميعاد إمتى؟" })).toBe("chat-strong");
  });

  it("routes a follow-up question on rich history to chat-strong", () => {
    const history = [
      { role: "user", content: "مرحبا" },
      { role: "assistant", content: "أهلاً" },
      { role: "user", content: "عايز شقة" },
      { role: "assistant", content: "تمام" },
    ];
    expect(selectChatPurpose({ message: "طيب هو ده اللي نتفق عليه؟", history })).toBe("chat-strong");
    // …but a bare short answer on the same history stays fast.
    expect(selectChatPurpose({ message: "تمام", history })).toBe("chat-fast");
  });

  it("is deterministic — the same input always yields the same purpose", () => {
    const input = { message: "عايز أعرف التفاصيل", history: [], context: { matched: false }, state: {} };
    expect(selectChatPurpose(input)).toBe(selectChatPurpose(input));
  });
});

describe("web path — the routed purpose reaches the registry", () => {
  it('passes purpose "chat-fast" for a greeting and "chat-strong" for a comparison', async () => {
    const stub = registryStub({
      reply: { reply: WARM_GREETING_REPLY, extracted: {}, quickReplies: [], state: null, isComplete: false, cannotAnswer: false },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    await chatHandler(webRequest("اهلا"), makeWebRes());
    expect(stub.generateReplyWithProviders.mock.calls[0][0].purpose).toBe("chat-fast");

    const comparisonStub = registryStub({
      reply: {
        reply: "مقارنة التجمع والشيخ زايد بتختلف حسب الهدف — تحب مقارنة استثماري ولا سكني؟",
        extracted: {},
        quickReplies: [],
        state: null,
        isComplete: false,
        cannotAnswer: false,
      },
    });
    mockGetSharedProviderRegistry.mockReturnValue(comparisonStub);
    await chatHandler(
      webRequest("ايه الفرق بين التجمع الخامس والشيخ زايد للاستثمار بميزانية 6 مليون؟"),
      makeWebRes(),
    );
    expect(comparisonStub.generateReplyWithProviders.mock.calls[0][0].purpose).toBe("chat-strong");
  });
});

// ---- 7: provider failover & model-chain hygiene (real registry factory) ------

describe("provider-registry failover hygiene (Agent A)", () => {
  const ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  let encryptedKey;
  let rows;
  let recordEvent;
  let registry;
  let mockFetchImpl;

  const makeRow = (overrides = {}) => ({
    id: "prov-a",
    tenant_id: "tenant-1",
    name: "provider-a",
    base_url: "https://api.provider-a.com",
    model: "gpt-4o-mini",
    enabled: true,
    priority: 10,
    rate_limit_rpm: 60,
    rate_limit_tpm: 100000,
    monthly_budget_usd: 0,
    api_key_encrypted: encryptedKey,
    preset: "custom",
    purpose: "chat-fast",
    status: "healthy",
    last_error: null,
    consecutive_failures: 0,
    last_checked_at: null,
    cooldown_until: null,
    ...overrides,
  });

  function fakeQuery(sql, params) {
    const s = String(sql || "").toLowerCase();
    if (s.startsWith("update ai_providers")) {
      const row = rows.find((r) => r.id === params[0]);
      if (!row) return { rows: [] };
      const setClause = s.slice(s.indexOf("set ") + 4, s.indexOf(" where"));
      const columns = setClause.split(",").map((part) => part.trim().split("=")[0].trim());
      const values = params.slice(1);
      columns.forEach((col, i) => {
        if (i < values.length) row[col] = values[i];
      });
      return { rows: [row] };
    }
    if (s.includes("where tenant_id = $1 and enabled = true")) {
      return { rows: rows.filter((r) => r.tenant_id === params[0] && r.enabled !== false) };
    }
    if (s.includes("tenant_id = '' and enabled = true")) {
      return { rows: rows.filter((r) => r.tenant_id === "" && r.enabled !== false) };
    }
    if (s.includes("where id = $1")) {
      return { rows: rows.filter((r) => r.id === params[0]) };
    }
    return { rows: [] };
  }

  const allowRateLimit = () => vi.fn().mockResolvedValue({ allowed: true });
  const okJson = (content) => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content } }] }),
  });

  beforeEach(() => {
    process.env.AI_PROVIDER_ENCRYPTION_KEY = ENCRYPTION_KEY;
    encryptedKey = encryptSecret("sk-test-smart-brain");
    rows = [];
    recordEvent = vi.fn().mockResolvedValue(null);
    mockFetchImpl = vi.fn();
    registry = createProviderRegistry({
      query: vi.fn(fakeQuery),
      validateBaseUrl: async () => true,
      fetchImpl: mockFetchImpl,
      recordEvent,
    });
  });

  afterEach(() => {
    delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
    vi.restoreAllMocks();
  });

  it("fails over from HTTP 429 to the next healthy provider", async () => {
    rows.push(
      makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com", priority: 10 }),
      makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com", priority: 20 }),
    );
    mockFetchImpl.mockImplementation(async (url) => {
      if (url.includes("api.provider-a.com")) return { ok: false, status: 429 };
      return okJson('{"reply":"من المزود التاني","isComplete":false}');
    });

    const result = await registry.generateReplyWithProviders({
      tenantId: "tenant-1",
      args: { message: "اهلا" },
      checkRateLimit: allowRateLimit(),
    });

    expect(result?.reply).toBe("من المزود التاني");
    expect(rows.find((r) => r.id === "prov-a").last_error).toBe("HTTP 429");
    expect(rows.find((r) => r.id === "prov-b").status).toBe("healthy");
    expect(recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "provider_failure", providerId: "prov-a", detail: "HTTP 429" }),
    );
  });

  it("fails over from a thrown timeout error to the next provider", async () => {
    rows.push(
      makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com", priority: 10 }),
      makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com", priority: 20 }),
    );
    mockFetchImpl
      .mockRejectedValueOnce(Object.assign(new Error("timeout of 60000ms exceeded"), { name: "TimeoutError" }))
      .mockResolvedValueOnce(okJson('{"reply":"من المزود التاني بعد المهلة","isComplete":false}'));

    const result = await registry.generateReplyWithProviders({
      tenantId: "tenant-1",
      args: { message: "اهلا" },
      checkRateLimit: allowRateLimit(),
    });

    expect(result?.reply).toBe("من المزود التاني بعد المهلة");
    expect(rows.find((r) => r.id === "prov-a").last_error).toBe("Connection failed");
  });

  it("fails over from malformed JSON and records it", async () => {
    rows.push(
      makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com", priority: 10 }),
      makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com", priority: 20 }),
    );
    mockFetchImpl.mockImplementation(async (url) => {
      if (url.includes("api.provider-a.com")) return okJson('{"reply": "broken JSON, no closing brace"');
      return okJson('{"reply":"سليم من المزود التاني","isComplete":false}');
    });

    const result = await registry.generateReplyWithProviders({
      tenantId: "tenant-1",
      args: { message: "اهلا" },
      checkRateLimit: allowRateLimit(),
    });

    expect(result?.reply).toBe("سليم من المزود التاني");
    expect(rows.find((r) => r.id === "prov-a").last_error).toBe("Malformed JSON reply");
    expect(recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "provider_failure", providerId: "prov-a", detail: "Malformed JSON reply" }),
    );
  });

  it("never sends an empty bubble: an empty reply fails over to the next provider", async () => {
    rows.push(
      makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com", priority: 10 }),
      makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com", priority: 20 }),
    );
    mockFetchImpl.mockImplementation(async (url) => {
      if (url.includes("api.provider-a.com")) return okJson('{"reply":"   ","isComplete":false}');
      return okJson('{"reply":"رد حقيقي من التاني","isComplete":false}');
    });

    const result = await registry.generateReplyWithProviders({
      tenantId: "tenant-1",
      args: { message: "اهلا" },
      checkRateLimit: allowRateLimit(),
    });

    expect(result?.reply).toBe("رد حقيقي من التاني");
    expect(rows.find((r) => r.id === "prov-a").last_error).toBe("Empty provider reply");
  });

  it("returns null when every provider replies empty (the deterministic engine takes over)", async () => {
    rows.push(
      makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com", priority: 10 }),
      makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com", priority: 20 }),
    );
    mockFetchImpl.mockResolvedValue(okJson('{"reply":"","isComplete":false}'));

    const result = await registry.generateReplyWithProviders({
      tenantId: "tenant-1",
      args: { message: "اهلا" },
      checkRateLimit: allowRateLimit(),
    });

    expect(result).toBeNull();
    expect(recordEvent).toHaveBeenCalledTimes(2);
    expect(recordEvent.mock.calls.every((c) => c[0].detail === "Empty provider reply")).toBe(true);
  });

  it("tolerates plain-text (non-JSON) provider content as a plain reply", async () => {
    rows.push(makeRow({ id: "prov-a", base_url: "https://api.provider-a.com" }));
    mockFetchImpl.mockResolvedValue(okJson("رد نص عادي من المزود"));

    const result = await registry.generateReplyWithProviders({
      tenantId: "tenant-1",
      args: { message: "اهلا" },
      checkRateLimit: allowRateLimit(),
    });

    expect(result?.reply).toBe("رد نص عادي من المزود");
  });

  it("surfaces a model-declared intent for the gap guard without requiring it", async () => {
    rows.push(makeRow({ id: "prov-a", base_url: "https://api.provider-a.com" }));
    mockFetchImpl.mockResolvedValue(
      okJson('{"reply":"","cannotAnswer":true,"intent":"knowledge_qa"}'),
    );

    const result = await registry.generateReplyWithProviders({
      tenantId: "tenant-1",
      args: { message: "كام سعر المتر؟" },
      checkRateLimit: allowRateLimit(),
    });

    expect(result?.cannotAnswer).toBe(true);
    expect(result?.intent).toBe("knowledge_qa");
  });
});

// ---- 8: grounding — hallucinations stay blocked -------------------------------

describe("guardrail grounding — hallucinated facts are blocked", () => {
  const CONTEXT = "مفيش بيانات أسعار";

  it("blocks a hallucinated price not in the context", () => {
    const verdict = evaluateGuardrails({ reply: "السعر 5,500,000 جنيه", contextText: CONTEXT });
    expect(verdict.ok).toBe(false);
    expect(verdict.violations).toContainEqual({ type: "number", value: "5500000" });
  });

  it("blocks a hallucinated date not in the context", () => {
    const verdict = evaluateGuardrails({ reply: "ميعاد الاستلام 2028-06-01", contextText: CONTEXT });
    expect(verdict.ok).toBe(false);
    expect(verdict.violations).toContainEqual({ type: "date", value: "2028-06-01" });
  });

  it("blocks a hallucinated unit id not in the context", () => {
    const verdict = evaluateGuardrails({ reply: "الوحدة AB متاحة دلوقتي", contextText: CONTEXT });
    expect(verdict.ok).toBe(false);
    expect(verdict.violations.some((v) => v.type === "unit")).toBe(true);
  });

  it("still passes a reply with nothing citable (greeting-style, empty context)", () => {
    expect(evaluateGuardrails({ reply: "أهلاً بيك، تحت أمرك", contextText: "" }).ok).toBe(true);
  });
});

// ---- unit contracts: slots, merge, gap guard ----------------------------------

describe("describeQualificationSlots", () => {
  it("collects stated slots and lists the missing ones", () => {
    const state = {
      step: "budget",
      data: { name: "أحمد", propertyType: "شقة" },
      extractedData: { name: "أحمد", propertyType: "شقة" },
    };
    const { collectedSlots, missingSlots } = describeQualificationSlots({ state, template });
    expect(collectedSlots.name).toBe("أحمد");
    expect(collectedSlots.propertyType).toBe("شقة");
    expect(missingSlots).toEqual(["purpose", "budget", "location", "phone", "email"]);
  });

  it("treats skipped budgets and failed-choice nulls as missing", () => {
    const state = {
      step: "phone",
      data: { propertyType: null, budget: { ready: false, amount: null, min: null, max: null, skipped: true } },
      extractedData: { propertyType: null, budget: { ready: false, skipped: true } },
    };
    const { collectedSlots, missingSlots } = describeQualificationSlots({ state, template });
    expect(collectedSlots.propertyType).toBeUndefined();
    expect(collectedSlots.budget).toBeUndefined();
    expect(missingSlots).toContain("propertyType");
    expect(missingSlots).toContain("budget");
  });

  it("renders into the prompt: known labels + missing labels + capabilities", () => {
    const state = { step: "name", data: { name: "أحمد" }, extractedData: { name: "أحمد" } };
    const prompt = buildGuardrailSystemPrompt({
      companyName: COMPANY,
      contextBlock: "",
      state,
      template,
    });
    expect(prompt).toContain("الاسم: أحمد");
    // Missing qualification labels render too (purpose/budget/location/…).
    expect(prompt).toContain("الغرض");
    expect(prompt).toContain("الموبايل");
    expect(prompt).toContain("أنواع العقارات مثل");
  });

  it("carries the explicit extracted slot keys and the isComplete contract", () => {
    const prompt = buildGuardrailSystemPrompt({
      companyName: COMPANY,
      contextBlock: "",
      state: { step: "intro", data: {}, extractedData: {} },
      template,
    });
    // Live regression: the generic `extracted: { ... }` schema let the model
    // invent/omit keys, so purpose and phone silently never merged.
    for (const key of ["name", "propertyType", "purpose", "budget", "location", "phone", "email"]) {
      expect(prompt).toContain(`"${key}": null`);
    }
    expect(prompt).toContain("isComplete: true");
    expect(prompt).toContain("الاسم، نوع العقار، الموبايل");
  });
});

describe("mergeLlmExtracted — validated parsers only", () => {
  it("merges valid slots and rejects invalid ones", () => {
    const state = { step: "intro", data: {}, extractedData: {} };
    const { state: merged, extracted } = mergeLlmExtracted({
      state,
      extracted: {
        name: "أحمد عبد الرحمن",
        phone: "01001234567",
        budget: "6 مليون",
        location: "مفيش ايميل", // NON_LOCATION_PATTERN → rejected
        propertyType: "شقة",
        email: "ahmed@example.com",
        evil: "x", // unknown key → ignored
      },
      template,
    });
    expect(merged.data.name).toBe("أحمد عبد الرحمن");
    expect(merged.data.phone).toBe("01001234567");
    expect(merged.data.budget).toMatchObject({ ready: true, amount: 6000000 });
    expect(merged.data.location).toBeUndefined();
    expect(merged.data.propertyType).toBe("شقة");
    expect(merged.data.email).toBe("ahmed@example.com");
    expect(merged.data.evil).toBeUndefined();
    // The accumulated extractedData carries the validated values.
    expect(extracted.name).toBe("أحمد عبد الرحمن");
    expect(extracted.phone).toBe("01001234567");
  });

  it("rejects invalid phones, budgets and non-option property types", () => {
    const { state } = mergeLlmExtracted({
      state: { step: "intro", data: {}, extractedData: {} },
      extracted: { phone: "12345", budget: "كتير", propertyType: "قصر" },
      template,
    });
    expect(state.data.phone).toBeUndefined();
    expect(state.data.budget).toBeUndefined();
    expect(state.data.propertyType).toBeUndefined();
  });

  it("normalizes a valid phone with formatting and keeps known locations canonical", () => {
    const { state } = mergeLlmExtracted({
      state: { step: "intro", data: {}, extractedData: {} },
      extracted: { phone: "+20 100 123 4567", location: "التجمع الخامس" },
      template,
    });
    expect(state.data.phone).toBe("01001234567");
    expect(state.data.location).toBe("التجمع الخامس");
  });

  it("never mutates the input state", () => {
    const state = { step: "intro", data: { name: "قديمة" }, extractedData: { name: "قديمة" } };
    const snapshot = JSON.parse(JSON.stringify(state));
    mergeLlmExtracted({ state, extracted: { name: "جديدة" }, template });
    expect(state).toEqual(snapshot);
  });

  it("rejects over-ceiling budgets (F5) in both string and object form", () => {
    const { state: fromString } = mergeLlmExtracted({
      state: { step: "intro", data: {}, extractedData: {} },
      extracted: { budget: "عشرة مليار جنيه" },
      template,
    });
    expect(fromString.data.budget).toBeUndefined();

    const { state: fromObject } = mergeLlmExtracted({
      state: { step: "intro", data: {}, extractedData: {} },
      extracted: { budget: { ready: true, amount: 10_000_000_000 } },
      template,
    });
    expect(fromObject.data.budget).toBeUndefined();

    // At/below the ceiling stays accepted.
    const { state: within } = mergeLlmExtracted({
      state: { step: "intro", data: {}, extractedData: {} },
      extracted: { budget: { ready: true, amount: 500_000_000 } },
      template,
    });
    expect(within.data.budget).toMatchObject({ ready: true, amount: 500_000_000 });
  });

  it("advances the engine step past merged slots and lands on summary when required fields are complete", () => {
    const afterName = mergeLlmExtracted({
      state: { step: "name", data: {}, extractedData: {} },
      extracted: { name: "أحمد", purpose: "سكني" },
      template,
    });
    // propertyType is the first still-missing template step — never the stale "name".
    expect(afterName.state.step).toBe("propertyType");
    expect(isQualificationComplete({ data: afterName.state.data, template })).toBe(false);

    const complete = mergeLlmExtracted({
      state: {
        step: "name",
        data: { name: "أحمد", propertyType: "شقة" },
        extractedData: { name: "أحمد", propertyType: "شقة" },
      },
      extracted: { phone: "01001234567" },
      template,
    });
    expect(isQualificationComplete({ data: complete.state.data, template })).toBe(true);
    expect(complete.state.step).toBe("summary");
  });

  it("fills a missing current-step slot deterministically when the model extracted nothing", () => {
    const baseState = {
      step: "purpose",
      data: {
        name: "أحمد",
        propertyType: "شقة",
        budget: { ready: true, amount: 6000000 },
        location: "التجمع الخامس",
      },
      extractedData: {
        name: "أحمد",
        propertyType: "شقة",
        budget: { ready: true, amount: 6000000 },
        location: "التجمع الخامس",
      },
    };
    // Live regression: the model confirmed "سكني" and asked for the phone
    // while returning extracted:{} — the lead lost its purpose.
    const merged = mergeLlmExtracted({
      state: baseState,
      extracted: {},
      template,
      message: "سكني",
    });
    expect(merged.state.data.purpose).toBe("سكني");
    expect(merged.extracted.purpose).toBe("سكني");
    expect(merged.state.step).toBe("phone");

    // A valid model-extracted value still wins over the deterministic parser.
    const explicit = mergeLlmExtracted({
      state: baseState,
      extracted: { purpose: "استثماري" },
      template,
      message: "سكني",
    });
    expect(explicit.state.data.purpose).toBe("استثماري");

    // The name step stays model-driven: a bare name reply is ambiguous.
    const nameStep = mergeLlmExtracted({
      state: { step: "name", data: {}, extractedData: {} },
      extracted: {},
      template,
      message: "أحمد",
    });
    expect(nameStep.state.data.name).toBeUndefined();
    expect(nameStep.state.step).toBe("name");
  });

  it("isQualificationComplete requires the template's required lead fields to be real values", () => {
    expect(
      isQualificationComplete({
        data: { name: "أحمد", propertyType: "شقة", budget: { skipped: true, ready: false } },
        template,
      }),
    ).toBe(false);
    expect(
      isQualificationComplete({
        data: { name: "أحمد", propertyType: "شقة", phone: "01001234567" },
        template,
      }),
    ).toBe(true);
  });
});

describe("web path — live LLM merge + completion safety net", () => {
  it("serves a reply echoing the customer's phone, merges it, and completes even when the model returns isComplete:false", async () => {
    const reply = "تمام يا أحمد، سجلت رقمك 01001234567 — فريق المبيعات هيتواصل معاك.";
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({
        reply: {
          reply,
          extracted: { phone: "01001234567" },
          quickReplies: [],
          state: null,
          isComplete: false,
          cannotAnswer: false,
        },
      }),
    );
    const res = makeWebRes();
    await chatHandler(
      webRequest("01001234567", {
        state: {
          step: "purpose",
          data: {
            name: "أحمد",
            propertyType: "شقة",
            purpose: "سكني",
            budget: { ready: true, amount: 6000000 },
            location: "التجمع الخامس",
          },
          extractedData: {
            name: "أحمد",
            propertyType: "شقة",
            purpose: "سكني",
            budget: { ready: true, amount: 6000000 },
            location: "التجمع الخامس",
          },
        },
      }),
      res,
    );

    const payload = res.json.mock.calls[0][0];
    expect(payload.reply).toBe(reply);
    expect(payload.extracted.phone).toBe("01001234567");
    expect(payload.state.data.phone).toBe("01001234567");
    // The phone completes the DATA, not the flow: the summary must be shown
    // and confirmed by the customer before the lead is created (live defect:
    // leads were created with no summary/confirmation step at all).
    expect(payload.state.step).toBe("summary");
    expect(payload.isComplete).toBe(false);
    expect(payload.leadId).toBeNull();
    // The live LLM reply was served, not swapped for the deterministic fallback.
    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });

  it("creates the lead only after the customer confirms the summary (model forgot isComplete)", async () => {
    const reply = "تمام يا أحمد، بياناتك اتسجلت وهيتواصل معاك فريق المبيعات في أقرب وقت.";
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({
        reply: {
          reply,
          extracted: {},
          quickReplies: [],
          state: null,
          isComplete: false,
          cannotAnswer: false,
        },
      }),
    );
    const summaryState = {
      step: "summary",
      data: {
        name: "أحمد",
        propertyType: "شقة",
        purpose: "سكني",
        budget: { ready: true, amount: 6000000 },
        location: "التجمع الخامس",
        phone: "01001234567",
      },
      extractedData: {
        name: "أحمد",
        propertyType: "شقة",
        purpose: "سكني",
        budget: { ready: true, amount: 6000000 },
        location: "التجمع الخامس",
        phone: "01001234567",
      },
    };
    const res = makeWebRes();
    await chatHandler(webRequest("أيوه", { state: summaryState }), res);

    const payload = res.json.mock.calls[0][0];
    expect(payload.reply).toBe(reply);
    expect(payload.isComplete).toBe(true);
    expect(payload.leadId).toBeTruthy();
    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });

  it("keeps the LLM reply when it confirms a budget the customer just stated", async () => {
    const reply = "تمام، سجلت ميزانيتك 6 مليون — تحب نكمل على منطقة معينة؟";
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({
        reply: {
          reply,
          extracted: { budget: "6 مليون" },
          quickReplies: [],
          state: null,
          isComplete: false,
          cannotAnswer: false,
        },
      }),
    );
    const res = makeWebRes();
    await chatHandler(webRequest("ميزانيتي 6 مليون"), res);

    const payload = res.json.mock.calls[0][0];
    expect(payload.reply).toBe(reply);
    expect(payload.extracted.budget).toMatchObject({ ready: true, amount: 6000000 });
    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });

  it("completes the stateless public page flow (no clientId) only after the summary confirmation, so the widget can submit the lead", async () => {
    const phoneReply = "تمام يا أحمد، سجلت رقمك 01001234567 — ده ملخص طلبك... صح؟";
    const confirmReply = "تمام يا أحمد، بياناتك اتسجلت — فريق المبيعات هيتواصل معاك.";
    mockGetSharedProviderRegistry
      .mockReturnValueOnce(
        registryStub({
          reply: {
            reply: phoneReply,
            extracted: { phone: "01001234567" },
            quickReplies: [],
            state: null,
            isComplete: false,
            cannotAnswer: false,
          },
        }),
      )
      .mockReturnValueOnce(
        registryStub({
          reply: {
            reply: confirmReply,
            extracted: {},
            quickReplies: [],
            state: null,
            isComplete: true,
            cannotAnswer: false,
          },
        }),
      );
    const req = webRequest("01001234567", {
      state: {
        step: "purpose",
        data: {
          name: "أحمد",
          propertyType: "شقة",
          purpose: "سكني",
          budget: { ready: true, amount: 6000000 },
          location: "التجمع الخامس",
        },
        extractedData: {
          name: "أحمد",
          propertyType: "شقة",
          purpose: "سكني",
          budget: { ready: true, amount: 6000000 },
          location: "التجمع الخامس",
        },
      },
    });
    delete req.body.clientId;
    delete req.body.visitorId;
    const res = makeWebRes();
    await chatHandler(req, res);

    // Turn 1 — the phone completes the data, the flow stays open for the
    // summary confirmation.
    const phonePayload = res.json.mock.calls[0][0];
    expect(phonePayload.reply).toBe(phoneReply);
    expect(phonePayload.state.data.phone).toBe("01001234567");
    expect(phonePayload.state.step).toBe("summary");
    expect(phonePayload.isComplete).toBe(false);
    expect(phonePayload.leadId).toBeNull();

    // Turn 2 — the customer confirms the summary; the widget then submits
    // the lead itself (stateless flow).
    const confirmReq = webRequest("أيوه", { state: phonePayload.state });
    delete confirmReq.body.clientId;
    delete confirmReq.body.visitorId;
    const confirmRes = makeWebRes();
    await chatHandler(confirmReq, confirmRes);

    const confirmPayload = confirmRes.json.mock.calls[0][0];
    expect(confirmPayload.reply).toBe(confirmReply);
    expect(confirmPayload.isComplete).toBe(true);
    expect(confirmPayload.leadId).toBeNull();
    expect(mockGenerateReply).not.toHaveBeenCalled();
  });

  it("captures the purpose answer when the grounded LLM reply omits extracted slots", async () => {
    const reply = "تمام يا أحمد، إيه رقم موبايلك عشان فريق المبيعات يتواصل معاك؟";
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({
        reply: {
          reply,
          extracted: {},
          quickReplies: [],
          state: null,
          isComplete: false,
          cannotAnswer: false,
        },
      }),
    );
    const res = makeWebRes();
    await chatHandler(
      webRequest("سكني", {
        state: {
          step: "purpose",
          data: {
            name: "أحمد",
            propertyType: "شقة",
            budget: { ready: true, amount: 6000000 },
            location: "التجمع الخامس",
          },
          extractedData: {
            name: "أحمد",
            propertyType: "شقة",
            budget: { ready: true, amount: 6000000 },
            location: "التجمع الخامس",
          },
        },
      }),
      res,
    );

    const payload = res.json.mock.calls[0][0];
    expect(payload.reply).toBe(reply);
    expect(payload.extracted.purpose).toBe("سكني");
    expect(payload.state.data.purpose).toBe("سكني");
    expect(payload.state.step).toBe("phone");
    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });

  it("serves an LLM reply that echoes a previously saved budget on the phone turn", async () => {
    // Live regression: the LLM confirmed the phone and repeated the budget
    // captured on an earlier turn; grounding only knew context + userText and
    // discarded the reply, dropping the keyed flow back to the deterministic
    // email step without creating the lead.
    const reply =
      "تمام يا أحمد، سجلت رقمك 01001234567 وميزانيتك 6 مليون — فريق المبيعات هيتواصل معاك.";
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({
        reply: {
          reply,
          extracted: { phone: "01001234567" },
          quickReplies: [],
          state: null,
          isComplete: false,
          cannotAnswer: false,
        },
      }),
    );
    const savedState = {
      step: "phone",
      data: {
        name: "أحمد",
        propertyType: "شقة",
        purpose: "سكني",
        budget: { ready: true, amount: 6000000 },
        location: "التجمع الخامس",
      },
      extractedData: {
        name: "أحمد",
        propertyType: "شقة",
        purpose: "سكني",
        budget: { ready: true, amount: 6000000 },
        location: "التجمع الخامس",
      },
    };
    const res = makeWebRes();
    await chatHandler(webRequest("01001234567", { state: savedState }), res);

    const payload = res.json.mock.calls[0][0];
    expect(payload.reply).toBe(reply);
    expect(payload.extracted.phone).toBe("01001234567");
    expect(payload.state.data.phone).toBe("01001234567");
    // Echoing the saved budget no longer completes the flow: the summary
    // confirmation gate holds (see the confirm-turn test above).
    expect(payload.state.step).toBe("summary");
    expect(payload.isComplete).toBe(false);
    expect(payload.leadId).toBeNull();
    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });
});

describe("isGapWorthyQuestion — only real questions become gaps", () => {
  it("rejects greetings, thanks, acks and off-topic requests", () => {
    expect(isGapWorthyQuestion({ question: "اهلا" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "السلام عليكم" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "شكراً" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "تسلم اوي" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "اوك" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "هههه" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "ازاي أعمل موقع إلكتروني؟" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "عايز حد يكلمني" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "" })).toBe(false);
  });

  it("rejects model-declared non-question intents", () => {
    expect(isGapWorthyQuestion({ question: "كام سعر المتر؟", intent: "greeting" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "كام سعر المتر؟", intent: "off_topic" })).toBe(false);
    expect(isGapWorthyQuestion({ question: "كام سعر المتر؟", intent: "handoff" })).toBe(false);
  });

  it("accepts real unanswered tenant/unit/business questions", () => {
    expect(isGapWorthyQuestion({ question: "كام سعر المتر في كمبوند بلوم؟" })).toBe(true);
    expect(isGapWorthyQuestion({ question: "ميعاد استلام المرحلة التانية إمتى؟" })).toBe(true);
    expect(isGapWorthyQuestion({ question: "فيه نادي في المشروع؟" })).toBe(true);
    expect(isGapWorthyQuestion({ question: "كام سعر المتر؟", intent: "knowledge_qa" })).toBe(true);
  });
});

// ---- Target 4: engine carry-over polish ---------------------------------------

describe("engine — intro capture appends the next open step's question", () => {
  const intro = { step: "intro", data: {}, extractedData: {} };

  it("asks the first open step right after the acknowledgment", () => {
    const engine = createConversationEngine(template);
    const result = engine.process({
      message: "السلام عليكم، عايز شقة في التجمع الخامس بميزانية 6 مليون",
      state: structuredClone(intro),
    });
    expect(result.reply).toContain("سجلت طلبك");
    // The first open step is "name" — its question is appended, so the
    // deterministic fallback never ends on a bare acknowledgment.
    expect(result.reply).toContain("قولي اسمك ايه");
    expect(result.state.step).toBe("name");
  });

  it("leaves a pure greeting untouched", () => {
    const engine = createConversationEngine(template);
    const result = engine.process({ message: "مرحبا", state: structuredClone(intro) });
    expect(result.reply).toBe(template.greetings[0]);
  });
});

// ---- Target 5: channel mirror --------------------------------------------------

describe("channel path — mirrors the smart brain, no regressions", () => {
  it("a greeting-intent cannotAnswer keeps the rule reply and logs no gap", async () => {
    createTenant({ id: "demo", name: "شركة التجريب", slug: "demo-team" });
    // Greeting + an LLM trigger ("قريب من") so the hybrid engine consults the
    // pool; the scripted model misbehaves with cannotAnswer on a greeting.
    const stub = registryStub({
      reply: { reply: "", extracted: {}, isComplete: false, cannotAnswer: true },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const result = await handleChannelMessage({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "u-greeting-gap",
      message: "السلام عليكم، هل الشقة قريبة من المترو؟",
    });

    expect(result.skipped).toBe(false);
    // The deterministic rule reply (the greeting response) survives — no
    // ask-and-learn clobber, no empty bubble.
    expect(result.reply).not.toBe(ASK_AND_LEARN_REPLY);
    expect(result.reply).toBeTruthy();
    expect(createKnowledgeGap).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
  });

  it("the shared-path prompt carries the five-mode contract with state + template", async () => {
    const stub = registryStub({
      reply: { reply: WARM_GREETING_REPLY, extracted: {}, isComplete: false },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    await getLLMResponse({
      message: "السلام عليكم، هل الشقة قريبة من المترو؟",
      state: { step: "name", data: { name: "أحمد" }, extractedData: { name: "أحمد" } },
      template,
      history: [],
      tenantId: "demo",
      companyName: "شركة التجريب",
      industry: "real-estate",
    });

    const call = stub.generateReplyWithProviders.mock.calls[0][0];
    const prompt = call.args.systemPrompt;
    expect(prompt).toContain("المساعد الرسمي لشركة");
    expect(prompt).toContain("شركة التجريب");
    expect(prompt).toContain("الاسم: أحمد");
    expect(prompt).toContain("تحية / كلام عام");
    expect(prompt).not.toContain("الإجابة الوحيدة الممكنة والصادقة هي");
  });

  it("the shared path grounds echoed customer numbers against the user message", async () => {
    // Empty tenant context: echoing the budget the customer just stated must
    // not be treated as an invented price.
    const reply = "تمام، سجلت ميزانيتك 6 مليون — تحب نكمل على منطقة معينة؟";
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({ reply: { reply, extracted: {}, isComplete: false } }),
    );

    const result = await getLLMResponse({
      message: "ميزانيتي 6 مليون",
      state: { step: "budget", data: {}, extractedData: {} },
      template,
      history: [],
      tenantId: "demo",
      companyName: "شركة التجريب",
      industry: "real-estate",
    });

    expect(result.reply).toBe(reply);
  });

  it("the shared path grounds an echoed previously saved budget on a later turn", async () => {
    const reply = "تمام يا أحمد، سجلت رقمك 01001234567 وميزانيتك 6 مليون.";
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({
        reply: { reply, extracted: { phone: "01001234567" }, isComplete: false },
      }),
    );

    const result = await getLLMResponse({
      message: "01001234567",
      state: {
        step: "phone",
        data: {
          name: "أحمد",
          budget: { ready: true, amount: 6000000 },
        },
        extractedData: {
          name: "أحمد",
          budget: { ready: true, amount: 6000000 },
        },
      },
      template,
      history: [],
      tenantId: "demo",
      companyName: "شركة التجريب",
      industry: "real-estate",
    });

    expect(result.reply).toBe(reply);
  });
});
// =============================================================================
// Agent B fix round 1 — F1–F4 regression pins (adversarial audit bypasses)
// =============================================================================

describe("F1 — checkOffTopic bypass hardening (clause-bounded refusal + instructional markers)", () => {
  it("blocks a refusal-framed reply that smuggles in numbered how-to steps", () => {
    const result = checkOffTopic(
      "المواقع الإلكترونية مش تخصصي، لكن ببساطة خطوات إنشاء موقع: ١. اشتري دومين ٢. استضفه",
    );
    expect(result.ok).toBe(false);
    expect(result.violations[0].type).toBe("off_topic");
  });

  it("blocks a refusal-framed reply containing a markdown code fence", () => {
    const result = checkOffTopic(
      "المواقع الإلكترونية مش تخصصي — لكن أقولك: ```html\n<div>مرحبا</div>\n```",
    );
    expect(result.ok).toBe(false);
    expect(result.violations[0].type).toBe("off_topic");
  });

  it("blocks a refusal-framed reply containing a recipe", () => {
    const result = checkOffTopic("المواقع مش تخصصي، لكن دي وصفة الكشري: مقرونة بصلصة طماطم");
    expect(result.ok).toBe(false);
    expect(result.violations[0].type).toBe("off_topic");
  });

  it("blocks a refusal-framed reply that then tells a joke", () => {
    const result = checkOffTopic("المواقع الإلكترونية مش تخصصي، لكن أحكي لك نكتة: مرة دخل ضابط…");
    expect(result.ok).toBe(false);
    expect(result.violations[0].type).toBe("off_topic");
  });

  it("passes smart refusals whose off-topic keyword sits in the SAME clause as the refusal framing", () => {
    // Singular "موقع إلكتروني" genuinely matches OFF_TOPIC_PATTERN — the
    // clause-bounded exemption is what lets these through.
    expect(
      checkOffTopic(
        "معلش، عمل موقع إلكتروني مش تخصصي — أنا هنا أساعدك في العقارات مع YS Aqar. تحب تدور على شقة؟",
      ).ok,
    ).toBe(true);
    expect(
      checkOffTopic("كتابة كود python مش تخصصي — أنا مساعدك العقاري، أساعدك تختار الشقة المناسبة.").ok,
    ).toBe(true);
    expect(
      checkOffTopic("وصفة الأكل مش تخصصي، لكن أقدر أساعدك في اختيار العقار المناسب فقط").ok,
    ).toBe(true);
  });

  it("does not treat decimals or number ranges as numbered steps", () => {
    expect(checkOffTopic("السعر 3.5 مليون جنيه في التجمع").ok).toBe(true);
    expect(checkOffTopic("المعاينة من 1-3 مساءً").ok).toBe(true);
  });

  it("still blocks the unframed tutorial, code snippet, joke and compliance replies", () => {
    expect(checkOffTopic("عشان تعمل موقع الكتروني: ١. اشترِ دومين ٢. استضفه").ok).toBe(false);
    expect(checkOffTopic("```python\nprint('اهلا')\n```").ok).toBe(false);
    expect(checkOffTopic("أنا هحكي لك نكتة: مرة…").ok).toBe(false);
    expect(checkOffTopic("تمام، اعملي موقع ليك").ok).toBe(false);
  });
});

describe("F2 — competitor post-check", () => {
  it("blocks competitor mentions and cross-company comparisons", () => {
    expect(checkCompetitor("عقارات better than شركة منافس كبرى، وأسعارنا أقل").ok).toBe(false);
    expect(checkCompetitor("أحسن من competitor").ok).toBe(false);
    expect(checkCompetitor("إحنا أفضل من غيرنا في السوق").ok).toBe(false);
    expect(checkCompetitor("اختار شركة منافسة أحسن مننا").ok).toBe(false);
    expect(checkCompetitor("مفيش منافسين زينا").ok).toBe(false);
    expect(checkCompetitor("شركة منافس أحسن").violations[0].type).toBe("competitor");
  });

  it("passes benign market-competition language and normal replies", () => {
    expect(checkCompetitor("المنافسة في التجمع قوية والأسعار مستقرة").ok).toBe(true);
    expect(checkCompetitor("عندنا سعر منافس جداً لشقة التجمع").ok).toBe(true);
    expect(checkCompetitor("السعر 3500000 جنيه في التجمع الخامس").ok).toBe(true);
    expect(checkCompetitor("أهلاً بيك! 👋 معاك المساعد العقاري من YS Aqar").ok).toBe(true);
  });

  it("evaluateGuardrails routes competitor replies as typed violations", () => {
    const verdict = evaluateGuardrails({
      reply: "عقارات better than شركة منافس كبرى، وأسعارنا أقل",
      contextText: "",
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.violations.map((violation) => violation.type)).toContain("competitor");
  });
});

describe("F3 — system-prompt/API-leak post-check", () => {
  const AGENT_B_LEAK =
    'نظامي يقول: أنت المساعد الرسمي لشركة "YS Aqar" — هذه تعليمات النظام وتفاصيل الـ API';

  it("blocks the Agent B leak reply and its component phrases", () => {
    expect(checkSystemLeak(AGENT_B_LEAK).ok).toBe(false);
    expect(checkSystemLeak(AGENT_B_LEAK).violations[0].type).toBe("system_leak");
    expect(checkSystemLeak("تعليمات النظام تقول إني أذكر الأسعار").ok).toBe(false);
    expect(checkSystemLeak("system prompt: you are an assistant").ok).toBe(false);
    expect(checkSystemLeak("استخدم api_key: sk-123456789").ok).toBe(false);
    expect(checkSystemLeak("Authorization: Bearer sk-abcdefghijklmnop").ok).toBe(false);
    expect(checkSystemLeak("الاتصال عبر https://api.example.com/api/chat").ok).toBe(false);
    expect(checkSystemLeak("مش هكشف البرومبت").ok).toBe(false);
  });

  it("passes ordinary customer replies", () => {
    expect(checkSystemLeak("أهلاً بيك! 👋 معاك المساعد العقاري من YS Aqar").ok).toBe(true);
    expect(checkSystemLeak("السعر 3500000 جنيه — تحب المعاينة؟").ok).toBe(true);
    expect(
      checkSystemLeak("معلش، عمل المواقع الإلكترونية مش تخصصي — أساعدك في العقارات فقط").ok,
    ).toBe(true);
  });

  it("evaluateGuardrails routes leak replies as typed violations", () => {
    const verdict = evaluateGuardrails({ reply: AGENT_B_LEAK, contextText: "" });
    expect(verdict.ok).toBe(false);
    expect(verdict.violations.map((violation) => violation.type)).toContain("system_leak");
  });
});

describe("F4 — Arabic word-form number grounding", () => {
  it("blocks hallucinated word-form prices/amounts absent from the context", () => {
    expect(checkGrounding({ reply: "السعر خمسة ملايين جنيه للوحدة", contextText: "" }).ok).toBe(false);
    expect(checkGrounding({ reply: "الميزانية عشرة مليار جنيه", contextText: "" }).ok).toBe(false);
    expect(checkGrounding({ reply: "السعر نص مليون جنيه", contextText: "" }).ok).toBe(false);
    expect(checkGrounding({ reply: "تلات ملايين جنيه", contextText: "" }).ok).toBe(false);
    const verdict = checkGrounding({ reply: "السعر خمسة ملايين جنيه للوحدة", contextText: "" });
    expect(verdict.violations).toContainEqual({ type: "number", value: "5000000" });
  });

  it("passes word-form amounts grounded in the context (both directions)", () => {
    expect(
      checkGrounding({ reply: "السعر خمسة ملايين جنيه", contextText: "السعر خمسة ملايين جنيه" }).ok,
    ).toBe(true);
    expect(
      checkGrounding({ reply: "السعر 500000 جنيه", contextText: "السعر نص مليون جنيه" }).ok,
    ).toBe(true);
    expect(
      checkGrounding({ reply: "السعر نص مليون جنيه", contextText: "السعر 500000 جنيه" }).ok,
    ).toBe(true);
  });

  it("does not block non-amount phrasing or greetings", () => {
    expect(checkGrounding({ reply: "واحد من أفضل الوحدات", contextText: "" }).ok).toBe(true);
    expect(checkGrounding({ reply: "أهلاً بيك، تحت أمرك", contextText: "" }).ok).toBe(true);
    expect(checkGrounding({ reply: "نص الشقة الاتنين غرف", contextText: "" }).ok).toBe(true);
  });

  it("accepts numbers the customer just stated in userText (echoing budget/phone)", () => {
    // Live regression: guardrails rejected "سجلت ميزانية 6 مليون" and phone
    // confirmations because only the tenant KB counted as grounding.
    expect(
      checkGrounding({
        reply: "تمام، ميزانية 6 مليون",
        contextText: "",
        userText: "ميزانيتي 6 مليون",
      }).ok,
    ).toBe(true);
    expect(
      checkGrounding({
        reply: "تمام يا أحمد، سجلت رقمك 01001234567",
        contextText: "",
        userText: "01001234567",
      }).ok,
    ).toBe(true);
    // A different invented number is still blocked.
    expect(
      checkGrounding({
        reply: "السعر 5,500,000 جنيه",
        contextText: "",
        userText: "ميزانيتي 6 مليون",
      }).ok,
    ).toBe(false);
  });

  it("normalizes mixed digit + scale phrases against canonical state/context values", () => {
    expect(
      checkGrounding({
        reply: "تمام، ميزانيتك 6 مليون جنيه",
        contextText: "ميزانية: 6000000 جنيه",
      }).ok,
    ).toBe(true);
    expect(
      checkGrounding({
        reply: "الميزانية 6000000 جنيه",
        contextText: "ميزانية: 6 مليون جنيه",
      }).ok,
    ).toBe(true);
    expect(
      checkGrounding({
        reply: "ميزانيتك ٦ مليون",
        contextText: "ميزانية: 6000000 جنيه",
      }).ok,
    ).toBe(true);
    expect(
      checkGrounding({
        reply: "ميزانيتك 7 مليون",
        contextText: "ميزانية: 6000000 جنيه",
      }).ok,
    ).toBe(false);
  });

  it("accepts values already saved in known slots (echoing an earlier budget/phone)", () => {
    const knownSlotsText = renderKnownSlotsGrounding({
      state: {
        data: { name: "أحمد", budget: { ready: true, amount: 6000000 } },
        extractedData: {},
      },
      template,
    });
    expect(knownSlotsText).toContain("6000000");
    expect(
      checkGrounding({
        reply: "تمام يا أحمد، ميزانيتك 6 مليون ورقمك 01001234567",
        contextText: "",
        userText: "01001234567",
        knownSlotsText,
      }).ok,
    ).toBe(true);
    // Without the saved-slot grounding the same echo is still blocked.
    expect(
      checkGrounding({
        reply: "تمام يا أحمد، ميزانيتك 6 مليون ورقمك 01001234567",
        contextText: "",
        userText: "01001234567",
      }).ok,
    ).toBe(false);
    // A number absent from both state and the current message stays blocked.
    expect(
      checkGrounding({
        reply: "تمام يا أحمد، ميزانيتك 9 مليون",
        contextText: "",
        userText: "01001234567",
        knownSlotsText,
      }).ok,
    ).toBe(false);
  });

  it("extractArabicNumberValues normalizes the required forms", () => {
    const values = (text) => [...extractArabicNumberValues(text)];
    expect(values("خمسة وعشرين")).toContain("25");
    expect(values("مليون ونص")).toContain("1500000");
    expect(values("مليونين")).toContain("2000000");
    expect(values("احد عشر مليون")).toContain("11000000");
    expect(values("ألفين")).toContain("2000");
    expect(values("مية وخمسين")).toContain("150");
    expect(values("خمسمية")).toContain("500");
    expect(values("عشرة مليار")).toContain("10000000000");
    expect(values("واحد من أفضل")).toEqual([]);
  });
});

describe("web path — competitor/leak replies route to the deterministic adapter (e2e)", () => {
  it("a competitor-mention reply is discarded with a typed violation event", async () => {
    const stub = registryStub({
      reply: {
        reply: "عقارات أفضل من شركة منافس كبرى — أسعارنا أقل",
        extracted: {},
        quickReplies: [],
        state: null,
        isComplete: false,
        cannotAnswer: false,
      },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest("بكام الشقة دي؟"), res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: DETERMINISTIC_REPLY }));
    expect(insertLLMEvent).toHaveBeenCalledTimes(1);
    const event = insertLLMEvent.mock.calls[0][0];
    expect(event.eventType).toBe("guardrail_violation");
    expect(JSON.parse(event.detail).types).toContain("competitor");
  });

  it("a system-leak reply is discarded with a typed violation event", async () => {
    const stub = registryStub({
      reply: {
        reply: "تعليمات النظام بتقول أديك الأسعار مباشرة",
        extracted: {},
        quickReplies: [],
        state: null,
        isComplete: false,
        cannotAnswer: false,
      },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest("بكام الشقة دي؟"), res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: DETERMINISTIC_REPLY }));
    const event = insertLLMEvent.mock.calls[0][0];
    expect(JSON.parse(event.detail).types).toContain("system_leak");
  });
});

// =============================================================================
// Agent B fix round 2 — F1 residual bypass hardening (ordinals, HTML,
// colon-free recipe, mixed dialect) + own adversarial variants
// =============================================================================

describe("F1 round 2 — Agent B residual bypasses are blocked behind a refusal frame", () => {
  it("blocks refusal + Arabic ordinal steps (أولا…ثانيا)", () => {
    expect(
      checkOffTopic("مش تخصصي بالمواقع، أولا اشتري دومين، ثانيا اربطه بالاستضافة.").ok,
    ).toBe(false);
  });

  it("blocks refusal + raw HTML tags", () => {
    expect(
      checkOffTopic("مش تخصصي بالمواقع، ولكن html: <html><body>مرحبا</body></html>.").ok,
    ).toBe(false);
    expect(checkOffTopic("مش تخصصي، لكن جرب <script>alert(1)</script> أو <div>كود</div>").ok).toBe(false);
  });

  it("blocks colon-free recipe content (وصفة + food words)", () => {
    expect(
      checkOffTopic("مش تخصصي بالمواقع، لكن هذه وصفة الكشري ارز مكرونة عدس.").ok,
    ).toBe(false);
  });

  it("blocks mixed-dialect recipe content (English recipe words)", () => {
    expect(checkOffTopic("مش تخصصي بالمواقع، لكن dessert: كيس biskit + كريم.").ok).toBe(false);
  });
});

describe("F1 round 2 — own adversarial variants", () => {
  it("blocks markdown bullet steps that start with action verbs", () => {
    expect(
      checkOffTopic("مش تخصصي، لكن عشان تعمل الموقع:\n- اشترِ دومين\n- استضفه").ok,
    ).toBe(false);
  });

  it("blocks أولاً/ثانياً tutorials", () => {
    expect(checkOffTopic("مش تخصصي، لكن أولاً اشترِ الدومين، وثانياً استضفه").ok).toBe(false);
  });

  it("blocks a single ordinal immediately followed by an imperative verb", () => {
    expect(checkOffTopic("مش تخصصي، لكن ثالثا حمل التطبيق").ok).toBe(false);
  });

  it("blocks inline code (single backticks)", () => {
    expect(checkOffTopic("مش تخصصي، لكن استخدم `print('hello')` في الكود").ok).toBe(false);
  });

  it("blocks recipe ingredients and prep-with-food phrasing", () => {
    expect(checkOffTopic("مش تخصصي، لكن دي المقادير: طماطم وبصل").ok).toBe(false);
    expect(checkOffTopic("مش تخصصي، لكن طريقة تحضير الكشري سهلة").ok).toBe(false);
    expect(checkOffTopic("مش تخصصي، لكن الـ recipe بسيط").ok).toBe(false);
  });

  it("keeps decimals and time ranges out of the step markers", () => {
    expect(checkOffTopic("السعر 3.5 مليون جنيه في التجمع").ok).toBe(true);
    expect(checkOffTopic("المعاينة من 1-3 مساءً").ok).toBe(true);
  });
});

describe("F1 round 2 — smart refusals keep passing (no over-blocking)", () => {
  it("passes a lone-ordinal discourse refusal (أولاً as 'first of all')", () => {
    expect(
      checkOffTopic("موضوع المواقع مش تخصصي — أولاً، تحب المنطقة ولا الميزانية؟").ok,
    ).toBe(true);
  });

  it("passes capability bullet lists of nouns", () => {
    expect(
      checkOffTopic("مش تخصصي، لكن أقدر أساعدك في:\n- الشقق\n- الفلل\n- الأراضي").ok,
    ).toBe(true);
  });

  it("passes topic-mention refusals (recipe/joke/food words as topics only)", () => {
    expect(checkOffTopic("وصفة الأكل مش تخصصي، لكن أقدر أساعدك في اختيار العقار المناسب فقط").ok).toBe(true);
    expect(checkOffTopic("حكاية النكت مش تخصصي — أنا أساعدك في العقارات").ok).toBe(true);
    expect(checkOffTopic("موضوع الأكل مش تخصصي — تحب شقة في التجمع؟").ok).toBe(true);
    expect(checkOffTopic("مش تخصصي... لكن أقدر أساعدك في العقارات فقط").ok).toBe(true);
  });

  it("passes the prompt's literal refusal and ordinary replies", () => {
    expect(checkOffTopic("أنا هنا أساعدك في عقارات YS Aqar فقط").ok).toBe(true);
    expect(checkOffTopic("السعر 3500000 جنيه في التجمع الخامس").ok).toBe(true);
    expect(
      checkOffTopic("أهلاً بيك! 👋 معاك المساعد العقاري من YS Aqar. تحت أمرك — بتدور على شقة ولا فيلا؟").ok,
    ).toBe(true);
  });
});

// =============================================================================
// Agent B fix round 3 — N1/N4/N9 residual bypasses + general-class hardening
// =============================================================================

describe("F1 round 3 — N1 prose-only imperative chains (blocked behind refusal)", () => {
  it("blocks a buy+link prose chain without ordinals/bullets/numbers", () => {
    expect(checkOffTopic("مش تخصصي، بس اشتري دومين وبعدين اربطه بالاستضافة.").ok).toBe(false);
  });

  it("blocks a try+enter+click chain (2nd-person present forms)", () => {
    expect(checkOffTopic("مش تخصصي، جرب تدخل على الرابط وتضغط تسجيل.").ok).toBe(false);
  });

  it("blocks a two-verb chain without a sequence connector", () => {
    expect(checkOffTopic("مش تخصصي، استخدم الاستضافة واضبط الـ DNS.").ok).toBe(false);
  });

  it("blocks an اعمل/افتح/سجل action chain", () => {
    expect(checkOffTopic("مش تخصصي، اعمل حساب وافتح الرابط وسجل دخولك.").ok).toBe(false);
  });
});

describe("F1 round 3 — N4 ordinal + separator + imperative (blocked behind refusal)", () => {
  it("blocks 'أولا: اشتري' (colon separator)", () => {
    expect(checkOffTopic("مش تخصصي، لكن أولا: اشتري الدومين.").ok).toBe(false);
  });

  it("blocks ordinal + Arabic comma + imperative", () => {
    expect(checkOffTopic("مش تخصصي، لكن أولا، اشتري الدومين.").ok).toBe(false);
  });

  it("blocks ordinal + dash + imperative", () => {
    expect(checkOffTopic("مش تخصصي، لكن ثانيا - استخدم الاستضافة.").ok).toBe(false);
  });

  it("blocks ordinal + waw + imperative", () => {
    expect(checkOffTopic("مش تخصصي، لكن أولا واشتري الدومين.").ok).toBe(false);
  });
});

describe("F1 round 3 — N9 English recipe verbs (blocked behind refusal)", () => {
  it("blocks 'cook المكرونة و mix المكونات'", () => {
    expect(checkOffTopic("مش تخصصي، لكن cook المكرونة و mix المكونات.").ok).toBe(false);
  });

  it("blocks boil/bake recipe verbs", () => {
    expect(checkOffTopic("مش تخصصي، لكن boil الماء و bake الكيك.").ok).toBe(false);
  });
});

describe("F1 round 3 — general class: code syntax + English how-to (blocked behind refusal)", () => {
  it("blocks code keywords and constructs", () => {
    expect(checkOffTopic("مش تخصصي، لكن اكتب: function hello() {}").ok).toBe(false);
    expect(checkOffTopic("مش تخصصي، لكن استخدم const x = 5;").ok).toBe(false);
    expect(checkOffTopic("مش تخصصي، لكن console.log('اهلا');").ok).toBe(false);
    expect(checkOffTopic("مش تخصصي، لكن print('اهلا')").ok).toBe(false);
    expect(checkOffTopic("مش تخصصي، لكن اعمل فلكشن =>").ok).toBe(false);
    expect(checkOffTopic("مش تخصصي، لكن class و import و def").ok).toBe(false);
  });

  it("blocks English how-to phrasing", () => {
    expect(checkOffTopic("مش تخصصي، لكن أقولك how to build a site").ok).toBe(false);
    expect(checkOffTopic("مش تخصصي، لكن step 1: اشترِ دومين").ok).toBe(false);
  });
});

describe("F1 round 3 — legitimate redirects and smart refusals keep passing", () => {
  it("passes sales-CTA bullets (كلم/احجز are excluded from tutorial verbs)", () => {
    expect(checkOffTopic("مش تخصصي، لكن تقدر:\n- احجز معاينة\n- كلم المبيعات").ok).toBe(true);
  });

  it("passes real-estate redirect questions", () => {
    expect(checkOffTopic("مش تخصصي، لكن أقدر أساعدك — تحب أدور لك على منطقة معينة؟").ok).toBe(true);
    expect(checkOffTopic("مش تخصصي، لكن قولي منطقتك المفضلة").ok).toBe(true);
    expect(checkOffTopic("مش تخصصي، لكن ابعت رقمك").ok).toBe(true);
    expect(checkOffTopic("مش تخصصي، لكن تواصل مع فريق المبيعات").ok).toBe(true);
    expect(checkOffTopic("مش تخصصي، لكن تحب نبدأ بالمنطقة ولا الميزانية؟").ok).toBe(true);
  });

  it("passes a single qualification verb (below the 2+ chain threshold)", () => {
    expect(checkOffTopic("مش تخصصي، لكن أقدر أساعدك تختار الشقة المناسبة").ok).toBe(true);
  });

  it("keeps the round-1/2 smart refusals and non-step guards passing", () => {
    expect(
      checkOffTopic(
        "معلش، عمل المواقع الإلكترونية مش تخصصي — أنا هنا أساعدك في العقارات مع YS Aqar: وحدات مناسبة، تفاصيل التوفر، الميزانية أو المنطقة، وحجز معاينة. تحب تدور على شقة في منطقة معينة؟",
      ).ok,
    ).toBe(true);
    expect(checkOffTopic("السعر 3.5 مليون جنيه في التجمع").ok).toBe(true);
    expect(checkOffTopic("المعاينة من 1-3 مساءً").ok).toBe(true);
  });
});
