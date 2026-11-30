// Lead scoring (0-100) computed server-side from collected data.

export function classifyScore(score) {
  if (score >= 80) return "Hot";
  if (score >= 50) return "Warm";
  if (score >= 20) return "Cold";
  return "Unqualified";
}

export function computeLeadScore({
  budget,
  timelineMentioned,
  location,
  propertyType,
  paymentMethod,
  phone,
  isComplete,
}) {
  const budgetClarity = budget && budget.ready ? 20 : 0;
  const purchaseTimeline = timelineMentioned ? 20 : 0;
  const locationClarity = location ? 15 : 0;
  const propertyTypeClarity = propertyType ? 15 : 0;
  const paymentReadiness = paymentMethod ? 15 : 0;
  const phoneScore = phone ? 10 : 0;
  const engagement = isComplete ? 5 : 0;

  const score =
    budgetClarity +
    purchaseTimeline +
    locationClarity +
    propertyTypeClarity +
    paymentReadiness +
    phoneScore +
    engagement;
  const clamped = Math.max(0, Math.min(100, score));
  return { score: clamped, classification: classifyScore(clamped) };
}
