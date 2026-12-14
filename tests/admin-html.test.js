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

describe("Phase 4 admin pages", () => {
  it("serves /admin.html as an RTL Arabic admin dashboard", async () => {
    const res = await fetch(`${baseUrl}/admin.html`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") || "";
    expect(contentType).toContain("text/html");
    const body = await res.text();
    expect(body).toContain("لوحة تحكم المبيعات");
    expect(body).toContain('lang="ar"');
    expect(body).toContain('dir="rtl"');
  });

  it("serves /admin-login.html as the admin login page", async () => {
    const res = await fetch(`${baseUrl}/admin-login.html`);
    expect(res.status).toBe(200);
    const contentType = res.headers.get("content-type") || "";
    expect(contentType).toContain("text/html");
    const body = await res.text();
    expect(body).toContain("كلمة المرور");
  });

  it("serves the chat widget assets used by the dashboard", async () => {
    const cssRes = await fetch(`${baseUrl}/chat-widget.css`);
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get("content-type")).toContain("text/css");

    const jsRes = await fetch(`${baseUrl}/chat-widget.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("content-type")).toContain("text/javascript");
  });
});

describe("Phase 2 admin bot settings", () => {
  it("renders the template selector and origin manager", async () => {
    const res = await fetch(`${baseUrl}/admin.html`);
    const body = await res.text();
    expect(body).toContain("إعدادات البوت");
    expect(body).toContain('id="ysa-tenant-select"');
    expect(body).toContain('id="ysa-template-select"');
    expect(body).toContain('id="ysa-origins-input"');
    expect(body).toContain('id="ysa-save-settings"');
  });

  it("wires the admin script to the tenant settings endpoints", async () => {
    const res = await fetch(`${baseUrl}/admin.js`);
    const body = await res.text();
    expect(body).toContain("/api/tenants/");
    expect(body).toContain("templateId");
    expect(body).toContain("allowedOrigins");
  });
});

describe("Phase 3 admin analytics and lifecycle statuses", () => {
  it("renders the analytics dashboard section", async () => {
    const res = await fetch(`${baseUrl}/admin.html`);
    const body = await res.text();
    expect(body).toContain("تحليلات الأداء");
    expect(body).toContain('id="ysa-analytics-days"');
    expect(body).toContain('id="ysa-analytics-chart"');
    expect(body).toContain('id="ysa-analytics-funnel"');
    expect(body).toContain('id="ysa-analytics-sources"');
    expect(body).toContain('id="ysa-analytics-total"');
    expect(body).toContain('id="ysa-analytics-conversion"');
  });

  it("wires the admin script to the analytics endpoints", async () => {
    const res = await fetch(`${baseUrl}/admin.js`);
    const body = await res.text();
    expect(body).toContain("/api/analytics/overview");
    expect(body).toContain("/api/analytics/export");
    expect(body).toContain("loadAnalytics");
    expect(body).toContain("renderAnalytics");
  });

  it("uses the canonical lifecycle statuses through the status endpoint", async () => {
    const res = await fetch(`${baseUrl}/admin.js`);
    const body = await res.text();
    expect(body).toContain("/status");
    expect(body).toContain('"new"');
    expect(body).toContain('"contacted"');
    expect(body).toContain('"qualified"');
    expect(body).toContain('"won"');
    expect(body).toContain('"lost"');
  });
});

describe("Phase 4 admin channel management", () => {
  it("renders the channels section with a card container and status target", async () => {
    const res = await fetch(`${baseUrl}/admin.html`);
    const body = await res.text();
    expect(body).toContain('id="ysa-channels-section"');
    expect(body).toContain('id="ysa-channels-list"');
    expect(body).toContain('id="ysa-channels-status"');
    expect(body).toContain("قنوات التواصل");
  });

  it("wires the admin script to the channel management endpoints", async () => {
    const res = await fetch(`${baseUrl}/admin.js`);
    const body = await res.text();
    expect(body).toContain("/channels");
    expect(body).toContain("/api/channels/");
    expect(body).toContain("loadChannels");
    expect(body).toContain("renderChannels");
    expect(body).toContain("testChannel");
  });

  it("reloads channels when the tenant selector changes", async () => {
    const res = await fetch(`${baseUrl}/admin.js`);
    const body = await res.text();
    const changeHandler = body.slice(body.indexOf("el.tenantSelect.addEventListener"));
    expect(changeHandler).toContain("applyTenantSettings");
    expect(changeHandler).toContain("loadChannels");
  });
});

describe("Phase 2B admin AI provider management — provider dropdown", () => {
  it("includes only supported provider types: openai and custom (OpenAI-compatible)", async () => {
    const res = await fetch(`${baseUrl}/admin.html`);
    const body = await res.text();
    // Extract the provider name select options
    const selectMatch = body.match(/id="ysa-ai-provider-name"[\s\S]*?<\/select>/);
    expect(selectMatch).toBeTruthy();
    const selectHtml = selectMatch[0];
    
    // Should have openai and custom options
    expect(selectHtml).toContain('value="openai"');
    expect(selectHtml).toContain('OpenAI'); // label
    expect(selectHtml).toContain('value="custom"');
    expect(selectHtml).toContain('OpenAI-compatible'); // label for custom
    
    // Should NOT have unsupported provider types
    expect(selectHtml).not.toContain('value="anthropic"');
    expect(selectHtml).not.toContain('value="groq"');
    expect(selectHtml).not.toContain('value="google"');
    expect(selectHtml).not.toContain('Anthropic');
    expect(selectHtml).not.toContain('Groq');
    expect(selectHtml).not.toContain('Gemini');
  });
});
