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
      return { ok: true, json: async () => ({ updates: { updatedRows: 1, updatedRange: "Leads!A2:N2" } }) };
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
let getLeads;
let updateLeadRow;
let sheetIdFor;
let resetTokenCache;

beforeAll(async () => {
  installFetchMock();
  ({ saveLead, getLeads, updateLeadRow, sheetIdFor, __resetTokenCache: resetTokenCache } = await import("../lib/sheets.js"));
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

  it("appends with valueInputOption=RAW", async () => {
    await saveLead({ ...baseLead });
    const appendCall = calls.find((c) => c.url.includes(":append"));
    expect(appendCall).toBeTruthy();
    expect(appendCall.url).toContain("valueInputOption=RAW");
  });

  it("updates rows with valueInputOption=RAW", async () => {
    const baseFetch = global.fetch;
    global.fetch = vi.fn(async (url, init = {}) => {
      const href = String(url);
      if (href.includes("/values/Leads!A2:N2") && init.method === "PUT") {
        calls.push({ url: href, init });
        return { ok: true, json: async () => ({}) };
      }
      if (href.includes("/values/Leads!A2:N2")) {
        return {
          ok: true,
          json: async () => ({
            values: [["ts", "Ahmed", "شقة", "سكني", "3000000", "التجمع", "01008920677", 65, "Hot", "New Lead", "chat", "", "", ""]],
          }),
        };
      }
      return baseFetch(url, init);
    });
    await updateLeadRow(2, { status: "Contacted" });
    const put = calls.find((c) => c.init.method === "PUT");
    expect(put).toBeTruthy();
    expect(put.url).toContain("valueInputOption=RAW");
    const row = JSON.parse(put.init.body).values[0];
    expect(row[9]).toBe("Contacted");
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

  it("writes values verbatim with RAW (leading zeros, formulas, ISO timestamps)", async () => {
    await saveLead({
      ...baseLead,
      name: '=HYPERLINK("http://evil","x")',
      phone: "01008920677",
    });
    const appendCall = calls.find((c) => c.url.includes(":append"));
    const row = JSON.parse(appendCall.init.body).values[0];
    expect(row[0]).toMatch(/^\d{4}-\d{2}-\d{2}T/); // ISO timestamp preserved
    expect(row[1]).toBe('=HYPERLINK("http://evil","x")'); // RAW stores text, not a formula
    expect(row[6]).toBe("01008920677"); // leading zero preserved
    expect(row[7]).toBe(90); // numeric scores stay numeric
  });

  it("returns the actual appended row from the API response", async () => {
    const baseFetch = global.fetch;
    global.fetch = vi.fn(async (url, init = {}) => {
      if (String(url).includes(":append")) {
        calls.push({ url: String(url), init });
        return { ok: true, json: async () => ({ updates: { updatedRows: 1, updatedRange: "Leads!A7:N7" } }) };
      }
      return baseFetch(url, init);
    });
    const result = await saveLead({ ...baseLead });
    expect(result.row).toBe(7);
  });

  it("keeps the real sheet row number when blank rows are present", async () => {
    const baseFetch = global.fetch;
    global.fetch = vi.fn(async (url, init = {}) => {
      if (String(url).includes("/values/Leads!A2:N")) {
        return {
          ok: true,
          json: async () => ({
            values: [
              ["2026-01-01T00:00:00.000Z", "A"],
              [],
              ["2026-01-02T00:00:00.000Z", "B"],
            ],
          }),
        };
      }
      return baseFetch(url, init);
    });
    const { leads } = await getLeads();
    const byName = Object.fromEntries(leads.map((lead) => [lead.Name, lead.rowNumber]));
    expect(byName.A).toBe(2);
    expect(byName.B).toBe(4);
  });

  it("generates an int32-safe sheet id", () => {
    const id = sheetIdFor("Leads");
    expect(Number.isInteger(id)).toBe(true);
    expect(id).toBeGreaterThan(0);
    expect(id).toBeLessThanOrEqual(2147483647);
  });

  it("caches the access token instead of requesting it on every call", async () => {
    await saveLead({ ...baseLead });
    const tokenCallsAfterFirst = calls.filter((c) => c.url.includes("oauth2.googleapis.com/token")).length;
    expect(tokenCallsAfterFirst).toBe(1);
    await saveLead({ ...baseLead, name: "Sara" });
    const tokenCallsAfterSecond = calls.filter((c) => c.url.includes("oauth2.googleapis.com/token")).length;
    expect(tokenCallsAfterSecond).toBe(1);
  });
});
