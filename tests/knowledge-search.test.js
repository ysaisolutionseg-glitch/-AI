import { describe, it, expect, beforeEach } from "vitest";
import { buildXlsx } from "./helpers/xlsx-fixture.js";
import { createTenant, resetMemoryStore } from "../lib/memory-store.js";
import { importKnowledgeFile } from "../lib/knowledge/service.js";
import {
  KNOWLEDGE_TOOL,
  executeKnowledgeTool,
  formatKnowledgeAnswer,
  hasKnowledgeIntent,
  maybeAnswerKnowledge,
} from "../lib/knowledge/answer.js";
import { FALLBACK_ANSWER } from "../lib/knowledge/answer.js";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function workbook(rows) {
  return buildXlsx([["اسم الوحدة", "السعر", "الموقع", "المساحة", "عدد الغرف"], ...rows]);
}

async function importUnits({ tenantId = "demo", rows, filename = "catalogue.xlsx" } = {}) {
  return importKnowledgeFile({
    tenantId,
    buffer: workbook(rows),
    filename,
    mimetype: XLSX_MIME,
  });
}

beforeEach(() => {
  resetMemoryStore();
});

describe("hasKnowledgeIntent", () => {
  it("detects price, availability and catalogue questions", () => {
    expect(hasKnowledgeIntent("بكام شقة في التجمع؟")).toBe(true);
    expect(hasKnowledgeIntent("عندكم فيلا في الشيخ زايد؟")).toBe(true);
    expect(hasKnowledgeIntent("عايز أعرف الأسعار")).toBe(true);
    expect(hasKnowledgeIntent("ابعتلي الكتالوج")).toBe(true);
    expect(hasKnowledgeIntent("do you have a villa in new cairo?")).toBe(true);
    expect(hasKnowledgeIntent("what is the price of the apartment?")).toBe(true);
  });

  it("does not treat a qualification answer as a catalogue question", () => {
    expect(hasKnowledgeIntent("شقة")).toBe(false);
    expect(hasKnowledgeIntent("فيلا")).toBe(false);
    expect(hasKnowledgeIntent("اسمي أحمد")).toBe(false);
    expect(hasKnowledgeIntent("ميزانيتي 3 مليون")).toBe(false);
    expect(hasKnowledgeIntent("")).toBe(false);
  });
});

describe("KNOWLEDGE_TOOL", () => {
  it("declares a single knowledge_base_search function", () => {
    expect(KNOWLEDGE_TOOL.type).toBe("function");
    expect(KNOWLEDGE_TOOL.function.name).toBe("knowledge_base_search");
    expect(KNOWLEDGE_TOOL.function.parameters.required).toEqual(["query"]);
  });
});

describe("executeKnowledgeTool", () => {
  it("returns matching rows with their source file", async () => {
    await importUnits({ rows: [["شقة التجمع", 3000000, "التجمع الخامس", 120, 3]] });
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
