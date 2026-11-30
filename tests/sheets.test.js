import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import crypto from "node:crypto";

// Generate a real RSA key so JWT signing succeeds; store it the way Vercel/.env
// does — with literal "\n" sequences instead of real newlines.
const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
const privateKeyEnv = String(privateKeyPem).replace(/\n/g, "\\n");

process.env.GOOGLE_SERVICE_ACCOUNT_CLIENT_EMAIL = "svc@ys.test";
process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = privateKeyEnv;
process.env.GOOGLE_SHEETS_ID = "sheet-123";

let calls = [];

function installFetchMock() {
  calls = [];
  global.fetch = vi.fn(async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, init });
    if (href.includes("oauth2.googleapis.com/token")) {
      return { ok: true, json: async () => ({ access_token: "token-abc", expires_in: 3600 }) };
    }
    if (href.includes(":append")) {
      return { ok: true, json: async () => ({ updates: { updatedRows: 1 } }) };
    }
    if (href.includes("/values/")) {
      return { ok: true, json: async () => ({ values: [["h"]] }) };
    }
    return {
      ok: true,
      json: async () => ({
        spreadsheetId: "sheet-123",
        sheets: [{ properties: { title: "Leads" } }, { properties: { title: "Conversations" } }],
      }),
    };
  });
}

let saveLead;
let resetTokenCache;

beforeAll(async () => {
  installFetchMock();
  ({ saveLead, __resetTokenCache: resetTokenCache } = await import("../lib/sheets.js"));
});

beforeEach(() => {
  resetTokenCache();
  installFetchMock();
});

function decodeJwtPayload(assertion) {
  return JSON.parse(Buffer.from(assertion.split(".")[1], "base64url").toString("utf8"));
}

const baseLead = {
  name: "Ahmed",
  propertyType: "شقة",
  purpose: "سكني",
  budget: { ready: true, min: 3000000, max: 3000000, amount: 3000000 },
  location: "التجمع الخامس",
  phone: "01008920677",
  score: 90,
  classification: "Hot",
  status: "New Lead",
  source: "chat",
};

describe("lib/sheets — Google Sheets integration fixes", () => {
  it("uses the OAuth token endpoint as the JWT audience", async () => {
    await saveLead({ ...baseLead });
    const tokenCall = calls.find((c) => c.url.includes("oauth2.googleapis.com/token"));
    expect(tokenCall).toBeTruthy();
    const body = JSON.parse(tokenCall.init.body);
    const payload = decodeJwtPayload(body.assertion);
    expect(payload.aud).toBe("https://oauth2.googleapis.com/token");
  });

  it("never produces a doubled /v4/v4/ URL", async () => {
    await saveLead({ ...baseLead });
    const sheetCalls = calls.filter((c) => c.url.includes("sheets.googleapis.com"));
    expect(sheetCalls.length).toBeGreaterThan(0);
    expect(sheetCalls.every((c) => !c.url.includes("/v4/v4/"))).toBe(true);
    expect(sheetCalls.some((c) => c.url.includes("/v4/spreadsheets/"))).toBe(true);
  });

  it("appends with valueInputOption=USER_ENTERED", async () => {
    await saveLead({ ...baseLead });
    const appendCall = calls.find((c) => c.url.includes(":append"));
    expect(appendCall).toBeTruthy();
    expect(appendCall.url).toContain("valueInputOption=USER_ENTERED");
  });

  it("writes camelCase lead fields into the correct sheet columns (no nulls)", async () => {
    await saveLead({ ...baseLead });
    const appendCall = calls.find((c) => c.url.includes(":append"));
    const row = JSON.parse(appendCall.init.body).values[0];
    expect(row[0]).toBeTruthy(); // Timestamp
    expect(row[1]).toBe("Ahmed"); // Name
    expect(row[2]).toBe("شقة"); // PropertyType
    expect(row[3]).toBe("سكني"); // Purpose
    expect(String(row[4])).toBe("3000000"); // Budget (formatted)
    expect(row[5]).toBe("التجمع الخامس"); // Location
    expect(row[6]).toBe("01008920677"); // Phone
    expect(row[7]).toBe(90); // Score
    expect(row[8]).toBe("Hot"); // Classification
    expect(row[9]).toBe("New Lead"); // Status
    expect(row[10]).toBe("chat"); // Source
    expect(row.every((value) => value !== undefined && value !== null)).toBe(true);
  });

  it("caches the access token instead of requesting it on every call", async () => {
    await saveLead({ ...baseLead });
    const tokenCallsAfterFirst = calls.filter((c) => c.url.includes("oauth2.googleapis.com/token")).length;
    expect(tokenCallsAfterFirst).toBe(1);
    await saveLead({ ...baseLead, name: "Sara" });
    const tokenCallsAfterSecond = calls.filter((c) => c.url.includes("oauth2.googleapis.com/token")).length;
    expect(tokenCallsAfterSecond).toBe(1);
  });

  it("neutralizes spreadsheet formulas in written cells", async () => {
    await saveLead({
      ...baseLead,
      name: '=HYPERLINK("http://evil","x")',
      phone: "+201008920677",
    });
    const appendCall = calls.find((c) => c.url.includes(":append"));
    const row = JSON.parse(appendCall.init.body).values[0];
    expect(row[1]).toBe(`'=HYPERLINK("http://evil","x")`);
    expect(row[6]).toBe("'+201008920677");
    expect(row[7]).toBe(90); // numeric scores stay numeric
  });
});
