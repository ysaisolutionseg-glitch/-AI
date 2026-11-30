// Phase 3 real lead capture handler — validation + scoring + Google Sheets save.

import { validatePhone } from "../lib/phones.js";
import { computeLeadScore } from "../lib/scoring.js";
import { saveLead } from "../lib/sheets.js";

/**
 * Lead handler — validation, scoring, Google Sheets save.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function leadHandler(req, res) {
  const lead = req.body || {};
  const phone = validatePhone(lead.phone);
  const missing = [];
  if (!lead.name) missing.push("name");
  if (!lead.propertyType) missing.push("propertyType");
  if (!phone.valid) missing.push("phone");

  if (missing.length > 0) {
    return res.status(400).json({
      error: { code: "VALIDATION_FAILED", missing },
      message: "بيانات ناقصة — مش تقدر تحفظ طلب لازم تكون فيه كل الحقول المطلوبة.",
    });
  }

  const scoreResult = computeLeadScore({
    budget: lead.budget,
    location: lead.location,
    propertyType: lead.propertyType,
    phone: phone.normalized,
    isComplete: true,
  });

  const savedLead = {
    name: lead.name,
    propertyType: lead.propertyType,
    purpose: lead.purpose,
    budget: lead.budget,
    location: lead.location,
    phone: phone.normalized,
    score: scoreResult.score,
    classification: scoreResult.classification,
    status: "New Lead",
    source: "chat",
  };

  const saved = await saveLead({ ...savedLead, Timestamp: new Date().toISOString() });

  return res.status(201).json({
    lead: savedLead,
    score: scoreResult.score,
    classification: scoreResult.classification,
    saved: saved.success,
  });
}
