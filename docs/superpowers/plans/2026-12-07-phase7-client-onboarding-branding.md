# Phase 7 — Client Onboarding & White-Label Branding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn YS AI Solutions into something an operator can sell: create a client from the admin dashboard in under a minute, and have that client's brand (colors, logo, name) actually render on their site through one stable embed snippet.

**Architecture:** One new admin API creates and edits tenants (`POST /api/tenants`, extended `PATCH /api/tenants/:id`). The existing public `GET /api/widget/:clientId` becomes the runtime branding source for the embeddable widget: the widget fetches it on load and applies the tenant's palette, logo, name and quick replies. A new server-rendered `GET /landing/:slug` serves a per-client landing page from tenant config. The admin dashboard gains a client-scope selector that scopes the leads list, analytics and CSV export.

**Tech Stack:** Node.js ESM, Express 5, PostgreSQL/Neon + `pg`, vanilla-JS admin dashboard and widget, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-phase7-client-onboarding-white-label-design.md` — read it before starting; this plan argues from it.

## Global Constraints

- Do not break the 597 existing passing tests; extend, never replace.
- The phase adds 40+ new test cases across the seven new test files.
- PostgreSQL and the in-memory store must behave identically for every new code path.
- No new runtime dependencies. No new environment variables.
- Every read/write is scoped by `tenant_id`; cross-tenant leakage is a release blocker.
- English code, comments, commits and docs. Dashboard UI in simple MSA Arabic. Bot replies stay Egyptian Arabic.
- No TODOs, placeholders, mock data or fabricated copy in production paths.
- The widget must never show an error to the end user because a config fetch failed.
- The public widget payload is an explicit allowlist — `webhookSecret`, `webhookUrl`, `googleSheetId` and channel credentials never appear in it.
- One commit per task. Full suite green before each commit.

## Review Focus

- A brand color written as `rgb(0,0,0)`, a named color, or an 8-digit hex → `400 VALIDATION_FAILED`, never stored, because the value is written straight into a CSS custom property the widget depends on.
- A `logo` URL with a non-`http(s)` scheme (`javascript:`, `data:`) → `400 VALIDATION_FAILED`, because it becomes an `<img src>` on the client's own page.
- A client name with no Latin characters at all (e.g. "عيادة القاهرة") → the derived slug must still be non-empty and unique (`client`, `client-2`), because the slug is the embed snippet's `data-bot-id` and the landing URL.
- A client's site origin not registered in `allowed_origins` → the widget's config fetch is CORS-blocked; the widget must keep working with its defaults and the operator must be able to register the origin from the dashboard.
- A branding PATCH that touches exactly one config key → every other stored key (notably `webhookSecret` and `webhookUrl`) must survive, in the PostgreSQL path *and* the in-memory path.
- A `suspended` client → the public widget config and the landing page must 404, while the admin dashboard still lists the client and still shows its leads.

---

### Task 1: Tenant onboarding helpers

**Files:**
- Create: `lib/tenant-onboarding.js`
- Test: `tests/tenant-onboarding-helpers.test.js`

**Interfaces:**
```js
// lib/tenant-onboarding.js
export const MAX_TENANT_NAME_LENGTH = 120;
export const MAX_SLUG_LENGTH = 60;
export const BRANDING_CONFIG_KEYS = ["primaryColor", "accentColor", "greeting", "logo", "phone", "email"];

export function deriveSlug(name)               // -> "cairo-dental" | "client"
export function findAvailableSlug(base, taken) // taken: string[] | Set<string> -> "cairo-dental-2"
export function isValidHexColor(value)          // -> boolean  (#rgb | #rrggbb only)
export function isValidLogoUrl(value)           // -> boolean  ("" allowed; http/https only)
export function isValidOrigin(value)            // -> boolean  (/^https?:\/\/\S+$/i)
export function validateBrandingConfig(config) // -> { valid: boolean, invalid: string[] }
export function validateAllowedOrigins(origins) // -> { valid: boolean, invalid: string[] }
export function mergeBrandingConfig(current, incoming) // -> complete merged config object
export function buildEmbedCode({ slug, baseUrl })      // -> '<script src="…" data-bot-id="…"></script>'
export function normalizeCreateTenantInput(body)       // -> { ok: true, value } | { ok: false, errors }
export function normalizeUpdateTenantInput(body)       // -> { ok: true, value } | { ok: false, errors }
```

- `deriveSlug`: lowercase → replace whitespace runs with `-` → strip every character outside `[a-z0-9-]` → collapse repeated dashes → trim leading/trailing dashes → truncate to 60 → fallback `"client"` when the result is empty.
- `findAvailableSlug(base, taken)`: return `base` when free; otherwise `base-2`, `base-3`, … until free.
- `mergeBrandingConfig(current, incoming)`: `{ ...current, ...incoming }` restricted to `BRANDING_CONFIG_KEYS` — keys outside the list are never copied, so a typo cannot land in the JSONB.
- `buildEmbedCode`: `<script src="${baseUrl}/widget/embed.js" data-bot-id="${slug}"></script>` — no brand attributes, so the dashboard is the single source of truth.
- `normalizeCreateTenantInput` returns `value = { name, slug?, templateId, config, allowedOrigins, status }` with `config` already filtered to `BRANDING_CONFIG_KEYS`; errors are `{ missing: string[], invalid: string[] }`.
- `normalizeUpdateTenantInput` returns `value = { name?, status?, config? }`; `config` may contain only `BRANDING_CONFIG_KEYS` — any other key is listed in `errors.invalid`.

- [ ] **Step 1: Write the failing tests in `tests/tenant-onboarding-helpers.test.js`** covering: `deriveSlug("Cairo Dental Clinic")` → `"cairo-dental"`; `deriveSlug("عيادة القاهرة")` → `"client"`; `deriveSlug("  A  B  ")` → `"a-b"`; `deriveSlug` of a 100-char name is ≤ 60 chars; `findAvailableSlug("x", ["x"])` → `"x-2"` and `findAvailableSlug("x", ["x", "x-2"])` → `"x-3"`; `isValidHexColor("#fff")`/`("#A1B2C3")` true, `("red")`/`("#12345")`/`("#12345678")` false; `isValidLogoUrl("")` true, `("https://x.test/a.svg")` true, `("javascript:alert(1)")` false; `isValidOrigin("https://a.test")` true, `("ftp://a.test")` false; `validateBrandingConfig({ primaryColor: "red" })` → `invalid: ["primaryColor"]`; `validateBrandingConfig({ nope: 1 })` → `invalid: ["nope"]`; `mergeBrandingConfig({ primaryColor: "#111111", webhookSecret: "s" }, { accentColor: "#222222" })` → keeps `webhookSecret` and `primaryColor`, adds `accentColor`; `buildEmbedCode({ slug: "cairo-dental", baseUrl: "https://x.test" })` → contains `data-bot-id="cairo-dental"` and `/widget/embed.js` and **no** `data-primary-color`; `normalizeCreateTenantInput({})` → `ok: false` with `missing: ["name"]`; `normalizeCreateTenantInput({ name: "A", config: { logo: "javascript:x" } })` → `invalid: ["logo"]`; `normalizeUpdateTenantInput({ config: { webhookUrl: "x" } })` → `invalid: ["webhookUrl"]`.
- [ ] **Step 2: Run `npx vitest run tests/tenant-onboarding-helpers.test.js`**; expect a module-not-found failure for `lib/tenant-onboarding.js`.
- [ ] **Step 3: Create `lib/tenant-onboarding.js`** with the exact signatures and rules above.
- [ ] **Step 4: Run `npx vitest run tests/tenant-onboarding-helpers.test.js`**; expect all pass.
- [ ] **Step 5: Run `npx vitest run`**; expect 597 existing + the new tests all pass.
- [ ] **Step 6: Commit** `feat(tenants): add onboarding validation and slug helpers`.

---

### Task 2: Storage-layer tenant config parity

**Files:**
- Modify: `lib/db-service.js` (`createTenant`, `updateTenant`)
- Test: `tests/tenant-config-parity.test.js`

**Interfaces:**
- `createTenant(tenant)` — unchanged signature. Now merges `{ ...DEFAULT_TENANT_CONFIG, ...(tenant.config || {}) }` instead of writing `tenant.config` verbatim, matching `lib/memory-store.js:111`.
- `updateTenant(id, patch)` — unchanged signature. When `patch.config` is present it now **merges** `patch.config` over the stored config instead of replacing the whole JSONB, matching `lib/memory-store.js:147`. The merge reads the current row first (`SELECT config FROM tenants WHERE id = $1`), then writes the merged object.

**Why the test must mock the database module:** `tests/setup.js` deletes `DATABASE_URL`, so `db-service` delegates to the in-memory store — which already merges. A test that only exercises the in-memory path would pass against the buggy code. This task therefore mocks **`../lib/database.js`** (not `db-service`), so `isDatabaseConfigured()` returns `true` and the real SQL branch of `db-service` runs against a fake `query`:

```js
vi.mock("../lib/database.js", () => ({
  isDatabaseConfigured: () => true,
  getClient: vi.fn(),
  query: vi.fn(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("SELECT config")) return { rows: [{ config: CURRENT_CONFIG }] };
    return { rows: [] };
  }),
}));
```
`CURRENT_CONFIG` is `{ primaryColor: "#123456", webhookUrl: "https://hook.test", webhookSecret: "s3cret" }`. Assertions are made on the **recorded call params**, not on the returned row, so they do not depend on param ordering: find the `config` parameter by parsing each param with `JSON.parse` and keeping the one that yields an object.

- [ ] **Step 1: Write the failing tests in `tests/tenant-config-parity.test.js`** (the `vi.mock` above, plus a second block that imports `lib/memory-store.js` directly for the in-memory path):
  - `createTenant({ name: "X", slug: "x", config: { primaryColor: "#123456" } })` → the recorded INSERT's `config` parameter contains `primaryColor: "#123456"` **and** `webhookUrl: ""` and `webhookSecret: ""`.
  - `updateTenant("tenant-1", { config: { accentColor: "#abcdef" } })` → the recorded UPDATE's `config` parameter contains `primaryColor: "#123456"`, `webhookUrl: "https://hook.test"`, `webhookSecret: "s3cret"` **and** `accentColor: "#abcdef"`. This is the assertion that fails against the current replace behaviour.
  - `updateTenant("tenant-1", { config: { webhookUrl: "https://new.test" } })` → the recorded `config` parameter still contains `primaryColor: "#123456"`.
  - The same three outcomes through `lib/memory-store.js` (`createTenant` / `updateTenant`), so the two layers are pinned to the same result.
- [ ] **Step 2: Run `npx vitest run tests/tenant-config-parity.test.js`**; expect the merge assertions to fail against the current replace behaviour (the in-memory assertions should already pass).
- [ ] **Step 3: Apply both fixes in `lib/db-service.js`** — merge `DEFAULT_TENANT_CONFIG` in `createTenant`; merge over the stored config in `updateTenant` (import `DEFAULT_TENANT_CONFIG` from `./tenant-defaults.js` alongside the existing `DEFAULT_TENANT_ID` import).
- [ ] **Step 4: Run `npx vitest run tests/tenant-config-parity.test.js`**; expect all pass.
- [ ] **Step 5: Run `npx vitest run`**; expect all pass.
- [ ] **Step 6: Commit** `fix(tenants): merge tenant config instead of replacing it`.

---

### Task 3: Tenant creation and branding edit APIs

**Files:**
- Modify: `src/server.js` (add `POST /api/tenants`, extend `PATCH /api/tenants/:id`)
- Test: `tests/tenant-onboarding-api.test.js`

**Interfaces:**
- `POST /api/tenants` (admin-only, `leadsRateLimit`, `requireAdmin`)
  - Body: `{ name, slug?, templateId?, config?, allowedOrigins?, status? }`.
  - `201` → `{ tenant, embedCode }` where `embedCode` comes from `buildEmbedCode({ slug: tenant.slug, baseUrl: config.appUrl })`.
  - `400` → `{ error: { code: "VALIDATION_FAILED", missing: string[], invalid?: string[] } }`.
  - `400` → `{ error: { code: "INVALID_TEMPLATE", message, available: string[] } }` for an unknown `templateId`.
  - `409` → `{ error: { code: "SLUG_TAKEN", message, slug } }` when an **explicitly supplied** slug already exists.
  - `401` when unauthenticated.
  - Defaults on create: `status: "active"`, `subscription: "trial"`, `templateId: "realestate"`, `industry: template.industry`, `attributes: {}`, `allowedOrigins: []`, `handoffEnabled: false`, `followupEnabled: false`, `config` = `{ ...DEFAULT_TENANT_CONFIG, ...branding }`.
  - Auto-derived slugs never conflict: `findAvailableSlug(deriveSlug(name), takenSlugs)`.
  - Call `clearOriginCache()` after a successful create that set `allowedOrigins`.
- `PATCH /api/tenants/:id` (existing route, extended)
  - Now also accepts `name` (1..120 chars), `status` (`"active" | "suspended"`), and `config` (branding-only allowlist).
  - **Merge-before-write**: read the current tenant, compute `mergeBrandingConfig(tenant.config, incomingConfig)`, and send the **complete merged config** to `updateTenant`.
  - `400` for a bad colour / logo / greeting length / phone length / email length / unknown `config` key / unknown `status`.
  - `404` → `{ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } }` for an unknown tenant (existing behaviour).
  - Unknown **top-level** keys stay ignored (existing behaviour); only unknown keys *inside* `config` are rejected.
  - `slug` is **not** editable in this phase.

- [ ] **Step 1: Write the failing tests in `tests/tenant-onboarding-api.test.js`** using the existing helpers: mock `../lib/db-service.js` with `tests/helpers/mock-db.js`, `app.listen(0)`, and the `ys_ai_admin=${createSessionToken()}` cookie. Cover: unauthenticated `POST` → 401; `POST` with no name → 400 `VALIDATION_FAILED` with `missing: ["name"]`; `POST` happy path → 201, body `tenant.name` set, `tenant.slug` derived, `embedCode` contains the slug; `POST` with `slug: "cairo-dental"` twice → the second returns 409 `SLUG_TAKEN`; `POST` with an Arabic-only name → 201 and a non-empty slug; `POST` with `templateId: "nope"` → 400 `INVALID_TEMPLATE` with `available`; `POST` with `config.primaryColor: "red"` → 400 with `invalid: ["primaryColor"]`; `POST` with `config.logo: "javascript:alert(1)"` → 400 with `invalid: ["logo"]`; `POST` with `allowedOrigins: ["not-a-url"]` → 400; seed a tenant with `createTenant({ name: "Seeded", slug: "seeded", config: { webhookSecret: "s3cret", webhookUrl: "https://hook.test" } })` and then `PATCH` it with `config: { primaryColor: "#112233" }` → 200 and the stored config still has `webhookSecret` and `webhookUrl`; `PATCH` with `config: { unknownKey: "x" }` → 400 with `invalid: ["unknownKey"]`; `PATCH` an unknown tenant id → 404; `PATCH` `status: "suspended"` → 200 and `GET /api/widget/:clientId` for that tenant → 404.
- [ ] **Step 2: Run `npx vitest run tests/tenant-onboarding-api.test.js`**; expect failures (route does not exist / missing fields).
- [ ] **Step 3: Implement `POST /api/tenants`** in `src/server.js` — import `createTenant` from `../lib/db-service.js` (it is already the module the route layer uses), `DEFAULT_TENANT_CONFIG` from `../lib/tenant-defaults.js`, and the Task 1 helpers from `../lib/tenant-onboarding.js`.
- [ ] **Step 4: Extend `PATCH /api/tenants/:id`** with `name`, `status` and the merge-before-write `config` handling.
- [ ] **Step 5: Run `npx vitest run tests/tenant-onboarding-api.test.js`**; expect all pass.
- [ ] **Step 6: Run `npx vitest run`**; expect all pass.
- [ ] **Step 7: Commit** `feat(tenants): add client onboarding and branding APIs`.

---

### Task 4: Per-client landing page

**Files:**
- Create: `lib/landing/copy.js`
- Create: `lib/landing/render.js`
- Create: `public/landing.js`
- Modify: `src/server.js` (add `GET /landing/:slug`, registered **before** `app.use(express.static(publicDir))`)
- Modify: `lib/security.js` (widen `imgSrc`)
- Modify: `vercel.json` (add `/landing/(.*)` route; widen `img-src` in every route header)
- Test: `tests/tenant-landing.test.js`

**Interfaces:**
```js
// lib/landing/copy.js
export const LANDING_COPY = { realestate: {...}, clinic: {...}, restaurant: {...}, beauty: {...}, education: {...}, gym: {...} };
export function getLandingCopy(templateId, tenantName) // -> { headline, subheadline, features: string[] }

// lib/landing/render.js
export function renderLandingPage({ tenant, copy, baseUrl }) // -> string (full HTML document)
```
- Each `LANDING_COPY` entry has exactly `headline`, `subheadline`, `features` (3 strings). `{name}` in the headline is replaced with the tenant name. `getLandingCopy` falls back to the `realestate` entry for an unknown template id.
- The route composes them: `const copy = getLandingCopy(tenant.templateId, tenant.name); const html = renderLandingPage({ tenant, copy, baseUrl: config.appUrl });`
- `renderLandingPage` output: `<!DOCTYPE html><html lang="ar" dir="rtl">` with an inline `<style>` block that reads `--brand-primary` / `--brand-accent` from `:root`, a header (logo `<img>` only when `tenant.config.logo` is non-empty, plus the tenant name), a hero (headline, sub-headline, a "تواصل معنا" button with `id="ysa-landing-open"`), a features `<ul>`, a contact block (`tenant.config.phone` / `tenant.config.email`; each rendered only when non-empty), and `<script src="${baseUrl}/widget/embed.js" data-bot-id="${tenant.slug}"></script>` followed by `<script src="/landing.js"></script>`.
- The copy (final wording, no placeholders):
  - `realestate`: headline `ابحث عن عقارك مع {name}`; sub-headline `اسأل عن الوحدات المتاحة، وسجّل طلبك في أقل من دقيقة.`; features `["شقق وفلل بأسعار واضحة", "مقارنة بين الوحدات حسب السعر والموقع", "فريق بيع هيتواصل معاك لتأكيد التفاصيل"]`
  - `clinic`: headline `احجز موعدك في {name}`; sub-headline `اسأل عن التخصص والميعاد المناسب، والفريق هيأكد معاك.`; features `["أسنان جلدية باطنة وأطفال", "ميعاد يناسب جدولك", "أقرب فرع ليك"]`
  - `restaurant`: headline `احجز ترابيزتك في {name}`; sub-headline `اختار الأكل والمناسبة والميعاد، والطلب بيتأكد فورًا.`; features `["مطابخ مصرية وشرقية وإيطالية", "حجز للعائلات والمناسبات", "فرع قريب منك"]`
  - `beauty`: headline `احجز خدمتك في {name}`; sub-headline `قولنا الخدمة اللي محتاجها والميعاد، وننسقلك الموعد.`; features `["شعر بشرة مكياج وأظافر", "ميعاد يناسب وقتك", "أقرب فرع ليك"]`
  - `education`: headline `ابدأ تعلّمك مع {name}`; sub-headline `اختار المادة والمستوى، والفريق هيجهزلك الموعد.`; features `["رياضيات لغة علوم وبرمجة", "مستويات من المبتدئ للمتقدم", "حصة أونلاين أو في أقرب فرع"]`
  - `gym`: headline `اشترك في {name}`; sub-headline `حدد هدفك ومستواك، والفريق هيجهزلك خطة البداية.`; features `["عضلات تنشيف ولياقة وتغذية", "متابعة حسب مستواك", "فرع قريب منك"]`
- `public/landing.js` is a classic (non-module) script placed at the end of `<body>`. It wires a `click` listener on `#ysa-landing-open` at parse time (the button is earlier in the document, so it already exists) and, on click, calls `window.YSAWidget.instance.open()` when that instance exists. It contains **no inline event handlers** because the CSP forbids `script-src-attr 'none'`.
- `GET /landing/:slug` (public, no auth) → `200` `text/html; charset=utf-8` with the rendered page; `404` → `{ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } }` for an unknown **or** non-active tenant.
- `lib/security.js` `imgSrc` becomes `["'self'", "data:", "https:"]`; every `vercel.json` route header gets the same `img-src 'self' data: https:`.
- `vercel.json` gains `{ "src": "/landing/(.*)", "dest": "src/server.js", "headers": { ...same block as the other routes, with the widened img-src... } }`, placed **before** the catch-all `"/(.*)"` route. `/landing.js` is not matched by it and is served by the catch-all as `public/landing.js`.

- [ ] **Step 1: Write the failing tests in `tests/tenant-landing.test.js`**: `GET /landing/:slug` for an active tenant → 200, `content-type` contains `text/html`, body contains the tenant name, `#0EA5E9` (its `primaryColor`), the headline from `LANDING_COPY`, `id="ysa-landing-open"`, `/landing.js`, `data-bot-id="<slug>"` and `/widget/embed.js`; `GET /landing/unknown-slug` → 404 with `error.code === "TENANT_NOT_FOUND"`; a `suspended` tenant → 404; `getLandingCopy("clinic", "عيادة")` → headline `احجز موعدك في عيادة`; `getLandingCopy("nope", "X")` → equals `getLandingCopy("realestate", "X")`.
- [ ] **Step 2: Run `npx vitest run tests/tenant-landing.test.js`**; expect failures (module/route missing).
- [ ] **Step 3: Create `lib/landing/copy.js`** with the six entries above and `getLandingCopy`.
- [ ] **Step 4: Create `lib/landing/render.js`** with `renderLandingPage({ tenant, copy, baseUrl })` — escape every tenant-supplied value (name, logo URL, phone, email) before interpolating it into the HTML.
- [ ] **Step 5: Create `public/landing.js`** and wire the CTA button.
- [ ] **Step 6: Add `GET /landing/:slug` to `src/server.js`**, registered with the other routes near the top of the file (before `app.use(express.static(publicDir))` at `src/server.js:572`), resolving the tenant with `getTenantBySlug` (add it to the existing `../lib/db-service.js` import) and 404-ing when `status !== "active"`.
- [ ] **Step 7: Widen `img-src` in `lib/security.js` and in every `vercel.json` route header**, and add the `/landing/(.*)` route to `vercel.json`.
- [ ] **Step 8: Run `npx vitest run tests/tenant-landing.test.js`**; expect all pass.
- [ ] **Step 9: Run `npx vitest run`**; expect all pass.
- [ ] **Step 10: Commit** `feat(landing): per-client branded landing page`.

---

### Task 5: Runtime branding in the embeddable widget

**Files:**
- Modify: `public/widget/embed.js`
- Modify: `tests/helpers/load-embed.js`
- Test: `tests/widget-branding.test.js`

**Interfaces:**
- `createWidget(options)` gains `options.name` (the panel title). It starts `GET {baseUrl}/api/widget/{clientId}` immediately after `mount()` and applies the response on success.
- New internal `fetchWidgetConfig({ baseUrl, clientId })` → `Promise<object | null>`; returns `null` on network error, non-OK status, or a non-JSON body. It never throws and never rejects.
- Title precedence: `data-name` → server `name` → `data-greeting` → `"YS AI Solutions"`.
- Colour precedence: `data-primary-color` / `data-accent-color` → server `primaryColor` / `accentColor` → built-in defaults (`#14b8a6` / `#f59e0b`).
- On a successful config fetch the widget sets `--w-primary` / `--w-accent` on the host element (the same mechanism as `embed.js:213-214`), writes the title, inserts a logo `<img>` into the header (hidden when there is no logo, hidden again on `onerror`), and renders `quickReplies` as the quick-reply chips.
- `initWidgetFromScript` reads the new `data-name` attribute.
- `window.YSAWidget.instance` — the widget instance created from the boot script, or `null`. `init()` currently discards the return value of `initWidgetFromScript`; it is stored so the landing page's CTA can open the panel (`window.YSAWidget.instance.open()`).
- `getEmbedCode(botId, options)` gains `options.name` and emits `data-name="…"` when a name is supplied. Its existing output for existing callers is unchanged.
- `tests/helpers/load-embed.js`: `loadEmbed({ fetchImpl } = {})` injects `fetchImpl` into the VM sandbox (default: the current stub).

- [ ] **Step 1: Extend `tests/helpers/load-embed.js`** to accept a `fetchImpl` option and expose the created widget instance from the sandbox so tests can await it.
- [ ] **Step 2: Write the failing tests in `tests/widget-branding.test.js`**: with a `fetchImpl` returning `{ name: "Cairo Dental", primaryColor: "#0EA5E9", accentColor: "#F97316", logo: "https://cdn.test/logo.svg", quickReplies: ["أسنان", "جلدية"] }` → the widget sets `--w-primary` to `#0EA5E9`, `--w-accent` to `#F97316`, the title text to `Cairo Dental`, the header logo `src` to `https://cdn.test/logo.svg`, and renders 2 quick-reply buttons; with `fetchImpl` rejecting → the title stays `"YS AI Solutions"` and `--w-primary` stays `#14b8a6`; with a `404` response → same fallback, and **no** error is logged to the console; with `data-primary-color="#123456"` and a server response of `#0EA5E9` → `--w-primary` is `#123456`; with `data-name="Custom"` and a server `name` of `Cairo Dental` → the title is `Custom`; with a server `name` and no `data-name`/`data-greeting` → the title is the server name; the loaded widget exposes `window.YSAWidget.instance` with an `open()` function; `GET /api/widget/demo` → 200 and the payload contains `name`, `primaryColor`, `accentColor`, `greeting`, `logo`, `quickReplies` and does **not** contain `webhookSecret`, `webhookUrl` or `googleSheetId`.
- [ ] **Step 3: Run `npx vitest run tests/widget-branding.test.js`**; expect failures.
- [ ] **Step 4: Implement the config fetch and application in `public/widget/embed.js`** — fetch after mount, apply on success, swallow every failure; add the `data-name` attribute and `options.name` to `createWidget` and `getEmbedCode`; add the logo `<img>` element to the widget header markup and hide it when there is no logo or the image fails; store the boot widget instance on `global.YSAWidget.instance`.
- [ ] **Step 5: Run `npx vitest run tests/widget-branding.test.js`**; expect all pass.
- [ ] **Step 6: Run `npx vitest run`**; expect all pass (including the existing `tests/embed-widget.test.js`, `tests/frontend-widget.test.js` and `tests/widget.test.js`).
- [ ] **Step 7: Commit** `feat(widget): apply tenant branding at runtime`.

---

### Task 6: Tenant-scoped leads and analytics APIs

**Files:**
- Modify: `src/server.js` (`GET /api/leads`, `GET /api/analytics`)
- Test: `tests/tenant-scope-api.test.js`

**Interfaces:**
- `GET /api/leads?tenantId=<id>` — `tenantId` is read from the query, passed to `getLeads({ tenantId })` **and** applied as a JavaScript filter on `lead.tenantId` in the response. With no `tenantId`, legacy leads without a tenant are included; with one, they are excluded. All existing filters (`classification`, `status`, `from`, `to`, `search`) keep working.
- `GET /api/analytics?tenantId=<id>` — forwards `tenantId` to `getLeads({ tenantId })` and applies the same JavaScript filter before building `bySource` / `byDay` / `funnel` / `topLocations`.

- [ ] **Step 1: Write the failing tests in `tests/tenant-scope-api.test.js`**: `GET /api/leads?tenantId=tenant-a` returns only leads whose `tenantId` is `tenant-a`; `GET /api/leads` (no scope) returns every lead including the tenant-less one; `GET /api/leads?tenantId=tenant-a&classification=Hot` returns only Hot leads of `tenant-a`; `GET /api/analytics?tenantId=tenant-a` returns only `tenant-a` leads in `body.leads` and in `body.analytics.bySource`.
- [ ] **Step 2: Run `npx vitest run tests/tenant-scope-api.test.js`**; expect the scoping assertions to fail.
- [ ] **Step 3: Implement the scoping** in both routes — read `tenantId` from `req.query`, pass it to `getLeads`, and filter the returned array on `lead.tenantId` when a scope is set.
- [ ] **Step 4: Run `npx vitest run tests/tenant-scope-api.test.js`**; expect all pass.
- [ ] **Step 5: Run `npx vitest run`**; expect all pass.
- [ ] **Step 6: Commit** `feat(analytics): scope leads and analytics by client`.

---

### Task 7: Admin dashboard — clients panel and client scope

**Files:**
- Modify: `public/admin.html`
- Modify: `public/admin.js`
- Test: `tests/admin-clients.test.js`

**Interfaces:**
- New `state.scopeTenantId` (string, `""` = all clients) and `state.editingClientId` (string, `""` = creating) in the `state` object (`public/admin.js:1`).
- New element ids in `public/admin.html`:
  - Scope selectors: `ysa-analytics-scope` (analytics panel head) and `ysa-leads-scope` (leads filter row). Both are `<select>`s listing `""` = "كل العملاء" plus one option per tenant, and both are kept in sync from `state.scopeTenantId`.
  - Clients panel: `ysa-clients-section` (the `<section>`), `ysa-clients-list` (the `<tbody>`), `ysa-clients-status` (the status `<span>`).
  - Client form: `ysa-client-form`, `ysa-client-name`, `ysa-client-slug`, `ysa-client-template`, `ysa-client-primary-color`, `ysa-client-accent-color`, `ysa-client-logo`, `ysa-client-phone`, `ysa-client-email`, `ysa-client-greeting`, `ysa-client-origins`, `ysa-client-submit` (button), `ysa-client-reset` (button), `ysa-client-embed` (a `<code>` holding the snippet), `ysa-client-embed-copy` (button).
  - The leads table gains a `<th>العميل</th>` column and the client name is rendered from `state.tenants` by `lead.tenantId`, showing `—` for legacy rows.
  - The clients table renders every tenant returned by `GET /api/tenants` — a `suspended` client is shown with a suspended badge, **not** hidden, and a "تفعيل" action to bring it back.
- `public/admin.js` new functions: `loadClients()`, `renderClients()`, `submitClientForm()`, `resetClientForm()`, `copyEmbedCode()`, `applyClientScope(tenantId)`.
  - `submitClientForm()` — create mode posts to `POST /api/tenants`; edit mode patches `PATCH /api/tenants/:id` with `{ name, status, config }`. Origins are saved through the existing `PUT /api/tenants/:id/origins` endpoint.
  - `copyEmbedCode()` — `navigator.clipboard.writeText` with a `document.execCommand("copy")` fallback; reports `تم النسخ ✅` or a failure message in `ysa-clients-status`.
  - `applyClientScope(tenantId)` — sets `state.scopeTenantId`, syncs both scope selects, then reloads leads and analytics.
  - `loadLeads()` adds `tenantId` to its `URLSearchParams`; `loadAnalytics()` adds `tenantId` to the analytics query strings; the CSV export link gains it as well.
  - Every operator-supplied value (tenant name, slug, logo, phone, email) is interpolated through the existing `escapeHtml` helper.

- [ ] **Step 1: Write the failing tests in `tests/admin-clients.test.js`**: the served `public/admin.html` contains `ysa-clients-section`, `ysa-clients-list`, `ysa-client-form`, `ysa-client-name`, `ysa-client-slug`, `ysa-client-template`, `ysa-client-primary-color`, `ysa-client-accent-color`, `ysa-client-logo`, `ysa-client-phone`, `ysa-client-email`, `ysa-client-greeting`, `ysa-client-origins`, `ysa-client-submit`, `ysa-client-embed`, `ysa-client-embed-copy`, `ysa-analytics-scope`, `ysa-leads-scope` and a `<th>العميل</th>`; `public/admin.js` contains `scopeTenantId`, a `POST` to `/api/tenants`, a `PATCH` to `/api/tenants/`, a `PUT` to `/api/tenants/` + `/origins`, `navigator.clipboard`, and `tenantId` in the leads query string.
- [ ] **Step 2: Run `npx vitest run tests/admin-clients.test.js`**; expect failures.
- [ ] **Step 3: Add the Clients panel markup to `public/admin.html`** — placed between the analytics section and the settings section, with the scope selector in the analytics panel head and the second one in the leads filter row.
- [ ] **Step 4: Add the client-scope wiring to `public/admin.js`** — `state.scopeTenantId`, the two synced selects, `applyClientScope`, and `tenantId` in the leads/analytics/export requests.
- [ ] **Step 5: Add the Clients panel logic to `public/admin.js`** — `loadClients`, `renderClients`, `submitClientForm`, `resetClientForm`, `copyEmbedCode`, the client column in the leads table, and the form's create/edit modes.
- [ ] **Step 6: Run `npx vitest run tests/admin-clients.test.js`**; expect all pass.
- [ ] **Step 7: Run `npx vitest run`**; expect all pass.
- [ ] **Step 8: Commit** `feat(admin): client onboarding panel and client scope`.

---

### Task 8: Documentation, full verification and deployment

**Files:**
- Create: `docs/onboarding.md`
- Modify: `docs/api.md`
- Modify: `README.md`
- Modify: `docs/client-guide.md`

**Interfaces:**
- `docs/onboarding.md` — the operator runbook: create a client → set branding → copy the embed snippet → register the client's origin → upload the catalogue → connect a channel → verify.
- `docs/api.md` — document `POST /api/tenants`, the extended `PATCH /api/tenants/:id`, `tenantId` on `GET /api/leads` and `GET /api/analytics`, and `GET /landing/:slug`.
- `README.md` — a Phase 7 section; the features list gains client onboarding and white-label branding.
- `docs/client-guide.md` — refresh it. It is stale in several ways: it still describes Google Sheets persistence (removed in the PostgreSQL migration), still lists "Node.js 20+" and "Google Sheets REST API v4" in the tech stack, still shows a `save → Google Sheets` architecture diagram, and still mentions sheet CSV backup. Rewrite it around the current stack (PostgreSQL/Neon + `pg`, in-memory fallback) and the current onboarding flow, and point at `docs/onboarding.md`.

- [ ] **Step 1: Write `docs/onboarding.md`** — the end-to-end operator runbook, including the origin registration step and a note that a missing `allowed_origins` entry makes the widget fall back to its default colours.
- [ ] **Step 2: Update `docs/api.md`** with the four new/changed endpoints, their request and response shapes, and their error codes (`VALIDATION_FAILED`, `INVALID_TEMPLATE`, `SLUG_TAKEN`, `TENANT_NOT_FOUND`).
- [ ] **Step 3: Update `README.md`** with the Phase 7 section and the new features.
- [ ] **Step 4: Rewrite `docs/client-guide.md`** to replace the Google Sheets instructions with the current flow and link to `docs/onboarding.md`.
- [ ] **Step 5: Run `npx vitest run`**; expect every test to pass.
- [ ] **Step 6: Apply the migration** — `export DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)" && node lib/migrate.js`; expect it to complete without changes (Phase 7 adds no schema).
- [ ] **Step 7: Run the Neon integration suite** — `export YSP_TEST_DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)" && npx vitest run tests/integration`; if the network still blocks Neon (`ENETUNREACH` / `ETIMEDOUT`), report it as an environment limitation rather than a code failure.
- [ ] **Step 8: Commit the docs** `docs(onboarding): add client onboarding runbook and Phase 7 API docs`.
- [ ] **Step 9: Push `main`** and deploy with `vercel --prod --yes`.
- [ ] **Step 10: Verify production** — `GET /health` → 200; unauthenticated `GET /api/tenants` → 401; `GET /landing/<slug>` for a known client → 200 (and 404 for an unknown slug).
- [ ] **Step 11: Report the phase result and wait for approval** before starting any next phase.

---

## Notes for the implementer

- `src/server.js` already imports `listTenants`, `getTenantById` and `updateTenant` from `../lib/db-service.js`; add `createTenant` and `getTenantBySlug` to that same import rather than opening a second import path.
- `mapTenantRow` (`lib/lead-mapper.js:79`) already returns `id`, `name`, `slug`, `config`, `status`, `templateId`, `attributes` and `allowedOrigins` — the Clients panel reads those directly.
- `PUT /api/tenants/:id/origins` already exists with origin validation and calls `clearOriginCache()`; the Clients panel reuses it instead of adding origin handling to `PATCH`.
- `config.appUrl` (`lib/config.js:21`) is the public base URL used to build the embed snippet.
- The admin dashboard's tenant `<select id="ysa-tenant-select">` keeps its current meaning (the tenant whose channels/knowledge/AI-usage are being configured). The new scope selectors are separate elements with distinct labels.
