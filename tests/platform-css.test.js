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

describe("YS Dalil platform CSS", () => {
  it("serves the owner-approved midnight enterprise tokens", async () => {
    const res = await fetch(`${baseUrl}/css/platform.css`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("text/css");
    const body = await res.text();
    for (const declaration of [
      "--dalil-midnight: #061525",
      "--dalil-navy: #0a2038",
      "--dalil-teal: #00dcc8",
      "--dalil-cyan: #27bdf5",
      "--dalil-white: #f4f8fc",
    ]) {
      expect(body).toContain(declaration);
    }
    expect(body).not.toContain("--dalil-cedar");
    expect(body).not.toContain("--dalil-sand");
    expect(body).toContain('font-family: "Manrope", "Inter"');
    expect(body).toContain('font-family: "IBM Plex Sans Arabic"');
  });

  it("has responsive navigation and a scalable independent hero logo", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    expect(body).toMatch(/\.hero-logo\s*\{[^}]*position:\s*absolute/s);
    expect(body).toMatch(/\.hero-logo\s*\{[^}]*inset-inline-end:/s);
    expect(body).toMatch(/\.hero-media\s*\{[^}]*position:\s*absolute/s);
    expect(body).toContain("scaleX(-1)");
    expect(body).toMatch(/@media\s*\(max-width:\s*1024px\)/);
    expect(body).toMatch(/@media\s*\(max-width:\s*767px\)/);
    expect(body).toMatch(/\.menu-toggle\s*\{[^}]*display:\s*none/s);
    expect(body).toMatch(/#menu-toggle\[aria-expanded="true"\]/);
  });

  it("rebuilds the mobile hero around the approved mockup composition", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    const start = body.indexOf("@media (max-width: 767px)");
    expect(start).toBeGreaterThan(-1);
    const end = body.indexOf("@media (max-width: 380px)", start);
    const mobile = body.slice(start, end > -1 ? end : body.length);
    // vivid city backdrop with a legibility scrim
    expect(mobile).toMatch(/\.hero-media\s*\{[^}]*opacity:\s*0\.9/);
    // geometric D floats over the podium on the inline-end side
    expect(mobile).toMatch(/\.hero-logo\s*\{[^}]*inset-block-start:\s*\d+%/);
    expect(mobile).toMatch(/\.hero-logo\s*\{[^}]*inset-inline-end:/);
    // start-aligned overlay copy beside the logo
    expect(mobile).toMatch(/\.hero-copy\s*\{[^}]*text-align:\s*start/);
    expect(mobile).toMatch(/\.hero-description\s*\{[^}]*max-width:\s*\d+%/);
    expect(mobile).toMatch(/\.hero-ctas\s*\{[^}]*flex-direction:\s*column/);
    // glass features card in the mockup's two-by-two grid
    expect(mobile).toMatch(/\.hero-features\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(mobile).toMatch(/\.hero-features\s*\{[^}]*backdrop-filter/);
    // scroll cue and login pill visible like the mockup
    expect(mobile).toMatch(/\.scroll-cue\s*\{[^}]*display:\s*inline-flex/);
    expect(mobile).toMatch(/\.login-link\s*\{[^}]*display:\s*inline-flex/);
  });

  it("scopes the no-JS mobile nav fallback so scripts keep control of the menu", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    // without JS the header hover/focus fallback must still reveal the nav
    expect(body).toMatch(/\.no-js\s+\.nav-inner:hover\s+\.nav-links/);
    expect(body).toMatch(/\.no-js\s+\.nav-inner:focus-within\s+\.nav-links/);
    // with JS running the same fallback must not open the menu on every header tap
    expect(body).not.toMatch(/(?<!\.no-js\s)\.nav-inner:hover\s+\.nav-links/);
    expect(body).not.toMatch(/(?<!\.no-js\s)\.nav-inner:focus-within\s+\.nav-links/);
  });

  it("keeps every header control reachable on a 320px screen", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    const start = body.indexOf("@media (max-width: 380px)");
    expect(start).toBeGreaterThan(-1);
    const end = body.indexOf("@media (prefers-reduced-motion", start);
    const small = body.slice(start, end > -1 ? end : body.length);
    // the wordmark yields to the logo alone so login, language, and menu never clip
    expect(small).toMatch(/\.brand-copy\s*\{\s*display:\s*none/);
  });

  it("preserves accessible interaction, overflow guards, and reduced motion", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    expect(body).toContain("@media (prefers-reduced-motion: reduce)");
    expect(body).toContain(":focus-visible");
    expect(body).toMatch(/overflow-x:\s*clip/);
    expect(body).toMatch(/min-height:\s*44px/);
    expect(body).toMatch(/\.hero-shade\s*\{[^}]*linear-gradient/s);
    expect(body).toContain("animation:");
  });

  it("contains no emoji, external assets, or image URLs in CSS", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    expect(body).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u);
    expect(body).not.toContain("url(");
    expect(body).not.toContain("http://");
    expect(body).not.toContain("https://");
  });

  it("gives product cards their own accent contract and a circle badge", async () => {
    const body = await (await fetch(`${baseUrl}/css/platform.css`)).text();
    expect(body).toMatch(/\.product-card--featured\s*\{[^}]*--product-accent:\s*#ffb020/);
    expect(body).toMatch(/\.product-card--featured\s*\{[^}]*--product-accent-strong:\s*#f07d19/);
    expect(body).toMatch(/\.product-card--featured\s*\{[^}]*--product-accent-tint:/);
    expect(body).toMatch(/\.product-card--featured\s*\{[^}]*--product-accent-glow:/);
    expect(body).toMatch(/\.product-badge\s*\{[^}]*width:\s*84px[^}]*height:\s*84px[^}]*border-radius:\s*50%/s);
  });
});
