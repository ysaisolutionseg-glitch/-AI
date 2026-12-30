import { describe, it, expect, afterEach, vi } from "vitest";
import { buildXlsx } from "./helpers/xlsx-fixture.js";
import {
  MAX_UPLOAD_BYTES,
  autoMapColumns,
  buildKnowledgeRows,
  computeChecksum,
  parseSpreadsheet,
  sanitizeFilename,
  validateUpload,
} from "../lib/knowledge/parse.js";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function xlsxBuffer(rows, options) {
  return buildXlsx(rows, options);
}

describe("sanitizeFilename", () => {
  it("strips directories from POSIX and Windows paths", () => {
    expect(sanitizeFilename("../../etc/passwd.xlsx")).toBe("passwd.xlsx");
    expect(sanitizeFilename("..\\..\\windows\\evil.csv")).toBe("evil.csv");
  });

  it("removes control characters and keeps a readable name", () => {
    expect(sanitizeFilename("  تقرير\u0000 الوحدات .xlsx ")).toBe("تقرير الوحدات .xlsx");
    expect(sanitizeFilename("...hidden.csv")).toBe("hidden.csv");
    expect(sanitizeFilename("")).toBe("upload");
  });
});

describe("validateUpload", () => {
  it("accepts a real xlsx buffer", () => {
    const buffer = xlsxBuffer([["name"], ["شقة"]]);
    expect(validateUpload({ buffer, filename: "units.xlsx", mimetype: XLSX_MIME })).toEqual({
      ok: true,
      kind: "xlsx",
    });
  });

  it("accepts csv with common text mime types", () => {
    const buffer = Buffer.from("name,price\nشقة,3000000", "utf8");
    expect(validateUpload({ buffer, filename: "units.csv", mimetype: "text/csv" })).toEqual({
      ok: true,
      kind: "csv",
    });
    expect(
      validateUpload({ buffer, filename: "units.csv", mimetype: "application/vnd.ms-excel" }),
    ).toEqual({ ok: true, kind: "csv" });
  });

  it("rejects legacy and macro-enabled Excel extensions", () => {
    const buffer = xlsxBuffer([["name"], ["شقة"]]);
    for (const filename of ["units.xls", "units.xlsm", "units.xlsb"]) {
      const result = validateUpload({ buffer, filename, mimetype: XLSX_MIME });
      expect(result.ok).toBe(false);
      expect(result.error.code).toBe("unsupported_type");
    }
  });

  it("rejects unsupported mime types", () => {
    const buffer = xlsxBuffer([["name"], ["شقة"]]);
    const result = validateUpload({ buffer, filename: "units.xlsx", mimetype: "application/pdf" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("unsupported_type");
  });

  it("rejects an xlsx extension whose content is not a zip", () => {
    const buffer = Buffer.from("name,price\nشقة,3000000", "utf8");
    const result = validateUpload({ buffer, filename: "units.xlsx", mimetype: XLSX_MIME });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("invalid_content");
  });

  it("rejects a legacy xls file renamed to csv by its OLE magic", () => {
    const buffer = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    const result = validateUpload({ buffer, filename: "units.csv", mimetype: "text/csv" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("invalid_content");
  });

  it("rejects a workbook that contains a VBA project", () => {
    const buffer = xlsxBuffer([["name"], ["شقة"]], { vba: true });
    const result = validateUpload({ buffer, filename: "units.xlsx", mimetype: XLSX_MIME });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("macro_not_allowed");
  });

  it("rejects a file larger than the limit before reading it", () => {
    const buffer = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x61);
    const result = validateUpload({ buffer, filename: "units.csv", mimetype: "text/csv" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("too_large");
  });

  it("rejects an empty upload", () => {
    const result = validateUpload({ buffer: Buffer.alloc(0), filename: "units.csv", mimetype: "text/csv" });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("empty_file");
  });
});

describe("parseSpreadsheet", () => {
  it("parses xlsx cells into headers and string rows", async () => {
    const buffer = xlsxBuffer([
      ["اسم الوحدة", "السعر", "الموقع"],
      ["شقة التجمع", 3000000, "التجمع الخامس"],
      ["فيلا زايد", 8000000, "الشيخ زايد"],
    ]);
    const parsed = await parseSpreadsheet({ buffer, kind: "xlsx" });
    expect(parsed.headers).toEqual(["اسم الوحدة", "السعر", "الموقع"]);
    expect(parsed.rows).toEqual([
      ["شقة التجمع", "3000000", "التجمع الخامس"],
      ["فيلا زايد", "8000000", "الشيخ زايد"],
    ]);
    expect(parsed.sheetName).toBe("Sheet1");
    expect(parsed.truncated).toBe(false);
  });

  it("returns the cached value of a formula cell without evaluating it", async () => {
    const buffer = xlsxBuffer([
      ["name", "price"],
      ["شقة", { formula: "1000000*3", value: 3000000 }],
    ]);
    const parsed = await parseSpreadsheet({ buffer, kind: "xlsx" });
    expect(parsed.rows[0][1]).toBe("3000000");
  });

  it("parses quoted csv fields, embedded commas, escaped quotes and CRLF", async () => {
    const csv = 'name,price,location\r\n"شقة, كبيرة",3000000,"التجمع الخامس"\r\n"فيلا ""فاخرة""",8000000,"الشيخ زايد"\r\n';
    const parsed = await parseSpreadsheet({ buffer: Buffer.from(csv, "utf8"), kind: "csv" });
    expect(parsed.headers).toEqual(["name", "price", "location"]);
    expect(parsed.rows).toEqual([
      ["شقة, كبيرة", "3000000", "التجمع الخامس"],
      ['فيلا "فاخرة"', "8000000", "الشيخ زايد"],
    ]);
  });

  it("strips a UTF-8 BOM and detects a semicolon delimiter", async () => {
    const csv = "\uFEFFname;price;location\nشقة;3000000;التجمع الخامس\n";
    const parsed = await parseSpreadsheet({ buffer: Buffer.from(csv, "utf8"), kind: "csv" });
    expect(parsed.headers).toEqual(["name", "price", "location"]);
    expect(parsed.rows).toEqual([["شقة", "3000000", "التجمع الخامس"]]);
  });

  it("truncates rows beyond the maximum and reports it", async () => {
    const buffer = xlsxBuffer([
      ["name"],
      ["a"],
      ["b"],
      ["c"],
    ]);
    const parsed = await parseSpreadsheet({ buffer, kind: "xlsx", maxRows: 2 });
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.truncated).toBe(true);
  });

  it("throws a coded error for a header-only sheet", async () => {
    const buffer = xlsxBuffer([["name", "price"]]);
    await expect(parseSpreadsheet({ buffer, kind: "xlsx" })).rejects.toMatchObject({
      code: "empty_file",
    });
  });
});

describe("autoMapColumns", () => {
  it("maps English headers with case, spaces and units", () => {
    const result = autoMapColumns(["Unit Name", "Price (EGP)", "Location", "Area (sqm)", "Bedrooms"]);
    expect(result.mapping).toMatchObject({
      name: "Unit Name",
      price: "Price (EGP)",
      location: "Location",
      area: "Area (sqm)",
      bedrooms: "Bedrooms",
    });
    expect(result.missing).toEqual([]);
  });

  it("maps Arabic headers", () => {
    const result = autoMapColumns(["اسم الوحدة", "السعر", "الموقع", "المساحة", "عدد الغرف"]);
    expect(result.mapping).toMatchObject({
      name: "اسم الوحدة",
      price: "السعر",
      location: "الموقع",
      area: "المساحة",
      bedrooms: "عدد الغرف",
    });
  });

  it("reports the required name column when it is absent", () => {
    const result = autoMapColumns(["price", "location"]);
    expect(result.mapping).not.toHaveProperty("name");
    expect(result.missing).toContain("name");
  });

  it("keeps the original header order in columns", () => {
    const result = autoMapColumns(["Location", "Unit"]);
    expect(result.columns).toEqual(["Location", "Unit"]);
  });

  // --- Catalog v1: new field mappings ---

  it("maps property_type aliases (AR/EN)", () => {
    const result = autoMapColumns(["النوع", "type", "property type"]);
    expect(result.mapping.property_type).toBeDefined();
  });

  it("maps purpose aliases (AR/EN)", () => {
    const result = autoMapColumns(["الغرض", "purpose", "usage"]);
    expect(result.mapping.purpose).toBeDefined();
  });

  it("maps area_m2 aliases (AR/EN)", () => {
    const result = autoMapColumns(["المساحة", "area", "المساحة م2", "Area (sqm)"]);
    expect(result.mapping.area).toBeDefined();
  });

  it("maps bedrooms aliases (AR/EN)", () => {
    const result = autoMapColumns(["غرف النوم", "bedrooms", "غرف", "Beds"]);
    expect(result.mapping.bedrooms).toBeDefined();
  });

  it("maps bathrooms aliases (AR/EN)", () => {
    const result = autoMapColumns(["الحمامات", "bathrooms", "Baths"]);
    expect(result.mapping.bathrooms).toBeDefined();
  });

  it("maps finishing aliases (AR/EN)", () => {
    const result = autoMapColumns(["التشطيب", "finishing"]);
    expect(result.mapping.finishing).toBeDefined();
  });

  it("maps price aliases (AR/EN)", () => {
    const result = autoMapColumns(["السعر", "price", "السعر بالجنيه", "Price (EGP)"]);
    expect(result.mapping.price).toBeDefined();
  });

  it("maps down_payment_pct aliases (AR/EN)", () => {
    const result = autoMapColumns(["الدفعة المقدمة %", "down payment %", "Down Payment %"]);
    expect(result.mapping.down_payment_pct).toBeDefined();
  });

  it("maps installment_years aliases (AR/EN)", () => {
    const result = autoMapColumns(["سنوات التقسيط", "installment years", "Installment Years"]);
    expect(result.mapping.installment_years).toBeDefined();
  });

  it("maps installment_freq aliases (AR/EN)", () => {
    const result = autoMapColumns(["دورية السداد", "installment frequency", "Installment Frequency"]);
    expect(result.mapping.installment_freq).toBeDefined();
  });

  it("maps maturity_payments aliases (AR/EN)", () => {
    const result = autoMapColumns(["دفعات الاستحقاق", "maturity payments", "Maturity Payments"]);
    expect(result.mapping.maturity_payments).toBeDefined();
  });

  it("maps availability aliases (AR/EN)", () => {
    const result = autoMapColumns(["التوفر", "availability", "الحالة", "Status"]);
    expect(result.mapping.availability).toBeDefined();
  });

  it("maps project aliases (AR/EN)", () => {
    const result = autoMapColumns(["المشروع", "project", "compound", "Project Name"]);
    expect(result.mapping.project).toBeDefined();
  });

  it("maps external_id aliases (AR/EN)", () => {
    const result = autoMapColumns(["المفتاح", "external_id", "id", "External ID"]);
    expect(result.mapping.external_id).toBeDefined();
  });
});

describe("buildKnowledgeRows", () => {
  const headers = ["اسم الوحدة", "السعر", "الموقع"];
  const mapping = { name: "اسم الوحدة", price: "السعر", location: "الموقع" };

  it("builds canonical row data and a searchable text", () => {
    const result = buildKnowledgeRows({
      headers,
      rows: [["شقة التجمع", "3000000", "التجمع الخامس"]],
      mapping,
    });
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].rowIndex).toBe(2);
    expect(result.rows[0].data).toEqual({
      name: "شقة التجمع",
      price: "3000000",
      location: "التجمع الخامس",
    });
    expect(result.rows[0].searchText).toContain("التجمع الخامس");
  });

  it("skips rows without the required name and reports the row number", () => {
    const result = buildKnowledgeRows({
      headers,
      rows: [
        ["شقة", "3000000", "التجمع"],
        ["", "8000000", "زايد"],
      ],
      mapping,
    });
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toEqual([{ row: 3, field: "name", message: expect.any(String) }]);
  });

  it("reports a missing name column without throwing", () => {
    const result = buildKnowledgeRows({
      headers: ["price"],
      rows: [["3000000"]],
      mapping: { price: "price" },
    });
    expect(result.rows).toEqual([]);
    expect(result.errors[0]).toMatchObject({ row: 1, field: "name" });
  });

  it("ignores blank rows", () => {
    const result = buildKnowledgeRows({
      headers,
      rows: [["", "", ""], ["شقة", "3000000", "التجمع"]],
      mapping,
    });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].rowIndex).toBe(3);
    expect(result.errors).toEqual([]);
  });

  // --- Catalog v1: new field handling ---

  it("includes catalog fields in data when mapped", () => {
    const catHeaders = ["اسم الوحدة", "النوع", "الغرض", "المساحة", "غرف النوم", "الحمامات", "التشطيب", "السعر", "الدفعة المقدمة %", "سنوات التقسيط", "دورية السداد", "دفعات الاستحقاق", "التوفر", "المشروع", "المفتاح"];
    const catMapping = {
      name: "اسم الوحدة",
      property_type: "النوع",
      purpose: "الغرض",
      area: "المساحة",
      bedrooms: "غرف النوم",
      bathrooms: "الحمامات",
      finishing: "التشطيب",
      price: "السعر",
      down_payment_pct: "الدفعة المقدمة %",
      installment_years: "سنوات التقسيط",
      installment_freq: "دورية السداد",
      maturity_payments: "دفعات الاستحقاق",
      availability: "التوفر",
      project: "المشروع",
      external_id: "المفتاح",
    };
    const result = buildKnowledgeRows({
      headers: catHeaders,
      rows: [["شقة التجمع", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", '[{"amount":50000,"due_date":"2025-01-01"}]', "متاح", "كمبوند التجمع", "UNIT-001"]],
      mapping: catMapping,
    });
    expect(result.rows).toHaveLength(1);
    const data = result.rows[0].data;
    expect(data.property_type).toBe("شقة");
    expect(data.purpose).toBe("سكني");
    expect(data.area).toBe("120");
    expect(data.bedrooms).toBe("3");
    expect(data.bathrooms).toBe("2");
    expect(data.finishing).toBe("نصف تشطيب");
    expect(data.price).toBe("3000000");
    expect(data.down_payment_pct).toBe("20");
    expect(data.installment_years).toBe("10");
    expect(data.installment_freq).toBe("شهري");
    expect(data.maturity_payments).toBe('[{"amount":50000,"due_date":"2025-01-01"}]');
    expect(data.availability).toBe("متاح");
    expect(data.project).toBe("كمبوند التجمع");
    expect(data.external_id).toBe("UNIT-001");
  });
});

describe("computeChecksum", () => {
  it("returns a stable sha256 hex digest", () => {
    const buffer = Buffer.from("same bytes", "utf8");
    const first = computeChecksum(buffer);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(computeChecksum(Buffer.from("same bytes", "utf8"))).toBe(first);
    expect(computeChecksum(Buffer.from("other bytes", "utf8"))).not.toBe(first);
  });
});

describe("MAX_UPLOAD_BYTES — env-resolved single source of truth", () => {
  const originalEnv = process.env.MAX_UPLOAD_BYTES;

  afterEach(() => {
    // Restore the environment so no test leaks MAX_UPLOAD_BYTES pollution.
    if (originalEnv === undefined) {
      delete process.env.MAX_UPLOAD_BYTES;
    } else {
      process.env.MAX_UPLOAD_BYTES = originalEnv;
    }
    vi.resetModules();
  });

  async function loadParseModule() {
    vi.resetModules();
    return import("../lib/knowledge/parse.js");
  }

  it("defaults to 4 MiB when the env is unset", async () => {
    delete process.env.MAX_UPLOAD_BYTES;
    const mod = await loadParseModule();
    expect(mod.MAX_UPLOAD_BYTES).toBe(4 * 1024 * 1024);
    expect(mod.resolveMaxUploadBytes()).toBe(4 * 1024 * 1024);
  });

  it("uses a valid positive env override", async () => {
    process.env.MAX_UPLOAD_BYTES = String(8 * 1024 * 1024);
    const mod = await loadParseModule();
    expect(mod.MAX_UPLOAD_BYTES).toBe(8 * 1024 * 1024);
    expect(mod.resolveMaxUploadBytes()).toBe(8 * 1024 * 1024);
  });

  it("falls back to 4 MiB for invalid env values (abc / 0 / -1)", async () => {
    for (const value of ["abc", "0", "-1"]) {
      process.env.MAX_UPLOAD_BYTES = value;
      const mod = await loadParseModule();
      expect(mod.MAX_UPLOAD_BYTES).toBe(4 * 1024 * 1024);
      expect(mod.resolveMaxUploadBytes()).toBe(4 * 1024 * 1024);
    }
  });

  it("leaves no env pollution behind", () => {
    expect(process.env.MAX_UPLOAD_BYTES).toBe(originalEnv);
  });
});