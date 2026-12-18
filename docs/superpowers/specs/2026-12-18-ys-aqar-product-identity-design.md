# YS Aqar product identity + platform product showcase — design

**Date:** 2026-12-18
**Status:** Draft for owner approval
**Extends:** `docs/superpowers/specs/2026-12-17-ys-aqar-page-redesign-design.md` (that document still binds the Aqar page layout, section order, honesty rule and accessibility targets; this document changes the colour system and rebuilds two chat surfaces)

---

## 1. Intent

The YS Dalil platform page and the YS Aqar product page currently share one palette. The platform is midnight navy with teal/cyan accents; YS Aqar is midnight navy with aqua/cyan accents. In the Solutions section the Aqar card paints its tag, tagline, CTA, border and bullets with the platform's own `--dalil-teal`, so a visitor cannot tell that YS Aqar is a *product* rather than another part of the platform.

The owner wants the opposite, and wants it as a standing rule:

> The mother platform keeps its identity. Every product carries its own identity — drawn from the platform's spirit, but serving the field that product is in.

YS Aqar (real estate) is the first product to get that identity.

### Owner decisions from the 2026-12-18 session

| Decision | Choice |
|---|---|
| Scope of YS Aqar's identity | **Full product identity** — platform badge, page accents, mark and favicon |
| Platform Solutions section | **Product-coloured card + circular badge**, clickable product name |
| YS Aqar palette | **Copper City** — `#ffb020` primary, `#f07d19` strong, mark gradient `#FFC24A → #F97316` |
| Hero conversation preview | Rebuilt: correct dialogue, smaller, collapsible — **open on desktop, collapsed on mobile** |
| Live demo widget | Real product identity: house avatar, branded header, product accent |

---

## 2. Goals

1. In the Solutions section, a visitor reads "YS Aqar is a product with its own identity" without being told.
2. YS Aqar owns a colour that belongs to real estate and is visibly a different family from the platform's teal/cyan.
3. The hero preview shows the assistant's **actual behaviour** (clarify → answer from the catalogue) instead of a vague summary.
4. The hero preview and the live widget look like one and the same product.
5. The system is reusable: the next product is one token block plus one card.

## 3. Non-goals

- The platform's own palette does not change (teal/cyan stays the mother identity, and its CTA stays teal).
- The Aqar page keeps its layout, section order, night-city photo, and the meaning of its copy.
- No new products. Future specialties stay inert (no links, no pages).
- No fabricated units, prices, counts, or customer names anywhere — the existing honesty rule stands.
- Nothing outside the Solutions section changes on the platform page.

## 4. Anti-goals

- A "highlight" that is only a glow around teal. The product colour must be a different hue family.
- A product page that still reads as the mother platform.
- A hero preview that looks like a mock-up of some chat UI rather than the product's own chat.
- A widget that is brightened but still generic.

## 5. Constraints

- **Honesty:** the preview may not name units, prices or counts. It may show the assistant *asking a clarifying question* and stating that the answer comes from the catalogue.
- **The preview must match the product's real behaviour.** The assistant's questions are taken from the live real-estate template (`lib/templates/index.js`), not invented for the page. The preview is labelled as an illustrative excerpt, so it may show a mid-qualification turn — but it may never show a behaviour the product does not have.
- **Bilingual:** every new string lives in `public/platform-i18n.js` for both `ar` and `en`, and the static HTML fallback must equal the Arabic dictionary value (the existing parity guard enforces this).
- **RTL/LTR:** the badge, the glow and the preview must mirror correctly in both directions.
- **Accessibility:** accent text on dark surfaces ≥ 4.5:1, interactive targets ≥ 44×44 px, keyboard-reachable toggles with visible focus.
- **Shared files:** `public/platform-i18n.js` also serves the platform page; `public/chat-widget.js` and `public/chat-widget.css` are shared assets. Changes there must be additive and opt-in, so the platform page and any other consumer keep today's behaviour.
- **Tests:** the repo's contract tests are the spec. Any colour or markup change updates the matching guard.

---

## 6. The identity system

### 6.1 Platform (mother) — unchanged

`--dalil-teal #00dcc8`, `--dalil-cyan #27bdf5`, midnight `#061525`. The platform's CTA stays teal. The platform does not adopt the product colour anywhere except inside the Solutions product card.

### 6.2 The product accent contract (new, shared)

Every product card declares its own colours through four custom properties on the card element:

```css
.product-card {
  --product-accent: #ffb020;         /* the product's colour */
  --product-accent-strong: #f07d19;  /* deeper, for gradients and hover */
  --product-accent-tint: rgba(255, 176, 32, 0.14);
  --product-accent-glow: rgba(255, 176, 32, 0.55);
}
```

The next product ships its own four values and the same card. No new CSS is required to add a product.

### 6.3 YS Aqar — Copper City

In `public/css/brand-tokens.css`:

```css
--ys-aqar-accent: #ffb020;
--ys-aqar-accent-strong: #f07d19;
--ys-aqar-accent-tint: rgba(255, 176, 32, 0.14);
--ys-aqar-accent-glow: rgba(255, 176, 32, 0.55);
```

The mark gradient becomes `#FFC24A → #F97316` (gold → orange); the favicon house glyph becomes `#ffb020`.

**Why this colour, and why here.** The Aqar hero photo already contains warm amber window light against deep blue, with cyan neon rings around the tower. Copper therefore reads as *this product's* light inside the picture, while the cyan rings remain the platform's ambient presence — the visual argument the owner asked for, made by the asset itself.

Measured contrast (WCAG 2.1 relative luminance):

| Pair | Ratio | Use |
|---|---|---|
| `#ffb020` on `#0b1220` | **10.24:1** | accent text, links, labels on the dark surfaces |
| `#ffb020` on `#061525` (platform midnight) | **10.06:1** | the same accent inside the platform's Solutions card |
| `#f07d19` on `#0b1220` | **6.82:1** | gradient deep end, hover states |
| midnight `#0b1220` on `#ffb020` | **10.24:1** | text on an accent-filled button |
| mist `#f1f5f9` on `#ffb020` | **1.67:1** | **never** — light text must not sit on the accent |

---

## 7. Platform — the Solutions showcase

### 7.1 Markup (`public/index.html`)

- The card keeps `.product-card` and gains `.product-card--featured`, which sets the four `--product-*` values.
- A **circular badge** is added at the top of the copy column:

  ```html
  <span class="product-badge" aria-hidden="true">
    <svg …><!-- the 24×24 house glyph --></svg>
  </span>
  ```

  The badge is decorative; the accessible name stays on the links.
- The **product name becomes a link**:

  ```html
  <h3>
    <a class="product-name" href="/aqar/" target="_blank" rel="noopener noreferrer">YS Aqar</a>
    <span data-i18n="solutions.aqarTagline">— من أول سؤال لحد السيلز.</span>
  </h3>
  ```

  The link keeps the repo's existing rule that product links open in a new tab with `rel="noopener noreferrer"` (asserted by `tests/platform.test.js`).
- The existing `.product-link` CTA stays as the second, explicit call to action.
- Each future specialty chip gets a small 8 px dot in a muted hue, previewing the same system. The chips stay inert.

**No new visible copy is required on the platform page**, so no new platform i18n keys are added — the product name is language-neutral and the badge is decorative.

### 7.2 Visual treatment (`public/css/platform.css`)

- Card wash: the teal gradient becomes a product-coloured one (product accent at ~10 % over the existing navy), the border tints to the product accent at ~35 %, and a soft outer glow in `--product-accent-glow` lifts the card off the section background.
- Badge: 84 px circle, gradient `--product-accent → --product-accent-strong`, house glyph in the dark surface colour, 1 px inner light ring, glow in `--product-accent-glow`.
- The tag, the tagline and the CTA text move from `--dalil-teal` to `--product-accent`; the three product bullets' small dots follow the product colour.
- Future chips: 8 px muted dots in a desaturated hue per specialty, deliberately low-contrast so they never compete with the live product.

---

## 8. YS Aqar — the page re-skin

### 8.1 Tokens

`public/css/brand-tokens.css` swaps the two aqua tokens for the five-token Copper City set (§6.3). The names `--ys-aqar-accent` and `--ys-aqar-accent-strong` are kept, so `aqar.css` keeps working.

### 8.2 Stylesheet (`public/css/aqar.css`)

- The 23 token usages need no change.
- The **40 hard-coded `rgba(20, 248, 232, α)` occurrences** are rewritten as
  `color-mix(in srgb, var(--ys-aqar-accent) N%, transparent)`, keeping each site's own alpha (the file uses seventeen different alphas between 0.06 and 0.90, each carrying its own role — grid lines, borders, fills, gradients, shadows, focus rings). The accent therefore exists in exactly one place, and a future re-skin is a two-token edit rather than forty. `color-mix()` has been supported by every major browser since 2023.
- The lead-temperature legend (Hot / Warm / Cold) drops the platform's teal so the product page carries no mother-platform colour:

  | Badge | Fill | Text | Measured |
  |---|---|---|---|
  | Hot | `#f87171` | midnight `#0b1220` | 6.71:1 |
  | Warm | `#ffb020` (the product accent) | midnight `#0b1220` | 10.24:1 |
  | Cold | `#475569` | mist `#f1f5f9` | 7.58:1 |

  The scale stays a temperature metaphor — red is hot, the product's own warm colour marks the warm lead, slate is cold — and every chip keeps its text label. All three remain above the 4.5:1 floor that `tests/aqar-css.test.js` enforces.

### 8.3 Assets

| File | Change |
|---|---|
| `public/assets/logo-ys-aqar.svg` | gradient stops `#14F8E8 / #08E4D8` → `#FFC24A / #F97316` |
| `public/assets/favicon-ys-aqar.svg` | stroke + fill `#14F8E8` → `#ffb020` |
| `public/assets/ys-aqar-city.webp` / `.png` | unchanged |

---

## 9. The hero conversation preview (rebuilt)

### 9.1 Structure

The preview adopts the live widget's **visual language** — the same header (house avatar, product name, tagline), the same bubble shapes, typography and accent. It is a styled illustration of the product's conversation, not a pixel-parity replica of the live panel (the live widget has no source or lead summary event — see §10).

```html
<aside class="hero-preview" data-preview>
  <div class="preview-head">
    <span class="preview-avatar" aria-hidden="true"><svg …></svg></span>
    <span class="preview-identity">
      <strong data-i18n="aqar.preview.title">مساعد YS Aqar</strong>
      <small data-i18n="aqar.preview.subtitle">من أول سؤال لحد السيلز.</small>
    </span>
    <span class="preview-label" data-i18n="aqar.preview.label">معاينة توضيحية</span>
    <button type="button" class="preview-toggle" aria-expanded="true" aria-controls="preview-body">
      <span class="ys-visually-hidden" data-i18n="aqar.preview.toggleLabel">اقفل المعاينة</span>
      <svg …chevron…></svg>
    </button>
  </div>
  <div class="preview-body" id="preview-body">
    …bubbles…
  </div>
</aside>
```

- The **illustrative-preview disclosure stays visible** in the header. The 2026-12-17 spec requires it and the existing `aqar.preview.label` key is kept; the preview may never present itself as a live conversation.
- The toggle is a real button: `aria-expanded`, `aria-controls`, 44×44 px, visible focus ring, and an accessible label that changes between "open" and "close". The label lives in `aria-label` and is owned by `public/aqar/aqar-preview.js` (the shared i18n script owns `textContent` on `[data-i18n]` nodes and would overwrite a text label on every language switch, so the button uses the attribute instead).
- Collapsed state: `hidden` on the body, so it leaves the accessibility tree. The card shrinks to header plus a one-line teaser.

### 9.2 The corrected dialogue

The old reply ("I found matching units, price and finishing come from the catalogue") was a summary, not a behaviour. The new preview shows the two things the product actually does: **it qualifies before it answers, and it answers from the catalogue.**

**What the product really does** (verified in code, `lib/templates/index.js:16-28`): the real-estate template walks a fixed script — name → property type → **purpose (سكني / استثماري / تجاري / إيجار)** → budget → location → phone → summary. The purpose question is exactly the "سكني ولا تجاري؟" the owner asked for. The knowledge layer grounds the answers in the client's catalogue.

The preview is therefore an **illustrative excerpt of a qualification in progress**, not a literal first exchange: the earlier turns (name, type) are simply not shown, and the card says so by being labelled an illustrative preview. The assistant lines use the product's own question wording.

**Arabic**

| Turn | Copy |
|---|---|
| Client | عايز شقة في الشيخ زايد بميزانية معقولة — إيه المتاح؟ |
| Assistant | تمام! إيه الغرض من الشراء؟ سكني / استثماري / تجاري / إيجار |
| Client | سكني. |
| Assistant | ماشي. هدوّر في كتالوج مشروعك على الشقق المتاحة في الشيخ زايد، والسعر والتشطيب من الكتالوج نفسه. |
| Source pill | مصدر: كتالوج مشروعك |
| Lead pill | Lead جاهز للمتابعة: نوع العقار · المنطقة · الميزانية · مصدر المحادثة |

**English**

| Turn | Copy |
|---|---|
| Client | Looking for an apartment in Sheikh Zayed within a reasonable budget — what is available? |
| Assistant | Great! What is the purpose of the purchase — residential, investment, commercial, or rent? |
| Client | Residential. |
| Assistant | Got it. I will look through your project catalogue for the available apartments in Sheikh Zayed; the price and finishing come from that catalogue. |
| Source pill | Source: your project catalogue |
| Lead pill | Lead ready for follow-up: property type · area · budget · conversation source |

Constraints this copy must keep:

- The client line still names **Sheikh Zayed** and states a **budget** (qualitative, no amount) — required by the 2026-12-17 spec and asserted by `tests/aqar-page.test.js` and `tests/aqar-i18n-contract.test.js`.
- **No digits, no prices, no unit counts, no customer names** anywhere in the preview — the existing no-fabrication guard covers every `aqar.preview.*` value in both languages and is extended to the new lines. (This also rules out the template's budget wording "بالجنيه المصري", which is why the preview does not quote that question.)
- **No emoji.** The page's own guard (`tests/aqar-page.test.js`, "no emoji in HTML") forbids them, so the template's "تمام! 🎯 إيه الغرض…" is quoted without its emoji.
- The final assistant line is written in the **future tense** ("I will look through…"). It states where the answer comes from; it does not claim units were found.

### 9.3 Size and default state

- The card gets slightly narrower and the bubbles tighter (14 px text, smaller padding) so more of the city photo reads behind it.
- **Default state: open on desktop (≥ 641 px), collapsed on mobile (≤ 640 px).** The visitor can open or close it at any time; the choice is not persisted across reloads.
- The behaviour is implemented in a new page-scoped script `public/aqar/aqar-preview.js` (the repo loads page behaviour through external scripts; there is no CSP restriction, but an external file matches the existing pattern and is unit-testable).

---

## 10. The live demo widget

`public/chat-widget.js` and `public/chat-widget.css` are shared. The widget therefore becomes **product-configurable**, with today's appearance as the default:

- `chat-widget.js` accepts two new optional attributes on its `<script>` tag:
  - `data-avatar="/assets/favicon-ys-aqar.svg"` — replaces the generic speech-bubble avatar in the panel header with the product mark.
  - `data-accent="#ffb020"` — the product accent colour, as **one hex value**.
- **The opt-in is explicit:** `data-accent` present ⇒ product mode (accent + dark-glass panel). `data-accent` absent ⇒ the widget renders **exactly as it does today** — white panel, teal launcher, pale bot bubble, amber send button. No other consumer of the widget changes.
- The widget derives every other intensity from that single hex with `color-mix(in srgb, var(--ys-w-accent) N%, transparent)`, so the tint, the glow and the deep variant all follow the one value. `--ys-w-accent` defaults to today's teal `#14b8a6`.
- On the Aqar page the widget is passed the house avatar and the Copper City accent, and the panel adopts the **dark glass** treatment used by the hero preview, so the floating demo chat and the inline preview are visibly the same product.

The live widget's **source and lead pills stay absent** — the chat API exposes no such event, and adding one would be a new data contract and new behaviour, which this project does not need. The pills are a preview-only illustration of the lead hand-off; the two surfaces share a visual language, not a feature set.

Behaviour, the API call, the Egyptian-Arabic replies and the mobile behaviour of the widget do not change.

---

## 11. Files touched

| File | Change |
|---|---|
| `public/css/brand-tokens.css` | Copper City token set |
| `public/css/aqar.css` | re-skin (40 hard-coded aqua → tokens), preview rebuild, collapsible states, lead ramp |
| `public/css/platform.css` | product accent contract, badge, card treatment, future-chip dots |
| `public/css/chat-widget.css` | `--ys-w-accent`, dark-glass panel, product-coloured launcher and bubbles |
| `public/platform-i18n.js` | new `aqar.preview.*` keys (title, subtitle, toggle label, new assistant line) in both languages |
| `public/aqar/index.html` | preview markup, widget script attributes |
| `public/index.html` | Solutions card: badge, name link, future-chip dots |
| `public/assets/logo-ys-aqar.svg`, `public/assets/favicon-ys-aqar.svg` | re-tint |
| `public/aqar/aqar-preview.js` | **new** — preview toggle and responsive default |
| `tests/*` | guards listed in §12 |

---

## 12. Test plan (TDD — failing test first, per task)

**Colour and assets**

- `brand-tokens.css` exposes the Copper City values.
- `aqar.css` contains no leftover `20, 248, 232` aqua and no hard-coded accent literal — every accent reference goes through `--ys-aqar-accent`.
- The logo gradient is `#FFC24A / #F97316`; the favicon is `#ffb020`.
- The computed WCAG ratio of `#ffb020` on the page's dark surfaces is ≥ 4.5, and no light text sits on the accent (mist on `#ffb020` is 1.67:1 and must not be used).

**Preview**

- The markup has the avatar, the identity block, the visible illustrative-preview label, the toggle with `aria-expanded` / `aria-controls`, and a body with the referenced id.
- The client line names Sheikh Zayed and a budget, with no digits; the assistant line asks the purpose question in both languages; the second assistant line states the catalogue as the source in the future tense.
- Every `aqar.preview.*` value exists in both dictionaries and matches the static fallback (existing parity guard, extended to the new keys).
- The toggle's two label keys (`aqar.preview.collapse`, `aqar.preview.expand`) are owned by `public/aqar/aqar-preview.js`, not by the markup. The "every Aqar dictionary key is used by the page" guard is extended to accept keys referenced by the page's own script files — a script-owned key is still a used key, and the guard still catches genuinely dead ones.
- The no-fabrication guard is extended to the new preview keys in both languages.
- The toggle script toggles `aria-expanded` and the `hidden` attribute, and the mobile default is collapsed while the desktop default is open.

**Platform**

- The product name is a link to `/aqar/` with `target="_blank" rel="noopener noreferrer"`.
- The card carries the four `--product-*` values, and the badge renders at 84 px.
- Future specialties remain inert (no anchors), now with a dot each.

**Widget**

- `chat-widget.js` honours `data-avatar` and `data-accent`, and falls back to the current speech-bubble icon, white panel and teal when they are absent.
- The Aqar page passes both attributes.
- The unconfigured widget's markup and computed colours are unchanged (regression guard).

---

## 13. Rollout

- Branch `feat/ys-aqar-product-identity` from `origin/main`.
- One conventional commit per task; all code, comments and commits in English; user-facing copy in Arabic and English.
- Full suite green, then browser verification at 1440×900 and 390×844 in both languages (RTL/LTR, no overflow, keyboard focus, tap targets, console clean).
- Push, open a pull request, and merge only after the owner approves. **No deployment without an explicit owner go-ahead** — the same protocol as the 2026-12-17 ship.

---

## 14. Open items

None blocking. The two owner items from the previous ship are unchanged and unrelated to this work: Redis (`RATE_LIMIT_REDIS_URL` / `RATE_LIMIT_REDIS_TOKEN`) and real provider API keys.
