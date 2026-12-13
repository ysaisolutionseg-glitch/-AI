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

describe("YS Aqar public homepage", () => {
  describe("Shell & CSP hygiene", () => {
    it("serves / with 200 and correct HTML shell", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      expect(res.status).toBe(200);
      const contentType = res.headers.get("content-type") || "";
      expect(contentType).toContain("text/html");
      const body = await res.text();
      expect(body).toContain('<html lang="ar" dir="rtl">');
      expect(body).toContain("<title>YS Aqar");
      expect(body).toContain('meta name="description" content="YS Aqar');
      expect(body).toContain('<link rel="icon" href="/assets/favicon-ys-aqar.svg"');
      expect(body).toContain('<link rel="stylesheet" href="/css/brand-tokens.css"');
      expect(body).toContain('<link rel="stylesheet" href="/chat-widget.css"');
      expect(body).toContain('<link rel="stylesheet" href="/css/home.css"');
      const csp = res.headers.get("content-security-policy") || "";
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("script-src-attr 'none'");
    });

    it("resolves every linked stylesheet with a CSS content type", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      const hrefs = [...body.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((match) => match[1]);
      expect(hrefs.length).toBe(4);
      for (const href of hrefs) {
        const stylesheet = await fetch(`${baseUrl}${href}`);
        expect(stylesheet.status, href).toBe(200);
        expect(stylesheet.headers.get("content-type") || "", href).toContain("text/css");
      }
    });

    it("CSP hygiene: no inline <style>, no inline event handlers, only form and chat scripts", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).not.toContain("<style");
      expect(body).not.toMatch(/\son[a-z]+\s*=/i);
      const scripts = [...body.matchAll(/<script[^>]*src="([^"]+)"/g)].map((match) => match[1]);
      expect(scripts).toHaveLength(2);
      expect(scripts).toContain("/lead-form.js");
      expect(scripts).toContain("/chat-widget.js");
      expect(body).toContain('<div id="ys-ai-widget-root">');
    });
  });

  describe("Primary CTA (WhatsApp)", () => {
    it("uses the business WhatsApp action in the navigation with safe external-window attributes", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      const nav = body.match(/<nav\b[\s\S]*?<\/nav>/)?.[0] || "";
      expect(nav).toMatch(/<a\b(?=[^>]*class="nav-cta")(?=[^>]*href="https:\/\/wa\.me\/201000703581)(?=[^>]*target="_blank")(?=[^>]*rel="noopener noreferrer")[^>]*>/);
      expect(nav).not.toMatch(/class="nav-cta"[^>]*data-ys-ai-open-chat|data-ys-ai-open-chat[^>]*class="nav-cta"/);
    });

    it("has the professional lead form with required fields and a direct WhatsApp fallback", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toContain("data-ys-lead-form");
      expect(body).toContain('name="name"');
      expect(body).toContain('name="company"');
      expect(body).toContain('name="inquiries"');
      expect(body).toContain('name="vertical"');
      expect(body).toContain("https://wa.me/201000703581");
      expect(body).toContain('data-ys-form-error');
    });

    it("shows the parent link, literal email address, and on-moss logo in the footer", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      const footer = body.match(/<footer\b[\s\S]*?<\/footer>/)?.[0] || "";
      expect(footer).toContain('href="/"');
      expect(footer).toContain("ys.ai.solutions.eg@gmail.com");
      expect(footer).toContain('src="/assets/logo-ys-aqar-on-moss.svg"');
      expect(footer).toMatch(/<img[^>]*alt="[^"]*YS Aqar[^"]*"/);
    });
  });

  describe("Secondary CTA (sample chat)", () => {
    it("has at least two elements with data-ys-ai-open-chat labeled as sample", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      const sampleChatMatches = body.match(/data-ys-ai-open-chat="true"[^>]*>[^<]*نموذج[^<]*/g);
      expect(sampleChatMatches).toBeTruthy();
      expect((sampleChatMatches || []).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("Content sections", () => {
    it("contains tagline and journey rail labels", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toContain("من أول سؤال لحد السيلز.");
      expect(body).toContain("سؤال العميل");
      expect(body).toContain("تأهيل من بياناتك");
      expect(body).toContain("تسليم لفريق المبيعات");
    });

    it("contains how-it-works steps", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toContain("الاستفسار");
      expect(body).toContain("التأهيل");
      expect(body).toContain("التسليم");
    });

    it("contains YS configures vs client supplies section", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toContain("YS");
      expect(body).toContain("تعديل");
      expect(body).toContain("بياناتك");
    });

    it("contains grounded inventory section with source", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toContain("مصدر");
    });

    it("contains lead summary/manager view with honest classification", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toContain("Hot");
      expect(body).toContain("Warm");
      expect(body).toContain("Cold");
      expect(body).toContain("ضمان");
      expect(body).toContain("ملخص جاهز للسيلز");
      expect(body).toContain("مصدر الاستفسار");
      expect(body).toContain("نتيجة المتابعة");
    });

    it("contains guided pilot section with measured results", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toContain("نتائج تقاس");
      expect(body).not.toContain("سعر");
      expect(body).not.toContain("EGP");
    });

    it("contains limitations with WhatsApp and external costs", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toContain("واتساب");
      expect(body).toContain("تكلفة");
    });

    it("has FAQ with at least 3 details", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      const detailsCount = (body.match(/<details>/g) || []).length;
      expect(detailsCount).toBeGreaterThanOrEqual(3);
    });

    it("final CTA section with WhatsApp and visible fallback email", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toContain("https://wa.me/201000703581");
      expect(body).toContain("ys.ai.solutions.eg@gmail.com");
      expect(body).toContain("mailto:ys.ai.solutions.eg@gmail.com");
    });
  });

  describe("Fabrication guards", () => {
    it("no guaranteed sales claims", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).not.toMatch(/مبيعات مضمونة|ذكاء خارق|إلغاء دور السيلز/);
    });

    it("no percentage metrics or ROI claims", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).not.toMatch(/\d+\s*٪|\d+%/);
    });

    it("limits external resources and outbound links to approved WhatsApp destinations", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).not.toContain('src="http');
      const outboundLinks = [...body.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((match) => match[1]);
      expect(outboundLinks.every((href) => href.startsWith("https://wa.me/"))).toBe(true);
    });

    it("no testimonial markup", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).not.toMatch(/testimonial/i);
    });

    it("no emoji in HTML", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
      expect(body).not.toMatch(emojiRegex);
    });
  });

  describe("Accessibility", () => {
    it("has proper landmarks and structure", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect((body.match(/<h1\b/g) || []).length).toBe(1);
      expect(body).toContain("<header");
      expect(body).toContain('<nav aria-label=');
      expect(body).toContain('<main id="main"');
      expect(body).toContain("<footer");
      expect(body).toContain('href="#main"');
      expect(body).toContain('id="faq"');
    });

    it("logo has alt with YS Aqar", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).toMatch(/<img[^>]*alt="[^"]*YS Aqar[^"]*"/);
    });

    it("uses no unicode substitute icons and keeps inline SVGs aria-hidden", async () => {
      const res = await fetch(`${baseUrl}/aqar/`);
      const body = await res.text();
      expect(body).not.toContain('class="icon"');
      const inlineSvgs = body.match(/<svg[^>]*>/g) || [];
      for (const svg of inlineSvgs) {
        expect(svg).toContain('aria-hidden="true"');
      }
    });
  });
});