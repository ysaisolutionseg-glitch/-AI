import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb, createTenant } from "./helpers/mock-db.js";
import { buildXlsx } from "./helpers/xlsx-fixture.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function workbook(rows) {
  return buildXlsx([["اسم الوحدة", "السعر", "الموقع"], ...rows]);
}

async function request(path, { method = "GET", body, auth = true } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

async function upload(buffer, filename, type, fields = {}, { auth = true } = {}) {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type }), filename);
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  const response = await fetch(`${baseUrl}/api/knowledge/upload`, {
    method: "POST",
    headers: auth ? { Cookie: cookie } : {},
    body: form,
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

beforeEach(() => {
  resetMockDb();
});

describe("knowledge API authentication", () => {
  it("requires an admin session for every route", async () => {
    const list = await request("/api/knowledge/files", { auth: false });
    expect(list.response.status).toBe(401);

    const uploaded = await upload(workbook([["شقة", 1, "التجمع"]]), "units.xlsx", XLSX_MIME, {}, { auth: false });
    expect(uploaded.response.status).toBe(401);
  });
});

describe("POST /api/knowledge/upload", () => {
  it("imports an xlsx file and exposes its rows", async () => {
    const { response, json } = await upload(
      workbook([["شقة التجمع", 3000000, "التجمع الخامس"]]),
      "units.xlsx",
      XLSX_MIME,
    );

    expect(response.status).toBe(201);
    expect(json.created).toBe(true);
    expect(json.file).toMatchObject({ name: "units.xlsx", rowCount: 1, status: "ready" });
    expect(json.preview).toEqual([
      { name: "شقة التجمع", price: "3000000", location: "التجمع الخامس" },
    ]);

    const list = await request("/api/knowledge/files");
    expect(list.response.status).toBe(200);
    expect(list.json.files).toHaveLength(1);

    const preview = await request(`/api/knowledge/files/${json.file.id}/preview`);
    expect(preview.response.status).toBe(200);
    expect(preview.json.total).toBe(1);
    expect(preview.json.rows[0].location).toBe("التجمع الخامس");
  });

  it("returns 200 and updates the same file on an identical upload", async () => {
    const buffer = workbook([["شقة", 3000000, "التجمع"]]);
    const first = await upload(buffer, "units.xlsx", XLSX_MIME);
    const second = await upload(buffer, "units.xlsx", XLSX_MIME);

    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(200);
    expect(second.json.updated).toBe(true);
    expect(second.json.file.id).toBe(first.json.file.id);
  });

  it("rejects a missing file", async () => {
    const response = await fetch(`${baseUrl}/api/knowledge/upload`, {
      method: "POST",
      headers: { Cookie: cookie },
      body: new FormData(),
    });
    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.error.code).toBe("FILE_REQUIRED");
  });

  it("rejects an unsupported file type with 415", async () => {
    const { response, json } = await upload(Buffer.from("not a pdf"), "units.doc", "application/msword");
    expect(response.status).toBe(415);
    expect(json.error.code).toBe("UNSUPPORTED_TYPE");
  });

  it("rejects a file over the size limit with 413", async () => {
    const buffer = Buffer.alloc(10 * 1024 * 1024 + 1, 0x61);
    const { response, json } = await upload(buffer, "big.csv", "text/csv");
    expect(response.status).toBe(413);
    expect(json.error.code).toBe("TOO_LARGE");
  });

  it("asks for a mapping when the name column is unknown", async () => {
    const csv = Buffer.from("price,location\n3000000,التجمع\n", "utf8");
    const { response, json } = await upload(csv, "prices.csv", "text/csv");

    expect(response.status).toBe(422);
    expect(json.error.code).toBe("MAPPING_REQUIRED");
    expect(json.columns).toEqual(["price", "location"]);
    expect(json.missing).toContain("name");
    const list = await request("/api/knowledge/files");
    expect(list.json.files).toHaveLength(0);
  });

  it("imports with an explicit mapping sent as JSON text", async () => {
    const csv = Buffer.from("العقار,التكلفة,المكان\nشقة,3000000,التجمع\n", "utf8");
    const { response, json } = await upload(csv, "manual.csv", "text/csv", {
      mapping: { name: "العقار", price: "التكلفة", location: "المكان" },
    });

    expect(response.status).toBe(201);
    expect(json.preview[0]).toEqual({ name: "شقة", price: "3000000", location: "التجمع" });
  });

  it("rejects an invalid mapping payload", async () => {
    const csv = Buffer.from("name,price\nشقة,3000000\n", "utf8");
    const { response, json } = await upload(csv, "units.csv", "text/csv", { mapping: "{not-json" });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("INVALID_MAPPING");
  });
});

describe("tenant scoping", () => {
  it("never returns another tenant's files", async () => {
    await createTenant({ id: "acme", name: "Acme", slug: "acme" });
    const demo = await upload(workbook([["شقة", 3000000, "التجمع"]]), "demo.xlsx", XLSX_MIME);
    await upload(workbook([["فيلا", 8000000, "زايد"]]), "acme.xlsx", XLSX_MIME, { tenantId: "acme" });

    const demoList = await request("/api/knowledge/files?tenantId=demo");
    expect(demoList.json.files.map((file) => file.name)).toEqual(["demo.xlsx"]);

    const acmeDetail = await request(`/api/knowledge/files/${demo.json.file.id}?tenantId=acme`);
    expect(acmeDetail.response.status).toBe(404);
    expect(acmeDetail.json.error.code).toBe("NOT_FOUND");

    const acmeDelete = await request(`/api/knowledge/files/${demo.json.file.id}?tenantId=acme`, {
      method: "DELETE",
    });
    expect(acmeDelete.response.status).toBe(404);
  });

  it("rejects an unknown tenant", async () => {
    const { response, json } = await request("/api/knowledge/files?tenantId=missing");
    expect(response.status).toBe(404);
    expect(json.error.code).toBe("TENANT_NOT_FOUND");
  });
});

describe("file management", () => {
  it("deletes a file and returns 404 afterwards", async () => {
    const uploaded = await upload(workbook([["شقة", 3000000, "التجمع"]]), "units.xlsx", XLSX_MIME);
    const id = uploaded.json.file.id;

    const deleted = await request(`/api/knowledge/files/${id}`, { method: "DELETE" });
    expect(deleted.response.status).toBe(200);
    expect(deleted.json).toEqual({ deleted: true });

    const after = await request(`/api/knowledge/files/${id}`);
    expect(after.response.status).toBe(404);
  });

  it("re-indexes a stored file with a different mapping", async () => {
    const buffer = buildXlsx([
      ["Unit", "Cost (EGP)", "Town"],
      ["شقة", 3000000, "التجمع"],
    ]);
    const uploaded = await upload(buffer, "ambiguous.xlsx", XLSX_MIME);
    expect(uploaded.response.status).toBe(201);

    const { response, json } = await request(
      `/api/knowledge/files/${uploaded.json.file.id}/reindex`,
      { method: "POST", body: { mapping: { name: "Unit", price: "Cost (EGP)", location: "Town" } } },
    );
    expect(response.status).toBe(200);
    expect(json.reindexed).toBe(true);
    expect(json.file.mapping.location).toBe("Town");
    expect(json.preview[0].location).toBe("التجمع");
  });
});
