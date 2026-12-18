# YS Aqar product identity + platform product showcase — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give YS Aqar its own visual identity (Copper City) across its page, its mark and the platform's Solutions section, and rebuild the two chat surfaces so the preview and the live widget show one coherent, truthful product.

**Architecture:** One accent token pair in `public/css/brand-tokens.css` is the single source of the product colour; every accent reference in `public/css/aqar.css` goes through it via `color-mix()`, so a re-skin is a two-token edit. The canonical token block also carries the derived `--ys-aqar-accent-tint` and `--ys-aqar-accent-glow` values from the approved spec (§6.3), so the identity contract is complete on the product side too. The platform declares its own `--product-*` contract on the product card, so the next product needs one block and no new CSS. The hero preview is a static, collapsible illustration that borrows the live widget's visual language; the widget itself becomes product-configurable through two optional script attributes, defaulting to today's appearance. **Product mode is triggered by the presence of `data-accent` on the script tag** — a value that arrives through the global widget configuration does not switch a consumer into product mode.

**Tech Stack:** Static HTML/CSS/ES5-compatible browser JavaScript (no build step), shared bilingual dictionary in `public/platform-i18n.js`, Vitest contract tests in `tests/`.

**Spec:** `docs/superpowers/specs/2026-12-18-ys-aqar-product-identity-design.md` (read it before Task 1 — it carries the rationale, the measured contrast table and the copy that is binding).

## Global Constraints

- The platform keeps its own palette: `--dalil-teal #00dcc8`, `--dalil-cyan #27bdf5`, midnight `#061525`. The platform's CTA stays teal.
- The product colour is **Copper City**: `--ys-aqar-accent: #ffb020`, `--ys-aqar-accent-strong: #f07d19`, plus the derived `--ys-aqar-accent-tint: rgba(255, 176, 32, 0.14)` and `--ys-aqar-accent-glow: rgba(255, 176, 32, 0.55)`. Mark gradient `#FFC24A → #F97316`; favicon `#FFB020`.
- The platform product card declares `--product-accent: #ffb020`, `--product-accent-strong: #f07d19`, `--product-accent-tint: rgba(255, 176, 32, 0.14)`, `--product-accent-glow: rgba(255, 176, 32, 0.55)`.
- **Never place light text on the accent** — mist on `#ffb020` is 1.67:1. Accent-filled surfaces use midnight text (10.24:1).
- Every new string exists in `public/platform-i18n.js` for **both** `ar` and `en`, and the static HTML fallback equals the Arabic dictionary value (the existing parity guard enforces this).
- The preview keeps its **"معاينة توضيحية / Illustrative preview"** disclosure visible at all times.
- The preview states **no digits, no prices, no unit counts, no customer names**, in either language, and **no emoji** (`tests/aqar-page.test.js` forbids emoji in the page HTML, and the parity guard forces the dictionary to match).
- The preview's assistant lines are the product's real behaviour (the real-estate template in `lib/templates/index.js`), and the final assistant line is written in the **future tense** ("I will look through…") — it never claims units were found.
- Accent text on the dark surfaces stays ≥ 4.5:1; interactive targets stay ≥ 44×44 px.
- The Aqar page carries **no teal** after Task 1 — no `--ys-teal`, no `rgba(20, 248, 232, …)`, no hard-coded accent literal.
- All code, comments and commit messages are in English. User-facing copy is Arabic and English.
- One conventional commit per task. No push and no deployment without the owner's explicit approval.

## Review Focus

Most likely to bite a real visitor — each line gets a test in the task that owns the code:

1. **A visitor on a 320–390 px phone with the preview open** → the card must not overflow horizontally or push the city photo off-screen (Task 3).
2. **A visitor whose browser lacks `color-mix()`** → the accent layer must degrade to the neutral style, never to an invisible border or an unreadable bubble (Task 1).
3. **A visitor toggling the language while the preview is collapsed** → the toggle's accessible label must still describe the action that is available (Task 3).
4. **A visitor arriving from the platform's product name** → must land on `/aqar/` in a new tab, and the platform page must be otherwise untouched (Task 2).
5. **A keyboard-only visitor** → the preview toggle and the product-name link must be reachable, visibly focused and operable (Task 3, Task 2).
6. **A visitor on the platform page who never opens the widget** → the unconfigured widget must look exactly as it does today (Task 4).

---

## File structure

| File | Responsibility after this plan |
|---|---|
| `public/css/brand-tokens.css` | the product accent tokens — the only place the Copper City hex lives for the Aqar page |
| `public/css/aqar.css` | the Aqar page's own styles; every accent reference goes through `--ys-aqar-accent` |
| `public/css/platform.css` | the platform's own styles plus the reusable `--product-*` contract for product cards |
| `public/css/chat-widget.css` | the widget's own styles, including the opt-in product mode |
| `public/aqar/index.html` | the Aqar page markup (hero preview, widget script attributes) |
| `public/index.html` | the platform markup (product badge, product-name link, future dots) |
| `public/platform-i18n.js` | the shared bilingual dictionary for both pages |
| `public/chat-widget.js` | the shared widget; reads its optional `data-avatar` / `data-accent` |
| `public/aqar/aqar-preview.js` | **new** — page-scoped behaviour for the hero preview (open/close, responsive default, label) |
| `public/assets/logo-ys-aqar.svg`, `public/assets/favicon-ys-aqar.svg` | the product mark, in the product colour |

---

### Task 1: The product colour (Copper City) across the Aqar page and its mark

**Files:**
- Modify: `public/css/brand-tokens.css:39-41`
- Modify: `public/css/aqar.css` (every `rgba(20, 248, 232, …)` occurrence, and the lead badges at `:753-755`)
- Modify: `public/assets/logo-ys-aqar.svg` (the two gradient stops)
- Modify: `public/assets/favicon-ys-aqar.svg` (the house glyph)
- Test: `tests/aqar-assets.test.js:28-29,40`
- Test: `tests/aqar-css.test.js:83-84` and the badge contrast test at `:178-191`

**Interfaces:**
- Consumes: nothing (first task).
- Produces: the CSS custom properties `--ys-aqar-accent` (`#ffb020`) and `--ys-aqar-accent-strong` (`#f07d19`) on `:root`, the mark gradient `#FFC24A → #F97316`, and the favicon in `#FFB020`. Later tasks reference these properties by name.

- [ ] **Step 1: Write the failing tests**

In `tests/aqar-assets.test.js`, change the two logo expectations and the favicon expectation to the new values:

```js
expect(body).toContain('stop-color="#FFC24A"');
expect(body).toContain('stop-color="#F97316"');
expect(body.toUpperCase()).toContain("#FFB020");
```

In `tests/aqar-css.test.js`, change the token expectations (`:83-84`) to:

```js
expect(body).toContain("--ys-aqar-accent: #ffb020");
expect(body).toContain("--ys-aqar-accent-strong: #f07d19");
```

and add two new guards to the same file (the file already has `brandTokens()`, `resolveColor()` and `contrastRatio()` helpers):

```js
it("keeps every accent reference on the shared token", async () => {
  const css = await readFile("/css/aqar.css");
  expect(css).not.toMatch(/20,\s*248,\s*232/i);
  expect(css).not.toMatch(/rgba\(\s*255,\s*176,\s*32/i);
  expect(css).toMatch(/color-mix\(in srgb,\s*var\(--ys-aqar-accent\)/);
});

it("gives the product accent enough contrast on the dark surface", async () => {
  const tokens = await brandTokens();
  const accent = resolveColor("var(--ys-aqar-accent)", tokens);
  const surface = resolveColor("var(--ys-midnight)", tokens);
  expect(accent).toBeTruthy();
  expect(surface).toBeTruthy();
  expect(contrastRatio(accent, surface)).toBeGreaterThanOrEqual(4.5);
});
```

> `resolveColor()` only understands a `var(--ys-…)` reference or a literal hex — pass `"var(--ys-aqar-accent)"`, never the bare token name.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `npx vitest run tests/aqar-assets.test.js tests/aqar-css.test.js`
Expected: FAIL on the old aqua values.

- [ ] **Step 3: Change the tokens, the mark and the favicon**

In `public/css/brand-tokens.css`, replace the Aqar block:

```css
/* ---- YS Aqar product identity (Copper City) ---- */
--ys-aqar-accent: #ffb020;
--ys-aqar-accent-strong: #f07d19;
```

In `public/assets/logo-ys-aqar.svg`, set the two gradient stops to `#FFC24A` and `#F97316`. In `public/assets/favicon-ys-aqar.svg`, set the group stroke and the rect fill to `#FFB020`.

- [ ] **Step 4: Migrate every hard-coded aqua in `public/css/aqar.css`**

Replace each `rgba(20, 248, 232, A)` with `color-mix(in srgb, var(--ys-aqar-accent) A%, transparent)`, keeping each site's own alpha (the file uses seventeen alphas from 0.06 to 0.90, each carrying its own role — grid lines, borders, fills, gradients, shadows, focus rings). Use `--ys-aqar-accent-strong` instead of the base accent only where the original used the deeper aqua tone.

Every accent declaration must be **additive over a neutral fallback** — a `border-color` that leaves an existing `border`, a second background layer, or a `box-shadow` — so a browser without `color-mix()` shows the neutral style instead of an invisible element. Where a rule would otherwise lose its only visible paint, add the neutral literal first.

- [ ] **Step 5: Re-skin the lead badges**

```css
.badge-hot { background: #f87171; color: var(--ys-midnight); }
.badge-warm { background: var(--ys-aqar-accent); color: var(--ys-midnight); }
.badge-cold { background: #475569; color: var(--ys-mist); }
```

The existing badge-contrast guard must stay green: 6.71:1, 10.24:1 and 7.58:1. (`resolveColor()` reads `--ys-aqar-accent` and `--ys-midnight` straight out of `brand-tokens.css`, so the guard needs no change.)

- [ ] **Step 6: Run the tests and watch them pass**

Run: `npx vitest run tests/aqar-assets.test.js tests/aqar-css.test.js tests/aqar-page.test.js tests/aqar-i18n-contract.test.js`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add public/css/brand-tokens.css public/css/aqar.css public/assets/logo-ys-aqar.svg public/assets/favicon-ys-aqar.svg tests/aqar-assets.test.js tests/aqar-css.test.js
git commit -m "feat(aqar): give the product its Copper City identity"
```

---

### Task 2: The platform Solutions showcase — product colour, circle badge, clickable name

**Files:**
- Modify: `public/index.html:138-161`
- Modify: `public/css/platform.css:159-173`
- Test: `tests/platform.test.js`
- Test: `tests/platform-css.test.js`

**Interfaces:**
- Consumes: nothing from Task 1 (the card declares its own `--product-*` values, so the platform never depends on the Aqar page's tokens).
- Produces: the class `.product-card--featured` carrying `--product-accent`, `--product-accent-strong`, `--product-accent-tint`, `--product-accent-glow`; the element `.product-badge` (decorative circle, 84×84 px); the link `.product-name`; the decorative span `.future-dot`.

> The card today is `<article class="product-card featured">`. The `featured` class has **no CSS rule and no test anywhere** in the repo (verified: one occurrence, in `public/index.html`), so it is replaced by `product-card--featured` rather than left as a dangling duplicate.

- [ ] **Step 1: Write the failing tests**

In `tests/platform.test.js`, add:

```js
it("presents YS Aqar as a product with its own badge and a clickable name", async () => {
  const body = await (await fetch(`${baseUrl}/`)).text();
  expect(body).toContain('class="product-badge"');
  expect(body).toMatch(/<a[^>]*class="product-name"[^>]*href="\/aqar\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  expect(body).toContain('class="future-dot"');
});

it("keeps the future specialties inert while marking each one", async () => {
  const body = await (await fetch(`${baseUrl}/`)).text();
  const list = body.match(/<ul class="future-list"[\s\S]*?<\/ul>/)?.[0] || "";
  expect(list).not.toContain("<a ");
  expect((list.match(/future-dot/g) || []).length).toBe(5);
});
```

In `tests/platform-css.test.js`, add a guard that the card declares the four product properties and that the badge is a circle of 84 px:

```js
it("gives product cards their own accent contract and a circle badge", async () => {
  const css = await (await fetch(`${baseUrl}/css/platform.css`)).text();
  expect(css).toMatch(/\.product-card--featured\s*\{[^}]*--product-accent:\s*#ffb020/);
  expect(css).toMatch(/\.product-card--featured\s*\{[^}]*--product-accent-strong:\s*#f07d19/);
  expect(css).toMatch(/\.product-card--featured\s*\{[^}]*--product-accent-tint:/);
  expect(css).toMatch(/\.product-card--featured\s*\{[^}]*--product-accent-glow:/);
  expect(css).toMatch(/\.product-badge\s*\{[^}]*width:\s*84px[^}]*height:\s*84px[^}]*border-radius:\s*50%/s);
});
```

> The existing guard "opens product pages in a new tab with noopener noreferrer" (`tests/platform.test.js:127-132`) matches **any** `/aqar/` link, so it stays green with the new name link.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `npx vitest run tests/platform.test.js tests/platform-css.test.js`
Expected: FAIL — no badge, no name link, no dot.

- [ ] **Step 3: Add the markup**

In `public/index.html`, change the card's class and add the badge as the first child of `.product-copy` (decorative, so it carries no accessible name):

```html
<article class="product-card product-card--featured">
  <div class="product-copy">
    <span class="product-badge" aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"><path d="M4.5 17 V13.5 L16 5.5 L27.5 13.5 V17"></path></svg>
      <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><rect x="7" y="17" width="18" height="10" rx="2.5"></rect></svg>
    </span>
    ...
```

Make the product name a link:

```html
<h3><a class="product-name" href="/aqar/" target="_blank" rel="noopener noreferrer">YS Aqar</a> <span data-i18n="solutions.aqarTagline">— من أول سؤال لحد السيلز.</span></h3>
```

Give each future chip its dot **outside** the translated element, because the shared i18n script sets `textContent` on every `[data-i18n]` node and would otherwise delete the dot:

```html
<li><span class="future-dot" aria-hidden="true"></span><span data-i18n="future.clinics">العيادات</span></li>
```

- [ ] **Step 4: Style the showcase**

In `public/css/platform.css`:

```css
.product-card--featured {
  --product-accent: #ffb020;
  --product-accent-strong: #f07d19;
  --product-accent-tint: rgba(255, 176, 32, 0.14);
  --product-accent-glow: rgba(255, 176, 32, 0.55);
}
```

- The card's gradient wash shifts from teal to the product accent, the border tints to `--product-accent`, and a soft `box-shadow` in `--product-accent-glow` lifts it.
- `.product-badge` is a 84×84 px circle (`border-radius: 50%`), filled with `linear-gradient(135deg, var(--product-accent), var(--product-accent-strong))`, holding the house glyph in the platform midnight `#061525`, with a hairline inner light ring and a glow in `--product-accent-glow`. The glyph is 42×42 px.
- `.product-name` uses `var(--product-accent)` and keeps a visible underline on hover; it must keep a ≥ 4.5:1 ratio on the card surface (`#ffb020` on `#0a2038` is 8.99:1).
- The product tag, the tagline and the `.product-link` CTA switch from `--dalil-teal` to `var(--product-accent)`; the `.product-points li::before` dot follows the product colour.
- `.future-dot` is an 8×8 px circle. The five chips get five distinct **muted** hues through `:nth-child()` rules — quiet enough never to compete with the live product, varied enough to preview the system.
- The card's existing two-column grid, its points list and its CTA layout do not change.

- [ ] **Step 5: Run the tests and watch them pass**

Run: `npx vitest run tests/platform.test.js tests/platform-css.test.js tests/platform-assets.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add public/index.html public/css/platform.css tests/platform.test.js tests/platform-css.test.js
git commit -m "feat(platform): showcase products with their own colour and badge"
```

---

### Task 3: The hero preview — truthful dialogue, product header, open/close

**Files:**
- Modify: `public/aqar/index.html:82-92` (the preview) and `:355-358` (the script list)
- Modify: `public/css/aqar.css:422-521` (the preview block)
- Modify: `public/platform-i18n.js` (the `aqar.preview.*` keys in both dictionaries)
- Create: `public/aqar/aqar-preview.js`
- Test: `tests/aqar-page.test.js`, `tests/aqar-i18n-contract.test.js`, `tests/aqar-css.test.js`

**Interfaces:**
- Consumes: `--ys-aqar-accent` from Task 1.
- Produces: the dictionary keys `aqar.preview.title`, `aqar.preview.subtitle`, `aqar.preview.client2`, `aqar.preview.assistant2`, `aqar.preview.collapse`, `aqar.preview.expand` (both languages); the markup hooks `[data-preview]`, `.preview-toggle`, `#preview-body`; and `public/aqar/aqar-preview.js`, which listens for the `ys:languagechange` document event and reads `window.ysSiteTranslations`.

- [ ] **Step 1: Write the failing tests**

In `tests/aqar-i18n-contract.test.js`, extend the no-fabrication key list (`:95-100`) with the new keys and add the dialogue guard:

```js
const previewKeys = [
  "aqar.preview.label",
  "aqar.preview.title",
  "aqar.preview.subtitle",
  "aqar.preview.client",
  "aqar.preview.assistant",
  "aqar.preview.client2",
  "aqar.preview.assistant2",
  "aqar.preview.source",
  "aqar.preview.lead",
  "aqar.preview.collapse",
  "aqar.preview.expand",
];
```

```js
it("shows the assistant qualifying before it answers, in both languages", () => {
  expect(translations.ar["aqar.preview.assistant"]).toMatch(/الغرض/);
  expect(translations.ar["aqar.preview.assistant"]).toMatch(/سكني/);
  expect(translations.en["aqar.preview.assistant"]).toMatch(/residential/i);
  expect(translations.ar["aqar.preview.assistant2"]).toMatch(/كتالوج/);
  expect(translations.en["aqar.preview.assistant2"]).toMatch(/catalogue/i);
});
```

**The toggle labels are owned by the page script, not by the markup.** The existing guard "uses every Aqar dictionary key on the page" (`tests/aqar-i18n-contract.test.js:64-70`) requires every `aqar.*` key to be bound by the page. Extend it to accept keys referenced by the page's own script files — a script-owned key is still a used key, and genuinely dead keys still fail:

```js
const pageScriptCode = fs.readFileSync(
  path.join(process.cwd(), "public", "aqar", "aqar-preview.js"),
  "utf8",
);
const scriptKeys = new Set(
  [...pageScriptCode.matchAll(/["'](aqar\.[A-Za-z0-9_.-]+)["']/g)].map((match) => match[1]),
);

// inside "uses every Aqar dictionary key on the page"
for (const key of dictionaryKeys) {
  if (scriptKeys.has(key)) continue;
  expect(boundKeys.has(key), `${key} is never bound by the page`).toBe(true);
}
```

In `tests/aqar-page.test.js`, add:

```js
it("gives the preview a product header and an open/close control", async () => {
  const { body } = await page();
  expect(body).toContain('class="preview-avatar"');
  expect(body).toContain('data-i18n="aqar.preview.title"');
  expect(body).toMatch(/<button[^>]*class="preview-toggle"[^>]*aria-expanded="true"[^>]*aria-controls="preview-body"/);
  expect(body).toContain('id="preview-body"');
  expect(body).toContain('src="/aqar/aqar-preview.js"');
});
```

> The existing guards "never renders a price, a count, or a customer name in the preview card" (`tests/aqar-page.test.js:307-314`) and "no emoji in HTML" (`:301-305`) apply to the new markup too: the `<aside class="hero-preview">` block must contain no digits and no emoji, and the Arabic fallbacks must equal the dictionary values exactly (the parity guard strips inner tags, so the fallback text must be the whole string).

- [ ] **Step 2: Run the tests and watch them fail**

Run: `npx vitest run tests/aqar-page.test.js tests/aqar-i18n-contract.test.js`
Expected: FAIL — the new keys and the preview header do not exist.

- [ ] **Step 3: Write the dictionary copy (both languages)**

In `public/platform-i18n.js`, replace `aqar.preview.assistant` and add the new keys:

| Key | Arabic | English |
|---|---|---|
| `aqar.preview.title` | مساعد YS Aqar | YS Aqar assistant |
| `aqar.preview.subtitle` | من أول سؤال لحد السيلز. | From the first question to sales. |
| `aqar.preview.client` | عايز شقة في الشيخ زايد بميزانية معقولة — إيه المتاح؟ | Looking for an apartment in Sheikh Zayed within a reasonable budget — what is available? |
| `aqar.preview.assistant` | تمام! إيه الغرض من الشراء؟ سكني / استثماري / تجاري / إيجار | Great! What is the purpose of the purchase — residential, investment, commercial, or rent? |
| `aqar.preview.client2` | سكني. | Residential. |
| `aqar.preview.assistant2` | ماشي. هدوّر في كتالوج مشروعك على الشقق المتاحة في الشيخ زايد، والسعر والتشطيب من الكتالوج نفسه. | Got it. I will look through your project catalogue for the available apartments in Sheikh Zayed; the price and finishing come from that catalogue. |
| `aqar.preview.collapse` | اقفل المعاينة | Collapse the preview |
| `aqar.preview.expand` | افتح المعاينة | Expand the preview |

Keep `aqar.preview.label`, `aqar.preview.source` and `aqar.preview.lead` as they are.

**No emoji** — the template's real question is "تمام! 🎯 إيه الغرض من الشراء؟ …" but the page's no-emoji guard forbids it, so the preview quotes the question without the emoji. The English values must contain no Arabic characters (`tests/platform-i18n.test.js:217-229`).

- [ ] **Step 4: Rebuild the preview markup**

Replace the `<aside class="hero-preview">` block with the product-header version from the spec §9.1:

```html
<aside class="hero-preview" data-preview>
  <div class="preview-head">
    <span class="preview-avatar" aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"><path d="M4.5 17 V13.5 L16 5.5 L27.5 13.5 V17"></path></svg>
      <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><rect x="7" y="17" width="18" height="10" rx="2.5"></rect></svg>
    </span>
    <span class="preview-identity">
      <strong data-i18n="aqar.preview.title">مساعد YS Aqar</strong>
      <small data-i18n="aqar.preview.subtitle">من أول سؤال لحد السيلز.</small>
    </span>
    <span class="preview-label" data-i18n="aqar.preview.label">معاينة توضيحية</span>
    <button type="button" class="preview-toggle" aria-expanded="true" aria-controls="preview-body" aria-label="اقفل المعاينة">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
    </button>
  </div>
  <div class="preview-body" id="preview-body">
    <p class="bubble bubble-client" data-i18n="aqar.preview.client">عايز شقة في الشيخ زايد بميزانية معقولة — إيه المتاح؟</p>
    <p class="bubble bubble-assistant" data-i18n="aqar.preview.assistant">تمام! إيه الغرض من الشراء؟ سكني / استثماري / تجاري / إيجار</p>
    <p class="bubble bubble-client" data-i18n="aqar.preview.client2">سكني.</p>
    <p class="bubble bubble-assistant" data-i18n="aqar.preview.assistant2">ماشي. هدوّر في كتالوج مشروعك على الشقق المتاحة في الشيخ زايد، والسعر والتشطيب من الكتالوج نفسه.</p>
    <p class="preview-source" data-i18n="aqar.preview.source">مصدر: كتالوج مشروعك</p>
    <p class="preview-lead" data-i18n="aqar.preview.lead">Lead جاهز للمتابعة: نوع العقار · المنطقة · الميزانية · مصدر المحادثة</p>
  </div>
</aside>
```

- The toggle's accessible name lives in `aria-label` (owned by the script), **not** in `data-i18n` — the shared i18n script writes `textContent` on every `[data-i18n]` node and would overwrite it on every language switch.
- The static `aria-label` matches the markup's default state (open → "اقفل المعاينة"); the script rewrites it for the mobile default and after every toggle.
- The two new bubbles use the new keys `aqar.preview.client2` and `aqar.preview.assistant2`; the bubbles keep their existing classes (`bubble-client`, `bubble-assistant`, `preview-source`, `preview-lead`). The static Arabic text of every new element equals the Arabic dictionary value — the parity guard enforces it.

Add `<script src="/aqar/aqar-preview.js"></script>` after `/platform-i18n.js` and before `/lead-form.js` (the script list stays in the order: i18n → preview → lead form → widget).

- [ ] **Step 5: Style the preview**

In `public/css/aqar.css`, rework the preview block:

- The header becomes a mini product header: a 44 px circular avatar holding the house glyph in the product accent on a tinted disc, the product name and its tagline, and the label chip.
- The card becomes slightly narrower and the bubbles tighter (14 px text, smaller padding) so more of the city photo reads behind it.
- The accent colour follows `--ys-aqar-accent` through `color-mix()` exactly as in Task 1 — no literal accent colour.
- The toggle is a 44×44 px button with a chevron that rotates when the body is hidden, and a visible focus ring.
- `[data-preview] .preview-body[hidden] { display: none; }` so the collapsed card collapses fully.
- Add a mobile rule under the existing `@media (max-width: 640px)` block that keeps the collapsed card compact and the header from wrapping badly.

- [ ] **Step 6: Write `public/aqar/aqar-preview.js`**

An IIFE (ES5 syntax, matching `public/lead-form.js` and `public/chat-widget.js`) that:

1. Finds `[data-preview]`, its `.preview-toggle` and `#preview-body`; if any is missing, it returns without touching the page. Because the script is the **last element in `<body>`**, the elements are already parsed when it runs — it initialises immediately instead of waiting for `DOMContentLoaded`, so the mobile default is applied **before the first paint** (no flash of an open preview on a phone). If the elements are not there yet, it waits for `DOMContentLoaded` and retries.
2. Sets the initial state: collapsed when `window.matchMedia("(max-width: 640px)").matches`, otherwise open — applying `aria-expanded` on the button and `hidden` on the body.
3. On toggle click, flips the state and rewrites the button's `aria-label` from `window.ysSiteTranslations[language]["aqar.preview.collapse"]` / `["aqar.preview.expand"]`, where `language` comes from `document.documentElement.lang`.
4. Listens for the `ys:languagechange` document event and re-writes the label, so the label stays correct after a language switch.
5. Does not persist the state across reloads and does not touch the live widget.

The script references the two key names as string literals (`"aqar.preview.collapse"`, `"aqar.preview.expand"`) — that is what the extended i18n guard reads.

- [ ] **Step 7: Run the tests and watch them pass**

Run: `npx vitest run tests/aqar-page.test.js tests/aqar-i18n-contract.test.js tests/aqar-css.test.js tests/platform-i18n.test.js`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add public/aqar/index.html public/css/aqar.css public/platform-i18n.js public/aqar/aqar-preview.js tests/aqar-page.test.js tests/aqar-i18n-contract.test.js tests/aqar-css.test.js
git commit -m "feat(aqar): rebuild the hero preview as the product's own chat"
```

---

### Task 4: The live widget gets a product identity (opt-in)

**Files:**
- Modify: `public/chat-widget.js:18-37` (config) and the avatar construction at `:97-99`
- Modify: `public/css/chat-widget.css:10-22` (the widget's token block) and the panel / launcher / bubble rules
- Modify: `public/aqar/index.html` (the widget script tag)
- Test: `tests/frontend-widget.test.js`

**Interfaces:**
- Consumes: the Aqar page's mark at `/assets/favicon-ys-aqar.svg` and the accent `#ffb020`.
- Produces: two optional script attributes, `data-avatar` and `data-accent`; the root class `ys-ai-widget--product`; the CSS custom property `--ys-w-accent` (default `#14b8a6`).

> `public/chat-widget.js` is loaded **only** by `/aqar/` (the platform page loads `platform-i18n.js` + `lead-form.js`; `public/templates/landing.html` uses a different `/widget/embed.js`). The opt-in must still be additive so the widget's contract with any future consumer is unchanged.

- [ ] **Step 1: Write the failing tests**

In `tests/frontend-widget.test.js`, add:

```js
it("uses the product avatar and accent when the page supplies them", () => {
  const code = readFileSync(path.join(process.cwd(), "public", "chat-widget.js"), "utf8");
  expect(code).toContain("data-avatar");
  expect(code).toContain("data-accent");
  expect(code).toContain("ys-ai-widget--product");
});
```

and assert in the same file that the Aqar page passes both attributes:

```js
expect(html).toContain('data-avatar="/assets/favicon-ys-aqar.svg"');
expect(html).toContain('data-accent="#ffb020"');
```

- [ ] **Step 2: Run the tests and watch them fail**

Run: `npx vitest run tests/frontend-widget.test.js`
Expected: FAIL — the attributes are not read.

- [ ] **Step 3: Read the new attributes in `public/chat-widget.js`**

In `readConfig()`, mirror the existing `data-title` pattern:

```js
var avatar = script.getAttribute("data-avatar");
var accent = script.getAttribute("data-accent");
if (avatar) config.avatar = avatar;
if (accent) config.accent = accent;
```

In the widget's mount code, when `config.avatar` is set, add the class `ys-ai-widget--product` to the root, set `--ys-w-accent` on it with `root.style.setProperty("--ys-w-accent", config.accent)`, and replace the avatar's inner speech-bubble SVG with an `<img>` carrying the product mark. When `config.accent` is absent, keep today's speech-bubble avatar, today's teal launcher and today's white panel — the widget must not change for any other consumer.

- [ ] **Step 4: Style the product mode in `public/css/chat-widget.css`**

- Give `.ys-ai-widget` the default `--ys-w-accent: #14b8a6` and derive the rest with `color-mix(in srgb, var(--ys-w-accent) N%, transparent)`.
- Under `.ys-ai-widget--product`, the panel becomes dark glass (`rgba(17, 26, 46, 0.96)`) with a mist text colour, the launcher takes the accent, the bot bubble takes the accent tint with an accent border, the send button takes the accent with midnight text, and the focus ring follows the accent.
- Keep every accent-filled surface's text at ≥ 4.5:1 — midnight on `#ffb020` is 10.24:1.
- The default (non-product) rules stay exactly as they are.

- [ ] **Step 5: Pass the attributes from the Aqar page**

In `public/aqar/index.html`, change the widget script tag to:

```html
<script src="/chat-widget.js" data-avatar="/assets/favicon-ys-aqar.svg" data-accent="#ffb020"></script>
```

- [ ] **Step 6: Run the tests and watch them pass**

Run: `npx vitest run tests/frontend-widget.test.js tests/aqar-page.test.js tests/aqar-assets.test.js`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add public/chat-widget.js public/chat-widget.css public/aqar/index.html tests/frontend-widget.test.js
git commit -m "feat(widget): let a product give the chat its identity"
```

---

### Task 5: Verification, acceptance and the pull request

**Files:**
- Modify: `README.md` (the YS Dalil public platform section)
- Modify: `.superpowers/sdd/2026-12-18-ys-aqar-product-identity/progress.md` (local ledger — this path is git-ignored, so it is not committed)

**Interfaces:**
- Consumes: everything from Tasks 1–4.
- Produces: a verified branch, an updated README acceptance paragraph, and a pull request.

- [ ] **Step 1: Run the full suite**

Run: `npm test`
Expected: every file passes, with the skipped files still skipped.

- [ ] **Step 2: Verify in a browser, desktop and mobile, both languages**

Start the dev server with `PORT=3100 node src/server.js`, then check at 1440×900 and 390×844 on `/` and `/aqar/`:

- The platform's Solutions card shows the copper circle badge, the copper product name and the copper CTA; clicking the name opens `/aqar/` in a new tab.
- The Aqar page shows the Copper City accent in the hero, the preview and the badges; no teal remains.
- The preview is open on desktop and collapsed on mobile; the toggle flips `aria-expanded`, the card shrinks when collapsed, and no horizontal overflow appears at either width.
- Switching the language updates the preview copy and the toggle's accessible label.
- The live widget opens with the house avatar in the header and the copper accent; a round trip to `/api/chat` returns an Egyptian-Arabic reply; the console shows no errors on any page.

Record the screenshots under `.superpowers/sdd/2026-12-18-ys-aqar-product-identity/browser-evidence/`.

- [ ] **Step 3: Update the README acceptance paragraph**

Refresh the counts in the "YS Dalil public platform" section with the measured numbers from Step 1, and add one sentence describing the product identity: the Copper City accent, the circle badge, the clickable product name, the collapsible preview and the branded widget.

- [ ] **Step 4: Update the ledger and commit**

```bash
git add README.md
git commit -m "docs(readme): refresh the acceptance results"
```

- [ ] **Step 5: Push the branch and open the pull request**

```bash
git push -u origin feat/ys-aqar-product-identity
gh pr create --base main --head feat/ys-aqar-product-identity --title "feat(aqar): give the product its own identity" --body-file <body>
```

The PR body states: the Copper City palette and its measured contrast, the `--product-*` contract for future products, the corrected preview dialogue and the evidence that it matches `lib/templates/index.js`, the widget's opt-in behaviour, and the measured test counts.

- [ ] **Step 6: Stop and ask the owner**

Do not merge and do not deploy. Report the branch, the commit list, the measured suite result and the browser evidence, and ask the owner to approve the merge — merging `main` triggers a Vercel production deployment.
