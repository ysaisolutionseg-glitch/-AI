// Phase 3 real lead capture handler — validation + scoring + database save.

import { validatePhone } from "../lib/phones.js";
import { computeLeadScore } from "../lib/scoring.js";
import { saveLead } from "../lib/db-service.js";
import { normalizeLead } from "../lib/lead-fields.js";
import { runLeadHandoff, scheduleLeadFollowups } from "../lib/lead-automation.js";

/**
 * Lead handler — validation, scoring, database save.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function leadHandler(req, res) {
  const lead = req.body || {};
  const phone = validatePhone(lead.phone);
  const { topic, propertyType, attributes } = normalizeLead(lead);
  const missing = [];
  if (!lead.name) missing.push("name");
  if (!topic) missing.push("topic");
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
    propertyType,
    phone: phone.normalized,
    isComplete: true,
  });

  const savedLead = {
    name: lead.name,
    propertyType,
    topicKey: topic.key,
    topicValue: topic.value,
    purpose: lead.purpose,
    budget: lead.budget,
    location: lead.location,
    phone: phone.normalized,
    attributes,
    score: scoreResult.score,
    classification: scoreResult.classification,
    status: "new",
    source: "chat",
  };

  const saved = await saveLead({ ...savedLead, Timestamp: new Date().toISOString() });
  const handoff = await runLeadHandoff({
    lead: saved.lead || savedLead,
    tenantId: saved.lead?.tenantId,
  });
  const followup = await scheduleLeadFollowups({
    lead: saved.lead || savedLead,
    tenantId: saved.lead?.tenantId,
  });

  return res.status(201).json({
    lead: { ...savedLead, id: saved.lead?.id || saved.id || null },
    score: scoreResult.score,
    classification: scoreResult.classification,
    saved: saved.success,
    handoff,
    followup,
  });
}
