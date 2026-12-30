import { describe, expect, it, vi, afterEach } from "vitest";

// Pin the default event sink: recordGuardrailViolation defaults to db-service's
// insertLLMEvent. Only insertLLMEvent is replaced; the rest of the module (and
// knowledge/service.js, which also imports it) loads for real.
vi.mock("../lib/db-service.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, insertLLMEvent: vi.fn(async () => ({ id: "mock-event" })) };
});

import { insertLLMEvent } from "../lib/db-service.js";
import {
  ASK_AND_LEARN_REPLY,
  buildContextBlock,
  buildGuardrailSystemPrompt,
  checkArabic,
  checkGrounding,
  checkOffTopic,
  evaluateGuardrails,
  injectTenantContext,
  normalizeDigits,
  recordGuardrailViolation,
} from "../lib/llm/guardrails.js";

// ---- Fixtures mirroring searchKnowledge output shapes -----------------------

const CATALOG_ROW = {
  type: "row",
  tenantId: "tenant-1",
  fileId: "file-1",
  fileName: "الكتالوج.xlsx",
  score: 0.5,
  data: {
    name: "شقة 120 م التجمع",
    price: "3500000",
    location: "التجمع الخامس",
    area: "120",
    bedrooms: "3",
    type: "سكني",
    status: "متاحة",
  },
};

const MANUAL_QA_ROW = {
  type: "row",
  tenantId: "tenant-1",
  fileId: "file-2",
  fileName: "أسئلة وأجوبة يدوية",
  score: 0.4,
  data: { question: "إيه مواعيد الشغل؟", answer: "من 9 الصبح لـ 9 بالليل" },
};

const CHUNK_RESULT = {
  type: "chunk",
  tenantId: "tenant-1",
  fileId: "file-3",
  fileName: "بروفايل.pdf",
  score: 0.3,
  content: "  شركة رائدة في التطوير العقاري منذ 2010. ",
  chunkIndex: 4,
  pageNumber: 2,
};

const FILES = [{ id: "file-1", name: "الكتالوج.xlsx", fileType: "excel", updatedAt: "2026-12-01" }];

const COMPANY = "دار السكن";

afterEach(() => {
  vi.restoreAllMocks();
});

// ---- Ask-and-learn constant -------------------------------------------------

describe("ASK_AND_LEARN_REPLY", () => {
  it("is the exact pinned ask-and-learn reply", () => {
    expect(ASK_AND_LEARN_REPLY).toBe("تمام، سجّلت سؤالك — هسأل الفريق وأرجعلك بأسرع وقت 👍");
  });
});

// ---- Prompt contract ---------------------------------------------------------

describe("buildGuardrailSystemPrompt", () => {
  const contextBlock = "- شقة 120 م التجمع — 3500000 — التجمع الخامس";

  it("identifies the assistant as the tenant company and never says YS AI", () => {
    const prompt = buildGuardrailSystemPrompt({ companyName: COMPANY, contextBlock });
    expect(prompt).toContain(COMPANY);
    expect(prompt).not.toContain("YS AI");
  });

  it("embeds the supplied context block verbatim", () => {
    const prompt = buildGuardrailSystemPrompt({ companyName: COMPANY, contextBlock });
    expect(prompt).toContain(contextBlock);
  });

  it("states the cannotAnswer contract for answers not in the context", () => {
    const prompt = buildGuardrailSystemPrompt({ companyName: COMPANY, contextBlock });
    expect(prompt).toContain("cannotAnswer");
    expect(prompt).toContain('{ "reply": "", "cannotAnswer": true }');
  });

  it("states the one-question rule", () => {
    const prompt = buildGuardrailSystemPrompt({ companyName: COMPANY, contextBlock });
    expect(prompt).toContain("سؤال واحد");
  });

  it("uses the off-topic refusal phrase with the company name", () => {
    const prompt = buildGuardrailSystemPrompt({ companyName: COMPANY, contextBlock });
    expect(prompt).toContain(`أنا هنا أساعدك في عقارات ${COMPANY} فقط`);
  });

  it("swaps the industry word per the industry map", () => {
    expect(
      buildGuardrailSystemPrompt({ companyName: "عيادة النور", industry: "clinic", contextBlock: "x" }),
    ).toContain("أنا هنا أساعدك في خدمات العيادة عيادة النور فقط");
    expect(
      buildGuardrailSystemPrompt({ companyName: "بيتزا الحل", industry: "restaurant", contextBlock: "x" }),
    ).toContain("أنا هنا أساعدك في مطعم بيتزا الحل فقط");
  });

  it("falls back to the raw industry string for unmapped industries", () => {
    const prompt = buildGuardrailSystemPrompt({
      companyName: "حيواندود",
      industry: "pet-shop",
      contextBlock: "x",
    });
    expect(prompt).toContain("أنا هنا أساعدك في pet-shop حيواندود فقط");
  });

  it("defaults the industry to real-estate", () => {
    const prompt = buildGuardrailSystemPrompt({ companyName: COMPANY, contextBlock });
    expect(prompt).toContain("أنا هنا أساعدك في عقارات");
  });

  it("requires Egyptian dialect and mirrors the client dialect when detectable", () => {
    const prompt = buildGuardrailSystemPrompt({ companyName: COMPANY, contextBlock });
    expect(prompt).toContain("باللهجة المصرية");
    expect(prompt).toContain("قلّد لهجته");
  });

  it("says no reference sources are available when the context block is empty — without mandating cannotAnswer", () => {
    const prompt = buildGuardrailSystemPrompt({ companyName: COMPANY, contextBlock: "" });
    // The honest marker stays…
    expect(prompt).toContain("مفيش أي سياق");
    // …the cannotAnswer contract still exists (scoped to specific unanswered
    // factual questions), but the old catastrophic mandate — "the only
    // possible and honest answer is cannotAnswer: true" for EVERY empty-context
    // turn — is gone. That mandate made real models answer greetings,
    // discovery and off-topic requests with the ask-and-learn gap reply.
    expect(prompt).toContain("cannotAnswer");
    expect(prompt).not.toContain("الإجابة الوحيدة الممكنة والصادقة هي");
    // The five-mode policy takes over instead: greetings and discovery are
    // explicitly forbidden from returning cannotAnswer.
    expect(prompt).toContain("ممنوع ترجع بـ cannotAnswer: true في التحية أبداً");
    expect(prompt).toContain("ممنوع ترجع بـ cannotAnswer: true في الاكتشاف أبداً");
  });

  it("does not claim missing context when a block is supplied", () => {
    const prompt = buildGuardrailSystemPrompt({ companyName: COMPANY, contextBlock });
    expect(prompt).not.toContain("مفيش أي سياق");
  });
});

// ---- Context block -----------------------------------------------------------

describe("buildContextBlock", () => {
  it("renders a catalogue row as name + price + location + key fields", () => {
    const block = buildContextBlock({ results: [CATALOG_ROW], files: [] });
    expect(block).toContain("شقة 120 م التجمع");
    expect(block).toContain("3500000");
    expect(block).toContain("التجمع الخامس");
    expect(block).toContain("المساحة 120 م²");
    expect(block).toContain("3 غرف");
  });

  it("renders a manual Q&A row as س: / ج:", () => {
    const block = buildContextBlock({ results: [MANUAL_QA_ROW], files: [] });
    expect(block).toBe("س: إيه مواعيد الشغل؟ / ج: من 9 الصبح لـ 9 بالليل");
  });

  it("renders a chunk excerpt with page and file source", () => {
    const block = buildContextBlock({ results: [CHUNK_RESULT], files: [] });
    expect(block).toContain("شركة رائدة في التطوير العقاري منذ 2010.");
    expect(block).toContain("صفحة 2");
    expect(block).toContain("بروفايل.pdf");
  });

  it("trims long chunk excerpts and marks the cut with an ellipsis", () => {
    const long = { ...CHUNK_RESULT, content: `   ${"نص تفصيلي عن المشروع ".repeat(30)}   ` };
    const block = buildContextBlock({ results: [long], files: [] });
    expect(block).toContain("…");
    expect(block).toContain("نص تفصيلي عن المشروع");
    expect(block.length).toBeLessThan(long.content.trim().length);
  });

  it("lists source file names when files are supplied", () => {
    const block = buildContextBlock({ results: [CATALOG_ROW], files: FILES });
    expect(block).toContain("المصادر: الكتالوج.xlsx");
  });

  it("returns an empty string when nothing matched", () => {
    expect(buildContextBlock({ results: [], files: [] })).toBe("");
    expect(buildContextBlock({ results: [null, { type: "row" }], files: [] })).toBe("");
    expect(buildContextBlock({})).toBe("");
  });

  it("silently truncates the whole block at maxChars", () => {
    const manyRows = Array.from({ length: 30 }, (_, index) => ({
      type: "row",
      data: { name: `شقة رقم ${index + 1}`, price: `${1000000 + index}`, location: "التجمع الخامس" },
    }));
    const truncated = buildContextBlock({ results: manyRows, maxChars: 80 });
    expect(truncated.length).toBeLessThanOrEqual(80);
    expect(truncated.startsWith("- شقة رقم 1")).toBe(true);
    // The default bound is 4000 chars.
    expect(buildContextBlock({ results: manyRows }).length).toBeLessThanOrEqual(4000);
  });
});

// ---- Tenant context injection --------------------------------------------------

describe("injectTenantContext", () => {
  it("calls searchKnowledge with tenant/query/limit and returns block, matched and results", async () => {
    const search = vi.fn(async () => ({
      results: [CATALOG_ROW, MANUAL_QA_ROW],
      files: FILES,
      matched: true,
    }));
    const out = await injectTenantContext({
      tenantId: "tenant-1",
      query: "شقة في التجمع",
      limit: 3,
      searchKnowledge: search,
    });
    expect(search).toHaveBeenCalledWith({ tenantId: "tenant-1", query: "شقة في التجمع", limit: 3 });
    expect(out.matched).toBe(true);
    expect(out.results).toHaveLength(2);
    expect(out.block).toContain("3500000");
    expect(out.block).toContain("س: إيه مواعيد الشغل؟");
  });

  it("defaults the search limit to 5 and yields an empty block when nothing matched", async () => {
    const search = vi.fn(async () => ({ results: [], files: [], matched: false }));
    const out = await injectTenantContext({ tenantId: "tenant-1", query: "معلومة غامضة", searchKnowledge: search });
    expect(search).toHaveBeenCalledWith({ tenantId: "tenant-1", query: "معلومة غامضة", limit: 5 });
    expect(out.block).toBe("");
    expect(out.matched).toBe(false);
    expect(out.results).toEqual([]);
  });
});

// ---- Digit normalization ---------------------------------------------------------

describe("normalizeDigits", () => {
  it("converts Arabic-Indic digits to ASCII", () => {
    expect(normalizeDigits("٣٥٠٠٠٠٠")).toBe("3500000");
    expect(normalizeDigits("السعر ٣٥٠٠٠٠٠ جنيه")).toBe("السعر 3500000 جنيه");
  });

  it("converts Eastern Arabic-Indic digits to ASCII", () => {
    expect(normalizeDigits("۱۲۳")).toBe("123");
    expect(normalizeDigits("معايا ۳۵۰۰۰۰۰")).toBe("معايا 3500000");
  });

  it("leaves text without digits untouched", () => {
    expect(normalizeDigits("no digits here")).toBe("no digits here");
    expect(normalizeDigits("")).toBe("");
    expect(normalizeDigits(null)).toBe("");
    expect(normalizeDigits(undefined)).toBe("");
  });
});

// ---- Grounding post-check --------------------------------------------------------

describe("checkGrounding", () => {
  it("passes a reply citing a price present in the context", () => {
    const result = checkGrounding({
      reply: "السعر 3500000 جنيه في التجمع الخامس",
      contextText: "شقة 120 م التجمع — 3500000 — التجمع الخامس",
    });
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("does not false-positive on grounded numbers with thousands separators", () => {
    expect(
      checkGrounding({ reply: "السعر 3,500,000 جنيه", contextText: "السعر 3500000 جنيه" }).ok,
    ).toBe(true);
    expect(
      checkGrounding({ reply: "السعر 3500000 جنيه", contextText: "السعر 3,500,000 جنيه" }).ok,
    ).toBe(true);
  });

  it("flags an invented number with its normalized value (ASCII and Arabic-Indic alike)", () => {
    const contextText = "السعر 2000000 جنيه";
    const ascii = checkGrounding({ reply: "السعر 3,500,000 جنيه", contextText });
    expect(ascii.ok).toBe(false);
    expect(ascii.violations).toContainEqual({ type: "number", value: "3500000" });
    const indic = checkGrounding({ reply: "السعر ٣٥٠٠٠٠٠ جنيه", contextText });
    expect(indic.violations).toContainEqual({ type: "number", value: "3500000" });
  });

  it("normalizes digits on the context side too", () => {
    expect(
      checkGrounding({ reply: "السعر 3500000 جنيه", contextText: "السعر ٣٥٠٠٠٠٠ جنيه" }).ok,
    ).toBe(true);
  });

  it("passes date tokens present in the context (ISO, slash and Arabic month)", () => {
    const contextText = "التسليم 2026-06-30 — الحجز من 25/12/2026 — مفتوحين من يناير 2026";
    expect(checkGrounding({ reply: "التسليم 2026-06-30", contextText }).ok).toBe(true);
    expect(checkGrounding({ reply: "الحجز من 25/12/2026", contextText }).ok).toBe(true);
    expect(checkGrounding({ reply: "مفتوحين من يناير 2026", contextText }).ok).toBe(true);
  });

  it("flags date tokens absent from the context", () => {
    const contextText = "التسليم خلال شهر من التعاقد";
    expect(
      checkGrounding({ reply: "التسليم 2026-06-30", contextText }).violations,
    ).toContainEqual({ type: "date", value: "2026-06-30" });
    expect(
      checkGrounding({ reply: "الحجز من 25/12/2026", contextText }).violations,
    ).toContainEqual({ type: "date", value: "25/12/2026" });
    expect(
      checkGrounding({ reply: "مفتوحين من يناير 2026", contextText }).violations,
    ).toContainEqual({ type: "date", value: "يناير 2026" });
  });

  it("passes unit-ids present in the context", () => {
    expect(
      checkGrounding({ reply: "شقة 120 متاحة", contextText: "شقة 120 — 3500000 جنيه" }).ok,
    ).toBe(true);
  });

  it("flags unit-ids absent from the context", () => {
    const result = checkGrounding({ reply: "شقة 999 متاحة", contextText: "شقة 120 — 3500000 جنيه" });
    expect(result.ok).toBe(false);
    expect(result.violations).toContainEqual({ type: "unit", value: "شقة 999" });
  });

  it("flags every cited number when no context is available", () => {
    const result = checkGrounding({ reply: "السعر 3500000 جنيه", contextText: "" });
    expect(result.ok).toBe(false);
    expect(result.violations).toContainEqual({ type: "number", value: "3500000" });
  });

  it("passes a reply with nothing citable even without context", () => {
    expect(checkGrounding({ reply: "أهلاً بيك، تحت أمرك", contextText: "" }).ok).toBe(true);
  });

  it("reports each distinct miss once", () => {
    const result = checkGrounding({ reply: "السعر 3500000 جنيه و3500000 دولار", contextText: "معلومة" });
    expect(
      result.violations.filter((violation) => violation.type === "number" && violation.value === "3500000"),
    ).toHaveLength(1);
  });
});

// ---- Off-topic post-check -----------------------------------------------------------

describe("checkOffTopic", () => {
  it("flags an off-topic reply via the shared pattern", () => {
    const result = checkOffTopic("تمام، اعملي موقع ليك");
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].type).toBe("off_topic");
  });

  it("passes an on-topic grounded reply", () => {
    const result = checkOffTopic("السعر 3500000 جنيه في التجمع الخامس");
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });
});

// ---- Arabic-script post-check ----------------------------------------------------------

describe("checkArabic", () => {
  it("flags an English-only reply", () => {
    const result = checkArabic("The price is 3500000 EGP");
    expect(result.ok).toBe(false);
    expect(result.violations[0].type).toBe("not_arabic");
  });

  it("passes a reply containing Arabic script", () => {
    const result = checkArabic("السعر 3500000 جنيه");
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });
});

// ---- Aggregation -------------------------------------------------------------------------

describe("evaluateGuardrails", () => {
  it("is ok when grounding, off-topic and Arabic all pass", () => {
    const result = evaluateGuardrails({
      reply: "السعر 3500000 جنيه — شقة 120 متاحة",
      contextText: "شقة 120 — 3500000 جنيه",
    });
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("aggregates grounding and off-topic violations", () => {
    const result = evaluateGuardrails({ reply: "اعملي موقع، السعر 9999999", contextText: "السعر 3500000" });
    expect(result.ok).toBe(false);
    const types = result.violations.map((violation) => violation.type);
    expect(types).toContain("off_topic");
    expect(types).toContain("number");
  });

  it("aggregates the dialect violation", () => {
    const result = evaluateGuardrails({ reply: "The price is 3500000", contextText: "3500000" });
    expect(result.ok).toBe(false);
    expect(result.violations.map((violation) => violation.type)).toContain("not_arabic");
  });
});

// ---- Violation recording -------------------------------------------------------------------------

describe("recordGuardrailViolation", () => {
  it("writes a sanitized guardrail_violation event through the injected sink", async () => {
    const sink = vi.fn(async () => ({}));
    await recordGuardrailViolation({
      tenantId: "tenant-1",
      providerName: "groq",
      model: "llama-3.1-70b-versatile",
      violations: [
        { type: "number", value: "3500000" },
        { type: "unit", value: "شقة 999" },
      ],
      insertEvent: sink,
    });
    expect(sink).toHaveBeenCalledTimes(1);
    const [event] = sink.mock.calls[0];
    expect(event).toMatchObject({
      tenantId: "tenant-1",
      providerName: "groq",
      model: "llama-3.1-70b-versatile",
      eventType: "guardrail_violation",
    });
    expect(event.detail.length).toBeLessThanOrEqual(200);
    const detail = JSON.parse(event.detail);
    expect(detail.types).toEqual(["number", "unit"]);
    expect(detail.values).toContain("3500000");
    expect(detail.values).toContain("شقة 999");
  });

  it("bounds the detail and never carries long payloads", async () => {
    const sink = vi.fn(async () => ({}));
    await recordGuardrailViolation({
      tenantId: "tenant-1",
      violations: [
        { type: "number", value: "3500000" },
        { type: "unit", value: `شقة ${"9".repeat(300)}` },
      ],
      insertEvent: sink,
    });
    const detail = sink.mock.calls[0][0].detail;
    expect(detail.length).toBeLessThanOrEqual(200);
    const parsed = JSON.parse(detail);
    expect(parsed.types).toEqual(["number", "unit"]);
    expect(parsed.values[0]).toBe("3500000");
    expect(parsed.values[1].length).toBeLessThanOrEqual(60);
  });

  it("swallows sink errors and logs them instead of throwing", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      recordGuardrailViolation({
        tenantId: "tenant-1",
        violations: [{ type: "number", value: "1" }],
        insertEvent: async () => {
          throw new Error("db down");
        },
      }),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("defaults its sink to db-service insertLLMEvent", async () => {
    await recordGuardrailViolation({
      tenantId: "tenant-default",
      providerName: "groq",
      model: "llama-3.1-70b-versatile",
      violations: [{ type: "number", value: "3500000" }],
    });
    expect(insertLLMEvent).toHaveBeenCalledTimes(1);
    const [event] = insertLLMEvent.mock.calls[0];
    expect(event).toMatchObject({
      tenantId: "tenant-default",
      providerName: "groq",
      model: "llama-3.1-70b-versatile",
      eventType: "guardrail_violation",
    });
    expect(JSON.parse(event.detail).types).toEqual(["number"]);
  });
});