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

async function page() {
  const res = await fetch(`${baseUrl}/aqar/`);
  expect(res.status).toBe(200);
  return { res, body: await res.text() };
}

describe("YS Aqar product page", () => {
  describe("Shell & CSP hygiene", () => {
    it("serves /aqar/ with 200 and the CSP headers", async () => {
      const { res } = await page();
      expect(res.headers.get("content-type") || "").toContain("text/html");
      const csp = res.headers.get("content-security-policy") || "";
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("script-src-attr 'none'");
    });

    it("serves the new Aqar page shell with the aqar page id", async () => {
      const { body } = await page();
      expect(body).toContain('<html lang="ar" dir="rtl" data-page="aqar">');
      expect(body).toContain("<title>YS Aqar — مساعد عقاري ذكي بالمصري</title>");
      expect(body).toContain('name="description" content="YS Aqar');
      expect(body).toContain('<link rel="icon" href="/assets/favicon-ys-aqar.svg"');
      expect(body).toContain('<link rel="stylesheet" href="/css/aqar.css"');
    });

    it("uses the new brand assets and the night-city background", async () => {
      const { body } = await page();
      expect(body).toContain('srcset="/assets/ys-aqar-city.webp"');
      expect(body).toContain('src="/assets/ys-aqar-city.png"');
      expect(body).toContain('src="/assets/logo-ys-aqar.svg"');
      expect(body).not.toContain("logo-ys-aqar-on-moss");
    });

    it("binds the hero and navigation to the aqar dictionary", async () => {
      const { body } = await page();
      const keys = [
        "aqar.brand.descriptor",
        "aqar.nav.how",
        "aqar.nav.features",
        "aqar.nav.demo",
        "aqar.nav.faq",
        "aqar.nav.cta",
        "aqar.hero.badge",
        "aqar.hero.title",
        "aqar.hero.sub",
        "aqar.hero.ctaPrimary",
        "aqar.hero.ctaSecondary",
        "aqar.preview.label",
        "aqar.preview.client",
        "aqar.preview.assistant",
        "aqar.preview.source",
        "aqar.preview.lead",
        "aqar.demo.caption",
        "aqar.demo.cta",
        "aqar.platform.card1",
        "aqar.limits.item4",
        "aqar.faq.q5",
        "aqar.cta.title",
      ];
      for (const key of keys) {
        expect(body, key).toContain(`data-i18n="${key}"`);
      }
    });

    it("keeps every section anchor the navigation links to", async () => {
      const { body } = await page();
      for (const id of ["how", "grounded", "lead", "demo", "platform", "limits", "faq", "contact"]) {
        expect(body, id).toContain(`id="${id}"`);
      }
    });

    it("links exactly the four local stylesheets the page needs", async () => {
      const { body } = await page();
      const localHrefs = [...body.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)]
        .map((match) => match[1])
        .filter((href) => href.startsWith("/"));
      expect(localHrefs.sort()).toEqual([
        "/chat-widget.css",
        "/css/aqar.css",
        "/css/brand-tokens.css",
        "/css/lead-form.css",
      ]);
    });

    it("places the hero copy before the preview card", async () => {
      const { body } = await page();
      const hero = body.match(/<section class="hero[\s\S]*?<\/section>/)?.[0] || "";
      const copy = hero.indexOf("hero-copy");
      const preview = hero.indexOf("hero-preview");
      expect(copy).toBeGreaterThan(-1);
      expect(preview).toBeGreaterThan(-1);
      expect(copy).toBeLessThan(preview);
    });

    it("repeats both marks in the footer and lazy-loads the below-the-fold images", async () => {
      const { body } = await page();
      const footer = body.match(/<footer[\s\S]*?<\/footer>/)?.[0] || "";
      expect(footer).toContain("/assets/logo-ys-aqar.svg");
      expect(footer).toContain("/assets/logo-ys-dalil-3d.svg");
      const images = footer.match(/<img[^>]*>/g) || [];
      expect(images.length).toBeGreaterThanOrEqual(2);
      for (const image of images) {
        expect(image).toContain('loading="lazy"');
        expect(image).toContain('decoding="async"');
      }
    });

    it("states a budget in the preview request without inventing an amount", async () => {
      const { body } = await page();
      const card = body.match(/<aside[^>]*class="[^"]*hero-preview[^"]*"[\s\S]*?<\/aside>/)?.[0] || "";
      const client = card.match(/bubble-client[^>]*>([\s\S]*?)<\/p>/)?.[1] || "";
      expect(client).toMatch(/ميزانية/);
      expect(client).not.toMatch(/\d/);
    });

    it("resolves every linked local stylesheet", async () => {
      const { body } = await page();
      const localHrefs = [...body.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)]
        .map((match) => match[1])
        .filter((href) => href.startsWith("/"));
      expect(localHrefs.length).toBeGreaterThan(0);
      for (const href of localHrefs) {
        const res = await fetch(`${baseUrl}${href}`);
        expect(res.status, href).toBe(200);
        expect(res.headers.get("content-type") || "", href).toContain("text/css");
      }
    });

    it("CSP hygiene: no inline <style>, no inline event handlers, only same-origin scripts", async () => {
      const { body } = await page();
      expect(body).not.toContain("<style");
      expect(body).not.toMatch(/\son[a-z]+\s*=/i);
      const scripts = [...body.matchAll(/<script[^>]*src="([^"]+)"/g)].map((match) => match[1]);
      expect(scripts).toHaveLength(4);
      expect(scripts).toContain("/platform-i18n.js");
      expect(scripts).toContain("/aqar/aqar-preview.js");
      expect(scripts).toContain("/lead-form.js");
      expect(scripts).toContain("/chat-widget.js");
      // the page script must load after the dictionary it reads from
      expect(body.indexOf('src="/platform-i18n.js"')).toBeLessThan(body.indexOf('src="/aqar/aqar-preview.js"'));
      expect(body).toContain('<div id="ys-ai-widget-root">');
    });

    it("keys the chat widget to the demo client so conversations persist per visitor", async () => {
      // Without data-client-id the widget posts stateless turns: the server
      // keeps no session, history is lost on reload and the bot re-greets
      // and re-asks every answered question (live demo defect).
      const { body } = await page();
      expect(body).toMatch(/<script[^>]*src="\/chat-widget\.js"[^>]*data-client-id="demo"/);
    });
  });

  describe("Primary CTA (WhatsApp)", () => {
    it("keeps the navigation CTA on the page and free of the chat trigger", async () => {
      const { body } = await page();
      const nav = body.match(/<nav\b[\s\S]*?<\/nav>/)?.[0] || "";
      expect(nav).toMatch(/<a\b(?=[^>]*class="nav-cta")(?=[^>]*href="#contact")[^>]*>/);
      expect(nav).not.toContain("data-ys-ai-open-chat");
    });

    it("sends the hero WhatsApp CTA to the business number in a safe new tab", async () => {
      const { body } = await page();
      expect(body).toMatch(/<a\b(?=[^>]*href="https:\/\/wa\.me\/201000703581)(?=[^>]*target="_blank")(?=[^>]*rel="noopener noreferrer")[^>]*>/);
    });

    it("has the professional lead form with required fields and a direct WhatsApp fallback", async () => {
      const { body } = await page();
      expect(body).toContain("data-ys-lead-form");
      expect(body).toContain('name="name"');
      expect(body).toContain('name="company"');
      expect(body).toContain('name="inquiries"');
      expect(body).toContain('name="vertical"');
      expect(body).toContain("https://wa.me/201000703581");
      expect(body).toContain("data-ys-form-error");
    });

    it("shows the parent link, literal email address, and the house mark in the footer", async () => {
      const { body } = await page();
      const footer = body.match(/<footer\b[\s\S]*?<\/footer>/)?.[0] || "";
      expect(footer).toContain('href="/"');
      expect(footer).toContain("ys.ai.solutions.eg@gmail.com");
      expect(footer).toContain('src="/assets/logo-ys-aqar.svg"');
      expect(footer).toMatch(/<img[^>]*alt="[^"]*YS Aqar[^"]*"/);
    });
  });

  describe("Secondary CTA (sample chat)", () => {
    it("has at least two elements with data-ys-ai-open-chat labeled as the sample conversation", async () => {
      const { body } = await page();
      const sampleChatMatches = body.match(/data-ys-ai-open-chat="true"[^>]*>[^<]*تجريبي[^<]*/g);
      expect(sampleChatMatches).toBeTruthy();
      expect((sampleChatMatches || []).length).toBeGreaterThanOrEqual(2);
      expect(body).toMatch(/data-ys-ai-open-chat="true"[^>]*>[^<]*نموذج[^<]*/);
    });
  });

  describe("Content sections", () => {
    it("contains the headline and the journey rail labels", async () => {
      const { body } = await page();
      expect(body).toContain("عقارات أذكى... لقرارات أفضل.");
      expect(body).toContain("سؤال العميل");
      expect(body).toContain("تأهيل من بياناتك");
      expect(body).toContain("تسليم لفريق المبيعات");
    });

    it("contains how-it-works steps", async () => {
      const { body } = await page();
      expect(body).toContain("الاستفسار");
      expect(body).toContain("التأهيل");
      expect(body).toContain("التسليم");
    });

    it("contains grounded inventory section with source", async () => {
      const { body } = await page();
      expect(body).toContain("مصدر: كتالوج الوحدات");
      expect(body).toContain("مصدر: ملفات المشروع");
    });

    it("contains lead summary/manager view with honest classification", async () => {
      const { body } = await page();
      expect(body).toContain("Hot");
      expect(body).toContain("Warm");
      expect(body).toContain("Cold");
      expect(body).toContain("ضمان");
      expect(body).toContain("ملخص جاهز للسيلز");
      expect(body).toContain("مصدر الاستفسار");
      expect(body).toContain("نتيجة المتابعة");
    });

    it("names the verified platform capabilities without a roadmap promise", async () => {
      const { body } = await page();
      expect(body).toContain("المنصة ورا المساعد");
      expect(body).toContain("Excel و CSV و PDF");
      expect(body).toContain("تذكير تلقائي بالمتابعة");
      expect(body).toContain("تحليلات المحادثات");
      expect(body).toContain("قنوات متعددة");
    });

    it("contains limitations with WhatsApp and external costs", async () => {
      const { body } = await page();
      expect(body).toContain("واتساب");
      expect(body).toContain("تكاليف");
    });

    it("has FAQ with at least five details", async () => {
      const { body } = await page();
      const detailsCount = (body.match(/<details>/g) || []).length;
      expect(detailsCount).toBeGreaterThanOrEqual(5);
    });

    it("final CTA section with WhatsApp and visible fallback email", async () => {
      const { body } = await page();
      expect(body).toContain("https://wa.me/201000703581");
      expect(body).toContain("ys.ai.solutions.eg@gmail.com");
      expect(body).toContain("mailto:ys.ai.solutions.eg@gmail.com");
    });
  });

  describe("Fabrication guards", () => {
    it("no guaranteed sales claims", async () => {
      const { body } = await page();
      expect(body).not.toMatch(/مبيعات مضمونة|ذكاء خارق|إلغاء دور السيلز/);
    });

    it("no percentage metrics or ROI claims", async () => {
      const { body } = await page();
      expect(body).not.toMatch(/\d+\s*٪|\d+%/);
    });

    it("no figures lifted from the rejected mockup", async () => {
      const { body } = await page();
      expect(body).not.toMatch(/\+120%|12\.5K|3\.8K/);
    });

    it("limits external resources and outbound links to approved destinations", async () => {
      const { body } = await page();
      expect(body).not.toContain('src="http');
      const outboundLinks = [...body.matchAll(/<a\b[^>]*href="(https?:\/\/[^"]+)"/g)].map((match) => match[1]);
      expect(outboundLinks.length).toBeGreaterThan(0);
      expect(outboundLinks.every((href) => href.startsWith("https://wa.me/"))).toBe(true);
      const externalResources = [...body.matchAll(/<link\b[^>]*href="(https?:\/\/[^"]+)"/g)].map((match) => match[1]);
      expect(externalResources.length).toBeGreaterThan(0);
      expect(
        externalResources.every((href) => /^https:\/\/fonts\.(googleapis|gstatic)\.com(\/|$)/.test(href)),
      ).toBe(true);
    });

    it("no testimonial markup", async () => {
      const { body } = await page();
      expect(body).not.toMatch(/testimonial/i);
    });

    it("no emoji in HTML", async () => {
      const { body } = await page();
      const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
      expect(body).not.toMatch(emojiRegex);
    });

    it("never renders a price, a count, or a customer name in the preview card", async () => {
      const { body } = await page();
      const card = body.match(/<aside[^>]*class="[^"]*hero-preview[^"]*"[\s\S]*?<\/aside>/)?.[0] || "";
      expect(card).toBeTruthy();
      const text = card.replace(/<[^>]+>/g, " ");
      expect(text).not.toMatch(/\d/);
      expect(text).not.toContain("أحمد");
    });

    it("gives the preview a product header and an open/close control", async () => {
      const { body } = await page();
      expect(body).toContain('class="preview-avatar"');
      expect(body).toContain('data-i18n="aqar.preview.title"');
      expect(body).toContain('data-i18n="aqar.preview.subtitle"');
      expect(body).toMatch(/<button[^>]*class="preview-toggle"[^>]*aria-expanded="true"[^>]*aria-controls="preview-body"/);
      expect(body).toContain('id="preview-body"');
      expect(body).toContain('src="/aqar/aqar-preview.js"');
    });
  });

  describe("Accessibility", () => {
    it("has proper landmarks and structure", async () => {
      const { body } = await page();
      expect((body.match(/<h1\b/g) || []).length).toBe(1);
      expect(body).toContain("<header");
      expect(body).toContain("<nav aria-label=");
      expect(body).toContain('<main id="main"');
      expect(body).toContain("<footer");
      expect(body).toContain('href="#main"');
      expect(body).toContain('id="faq"');
    });

    it("logo has alt with YS Aqar", async () => {
      const { body } = await page();
      expect(body).toMatch(/<img[^>]*alt="[^"]*YS Aqar[^"]*"/);
    });

    it("uses no unicode substitute icons and keeps inline SVGs aria-hidden", async () => {
      const { body } = await page();
      expect(body).not.toContain('class="icon"');
      const inlineSvgs = body.match(/<svg[^>]*>/g) || [];
      expect(inlineSvgs.length).toBeGreaterThan(0);
      for (const svg of inlineSvgs) {
        expect(svg).toContain('aria-hidden="true"');
      }
    });

    it("keeps the language toggle and the mobile menu accessible", async () => {
      const { body } = await page();
      expect(body).toContain('id="language-toggle"');
      expect(body).toContain('id="menu-toggle"');
      expect(body).toContain('aria-controls="nav-links"');
      expect(body).toContain('aria-expanded="false"');
    });
  });
});
