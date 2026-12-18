import { describe, it, expect, beforeEach } from "vitest";
import { buildXlsx } from "./helpers/xlsx-fixture.js";
import { createTenant, resetMemoryStore } from "../lib/memory-store.js";
import {
  deleteKnowledgeFileForTenant,
  getKnowledgeFileForTenant,
  importKnowledgeFile,
  listKnowledgeFilesForTenant,
  previewKnowledgeFile,
  reindexKnowledgeFile,
  searchKnowledge,
} from "../lib/knowledge/service.js";
import { getUnitByExternalId } from "../lib/db-service.js";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function unitsWorkbook(rows) {
  return buildXlsx([
    ["اسم الوحدة", "السعر", "الموقع", "المساحة"],
    ...rows,
  ]);
}

function catalogWorkbook(rows) {
  return buildXlsx([
    ["اسم الوحدة", "النوع", "الغرض", "المساحة", "غرف النوم", "الحمامات", "التشطيب", "السعر", "الدفعة المقدمة %", "سنوات التقسيط", "دورية السداد", "دفعات الاستحقاق", "التوفر", "المشروع", "المفتاح"],
    ...rows,
  ]);
}

function importUnits({ tenantId = "demo", rows = [["شقة التجمع", 3000000, "التجمع الخامس", 120]], filename = "units.xlsx" } = {}) {
  return importKnowledgeFile({
    tenantId,
    buffer: unitsWorkbook(rows),
    filename,
    mimetype: XLSX_MIME,
  });
}

function importCatalog({ tenantId = "demo", rows = [], filename = "catalog.xlsx", dryRun = false } = {}) {
  return importKnowledgeFile({
    tenantId,
    buffer: catalogWorkbook(rows),
    filename,
    mimetype: XLSX_MIME,
    dryRun,
  });
}

async function expectRejected(promise, code) {
  await expect(promise).rejects.toMatchObject({ code });
}

beforeEach(() => {
  resetMemoryStore();
});

describe("importKnowledgeFile", () => {
  it("imports rows with detected columns and a preview", async () => {
    const result = await importUnits();

    expect(result.created).toBe(true);
    expect(result.updated).toBe(false);
    expect(result.mappingRequired).toBe(false);
    expect(result.file).toMatchObject({
      tenantId: "demo",
      name: "units.xlsx",
      fileType: "xlsx",
      rowCount: 1,
      errorCount: 0,
      status: "ready",
    });
    expect(result.file.columns).toEqual(["اسم الوحدة", "السعر", "الموقع", "المساحة"]);
    expect(result.file.mapping).toMatchObject({
      name: "اسم الوحدة",
      price: "السعر",
      location: "الموقع",
      area: "المساحة",
    });
    expect(result.preview).toEqual([
      { name: "شقة التجمع", price: "3000000", location: "التجمع الخامس", area: "120" },
    ]);
    expect(result.file).not.toHaveProperty("fileData");
  });

  it("keeps a raw row index that matches the spreadsheet", async () => {
    const result = await importUnits({
      rows: [
        ["شقة", 3000000, "التجمع", 120],
        ["", 8000000, "زايد", 200],
      ],
    });
    const preview = await previewKnowledgeFile({ tenantId: "demo", fileId: result.file.id });
    expect(preview.rows).toHaveLength(1);
    expect(result.errors).toEqual([{ row: 3, field: "name", message: expect.any(String) }]);
    expect(result.file.status).toBe("partial");
    expect(result.file.errorCount).toBe(1);
  });

  it("updates the same file when the identical upload is repeated", async () => {
    const first = await importUnits();
    const second = await importUnits();

    expect(second.created).toBe(false);
    expect(second.updated).toBe(true);
    expect(second.file.id).toBe(first.file.id);
    expect(await listKnowledgeFilesForTenant("demo")).toHaveLength(1);
    const preview = await previewKnowledgeFile({ tenantId: "demo", fileId: first.file.id });
    expect(preview.total).toBe(1);
  });

  it("does not duplicate rows when the identical upload is repeated", async () => {
    const first = await importUnits({
      rows: [
        ["شقة أ", 1, "التجمع", 100],
        ["شقة ب", 2, "زايد", 90],
      ],
    });
    await importUnits({
      rows: [
        ["شقة أ", 1, "التجمع", 100],
        ["شقة ب", 2, "زايد", 90],
      ],
    });

    const preview = await previewKnowledgeFile({ tenantId: "demo", fileId: first.file.id });
    expect(preview.total).toBe(2);
  });

  it("stores changed content as a separate file", async () => {
    const first = await importUnits({ rows: [["شقة أ", 1, "التجمع", 100]] });
    const changed = buildXlsx([
      ["اسم الوحدة", "السعر", "الموقع", "المساحة"],
      ["شقة ج", 3, "المعادي", 80],
    ]);
    const second = await importKnowledgeFile({
      tenantId: "demo",
      buffer: changed,
      filename: "units-v2.xlsx",
      mimetype: XLSX_MIME,
    });

    expect(second.file.id).not.toBe(first.file.id);
    expect(await listKnowledgeFilesForTenant("demo")).toHaveLength(2);
    const preview = await previewKnowledgeFile({ tenantId: "demo", fileId: second.file.id });
    expect(preview.rows[0]).toMatchObject({ name: "شقة ج", location: "المعادي" });
  });

  it("requires a mapping when no name column can be detected", async () => {
    const buffer = Buffer.from("price,location\n3000000,التجمع الخامس\n", "utf8");
    const result = await importKnowledgeFile({
      tenantId: "demo",
      buffer,
      filename: "prices.csv",
      mimetype: "text/csv",
    });

    expect(result.mappingRequired).toBe(true);
    expect(result.file).toBeNull();
    expect(result.columns).toEqual(["price", "location"]);
    expect(result.missing).toContain("name");
    expect(await listKnowledgeFilesForTenant("demo")).toHaveLength(0);
  });

  it("accepts an explicit mapping", async () => {
    const buffer = Buffer.from("العقار,التكلفة,المكان\nشقة,3000000,التجمع\n", "utf8");
    const result = await importKnowledgeFile({
      tenantId: "demo",
      buffer,
      filename: "manual.csv",
      mimetype: "text/csv",
      mapping: { name: "العقار", price: "التكلفة", location: "المكان" },
    });

    expect(result.mappingRequired).toBe(false);
    expect(result.preview[0]).toEqual({
      name: "شقة",
      price: "3000000",
      location: "التجمع",
    });
  });

  it("rejects unsupported files with a coded error", async () => {
    await expectRejected(
      importKnowledgeFile({
        tenantId: "demo",
        buffer: Buffer.from("legacy"),
        filename: "units.xls",
        mimetype: "application/vnd.ms-excel",
      }),
      "unsupported_type",
    );
  });

  it("rejects a header-only file", async () => {
    await expectRejected(
      importKnowledgeFile({
        tenantId: "demo",
        buffer: Buffer.from("name,price\n", "utf8"),
        filename: "empty.csv",
        mimetype: "text/csv",
      }),
      "empty_file",
    );
  });

  // --- Catalog v1: import mapping and dry-run ---

  it("maps catalog fields from CSV/Excel with AR/EN headers", async () => {
    const result = await importCatalog({
      rows: [
        ["شقة التجمع", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", '[{"amount":50000,"due_date":"2025-01-01"}]', "متاح", "كمبوند التجمع", "UNIT-001"],
      ],
    });

    expect(result.mappingRequired).toBe(false);
    expect(result.file.mapping).toMatchObject({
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
    });
    expect(result.preview[0]).toMatchObject({
      name: "شقة التجمع",
      property_type: "شقة",
      purpose: "سكني",
      area: "120",
      bedrooms: "3",
      bathrooms: "2",
      finishing: "نصف تشطيب",
      price: "3000000",
      down_payment_pct: "20",
      installment_years: "10",
      installment_freq: "شهري",
      maturity_payments: '[{"amount":50000,"due_date":"2025-01-01"}]',
      availability: "متاح",
      project: "كمبوند التجمع",
      external_id: "UNIT-001",
    });
  });

  it("dry-run returns per-row accepted/rejected with reasons and writes nothing", async () => {
    const result = await importCatalog({
      rows: [
        ["شقة التجمع", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
        ["", "فيلا", "سكني", "300", "5", "4", "تشطيب كامل", "8000000", "25", "15", "ربع سنوي", "[]", "متاح", "كمبوند زايد", "UNIT-002"],
        ["شقة الزمالك", "شقة", "سكني", "150", "4", "3", "تشطيب كامل", "5000000", "25", "15", "شهري", "[]", "محجوز", "كمبوند الزمالك"],
      ],
      dryRun: true,
    });

    expect(result.dryRun).toBe(true);
    expect(result.accepted).toHaveLength(2);
    expect(result.accepted[0]).toMatchObject({
      row: 2,
      external_id: "UNIT-001",
      name: "شقة التجمع",
      availability: "available",
    });
    expect(result.accepted[1]).toMatchObject({
      row: 4,
      name: "شقة الزمالك",
      availability: "reserved",
    });
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]).toMatchObject({
      row: 3,
      reason: expect.stringContaining("name"),
    });
    // Verify nothing was persisted
    const files = await listKnowledgeFilesForTenant("demo");
    expect(files).toHaveLength(0);
  });

  it("upserts by external_id (stable key from source) updates existing unit", async () => {
    const first = await importCatalog({
      rows: [
        ["شقة التجمع", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
      ],
    });

    // Re-import with same external_id but different data
    const second = await importCatalog({
      rows: [
        ["شقة التجمع محدثة", "شقة", "سكني", "130", "3", "2", "تشطيب كامل", "3500000", "20", "10", "شهري", "[]", "مباع", "كمبوند التجمع", "UNIT-001"],
      ],
    });

    // Should update the unit (same external_id)
    const unit = await getUnitByExternalId("demo", "UNIT-001");
    expect(unit.name).toBe("شقة التجمع محدثة");
    expect(unit.areaM2).toBe(130);
    expect(unit.availability).toBe("sold");
    expect(unit.price).toBe(3500000);
  });

  it("Arabic availability missing→reserved flip works with two imports", async () => {
    // First import: 2 units with Arabic availability "متاح"
    const first = await importCatalog({
      rows: [
        ["شقة أ", "شقة", "سكني", "100", "2", "1", "نصف تشطيب", "2000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
        ["شقة ب", "شقة", "سكني", "110", "2", "2", "نصف تشطيب", "2200000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-002"],
      ],
    });

    // Verify both are available
    let unit1 = await getUnitByExternalId("demo", "UNIT-001");
    let unit2 = await getUnitByExternalId("demo", "UNIT-002");
    expect(unit1.availability).toBe("available");
    expect(unit2.availability).toBe("available");

    // Second import: only UNIT-001 present, UNIT-002 missing
    await importCatalog({
      rows: [
        ["شقة أ محدثة", "شقة", "سكني", "105", "2", "1", "نصف تشطيب", "2100000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
      ],
    });

    // UNIT-001 should be updated, UNIT-002 should flip to reserved
    unit1 = await getUnitByExternalId("demo", "UNIT-001");
    unit2 = await getUnitByExternalId("demo", "UNIT-002");
    expect(unit1.availability).toBe("available");
    expect(unit1.areaM2).toBe(105);
    expect(unit2.availability).toBe("reserved"); // Flipped from available to reserved
  });

  it("knowledge_files gains last_synced_at and content_hash", async () => {
    const result = await importCatalog({
      rows: [
        ["شقة التجمع", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
      ],
    });

    expect(result.file.metadata).toBeDefined();
    expect(result.file.metadata.lastSyncedAt).toBeDefined();
    expect(result.file.metadata.contentHash).toBeDefined();
    // Verify they're also on the file object (from updateKnowledgeFileSyncInfo)
    const file = await getKnowledgeFileForTenant("demo", result.file.id);
    expect(file.metadata.lastSyncedAt).toBeDefined();
    expect(file.metadata.contentHash).toBeDefined();
  });
});

describe("tenant isolation", () => {
  it("keeps files and rows separate between tenants", async () => {
    createTenant({ id: "acme", name: "Acme", slug: "acme" });
    const demo = await importUnits();
    const acme = await importUnits({ tenantId: "acme", rows: [["فيلا زايد", 8000000, "الشيخ زايد", 300]] });

    expect(await listKnowledgeFilesForTenant("demo")).toHaveLength(1);
    expect(await listKnowledgeFilesForTenant("acme")).toHaveLength(1);
    await expectRejected(getKnowledgeFileForTenant("acme", demo.file.id), "not_found");
    await expectRejected(getKnowledgeFileForTenant("demo", acme.file.id), "not_found");
    await expectRejected(
      deleteKnowledgeFileForTenant("acme", demo.file.id),
      "not_found",
    );

    const demoPreview = await previewKnowledgeFile({ tenantId: "demo", fileId: demo.file.id });
    expect(demoPreview.rows[0].location).toBe("التجمع الخامس");
    expect(JSON.stringify(demoPreview)).not.toContain("الشيخ زايد");
  });

  it("returns search results only from the caller tenant", async () => {
    createTenant({ id: "acme", name: "Acme", slug: "acme" });
    await importUnits();
    await importUnits({ tenantId: "acme", rows: [["فيلا زايد", 8000000, "الشيخ زايد", 300]] });

    const demo = await searchKnowledge({ tenantId: "demo", query: "شقة في التجمع" });
    expect(demo.matched).toBe(true);
    expect(demo.results).toHaveLength(1);
    expect(demo.results[0].data.location).toBe("التجمع الخامس");
    expect(demo.results.every((row) => row.tenantId === "demo")).toBe(true);

    const acme = await searchKnowledge({ tenantId: "acme", query: "شقة في التجمع" });
    expect(acme.results).toHaveLength(0);
    expect(acme.matched).toBe(false);
  });
});

describe("deleteKnowledgeFileForTenant", () => {
  it("removes the file and its rows", async () => {
    const { file } = await importUnits();
    expect(await deleteKnowledgeFileForTenant("demo", file.id)).toEqual({ deleted: true });
    await expectRejected(getKnowledgeFileForTenant("demo", file.id), "not_found");
    await expectRejected(deleteKnowledgeFileForTenant("demo", file.id), "not_found");
  });
});

describe("reindexKnowledgeFile", () => {
  it("re-applies a mapping to the stored original bytes", async () => {
    const buffer = buildXlsx([
      ["Unit", "Cost (EGP)", "Town"],
      ["شقة التجمع", 3000000, "التجمع الخامس"],
    ]);
    const imported = await importKnowledgeFile({
      tenantId: "demo",
      buffer,
      filename: "unnamed-town.xlsx",
      mimetype: XLSX_MIME,
    });
    expect(imported.file.mapping).not.toHaveProperty("location");

    const result = await reindexKnowledgeFile({
      tenantId: "demo",
      fileId: imported.file.id,
      mapping: { name: "Unit", price: "Cost (EGP)", location: "Town" },
    });

    expect(result.reindexed).toBe(true);
    expect(result.file.mapping.location).toBe("Town");
    expect(result.preview[0]).toMatchObject({ name: "شقة التجمع", location: "التجمع الخامس" });
  });
});

describe("previewKnowledgeFile", () => {
  it("limits the preview and reports the total", async () => {
    const { file } = await importUnits({
      rows: [
        ["شقة 1", 1, "التجمع", 100],
        ["شقة 2", 2, "زايد", 110],
        ["شقة 3", 3, "المعادي", 120],
      ],
    });
    const preview = await previewKnowledgeFile({ tenantId: "demo", fileId: file.id, limit: 2 });
    expect(preview.rows).toHaveLength(2);
    expect(preview.total).toBe(3);
    expect(preview.rows[0]).toMatchObject({ name: "شقة 1" });
  });

  it("returns not_found for an unknown file", async () => {
    await expectRejected(
      previewKnowledgeFile({ tenantId: "demo", fileId: "00000000-0000-0000-0000-000000000000" }),
      "not_found",
    );
  });
});