import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";

// Webhook flows loop many posts in one file; raise the shared chat limiter.
vi.hoisted(() => {
  process.env.CHAT_RATE_LIMIT_MAX = "1000";
});

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb } from "./helpers/mock-db.js";
import {
  getChannelSession,
  getConversations,
  getLeads,
  setChannelSessionPause,
  upsertChannelConfig,
  upsertChannelSession,
} from "../lib/db-service.js";
import { handleChannelMessage } from "../lib/conversation/handler.js";
import { TelegramAdapter } from "../lib/channels/telegram-adapter.js";
import { WhatsAppAdapter } from "../lib/channels/whatsapp-adapter.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

const TELEGRAM_SECRET = "tg-secret";

beforeAll(async () => {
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

beforeEach(() => {
  resetMockDb();
});

async function patchJson(path, body, headers = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function startQualification(channel, externalUserId) {
  await handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "مرحبا" });
  const second = await handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "Ahmed" });
  expect(second.session.state.conversationState.step).toBe("propertyType");
  return second;
}

describe("paused session — handler stops the bot but keeps the transcript", () => {
  it("stores the inbound message without replying, advancing or creating a lead", async () => {
    const started = await startQualification("telegram", "777");

    await setChannelSessionPause("demo", started.session.id, { paused: true, by: "admin-1" });

    const result = await handleChannelMessage({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "777",
      externalMessageId: "m-1",
      message: "شقة",
    });

    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("session_paused");
    expect(result.reply).toBeNull();
    expect(result.lead).toBeNull();
    expect(result.session.botPaused).toBe(true);
    // The qualification state did not advance.
    expect(result.session.state.conversationState.step).toBe("propertyType");
    expect(result.session.state.conversationState.extractedData.propertyType).toBeUndefined();
    // The inbound turn is still stored (dedupe + transcript).
    const { conversations } = await getConversations(null, { channel: "telegram" });
    expect(conversations.some((row) => row.role === "user" && row.message === "شقة")).toBe(true);

    // A redelivered message id is still deduped while paused.
    const replay = await handleChannelMessage({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "777",
      externalMessageId: "m-1",
      message: "شقة",
    });
    expect(replay.skipped).toBe(true);
    expect(replay.reason).toBe("duplicate_message");

    expect((await getLeads({ tenantId: "demo" })).leads).toHaveLength(0);
  });

  it("does not answer with the media redirect while paused", async () => {
    const started = await startQualification("telegram", "778");
    await setChannelSessionPause("demo", started.session.id, { paused: true, by: "admin-1" });

    const result = await handleChannelMessage({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "778",
      externalMessageId: "m-2",
      message: "",
      metadata: { mediaOnly: true },
    });

    expect(result.skipped).toBe(true);
    expect(result.reply).toBeNull();
  });

  it("resumes the flow after the session is unpaused", async () => {
    const started = await startQualification("telegram", "779");
    await setChannelSessionPause("demo", started.session.id, { paused: true, by: "admin-1" });
    await setChannelSessionPause("demo", started.session.id, { paused: false });

    const result = await handleChannelMessage({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "779",
      message: "شقة",
    });

    expect(result.skipped).toBe(false);
    expect(result.reply).toBeTruthy();
    expect(result.session.state.conversationState.step).toBe("purpose");
    expect(result.session.botPaused).toBe(false);
  });
});

describe("admin pause/resume API", () => {
  async function createSession({ tenantId = "demo", channel = "telegram", externalUserId = "800" } = {}) {
    const session = await upsertChannelSession({ tenantId, channel, externalUserId, state: {} });
    expect(session).toBeTruthy();
    return session;
  }

  it("requires admin auth", async () => {
    const session = await createSession({ externalUserId: "801" });
    const res = await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/pause`, { paused: true });
    expect(res.status).toBe(401);
  });

  it("returns 404 for an unknown tenant", async () => {
    const session = await createSession({ externalUserId: "802" });
    const res = await patchJson(`/api/admin/tenants/unknown/sessions/${session.id}/pause`, { paused: true }, { Cookie: cookie });
    expect(res.status).toBe(404);
  });

  it("returns 404 for an unknown session", async () => {
    const res = await patchJson("/api/admin/tenants/demo/sessions/00000000-0000-0000-0000-000000000000/pause", { paused: true }, { Cookie: cookie });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("SESSION_NOT_FOUND");
  });

  it("rejects a non-boolean paused value", async () => {
    const session = await createSession({ externalUserId: "803" });
    const res = await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/pause`, { paused: "yes" }, { Cookie: cookie });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION_FAILED");
  });

  it("pauses a session and records who paused it", async () => {
    const session = await createSession({ externalUserId: "804" });
    const res = await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/pause`, { paused: true, by: "admin-9" }, { Cookie: cookie });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.paused).toBe(true);
    expect(body.session.botPaused).toBe(true);
    expect(body.session.pausedBy).toBe("admin-9");
    expect(body.session.pausedAt).toBeTruthy();

    const stored = await getChannelSession("demo", "telegram", "804");
    expect(stored.botPaused).toBe(true);
    expect(stored.pausedBy).toBe("admin-9");
    expect(stored.pausedAt).toBeTruthy();
  });

  it("pauses with the route default when the body omits paused", async () => {
    const session = await createSession({ externalUserId: "805" });
    const res = await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/pause`, {}, { Cookie: cookie });
    expect(res.status).toBe(200);
    expect((await res.json()).paused).toBe(true);
  });

  it("resumes a session and clears the pause fields", async () => {
    const session = await createSession({ externalUserId: "806" });
    await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/pause`, { paused: true, by: "admin-9" }, { Cookie: cookie });

    const res = await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/resume`, { by: "admin-9" }, { Cookie: cookie });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.paused).toBe(false);

    const stored = await getChannelSession("demo", "telegram", "806");
    expect(stored.botPaused).toBe(false);
    expect(stored.pausedBy).toBeNull();
    expect(stored.pausedAt).toBeNull();
  });

  it("always unpauses through the resume route, ignoring a paused body value", async () => {
    const session = await createSession({ externalUserId: "808" });
    await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/pause`, { paused: true, by: "admin-9" }, { Cookie: cookie });

    const res = await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/resume`, { paused: true }, { Cookie: cookie });
    expect(res.status).toBe(200);
    expect((await res.json()).paused).toBe(false);

    const stored = await getChannelSession("demo", "telegram", "808");
    expect(stored.botPaused).toBe(false);
  });

  it("ignores a malformed paused body value on the resume route", async () => {
    const session = await createSession({ externalUserId: "809" });
    await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/pause`, { paused: true, by: "admin-9" }, { Cookie: cookie });

    const res = await patchJson(`/api/admin/tenants/demo/sessions/${session.id}/resume`, { paused: "yes" }, { Cookie: cookie });
    expect(res.status).toBe(200);
    expect((await res.json()).paused).toBe(false);

    const stored = await getChannelSession("demo", "telegram", "809");
    expect(stored.botPaused).toBe(false);
  });

  it("cannot pause another tenant's session", async () => {
    const other = await upsertChannelSession({ tenantId: "demo", channel: "whatsapp", externalUserId: "807", state: {} });
    const created = await fetch(`${baseUrl}/api/tenants`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "Other Agency", slug: "other-agency" }),
    });
    expect(created.status).toBe(201);
    const { tenant } = await created.json();

    const res = await patchJson(`/api/admin/tenants/${tenant.id}/sessions/${other.id}/pause`, { paused: true }, { Cookie: cookie });
    expect(res.status).toBe(404);
    expect((await getChannelSession("demo", "whatsapp", "807")).botPaused).toBe(false);
  });
});

describe("channel adapters respect the paused flag", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("WhatsApp send is skipped for a paused session", async () => {
    const fetchImpl = vi.fn();
    const adapter = new WhatsAppAdapter();
    const delivery = await adapter.send({
      externalUserId: "2010",
      message: "أهلاً",
      config: { phoneNumberId: "123", accessToken: "token" },
      session: { botPaused: true },
      fetchImpl,
    });
    expect(delivery).toMatchObject({ success: false, skipped: true, error: "SESSION_PAUSED" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("Telegram send is skipped for a paused session (snake_case flag tolerated)", async () => {
    const fetchImpl = vi.fn();
    const adapter = new TelegramAdapter();
    const delivery = await adapter.send({
      externalUserId: "777",
      message: "أهلاً",
      config: { botToken: "token" },
      session: { bot_paused: true },
      fetchImpl,
    });
    expect(delivery).toMatchObject({ success: false, skipped: true, error: "SESSION_PAUSED" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("still sends for a session that is not paused", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, result: { message_id: 5 } }),
    }));
    const adapter = new TelegramAdapter();
    const delivery = await adapter.send({
      externalUserId: "777",
      message: "أهلاً",
      config: { botToken: "token" },
      session: { botPaused: false },
      fetchImpl,
    });
    expect(delivery.success).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("the webhook send path does not deliver while the session is paused", async () => {
    await upsertChannelConfig("demo", "telegram", {
      config: { botToken: "bot-token", webhookSecret: TELEGRAM_SECRET },
      enabled: true,
    });
    const sendSpy = vi.spyOn(TelegramAdapter.prototype, "send").mockResolvedValue({ success: true, messageId: "tg-out" });

    await startQualification("telegram", "810");
    const session = await getChannelSession("demo", "telegram", "810");
    await setChannelSessionPause("demo", session.id, { paused: true, by: "admin-1" });
    sendSpy.mockClear();

    const response = await fetch(`${baseUrl}/api/telegram/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-telegram-bot-api-secret-token": TELEGRAM_SECRET },
      body: JSON.stringify({
        update_id: 99,
        message: {
          message_id: 99,
          from: { id: "810", first_name: "Yahia" },
          chat: { id: "810", type: "private" },
          date: 1_700_000_100,
          text: "شقة",
        },
      }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.results[0]).toMatchObject({ ok: true, skipped: true, sent: false });
    expect(sendSpy).not.toHaveBeenCalled();
  });
});
