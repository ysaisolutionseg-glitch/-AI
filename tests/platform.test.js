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
  it("serves the new platform-first enterprise identity", async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('<html lang="ar" dir="rtl">');
    expect(body).toContain("<title>YS Dalil — منصة ذكية لإدارة تواصل عملائك ومبيعاتك</title>");
    expect(body).toContain('name="description" content="YS Dalil');
    expect(body).toContain("بيزنسك أذكى.");
    expect(body).toContain("على منصة واحدة تكبر معاك.");
    expect(body).toContain("الجيل الجديد من حلول إدارة الأعمال");
    expect(body).toContain('id="platform"');
    expect(body).toContain("كل محادثة بتبني الصورة كاملة عن عميلك");
    expect(body).toContain("من أول سؤال لحد السيلز.");
    expect(body).toContain('href="/aqar/"');
    expect(body).toContain('href="/admin"');
    expect(body).toContain('href="/assets/favicon-ys-dalil.svg"');
  });

  it("marks the document no-JS until the platform script boots", async () => {
    const res = await fetch(`${baseUrl}/`);
    const body = await res.text();
    expect(body).toContain('<body class="no-js">');
    expect(body).not.toContain("<script>document.body");
  });

  it("uses the supplied local artwork independently from the selectable text", async () => {
    const body = await (await fetch(`${baseUrl}/`)).text();
    expect(body).toContain('srcset="/assets/ys-dalil-city.webp"');
    expect(body).toContain('src="/assets/ys-dalil-city.png"');
    expect(body).toContain('class="hero-background"');
    expect(body).toContain('src="/assets/logo-ys-dalil-3d.svg"');
    expect(body).toContain('class="hero-logo"');
    expect(body).not.toContain("Watch Demo");
    expect(body).not.toContain("شاهد الفيديو");
  });

  it("provides bilingual bindings and accessible navigation controls", async () => {
    const body = await (await fetch(`${baseUrl}/`)).text();
    for (const binding of ["hero.titleTop", "hero.titleAccent", "hero.body", "platform.title", "contact.title", "brand.tagline"]) {
      expect(body).toContain(`data-i18n="${binding}"`);
    }
    expect(body).toMatch(/<small[^>]*data-i18n="brand\.tagline"[^>]*>منصة ذكية[^<]*<\/small>/);
    expect(body).toContain('id="language-toggle"');
    expect(body).toContain('id="menu-toggle"');
    expect(body).toContain('id="nav-links"');
    expect(body).toContain('aria-expanded="false"');
    expect(body).toContain('data-i18n-attr="aria-label:nav.menuLabel"');
  });

  it("shows only YS Aqar as active and keeps future verticals inert", async () => {
    const body = await (await fetch(`${baseUrl}/`)).text();
    expect(body).toContain("تخصصات قادمة");
    expect(body).not.toMatch(/href="\/(?:clinic|restaurant|beauty|education|gym)/i);
    expect(body).not.toMatch(/testimonial|مبيعات مضمونة|ذكاء خارق|\d+\s*٪|\d+%/i);
  });

  it("has accessible FAQ, form, and parent social/contact links", async () => {
    const body = await (await fetch(`${baseUrl}/`)).text();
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

  it("frames YS Dalil as the parent platform and extends the FAQ", async () => {
    const body = await (await fetch(`${baseUrl}/`)).text();
    const a1 = (body.match(/data-i18n="faq\.a1">([^<]*)</) || [])[1] || "";
    const q1 = (body.match(/data-i18n="faq\.q1">([^<]*)</) || [])[1] || "";
    // the relationship reads one way: Dalil is the mother platform, Aqar lives in it
    expect(q1).toContain("العلاقة");
    expect(q1).not.toContain("منفصلة");
    expect(a1).toContain("المنصة الأم");
    expect(a1).toContain("YS-Software");
    expect(a1).toContain("أنواع");
    expect(a1).toContain("تابع");
    expect(a1).not.toContain("منفصلة");
    // four more questions covering the AI reply, channels, security, and the trial step
    for (const n of [5, 6, 7, 8]) {
      expect(body).toContain(`data-i18n="faq.q${n}"`);
      expect(body).toContain(`data-i18n="faq.a${n}"`);
    }
    // every FAQ string ships in both language dictionaries
    const i18n = await (await fetch(`${baseUrl}/platform-i18n.js`)).text();
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const kind of ["q", "a"]) {
        const key = `"faq.${kind}${n}":`;
        expect(i18n.split(key).length - 1).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("loads localization before the form helper with no inline styles, handlers, or extra scripts", async () => {
    const body = await (await fetch(`${baseUrl}/`)).text();
    expect(body).not.toContain("<style");
    expect(body).not.toMatch(/\son[a-z]+\s*=/i);
    const scripts = body.match(/<script[^>]*src="([^"]+)"[^>]*><\/script>/g) || [];
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toContain('src="/platform-i18n.js"');
    expect(scripts[1]).toContain('src="/lead-form.js"');
    expect(body.indexOf('src="/platform-i18n.js"')).toBeLessThan(body.indexOf('src="/lead-form.js"'));
    expect(body).toContain('<link rel="stylesheet" href="/css/platform.css"');
    expect(body).not.toContain('src="http');
  });

  it("opens product pages in a new tab with noopener noreferrer", async () => {
    const body = await (await fetch(`${baseUrl}/`)).text();
    // YS Aqar link should have target="_blank" and rel="noopener noreferrer"
    expect(body).toMatch(/<a[^>]*href="\/aqar\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
    expect(body).toMatch(/<a[^>]*href="\/aqar\/"[^>]*class="product-link"/);
  });

  it("presents YS Aqar as a product with its own badge and a clickable name", async () => {
    const body = await (await fetch(`${baseUrl}/`)).text();
    expect(body).toContain('class="product-badge"');
    expect(body).toMatch(/<a[^>]*class="product-name"[^>]*href="\/aqar\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
    expect(body).toContain('class="future-dot"');
  });

  it("keeps the future specialties inert while marking each one", async () => {
    const body = await (await fetch(`${baseUrl}/`)).text();
    const list = body.match(/<ul class="future-list"[\s\S]*?<\/ul>/)?.[0] || "";
    expect(list).toBeTruthy();
    expect(list).not.toContain("<a ");
    expect((list.match(/future-dot/g) || []).length).toBe(5);
  });
});
