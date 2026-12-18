import { beforeEach, describe, expect, it } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { hasKnowledgeIntent, maybeAnswerKnowledge } from "../lib/knowledge/answer.js";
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
