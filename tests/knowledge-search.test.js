import { describe, it, expect, beforeEach } from "vitest";
import { createTenant, resetMemoryStore } from "../lib/memory-store.js";
import { importKnowledgeFile } from "../lib/knowledge/service.js";
import { searchUnits } from "../lib/catalog/search.js";
import { buildXlsx } from "./helpers/xlsx-fixture.js";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function catalogWorkbook(rows) {
  return buildXlsx([
    ["اسم الوحدة", "النوع", "الغرض", "المساحة", "غرف النوم", "الحمامات", "التشطيب", "السعر", "الدفعة المقدمة %", "سنوات التقسيط", "دورية السداد", "دفعات الاستحقاق", "التوفر", "المشروع", "المفتاح"],
    ...rows,
  ]);
}

function importCatalog({ tenantId = "demo", rows = [], filename = "catalog.xlsx" } = {}) {
  return importKnowledgeFile({
    tenantId,
    buffer: catalogWorkbook(rows),
    filename,
    mimetype: XLSX_MIME,
  });
}

beforeEach(() => {
  resetMemoryStore();
});

describe("searchUnits — structured filters (catalog v1)", () => {
  it("filters by tenantId", async () => {
    createTenant({ id: "acme", name: "Acme", slug: "acme" });
    await importCatalog({
      rows: [["شقة التجمع", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"]],
    });
    await importCatalog({
      tenantId: "acme",
      rows: [["فيلا زايد", "فيلا", "سكني", "300", "5", "4", "تشطيب كامل", "8000000", "25", "15", "ربع سنوي", "[]", "متاح", "كمبوند زايد", "UNIT-002"]],
    });

    const demo = await searchUnits({ tenantId: "demo" });
    expect(demo.total).toBe(1);
    expect(demo.units[0].name).toBe("شقة التجمع");

    const acme = await searchUnits({ tenantId: "acme" });
    expect(acme.total).toBe(1);
    expect(acme.units[0].name).toBe("فيلا زايد");
  });

  it("filters by propertyType (النوع)", async () => {
    await importCatalog({
      rows: [
        ["شقة التجمع", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
        ["فيلا زايد", "فيلا", "سكني", "300", "5", "4", "تشطيب كامل", "8000000", "25", "15", "ربع سنوي", "[]", "متاح", "كمبوند زايد", "UNIT-002"],
        ["مكتب المعادي", "مكتب", "تجاري", "80", "0", "1", "تشطيب كامل", "1500000", "30", "5", "شهري", "[]", "متاح", "كمبوند المعادي", "UNIT-003"],
      ],
    });

    const apartments = await searchUnits({ tenantId: "demo", propertyType: "شقة" });
    expect(apartments.total).toBe(1);
    expect(apartments.units[0].propertyType).toBe("شقة");

    const villas = await searchUnits({ tenantId: "demo", propertyType: "فيلا" });
    expect(villas.total).toBe(1);
    expect(villas.units[0].propertyType).toBe("فيلا");
  });

  it("filters by purpose (الغرض)", async () => {
    await importCatalog({
      rows: [
        ["شقة سكنية", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند أ", "UNIT-001"],
        ["مكتب تجاري", "مكتب", "تجاري", "80", "0", "1", "تشطيب كامل", "1500000", "30", "5", "شهري", "[]", "متاح", "كمبوند ب", "UNIT-002"],
      ],
    });

    const residential = await searchUnits({ tenantId: "demo", purpose: "سكني" });
    expect(residential.total).toBe(1);
    expect(residential.units[0].purpose).toBe("سكني");

    const commercial = await searchUnits({ tenantId: "demo", purpose: "تجاري" });
    expect(commercial.total).toBe(1);
    expect(commercial.units[0].purpose).toBe("تجاري");
  });

  it("filters by price range (minPrice/maxPrice)", async () => {
    await importCatalog({
      rows: [
        ["شقة رخيصة", "شقة", "سكني", "80", "2", "1", "نصف تشطيب", "1500000", "20", "10", "شهري", "[]", "متاح", "كمبوند أ", "UNIT-001"],
        ["شقة متوسطة", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند ب", "UNIT-002"],
        ["شقة غالية", "شقة", "سكني", "200", "4", "3", "تشطيب كامل", "6000000", "25", "15", "شهري", "[]", "متاح", "كمبوند ج", "UNIT-003"],
      ],
    });

    const cheap = await searchUnits({ tenantId: "demo", maxPrice: 2000000 });
    expect(cheap.total).toBe(1);
    expect(cheap.units[0].name).toBe("شقة رخيصة");

    const mid = await searchUnits({ tenantId: "demo", minPrice: 2000000, maxPrice: 4000000 });
    expect(mid.total).toBe(1);
    expect(mid.units[0].name).toBe("شقة متوسطة");

    const expensive = await searchUnits({ tenantId: "demo", minPrice: 5000000 });
    expect(expensive.total).toBe(1);
    expect(expensive.units[0].name).toBe("شقة غالية");
  });

  it("filters by area range (minArea/maxArea)", async () => {
    await importCatalog({
      rows: [
        ["شقة صغيرة", "شقة", "سكني", "80", "2", "1", "نصف تشطيب", "1500000", "20", "10", "شهري", "[]", "متاح", "كمبوند أ", "UNIT-001"],
        ["شقة متوسطة", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند ب", "UNIT-002"],
        ["شقة كبيرة", "شقة", "سكني", "200", "4", "3", "تشطيب كامل", "6000000", "25", "15", "شهري", "[]", "متاح", "كمبوند ج", "UNIT-003"],
      ],
    });

    const small = await searchUnits({ tenantId: "demo", maxArea: 100 });
    expect(small.total).toBe(1);
    expect(small.units[0].name).toBe("شقة صغيرة");

    const large = await searchUnits({ tenantId: "demo", minArea: 150 });
    expect(large.total).toBe(1);
    expect(large.units[0].name).toBe("شقة كبيرة");
  });

  it("filters by bedrooms", async () => {
    await importCatalog({
      rows: [
        ["غرفة واحدة", "شقة", "سكني", "60", "1", "1", "نصف تشطيب", "1000000", "20", "10", "شهري", "[]", "متاح", "كمبوند أ", "UNIT-001"],
        ["غرفتين", "شقة", "سكني", "90", "2", "1", "نصف تشطيب", "1500000", "20", "10", "شهري", "[]", "متاح", "كمبوند ب", "UNIT-002"],
        ["ثلاث غرف", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند ج", "UNIT-003"],
      ],
    });

    const oneBed = await searchUnits({ tenantId: "demo", bedrooms: 1 });
    expect(oneBed.total).toBe(1);
    expect(oneBed.units[0].bedrooms).toBe(1);

    const twoBed = await searchUnits({ tenantId: "demo", bedrooms: 2 });
    expect(twoBed.total).toBe(1);
    expect(twoBed.units[0].bedrooms).toBe(2);
  });

  it("filters by bathrooms", async () => {
    await importCatalog({
      rows: [
        ["حمام واحد", "شقة", "سكني", "60", "2", "1", "نصف تشطيب", "1000000", "20", "10", "شهري", "[]", "متاح", "كمبوند أ", "UNIT-001"],
        ["حمامين", "شقة", "سكني", "90", "2", "2", "نصف تشطيب", "1500000", "20", "10", "شهري", "[]", "متاح", "كمبوند ب", "UNIT-002"],
      ],
    });

    const oneBath = await searchUnits({ tenantId: "demo", bathrooms: 1 });
    expect(oneBath.total).toBe(1);
    expect(oneBath.units[0].bathrooms).toBe(1);

    const twoBath = await searchUnits({ tenantId: "demo", bathrooms: 2 });
    expect(twoBath.total).toBe(1);
    expect(twoBath.units[0].bathrooms).toBe(2);
  });

  it("filters by availability (التوفر) - uses canonicalized values", async () => {
    await importCatalog({
      rows: [
        ["شقة متاحة", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند أ", "UNIT-001"],
        ["شقة محجوزة", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "محجوز", "كمبوند أ", "UNIT-002"],
        ["شقة مباعة", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "مباع", "كمبوند أ", "UNIT-003"],
      ],
    });

    // Search uses canonicalized availability values (available, reserved, sold)
    const available = await searchUnits({ tenantId: "demo", availability: "available" });
    expect(available.total).toBe(1);
    expect(available.units[0].availability).toBe("available");

    const reserved = await searchUnits({ tenantId: "demo", availability: "reserved" });
    expect(reserved.total).toBe(1);
    expect(reserved.units[0].availability).toBe("reserved");

    const sold = await searchUnits({ tenantId: "demo", availability: "sold" });
    expect(sold.total).toBe(1);
    expect(sold.units[0].availability).toBe("sold");
  });

  it("filters by projectId (المشروع)", async () => {
    await importCatalog({
      rows: [
        ["شقة التجمع", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
        ["فيلا زايد", "فيلا", "سكني", "300", "5", "4", "تشطيب كامل", "8000000", "25", "15", "ربع سنوي", "[]", "متاح", "كمبوند زايد", "UNIT-002"],
      ],
    });

    // Get project IDs first
    const talaat = await searchUnits({ tenantId: "demo", propertyType: "شقة" });
    const projectId = talaat.units[0].projectId;

    const results = await searchUnits({ tenantId: "demo", projectId });
    expect(results.total).toBe(1);
    expect(results.units[0].name).toBe("شقة التجمع");
  });

  it("filters by location text (Arabic text search via trigram/tsvector)", async () => {
    await importCatalog({
      rows: [
        ["شقة التجمع الخامس", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
        ["شقة الشيخ زايد", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند زايد", "UNIT-002"],
        ["شقة المعادي", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند المعادي", "UNIT-003"],
      ],
    });

    const results = await searchUnits({ tenantId: "demo", locationText: "التجمع" });
    expect(results.total).toBe(1);
    expect(results.units[0].name).toContain("التجمع");
  });

  it("supports multiple filters combined", async () => {
    await importCatalog({
      rows: [
        ["شقة التجمع 1", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
        ["شقة التجمع 2", "شقة", "سكني", "140", "3", "2", "تشطيب كامل", "3500000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-002"],
        ["فيلا التجمع", "فيلا", "سكني", "300", "5", "4", "تشطيب كامل", "8000000", "25", "15", "ربع سنوي", "[]", "متاح", "كمبوند التجمع", "UNIT-003"],
        ["شقة زايد", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند زايد", "UNIT-004"],
      ],
    });

    // Filter by propertyType AND locationText
    const results = await searchUnits({ 
      tenantId: "demo", 
      propertyType: "شقة", 
      locationText: "التجمع" 
    });
    expect(results.total).toBe(2);
    expect(results.units.every(u => u.propertyType === "شقة")).toBe(true);
  });

  it("returns matching units with pagination (limit/offset)", async () => {
    const rows = Array.from({ length: 25 }, (_, i) => [
      `شقة ${i + 1}`, "شقة", "سكني", "100", "2", "1", "نصف تشطيب", "2000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", `UNIT-${String(i + 1).padStart(3, '0')}`
    ]);
    await importCatalog({ rows });

    const page1 = await searchUnits({ tenantId: "demo", limit: 10, offset: 0 });
    expect(page1.units.length).toBe(10);
    expect(page1.total).toBe(25);

    const page2 = await searchUnits({ tenantId: "demo", limit: 10, offset: 10 });
    expect(page2.units.length).toBe(10);

    const page3 = await searchUnits({ tenantId: "demo", limit: 10, offset: 20 });
    expect(page3.units.length).toBe(5);
  });
});