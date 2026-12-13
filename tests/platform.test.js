import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { app } from "../src/server.js";

let server;
let baseUrl;

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe("YS Dalil independent platform homepage", () => {
  it("serves the parent identity and real-estate product journey", async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('<html lang="ar" dir="rtl">');
    expect(body).toContain("<title>YS Dalil");
    expect(body).toContain('name="description" content="YS Dalil');
    expect(body).toContain("رد على العميل، افهم احتياجه، وسلّمه للسيلز جاهز.");
    expect(body).toContain("سؤال العميل");
    expect(body).toContain("تأهيل من بياناتك");
    expect(body).toContain("تسليم لفريق المبيعات");
    expect(body).toContain("من أول سؤال لحد السيلز.");
    expect(body).toContain('href="/aqar/"');
    expect(body).toContain('src="/assets/logo-ys-dalil.svg"');
    expect(body).toContain('href="/assets/favicon-ys-dalil.svg"');
  });

  it("shows only YS Aqar as active and keeps future verticals inert", async () => {
    const res = await fetch(`${baseUrl}/`);
    const body = await res.text();
    expect(body).toContain("تخصصات قادمة");
    expect(body).not.toMatch(/href="\/(?:clinic|restaurant|beauty|education|gym)/i);
    expect(body).not.toMatch(/testimonial|مبيعات مضمونة|ذكاء خارق|\d+\s*٪|\d+%/i);
  });

  it("has accessible FAQ, form, and parent social/contact links", async () => {
    const res = await fetch(`${baseUrl}/`);
    const body = await res.text();
    expect(body).toContain('id="faq"');
    expect(body).toContain("data-ys-lead-form");
    expect(body).toContain('name="name"');
    expect(body).toContain('name="company"');
    expect(body).toContain('name="inquiries"');
    expect(body).toContain('name="vertical"');
    expect(body).toContain("https://wa.me/201000703581");
    expect(body).toContain("https://www.tiktok.com/@ys_systemsoftware");
    expect(body).toContain("ys.ai.solutions.eg@gmail.com");
  });

  it("loads only the form helper with no inline styles, handlers, or extra scripts", async () => {
    const res = await fetch(`${baseUrl}/`);
    const body = await res.text();
    expect(body).not.toContain("<style");
    expect(body).not.toMatch(/\son[a-z]+\s*=/i);
    const scripts = body.match(/<script[^>]*src="([^"]+)"/g) || [];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain('src="/lead-form.js"');
    expect(body).toContain('<link rel="stylesheet" href="/css/platform.css"');
    expect(body).not.toContain('src="http');
  });
});
