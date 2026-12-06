import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { app } from "../src/server.js";

let server;
let baseUrl;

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

describe("Phase 5 admin knowledge base", () => {
  it("renders the knowledge base section with upload and preview targets", async () => {
    const res = await fetch(`${baseUrl}/admin.html`);
    const body = await res.text();
    expect(body).toContain("قاعدة المعرفة");
    expect(body).toContain('id="ysa-knowledge-section"');
    expect(body).toContain('id="ysa-knowledge-file"');
    expect(body).toContain('accept=".xlsx,.csv,.pdf"');
    expect(body).toContain('id="ysa-knowledge-upload"');
    expect(body).toContain('id="ysa-knowledge-status"');
    expect(body).toContain('id="ysa-knowledge-list"');
    expect(body).toContain('id="ysa-knowledge-preview"');
    expect(body).toContain('id="ysa-knowledge-mapping"');
  });

  it("documents the file limits and supported formats", async () => {
    const res = await fetch(`${baseUrl}/admin.html`);
    const body = await res.text();
    expect(body).toContain(".xlsx");
    expect(body).toContain(".csv");
    expect(body).toContain(".pdf");
    expect(body).toContain("10");
  });

  it("wires the admin script to the knowledge endpoints", async () => {
    const res = await fetch(`${baseUrl}/admin.js`);
    const body = await res.text();
    expect(body).toContain("/api/knowledge/files");
    expect(body).toContain("/api/knowledge/upload");
    expect(body).toContain("loadKnowledge");
    expect(body).toContain("renderKnowledgeList");
    expect(body).toContain("uploadKnowledge");
    expect(body).toContain("previewKnowledgeFile");
    expect(body).toContain("deleteKnowledgeFile");
    expect(body).toContain("FormData");
    expect(body).toContain("MAPPING_REQUIRED");
  });

  it("reloads the knowledge list when the tenant selector changes", async () => {
    const res = await fetch(`${baseUrl}/admin.js`);
    const body = await res.text();
    const changeHandler = body.slice(body.indexOf("el.tenantSelect.addEventListener"));
    expect(changeHandler).toContain("loadKnowledge");
  });
});
