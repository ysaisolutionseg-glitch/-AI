// Server-side renderer for the public per-client landing page. Every
// tenant-supplied value (name, logo URL, phone, email, slug) is HTML-escaped
// before interpolation. Logo URLs and brand colours are validated with the
// same Task 1 onboarding helpers (isValidLogoUrl / isValidHexColor), so the
// inline <style> block cannot be broken out of and unsafe logo schemes are
// never emitted.

import { isValidHexColor, isValidLogoUrl } from "../tenant-onboarding.js";

const DEFAULT_PRIMARY_COLOR = "#14b8a6";
const DEFAULT_ACCENT_COLOR = "#f59e0b";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
  });
}

function sanitizeColor(value, fallback) {
  return isValidHexColor(value) ? String(value).trim() : fallback;
}

/**
 * Render the full HTML document for a tenant landing page.
 *
 * @param {object} args
 * @param {object} args.tenant tenant row (name, slug, config)
 * @param {{ headline: string, subheadline: string, features: string[] }} args.copy
 * @param {string} args.baseUrl public base URL of the deployment
 * @returns {string} full HTML document
 */
export function renderLandingPage({ tenant, copy, baseUrl }) {
  const config = tenant?.config && typeof tenant.config === "object" ? tenant.config : {};
  const name = escapeHtml(tenant?.name || "");
  const slug = escapeHtml(tenant?.slug || "");
  const base = escapeHtml(String(baseUrl || "").replace(/\/+$/, ""));
  const primaryColor = sanitizeColor(config.primaryColor, DEFAULT_PRIMARY_COLOR);
  const accentColor = sanitizeColor(config.accentColor, DEFAULT_ACCENT_COLOR);

  // Only an empty string or an absolute http(s) URL is a usable logo; anything
  // else (protocol-relative, relative, javascript:, data:, ...) is omitted.
  const logo = isValidLogoUrl(config.logo) ? String(config.logo).trim() : "";
  const logoImg = logo
    ? `<img class="landing-logo" src="${escapeHtml(logo)}" alt="${name}" />`
    : "";

  const phone = String(config.phone || "").trim();
  const email = String(config.email || "").trim();
  const contactRows = [
    phone ? `<p class="landing-contact-row">📞 <span>${escapeHtml(phone)}</span></p>` : "",
    email ? `<p class="landing-contact-row">✉️ <span>${escapeHtml(email)}</span></p>` : "",
  ]
    .filter(Boolean)
    .join("\n      ");

  const features = (Array.isArray(copy?.features) ? copy.features : [])
    .map((feature) => `<li>${escapeHtml(feature)}</li>`)
    .join("\n      ");

  return `<!DOCTYPE html><html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${name}</title>
  <style>
    :root {
      --brand-primary: ${primaryColor};
      --brand-accent: ${accentColor};
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "IBM Plex Sans Arabic", "Segoe UI", Tahoma, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.8;
    }
    .landing-header {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 16px 24px;
      background: #ffffff;
      border-bottom: 1px solid #e2e8f0;
    }
    .landing-logo { height: 40px; width: auto; }
    .landing-name { font-size: 18px; font-weight: 700; }
    .landing-hero {
      padding: 64px 24px;
      text-align: center;
      background: linear-gradient(135deg, var(--brand-primary), var(--brand-accent));
      color: #ffffff;
    }
    .landing-hero h1 { margin: 0 0 12px; font-size: 34px; }
    .landing-hero p { margin: 0 0 24px; font-size: 18px; }
    .landing-cta {
      font: inherit;
      font-weight: 700;
      padding: 12px 32px;
      border: 0;
      border-radius: 999px;
      cursor: pointer;
      background: #ffffff;
      color: var(--brand-primary);
    }
    .landing-features { padding: 40px 24px; max-width: 720px; margin: 0 auto; }
    .landing-features ul { margin: 0; padding-inline-start: 20px; font-size: 17px; }
    .landing-contact {
      padding: 24px;
      max-width: 720px;
      margin: 0 auto 48px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
    }
    .landing-contact-row { margin: 4px 0; font-size: 16px; }
  </style>
</head>
<body>
  <header class="landing-header">
    ${logoImg}
    <span class="landing-name">${name}</span>
  </header>
  <main>
    <section class="landing-hero">
      <h1>${escapeHtml(copy?.headline || "")}</h1>
      <p>${escapeHtml(copy?.subheadline || "")}</p>
      <button type="button" id="ysa-landing-open" class="landing-cta">تواصل معنا</button>
    </section>
    <section class="landing-features">
      <ul>
      ${features}
      </ul>
    </section>
    <section class="landing-contact">
      ${contactRows}
    </section>
  </main>
  <script src="${base}/widget/embed.js" data-bot-id="${slug}"></script>
  <script src="/landing.js"></script>
</body>
</html>`;
}
