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
  if (server) await new Promise((resolve) => server.close(resolve));
});

async function readFile(path) {
  const res = await fetch(`${baseUrl}${path}`);
  expect(res.status, path).toBe(200);
  return await res.text();
}

/** Map each selector to the declarations of its first (base) rule. */
function cssRules(css) {
  const rules = new Map();
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let match;
  while ((match = pattern.exec(source)) !== null) {
    for (const selector of match[1].split(",")) {
      const key = selector.trim().replace(/\s+/g, " ");
      if (key && !rules.has(key)) rules.set(key, match[2]);
    }
  }
  return rules;
}

function declaration(css, selector, property) {
  const body = cssRules(css).get(selector) || "";
  const match = body.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`));
  return match ? match[1].trim() : "";
}

async function brandTokens() {
  const css = await readFile("/css/brand-tokens.css");
  const tokens = new Map();
  const pattern = /(--ys-[a-z0-9-]+)\s*:\s*(#[0-9a-f]{3,8})\s*;/gi;
  let match;
  while ((match = pattern.exec(css)) !== null) tokens.set(match[1], match[2]);
  return tokens;
}

function resolveColor(value, tokens) {
  const token = value.match(/var\((--ys-[a-z0-9-]+)\)/i);
  const hex = token ? tokens.get(token[1]) : value;
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  return hex;
}

function relativeLuminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const [high, low] = a > b ? [a, b] : [b, a];
  return (high + 0.05) / (low + 0.05);
}

describe("YS Aqar page CSS", () => {
  it("serves /css/aqar.css with correct content-type", async () => {
    const res = await fetch(`${baseUrl}/css/aqar.css`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("text/css");
  });

  it("defines the product accent tokens", async () => {
    const body = await readFile("/css/brand-tokens.css");
    expect(body).toContain("--ys-aqar-accent: #ffb020");
    expect(body).toContain("--ys-aqar-accent-strong: #f07d19");
  });

  it("puts the assistant on the same side as the live widget", async () => {
    const css = await readFile("/css/aqar.css");
    // The live widget aligns .bot to flex-start and .user to flex-end, so the
    // preview must place the assistant on the start side and the client on the
    // end side — otherwise the two surfaces read as different products.
    expect(css).toMatch(/\.bubble-assistant\s*\{[^}]*justify-self:\s*start/);
    expect(css).toMatch(/\.bubble-client\s*\{[^}]*justify-self:\s*end/);
  });

  it("gives the preview header room so the product name stays on one line", async () => {
    const css = await readFile("/css/aqar.css");
    // The header is a grid: the identity keeps the full middle column and the
    // disclosure pill drops to its own row, so neither of them wraps.
    expect(css).toMatch(/\.preview-head\s*\{[^}]*display:\s*grid/s);
    expect(css).toMatch(/grid-template-areas:\s*"avatar identity toggle"\s*"avatar label\s+toggle"/s);
    expect(css).toMatch(/\.preview-identity\s*\{[^}]*grid-area:\s*identity/s);
    expect(css).toMatch(/\.preview-label\s*\{[^}]*grid-area:\s*label/s);
  });

  it("keeps the illustrative-preview disclosure visible at every width", async () => {
    const css = await readFile("/css/aqar.css");
    // The card may never present itself as a live conversation, so the label
    // is never removed — not on a phone either.
    expect(css).not.toMatch(/\.preview-label[^{]*\{[^}]*display:\s*none/s);
  });

  it("drops the tagline when the preview is collapsed", async () => {
    const css = await readFile("/css/aqar.css");
    expect(css).toMatch(
      /\.preview-head:has\(\.preview-toggle\[aria-expanded="false"\]\)\s+\.preview-identity small\s*\{[^}]*display:\s*none/s,
    );
  });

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

  it("mirrors the hero background in RTL so the tower stays opposite the copy", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/\[dir="rtl"\][\s\S]{0,120}scaleX\(-1\)/);
  });

  it("keeps the hero responsive with overflow containment", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/@media\s*\(min-width:/);
    expect(body).toMatch(/overflow-x:\s*hidden/);
    expect(body).toContain("max-width");
  });

  it("styles the lead form for the dark surface", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/\.form-field input\s*\{[^}]*background:[^}]*}/s);
    expect(body).toMatch(/\.form-field input:focus\s*\{[^}]*box-shadow:/s);
  });

  it("respects reduced motion and shows focus rings", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toContain("@media (prefers-reduced-motion: reduce)");
    expect(body).toContain(":focus-visible");
  });

  it("keeps the hero copy and the capability strip readable over the photo", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/\.hero-shade[^{]*\{[^}]*linear-gradient\(to top/);
    const mobile = body.slice(body.indexOf("@media (max-width: 1023px)"));
    expect(mobile).toMatch(/\.hero-shade[^{]*\{[^}]*linear-gradient\(to bottom/);
  });

  it("uses the English type stack in English mode and the Arabic one in Arabic mode", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).toMatch(/html\[dir="ltr"\]\s*body\s*\{[^}]*font-family:[^}]*Manrope/s);
    expect(body).toMatch(/html\[dir="ltr"\]\s*body\s*\{[^}]*font-family:[^}]*Inter/s);
    expect(body).toMatch(/^body\s*\{[^}]*font-family:[^}]*var\(--ys-font-sans\)/ms);
  });

  it("stacks the hero and collapses the capability strip to one column on small screens", async () => {
    const css = await readFile("/css/aqar.css");
    const base = cssRules(css);

    // The hero is one column by default and splits only at the desktop breakpoint.
    expect(base.get(".hero-layout") || "").not.toContain("grid-template-columns");
    const desktop = css.slice(css.indexOf("@media (min-width: 1024px)"));
    expect(desktop).toMatch(/\.hero-layout\s*\{[^}]*grid-template-columns:[^}]*minmax/s);

    const tablet = css.slice(css.indexOf("@media (max-width: 1023px)"));
    expect(tablet).toMatch(/\.hero-features\s*\{[^}]*grid-template-columns:\s*repeat\(2/s);

    const mobile = css.slice(css.indexOf("@media (max-width: 640px)"));
    expect(mobile).toMatch(/\.hero-features\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
    expect(mobile).toMatch(/\.platform-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
  });

  it("keeps the mobile menu closed until it is opened", async () => {
    const css = await readFile("/css/aqar.css");
    const tablet = css.slice(css.indexOf("@media (max-width: 1023px)"));
    expect(tablet).toMatch(/\.nav-links\s*\{[^}]*display:\s*none/s);
    expect(tablet).toMatch(/\.nav-links\.is-open\s*\{[^}]*display:\s*flex/s);
    expect(tablet).toMatch(/\.menu-toggle\s*\{[^}]*display:\s*inline-flex/s);
  });

  it("keeps the chosen background crop", async () => {
    const css = await readFile("/css/aqar.css");
    expect(css).toMatch(/\.hero-background\s*\{[^}]*object-position:\s*70% 60%/s);
  });

  it("keeps interactive targets large enough to tap", async () => {
    const css = await readFile("/css/aqar.css");
    const targets = [
      ".nav-links a",
      ".nav-cta",
      ".language-toggle",
      ".menu-toggle",
      ".btn-primary",
      ".btn-secondary",
      ".footer-links a",
      ".footer-parent",
      ".email-fallback a",
      ".brand-parent",
      ".faq summary",
    ];
    for (const selector of targets) {
      const body = cssRules(css).get(selector) || "";
      const match = body.match(/(?:min-height|height)\s*:\s*(\d+)px/);
      expect(match, `${selector} needs an explicit 44px target height`).toBeTruthy();
      expect(Number(match[1]), `${selector} target height`).toBeGreaterThanOrEqual(44);
    }
  });

  it("keeps the lead-priority badges at WCAG AA contrast", async () => {
    const css = await readFile("/css/aqar.css");
    const tokens = await brandTokens();
    for (const selector of [".badge-hot", ".badge-warm", ".badge-cold"]) {
      const background = resolveColor(declaration(css, selector, "background"), tokens);
      const foreground = resolveColor(declaration(css, selector, "color"), tokens);
      expect(background, `${selector} background`).toBeTruthy();
      expect(foreground, `${selector} color`).toBeTruthy();
      expect(
        contrastRatio(foreground, background),
        `${selector} contrast ratio`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("contains no emoji and no url() references", async () => {
    const body = await readFile("/css/aqar.css");
    expect(body).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u);
    expect(body).not.toContain("url(");
  });

  it("no longer serves the retired moss stylesheet", async () => {
    const res = await fetch(`${baseUrl}/css/home.css`);
    expect(res.status).toBe(404);
  });
});
