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

    it("calculates monthly payment using Egyptian annuity formula (verified to the cent)", async () => {
      // price = 1,000,000 EGP, downPaymentPct = 20%, years = 7, annualRate = 18%
      // financed = 800,000
      // monthlyRate = 0.015, months = 84
      // monthly = 800000 * 0.015 / (1 - 1.015^-84) = 16814.27
      // total = 16814.27 * 84 = 1412398.71
      // downPayment = 200000

      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 1000000,
        downPaymentPct: 20,
        years: 7,
        frequency: "monthly",
        maturityPayments: [],
      });

      expect(result.financed).toBe(800000);
      expect(result.downPayment).toBe(200000);
      expect(result.monthly).toBe(16814.27);
      expect(result.total).toBe(1412398.71);
    });

    it("includes maturity payments in total only (verified to the cent)", async () => {
      // Using same base as above: price=1,000,000, down=20%, years=7, monthly
      // base monthly = 16814.27, base total = 1412398.71
      // maturity payments = 100000 + 50000 = 150000
      // expected total = 1412398.71 + 150000 = 1562398.71
      // financed unchanged at 800000

      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 1000000,
        downPaymentPct: 20,
        years: 7,
        frequency: "monthly",
        maturityPayments: [
          { amount: 100000, due_date: "2025-01-01" },
          { amount: 50000, due_date: "2030-01-01" },
        ],
      });

      expect(result.monthly).toBe(16814.27); // Monthly unchanged
      expect(result.financed).toBe(800000); // Financed unchanged
      expect(result.total).toBe(1562398.71); // Base total + maturity
    });

    it("handles quarterly frequency (verified to the cent)", async () => {
      // price = 1,000,000, down=20%, years=7, quarterly
      // quarterlyPayment = 50816.64, quarterlyTotal = 1422866.03
      // monthly equivalent = 50816.64 * 4 / 12 = 16938.88

      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 1000000,
        downPaymentPct: 20,
        years: 7,
        frequency: "quarterly",
        maturityPayments: [],
      });

      expect(result.financed).toBe(800000);
      expect(result.downPayment).toBe(200000);
      expect(result.monthly).toBe(16938.88); // Monthly equivalent
      expect(result.total).toBe(1422866.03);
    });

    it("handles semi-annual frequency (verified to the cent)", async () => {
      // price = 1,000,000, down=20%, years=7, semi-annual
      // semiPayment = 102746.54, semiTotal = 1438451.54
      // monthly equivalent = 102746.54 * 2 / 12 = 17124.42

      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 1000000,
        downPaymentPct: 20,
        years: 7,
        frequency: "semi-annual",
        maturityPayments: [],
      });

      expect(result.financed).toBe(800000);
      expect(result.downPayment).toBe(200000);
      expect(result.monthly).toBe(17124.42); // Monthly equivalent
      expect(result.total).toBe(1438451.54);
    });

    it("handles annual frequency (verified to the cent)", async () => {
      // price = 1,000,000, down=20%, years=7, annual
      // annualPayment = 209889.60, annualTotal = 1469227.20
      // monthly equivalent = 209889.60 * 1 / 12 = 17490.80

      const { paymentCalc } = await import("../lib/catalog/tools.js");
      
      const result = paymentCalc({
        price: 1000000,
        downPaymentPct: 20,
        years: 7,
        frequency: "annual",
        maturityPayments: [],
      });

      expect(result.financed).toBe(800000);
      expect(result.downPayment).toBe(200000);
      expect(result.monthly).toBe(17490.80); // Monthly equivalent
      expect(result.total).toBe(1469227.20);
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
      expect(typeof result.annualRate).toBe("number");
      // annualRate is now returned so replies can state the assumed rate
      // transparently instead of hiding the 18% inside the formula.
      expect(Object.keys(result)).toEqual(["monthly", "total", "financed", "downPayment", "annualRate"]);
    });

    it("defaults annualRate to 0.18 (backward compatible)", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");

      const result = paymentCalc({
        price: 1000000,
        downPaymentPct: 20,
        years: 7,
        frequency: "monthly",
      });

      expect(result.annualRate).toBe(0.18);
      // Verified annuity values unchanged: the default rate math is untouched.
      expect(result.monthly).toBe(16814.27);
      expect(result.total).toBe(1412398.71);
    });

    it("computes exact zero-interest division for developer 0% plans (annualRate: 0)", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");

      // price = 1,000,000, downPaymentPct = 20 → financed = 800,000
      // years = 7 monthly → 84 periods; 0% → 800000 / 84 = 9523.8095… → 9523.81
      // total uses the unrounded period payment: (800000/84) × 84 = 800,000.
      const result = paymentCalc({
        price: 1000000,
        downPaymentPct: 20,
        years: 7,
        frequency: "monthly",
        annualRate: 0,
      });

      expect(result.annualRate).toBe(0);
      expect(result.monthly).toBe(9523.81);
      expect(result.total).toBe(800000);
      expect(result.financed).toBe(800000);
      expect(result.downPayment).toBe(200000);
    });

    it("throws on an invalid annualRate", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      const base = { price: 1000000, downPaymentPct: 20, years: 7, frequency: "monthly" };

      expect(() => paymentCalc({ ...base, annualRate: NaN })).toThrow();
      expect(() => paymentCalc({ ...base, annualRate: Infinity })).toThrow();
      expect(() => paymentCalc({ ...base, annualRate: -0.05 })).toThrow();
      expect(() => paymentCalc({ ...base, annualRate: "0.18" })).toThrow();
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

    it("throws on NaN and Infinity inputs", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      const base = { frequency: "monthly", maturityPayments: [] };

      expect(() => paymentCalc({ ...base, price: NaN, downPaymentPct: 20, years: 10 })).toThrow();
      expect(() => paymentCalc({ ...base, price: Infinity, downPaymentPct: 20, years: 10 })).toThrow();
      expect(() => paymentCalc({ ...base, price: 1000000, downPaymentPct: NaN, years: 10 })).toThrow();
      expect(() => paymentCalc({ ...base, price: 1000000, downPaymentPct: Infinity, years: 10 })).toThrow();
      expect(() => paymentCalc({ ...base, price: 1000000, downPaymentPct: 20, years: NaN })).toThrow();
      expect(() => paymentCalc({ ...base, price: 1000000, downPaymentPct: 20, years: Infinity })).toThrow();
    });

    it("throws on non-finite or negative maturity payment amounts", async () => {
      const { paymentCalc } = await import("../lib/catalog/tools.js");
      const base = { price: 1000000, downPaymentPct: 20, years: 7, frequency: "monthly" };

      expect(() => paymentCalc({ ...base, maturityPayments: [{ amount: NaN }] })).toThrow();
      expect(() => paymentCalc({ ...base, maturityPayments: [{ amount: Infinity }] })).toThrow();
      expect(() => paymentCalc({ ...base, maturityPayments: [{ amount: -1 }] })).toThrow();
      expect(() => paymentCalc({ ...base, maturityPayments: [{ amount: "100000" }] })).toThrow();

      // Zero and positive finite amounts stay valid.
      expect(() => paymentCalc({ ...base, maturityPayments: [{ amount: 0 }] })).not.toThrow();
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

    it("orders the comparison by the requested unitIds so the delta base is deterministic", async () => {
      await importCatalog({
        rows: [
          ["شقة صغيرة", "شقة", "سكني", "100", "2", "1", "نصف تشطيب", "2000000", "20", "10", "شهري", "[]", "متاح", "كمبوند أ", "UNIT-A"],
          ["شقة كبيرة", "شقة", "سكني", "150", "3", "2", "تشطيب كامل", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند أ", "UNIT-B"],
        ],
      });

      const { compareUnits } = await import("../lib/catalog/tools.js");

      // Requested order differs from alphabetical order: rows follow the
      // request, so the delta base is the first requested unit.
      const result = await compareUnits({
        unitIds: ["UNIT-B", "UNIT-A"],
        tenantId: "demo",
      });

      expect(result.units.map((u) => u.external_id)).toEqual(["UNIT-B", "UNIT-A"]);
      // Base row is UNIT-B (150 m², 3,000,000 EGP).
      expect(result.deltas.area_m2).toBe(-50); // 100 - 150
      expect(result.deltas.price).toBe(-1000000); // 2000000 - 3000000
    });

    it("returns units ordered by external_id regardless of import order", async () => {
      await importCatalog({
        rows: [
          ["شقة ب", "شقة", "سكني", "140", "3", "2", "تشطيب كامل", "3500000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-B"],
          ["شقة أ", "شقة", "سكني", "120", "3", "2", "نصف تشطيب", "3000000", "20", "10", "شهري", "[]", "متاح", "كمبوند التجمع", "UNIT-A"],
        ],
      });

      const { getUnitsByExternalIds } = await import("../lib/catalog/search.js");
      const units = await getUnitsByExternalIds("demo", ["UNIT-B", "UNIT-A"]);
      expect(units.map((u) => u.externalId)).toEqual(["UNIT-A", "UNIT-B"]);
    });
  });
});