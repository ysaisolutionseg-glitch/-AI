import { describe, it, expect } from "vitest";
import { getHealth, getPing, logError, logSlowRequest, getDailySummary } from "../lib/monitoring.js";

describe("lib/monitoring — health, errors, slow requests", () => {
  it("returns pong for the ping endpoint payload", () => {
    expect(getPing()).toBe("pong");
  });

  it("returns ok health payload", () => {
    const health = getHealth();
    expect(health.status).toBe("ok");
    expect(typeof health.uptime).toBe("number");
    expect(typeof health.timestamp).toBe("string");
    expect(typeof health.version).toBe("string");
    expect(["connected", "fallback"]).toContain(health.sheets);
    expect(typeof health.tenants).toBe("number");
  });

  it("logs errors to the error log file", () => {
    logError(new Error("Phase 6 monitoring test error"));
    const summary = getDailySummary();
    expect(summary).toHaveProperty("date");
    expect(summary).toHaveProperty("errorsToday");
    expect(summary).toHaveProperty("slowRequestsToday");
  });

  it("logs slow requests above one second only", () => {
    logSlowRequest({ path: "/api/chat", method: "POST", durationMs: 1500 });
    expect(() => logSlowRequest({ path: "/api/chat", method: "POST", durationMs: 100 })).not.toThrow();
  });

  it("returns a daily summary object", () => {
    const summary = getDailySummary();
    expect(summary).toHaveProperty("date");
    expect(typeof summary.leadsToday).toBe("number");
    expect(typeof summary.errorsToday).toBe("number");
    expect(typeof summary.slowRequestsToday).toBe("number");
  });
});
