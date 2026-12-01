import { describe, it, expect, beforeEach } from "vitest";
import * as db from "../lib/db-service.js";
import { resetMemoryStore } from "../lib/memory-store.js";
import { isDatabaseConfigured } from "../lib/database.js";

// Simulate a deployment without DATABASE_URL: db-service must transparently use
// the in-memory fallback store.

describe("lib/db-service — in-memory fallback", () => {
  beforeEach(() => {
    resetMemoryStore();
  });

  it("reports no database connection", () => {
    expect(isDatabaseConfigured()).toBe(false);
  });

  it("saves, reads, and updates leads without a database", async () => {
    const saved = await db.saveLead({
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
    expect(saved.success).toBe(true);
    expect(saved.id).toBeTruthy();
    expect(saved.lead.Name).toBe("Ahmed");

    const { leads, count } = await db.getLeads();
    expect(count).toBe(1);
    expect(leads[0]).toMatchObject({
      Name: "Ahmed",
      Phone: "01008920677",
      PropertyType: "شقة",
      rowNumber: saved.id,
    });

    const { lead } = await db.getLead(saved.id);
    expect(lead.Name).toBe("Ahmed");

    const updated = await db.updateLead(saved.id, { status: "Contacted", notes: "call back" });
    expect(updated.success).toBe(true);
    expect(updated.lead.Status).toBe("Contacted");
    expect(updated.lead.Notes).toBe("call back");

    const after = await db.getLeads();
    expect(after.leads[0].Status).toBe("Contacted");
  });

  it("soft-deletes leads so they disappear from the default list", async () => {
    const saved = await db.saveLead({ name: "Sara", phone: "01011122233" });
    await db.deleteLead(saved.id);
    const { leads } = await db.getLeads();
    expect(leads).toHaveLength(0);
    const { leads: deleted } = await db.getLeads({ status: "Deleted" });
    expect(deleted).toHaveLength(1);
  });

  it("returns null for a missing lead", async () => {
    const { lead } = await db.getLead("00000000-0000-0000-0000-000000000000");
    expect(lead).toBeNull();
  });

  it("stores conversations against a lead", async () => {
    const saved = await db.saveLead({ name: "Ahmed", phone: "01008920677" });
    await db.saveConversation(saved.id, "demo", "user", "مرحبا");
    const { conversations } = await db.getConversations(saved.id);
    expect(conversations).toHaveLength(1);
    expect(conversations[0].message).toBe("مرحبا");
  });

  it("resolves tenants and hides non-active configs", async () => {
    const demo = await db.getTenantByClientId("demo");
    expect(demo.slug).toBe("ys-demo");
    expect((await db.getTenantConfig("demo")).clientId).toBe("demo");

    const created = await db.createTenant({ name: "Paused Agency", slug: "paused-agency", status: "suspended" });
    expect(await db.getTenantConfig(created.id)).toBeNull();
  });
});
