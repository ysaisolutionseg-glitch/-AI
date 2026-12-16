# YS Dalil Platform Identity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/` with the selected bilingual Premium Enterprise YS Dalil identity while preserving the platform's real journeys and security posture.

**Architecture:** Static HTML/CSS/vanilla JS served by the existing Express app. Arabic is the no-JS default; one external localization/controller script switches Arabic RTL and English LTR, navigation, and motion preferences. The supplied city art and independent D SVG form a responsive hero.

**Tech Stack:** HTML5, CSS custom properties, vanilla JavaScript, Vitest, Playwright browser verification.

**Spec:** `docs/superpowers/specs/2026-12-16-platform-identity-design.md`

## Global Constraints

- Midnight `#061525`, Deep Navy `#0A2038`, Electric Teal `#00DCC8`, Cyan `#27BDF5`, Soft White `#F4F8FC`.
- Arabic uses IBM Plex Sans Arabic; English uses Inter/Manrope.
- No Next.js rewrite, new runtime dependency, inline script/style/handler, fake demo, customer proof, ROI, or commercial claim for future verticals.
- Preserve `/aqar/`, `/admin`, WhatsApp lead generation, and existing backend/security code.
- Stay on `design/platform-identity`; do not push or deploy.
- Every implementation task follows focused RED → GREEN; run full `npm test` before the final commit.

## Review Focus

- Narrow mobile viewports: no overflow, clipped calls to action, inaccessible menu, or hidden hero copy; Task 2 browser checks cover 390px and 320px.
- English switch: every visible navigation/section/form string and relevant accessibility label changes, with LTR direction; Tasks 1 and 3 test and verify it.
- Stored/invalid locale: only `ar`/`en` persist, and corrupt storage falls back to Arabic; Task 3 unit tests pin it.
- Reduced motion and keyboard use: motion stops and menu/language controls remain operable; Tasks 2 and 3 cover them.
- Missing WebP/JS: PNG fallback and Arabic HTML remain usable; Task 1 asset and markup tests pin this.

---

### Task 1: Assets and bilingual page structure

**Files:**
- Create: `public/assets/ys-dalil-city.png`, `public/assets/ys-dalil-city.webp`, `public/assets/logo-ys-dalil-3d.svg`
- Modify: `public/index.html`
- Test: `tests/platform.test.js`, `tests/platform-assets.test.js`

**Interfaces:**
- Produces: hero artwork, `data-i18n` text bindings, `data-i18n-attr` attribute bindings, `#language-toggle`, `#menu-toggle`, `#nav-links`, and external `/platform-i18n.js` followed by `/lead-form.js`.

- [ ] **Step 1: Write failing tests** for the new headline, platform-first sections, real `/aqar/` and `/admin` links, local hero/3D logo assets, two ordered external scripts, bilingual bindings, and no fake demo link or inline code.
- [ ] **Step 2: Run focused RED** with `npx vitest run tests/platform.test.js tests/platform-assets.test.js`.
- [ ] **Step 3: Add owner assets and rebuild `public/index.html`** with Arabic default content, stronger truthful platform copy, existing FAQ/contact form, accessible inline feature icons, and no-JS PNG fallback. Generate WebP locally from the owner PNG without changing its composition.
- [ ] **Step 4: Run focused GREEN**, verify image MIME types and SVG title/viewBox.
- [ ] **Step 5: Commit** `feat(platform): add enterprise identity structure and assets`.

### Task 2: Responsive Premium Enterprise visual system

**Files:**
- Modify: `public/css/platform.css`
- Test: `tests/platform-css.test.js`

**Interfaces:**
- Consumes: Task 1 semantic classes and asset bindings.
- Produces: the five owner-approved palette tokens, desktop/mobile hero layouts, accessible nav/cards/forms, subtle glow/line motion, and reduced-motion behavior.

- [ ] **Step 1: Replace stale organic-token assertions with failing tests** for the new palette, responsive breakpoints, local-asset-only CSS, focus rules, overflow guards, and reduced motion.
- [ ] **Step 2: Run focused RED** with `npx vitest run tests/platform-css.test.js`.
- [ ] **Step 3: Implement the full visual system** in `platform.css`, including stacked mobile navigation, legible gradient overlays, scalable D placement over the podium, and logical RTL/LTR properties.
- [ ] **Step 4: Run focused GREEN** and browser-check Arabic desktop 1440px plus mobile 390px/320px for overflow, asset position, contrast, and keyboard focus.
- [ ] **Step 5: Commit** `feat(platform): apply responsive midnight design system`.

### Task 3: Language, navigation, and lead-form behavior

**Files:**
- Create: `public/platform-i18n.js`
- Modify: `public/lead-form.js`
- Test: `tests/platform-i18n.test.js`, `tests/lead-form.test.js`

**Interfaces:**
- Consumes: Task 1 bindings and controls.
- Produces: `window.ysDalilSetLanguage('ar'|'en')`, persistent safe locale selection, accessible mobile menu behavior, and Arabic/English WhatsApp form validation/messages without backend requests.

- [ ] **Step 1: Write failing VM/DOM tests** for default Arabic, English direction/text/metadata, invalid-storage fallback, persistence, menu `aria-expanded`/Escape behavior, and English form validation/message generation while preserving every existing Arabic test.
- [ ] **Step 2: Run focused RED** with `npx vitest run tests/platform-i18n.test.js tests/lead-form.test.js`.
- [ ] **Step 3: Implement localization and navigation** with explicit Arabic/English dictionaries, safe storage access, translated attributes, title/description updates, and no inline handlers. Make lead-form messages locale-aware without changing the business number or safe popup behavior.
- [ ] **Step 4: Run focused GREEN**, then browser-verify both languages at 1440px and 390px, all navigation links, menu keyboard behavior, and four real form submissions that open the expected WhatsApp URL with zero backend requests/console errors.
- [ ] **Step 5: Run full `npm test`**, inspect the final diff, and commit `feat(platform): add bilingual navigation and lead form`.
