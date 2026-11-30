import { describe, it, expect, beforeAll } from "vitest";

// Simulate a deployment with no Google Sheets credentials.
delete process.env.GOOGLE_SERVICE_ACCOUNT_CLIENT_EMAIL;
delete process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
delete process.env.GOOGLE_SHEETS_CLIENT_EMAIL;
delete process.env.GOOGLE_SHEETS_PRIVATE_KEY;
delete process.env.GOOGLE_SHEETS_ID;

let sheets;

beforeAll(async () => {
  sheets = await import("../lib/sheets.js");
});

describe("lib/sheets — local JSON fallback", () => {
  it("reports Google Sheets as unconfigured", () => {
    expect(sheets.isSheetsConfigured()).toBe(false);
  });

  it("saves, reads, and updates leads without Google credentials", async () => {
    const saved = await sheets.saveLead({
      name: "Ahmed",
      propertyType: "شقة",
      purpose: "سكني",
      budget: { ready: true, amount: 3000000 },
      location: "القاهرة",
      phone: "01008920677",
      score: 65,
      classification: "Hot",
      status: "New Lead",
      source: "chat",
    });
    expect(saved).toMatchObject({ success: true, row: 2, fallback: true });

    const { leads, count } = await sheets.getLeads();
    expect(count).toBe(1);
    expect(leads[0]).toMatchObject({
      Name: "Ahmed",
      Phone: "01008920677",
      PropertyType: "شقة",
      Budget: "3000000",
      rowNumber: 2,
    });

    const { lead } = await sheets.getLead(2);
    expect(lead.Name).toBe("Ahmed");

    const updated = await sheets.updateLeadRow(2, { status: "Contacted", notes: "call back" });
    expect(updated.success).toBe(true);
    expect(updated.lead.Status).toBe("Contacted");
    expect(updated.lead.Notes).toBe("call back");

    const after = await sheets.getLeads();
    expect(after.leads[0].Status).toBe("Contacted");
  });

  it("returns null for a missing local row", async () => {
    const { lead } = await sheets.getLead(99);
    expect(lead).toBeNull();
  });

  it("appends conversations locally", async () => {
    const result = await sheets.appendConversation("lead-1", "user", "مرحبا");
    expect(result.success).toBe(true);
    expect(result.fallback).toBe(true);
  });
});
