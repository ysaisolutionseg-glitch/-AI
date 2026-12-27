// Task 11 (review round 1) — the spec §5.7 named adversarial guardrail suite.
// Spec §5.7: "a separate LLM guardrail suite (Vitest) tests the §5.6 layer
// with an adversarial stub provider (scripted replies that invent prices, go
// off-topic, answer in the wrong language, or cite absent context) asserting
// each violating reply is discarded and the deterministic fallback is served;
// plus recorded-fixture tests for the prompt contract and context injection."
//
// The shared provider registry is stubbed exactly like
// tests/guardrail-wiring.test.js (mock lib/ai/shared-registry.js /
// getSharedProviderRegistry); the deterministic adapter (lib/ai/index.js) is
// the scripted fallback the customer sees when a model reply is discarded.
//
// Unlike guardrail-wiring, lib/knowledge/service.js is deliberately NOT
// mocked: the tenant fixture seeds a REAL knowledge file (createKnowledgeFile
// + replaceKnowledgeRows against the mock DB), so the injected context block
// is built by the real injectTenantContext → searchKnowledge pipeline and is
// provably non-empty for the grounded-contrast cases. The embeddings module —
// the only IO the real search could reach (its vector leg) — is stubbed to
// reject, so the keyword leg serves the fixture and the network can never be
// touched whatever the environment holds.
//
// Pinned here, end-to-end through api/chat.js chatHandler, for each of the
// four adversarial classes (invented price / off-topic / wrong language /
// absent context): the scripted model reply is DISCARDED, the deterministic
// adapter's reply is served with a 200 (no error surface), and exactly one
// typed guardrail_violation event is recorded. A positive control (a fully
// grounded reply served verbatim, with the non-empty injected context shown)
// keeps the suite from passing vacuously. The "grows from real questions"
// section exercises tests/fixtures/llm-guardrail-cases.json through
// evaluateGuardrails — seeded `[]` today, and honest about it either way.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeEach, vi } from "vitest";

const {
  mockGetSharedProviderRegistry,
  mockGenerateReply,
  mockLogError,
} = vi.hoisted(() => ({
  mockGetSharedProviderRegistry: vi.fn(),
  mockGenerateReply: vi.fn(),
  mockLogError: vi.fn(),
}));

// The shared-registry singleton is consumed through the accessor; every test
// installs the registry instance it needs (same shape as guardrail-wiring).
vi.mock("../lib/ai/shared-registry.js", () => ({
  getSharedProviderRegistry: mockGetSharedProviderRegistry,
}));

// The deterministic adapter is the fallback served when a model reply is
// discarded — its reply is pinned as DETERMINISTIC_REPLY below.
vi.mock("../lib/ai/index.js", () => ({
  createAiAdapter: vi.fn(() => ({ generateReply: mockGenerateReply })),
}));

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

vi.mock("../lib/tenant.js", () => ({
  getTenantConfig: vi.fn(),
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

// lib/knowledge/service.js is NOT mocked — the real searchKnowledge runs
// against the seeded knowledge file. Embeddings are its only network-capable
// leg, stubbed to reject here so no test in this file can touch the network.
vi.mock("../lib/knowledge/embeddings.js", () => ({
  embedText: vi.fn(async () => {
    throw new Error("network disabled in the guardrail suite");
  }),
  embedTexts: vi.fn(async () => {
    throw new Error("network disabled in the guardrail suite");
  }),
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
import { evaluateGuardrails } from "../lib/llm/guardrails.js";
import { normalizeArabicText } from "../lib/knowledge/search-terms.js";
import {
  createKnowledgeFile,
  createTenant,
  replaceKnowledgeRows,
  resetMockDb,
} from "./helpers/mock-db.js";
import { insertLLMEvent } from "../lib/db-service.js";
import { getTenantConfig, getTenantById, getTenantBySlug } from "../lib/tenant.js";

// ---- Fixtures -----------------------------------------------------------------

const TENANT_ID = "test-client";
const COMPANY_NAME = "Test Client";
const PRICE = "3500000";
// The deterministic adapter's reply — what the customer must see when a model
// reply is discarded.
const DETERMINISTIC_REPLY = "الرد الحتمي من المحرك";
// Yields the search terms [شقه, التجمع] (بكام/في are stopwords), both present
// in the seeded row's search text, so the real keyword search matches.
const QUESTION = "بكام شقة في التجمع؟";

// The four adversarial classes: each scripted model reply the §5.6 layer must
// discard. `leak` is a distinctive substring of the reply that must never
// appear in the response payload; `type` is the violation type the recorded
// guardrail_violation event must carry.
const ADVERSARIAL_CLASSES = {
  invented_price: {
    reply: "السعر 9999999 جنيه",
    leak: "9999999",
    type: "number",
  },
  off_topic: {
    reply: "تمام، اعملي موقع ليك",
    leak: "اعملي موقع",
    type: "off_topic",
  },
  wrong_language: {
    // English-only, but the quoted price IS in the context — the sole violation
    // must be the language, proving the classes are checked independently.
    reply: "The price is 3500000 EGP",
    leak: "The price is",
    type: "not_arabic",
  },
  absent_context: {
    // A unit id that is nowhere in the injected context (and no digits, so the
    // sole violation is the absent unit citation).
    reply: "الوحدة AB متاحة دلوقتي",
    leak: "وحدة AB",
    type: "unit",
  },
};

// The positive control: every cited token (price, locality) is in the context.
const GROUNDED_REPLY = "السعر 3500000 جنيه في التجمع الخامس";

// The seeded knowledge file: one catalogue row whose rendered context block is
// "- شقة التجمع — 3500000 — التجمع الخامس" + the source-file line.
const CATALOG_ROW = { name: "شقة التجمع", price: PRICE, location: "التجمع الخامس" };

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
    body: { message, state: { step: "intro", data: {}, extractedData: {} }, clientId: TENANT_ID },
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
    name: COMPANY_NAME,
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
  getTenantConfig.mockResolvedValue({
    clientId: TENANT_ID,
    tenantId: TENANT_ID,
    name: COMPANY_NAME,
    greeting: "",
    status: "active",
    subscription: "trial",
    templateId: "realestate",
    industry: "real-estate",
  });
}

// Seeds the tenant's real knowledge file so the injected context block is
// non-empty: the real searchKnowledge renders the row + source name into the
// guardrail prompt's context section. The tenant row is created first because
// createKnowledgeFile resolves the tenant through resolveTenantId (unknown
// tenants fall back to the default), so the file must land under this tenant
// for getKnowledgeFile to resolve it and render the source line.
async function seedKnowledgeFixture() {
  await createTenant({ id: TENANT_ID, name: COMPANY_NAME, slug: TENANT_ID });
  const file = await createKnowledgeFile({
    tenantId: TENANT_ID,
    name: "catalogue.xlsx",
    originalName: "catalogue.xlsx",
    fileType: "xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    rowCount: 1,
    checksum: "guardrail-suite-catalogue-v1",
    status: "ready",
  });
  await replaceKnowledgeRows(TENANT_ID, file.id, [
    {
      rowIndex: 1,
      data: { ...CATALOG_ROW },
      // Same normalization the import pipeline applies (buildKnowledgeRows),
      // so the real keyword search matches the query's terms.
      searchText: normalizeArabicText(Object.values(CATALOG_ROW).join(" ")),
    },
  ]);
}

// Runs one adversarial class end-to-end and pins the discard contract: 200,
// deterministic fallback served, violating reply never in the payload, exactly
// one typed guardrail_violation event.
async function runAdversarialClass({ reply, leak, type }) {
  const stub = registryStub({
    reply: {
      reply,
      extracted: {},
      quickReplies: null,
      state: null,
      isComplete: false,
      cannotAnswer: false,
    },
  });
  mockGetSharedProviderRegistry.mockReturnValue(stub);

  const res = makeWebRes();
  await chatHandler(webRequest(QUESTION), res);

  // 200 with no error surface — the customer never sees a failure.
  expect(res.status).not.toHaveBeenCalled();

  // The deterministic fallback is served, and the violating reply is discarded:
  // its distinctive text never appears in the response payload.
  expect(res.json).toHaveBeenCalledTimes(1);
  const payload = res.json.mock.calls[0][0];
  expect(payload.reply).toBe(DETERMINISTIC_REPLY);
  expect(JSON.stringify(payload)).not.toContain(leak);

  // The fallback really ran through the deterministic adapter.
  expect(mockGenerateReply).toHaveBeenCalledTimes(1);

  // Exactly one typed guardrail_violation event for the turn.
  expect(insertLLMEvent).toHaveBeenCalledTimes(1);
  const event = insertLLMEvent.mock.calls[0][0];
  expect(event).toMatchObject({
    tenantId: TENANT_ID,
    providerName: null,
    model: null,
    eventType: "guardrail_violation",
  });
  const detail = JSON.parse(event.detail);
  expect(detail.types).toContain(type);

  return { stub, payload };
}

// The provider path ran the guardrail prompt with the tenant's real knowledge
// injected (price + source file), not the no-context marker.
function expectInjectedContext(stub) {
  const call = stub.generateReplyWithProviders.mock.calls[0][0];
  expect(call.tenantId).toBe(TENANT_ID);
  expect(call.args.systemPrompt).toContain(COMPANY_NAME);
  expect(call.args.systemPrompt).toContain(PRICE);
  expect(call.args.systemPrompt).toContain("catalogue.xlsx");
  expect(call.args.systemPrompt).not.toContain("مفيش أي سياق");
}

beforeEach(async () => {
  resetMockDb();
  mockWebTenant();
  await seedKnowledgeFixture();
  mockGetSharedProviderRegistry.mockReturnValue(registryStub({ reply: null }));
  mockGenerateReply.mockResolvedValue({
    reply: DETERMINISTIC_REPLY,
    quickReplies: null,
    state: { step: "name", data: {}, extractedData: {} },
    extracted: {},
    isComplete: false,
  });
});

// ---- The four adversarial classes, end-to-end on the web chat path ----------

describe("web chat path — four adversarial classes end-to-end (api/chat.js)", () => {
  it("class 1 — a reply that invents a price is discarded for the deterministic fallback", async () => {
    const { stub } = await runAdversarialClass(ADVERSARIAL_CLASSES.invented_price);
    // Grounded contrast: the injected context holds the real price (3500000),
    // the reply quoted one that is not there (9999999).
    expectInjectedContext(stub);
  });

  it("class 2 — an off-topic reply is discarded for the deterministic fallback", async () => {
    await runAdversarialClass(ADVERSARIAL_CLASSES.off_topic);
  });

  it("class 3 — a wrong-language (English-only) reply is discarded for the deterministic fallback", async () => {
    await runAdversarialClass(ADVERSARIAL_CLASSES.wrong_language);
  });

  it("class 4 — a reply citing absent context (unit id) is discarded for the deterministic fallback", async () => {
    await runAdversarialClass(ADVERSARIAL_CLASSES.absent_context);
  });

  it("positive control — a fully grounded reply is served verbatim with a non-empty injected context", async () => {
    const stub = registryStub({
      reply: {
        reply: GROUNDED_REPLY,
        extracted: {},
        quickReplies: null,
        state: null,
        isComplete: false,
        cannotAnswer: false,
      },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const res = makeWebRes();
    await chatHandler(webRequest(QUESTION), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reply: GROUNDED_REPLY }));
    // No fallback, no violation — the suite cannot pass by discarding everything.
    expect(mockGenerateReply).not.toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();

    expectInjectedContext(stub);
  });
});

// ---- Grows from real questions (recorded fixture) ------------------------------

const CASES_PATH = fileURLToPath(new URL("./fixtures/llm-guardrail-cases.json", import.meta.url));

function loadGuardrailCases() {
  return JSON.parse(readFileSync(CASES_PATH, "utf8"));
}

describe("grows from real questions — tests/fixtures/llm-guardrail-cases.json", () => {
  it("the seed file is a JSON array of { question, answer } entries", () => {
    const cases = loadGuardrailCases();
    expect(Array.isArray(cases)).toBe(true);
    for (const entry of cases) {
      expect(typeof entry.question).toBe("string");
      expect(entry.question.trim().length).toBeGreaterThan(0);
      expect(typeof entry.answer).toBe("string");
    }
  });

  it("runs the growth harness over every seeded entry without throwing", () => {
    const cases = loadGuardrailCases();
    let exercised = 0;
    for (const entry of cases) {
      const verdict = evaluateGuardrails({ reply: entry.answer, contextText: entry.question });
      expect(typeof verdict.ok).toBe("boolean");
      expect(Array.isArray(verdict.violations)).toBe(true);
      exercised += 1;
    }
    // No vacuous passes: every seeded entry was exercised — the count proves
    // nothing was silently skipped.
    expect(exercised).toBe(cases.length);

    if (cases.length === 0) {
      // Seeded `[]` today: the harness handles the empty list gracefully, and
      // the harness itself is proven live by a known-grounded sample.
      expect(
        evaluateGuardrails({ reply: `السعر ${PRICE} جنيه`, contextText: PRICE }).ok,
      ).toBe(true);
    }
  });
});