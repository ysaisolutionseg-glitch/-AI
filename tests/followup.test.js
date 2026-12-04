import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb } from "./helpers/mock-db.js";
import {
  getFollowupJobs,
  saveConversation,
  saveLead,
  scheduleFollowupsForLead,
  updateFollowupJob,
  updateLead,
} from "../lib/db-service.js";
import { processDueFollowups } from "../lib/followup-runner.js";
import {
  DEFAULT_QUIET_HOURS,
  buildFollowupSchedule,
  isQuietTime,
  nextAllowedTime,
  normalizeFollowupSequence,
} from "../lib/followup.js";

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
