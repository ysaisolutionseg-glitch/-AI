// Brand resolution for chat prompts — the live demo introduced the assistant
// as "مساعد YS AI Solutions Demo" instead of the real-estate product brand
// (YS Aqar). Custom tenant brands must always be preserved.

import { describe, expect, it } from "vitest";
import { resolveChatBrandName } from "../lib/templates/index.js";
import { getTemplate } from "../lib/templates/index.js";

const realestate = getTemplate("realestate");
const clinic = getTemplate("clinic");

describe("resolveChatBrandName", () => {
  it("maps the vendor demo placeholder to the real-estate product brand", () => {
    expect(resolveChatBrandName({ name: "YS AI Solutions Demo" }, realestate)).toBe("YS Aqar");
    expect(resolveChatBrandName({ companyName: "YS AI Solutions Demo" }, realestate)).toBe("YS Aqar");
    expect(resolveChatBrandName({ companyName: "YS AI Solutions" }, realestate)).toBe("YS Aqar");
    expect(resolveChatBrandName({}, realestate)).toBe("YS Aqar");
    expect(resolveChatBrandName(null, realestate)).toBe("YS Aqar");
  });

  it("falls back to the template's own brand for other industries", () => {
    expect(resolveChatBrandName({ name: "YS AI Solutions Demo" }, clinic)).toBe("YS AI Solutions");
    expect(resolveChatBrandName({}, clinic)).toBe("YS AI Solutions");
  });

  it("keeps custom tenant brands verbatim", () => {
    expect(resolveChatBrandName({ name: "عيادات النور" }, realestate)).toBe("عيادات النور");
    expect(resolveChatBrandName({ companyName: "شركة التجريب" }, clinic)).toBe("شركة التجريب");
  });

  it("prefers config.companyName over the tenant name", () => {
    expect(
      resolveChatBrandName({ companyName: "كومباوند المستقبل", name: "YS AI Solutions Demo" }, realestate),
    ).toBe("كومباوند المستقبل");
  });
});
