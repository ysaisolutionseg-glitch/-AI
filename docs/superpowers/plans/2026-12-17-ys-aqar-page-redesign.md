# YS Aqar Page Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the YS Aqar product page at `/aqar/` with a bilingual Arabic-first landing page built on the owner-supplied house mark and night-city background, proving the product's mechanism instead of inventing performance numbers.

**Architecture:** A static page at `public/aqar/index.html` with its own stylesheet `public/css/aqar.css`, reusing the shared brand tokens, the shared lead form, the shared chat widget, and the repository's existing bilingual script. The script is extended with per-page metadata and an `aqar.*` dictionary; no second internationalization system is introduced and the platform homepage is not modified.

**Tech Stack:** Static HTML, CSS, and vanilla JavaScript served from `public/` by Express and Vercel static output. Vitest for tests. No new runtime dependency, no framework, no build step.

**Spec:** `docs/superpowers/specs/2026-12-17-ys-aqar-page-redesign-design.md` — read it before starting; this plan implements it and the spec travels with it.

## Global Constraints

- All code, comments, and commit messages are in English. User-facing Arabic stays Egyptian Arabic.
- **No fabricated claims anywhere on the page.** No percentages, no ROI, no customer counts, no property counts, no prices, no testimonials, no revenue figures. The page states only what the code can prove.
- The page's only external destination is WhatsApp (`https://wa.me/201000703581`). No third-party links, no external images, no trackers, no TikTok.
- Arabic is the default language; English is a complete translation with the same number of keys; the document direction flips between `rtl` and `ltr`.
- No inline `<script>`, no inline `<style>`, no inline event-handler attributes. Every script is an external file with a `src`, because the production CSP sets `script-src 'self'` with no `'unsafe-inline'`.
- Every inline `<svg>` in the markup carries `aria-hidden="true"`. Icons are SVG, never emoji and never a unicode substitute.
- The YS Aqar mark's gradient is `#14F8E8 → #08E4D8` and is delivered exactly as the owner supplied it.
- The chat widget stays in Egyptian Arabic in both languages. It is a deliberate product behaviour, and the page states so in both languages.
- The full suite must finish at or above **1194 passed / 8 skipped**.
- Work happens on a new branch `feat/ys-aqar-page-redesign`, created from the current `feat/p0-hardening-batch-1` HEAD (`5a1164d`) because that is the state production is running. **No push and no deployment without the owner's approval.**
- The platform homepage, the admin console, the API, the widget's behaviour, and the lead form's behaviour are not modified.
- **No new import formats.** The page names Excel, CSV, and PDF because those are what the product accepts today (`ALLOWED_EXTENSIONS` in `lib/knowledge/parse.js`, plus the PDF branch in `lib/knowledge/service.js`). Adding `.xls`, JSON, pasted text, or a Google Sheets link is a product change and belongs to its own batch.

## Review Focus

The five failure modes below are the ones the spec implies but no single task's tests would catch on their own. Each one is pinned by a test in the task that owns the relevant code.

1. **English mode leaves Arabic behind.** Every `aqar.*` key must exist in both dictionaries. A key present only in `ar` silently leaves Arabic text on screen in English mode with no error.
2. **English mode and the demo.** The live widget speaks Egyptian Arabic by design. Without an explicit caption in both languages, an English visitor reads it as an untranslated leftover rather than the product's differentiator.
3. **The hero preview card.** It must never render a price, a unit count, a customer name, or a performance figure. It is a labelled illustrative preview of the interaction shape, and the fabrication guards must keep it that way.
4. **Mobile widths.** The hero must not overflow horizontally, the preview card must stay readable, and the background must keep the illuminated tower visible.
5. **The lead form.** The shared `lead-form.js` must keep working against this page: fields `name`, `company`, `inquiries`, `vertical`, the `data-ys-form-error` slot, and the note. The page must not submit the data anywhere.

---

### Task 1: YS Aqar brand assets

**Files:**
- Create: `public/assets/logo-ys-aqar.svg` (replaces the retired moss monogram)
- Create: `public/assets/favicon-ys-aqar.svg` (replaces the retired moss favicon)
- Create: `public/assets/ys-aqar-city.png`
- Create: `public/assets/ys-aqar-city.webp`
- Delete: `public/assets/logo-ys-aqar-on-moss.svg`
- Create: `tests/aqar-assets.test.js` (replaces `tests/homepage-assets.test.js`)
- Delete: `tests/homepage-assets.test.js`
- Modify: `.gitignore` (pending change from the P0 session: the `.env*` line)

**Interfaces:**
- Consumes: the owner's files `/home/yahya/YS-Aqer-icon.svg` (vector mark) and `/home/yahya/11.png` (background, 1672×941).
- Produces: the asset URLs the page will reference — `/assets/logo-ys-aqar.svg`, `/assets/favicon-ys-aqar.svg`, `/assets/ys-aqar-city.webp`, `/assets/ys-aqar-city.png`.

- [ ] **Step 1: Create the feature branch and commit the pending setup**

```bash
git checkout -b feat/ys-aqar-page-redesign
git add .gitignore
git commit -m "chore(gitignore): ignore environment files"
git add docs/superpowers/specs/2026-12-17-ys-aqar-page-redesign-design.md docs/superpowers/plans/2026-12-17-ys-aqar-page-redesign.md
git commit -m "docs(spec): add YS Aqar page redesign design and plan"
```

- [ ] **Step 2: Write the failing asset test**

Create `tests/aqar-assets.test.js`. Follow the structure of `tests/platform-assets.test.js`: start an Express server from `../src/server.js` on port 0, build `baseUrl`, and fetch each asset.

```js
describe("YS Aqar brand assets", () => {
  it("serves the house mark as a titled gradient SVG with a tight viewBox", async () => {
    const res = await fetch(`${baseUrl}/assets/logo-ys-aqar.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("image/svg+xml");
    const body = (await res.text()).trim();
    expect(body.startsWith("<svg")).toBe(true);
    expect(body).toMatch(/<title(?:\s|>)/);
    expect(body).toContain('viewBox="-8 -4 489 330"');
    expect(body).toContain("linearGradient");
    expect(body).toContain('stop-color="#14F8E8"');
    expect(body).toContain('stop-color="#08E4D8"');
  });

  it("serves a square favicon in the mark colour", async () => {
    const res = await fetch(`${baseUrl}/assets/favicon-ys-aqar.svg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("image/svg+xml");
    const body = (await res.text()).trim();
    expect(body.startsWith("<svg")).toBe(true);
    expect(body).toMatch(/<title(?:\s|>)/);
    expect(body).toContain('viewBox="0 0 32 32"');
    expect(body.toUpperCase()).toContain("#14F8E8");
  });

  it("serves the hero background with a WebP alternative", async () => {
    const png = await fetch(`${baseUrl}/assets/ys-aqar-city.png`);
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type") || "").toContain("image/png");
    const webp = await fetch(`${baseUrl}/assets/ys-aqar-city.webp`);
    expect(webp.status).toBe(200);
    expect(webp.headers.get("content-type") || "").toContain("image/webp");
  });

  it("no longer serves the retired moss lockup", async () => {
    const res = await fetch(`${baseUrl}/assets/logo-ys-aqar-on-moss.svg`);
    expect(res.status).toBe(404);
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run tests/aqar-assets.test.js`
Expected: FAIL — the new assets do not exist yet and the moss lockup still returns 200.

- [ ] **Step 4: Write the house mark SVG**

Create `public/assets/logo-ys-aqar.svg` from `/home/yahya/YS-Aqer-icon.svg`: keep the delivered paths and the delivered gradient stops unchanged, drop the `c2pa` metadata block, add a `<title>YS Aqar</title>`, and replace the padding-heavy `viewBox="-60 -138 593 593"` with `viewBox="-8 -4 489 330"`.

The art's real bounds are x `0 → 473` and y `4.5 → 317`, so this viewBox frames it with roughly equal padding on every side. The delivered file leaves the mark small and off-centre inside its box, which is exactly what the header and favicon must not do.

- [ ] **Step 5: Write the favicon SVG**

Create `public/assets/favicon-ys-aqar.svg` with `viewBox="0 0 32 32"`, a `<title>YS Aqar</title>`, the same `#14F8E8` fill, and a simplified house: one roof chevron and a single solid block below it. The two thin inner bars of the delivered mark are about 9% of the art width and vanish at 32px, so they are replaced by one block. Do not use a gradient in this file.

- [ ] **Step 6: Produce the background files**

Copy `/home/yahya/11.png` to `public/assets/ys-aqar-city.png`, and convert it to `public/assets/ys-aqar-city.webp` at quality 82 (Pillow is available: `Image.open(src).save(dst, "WEBP", quality=82)`). Keep the source dimensions at 1672×941 in both files so the `<picture>` fallback does not shift layout.

- [ ] **Step 7: Delete the retired moss lockup**

```bash
git rm public/assets/logo-ys-aqar-on-moss.svg
```

Confirm nothing still references it: `grep -rn "logo-ys-aqar-on-moss" public/ tests/ src/` must return only the deleted path in the git index.

- [ ] **Step 8: Run the test to verify it passes**

Run: `npx vitest run tests/aqar-assets.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 9: Commit**

```bash
git add public/assets/logo-ys-aqar.svg public/assets/favicon-ys-aqar.svg public/assets/ys-aqar-city.png public/assets/ys-aqar-city.webp public/assets/logo-ys-aqar-on-moss.svg tests/aqar-assets.test.js tests/homepage-assets.test.js
git commit -m "feat(brand): replace the YS Aqar mark, favicon, and hero background"
```

---

### Task 2: Shared bilingual layer for the Aqar page

**Files:**
- Modify: `public/platform-i18n.js`
- Modify: `tests/platform-i18n.test.js`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: the `aqar.*` dictionary keys and the per-page metadata contract that Task 3's markup binds to. The page selects its metadata with `data-page="aqar"` on `<html>`.

The complete key list this task must define, with the exact values. Keys prefixed `aqar.` are new; the shared keys listed after them are reused as they are today.

```js
// Shared keys reused unchanged: accessibility.skip, nav.menuLabel, nav.closeMenuLabel,
// language.label, language.switch, form.vertical, form.name, form.namePlaceholder,
// form.company, form.companyPlaceholder, form.inquiries, form.inquiriesPlaceholder,
// form.submit, form.note, form.direct, form.directLink.
"aqar.brand.descriptor": "ذكاء عقاري" | "Real Estate Intelligence",
"aqar.brand.parent": "منتج من YS Dalil" | "A product by YS Dalil",
"aqar.brand.parentAlt": "شعار YS Dalil" | "YS Dalil logo",
"aqar.nav.how": "إزاي بيشتغل" | "How it works",
"aqar.nav.features": "المميزات" | "Features",
"aqar.nav.demo": "معاينة حية" | "Live demo",
"aqar.nav.faq": "الأسئلة الشائعة" | "FAQs",
"aqar.nav.cta": "اطلب Demo" | "Request a demo",
"aqar.hero.badge": "مساعد عقاري ذكي بالمصري" | "AI-Powered Real Estate Assistant",
"aqar.hero.title": "عقارات أذكى... لقرارات أفضل." | "Smarter real estate. Better decisions.",
"aqar.hero.sub": "YS Aqar بيرد على عميلك بالمصري من كتالوج وحداته، يفهم ميزانيته ومنطقته، ويجهّز لفريقك Lead مؤهل بملخص جاهز." | "YS Aqar replies to your customers in Egyptian Arabic from your unit catalogue, understands budget and location, and hands your team a qualified lead summary.",
"aqar.hero.ctaPrimary": "اطلب Demo على شغل شركتك" | "Request a demo",
"aqar.hero.ctaSecondary": "شوف المحادثة التجريبية" | "See the sample conversation",
"aqar.preview.label": "معاينة توضيحية" | "Illustrative preview",
"aqar.preview.client": "عايز شقة في الشيخ زايد بميزانية معقولة — إيه الوحدات المتاحة؟" | "Looking for an apartment in Sheikh Zayed within a reasonable budget — what is available?",
"aqar.preview.assistant": "تمام — دورت في كتالوج مشروعك على الشقق المتاحة في الشيخ زايد. لقيت وحدات مطابقة، والسعر والتشطيب من الكتالوج نفسه." | "Sure — I searched your project's catalogue for the available apartments in Sheikh Zayed. I found matching units; price and finishing come from the catalogue itself.",
"aqar.preview.source": "مصدر: كتالوج مشروعك" | "Source: your catalogue",
"aqar.preview.lead": "Lead جاهز للمتابعة: نوع العقار · المنطقة · الميزانية · مصدر المحادثة" | "Lead ready for follow-up: property type · location · budget · conversation source",
"aqar.cap1": "مساعد بالمصري يفهم العميل" | "An Egyptian-Arabic assistant that understands buyers",
"aqar.cap1sub": "بيفهم الميزانية والمنطقة ونوع العقار" | "Understands budget, location, and property type",
"aqar.cap2": "تأهيل Lead وتلخيصه لفريق المبيعات" | "Every lead qualified and summarised for sales",
"aqar.cap2sub": "تصنيف Hot و Warm و Cold للمتابعة" | "Hot, Warm, and Cold follow-up priority",
"aqar.cap3": "إجابة من كتالوجك مع ذكر المصدر" | "Answers from your catalogue, with the source",
"aqar.cap3sub": "السؤال خارج الكتالوج ليه رد تراجع واضح" | "Questions outside the catalogue get a clear fallback",
"aqar.cap4": "موقعك وواتساب وتيليجرام" | "Your site, WhatsApp, and Telegram",
"aqar.cap4sub": "كلها في نفس سياق واحد" | "All in one shared context",
"aqar.rail.question": "سؤال العميل" | "Customer question",
"aqar.rail.qualify": "تأهيل من بياناتك" | "Qualified from your data",
"aqar.rail.handoff": "تسليم لفريق المبيعات" | "Handoff to sales",
"aqar.journey.kicker": "آلية واضحة من أول سؤال" | "A clear mechanism from the first question",
"aqar.journey.title": "من أول سؤال لحد السيلز." | "From the first question to sales.",
"aqar.journey.sub": "تلات خطوات بتخلّي فريقك يستقبل Leads مؤهلة جاهزة للمتابعة." | "Three steps that hand your team qualified leads ready to follow up.",
"aqar.journey.step1": "الاستفسار" | "The inquiry",
"aqar.journey.step1body": "رد فوري على كل استفسار جديد من موقعك أو القناة، بالمصري." | "An instant reply to every new inquiry from your site or channel, in Egyptian Arabic.",
"aqar.journey.step2": "التأهيل" | "Qualification",
"aqar.journey.step2body": "أسئلة عن الميزانية والمنطقة والغرض من كتالوج بياناتك مع مصدر المعلومة." | "Questions about budget, location, and purpose, answered from your catalogue with the source named.",
"aqar.journey.step3": "التسليم" | "Handoff",
"aqar.journey.step3body": "Lead مؤهل بملخص جاهز يوصل لفريق المبيعات." | "A qualified lead with a summary your sales team can act on.",
"aqar.grounded.kicker": "الإجابات مبنية على بياناتك" | "Answers grounded in your data",
"aqar.grounded.title": "كل إجابة ليها مصدر" | "Every answer has a source",
"aqar.grounded.sub": "الردود على الوحدات والأسعار من كتالوجك المعتمد مع توضيح المصدر، والسؤال خارج الكتالوج يتحول لرد تراجع بدل اختراع إجابة." | "Answers about units and prices come from your approved catalogue with the source named. Questions outside it get a clear fallback instead of an invented answer.",
"aqar.grounded.source1": "مصدر: كتالوج الوحدات" | "Source: unit catalogue",
"aqar.grounded.card1": "الأسعار والتوفر" | "Prices and availability",
"aqar.grounded.card1body": "الرد على أسعار الوحدات والتوفر من كتالوجك المعتمد، مع إشارة للمصدر." | "Answers about unit prices and availability come from your approved catalogue, with the source attached.",
"aqar.grounded.source2": "مصدر: ملفات المشروع" | "Source: project files",
"aqar.grounded.card2": "خطط الدفع والتقسيط" | "Payment and instalment plans",
"aqar.grounded.card2body": "تفاصيل خطط الدفع والتقسيط من ملفات مشروعك المعتمدة." | "Payment and instalment details come from your approved project files.",
"aqar.lead.kicker": "المُخرَج اللي فريقك بيستلم" | "What your team receives",
"aqar.lead.title": "ملخص الـ Lead ولوحة المدير" | "Lead summary and manager dashboard",
"aqar.lead.sub": "Hot / Warm / Cold = أولوية متابعة داخلية، مش ضمان بيع." | "Hot / Warm / Cold is an internal follow-up priority, not a sales guarantee.",
"aqar.lead.card1": "ملخص جاهز للسيلز" | "A summary ready for sales",
"aqar.lead.b1": "الميزانية والمنطقة والغرض من الشراء" | "Budget, location, and purchase purpose",
"aqar.lead.b2": "رقم التواصل ومصدر الاستفسار" | "Contact number and inquiry source",
"aqar.lead.b3": "إجابات العميل وسياق المحادثة المطلوب للمتابعة" | "The customer's answers and the conversation context to follow up on",
"aqar.lead.card2": "لوحة المدير" | "Manager dashboard",
"aqar.lead.b4": "مصدر الاستفسار وحالة التأهيل" | "Inquiry source and qualification status",
"aqar.lead.b5": "مسؤول المتابعة ونتيجة المتابعة" | "Follow-up owner and follow-up result",
"aqar.lead.b6": "الردود والمصادر المستخدمة أثناء المحادثة" | "The replies and sources used during the conversation",
"aqar.lead.note": "التصنيف أداة لترتيب المتابعة، مش ضمان بيع. فريقك هو صاحب قرار التواصل والمعاينة والإغلاق." | "The classification organises follow-up; it does not guarantee a sale. Your team decides the contact, the viewing, and the close.",
"aqar.demo.kicker": "شوفها شغالة" | "See it working",
"aqar.demo.title": "معاينة حية للمحادثة" | "A live look at the conversation",
"aqar.demo.sub": "افتح المحادثة التجريبية وجرّبها زي ما عميلك هيجرّبها." | "Open the sample conversation and try it the way your customer will.",
"aqar.demo.cta": "شوف نموذج المحادثة التجريبية" | "Open the sample conversation",
"aqar.demo.caption": "المساعد بيرد على عملائك بالمصري — ده المقصود. الصفحة ممكن تكون بالإنجليزي، أما هو فبيكلم عميلك بالطريقة اللي بيتكلم بيها." | "The assistant talks to your customers in Egyptian Arabic — by design. This page may be in English, but your customer is met in their own language.",
"aqar.platform.kicker": "المنصة ورا المساعد" | "The platform behind the assistant",
"aqar.platform.title": "YS Aqar مش رد آلي — ده منتج مبني على منصة كاملة بتتوسع معاك." | "YS Aqar is not an auto-reply. It runs on a complete platform that grows with you.",
"aqar.platform.card1": "استيراد الكتالوج بثلاث صيغ" | "Import your catalogue in three formats",
"aqar.platform.card1body": "Excel و CSV و PDF. كشف تلقائي لأعمدة الكتالوج بالعربي والإنجليزي في Excel و CSV، و PDF بيتستورد كملف نص." | "Excel, CSV, and PDF. Automatic Arabic and English column detection for Excel and CSV; PDF catalogues are imported as text.",
"aqar.platform.card2": "تذكير تلقائي بالمتابعة" | "Scheduled follow-up reminders",
"aqar.platform.card2body": "مهام متابعة تتجدول لفريقك فما يتابعش حد." | "Follow-up tasks scheduled for your team, so nobody slips through.",
"aqar.platform.card3": "تحليلات المحادثات" | "Conversation analytics",
"aqar.platform.card3body": "الأرقام اللي بتهمك عن المحادثات والـLeads." | "The numbers that matter about conversations and leads.",
"aqar.platform.card4": "قنوات متعددة" | "Multiple channels",
"aqar.platform.card4body": "موقعك وواتساب وتيليجرام في نفس السياق." | "Your site, WhatsApp, and Telegram in one context.",
"aqar.limits.kicker": "حدود صادقة وتكاليف خارجية" | "Honest limits and external costs",
"aqar.limits.title": "اللي YS Aqar مش بيعمله" | "What YS Aqar does not do",
"aqar.limits.item1": "الفريق يُغلق الصفقة — YS Aqar يؤهل ويسلّم، فريقك يبيع." | "Your team closes the deal — YS Aqar qualifies and hands off; your team sells.",
"aqar.limits.item2": "الذكاء الاصطناعي قد يخطئ — الإجابات من بياناتك مع تراجع للمناطق غير المغطاة." | "The AI can be wrong — answers come from your data with a fallback outside the covered scope.",
"aqar.limits.item3": "تكاليف واتساب/ميتا — رسوم Meta على حساب العميل، بموافقة مسبقة." | "WhatsApp and Meta costs — Meta's fees are billed to the client's account, with prior approval.",
"aqar.limits.item4": "لا ضمان للمبيعات — التصنيف أداة ترتيب، مش ضمان بيع." | "No sales guarantee — the classification organises follow-up, it does not guarantee a sale.",
"aqar.faq.kicker": "قبل ما تبدأ" | "Before you start",
"aqar.faq.title": "الأسئلة الشائعة" | "Frequently asked questions",
"aqar.faq.q1": "هل YS Aqar يستبدل فريق المبيعات؟" | "Does YS Aqar replace my sales team?",
"aqar.faq.a1": "لا. YS Aqar يرد فورًا، يؤهل، ويسلّم Lead منظم لفريقك. فريقك يبقى صاحب قرار التواصل والمعاينة والإغلاق." | "No. YS Aqar replies instantly, qualifies, and hands over an organised lead. Your team still owns the contact, the viewing, and the close.",
"aqar.faq.q2": "هل الإجابات عن الأسعار والوحدات مضمونة؟" | "Are answers about prices and units guaranteed?",
"aqar.faq.a2": "الردود من كتالوجك المعتمد مع ذكر المصدر. الأسئلة خارج الكتالوج تتحول لرد تراجع (fallback) ولا تُخترع إجابة." | "Answers come from your approved catalogue with the source named. Questions outside it get a fallback instead of an invented answer.",
"aqar.faq.q3": "كم تكلفة واتساب؟" | "What does WhatsApp cost?",
"aqar.faq.a3": "رسوم Meta/WhatsApp على حساب العميل، بموافقة مسبقة. نحن لا نمول ولا ندير رسوم القنوات الخارجية." | "Meta and WhatsApp fees are billed to the client's account with prior approval. We do not fund or manage external channel fees.",
"aqar.faq.q4": "ماذا نقيس في التجربة؟" | "What do we measure during the pilot?",
"aqar.faq.a4": "زمن أول رد، اكتمال البيانات، Leads المقبولة من السيلز، المتابعة الفعلية، وردود غير مدعومة بالكتالوج." | "Time to first reply, data completeness, leads accepted by sales, actual follow-up, and replies not supported by the catalogue.",
"aqar.faq.q5": "إيه الملفات اللي بنقدر نستورد منها الكتالوج؟" | "Which files can I import my catalogue from?",
"aqar.faq.a5": "Excel و CSV و PDF. في Excel و CSV بنكشف أعمدة الكتالوج بالعربي والإنجليزي تلقائيًا، و PDF بنستورده كملف نص." | "Excel, CSV, and PDF. Excel and CSV catalogues are mapped to your columns automatically in Arabic and English; PDF catalogues are imported as text.",
"aqar.cta.kicker": "خلّي المساعد يتكلم بلغة شغلك" | "Let the assistant speak your business language",
"aqar.cta.title": "اطلب تجربة على شغل شركتك" | "Request a pilot for your business",
"aqar.cta.body": "اكتب بيانات بسيطة، ونحوّلها لرسالة واتساب جاهزة ترسلها أنت بنفسك. نراجع مجالك واحتياجك ونحدد الخطوة المناسبة." | "Share a few details and we turn them into a WhatsApp message for you to send. We review your market and needs and agree on the right next step.",
"aqar.cta.email": "أو راسلنا بالإيميل:" | "Or email us:",
"aqar.footer.tagline": "منتج من YS-Software" | "A product by YS-Software",
"aqar.footer.parent": "YS Dalil — المنصة الأم" | "YS Dalil — the parent platform",
```

- [ ] **Step 1: Write the failing test**

Extend `tests/platform-i18n.test.js`. The existing harness loads the script in a `vm` sandbox with a fake `document`; add `dataset` to the fake `documentElement` so the page id can be read, and add a helper that loads the module with a given page id.

Add these cases:

```js
it("selects the Aqar page metadata when data-page is aqar", () => {
  const { document, meta } = loadModule(undefined, "aqar");
  expect(document.title).toBe("YS Aqar — مساعد عقاري ذكي بالمصري");
  expect(meta.content).toContain("مساعد عقاري ذكي");
});

it("switches the Aqar page to English metadata and direction", () => {
  const { window, document } = loadModule(undefined, "aqar");
  window.ysDalilSetLanguage("en");
  expect(document.documentElement.dir).toBe("ltr");
  expect(document.title).toBe("YS Aqar — Egyptian-Arabic AI Assistant for Real Estate");
});

it("keeps the platform metadata when no page id is present", () => {
  const { document } = loadModule();
  expect(document.title).toContain("YS Dalil");
});

it("defines every aqar key in both languages", () => {
  const ar = loadModule();
  const en = loadModule();
  const arKeys = Object.keys(ar.translations.ar).filter((key) => key.startsWith("aqar."));
  const enKeys = Object.keys(en.translations.en).filter((key) => key.startsWith("aqar."));
  expect(arKeys.length).toBeGreaterThan(50);
  expect(enKeys.sort()).toEqual(arKeys.sort());
});
```

To support these, `loadModule` must expose the parsed `translations` object. The simplest way to read the dictionary out of the `vm` sandbox is to have the script publish it: add `global.ysSiteTranslations = translations;` next to the existing `global.ysDalilSetLanguage = setLanguage;` export, and read `window.ysSiteTranslations` in the test.

Change the `loadModule` signature to `loadModule(storedLanguage, pageId)` and set `documentElement.dataset` to `pageId ? { page: pageId } : {}`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/platform-i18n.test.js`
Expected: FAIL — no `aqar.*` keys, no per-page metadata.

- [ ] **Step 3: Implement per-page metadata**

In `public/platform-i18n.js`, replace the single `metadata` object with a `pageMetadata` object keyed by page id, and select it at runtime:

```js
var pageMetadata = {
  // The platform entries keep today's title and description strings unchanged.
  platform: {
    ar: { title: <today's Arabic platform title>, description: <today's Arabic platform description> },
    en: { title: <today's English platform title>, description: <today's English platform description> },
  },
  aqar: {
    ar: {
      title: "YS Aqar — مساعد عقاري ذكي بالمصري",
      description: "YS Aqar — مساعد عقاري ذكي يرد على عملاء شركات العقارات بالمصري من كتالوج وحداته ويجهز Leads مؤهلة لفريق المبيعات.",
    },
    en: {
      title: "YS Aqar — Egyptian-Arabic AI Assistant for Real Estate",
      description: "YS Aqar is an Egyptian-Arabic AI assistant for real-estate companies. It answers from your unit catalogue and hands your team qualified leads.",
    },
  },
};
```

The four `<today's ...>` placeholders mean: move the existing `metadata.ar.title`, `metadata.ar.description`, `metadata.en.title`, and `metadata.en.description` strings across unchanged. Do not reword them.

In `setLanguage`, replace `metadata[language]` with the selected page's entry:

```js
var pageId = (document.documentElement.dataset && document.documentElement.dataset.page) || "platform";
var page = pageMetadata[pageId] || pageMetadata.platform;
document.title = page[language].title;
if (description) description.content = page[language].description;
```

Read `pageId` inside `setLanguage` rather than once at load, so the value is always current. Guard `document.documentElement.dataset` because the test harness and older browsers may not provide it.

- [ ] **Step 4: Add the Aqar dictionary**

Add every `aqar.*` key from the table above to both `translations.ar` and `translations.en`, with the left-hand value in Arabic and the right-hand value in English. Keep the existing platform keys untouched.

- [ ] **Step 5: Publish the dictionary for the test**

Next to `global.ysDalilSetLanguage = setLanguage;` add `global.ysSiteTranslations = translations;`. Do not rename or remove the existing export; `public/index.html` and its tests depend on it.

- [ ] **Step 6: Run the test to verify it passes**

Run: `npx vitest run tests/platform-i18n.test.js tests/platform.test.js`
Expected: PASS — the platform page keeps its current title, description, and behaviour.

- [ ] **Step 7: Commit**

```bash
git add public/platform-i18n.js tests/platform-i18n.test.js
git commit -m "feat(i18n): add bilingual copy and per-page metadata for YS Aqar"
```

---

### Task 3: YS Aqar page markup

**Files:**
- Rewrite: `public/aqar/index.html`
- Create: `tests/aqar-page.test.js` (replaces `tests/homepage.test.js`)
- Delete: `tests/homepage.test.js`
- Modify: `README.md`

**Interfaces:**
- Consumes: the `aqar.*` keys and the `data-page="aqar"` contract from Task 2; the asset URLs from Task 1.
- Produces: the DOM contract that Task 4 styles — section ids `#how`, `#grounded`, `#lead`, `#demo`, `#platform`, `#limits`, `#faq`, `#contact`, and the class names listed below.

- [ ] **Step 1: Write the failing page test**

Create `tests/aqar-page.test.js`. Port every guard from `tests/homepage.test.js` and add the new assertions. The ported guards, unchanged in intent:

- one `<h1>`; `<header`, `<nav aria-label=`, `<main id="main"`, `<footer`, `href="#main"`, `id="faq"`.
- no inline `<style`, no `on*=` handlers, no `class="icon"`, every inline `<svg>` has `aria-hidden="true"`, no emoji.
- no `مبيعات مضمونة|ذكاء خارق|إلغاء دور السيلز`, no `/\d+\s*٪|\d+%/`, no `testimonial`.
- every outbound `href` starts with `https://wa.me/`.
- no `src="http`.
- every **local** stylesheet link resolves with a CSS content type, and there are exactly four of them: `/css/brand-tokens.css`, `/css/aqar.css`, `/css/lead-form.css`, `/chat-widget.css`. The Google Fonts link is external, so filter the href list to those starting with `/` before counting.
- the form keeps `data-ys-lead-form`, `name="name"`, `name="company"`, `name="inquiries"`, `name="vertical"`, `data-ys-form-error`.
- at least two elements with `data-ys-ai-open-chat="true"` whose text directly contains `نموذج`.

The new assertions:

```js
it("serves the new Aqar page shell with the aqar page id", async () => {
  const body = await (await fetch(`${baseUrl}/aqar/`)).text();
  expect(body).toContain('<html lang="ar" dir="rtl" data-page="aqar">');
  expect(body).toContain("<title>YS Aqar — مساعد عقاري ذكي بالمصري</title>");
  expect(body).toContain('name="description" content="YS Aqar');
  expect(body).toContain('<link rel="icon" href="/assets/favicon-ys-aqar.svg"');
  expect(body).toContain('<link rel="stylesheet" href="/css/aqar.css"');
});

it("uses the new brand assets and the night-city background", async () => {
  const body = await (await fetch(`${baseUrl}/aqar/`)).text();
  expect(body).toContain('srcset="/assets/ys-aqar-city.webp"');
  expect(body).toContain('src="/assets/ys-aqar-city.png"');
  expect(body).toContain('src="/assets/logo-ys-aqar.svg"');
  expect(body).not.toContain("logo-ys-aqar-on-moss");
});

it("binds the hero and navigation to the aqar dictionary", async () => {
  const body = await (await fetch(`${baseUrl}/aqar/`)).text();
  for (const key of ["aqar.hero.badge", "aqar.hero.title", "aqar.hero.sub", "aqar.nav.how", "aqar.nav.features", "aqar.nav.demo", "aqar.nav.faq", "aqar.nav.cta", "aqar.preview.label", "aqar.preview.client", "aqar.preview.assistant", "aqar.preview.source", "aqar.preview.lead", "aqar.demo.caption", "aqar.platform.card1", "aqar.limits.item4", "aqar.faq.q5", "aqar.cta.title"]) {
    expect(body).toContain(`data-i18n="${key}"`);
  }
});

it("keeps every section anchor the navigation links to", async () => {
  const body = await (await fetch(`${baseUrl}/aqar/`)).text();
  for (const id of ["how", "grounded", "lead", "demo", "platform", "limits", "faq", "contact"]) {
    expect(body).toContain(`id="${id}"`);
  }
});

it("never renders a price, a count, or a customer name in the preview card", async () => {
  const body = await (await fetch(`${baseUrl}/aqar/`)).text();
  const card = body.match(/<aside[^>]*class="[^"]*hero-preview[^"]*"[\s\S]*?<\/aside>/)?.[0] || "";
  expect(card).toBeTruthy();
  const text = card.replace(/<[^>]+>/g, " ");
  expect(text).not.toMatch(/\d/);
  expect(text).not.toContain("أحمد");
});

it("carries the live demo caption in both languages", async () => {
  const body = await (await fetch(`${baseUrl}/aqar/`)).text();
  expect(body).toContain('data-i18n="aqar.demo.caption"');
  expect(body).toContain("مصدر: كتالوج مشروعك");
});
```

The preview card must not contain a digit: its Arabic and English strings above are digit-free by construction.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/aqar-page.test.js`
Expected: FAIL — the page is still the old moss document.

- [ ] **Step 3: Write the page**

Rewrite `public/aqar/index.html`. The shell and the contracts it must honour:

```html
<!DOCTYPE html>
<html lang="ar" dir="rtl" data-page="aqar">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>YS Aqar — مساعد عقاري ذكي بالمصري</title>
    <meta name="description" content="YS Aqar — مساعد عقاري ذكي يرد على عملاء شركات العقارات بالمصري من كتالوج وحداته ويجهز Leads مؤهلة لفريق المبيعات." />
    <meta name="theme-color" content="#0b1220" />
    <link rel="icon" href="/assets/favicon-ys-aqar.svg" type="image/svg+xml" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Manrope:wght@500;600;700;800&display=swap" />
    <link rel="stylesheet" href="/css/brand-tokens.css" />
    <link rel="stylesheet" href="/css/aqar.css" />
    <link rel="stylesheet" href="/css/lead-form.css" />
    <link rel="stylesheet" href="/chat-widget.css" />
  </head>
  <body class="no-js">
```

Sections and their ids, in order: `#how` (journey), `#grounded`, `#lead`, `#demo`, `#platform`, `#limits`, `#faq`, `#contact`.

Class contract used by Task 4 and by the tests above: `.nav-inner`, `.nav-brand`, `.brand-copy`, `.brand-parent`, `.nav-links`, `.nav-actions`, `.language-toggle`, `.nav-cta`, `.hero`, `.hero-media`, `.hero-background`, `.hero-shade`, `.hero-grid`, `.hero-container`, `.hero-copy`, `.hero-badge`, `.hero-title`, `.hero-description`, `.hero-ctas`, `.btn-primary`, `.btn-secondary`, `.hero-preview`, `.preview-head`, `.preview-label`, `.preview-body`, `.bubble`, `.bubble-client`, `.bubble-assistant`, `.preview-source`, `.preview-lead`, `.hero-features`, `.feature-icon`, `.section`, `.container`, `.section-kicker`, `.section-title`, `.section-sub`, `.journey-rail`, `.journey-step`, `.journey-node`, `.journey-dot`, `.journey-label`, `.step-card`, `.step-number`, `.grounded-card`, `.source`, `.lead-badges`, `.badge`, `.badge-hot`, `.badge-warm`, `.badge-cold`, `.badge-unqualified`, `.lead-grid`, `.lead-card`, `.summary-note`, `.demo-section`, `.demo-caption`, `.platform-grid`, `.platform-card`, `.limitations`, `.faq`, `.cta-final`, `.contact-layout`, `.contact-copy`, `.form-card`, `.footer`, `.footer-brand`, `.footer-links`.

Header structure: the YS Aqar mark (`/assets/logo-ys-aqar.svg`) with the wordmark `YS Aqar` as text plus the descriptor bound to `aqar.brand.descriptor`; a divider; the parent mark (`/assets/logo-ys-dalil-3d.svg`, alt from `aqar.brand.parentAlt`) with `aqar.brand.parent`; navigation links to `#how`, `#platform`, `#demo`, `#faq`; the language toggle with `id="language-toggle"`; the demo CTA with `href="#contact"`.

Hero structure: a `picture.hero-media` holding the WebP source and the PNG image, both `aria-hidden` through the container, with `width="1672" height="941"` and `fetchpriority="high"` on the `<img>` so the layout does not shift and the image is not late; a badge; the `h1` with `data-i18n="aqar.hero.title"`; the description; two CTAs — the primary to `https://wa.me/201000703581?text=YS%20Aqar%20Demo%20Request` with `target="_blank" rel="noopener noreferrer"`, the secondary a `button` with `data-ys-ai-open-chat="true"`; the `aside.hero-preview` holding the preview head, the client bubble, the assistant bubble, the source chip, and the lead chip; and the `ul.hero-features` with four items.

The preview card is a static transcript, not an image and not an iframe. Its four text slots bind to `aqar.preview.client`, `aqar.preview.assistant`, `aqar.preview.source`, and `aqar.preview.lead`, and the label binds to `aqar.preview.label`. None of those strings contains a digit.

The live-demo section holds the `aqar.demo.caption` paragraph, the button `data-ys-ai-open-chat="true"` whose text directly contains `نموذج` in the Arabic default, and a second `aqar.demo.cta` button. Keep two elements with that attribute so the existing guard still holds.

The lead form keeps the structure in `public/index.html`: the same `data-ys-lead-form` form, the same four field names, the `data-ys-form-error` paragraph, the note, and the direct WhatsApp link. Reuse the shared `form.*` keys rather than adding new ones.

The footer carries the YS Aqar mark and wordmark, a link to `/`, the email `ys.ai.solutions.eg@gmail.com` as `mailto:`, and no other outbound link.

Scripts, in this order and no others: `/platform-i18n.js`, `/lead-form.js`, `/chat-widget.js`. Keep `<div id="ys-ai-widget-root"></div>`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/aqar-page.test.js`
Expected: PASS.

- [ ] **Step 5: Delete the old page test**

```bash
git rm tests/homepage.test.js
```

- [ ] **Step 6: Update the README**

In the README paragraph that describes the two public pages, change the `/aqar/` half to name `public/aqar/index.html`, `public/css/aqar.css`, the house mark, the favicon, and the night-city background, and state that the page is bilingual Arabic-first.

- [ ] **Step 7: Run the test to verify it passes**

Run: `npx vitest run tests/aqar-page.test.js tests/platform.test.js`
Expected: PASS — the platform homepage is unaffected.

- [ ] **Step 8: Commit**

```bash
git add public/aqar/index.html tests/aqar-page.test.js tests/homepage.test.js README.md
git commit -m "feat(aqar): rebuild the product page with the new identity"
```

---

### Task 4: YS Aqar stylesheet

**Files:**
- Create: `public/css/aqar.css`
- Delete: `public/css/home.css`
- Modify: `public/css/brand-tokens.css`
- Create: `tests/aqar-css.test.js` (replaces `tests/homepage-css.test.js`)
- Delete: `tests/homepage-css.test.js`

**Interfaces:**
- Consumes: the class contract from Task 3.
- Produces: `/css/aqar.css`, referenced by the page.

- [ ] **Step 1: Write the failing CSS test**

Create `tests/aqar-css.test.js`, following the structure of `tests/homepage-css.test.js`:

```js
describe("YS Aqar page CSS", () => {
  it("serves /css/aqar.css with correct content-type", async () => {
    const res = await fetch(`${baseUrl}/css/aqar.css`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("text/css");
  });

  it("defines the product accent tokens", async () => {
    const body = await (await fetch(`${baseUrl}/css/brand-tokens.css`)).text();
    expect(body).toContain("--ys-aqar-accent: #14f8e8");
    expect(body).toContain("--ys-aqar-accent-strong: #08e4d8");
  });

  it("mirrors the hero background in RTL so the tower stays opposite the copy", async () => {
    const body = await (await fetch(`${baseUrl}/css/aqar.css`)).text();
    expect(body).toMatch(/\[dir="rtl"\][\s\S]{0,120}scaleX\(-1\)/);
  });

  it("keeps the hero responsive and free of horizontal overflow", async () => {
    const body = await (await fetch(`${baseUrl}/css/aqar.css`)).text();
    expect(body).toMatch(/@media\s*\(min-width:/);
    expect(body).toMatch(/overflow-x:\s*hidden/);
    expect(body).toContain("max-width");
  });

  it("styles the lead form for the dark surface", async () => {
    const body = await (await fetch(`${baseUrl}/css/aqar.css`)).text();
    expect(body).toMatch(/\.form-field input\s*\{[^}]*background:[^}]*}/s);
    expect(body).toMatch(/\.form-field input:focus\s*\{[^}]*box-shadow:/s);
  });

  it("respects reduced motion and shows focus rings", async () => {
    const body = await (await fetch(`${baseUrl}/css/aqar.css`)).text();
    expect(body).toContain("@media (prefers-reduced-motion: reduce)");
    expect(body).toContain(":focus-visible");
  });

  it("contains no emoji and no url() references", async () => {
    const body = await (await fetch(`${baseUrl}/css/aqar.css`)).text();
    expect(body).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u);
    expect(body).not.toContain("url(");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/aqar-css.test.js`
Expected: FAIL — `/css/aqar.css` does not exist.

- [ ] **Step 3: Add the product accent tokens**

In `public/css/brand-tokens.css`, add to the `:root` block, next to the core palette:

```css
  /* ---- YS Aqar product accent (owner-supplied house mark) ---- */
  --ys-aqar-accent: #14f8e8;
  --ys-aqar-accent-strong: #08e4d8;
```

- [ ] **Step 4: Write the stylesheet**

Create `public/css/aqar.css` for the dark neon identity:

- Import order: `brand-tokens.css` then `aqar.css`. The page's background is the Midnight surface `#0b1220`; sections alternate between `#0b1220` and `#111a2e`.
- Primary button: background `var(--ys-aqar-accent)` with Midnight text, never white, because `#14f8e8` on white fails contrast and `#0b1220` on it passes.
- Secondary button: transparent with a `1px solid var(--ys-aqar-accent)` border and Mist text.
- The hero background fills the section with `object-fit: cover` and `object-position` that keeps the tower on the outer edge; add a `transform: scaleX(-1)` rule scoped to `[dir="rtl"]` so the Arabic layout keeps the tower opposite the copy column.
- A left-to-right gradient scrim over the image, stronger under the text column in each direction, so the copy always has a dark backing.
- Glass surfaces: `background: rgba(17, 26, 46, 0.72)` with `backdrop-filter: blur(12px)` and a `1px` translucent border.
- The preview card is a glass panel with a client bubble, an assistant bubble, a source chip, and a lead chip, each visually distinct.
- The four-capability strip sits along the bottom of the hero as a bordered row, matching the platform page's `.hero-features` pattern.
- Style the lead form for the dark surface: inputs with a translucent `rgba(10, 32, 56, 0.76)` background, Mist text, a visible `:focus-visible` ring, and placeholders in `#87a2b8`, following the platform page's `.cta-final .form-field input` rules.
- Every interactive target is at least `44px` tall; `:focus-visible` outlines are `3px solid var(--ys-aqar-accent)` and are never removed.
- Include `@media (prefers-reduced-motion: reduce)` that disables the glow pulse and the scroll cue animation.
- Include at least one `@media (min-width: ...)` breakpoint, a `max-width` container, and `overflow-x: hidden` on the body to stop horizontal scroll.
- No `url(` reference: the background is served through the `<picture>` element in the markup, not from CSS.
- No emoji in any content string.

- [ ] **Step 5: Delete the retired stylesheet**

```bash
git rm public/css/home.css
```

Confirm nothing still references it: `grep -rn "home.css" public/ tests/ src/` must return no matches.

- [ ] **Step 6: Delete the old CSS test**

```bash
git rm tests/homepage-css.test.js
```

- [ ] **Step 7: Run the test to verify it passes**

Run: `npx vitest run tests/aqar-css.test.js tests/aqar-page.test.js`
Expected: PASS — and the page test's stylesheet-resolution case passes because `/css/aqar.css` now exists.

- [ ] **Step 8: Commit**

```bash
git add public/css/aqar.css public/css/home.css public/css/brand-tokens.css tests/aqar-css.test.js tests/homepage-css.test.js
git commit -m "feat(aqar): style the product page in the new dark identity"
```

---

### Task 5: End-to-end verification

**Files:**
- Modify only if a check fails; commit any fix in the task that owns the affected file.

**Interfaces:**
- Consumes: everything the four previous tasks produced.
- Produces: a verified page and a report for the owner.

- [ ] **Step 1: Run the full suite**

Run: `npm test`
Expected: at least **1194 passed / 8 skipped**, and no failing file.

- [ ] **Step 2: Check the page in the browser at desktop width in Arabic**

Run `npm run dev`, open `http://localhost:3000/aqar/`, and confirm: the house mark and the night-city background render; the headline reads `عقارات أذكى... لقرارات أفضل.`; the preview card shows the client and assistant bubbles with the source chip; the capability strip shows four items; the tower sits on the outer edge of the hero with the copy over the dark side.

- [ ] **Step 3: Switch to English and check the layout**

Use the language toggle. Confirm: `dir` flips to `ltr`; every Arabic string is replaced, including the navigation, the capability strip, the section headings, and the FAQ; the background is no longer mirrored; the demo caption is present and explains that the assistant speaks Egyptian Arabic.

- [ ] **Step 4: Check the mobile width in both languages**

At 390×844 confirm: no horizontal scroll; the copy stacks above the preview card; the tower stays visible in the background; the navigation collapses into the menu button and Escape closes it; the capability strip wraps into a single column.

- [ ] **Step 5: Exercise the interactions**

Confirm the WhatsApp primary link opens the expected `wa.me` URL in a new tab; the `data-ys-ai-open-chat` buttons open the live widget and the widget answers in Egyptian Arabic; the lead form builds a WhatsApp message on the device and shows the inline error when a required field is empty.

- [ ] **Step 6: Check the console**

Open the browser console. Confirm no errors and no CSP violations: the page loads only same-origin scripts, the Google Fonts stylesheet is the only external resource, and the widget's API calls target the same origin.

- [ ] **Step 7: Report and hand back**

Report to the owner: the branch name, the commits, the test counts, the checks performed, and the deployment status. **Do not push or deploy.** Deployment happens only after the owner approves.

---

## Appendix: file map

| File | Task | Responsibility |
|---|---|---|
| `public/assets/logo-ys-aqar.svg` | 1 | The owner-supplied house mark, tightly framed |
| `public/assets/favicon-ys-aqar.svg` | 1 | Simplified 32px mark |
| `public/assets/ys-aqar-city.png` / `.webp` | 1 | The owner-supplied night-city hero background |
| `public/platform-i18n.js` | 2 | Shared bilingual layer: per-page metadata plus the `aqar.*` dictionary |
| `public/aqar/index.html` | 3 | The page |
| `public/css/aqar.css` | 4 | The page's styles |
| `public/css/brand-tokens.css` | 4 | Adds the product accent tokens |
| `public/css/lead-form.css`, `public/lead-form.js`, `public/chat-widget.js`, `public/chat-widget.css` | — | Reused unchanged |
| `tests/aqar-assets.test.js` | 1 | Asset contract |
| `tests/platform-i18n.test.js` | 2 | Bilingual contract, both pages |
| `tests/aqar-page.test.js` | 3 | Page contract and fabrication guards |
| `tests/aqar-css.test.js` | 4 | Stylesheet contract |
| `README.md` | 3 | Documentation of the page |
