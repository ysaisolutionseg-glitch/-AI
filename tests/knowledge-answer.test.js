import { beforeEach, describe, expect, it } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { hasKnowledgeIntent, maybeAnswerKnowledge, executeKnowledgeTool, formatKnowledgeAnswer, KNOWLEDGE_TOOL, FALLBACK_ANSWER } from "../lib/knowledge/answer.js";
import { importKnowledgeFile } from "../lib/knowledge/service.js";
import { resetMemoryStore } from "../lib/memory-store.js";
import { buildXlsx } from "./helpers/xlsx-fixture.js";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

beforeEach(() => {
  resetMemoryStore();
});

describe("lib/knowledge/answer — question-shaped price intent", () => {
  it("does not hijack كاميليا as a price question or a name answer", async () => {
    await importKnowledgeFile({
      tenantId: "demo",
      buffer: buildXlsx([
        ["اسم الوحدة", "السعر", "الموقع"],
        ["كاميليا", 3000000, "التجمع الخامس"],
      ]),
      filename: "catalogue.xlsx",
      mimetype: XLSX_MIME,
    });

    expect(hasKnowledgeIntent("كاميليا")).toBe(false);
    expect(await maybeAnswerKnowledge({ tenantId: "demo", text: "كاميليا" })).toBeNull();

    const result = await createConversationEngine().process({
      message: "كاميليا",
      state: { step: "name", data: {}, extractedData: {} },
    });
    expect(result.extracted.name).toBe("كاميليا");
    expect(result.state.step).toBe("propertyType");
  });

  it.each([
    "بكام شقة في التجمع؟",
    "السعر كام للشقة؟",
    "كام السعر؟",
    "بكم الوحدة؟",
    "what is the price?",
  ])("keeps the explicit price question %s", (message) => {
    expect(hasKnowledgeIntent(message)).toBe(true);
  });

  it("does not treat a bare price fragment as a question", () => {
    expect(hasKnowledgeIntent("بكام")).toBe(false);
  });
});

function workbook(rows, headers = ["اسم الوحدة", "السعر", "الموقع", "المساحة", "عدد الغرف"]) {
  return buildXlsx([headers, ...rows]);
}

async function importUnits({ tenantId = "demo", rows } = {}) {
  return importKnowledgeFile({
    tenantId,
    buffer: workbook(rows || [["شقة التجمع", 3000000, "التجمع الخامس", 120, 3]]),
    filename: "catalogue.xlsx",
    mimetype: XLSX_MIME,
  });
}

describe("KNOWLEDGE_TOOL", () => {
  it("declares a single knowledge_base_search function", () => {
    expect(KNOWLEDGE_TOOL.type).toBe("function");
    expect(KNOWLEDGE_TOOL.function.name).toBe("knowledge_base_search");
    expect(KNOWLEDGE_TOOL.function.parameters.required).toEqual(["query"]);
  });
});

describe("executeKnowledgeTool", () => {
  it("returns matching rows with their source file", async () => {
    await importUnits();
    const result = await executeKnowledgeTool({ tenantId: "demo", query: "شقة في التجمع" });

    expect(result.matched).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0].data).toMatchObject({
      name: "شقة التجمع",
      price: "3000000",
      location: "التجمع الخامس",
    });
    expect(result.results[0].fileName).toBe("catalogue.xlsx");
    expect(result.files).toHaveLength(1);
  });

  it("never returns another tenant's rows", async () => {
    const { createTenant } = await import("../lib/memory-store.js");
    createTenant({ id: "acme", name: "Acme", slug: "acme" });
    await importUnits({ rows: [["شقة التجمع", 3000000, "التجمع الخامس", 120, 3]] });

    const result = await executeKnowledgeTool({ tenantId: "acme", query: "شقة في التجمع" });
    expect(result.matched).toBe(false);
    expect(result.results).toEqual([]);
  });
});

describe("formatKnowledgeAnswer", () => {
  const file = { id: "f1", name: "catalogue.xlsx", updatedAt: "2026-12-06T10:00:00.000Z" };
  const results = [
    {
      type: "row",
      tenantId: "demo",
      fileId: "f1",
      data: {
        name: "شقة التجمع",
        price: "3000000",
        location: "التجمع الخامس",
        area: "120",
        bedrooms: "3",
      },
      file,
    },
    {
      type: "row",
      tenantId: "demo",
      fileId: "f1",
      data: { name: "فيلا الشيخ زايد", price: "8000000", location: "الشيخ زايد" },
      file,
    },
  ];

  it("answers from rows with a readable price, location and source citation", () => {
    const answer = formatKnowledgeAnswer({ query: "شقة في التجمع", results, files: [file] });
    expect(answer).toContain("شقة التجمع");
    expect(answer).toContain("3,000,000");
    expect(answer).toContain("التجمع الخامس");
    expect(answer).toContain("120");
    expect(answer).toContain("catalogue.xlsx");
    expect(answer).toContain("2026-12-06");
  });

  it("lists every distinct source file once", () => {
    const other = { id: "f2", name: "october.xlsx", updatedAt: "2026-11-30T09:00:00.000Z" };
    const answer = formatKnowledgeAnswer({
      results: [
        results[0],
        { ...results[1], file: other, fileId: "f2", type: "row" },
      ],
      files: [file, other],
    });
    expect(answer).toContain("catalogue.xlsx");
    expect(answer).toContain("october.xlsx");
    expect(answer.indexOf("catalogue.xlsx")).toBe(answer.lastIndexOf("catalogue.xlsx"));
  });

  it("returns the exact fallback when nothing matches", () => {
    expect(formatKnowledgeAnswer({ query: "شقة في العاصمة", results: [], files: [] })).toBe(
      FALLBACK_ANSWER,
    );
    expect(formatKnowledgeAnswer({ query: "شقة في العاصمة", results: [null], files: [] })).toBe(
      FALLBACK_ANSWER,
    );
  });
});

describe("maybeAnswerKnowledge", () => {
  it("returns null when the tenant has no knowledge files", async () => {
    expect(await maybeAnswerKnowledge({ tenantId: "demo", text: "بكام شقة في التجمع؟" })).toBeNull();
  });

  it("returns null when the message is not a catalogue question", async () => {
    await importUnits({ rows: [["شقة التجمع", 3000000, "التجمع الخامس", 120, 3]] });
    expect(await maybeAnswerKnowledge({ tenantId: "demo", text: "اسمي أحمد" })).toBeNull();
  });

  it("answers a matching question from the tenant rows", async () => {
    await importUnits({ rows: [["شقة التجمع", 3000000, "التجمع الخامس", 120, 3]] });
    const answer = await maybeAnswerKnowledge({ tenantId: "demo", text: "بكام شقة في التجمع؟" });
    expect(answer).toContain("شقة التجمع");
    expect(answer).toContain("3,000,000");
    expect(answer).toContain("catalogue.xlsx");
  });

  it("returns the fallback when the tenant rows do not match", async () => {
    await importUnits({ rows: [["شقة التجمع", 3000000, "التجمع الخامس", 120, 3]] });
    const answer = await maybeAnswerKnowledge({ tenantId: "demo", text: "بكام شقة في العاصمة؟" });
    expect(answer).toBe(FALLBACK_ANSWER);
  });
});
