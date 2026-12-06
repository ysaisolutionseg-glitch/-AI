// Real Neon integration test. Skipped by default; run with:
//   YSP_TEST_DATABASE_URL="postgresql://..." npx vitest run tests/integration
//
// This test creates and soft-deletes its own lead so it never leaves rows behind
// in the shared demo tenant.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { isDatabaseConfigured, query } from "../../lib/database.js";
import { closePool } from "../../lib/database.js";
import { run as runMigration } from "../../lib/migrate.js";
import { buildXlsx } from "../helpers/xlsx-fixture.js";
import {
  deleteKnowledgeFileForTenant,
  getKnowledgeFileForTenant,
  importKnowledgeFile,
  previewKnowledgeFile,
} from "../../lib/knowledge/service.js";
import { getKnowledgeRows, searchKnowledgeRows } from "../../lib/db-service.js";
import {
  cancelFollowupsForLead,
  deleteLead,
  getConversations,
  getFollowupJobs,
  getLead,
  getLeads,
  getLeadsForAnalytics,
  getTenantById,
  saveConversation,
  saveLead,
  scheduleFollowupsForLead,
  updateLead,
  updateTenant,
} from "../../lib/db-service.js";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)("Neon PostgreSQL integration", () => {
  let leadId;

  // A suspended Neon compute can take longer than the default 10s to wake and
  // run the idempotent migration, so give the hook room.
  beforeAll(async () => {
    await runMigration();
    expect(isDatabaseConfigured()).toBe(true);
  }, 60_000);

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

  it("persists handoff and follow-up settings on the tenant", async () => {
    const original = await getTenantById("demo");
    const updated = await updateTenant("demo", {
      handoffEnabled: true,
      handoffMethod: "webhook",
      handoffWebhookUrl: "https://example.com/hooks/ys",
      handoffOnStatus: "Hot",
      followupEnabled: false,
      followupSequence: [],
      followupQuietHours: { start: "22:00", end: "08:00", timezone: "Africa/Cairo" },
      followupMaxTouches: 3,
    });
    expect(updated.handoffEnabled).toBe(true);
    expect(updated.handoffMethod).toBe("webhook");
    expect(updated.handoffWebhookUrl).toBe("https://example.com/hooks/ys");
    expect(updated.followupMaxTouches).toBe(3);

    await updateTenant("demo", {
      handoffEnabled: original.handoffEnabled,
      handoffMethod: original.handoffMethod,
      handoffWebhookUrl: original.handoffWebhookUrl || "",
      handoffOnStatus: original.handoffOnStatus || "Hot",
      followupEnabled: original.followupEnabled,
      followupSequence: original.followupSequence || [],
      followupQuietHours: original.followupQuietHours,
      followupMaxTouches: original.followupMaxTouches,
    });
  });

  it("tracks lifecycle timestamps and analytics rows", async () => {
    const phone = `010${String(Date.now()).slice(-8)}`;
    const saved = await saveLead({
      name: "Lifecycle Integration",
      phone,
      status: "contacted",
      source: "chat",
      classification: "Warm",
    });
    const lifecycleId = saved.id;
    expect(saved.lead.ContactedAt).toBeTruthy();
    expect(saved.lead.StatusChangedAt).toBeTruthy();

    const updated = await updateLead(lifecycleId, { status: "qualified" });
    expect(updated.lead.Status).toBe("qualified");

    const rows = await getLeadsForAnalytics({ tenantId: "demo", from: "2020-01-01" });
    expect(Array.isArray(rows)).toBe(true);
    const mine = rows.find((row) => row.source === "chat" && row.status === "qualified");
    expect(mine).toBeTruthy();

    const view = await query("SELECT * FROM analytics_daily LIMIT 1");
    expect(Array.isArray(view.rows)).toBe(true);

    await deleteLead(lifecycleId);
  });

  it("schedules idempotent follow-up jobs and cancels them", async () => {
    const phone = `010${String(Date.now()).slice(-8)}`;
    const saved = await saveLead({ name: "Followup Integration", phone, status: "contacted", source: "chat" });
    const followupLeadId = saved.id;
    const now = new Date("2026-06-01T12:00:00.000Z");
    const settings = {
      enabled: true,
      maxTouches: 2,
      sequence: [
        { delayHours: 24, channel: "email", messageAr: "متابعة أولى" },
        { delayHours: 72, channel: "email", messageAr: "متابعة ثانية" },
      ],
      quietHours: { start: "03:00", end: "04:00", timezone: "UTC" },
    };

    const first = await scheduleFollowupsForLead({ leadId: followupLeadId, tenantId: "demo", settings, now });
    expect(first.scheduled).toBe(2);

    const second = await scheduleFollowupsForLead({ leadId: followupLeadId, tenantId: "demo", settings, now });
    expect(second.scheduled).toBe(0);

    const { jobs } = await getFollowupJobs({ leadId: followupLeadId });
    expect(jobs).toHaveLength(2);
    expect(jobs[0].leadId).toBe(followupLeadId);

    const cancelled = await cancelFollowupsForLead(followupLeadId, "integration-cleanup");
    expect(cancelled.cancelled).toBe(2);

    await deleteLead(followupLeadId);
  });

  it("stores and searches a knowledge file in PostgreSQL with tenant isolation", { timeout: 15000 }, async () => {
    const buffer = buildXlsx([
      ["اسم الوحدة", "السعر", "الموقع"],
      ["شقة تجريبية للتكامل", 4500000, "التجمع الخامس"],
    ]);
    const imported = await importKnowledgeFile({
      tenantId: "demo",
      buffer,
      filename: "neon-knowledge.xlsx",
      mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    expect(imported.file.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(imported.file.rowCount).toBe(1);
    expect(imported.file).not.toHaveProperty("fileData");

    const rows = await getKnowledgeRows("demo", imported.file.id, { limit: 10, offset: 0 });
    expect(rows.total).toBe(1);
    expect(rows.rows[0].data.location).toBe("التجمع الخامس");

    const found = await searchKnowledgeRows("demo", { terms: ["التجمع"], limit: 5 });
    expect(found.some((row) => row.fileId === imported.file.id)).toBe(true);

    const otherTenant = await getKnowledgeRows("other", imported.file.id, { limit: 10, offset: 0 });
    expect(otherTenant.rows).toHaveLength(0);

    const again = await importKnowledgeFile({
      tenantId: "demo",
      buffer,
      filename: "neon-knowledge.xlsx",
      mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    expect(again.updated).toBe(true);
    expect(again.file.id).toBe(imported.file.id);

    const preview = await previewKnowledgeFile({ tenantId: "demo", fileId: imported.file.id });
    expect(preview.rows[0].name).toBe("شقة تجريبية للتكامل");

    await deleteKnowledgeFileForTenant("demo", imported.file.id);
    await expect(getKnowledgeFileForTenant("demo", imported.file.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
