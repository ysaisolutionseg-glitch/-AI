// Catalog v1: Deterministic tools for real estate calculations.
// No LLM calls. Numbers only — never prose or invented facts.

import { searchUnits, getUnitsByExternalIds } from "./search.js";

/**
 * Standard Egyptian mortgage payment calculator.
 * Uses the annuity formula with monthly compounding.
 *
 * @param {object} params
 * @param {number} params.price - Total unit price in EGP
 * @param {number} params.downPaymentPct - Down payment percentage (e.g., 20 for 20%)
 * @param {number} params.years - Loan term in years
 * @param {string} params.frequency - Payment frequency: "monthly", "quarterly", "semi-annual", "annual"
 * @param {object[]} [params.maturityPayments=[]] - Array of {amount, due_date} for balloon payments
 * @param {number} [params.annualRate=0.18] - Annual interest rate as a fraction
 *   (0.18 = 18%, the standard Egyptian mortgage rate). Pass 0 for Egyptian
 *   developer off-plan 0%-interest plans; the rate is returned in the result
 *   so replies can state the assumed rate transparently instead of hiding it.
 * @returns {object} { monthly, total, financed, downPayment, annualRate }
 */
export function paymentCalc({ price, downPaymentPct, years, frequency, maturityPayments = [], annualRate = 0.18 } = {}) {
  // Validate inputs — Number.isFinite rejects NaN/Infinity along with
  // non-number values, so a junk input can never reach the math below.
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("price must be a positive finite number");
  }
  if (!Number.isFinite(downPaymentPct) || downPaymentPct < 0 || downPaymentPct > 100) {
    throw new Error("downPaymentPct must be a finite number between 0 and 100");
  }
  if (!Number.isFinite(years) || years <= 0) {
    throw new Error("years must be a positive finite number");
  }
  if (!["monthly", "quarterly", "semi-annual", "annual"].includes(frequency)) {
    throw new Error('frequency must be one of: "monthly", "quarterly", "semi-annual", "annual"');
  }
  if (!Number.isFinite(annualRate) || annualRate < 0) {
    throw new Error("annualRate must be a finite non-negative number (fraction, e.g. 0.18)");
  }
  if (!Array.isArray(maturityPayments)) {
    throw new Error("maturityPayments must be an array");
  }
  for (const payment of maturityPayments) {
    const amount = payment?.amount;
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error("maturity payment amounts must be finite non-negative numbers");
    }
  }

  // annualRate defaults to the standard Egyptian mortgage rate: 18% annual.
  // Callers may pass 0 for developer 0%-interest off-plan installs.
  
  // Calculate periods per year and rate per period
  let periodsPerYear;
  switch (frequency) {
    case "monthly":
      periodsPerYear = 12;
      break;
    case "quarterly":
      periodsPerYear = 4;
      break;
    case "semi-annual":
      periodsPerYear = 2;
      break;
    case "annual":
      periodsPerYear = 1;
      break;
    default:
      periodsPerYear = 12;
  }
  
  const periodRate = annualRate / periodsPerYear;
  const totalPeriods = years * periodsPerYear;
  
  // Financed amount = price * (1 - downPaymentPct/100)
  const financed = price * (1 - downPaymentPct / 100);
  
  // Down payment amount
  const downPayment = price * (downPaymentPct / 100);
  
  // Annuity formula: payment = P * r / (1 - (1 + r)^-n)
  // Where P = financed, r = periodRate, n = totalPeriods
  let periodPayment;
  if (periodRate === 0) {
    periodPayment = financed / totalPeriods;
  } else {
    periodPayment = financed * periodRate / (1 - Math.pow(1 + periodRate, -totalPeriods));
  }
  
  // Total of all regular payments
  const regularPaymentsTotal = periodPayment * totalPeriods;
  
  // Maturity/balloon payments added to total only (not to financed amount)
  const maturityTotal = maturityPayments.reduce((sum, m) => sum + (Number(m?.amount) || 0), 0);
  
  const total = regularPaymentsTotal + maturityTotal;
  
  // Return monthly equivalent for display purposes
  const monthly = frequency === "monthly" ? periodPayment : periodPayment * periodsPerYear / 12;
  
  return {
    monthly: Number(monthly.toFixed(2)),
    total: Number(total.toFixed(2)),
    financed: Number(financed.toFixed(2)),
    downPayment: Number(downPayment.toFixed(2)),
    // Returned so UI/bot replies can state the assumed rate transparently
    // (e.g. "بدواين 20% والقسط على 8 سنين بفائدة 18% سنوياً") instead of
    // hiding the rate inside the formula.
    annualRate,
  };
}

/**
 * Compare units side-by-side with deltas.
 * Returns structured data only — no prose.
 *
 * @param {object} params
 * @param {string[]} params.unitIds - Array of unit external_ids to compare
 * @param {string} params.tenantId
 * @returns {Promise<{units: object[], deltas: object}>}
 */
export async function compareUnits({ unitIds, tenantId } = {}) {
  if (!Array.isArray(unitIds) || unitIds.length === 0) {
    return { units: [], deltas: {} };
  }

  // Fetch units
  const fetched = await getUnitsByExternalIds(tenantId, unitIds);

  if (fetched.length === 0) {
    return { units: [], deltas: {} };
  }

  // Follow the requested unitIds order (duplicates dropped): the first
  // requested unit is the delta base, independent of storage row order.
  const byExternalId = new Map(fetched.map((unit) => [unit.externalId, unit]));
  const units = [...new Set(unitIds)].flatMap((id) => (byExternalId.has(id) ? [byExternalId.get(id)] : []));

  if (units.length === 1) {
    return { units, deltas: {} };
  }

  // Calculate deltas between consecutive units (unit2 - unit1, unit3 - unit2, etc.)
  // For simplicity, we'll calculate deltas relative to the first unit
  const base = units[0];
  const deltas = {};
  
  const numericFields = [
    { key: "areaM2", label: "area_m2" },
    { key: "price", label: "price" },
    { key: "bedrooms", label: "bedrooms" },
    { key: "bathrooms", label: "bathrooms" },
    { key: "downPaymentPct", label: "down_payment_pct" },
    { key: "installmentYears", label: "installment_years" },
  ];

  for (const field of numericFields) {
    const baseVal = base[field.key];
    if (baseVal !== null && baseVal !== undefined) {
      // Calculate deltas for each subsequent unit
      const deltaValues = units.slice(1).map(u => {
        const val = u[field.key];
        if (val !== null && val !== undefined) {
          return Number(val) - Number(baseVal);
        }
        return null;
      });
      // If only 2 units, return single delta number; otherwise array
      deltas[field.label] = deltaValues.length === 1 ? deltaValues[0] : deltaValues;
    }
  }

  // For categorical fields, note if they differ
  const categoricalFields = ["propertyType", "purpose", "finishing", "availability", "installmentFreq"];
  for (const field of categoricalFields) {
    const baseVal = base[field];
    const allSame = units.every(u => u[field] === baseVal);
    if (!allSame) {
      deltas[field] = units.map(u => u[field]);
    }
  }

  return {
    units: units.map(u => ({
      external_id: u.externalId,
      name: u.name,
      property_type: u.propertyType,
      purpose: u.purpose,
      area_m2: u.areaM2,
      bedrooms: u.bedrooms,
      bathrooms: u.bathrooms,
      finishing: u.finishing,
      price: u.price,
      down_payment_pct: u.downPaymentPct,
      installment_years: u.installmentYears,
      installment_freq: u.installmentFreq,
      maturity_payments: u.maturityPayments,
      availability: u.availability,
      description: u.description,
    })),
    deltas,
  };
}