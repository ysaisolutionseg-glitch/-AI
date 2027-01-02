// Task 9 — guardrail wiring + ask-and-learn capture on both chat paths.
// The shared provider registry is the LLM boundary on both paths, stubbed
// here exactly like tests/hybrid-shared-pool.test.js does. Pinned:
//   web (api/chat.js): an invented-price LLM reply is discarded for the
//     deterministic adapter + one guardrail_violation event; a grounded
//     reply is served verbatim; cannotAnswer becomes ASK_AND_LEARN_REPLY +
//     one knowledge_gaps row + one knowledge_gap notification (and a failing
//     notification write never breaks the reply); empty context +
//     cannotAnswer still records the gap.
//   channel (handler → hybrid-engine): the same three outcomes; a violation
//     surfaces as GuardrailViolationError, hybridProcess catches it, records
//     the violation and returns the rule result flagged guardrailViolation;
//     cannotAnswer is handed to the handler as the rule result + the
//     question (no gap creation inside the engine); the tenant greeting
//     override still wins on intro turns; the env bootstrap path keeps its
//     own prompt and is post-checked like the shared path (a grounded reply
//     passes through ungated).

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

// The shared-registry singleton is consumed through the accessor on both
// paths; every test installs the registry instance it needs.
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

// The catalogue pre-check never fires in this file: the guardrail wiring is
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

import { chatHandler } from "../api/chat.js";
import { handleChannelMessage } from "../lib/conversation/handler.js";
import { getLLMResponse, getRuleBasedResponse, hybridProcess } from "../lib/llm/hybrid-engine.js";
import { getTemplate } from "../lib/templates/index.js";
import { ASK_AND_LEARN_REPLY } from "../lib/llm/guardrails.js";
import { clearProviders, registerProvider, setFallbackChain } from "../lib/llm/registry.js";
import { resetLLMProviders } from "../lib/llm/index.js";
import { LLMProviderInterface } from "../lib/llm/provider-interface.js";
import {
  createKnowledgeGap,
  createNotification,
  createTenant,
  getConversations,
  insertLLMEvent,
  listKnowledgeGaps,
  resetMockDb,
  upsertChannelSession,
} from "./helpers/mock-db.js";
import { getTenantConfig, getTenantConfigCached, getTenantById, getTenantBySlug } from "../lib/tenant.js";

const template = getTemplate("realestate");
// Matches an LLM_FALLBACK_TRIGGER (مترو / قريب من) and yields no rule-engine
// extraction, so the hybrid engine consults the LLM sources.
const TRIGGER_MESSAGE = "هل الشقة قريبة من المترو؟";
// A catalogue row with one price: the grounded reply quotes it, the invented
// reply quotes a different number.
const PRICE_CONTEXT = {
  results: [{ type: "row", data: { name: "شقة التجمع", price: 3500000, location: "التجمع الخامس" } }],
  files: [{ name: "catalogue.xlsx" }],
  matched: true,
};
const INVENTED_PRICE_REPLY = "السعر 9999999 جنيه";
const GROUNDED_PRICE_REPLY = "السعر 3500000 جنيه";
const DETERMINISTIC_REPLY = "الرد الحتمي من المحرك";
const CANNOT_ANSWER_QUESTION = "ممكن تعرفني اسعار الفلل؟";

function withPriceContext() {
  mockSearchKnowledge.mockResolvedValue(PRICE_CONTEXT);
}

function withEmptyContext() {
  mockSearchKnowledge.mockResolvedValue({ results: [], files: [], matched: false });
}

// The shared registry is the LLM boundary: every test installs the stub it
// needs (same shape as tests/hybrid-shared-pool.test.js).
function registryStub({ chain, reply = null } = {}) {
  return {
    selectProviderChain: vi
      .fn()
      .mockResolvedValue(chain ?? [{ id: "p1", name: "provider-1", purpose: "chat-fast" }]),
    generateReplyWithProviders: vi.fn().mockResolvedValue(reply),
  };
}

function webRequest(message) {
  return {
    body: { message, state: { step: "intro", data: {}, extractedData: {} }, clientId: "test-client" },
    headers: { origin: "https://platform.example.com" },
  };
}

function makeWebRes() {
  const json = vi.fn();
  return { json, status: vi.fn(() => ({ json })), jsonCalls: json };
}

function mockWebTenant() {
  const tenant = {
    id: "test-client",
    name: "Test Client",
    slug: "test-client",
    status: "active",
    subscription: "trial",
    templateId: "realestate",
    industry: "real-estate",
    config: {},
    allowed_origins: [],
  };
  getTenantById.mockResolvedValue(tenant);
  getTenantBySlug.mockResolvedValue(tenant);
  getTenantConfig.mockResolvedValue({
    clientId: "test-client",
    tenantId: "test-client",
    name: "Test Client",
    greeting: "",
    status: "active",
    subscription: "trial",
    templateId: "realestate",
    industry: "real-estate",
  });
  getTenantConfigCached.mockResolvedValue({
    clientId: "test-client",
    tenantId: "test-client",
    name: "Test Client",
    greeting: "",
    status: "active",
    subscription: "trial",
    templateId: "realestate",
    industry: "real-estate",
  });
}

beforeEach(() => {
  resetMockDb();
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

afterEach(() => {
  clearProviders();
  resetLLMProviders();
});

describe("web path — api/chat.js guardrail wiring", () => {
  beforeEach(() => {
    mockWebTenant();
  });

  it("discards an invented-price LLM reply, serves the deterministic adapter and records the violation", async () => {
    withPriceContext();
    const stub = registryStub({
      reply: { reply: INVENTED_PRICE_REPLY, extracted: {}, quickReplies: null, state: null, isComplete: false, cannotAnswer: false },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest("بكام الشقة دي؟"), res);

    // The customer sees the deterministic reply, with no error surface.
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: DETERMINISTIC_REPLY }));
    expect(mockGenerateReply).toHaveBeenCalledTimes(1);

    // Exactly one guardrail_violation event for the turn, typed + valued.
    expect(insertLLMEvent).toHaveBeenCalledTimes(1);
    const event = insertLLMEvent.mock.calls[0][0];
    expect(event).toMatchObject({
      tenantId: "test-client",
      providerName: null,
      model: null,
      eventType: "guardrail_violation",
    });
    expect(JSON.parse(event.detail).types).toContain("number");

    // The provider path ran the guardrail prompt with the injected context.
    const call = stub.generateReplyWithProviders.mock.calls[0][0];
    expect(call.tenantId).toBe("test-client");
    expect(call.args.systemPrompt).toContain("المساعد الرسمي لشركة");
    expect(call.args.systemPrompt).toContain("Test Client");
    expect(call.args.systemPrompt).toContain("3500000");
  });

  it("serves a fully grounded LLM reply verbatim", async () => {
    withPriceContext();
    const stub = registryStub({
      reply: { reply: GROUNDED_PRICE_REPLY, extracted: {}, quickReplies: null, state: null, isComplete: false, cannotAnswer: false },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest("بكام الشقة دي؟"), res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: GROUNDED_PRICE_REPLY }));
    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });

  it("turns cannotAnswer into ASK_AND_LEARN_REPLY plus one gap row and one notification", async () => {
    withPriceContext();
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({
        reply: { reply: "", extracted: {}, quickReplies: null, state: null, isComplete: false, cannotAnswer: true },
      }),
    );

    const res = makeWebRes();
    await chatHandler(webRequest(CANNOT_ANSWER_QUESTION), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: ASK_AND_LEARN_REPLY }));

    expect(createKnowledgeGap).toHaveBeenCalledTimes(1);
    expect(createKnowledgeGap).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "test-client",
        question: CANNOT_ANSWER_QUESTION,
        channel: "web",
        leadId: null,
      }),
    );
    expect(createNotification).toHaveBeenCalledTimes(1);
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "test-client",
        type: "knowledge_gap",
        title: "سؤال محتاج إجابة من فريقك",
        body: CANNOT_ANSWER_QUESTION,
      }),
    );

    // The gap really landed in the store: open, on the web channel.
    const gaps = await listKnowledgeGaps({ tenantId: "test-client" });
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({
      status: "open",
      channel: "web",
      question: CANNOT_ANSWER_QUESTION,
    });

    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });

  it("keeps the ask-and-learn reply when the notification write fails", async () => {
    withPriceContext();
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({
        reply: { reply: "", extracted: {}, quickReplies: null, state: null, isComplete: false, cannotAnswer: true },
      }),
    );
    createNotification.mockRejectedValueOnce(new Error("notification down"));

    const res = makeWebRes();
    await chatHandler(webRequest(CANNOT_ANSWER_QUESTION), res);

    // The reply contract is intact — a failing side effect never breaks it.
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: ASK_AND_LEARN_REPLY }));
    expect(createKnowledgeGap).toHaveBeenCalledTimes(1);
  });

  it("still records the gap when the tenant has no knowledge files (empty context + cannotAnswer)", async () => {
    withEmptyContext();
    const stub = registryStub({
      reply: { reply: "", extracted: {}, quickReplies: null, state: null, isComplete: false, cannotAnswer: true },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest(CANNOT_ANSWER_QUESTION), res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: ASK_AND_LEARN_REPLY }));
    expect(createKnowledgeGap).toHaveBeenCalledTimes(1);

    // The empty-context prompt marker proves no context was injected.
    const call = stub.generateReplyWithProviders.mock.calls[0][0];
    expect(call.args.systemPrompt).toContain("مفيش أي سياق متاح");
  });
});

describe("channel path — hybrid engine + handler guardrail wiring", () => {
  it("hybridProcess flags guardrailViolation and returns the rule result when the shared reply violates", async () => {
    withPriceContext();
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({ reply: { reply: INVENTED_PRICE_REPLY, extracted: {}, isComplete: false } }),
    );

    const result = await hybridProcess({
      message: TRIGGER_MESSAGE,
      state: { step: "location" },
      template,
      history: [],
      tenantId: "demo",
      companyName: "شركة التجريب",
      industry: "real-estate",
    });

    expect(result.source).toBe("rule");
    expect(result.guardrailViolation).toBe(true);
    expect(result.reply).not.toBe(INVENTED_PRICE_REPLY);

    // hybridProcess holds the tenantId and records the violation itself.
    expect(insertLLMEvent).toHaveBeenCalledTimes(1);
    expect(insertLLMEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "demo",
        providerName: null,
        model: null,
        eventType: "guardrail_violation",
      }),
    );
  });

  it("hybridProcess passes cannotAnswer through as the rule result with the question, without creating a gap", async () => {
    withEmptyContext();
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({ reply: { reply: "", extracted: {}, isComplete: false, cannotAnswer: true } }),
    );

    const result = await hybridProcess({
      message: TRIGGER_MESSAGE,
      state: { step: "location" },
      template,
      history: [],
      tenantId: "demo",
    });

    expect(result.source).toBe("rule");
    expect(result.cannotAnswer).toBe(true);
    expect(result.question).toBe(TRIGGER_MESSAGE);
    // No gap creation inside the engine — the handler owns the capture.
    expect(createKnowledgeGap).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
  });

  it("getLLMResponse builds the guardrail prompt from the tenant context on the shared path", async () => {
    withPriceContext();
    const stub = registryStub({ reply: { reply: GROUNDED_PRICE_REPLY, extracted: {}, isComplete: false } });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const result = await getLLMResponse({
      message: TRIGGER_MESSAGE,
      state: { step: "location" },
      template,
      history: [],
      tenantId: "demo",
      companyName: "شركة التجريب",
      industry: "real-estate",
    });

    expect(result.reply).toBe(GROUNDED_PRICE_REPLY);
    const call = stub.generateReplyWithProviders.mock.calls[0][0];
    expect(call.args.systemPrompt).toContain("المساعد الرسمي لشركة");
    expect(call.args.systemPrompt).toContain("شركة التجريب");
    expect(call.args.systemPrompt).toContain("3500000");
    // The env bootstrap prompt is not used on the shared path.
    expect(call.args.systemPrompt).not.toContain("YS AI Solutions");
  });

  it("keeps buildLLMSystemPrompt on the env bootstrap path (no guardrail prompt; the post-checks pass it through)", async () => {
    class EnvStubProvider extends LLMProviderInterface {
      constructor() {
        super({ apiKey: "env-key", model: "env-model" });
        this.lastChatArgs = null;
      }

      getName() {
        return "envstub";
      }

      async chat(args) {
        this.lastChatArgs = args;
        return { reply: "رد من مزود البيئة", extracted: {}, isComplete: false, usage: null };
      }
    }

    clearProviders();
    resetLLMProviders();
    setFallbackChain(["envstub"]);
    const provider = new EnvStubProvider();
    registerProvider("envstub", provider);
    mockGetSharedProviderRegistry.mockReturnValue(registryStub({ chain: [], reply: null }));

    const result = await getLLMResponse({
      message: TRIGGER_MESSAGE,
      state: { step: "location" },
      template,
      history: [],
      tenantId: "demo",
      companyName: "شركة التجريب",
    });

    expect(result.reply).toBe("رد من مزود البيئة");
    // The env path keeps the old prompt inline in messages, untouched.
    expect(provider.lastChatArgs.messages[0]).toMatchObject({ role: "system" });
    // The bootstrap prompt carries the product brand, never the vendor name.
    expect(provider.lastChatArgs.messages[0].content).toContain("YS Aqar");
    expect(provider.lastChatArgs.messages[0].content).not.toContain("YS AI Solutions");
    expect(provider.lastChatArgs.messages[0].content).not.toContain("المساعد الرسمي لشركة");
    // The env path is post-checked like the shared path — this reply is
    // fully grounded (no digits/dates/unit-ids, Arabic, on-topic), so it is
    // served and no violation event is recorded.
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });

  it("the handler serves the rule result for a violating shared reply and records the violation", async () => {
    withPriceContext();
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({ reply: { reply: INVENTED_PRICE_REPLY, extracted: {}, isComplete: false } }),
    );

    const result = await handleChannelMessage({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "u-violation",
      message: TRIGGER_MESSAGE,
    });

    // The deterministic rule reply is served — the handler needs no special
    // branch for violations (expected rule reply computed identically).
    const ruleResult = await getRuleBasedResponse({
      message: TRIGGER_MESSAGE,
      quickReply: null,
      state: undefined,
      template,
    });
    expect(result.skipped).toBe(false);
    expect(result.reply).toBe(ruleResult.reply);
    expect(result.reply).not.toBe(INVENTED_PRICE_REPLY);

    expect(insertLLMEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "demo",
        eventType: "guardrail_violation",
      }),
    );

    // The violating reply never reached the transcript.
    const { conversations } = await getConversations(null, { channel: "telegram" });
    expect(conversations.some((row) => row.message === INVENTED_PRICE_REPLY)).toBe(false);
  });

  it("the handler serves a grounded shared reply verbatim", async () => {
    withPriceContext();
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({ reply: { reply: GROUNDED_PRICE_REPLY, extracted: {}, isComplete: false } }),
    );

    const result = await handleChannelMessage({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "u-grounded",
      message: TRIGGER_MESSAGE,
    });

    expect(result.reply).toBe(GROUNDED_PRICE_REPLY);
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });

  it("the handler answers cannotAnswer with ASK_AND_LEARN_REPLY + the gap, and the greeting override still wins on intro turns", async () => {
    createTenant({
      id: "gw",
      name: "شركة الجروب",
      slug: "gw-team",
      industry: "clinic",
      config: { greeting: "أهلاً بيك في شركة الجروب" },
    });
    withEmptyContext();
    mockGetSharedProviderRegistry.mockReturnValue(
      registryStub({ reply: { reply: "", extracted: {}, isComplete: false, cannotAnswer: true } }),
    );

    // Intro turn: the tenant's configured greeting still wins over the
    // ask-and-learn reply.
    const intro = await handleChannelMessage({
      tenantId: "gw",
      channel: "telegram",
      externalUserId: "u-intro",
      message: TRIGGER_MESSAGE,
    });
    expect(intro.skipped).toBe(false);
    expect(intro.reply).toBe("أهلاً بيك في شركة الجروب");

    expect(createKnowledgeGap).toHaveBeenCalledTimes(1);
    const gapCall = createKnowledgeGap.mock.calls[0][0];
    expect(gapCall).toMatchObject({
      tenantId: "gw",
      question: TRIGGER_MESSAGE,
      channel: "telegram",
      leadId: null,
    });
    // conversationId is the persisted inbound row's id.
    const { conversations } = await getConversations(null, { channel: "telegram" });
    const inbound = conversations.find(
      (row) => row.role === "user" && row.externalUserId === "u-intro",
    );
    expect(inbound).toBeTruthy();
    expect(gapCall.conversationId).toBe(inbound.id);

    expect(createNotification).toHaveBeenCalledTimes(1);
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "gw",
        type: "knowledge_gap",
        title: "سؤال محتاج إجابة من فريقك",
        body: TRIGGER_MESSAGE,
      }),
    );

    // Non-intro turn: the ask-and-learn reply is served as-is.
    await upsertChannelSession({
      tenantId: "gw",
      channel: "telegram",
      externalUserId: "u-mid",
      state: { conversationState: { step: "location", data: {}, extractedData: {} } },
    });
    const mid = await handleChannelMessage({
      tenantId: "gw",
      channel: "telegram",
      externalUserId: "u-mid",
      message: TRIGGER_MESSAGE,
    });
    expect(mid.reply).toBe(ASK_AND_LEARN_REPLY);
    expect(createKnowledgeGap).toHaveBeenCalledTimes(2);
  });
});