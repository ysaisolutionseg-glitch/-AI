import { describe, it, expect, beforeEach } from "vitest";
import { createTenant, resetMemoryStore } from "../lib/memory-store.js";
import { importKnowledgeFile } from "../lib/knowledge/service.js";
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

describe("catalog tools", () => {
  describe("paymentCalc", () => {
    // This will be implemented in lib/catalog/tools.js
    // For now, these tests document the expected behavior

    it("calculates monthly payment using Egyptian annuity formula", async () => {
      // price = 3,000,000 EGP
      // downPaymentPct = 20%
      // years = 10
      // frequency = monthly (12 payments/year)
      // annualRate = 18% (typical Egyptian mortgage)
      // monthlyRate = 0.18/12 = 0.015
      // months = 10 * 12 = 120
      // financed = 3,000,000 * (1 - 20/100) = 2,400,000
      // monthly = 2,400,000 * 0.015 / (1 - (1.015)^-120)
      // monthly ≈ 2,400,000 * 0.015 / (1 - 0.167) ≈ 2,400,000 * 0.01802 ≈ 43,248
      // downPayment = 600,000
      // total = monthly * 120 ≈ 5,189,760

      // This test will pass once paymentCalc is implemented
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 3000000,
        downPaymentPct: 20,
        years: 10,
        frequency: "monthly",
        maturityPayments: [],
      });

      expect(result).toHaveProperty("monthly");
      expect(result).toHaveProperty("total");
      expect(result).toHaveProperty("financed");
      expect(result).toHaveProperty("downPayment");
      expect(result.financed).toBe(2400000);
      expect(result.downPayment).toBe(600000);
      expect(result.monthly).toBeGreaterThan(0);
      expect(result.total).toBeGreaterThan(result.financed);
    });

    it("includes maturity payments in total only", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 3000000,
        downPaymentPct: 20,
        years: 10,
        frequency: "monthly",
        maturityPayments: [
          { amount: 100000, due_date: "2025-01-01" },
          { amount: 50000, due_date: "2030-01-01" },
        ],
      });

      const maturityTotal = 100000 + 50000;
      expect(result.total).toBeCloseTo(result.monthly * 120 + maturityTotal, 0);
      expect(result.financed).toBe(2400000); // Maturity payments don't affect financed amount
    });

    it("handles quarterly frequency", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 3000000,
        downPaymentPct: 20,
        years: 10,
        frequency: "quarterly",
        maturityPayments: [],
      });

      // quarterly: 4 payments/year, 40 total periods
      // quarterlyRate = 0.18/4 = 0.045
      // periods = 40
      expect(result).toHaveProperty("monthly");
      expect(result).toHaveProperty("total");
    });

    it("handles semi-annual frequency", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 3000000,
        downPaymentPct: 20,
        years: 10,
        frequency: "semi-annual",
        maturityPayments: [],
      });

      // semi-annual: 2 payments/year, 20 total periods
      // semiAnnualRate = 0.18/2 = 0.09
      // periods = 20
      expect(result).toHaveProperty("monthly");
      expect(result).toHaveProperty("total");
    });

    it("handles annual frequency", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 3000000,
        downPaymentPct: 20,
        years: 10,
        frequency: "annual",
        maturityPayments: [],
      });

      // annual: 1 payment/year, 10 total periods
      // annualRate = 0.18
      // periods = 10
      expect(result).toHaveProperty("monthly");
      expect(result).toHaveProperty("total");
    });

    it("returns numbers only, never prose", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 3000000,
        downPaymentPct: 20,
        years: 10,
        frequency: "monthly",
        maturityPayments: [],
      });

      expect(typeof result.monthly).toBe("number");
      expect(typeof result.total).toBe("number");
      expect(typeof result.financed).toBe("number");
      expect(typeof result.downPayment).toBe("number");
      expect(Object.keys(result)).toEqual(["monthly", "total", "financed", "downPayment"]);
    });

    it("throws on invalid inputs", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      expect(() => paymentCalc({
        price: -1000,
        downPaymentPct: 20,
        years: 10,
        frequency: "monthly",
        maturityPayments: [],
      })).toThrow();

      expect(() => paymentCalc({
        price: 3000000,
        downPaymentPct: 150,
        years: 10,
        frequency: "monthly",
        maturityPayments: [],
      })).toThrow();
    });
  });

  describe("compareUnits", () => {
    // This will be implemented in lib/catalog/tools.js
    // For now, these tests document the expected behavior

    it("returns structured side-by-side comparison with deltas", async () => {
      await importCatalog({
        rows: [
          ["شقة أ", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
          ["شقة ب", "شقة", "سكني", "140", "3", "2", "تشطيب كامل", "3500000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-002"],
        ],
      });

      const { compareUnits } = await import("../lib/catalog/tools.js");
      
      const result = await compareUnits({
        unitIds: ["UNIT-001", "UNIT-002"],
        tenantId: "demo",
      });

      expect(result).toHaveProperty("units");
      expect(result.units).toHaveLength(2);
      expect(result).toHaveProperty("deltas");
      
      // Check structure
      expect(result.units[0]).toHaveProperty("external_id", "UNIT-001");
      expect(result.units[1]).toHaveProperty("external_id", "UNIT-002");
      
      // Check deltas
      expect(result.deltas).toHaveProperty("area_m2");
      expect(result.deltas).toHaveProperty("price");
      expect(result.deltas).toHaveProperty("bedrooms");
      expect(result.deltas).toHaveProperty("bathrooms");
      expect(typeof result.deltas.area_m2).toBe("number");
      expect(typeof result.deltas.price).toBe("number");
    });

    it("calculates correct deltas (unit2 - unit1)", async () => {
      await importCatalog({
        rows: [
          ["شقة صغيرة", "شقة", "سكني", "100", "2", "1", "نصف تشطيب", "2000000", "20", "10", "شهري", "[]", "متاح", "كمبوند أ", "UNIT-SMALL"],
          ["شقة كبيرة", "شقة", "سكني", "150", "3", "2", "تشطيب كامل", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند ب", "UNIT-LARGE"],
        ],
      });

      const { compareUnits } = await import("../lib/catalog/tools.js");
      
      const result = await compareUnits({
        unitIds: ["UNIT-SMALL", "UNIT-LARGE"],
        tenantId: "demo",
      });

      // Deltas should be unit2 - unit1
      expect(result.deltas.area_m2).toBe(50); // 150 - 100
      expect(result.deltas.price).toBe(1000000); // 3000000 - 2000000
      expect(result.deltas.bedrooms).toBe(1); // 3 - 2
      expect(result.deltas.bathrooms).toBe(1); // 2 - 1
    });

    it("handles missing units gracefully", async () => {
      const { compareUnits } = await import("../lib/catalog/tools.js");
      
      const result = await compareUnits({
        unitIds: ["NONEXISTENT"],
        tenantId: "demo",
      });

      expect(result.units).toHaveLength(0);
      expect(result.deltas).toEqual({});
    });

    it("returns numbers only for numeric deltas, never prose", async () => {
      await importCatalog({
        rows: [
          ["شقة أ", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-001"],
          ["شقة ب", "شقة", "سكني", "140", "3", "2", "تشطيب كامل", "3500000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-002"],
        ],
      });

      const { compareUnits } = await import("../lib/catalog/tools.js");
      
      const result = await compareUnits({
        unitIds: ["UNIT-001", "UNIT-002"],
        tenantId: "demo",
      });

      // Numeric delta values should be numbers
      const numericDeltas = ["area_m2", "price", "bedrooms", "bathrooms", "down_payment_pct", "installment_years"];
      for (const key of numericDeltas) {
        if (result.deltas[key] !== undefined) {
          expect(typeof result.deltas[key]).toBe("number");
        }
      }
    });
  });
});