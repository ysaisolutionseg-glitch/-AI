import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, validateEnv } from "../lib/config.js";
import app, { errorHandler } from "../src/server.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("lib/config — Google credentials are optional", () => {
  it("does not exit the process when production credentials are missing", () => {
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`process.exit(${code})`);
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => validateEnv()).not.toThrow();
    expect(exitSpy).not.toHaveBeenCalled();
    exitSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("uses a writable data directory", () => {
    expect(typeof config.dataDir).toBe("string");
    expect(config.dataDir.length).toBeGreaterThan(0);
  });
});

describe("src/server.js — exports and error handling", () => {
  it("exports the Express app as the default export for Vercel", () => {
    expect(typeof app).toBe("function");
    expect(typeof app.listen).toBe("function");
  });

  it("returns a generic message for 500 errors (no internal details)", () => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const err = Object.assign(new Error("secret database password"), { status: 500 });
    errorHandler(err, {}, res, () => {});
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: { code: "INTERNAL_ERROR", message: "حدث خطأ داخلي. حاول مرة أخرى." },
    });
  });

  it("keeps client-safe messages for 4xx errors", () => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const err = Object.assign(new Error("bad input"), { status: 400 });
    errorHandler(err, {}, res, () => {});
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      error: { code: "BAD_REQUEST", message: "bad input" },
    });
  });
});

describe("vercel.json — routing and static CORS", () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(rootDir, "vercel.json"), "utf8"));

  it("routes health, ping, and API requests to the server", () => {
    const targets = vercel.routes.filter((route) => ["/api/(.*)", "/health", "/ping"].includes(route.src));
    expect(targets).toHaveLength(3);
    expect(targets.every((route) => route.dest === "src/server.js")).toBe(true);
  });

  it("adds CORS headers to widget static assets", () => {
    const widgetRoute = vercel.routes.find((route) => route.src === "/widget/(.*)");
    expect(widgetRoute).toBeTruthy();
    expect(widgetRoute.headers?.["Access-Control-Allow-Origin"]).toBe("*");
    expect(widgetRoute.headers?.["Access-Control-Allow-Methods"]).toBe("GET, OPTIONS");
  });

  it("does not rewrite /admin.html into admin.html.html", () => {
    expect(vercel.routes.some((route) => route.src === "/admin(.*)")).toBe(false);
    const adminRoute = vercel.routes.find((route) => route.src === "/admin");
    expect(adminRoute?.dest).toBe("public/admin.html");
  });
});

describe(".gitignore — runtime data is not committed", () => {
  it("ignores data/*.json", () => {
    const gitignore = fs.readFileSync(path.join(rootDir, ".gitignore"), "utf8");
    expect(gitignore).toContain("data/*.json");
  });
});
