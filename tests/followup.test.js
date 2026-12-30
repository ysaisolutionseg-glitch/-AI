import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb } from "./helpers/mock-db.js";
import {
  createTenant,
  getFollowupJobs,
  saveConversation,
  saveLead,
  scheduleFollowupsForLead,
  updateFollowupJob,
  updateLead,
  upsertChannelConfig,
} from "../lib/db-service.js";
import { processDueFollowups, toWhatsAppRecipient } from "../lib/followup-runner.js";
import {
  DEFAULT_QUIET_HOURS,
  buildFollowupSchedule,
  isQuietTime,
  nextAllowedTime,
  normalizeFollowupSequence,
} from "../lib/followup.js";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { getTemplate } from "../lib/templates/index.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

beforeAll(async () => {
  resetMockDb();
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

const sequence = [
  { delay_hours: 1, messageAr: "هل شاهدت رسالتنا؟", messageEn: "Did you see our message?", channel: "email" },
  { delay_hours: 24, messageAr: "لا زلنا هنا لمساعدتك.", messageEn: "We are still here.", channel: "email" },
  { delay_hours: 72, messageAr: "آخر متابعة — هل ما زلت مهتماً؟", messageEn: "Last follow-up.", channel: "email" },
];

describe("lib/followup — quiet hours and schedule", () => {
  it("exposes Cairo quiet-hour defaults", () => {
    expect(DEFAULT_QUIET_HOURS).toEqual({ start: "22:00", end: "08:00", timezone: "Africa/Cairo" });
  });

  it("detects quiet hours across midnight in the tenant timezone", () => {
    expect(isQuietTime(new Date("2026-12-04T20:30:00.000Z"), DEFAULT_QUIET_HOURS)).toBe(true);
    expect(isQuietTime(new Date("2026-12-04T05:30:00.000Z"), DEFAULT_QUIET_HOURS)).toBe(true);
    expect(isQuietTime(new Date("2026-12-04T06:00:00.000Z"), DEFAULT_QUIET_HOURS)).toBe(false);
    expect(isQuietTime(new Date("2026-12-04T12:00:00.000Z"), DEFAULT_QUIET_HOURS)).toBe(false);
  });

  it("moves a quiet-hour send to the next allowed time", () => {
    const next = nextAllowedTime(new Date("2026-12-04T20:30:00.000Z"), DEFAULT_QUIET_HOURS);
    expect(next.toISOString()).toBe("2026-12-05T06:00:00.000Z");
  });

  it("normalizes and caps the follow-up sequence", () => {
    const normalized = normalizeFollowupSequence(sequence, 2);
    expect(normalized).toHaveLength(2);
    expect(normalized[0].delayHours).toBe(1);
    expect(normalized[0].messageAr).toContain("رسالتنا");
    expect(normalizeFollowupSequence([], 5)).toEqual([]);
  });

  it("builds a schedule and shifts quiet-hour touches", () => {
    const schedule = buildFollowupSchedule({
      sequence,
      maxTouches: 3,
      startAt: new Date("2026-12-04T10:00:00.000Z"),
      quietHours: DEFAULT_QUIET_HOURS,
    });
    expect(schedule).toHaveLength(3);
    expect(schedule[0].scheduledAt.toISOString()).toBe("2026-12-04T11:00:00.000Z");
    expect(schedule[1].scheduledAt.toISOString()).toBe("2026-12-05T10:00:00.000Z");
    expect(schedule[2].scheduledAt.toISOString()).toBe("2026-12-07T10:00:00.000Z");
    expect(schedule.map((job) => job.touchIndex)).toEqual([1, 2, 3]);
  });

  it("shifts a touch that lands inside quiet hours", () => {
    const schedule = buildFollowupSchedule({
      sequence: [{ delay_hours: 15, messageAr: "متابعة", channel: "email" }],
      maxTouches: 1,
      startAt: new Date("2026-12-04T10:00:00.000Z"),
      quietHours: DEFAULT_QUIET_HOURS,
    });
    expect(schedule[0].scheduledAt.toISOString()).toBe("2026-12-05T06:00:00.000Z");
  });
});

describe("tenant follow-up settings API", () => {
  it("requires admin auth", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/followup`);
    expect(res.status).toBe(401);
  });

  it("returns safe defaults", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/followup`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.followup).toEqual({
      enabled: false,
      sequence: [],
      quietHours: DEFAULT_QUIET_HOURS,
      maxTouches: 5,
    });
  });

  it("updates the sequence, quiet hours and max touches", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/followup`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        enabled: true,
        sequence,
        quietHours: { start: "21:00", end: "09:00", timezone: "Africa/Cairo" },
        maxTouches: 3,
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.followup.enabled).toBe(true);
    expect(body.followup.sequence).toHaveLength(3);
    expect(body.followup.maxTouches).toBe(3);

    const read = await fetch(`${baseUrl}/api/tenants/demo/followup`, { headers: { Cookie: cookie } });
    expect((await read.json()).followup.quietHours.start).toBe("21:00");
  });

  it("rejects invalid sequences", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/followup`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ sequence: [{ delay_hours: -1, messageAr: "" }] }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_FOLLOWUP_SEQUENCE");
  });

  it("rejects invalid quiet hours", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/followup`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ quietHours: { start: "25:00", end: "08:00" } }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_QUIET_HOURS");
  });

  it("returns 404 for an unknown tenant", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/unknown/followup`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(404);
  });
});

describe("follow-up scheduling and stop-on-reply", () => {
  beforeAll(async () => {
    await fetch(`${baseUrl}/api/tenants/demo/followup`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ enabled: true, sequence, maxTouches: 3 }),
    });
  });

  async function createLead(name) {
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: "demo",
        name,
        phone: "01008920677",
        propertyType: "شقة",
        location: "التجمع الخامس",
      }),
    });
    expect(res.status).toBe(201);
    return res.json();
  }

  it("schedules the configured sequence when a lead is created", async () => {
    const body = await createLead("Followup Scheduled Lead");
    expect(body.followup.scheduled).toBe(3);
    const { jobs } = await getFollowupJobs({ leadId: body.lead.id });
    expect(jobs).toHaveLength(3);
    expect(jobs.map((job) => job.touchIndex)).toEqual([1, 2, 3]);
    expect(jobs.every((job) => job.status === "pending")).toBe(true);
    expect(jobs[0].messageAr).toContain("رسالتنا");
  });

  it("is idempotent when the same lead is scheduled twice", async () => {
    const body = await createLead("Followup Idempotent Lead");
    const second = await scheduleFollowupsForLead({
      leadId: body.lead.id,
      tenantId: "demo",
      settings: { enabled: true, sequence, maxTouches: 3 },
    });
    expect(second.scheduled).toBe(0);
    const { jobs } = await getFollowupJobs({ leadId: body.lead.id });
    expect(jobs).toHaveLength(3);
  });

  it("cancels pending follow-ups when the lead replies", async () => {
    const body = await createLead("Followup Reply Lead");
    await saveConversation(body.lead.id, "demo", "user", "أيوه مهتم");
    const { jobs } = await getFollowupJobs({ leadId: body.lead.id });
    expect(jobs).toHaveLength(3);
    expect(jobs.every((job) => job.status === "cancelled")).toBe(true);
  });

  it("cancels pending follow-ups when the lead is won or lost", async () => {
    const body = await createLead("Followup Closed Lead");
    const updated = await updateLead(body.lead.id, { status: "won" });
    expect(updated.lead.Status).toBe("won");
    const { jobs } = await getFollowupJobs({ leadId: body.lead.id });
    expect(jobs.every((job) => job.status === "cancelled")).toBe(true);
  });
});

describe("follow-up processor and cron", () => {
  const oneTouch = [
    { delay_hours: 0, messageAr: "متابعة تجريبية", messageEn: "Test follow-up", channel: "email" },
  ];

  async function configure(sequenceValue = oneTouch) {
    const res = await fetch(`${baseUrl}/api/tenants/demo/followup`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        enabled: true,
        sequence: sequenceValue,
        maxTouches: sequenceValue.length,
        quietHours: DEFAULT_QUIET_HOURS,
      }),
    });
    expect(res.status).toBe(200);
  }

  async function createLeadWithEmail(name) {
    const pending = await getFollowupJobs({ status: "pending" });
    for (const job of pending.jobs) {
      await updateFollowupJob(job.id, { status: "cancelled", lastError: "test-isolation" });
    }
    const saved = await saveLead({
      tenantId: "demo",
      name,
      phone: "01008920677",
      attributes: { email: "lead@example.com" },
      propertyType: "شقة",
      location: "التجمع الخامس",
    });
    expect(saved.success).toBe(true);
    await scheduleFollowupsForLead({
      leadId: saved.lead.id,
      tenantId: "demo",
      settings: { enabled: true, sequence: oneTouch, maxTouches: 1 },
    });
    return saved;
  }

  afterEach(() => {
    delete process.env.CRON_SECRET;
  });

  it("sends a due follow-up once and marks it sent", async () => {
    await configure();
    const body = await createLeadWithEmail("Followup Send Lead");
    const { jobs } = await getFollowupJobs({ leadId: body.lead.id });
    await updateFollowupJob(jobs[0].id, { scheduledAt: "2026-12-04T10:00:00.000Z" });

    const transport = { sendMail: vi.fn(async () => ({ messageId: "followup-1" })) };
    const summary = await processDueFollowups({
      now: new Date("2026-12-04T10:05:00.000Z"),
      transport,
    });
    expect(summary.sent).toBe(1);
    expect(transport.sendMail).toHaveBeenCalledOnce();
    expect(transport.sendMail.mock.calls[0][0].to).toBe("lead@example.com");
    expect(transport.sendMail.mock.calls[0][0].subject).toContain("متابعة");

    const after = await getFollowupJobs({ leadId: body.lead.id });
    expect(after.jobs[0].status).toBe("sent");
    expect(after.jobs[0].sentAt).toBeTruthy();

    const second = await processDueFollowups({
      now: new Date("2026-12-04T10:10:00.000Z"),
      transport,
    });
    expect(second.processed).toBe(0);
    expect(transport.sendMail).toHaveBeenCalledOnce();
  });

  it("reschedules a due job when the current time is inside quiet hours", async () => {
    await configure();
    const body = await createLeadWithEmail("Followup Quiet Lead");
    const { jobs } = await getFollowupJobs({ leadId: body.lead.id });
    await updateFollowupJob(jobs[0].id, { scheduledAt: "2026-12-04T20:30:00.000Z" });

    const transport = { sendMail: vi.fn() };
    const summary = await processDueFollowups({
      now: new Date("2026-12-04T20:35:00.000Z"),
      transport,
    });
    expect(summary.rescheduled).toBe(1);
    expect(transport.sendMail).not.toHaveBeenCalled();

    const after = await getFollowupJobs({ leadId: body.lead.id });
    expect(after.jobs[0].status).toBe("pending");
    expect(after.jobs[0].scheduledAt).toBe("2026-12-05T06:00:00.000Z");
  });

  it("does not send when the lead replied after scheduling", async () => {
    await configure();
    const body = await createLeadWithEmail("Followup No Reply Lead");
    const { jobs } = await getFollowupJobs({ leadId: body.lead.id });
    await updateFollowupJob(jobs[0].id, { scheduledAt: "2026-12-04T10:00:00.000Z" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await saveConversation(body.lead.id, "demo", "user", "رديت عليكم");

    const transport = { sendMail: vi.fn() };
    const summary = await processDueFollowups({
      now: new Date("2026-12-04T10:05:00.000Z"),
      transport,
    });
    expect(summary.processed).toBe(0);
    expect(transport.sendMail).not.toHaveBeenCalled();
  });

  it("protects the cron endpoint with CRON_SECRET", async () => {
    const denied = await fetch(`${baseUrl}/api/cron/followups`);
    expect(denied.status).toBe(401);

    process.env.CRON_SECRET = "test-cron-secret";
    const allowed = await fetch(`${baseUrl}/api/cron/followups?limit=1`, {
      headers: { Authorization: "Bearer test-cron-secret" },
    });
    expect(allowed.status).toBe(200);
    const body = await allowed.json();
    expect(body.ok).toBe(true);
    expect(typeof body.processed).toBe("number");
  });
});

// A deterministic mid-day instant in Cairo (14:00 local) so the default
// quiet hours (22:00–08:00) never interfere with the runner tests below.
const RUNNER_NOW = new Date("2026-12-19T12:00:00.000Z");
const RUNNER_DUE = "2026-12-19T11:30:00.000Z";

async function cancelPendingJobs() {
  const { jobs } = await getFollowupJobs({ status: "pending" });
  for (const job of jobs) {
    await updateFollowupJob(job.id, { status: "cancelled", lastError: "test-isolation" });
  }
}

async function jobStatus(leadId) {
  const { jobs } = await getFollowupJobs({ leadId });
  return jobs[0].status;
}

describe("optional email step after phone (realestate)", () => {
  async function runToPhone() {
    const engine = createConversationEngine();
    let state = { step: "intro", data: {}, extractedData: {} };
    let result = await engine.process({ message: "مرحبا", state });
    state = result.state;
    result = await engine.process({ message: "Ahmed", state });
    state = result.state;
    result = await engine.process({ quickReply: "شقة", state });
    state = result.state;
    result = await engine.process({ message: "سكني", state });
    state = result.state;
    result = await engine.process({ message: "معايا 3 مليون", state });
    state = result.state;
    result = await engine.process({ message: "التجمع الخامس", state });
    state = result.state;
    result = await engine.process({ message: "01008920677", state });
    state = result.state;
    return { engine, state, result };
  }

  it("asks for an optional email after the phone with a skip quick reply", async () => {
    const { result } = await runToPhone();
    expect(result.state.step).toBe("email");
    // Email copy upgraded to natural Egyptian Arabic ("إيميل" replaces the
    // formal "بريد إلكتروني" phrasing); the skip quick reply is unchanged.
    expect(result.reply).toContain("إيميل");
    expect(result.quickReplies).toEqual(["تخطى"]);
  });

  it("stores a valid email and reaches the summary", async () => {
    const { engine, state } = await runToPhone();
    const result = await engine.process({ message: "ahmed@example.com", state });
    expect(result.state.step).toBe("summary");
    expect(result.extracted.email).toBe("ahmed@example.com");
  });

  it("skips the email in one reply and still completes the flow", async () => {
    const { engine, state, result: phoneResult } = await runToPhone();
    expect(phoneResult.state.step).toBe("email");

    let next = await engine.process({ message: "تخطى", state });
    expect(next.state.step).toBe("summary");
    expect(next.extracted.email ?? null).toBeNull();

    next = await engine.process({ message: "صح", state: next.state });
    expect(next.state.step).toBe("done");
    expect(next.isComplete).toBe(true);
    expect(next.extracted.phone).toBe("01008920677");
  });

  it("rejects an invalid email, re-asks and still offers the skip", async () => {
    const { engine, state } = await runToPhone();
    const invalid = await engine.process({ message: "مش عندي بريد صحيح", state });
    expect(invalid.state.step).toBe("email");
    expect(invalid.state.retryCount).toBe(1);
    expect(invalid.extracted.email).toBeUndefined();
    expect(invalid.quickReplies).toContain("تخطى");

    const recovered = await engine.process({ message: "ahmed@example.com", state: invalid.state });
    expect(recovered.state.step).toBe("summary");
    expect(recovered.extracted.email).toBe("ahmed@example.com");
  });

  it("rejects an implausibly long email instead of truncating it", async () => {
    const { engine, state } = await runToPhone();
    const overlong = `${"a".repeat(190)}@example.com`; // 202 chars
    expect(overlong.length).toBeGreaterThan(200);
    const rejected = await engine.process({ message: overlong, state });
    expect(rejected.state.step).toBe("email");
    expect(rejected.state.retryCount).toBe(1);
    expect(rejected.extracted.email).toBeUndefined();

    // A 200-character address is still valid and stored whole.
    const atLimit = `${"a".repeat(188)}@example.com`; // exactly 200 chars
    const accepted = await engine.process({ message: atLimit, state: rejected.state });
    expect(accepted.extracted.email).toBe(atLimit);
    expect(accepted.extracted.email.length).toBe(200);
  });

  it("keeps the email step out of the other industry templates", () => {
    for (const id of ["clinic", "restaurant", "beauty", "education", "gym"]) {
      expect(getTemplate(id).steps.some((step) => step.key === "email")).toBe(false);
    }
    expect(getTemplate("realestate").steps.some((step) => step.key === "email")).toBe(true);
  });
});

describe("follow-ups are disabled by default", () => {
  it("schedules nothing for a tenant without followup_enabled", async () => {
    const tenant = await createTenant({ name: "Quiet Agency", slug: "quiet-agency" });
    expect(tenant).not.toBeNull();
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: tenant.id,
        name: "Default Off Lead",
        phone: "01008920677",
        propertyType: "شقة",
        location: "التجمع الخامس",
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.followup.scheduled).toBe(0);
    const { jobs } = await getFollowupJobs({ leadId: body.lead.id });
    expect(jobs).toHaveLength(0);
  });

  it("skips due jobs when follow-ups are disabled for the tenant", async () => {
    await cancelPendingJobs();
    const tenant = await createTenant({ name: "Disabled Agency", slug: "disabled-agency" });
    const saved = await saveLead({
      tenantId: tenant.id,
      name: "Disabled Tenant Lead",
      phone: "01008920677",
      attributes: { email: "disabled@example.com" },
      propertyType: "شقة",
      location: "التجمع الخامس",
    });
    const scheduled = await scheduleFollowupsForLead({
      leadId: saved.lead.id,
      tenantId: tenant.id,
      settings: {
        enabled: true,
        sequence: [{ delay_hours: 1, messageAr: "متابعة", channel: "email" }],
        maxTouches: 1,
      },
    });
    expect(scheduled.scheduled).toBe(1);
    const { jobs } = await getFollowupJobs({ leadId: saved.lead.id });
    await updateFollowupJob(jobs[0].id, { scheduledAt: RUNNER_DUE });

    const transport = { sendMail: vi.fn(async () => ({ messageId: "m" })) };
    const summary = await processDueFollowups({ now: RUNNER_NOW, transport });
    expect(summary.skipped).toBeGreaterThanOrEqual(1);
    expect(transport.sendMail).not.toHaveBeenCalled();

    const after = await getFollowupJobs({ leadId: saved.lead.id });
    expect(after.jobs[0].status).toBe("skipped");
    expect(after.jobs[0].lastError).toContain("disabled");
  });
});

describe("toWhatsAppRecipient normalization", () => {
  it("converts the Egyptian national format to the WhatsApp international format", () => {
    expect(toWhatsAppRecipient("01008920677")).toBe("201008920677");
  });

  it("accepts a +20 international phone", () => {
    expect(toWhatsAppRecipient("+20 100 892 0677")).toBe("201008920677");
    expect(toWhatsAppRecipient("+201008920677")).toBe("201008920677");
  });

  it("strips a 00 international prefix", () => {
    expect(toWhatsAppRecipient("00201008920677")).toBe("201008920677");
    expect(toWhatsAppRecipient("00 20 100 892 0677")).toBe("201008920677");
  });

  it("keeps a bare international number", () => {
    expect(toWhatsAppRecipient("201008920677")).toBe("201008920677");
  });

  it("returns an empty recipient for junk", () => {
    expect(toWhatsAppRecipient("")).toBe("");
    expect(toWhatsAppRecipient("not-a-phone")).toBe("");
  });
});

describe("channel-aware follow-up delivery", () => {
  const WA_SEQUENCE = [
    { delay_hours: 1, messageAr: "متابعة واتساب", messageEn: "WhatsApp follow-up", channel: "whatsapp" },
  ];
  const WA_TEMPLATE = "lead_followup";

  async function setupWhatsAppJob({
    templateConfigured,
    withEmail,
    slugSuffix,
    phone = "01008920677",
    configureChannel = true,
    approvedTemplates,
  }) {
    await cancelPendingJobs();
    const tenant = await createTenant({
      name: "WA Agency",
      slug: `wa-agency-${slugSuffix}`,
      followupEnabled: true,
      config: templateConfigured ? { whatsapp_template_id: WA_TEMPLATE } : {},
    });
    expect(tenant).not.toBeNull();
    if (configureChannel) {
      await upsertChannelConfig(tenant.id, "whatsapp", {
        config: {
          phoneNumberId: "123",
          accessToken: "token",
          approvedTemplates: approvedTemplates ?? [WA_TEMPLATE],
        },
        enabled: true,
      });
    }
    const saved = await saveLead({
      tenantId: tenant.id,
      name: "WA Lead",
      phone,
      ...(withEmail ? { attributes: { email: "wa@example.com" } } : {}),
      propertyType: "شقة",
      location: "التجمع الخامس",
    });
    const scheduled = await scheduleFollowupsForLead({
      leadId: saved.lead.id,
      tenantId: tenant.id,
      settings: { enabled: true, sequence: WA_SEQUENCE, maxTouches: 1 },
    });
    expect(scheduled.scheduled).toBe(1);
    const { jobs } = await getFollowupJobs({ leadId: saved.lead.id });
    expect(jobs[0].channel).toBe("whatsapp");
    await updateFollowupJob(jobs[0].id, { scheduledAt: RUNNER_DUE });
    return { tenant, lead: saved.lead, jobId: jobs[0].id };
  }

  it("sends the approved WhatsApp template when the template is configured", async () => {
    const { lead } = await setupWhatsAppJob({ templateConfigured: true, withEmail: true, slugSuffix: "t1" });
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ messages: [{ id: "wamid.1" }] }),
    }));
    const summary = await processDueFollowups({ now: RUNNER_NOW, fetchImpl });
    expect(summary.sent).toBeGreaterThanOrEqual(1);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toContain("/123/messages");
    const payload = JSON.parse(init.body);
    expect(payload.to).toBe("201008920677");
    expect(payload.type).toBe("template");
    expect(payload.template.name).toBe(WA_TEMPLATE);

    const after = await getFollowupJobs({ leadId: lead.id });
    expect(after.jobs[0].status).toBe("sent");
    expect(after.jobs[0].sentAt).toBeTruthy();
  });

  it("falls back to email for a WhatsApp job when no template is configured but an email was collected", async () => {
    const { lead } = await setupWhatsAppJob({ templateConfigured: false, withEmail: true, slugSuffix: "t2" });
    const transport = { sendMail: vi.fn(async () => ({ messageId: "m1" })) };
    const summary = await processDueFollowups({ now: RUNNER_NOW, transport });
    expect(summary.sent).toBeGreaterThanOrEqual(1);
    expect(transport.sendMail).toHaveBeenCalledOnce();
    expect(transport.sendMail.mock.calls[0][0].to).toBe("wa@example.com");

    const after = await getFollowupJobs({ leadId: lead.id });
    expect(after.jobs[0].status).toBe("sent");
  });

  it("skips a WhatsApp job when no template is configured and no email was collected", async () => {
    const { lead } = await setupWhatsAppJob({ templateConfigured: false, withEmail: false, slugSuffix: "t3" });
    const fetchImpl = vi.fn();
    const transport = { sendMail: vi.fn() };
    const summary = await processDueFollowups({ now: RUNNER_NOW, transport, fetchImpl });
    expect(summary.skipped).toBeGreaterThanOrEqual(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(transport.sendMail).not.toHaveBeenCalled();

    const after = await getFollowupJobs({ leadId: lead.id });
    expect(after.jobs[0].status).toBe("skipped");
    expect(after.jobs[0].lastError).toBeTruthy();
  });

  it("skips an email follow-up when the lead has no collected email", async () => {
    await cancelPendingJobs();
    const saved = await saveLead({
      tenantId: "demo",
      name: "No Email Lead",
      phone: "01008920677",
      propertyType: "شقة",
      location: "التجمع الخامس",
    });
    await scheduleFollowupsForLead({
      leadId: saved.lead.id,
      tenantId: "demo",
      settings: {
        enabled: true,
        sequence: [{ delay_hours: 1, messageAr: "متابعة", channel: "email" }],
        maxTouches: 1,
      },
    });
    const { jobs } = await getFollowupJobs({ leadId: saved.lead.id });
    await updateFollowupJob(jobs[0].id, { scheduledAt: RUNNER_DUE });

    const transport = { sendMail: vi.fn() };
    const summary = await processDueFollowups({ now: RUNNER_NOW, transport });
    expect(summary.skipped).toBeGreaterThanOrEqual(1);
    expect(transport.sendMail).not.toHaveBeenCalled();

    const after = await getFollowupJobs({ leadId: saved.lead.id });
    expect(after.jobs[0].status).toBe("skipped");
    expect(after.jobs[0].lastError).toBeTruthy();
  });

  it("sends the approved WhatsApp template for a +20 international phone", async () => {
    const { lead } = await setupWhatsAppJob({
      templateConfigured: true,
      withEmail: false,
      slugSuffix: "t-plus",
      phone: "+201008920677",
    });
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ messages: [{ id: "wamid.plus" }] }),
    }));
    const summary = await processDueFollowups({ now: RUNNER_NOW, fetchImpl });
    expect(summary.sent).toBeGreaterThanOrEqual(1);
    const payload = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(payload.to).toBe("201008920677");
    expect(await jobStatus(lead.id)).toBe("sent");
  });

  it("sends the approved WhatsApp template for a 00-prefixed international phone", async () => {
    const { lead } = await setupWhatsAppJob({
      templateConfigured: true,
      withEmail: false,
      slugSuffix: "t-double-zero",
      phone: "00201008920677",
    });
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ messages: [{ id: "wamid.zero" }] }),
    }));
    const summary = await processDueFollowups({ now: RUNNER_NOW, fetchImpl });
    expect(summary.sent).toBeGreaterThanOrEqual(1);
    const payload = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(payload.to).toBe("201008920677");
    expect(await jobStatus(lead.id)).toBe("sent");
  });

  it("falls back to email when the WhatsApp channel is not configured and an email was collected", async () => {
    const { lead } = await setupWhatsAppJob({
      templateConfigured: true,
      withEmail: true,
      slugSuffix: "t-no-channel",
      configureChannel: false,
    });
    const fetchImpl = vi.fn();
    const transport = { sendMail: vi.fn(async () => ({ messageId: "m-fallback-1" })) };
    const summary = await processDueFollowups({ now: RUNNER_NOW, transport, fetchImpl });
    expect(summary.sent).toBeGreaterThanOrEqual(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(transport.sendMail).toHaveBeenCalledOnce();
    expect(transport.sendMail.mock.calls[0][0].to).toBe("wa@example.com");

    expect(await jobStatus(lead.id)).toBe("sent");
  });

  it("keeps the skip when the WhatsApp channel is not configured and no email was collected", async () => {
    const { lead } = await setupWhatsAppJob({
      templateConfigured: true,
      withEmail: false,
      slugSuffix: "t-no-channel-no-email",
      configureChannel: false,
    });
    const fetchImpl = vi.fn();
    const transport = { sendMail: vi.fn() };
    const summary = await processDueFollowups({ now: RUNNER_NOW, transport, fetchImpl });
    expect(summary.skipped).toBeGreaterThanOrEqual(1);
    expect(summary.sent).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(transport.sendMail).not.toHaveBeenCalled();

    const { jobs } = await getFollowupJobs({ leadId: lead.id });
    expect(jobs[0].status).toBe("skipped");
    expect(jobs[0].lastError).toContain("WHATSAPP_NOT_CONFIGURED");
  });

  it("falls back to email when the WhatsApp template is not approved and an email was collected", async () => {
    const { lead } = await setupWhatsAppJob({
      templateConfigured: true,
      withEmail: true,
      slugSuffix: "t-unapproved",
      approvedTemplates: ["other_template"],
    });
    const fetchImpl = vi.fn();
    const transport = { sendMail: vi.fn(async () => ({ messageId: "m-fallback-2" })) };
    const summary = await processDueFollowups({ now: RUNNER_NOW, transport, fetchImpl });
    expect(summary.sent).toBeGreaterThanOrEqual(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(transport.sendMail).toHaveBeenCalledOnce();
    expect(transport.sendMail.mock.calls[0][0].to).toBe("wa@example.com");

    expect(await jobStatus(lead.id)).toBe("sent");
  });

  it("keeps the skip when the template is not approved and no email was collected", async () => {
    const { lead } = await setupWhatsAppJob({
      templateConfigured: true,
      withEmail: false,
      slugSuffix: "t-unapproved-no-email",
      approvedTemplates: ["other_template"],
    });
    const fetchImpl = vi.fn();
    const transport = { sendMail: vi.fn() };
    const summary = await processDueFollowups({ now: RUNNER_NOW, transport, fetchImpl });
    expect(summary.skipped).toBeGreaterThanOrEqual(1);
    expect(summary.sent).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(transport.sendMail).not.toHaveBeenCalled();

    const { jobs } = await getFollowupJobs({ leadId: lead.id });
    expect(jobs[0].status).toBe("skipped");
    expect(jobs[0].lastError).toContain("WHATSAPP_TEMPLATE_NOT_APPROVED");
  });

  it("does not double-send over email after a genuine WhatsApp transport failure", async () => {
    const { lead } = await setupWhatsAppJob({
      templateConfigured: true,
      withEmail: true,
      slugSuffix: "t-transport-fail",
    });
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: { message: "boom" } }),
    }));
    const transport = { sendMail: vi.fn(async () => ({ messageId: "m-never" })) };
    const summary = await processDueFollowups({ now: RUNNER_NOW, transport, fetchImpl });
    expect(summary.failed).toBeGreaterThanOrEqual(1);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(transport.sendMail).not.toHaveBeenCalled();

    const { jobs } = await getFollowupJobs({ leadId: lead.id });
    expect(jobs[0].status).toBe("failed");
  });
});
