# YS Aqar Product Page Redesign — Design

## Intent

Replace the current YS Aqar product page at `/aqar/` with a bilingual landing page built around the owner-supplied house mark and night-city background. The page must present YS Aqar as the AI assistant that real-estate companies use, make the product's mechanism obvious in one screen, and convert visitors into demo requests. It must not invent customers, revenue, or performance numbers.

## Audience and page job

- **Who:** real-estate companies of any size that receive customer inquiries and need fast, qualified answers and a sales-ready handoff.
- **What we are not:** a property developer and not a site for a specific development. YS AI Solutions sells the product; it does not sell buildings.
- **Job of the page:** show the mechanism, prove it works, and ask for a demo on the visitor's own business.
- **Languages:** Arabic is primary. English is a complete, equal-quality translation. Arabic is the default on first visit.

## Chosen approach

Redesign `/aqar/` **in place** at the same path. The platform homepage already links to `/aqar/` with `target="_blank"`, so the path must keep working and must keep carrying one brand.

| Option | Verdict |
|---|---|
| **(a) Redesign `/aqar/` at the same path** — **chosen** | The existing link keeps working, one URL, one identity, one SEO surface |
| (b) New page at `/aqar-v2/` | Rejected: two YS Aqar identities and two URLs for the same content |
| (c) `/aqar/` plus a new `/real-estate/` path with redirects | Rejected: redirect and link-maintenance cost with no present benefit |

The owner chose (a).

### Rejected content from the supplied mockup

The mockup (`1.jpeg`, 1600×900) is the visual target for the hero, not a content spec. The following are deliberately not built:

- **The three floating stat cards** (`+120% Increase in Leads`, `12.5K+ Happy Clients`, `3.8K+ Properties Listed`). These are fabricated. The product has one tenant and a mock AI fallback; there are no customers, no lead volume, and no property inventory to cite. The current YS Aqar page states "لا أرقام مخترعة" and has a "حدود صادقة" section — shipping invented numbers would break the trust the page is built to earn.
- **English navigation.** The Arabic-first page uses Arabic navigation; the language toggle is the only path to English.
- **`Home`** (meaningless on a landing page) and **`Pricing`** (no price is published and none may be implied).
- **The duplicate English line under the headline** ("Smart Real Estate. Better Decisions."). One Arabic headline, one English eyebrow, one Arabic sub-copy.
- **The generic SaaS section structure** ("Features / Solutions / Pricing / About"). Sections are chosen by what they prove about this product.

### The replacement for the stat cards

The hero's right-hand glass cards become **one preview card showing the shape of a conversation** — customer question, assistant answer sourced from the client's catalogue, and the qualified lead handed to sales. The card is explicitly labelled as an illustrative preview and carries **no prices, no unit counts, no customer names, and no performance claims**. A secondary control opens the real, live demo widget so the visitor can see the actual product.

## Brand and visual system

- **Mark:** the owner-supplied house mark (`/home/yahya/YS-Aqer-icon.svg`), gradient `#14F8E8 → #08E4D8`, on Midnight `#0B1220`. It replaces the retired moss/ink journey monogram.
- **Background:** the owner-supplied night-city image (`/home/yahya/11.png`, 1672×941) — lit residential tower, palm trees, water reflections, cyan orbital rings. It replaces the platform's abstract podium background for this page only.
- **Family coherence:** the header shows the YS Aqar mark and wordmark, a divider, then the parent YS Dalil mark with "منتج من YS Dalil". The footer repeats both. The page shares the parent platform's Midnight/Surface/Teal/Amber tokens from `public/css/brand-tokens.css` and adds one product accent token for the mark's glow.
- **Type:** IBM Plex Sans Arabic for Arabic, Inter/Manrope for English — the same pairing the platform homepage already loads.
- **Shape language:** thin illuminated borders, restrained glass surfaces, soft teal glow on the mark and on active states. No emoji used as icons; inline SVG icons only.
- **The YS Aqar wordmark and descriptor are built in HTML** (mark image + text) rather than baked into an image file, so they stay sharp, translatable, and selectable. No new lockup asset is required.

## Assets to produce

| Asset | Source | Action |
|---|---|---|
| `public/assets/logo-ys-aqar.svg` | `YS-Aqer-icon.svg` | Replace with the house mark. Tighten the viewBox: the delivered art occupies roughly x 0→473, y 4.5→317 inside `viewBox="-60 -138 593 593"`, so the current file renders the mark small and off-centre. Use a tight, symmetric viewBox around the art. Keep the delivered gradient untouched. |
| `public/assets/favicon-ys-aqar.svg` | new | Simplified mark for 32px: roof plus a single solid block. The two thin inner bars in the delivered mark are ~9% of the art width and disappear at favicon size. |
| `public/assets/ys-aqar-city.webp` / `.png` | `11.png` | WebP plus PNG fallback, served through `<picture>` like the platform hero. |
| `public/assets/logo-ys-aqar-on-moss.svg` | — | Delete. The moss identity is retired with the page. It is referenced only by the old page and its test. |

The parent YS Dalil mark (`logo-ys-dalil-3d.svg`) is reused as-is in the header and footer.

## Page structure

Order and purpose, top to bottom:

1. **Header** — YS Aqar mark + wordmark + "Real Estate Intelligence" descriptor, divider, parent mark + "منتج من YS Dalil", navigation, language toggle, demo CTA. A link back to `/` for the parent platform.
2. **Hero** — background, badge, headline, sub-copy, two CTAs, the conversation preview card, and the four-capability strip. The background is decorative (`aria-hidden`).
3. **Journey** — "من أول سؤال لحد السيلز": question → qualification → handoff. The product's core mechanism, carried over from the current page.
4. **Grounded answers** — answers come from the client's own catalogue with the source named, and questions outside it get an explicit fallback. The differentiator against generic chatbots.
5. **Lead handoff and manager dashboard** — what the client actually receives: budget, location, purpose, contact, conversation source, and a Hot/Warm/Cold follow-up priority. Carried over from the current page.
6. **Live demo** — the real widget, opened from this section. The only proof on the page that is not a claim.
7. **The platform behind the assistant** — the product contains capabilities the current page never mentions. Every claim below is verified in the code:
   - **Catalogue import in three formats.** `.xlsx`, `.csv`, and `.pdf` all go through the admin knowledge API (`api/knowledge.js` → `lib/knowledge/service.js`). Excel and CSV catalogues are mapped to canonical fields automatically, matching Arabic and English header aliases — unit name, price, location, area, bedrooms, and the rest — without manual column mapping (`lib/knowledge/parse.js`, `FIELD_ALIASES`).
   - **Scheduled follow-up reminders.** `lib/followup.js`, `lib/followup-runner.js`, and the `/api/cron/followups` job.
   - **Conversation analytics.** `lib/analytics.js` and `lib/analytics-report.js`.
   - **Multi-channel adapters.** `lib/channels/`, covering the site's embed widget, WhatsApp, and Telegram.

   The owner chose to list these as current, verified capabilities rather than a roadmap. The section therefore promises nothing that is not already built.

   | Slot | Arabic | English |
   |---|---|---|
   | Section title | المنصة ورا المساعد | The platform behind the assistant |
   | Sub-copy | YS Aqar مش رد آلي — ده منتج مبني على منصة كاملة بتتوسع معاك. | YS Aqar is not an auto-reply. It runs on a complete platform that grows with you. |
   | Card 1 | استيراد الكتالوج بثلاث صيغ | Import your catalogue in three formats |
   | Card 1 body | Excel و CSV و PDF. كشف تلقائي لأعمدة الكتالوج بالعربي والإنجليزي في Excel و CSV، و PDF بيتستورد كملف نص. | Excel, CSV, and PDF. Automatic Arabic and English column detection for Excel and CSV; PDF catalogues are imported as text. |
   | Card 2 | تذكير تلقائي بالمتابعة | Scheduled follow-up reminders |
   | Card 2 body | مهام متابعة تتجدول لفريقك فما يتابعش حد. | Follow-up tasks scheduled for your team, so nobody slips through. |
   | Card 3 | تحليلات المحادثات | Conversation analytics |
   | Card 3 body | الأرقام اللي بتهمك عن المحادثات والـLeads. | The numbers that matter about conversations and leads. |
   | Card 4 | قنوات متعددة | Multiple channels |
   | Card 4 body | موقعك وواتساب وتيليجرام في نفس السياق. | Your site, WhatsApp, and Telegram in one context. |
8. **Honest limits** — the team closes the deal, the AI can be wrong, Meta/WhatsApp fees are on the client's account, the priority label is not a sales guarantee. Carried over from the current page.
9. **FAQ** — carried over, updated for the new copy.
10. **Final CTA and lead form** — the existing WhatsApp form, unchanged in behaviour.
11. **Footer** — YS Aqar identity, parent platform link, and email. No third-party outbound link: the page's only external destination is WhatsApp, which keeps the existing outbound-link guard intact.

Every section answers one question a real-estate company asks: *what does it do, will it be right, what do my salespeople get, can I try it, what does it not do, how do I start.*

### The four-capability strip

The mockup's bottom strip, rewritten to capabilities the product actually has:

| Arabic | English |
|---|---|
| مساعد بالمصري يفهم العميل | An Egyptian-Arabic assistant that understands buyers |
| تأهيل Lead وتلخيصه لفريق المبيعات | Every lead qualified and summarised for sales |
| إجابة من كتالوجك مع ذكر المصدر | Answers from your catalogue, with the source |
| موقعك وواتساب وتيليجرام | Your site, WhatsApp, and Telegram |

### The conversation preview card

Label: "معاينة توضيحية" / "Illustrative preview". Sample beats, no numbers:

- Customer: a request for an apartment in a named district with a stated budget.
- Assistant: confirms it searched the client's catalogue, states the catalogue is the source.
- Handoff chip: the qualified lead summary arriving for the sales team.

A control below opens the live demo widget. The card is static HTML/CSS, not an iframe, and not a screenshot.

## Copy

Arabic primary. The English version is a full translation, not a summary.

| Slot | Arabic | English |
|---|---|---|
| Title | YS Aqar — مساعد عقاري ذكي للمصري | YS Aqar — Egyptian-Arabic AI Assistant for Real Estate |
| Badge | مساعد عقاري ذكي بالمصري | AI-Powered Real Estate Assistant |
| Headline | عقارات أذكى... لقرارات أفضل. | Smarter real estate. Better decisions. |
| Sub-copy | YS Aqar بيرد على عميلك بالمصري من كتالوج وحداته، يفهم ميزانيته ومنطقته، ويجهّز لفريقك Lead مؤهل بملخص جاهز. | YS Aqar replies to your customers in Egyptian Arabic from your unit catalogue, understands budget and location, and hands your team a qualified lead summary. |
| Primary CTA | اطلب Demo على شغل شركتك | Request a demo |
| Secondary CTA | شوف المحادثة التجريبية | See the sample conversation |
| Nav | إزاي بيشتغل · المميزات · معاينة حية · الأسئلة الشائعة | How it works · Features · Live demo · FAQs |

The headline deliberately echoes the parent platform's "بيزنسك أذكى." so the two pages read as one family.

## Bilingual behaviour

The repository already has a working bilingual mechanism in `public/platform-i18n.js`: `data-i18n` and `data-i18n-attr` bindings, `lang` and `dir` switching, `<title>` and meta description updates, an accessible mobile menu with Escape handling, a persisted language choice, and a `ys:languagechange` event. The Aqar page reuses it — **no second i18n system is introduced.**

Changes to the shared script:
- Title and description become per page. The page identity comes from `data-page` on `<html>`; when absent the script keeps today's platform behaviour, so `public/index.html` needs no markup change and its tests stay green.
- The dictionary gains an `aqar.*` namespace for both languages. The script applies only the keys present on the page, so the platform page is unaffected.
- The script file **keeps its name**, `public/platform-i18n.js`, with a comment at the top stating that it serves both pages. Renaming it would touch the platform homepage and its tests for no functional gain, so the change stays scoped to the Aqar page. The platform page needs no markup change and its tests stay green.

The stored language key stays `ys-dalil-language`, so a visitor who switches to English on the platform homepage arrives in English on `/aqar/` and back.

### The live demo stays in Egyptian Arabic — by design

The widget has no language setting. Its greetings, replies, and quick replies are Egyptian Arabic, defined in `lib/templates/index.js` and produced by `lib/conversation/engine.js`. That is the product's core value: the assistant talks to buyers the way they actually talk. The widget is therefore neither translated nor changed.

In English mode the page chrome is English while the demo conversation is Egyptian Arabic. The live-demo section carries an explicit caption saying exactly that, so a visitor reads it as the intended behaviour rather than an untranslated leftover.

### RTL and LTR

The mockup mixes an LTR header with Arabic copy. The build is a true Arabic RTL page: the header brand sits on the right, navigation flows right to left, and the direction flips with the language toggle.

The hero background is mirrored in RTL (`scaleX(-1)`) so the illuminated tower stays opposite the text column: in Arabic the tower sits on the left and the copy on the right over empty sky; in English the original composition applies. Mobile uses the same image with `object-fit: cover` and a focal position that keeps the tower visible; no separate mobile image is produced.

## Navigation and footer

- Header navigation is Arabic/English per language: how it works, features, live demo, FAQs. No home link, no pricing link.
- The demo CTA is in the header on desktop and inside the mobile menu on small screens.
- The footer carries the YS Aqar mark and wordmark, a link to the parent platform `/`, the email address, and the TikTok link.
- Every outbound link opens with `target="_blank" rel="noopener noreferrer"`, matching the existing product link on the platform homepage.

## Accessibility

- Body text on Midnight uses Mist `#F1F5F9`; the bright teal primary button uses Midnight text, never white, per the token contrast rules.
- The background image is decorative and hidden from assistive technology; the mark carries meaningful alt text.
- Interactive targets are at least 44×44px. Focus rings are visible and never removed.
- The preview card is a static, readable transcript in the document flow, not a decorative image.
- The mobile menu keeps `aria-expanded`, closes on Escape, and restores focus.
- Motion is limited to short fades and glow pulses, and is disabled under `prefers-reduced-motion`.

## Performance

- WebP background with a PNG fallback through `<picture>`, explicit `width`/`height` to avoid layout shift, `fetchpriority="high"` on the hero image.
- The hero mark is an inline-referenced SVG; no raster logo in the critical path.
- No new runtime dependency, no framework, no build step. The page is static HTML, CSS, and vanilla JS, served from `public/` exactly as the platform homepage is.
- The CSP already permits the required script, style, font, and image sources. No inline `<script>` is used, because `script-src` allows `'self'` only.
- Below-the-fold images are lazy-loaded; none of the page's own images sit below the fold except decorative ones.

## Out of scope

- **No signup, login, or authentication page.** YS Aqar is not self-serve: each client's catalogue, brand, channels, and handoff rules are configured with them, and a generic signup would create half-configured tenants. The conversion path stays the demo request, which is proven. A signup page becomes worth building only when onboarding is repeatable enough that a tenant can go live unaided and more than one self-serve client exists.
- No pricing section, no plan comparison, no trial signup.
- No customer testimonials, logos, case studies, revenue figures, lead counts, or conversion statistics — none are available, and inventing them is excluded.
- No change to the platform homepage, the admin console, the API, the widget's behaviour, or the lead form's behaviour.
- **No new import formats.** The page names Excel, CSV, and PDF because those are what the product accepts today. Adding `.xls`, JSON, pasted text, or a Google Sheets link is a product change and belongs to its own batch.
- No change to the tenant landing template (`/landing/<slug>`) or the admin login page.

## Constraints

- Static Express site on the existing Vercel configuration. `/aqar/` is served from `public/aqar/index.html` by both `express.static` locally and the catch-all route in `vercel.json`.
- All code, comments, and commit messages in English. User-facing Arabic stays Egyptian Arabic.
- Existing product behaviour and the P0 hardening work in `feat/p0-hardening-batch-1` are preserved; the redesign is additive on top of the current production state.
- No push and no deployment without owner approval.
- The full test suite must stay at or above the current 1194 passing tests, with 8 skipped.

## Testing

RED/GREEN per unit, full suite before completion.

1. **`tests/aqar-page.test.js`** (new; replaces `tests/homepage.test.js`) — the served `/aqar/` document contains the new lockup, the new background asset references, the section anchors, the `aqar.*` i18n bindings, `<html lang="ar" dir="rtl">`, and none of the fabricated figures (`+120%`, `12.5K`, `3.8K`).
2. **`tests/platform-i18n.test.js`** (extended) — Arabic is the default, switching to English updates `lang`, `dir`, title, description, and copy; the Aqar page metadata is selected by `data-page="aqar"`; the platform page keeps its current metadata and behaviour.
3. **`tests/aqar-assets.test.js`** (new; replaces `tests/homepage-assets.test.js`) — the new mark, favicon, and background assets are served with correct content types.
4. **`tests/aqar-css.test.js`** (new; replaces `tests/homepage-css.test.js`) — the new stylesheet is served and contains the layout rules the page depends on.
5. **`tests/platform-assets.test.js`** — no change needed. It asserts that `/assets/logo-ys-aqar.svg` and `/assets/favicon-ys-aqar.svg` are served, and both filenames survive the redesign.
6. **Browser check** at desktop and mobile widths, in Arabic and English: hero composition, mirrored background, navigation, language toggle, the live demo widget, and the lead form.

## Files to change

| File | Change |
|---|---|
| `public/aqar/index.html` | Rewrite |
| `public/css/aqar.css` | New (replaces `public/css/home.css`, which becomes unused) |
| `public/css/home.css` | Delete |
| `public/assets/logo-ys-aqar.svg` | Replace |
| `public/assets/favicon-ys-aqar.svg` | Replace |
| `public/assets/logo-ys-aqar-on-moss.svg` | Delete |
| `public/assets/ys-aqar-city.webp`, `.png` | New |
| `public/platform-i18n.js` | Extend (per-page metadata, `aqar.*` keys). Filename unchanged. |
| `tests/homepage.test.js` → `tests/aqar-page.test.js` | Rewrite |
| `tests/homepage-assets.test.js` → `tests/aqar-assets.test.js` | Rewrite |
| `tests/homepage-css.test.js` → `tests/aqar-css.test.js` | Rewrite |
| `tests/platform-i18n.test.js` | Extend |
| `tests/platform-assets.test.js` | No change |
| `README.md` | Update the page and asset description |

## Open items for the owner

**One optional addition, outside the page redesign.** The product currently accepts `.xlsx`, `.csv`, and `.pdf` for knowledge and catalogue upload. If the owner wants the import capability to cover more formats — legacy `.xls`, JSON, pasted plain text, or a Google Sheets link — that is a product change, not a page change. It would be a separate small batch with its own tests, and only then could the page name those formats. The page as specified claims the three formats that exist today.

No other open items. The copy in this document is proposed by the builder and needs a read-through; the owner may adjust wording without changing the structure.

## Decisions made by the builder

- Path and approach (a) — confirmed by the owner.
- Stat cards replaced by the conversation preview card, and the rule that the preview carries no commercial figures — argued from the "no invented numbers" principle already on the page.
- The conversation preview is a static transcript, not a screenshot and not an embedded iframe.
- **The live demo stays in Egyptian Arabic in both languages.** The widget has no language setting, and Egyptian Arabic is the product's differentiator; the page chrome is bilingual and the demo section states plainly that the assistant talks to buyers in Egyptian Arabic.
- **The "platform behind the assistant" section lists capabilities verified in the code**, chosen by the owner over a roadmap section. Catalogue import is stated as three formats — Excel, CSV, and PDF — because that is what the product actually accepts. Automatic Arabic and English column detection applies to Excel and CSV; PDF catalogues are imported as extracted text, so the copy does not claim column mapping for PDF.
- HTML-built wordmark rather than a new image asset.
- Background mirrored in RTL; mobile reuses the same image with focal positioning rather than a second asset.
- Shared i18n script extended rather than a second i18n system.
- The retired moss identity is deleted rather than kept as an unused asset.
