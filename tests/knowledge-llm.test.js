import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { buildXlsx } from "./helpers/xlsx-fixture.js";
import {
  createTenant,
  getChannelSession,
  resetMockDb,
} from "./helpers/mock-db.js";
import { importKnowledgeFile } from "../lib/knowledge/service.js";
import { handleChannelMessage } from "../lib/conversation/handler.js";
import { FALLBACK_ANSWER } from "../lib/knowledge/answer.js";
import { OpenAiCompatibleAdapter } from "../lib/ai/openai-adapter.js";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

let server;
let baseUrl;

function workbook(rows, headers = ["اسم الوحدة", "السعر", "الموقع"]) {
  return buildXlsx([headers, ...rows]);
}

async function importUnits({ tenantId = "demo", rows } = {}) {
  return importKnowledgeFile({
    tenantId,
    buffer: workbook(rows || [["شقة التجمع", 3000000, "التجمع الخامس"]]),
    filename: "catalogue.xlsx",
    mimetype: XLSX_MIME,
  });
}

async function chat(body) {
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Origin": "http://localhost:3000" },
    body: JSON.stringify(body),
  });
  return { response, json: await response.json() };
}

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

beforeEach(() => {
  resetMockDb();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("channel handler grounding", () => {
  it("answers a catalogue question and keeps the qualification state", async () => {
    await importUnits();
    const first = await handleChannelMessage({
      tenantId: "demo",
      channel: "web",
      externalUserId: "user-1",
      message: "بكام شقة في التجمع؟",
    });

    expect(first.skipped).toBe(false);
    expect(first.reply).toContain("شقة التجمع");
    expect(first.reply).toContain("3,000,000");
    expect(first.reply).toContain("catalogue.xlsx");
    const session = await getChannelSession("demo", "web", "user-1");
    expect(session.state.conversationState?.step).toBeUndefined();
    expect((await getChannelSession("demo", "web", "user-1")).leadId).toBeNull();

    const second = await handleChannelMessage({
      tenantId: "demo",
      channel: "web",
      externalUserId: "user-1",
      message: "مرحبا",
    });
    expect(second.reply).toContain("أهلاً");
    expect((await getChannelSession("demo", "web", "user-1")).state.conversationState.step).toBe(
      "name",
    );
  });

  it("returns the calibrated fallback when nothing matches", async () => {
    await importUnits();
    const result = await handleChannelMessage({
      tenantId: "demo",
      channel: "web",
      externalUserId: "user-2",
      message: "بكام شقة في العاصمة الإدارية؟",
    });
    expect(result.reply).toBe(FALLBACK_ANSWER);
  });

  it("keeps the template flow when the tenant has no knowledge files", async () => {
    const result = await handleChannelMessage({
      tenantId: "demo",
      channel: "web",
      externalUserId: "user-3",
      message: "بكام شقة في التجمع؟",
    });
    expect(result.reply).not.toContain("catalogue.xlsx");
    expect(result.reply).toContain("أهلاً");
  });

  it("answers only from the calling tenant's rows", async () => {
    createTenant({ id: "acme", name: "Acme", slug: "acme" });
    await importUnits({ tenantId: "acme", rows: [["فيلا الشيخ زايد", 8000000, "الشيخ زايد"]] });
    await importUnits({ tenantId: "demo", rows: [["شقة التجمع", 3000000, "التجمع الخامس"]] });

    const acme = await handleChannelMessage({
      tenantId: "acme",
      channel: "web",
      externalUserId: "user-4",
      message: "بكام فيلا في الشيخ زايد؟",
    });
    expect(acme.reply).toContain("فيلا الشيخ زايد");
    expect(acme.reply).not.toContain("شقة التجمع");

    const demo = await handleChannelMessage({
      tenantId: "demo",
      channel: "web",
      externalUserId: "user-5",
      message: "بكام فيلا في الشيخ زايد؟",
    });
    expect(demo.reply).not.toContain("فيلا الشيخ زايد");
  });
});

describe("POST /api/chat grounding", () => {
  it("returns a grounded answer for a tenant with a catalogue", async () => {
    await importUnits();
    const { response, json } = await chat({
      clientId: "demo",
      message: "بكام شقة في التجمع؟",
      state: { step: "name", data: {}, extractedData: {} },
    });

    expect(response.status).toBe(200);
    expect(json.reply).toContain("شقة التجمع");
    expect(json.reply).toContain("catalogue.xlsx");
    expect(json.isComplete).toBe(false);
    expect(json.state.step).toBe("name");
  });

  it("keeps the normal qualification reply when there is no catalogue", async () => {
    const { json } = await chat({
      clientId: "demo",
      message: "مرحبا",
      state: { step: "intro", data: {}, extractedData: {} },
    });
    expect(json.reply).toContain("أهلاً");
  });
});

function jsonResponse(payload) {
  return { ok: true, json: async () => payload };
}

describe("OpenAiCompatibleAdapter tool calling", () => {
  it("executes knowledge_base_search and sends the tool result back", async () => {
    const bodies = [];
    global.fetch = vi.fn(async (url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if (bodies.length === 1) {
        return jsonResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "knowledge_base_search",
                      arguments: JSON.stringify({ query: "شقة التجمع" }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                reply: "لقيت لك شقة التجمع بـ 3,000,000 جنيه. المصدر: catalogue.xlsx",
                extracted: {},
                isComplete: false,
              }),
            },
          },
        ],
      });
    });

    const executed = [];
    const adapter = new OpenAiCompatibleAdapter({
      apiKey: "key",
      baseUrl: "https://api.example.test/v1",
      model: "model",
    });
    const result = await adapter.generateReply({
      systemPrompt: "sys",
      message: "بكام شقة في التجمع؟",
      tools: [
        {
          type: "function",
          function: { name: "knowledge_base_search", parameters: { type: "object", properties: {} } },
        },
      ],
      executeTool: async (name, args) => {
        executed.push({ name, args });
        return { matched: true, results: [{ data: { name: "شقة التجمع" } }] };
      },
    });

    expect(bodies[0].tools).toHaveLength(1);
    expect(executed).toEqual([{ name: "knowledge_base_search", args: { query: "شقة التجمع" } }]);

    const secondMessages = bodies[1].messages;
    const toolMessage = secondMessages.find((message) => message.role === "tool");
    expect(toolMessage).toMatchObject({ tool_call_id: "call_1" });
    expect(toolMessage.content).toContain("شقة التجمع");
    expect(secondMessages.some((message) => message.role === "assistant" && message.tool_calls)).toBe(
      true,
    );
    expect(result.reply).toContain("catalogue.xlsx");
  });

  it("does not execute a tool the caller did not declare", async () => {
    const bodies = [];
    global.fetch = vi.fn(async (url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if (bodies.length === 1) {
        return jsonResponse({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    id: "call_x",
                    type: "function",
                    function: { name: "dangerous_tool", arguments: "{}" },
                  },
                ],
              },
            },
          ],
        });
      }
      return jsonResponse({ choices: [{ message: { content: JSON.stringify({ reply: "ok" }) } }] });
    });

    const executeTool = vi.fn(async () => ({ secret: true }));
    const adapter = new OpenAiCompatibleAdapter({
      apiKey: "key",
      baseUrl: "https://api.example.test/v1",
      model: "model",
    });
    await adapter.generateReply({
      systemPrompt: "sys",
      message: "hi",
      tools: [
        { type: "function", function: { name: "knowledge_base_search", parameters: {} } },
      ],
      executeTool,
    });

    expect(executeTool).not.toHaveBeenCalled();
    const toolMessage = bodies[1].messages.find((message) => message.role === "tool");
    expect(toolMessage.content).toContain("unknown_tool");
  });
});

describe("createAiAdapter forwarding", () => {
  it("forwards tools and executeTool to the OpenAI adapter", async () => {
    vi.resetModules();
    vi.stubEnv("AI_PROVIDER", "openai");
    vi.stubEnv("AI_API_KEY", "key");
    vi.stubEnv("AI_BASE_URL", "https://api.example.test/v1");
    vi.stubEnv("AI_MODEL", "model");

    const bodies = [];
    global.fetch = vi.fn(async (url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if (bodies.length === 1) {
        return jsonResponse({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: { name: "knowledge_base_search", arguments: '{"query":"villa"}' },
                  },
                ],
              },
            },
          ],
        });
      }
      return jsonResponse({ choices: [{ message: { content: JSON.stringify({ reply: "grounded" }) } }] });
    });

    try {
      const { createAiAdapter } = await import("../lib/ai/index.js");
      const executeTool = vi.fn(async () => ({ matched: true, results: [] }));
      const adapter = createAiAdapter();
      const result = await adapter.generateReply({
        message: "villa?",
        tools: [{ type: "function", function: { name: "knowledge_base_search", parameters: {} } }],
        executeTool,
      });

      expect(bodies[0].tools).toHaveLength(1);
      expect(executeTool).toHaveBeenCalledWith("knowledge_base_search", { query: "villa" });
      expect(result.reply).toBe("grounded");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
