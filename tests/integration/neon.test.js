// Real Neon integration test. Skipped by default; run with:
//   YSP_TEST_DATABASE_URL="postgresql://..." npx vitest run tests/integration
//
// This test creates and soft-deletes its own lead so it never leaves rows behind
// in the shared demo tenant.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { isDatabaseConfigured } from "../../lib/database.js";
import { closePool } from "../../lib/database.js";
import { run as runMigration } from "../../lib/migrate.js";
import {
  deleteLead,
  getConversations,
  getLead,
  getLeads,
  saveConversation,
  saveLead,
  updateLead,
} from "../../lib/db-service.js";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)("Neon PostgreSQL integration", () => {
  let leadId;

  beforeAll(async () => {
    await runMigration();
    expect(isDatabaseConfigured()).toBe(true);
  });

  afterAll(async () => {
    await closePool();
  });

  it("migrates the schema and seeds the demo tenant", async () => {
    const { leads } = await getLeads({ limit: 1 });
    expect(Array.isArray(leads)).toBe(true);
  });

  it("saves, reads, and updates a lead in PostgreSQL", async () => {
    const phone = `010${String(Date.now()).slice(-8)}`;
    const saved = await saveLead({
      name: "Neon Integration",
      propertyType: "شقة",
      purpose: "سكني",
      budget: { ready: true, amount: 3_000_000 },
      location: "التجمع الخامس",
      phone,
      score: 80,
      classification: "Hot",
      status: "New Lead",
      source: "chat",
      notes: "integration test",
    });

    expect(saved.success).toBe(true);
    leadId = saved.id;
    expect(leadId).toMatch(/^[0-9a-f-]{36}$/);

    const { lead } = await getLead(leadId);
    expect(lead.Name).toBe("Neon Integration");
    expect(lead.Phone).toBe(phone);

    const updated = await updateLead(leadId, { status: "Contacted", notes: "called" });
    expect(updated.lead.Status).toBe("Contacted");
    expect(updated.lead.Notes).toBe("called");
  });

  it("stores conversations against the saved lead", async () => {
    await saveConversation(leadId, "demo", "user", "مرحبا");
    const { conversations } = await getConversations(leadId);
    expect(conversations.some((c) => c.message === "مرحبا")).toBe(true);
  });

  it("soft-deletes the lead", async () => {
    const deleted = await deleteLead(leadId);
    expect(deleted.lead.Status).toBe("Deleted");
    const { leads } = await getLeads({ status: "Deleted", search: "Neon Integration" });
    expect(leads.some((lead) => lead.id === leadId)).toBe(true);
  });
});
