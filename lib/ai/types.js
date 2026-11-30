// AI provider adapter contract.

export const LEAD_FIELDS = ["name", "propertyType", "purpose", "budget", "location", "phone"];

export function emptyExtracted() {
  return {
    name: null,
    propertyType: null,
    purpose: null,
    budget: null,
    location: null,
    phone: null,
    timeline: null,
    paymentMethod: null,
  };
}
