import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import crypto from "node:crypto";

// The webhook flows loop many posts in one file; raise the shared chat
// limiter for this file. The limiter itself is pinned by
// tests/channel-rate-limit.test.js with a low limit.
vi.hoisted(() => {
  process.env.CHAT_RATE_LIMIT_MAX = "1000";
});

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { resetMockDb } from "./helpers/mock-db.js";
import {
  getChannelSession,
  getChannelStats,
  getLeads,
  listChannelConfigs,
  updateTenant,
  upsertChannelConfig,
} from "../lib/db-service.js";
import { MEDIA_ONLY_REPLY } from "../lib/conversation/handler.js";
import { TelegramAdapter } from "../lib/channels/telegram-adapter.js";
import { WhatsAppAdapter } from "../lib/channels/whatsapp-adapter.js";

let server;
let baseUrl;

const TELEGRAM_SECRET = "tg-secret";
const WHATSAPP_VERIFY = "wa-verify";
const WHATSAPP_APP_SECRET = "wa-app-secret";

function signWhatsAppBody(body) {
  const raw = JSON.stringify(body);
  return "sha256=" + crypto.createHmac("sha256", WHATSAPP_APP_SECRET).update(raw).digest("hex");
}

function telegramUpdate(text, { id = "777", messageId = 1 } = {}) {
  return {
    update_id: messageId,
    message: {
      message_id: messageId,
      from: { id, first_name: "Yahia", username: "yahia" },
      chat: { id, type: "private" },
      date: 1_700_000_000 + messageId,
      text,
    },
  };
}

function whatsappUpdate(text, { id = "2010", messageId = "wamid.1" } = {}, media = null) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              contacts: [{ profile: { name: "Yahia" }, wa_id: id }],
              messages: [
                media
                  ? {
                      from: id,
                      id: messageId,
                      timestamp: "1700000000",
                      type: media.type,
                      [media.type]: media.body || {},
                    }
                  : {
                      from: id,
                      id: messageId,
                      timestamp: "1700000000",
                      type: "text",
                      text: { body: text },
                    },
              ],
            },
          },
        ],
      },
    ],
  };
}

function telegramMediaUpdate(mediaKey, { id = "777", messageId = 1 } = {}) {
  return {
    update_id: messageId,
    message: {
      message_id: messageId,
      from: { id, first_name: "Yahia", username: "yahia" },
      chat: { id, type: "private" },
      date: 1_700_000_000 + messageId,
      [mediaKey]: mediaKey === "photo" ? [{ file_id: "f1" }] : { file_id: "f2" },
    },
  };
}

async function postJson(path, body, headers = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

async function walkTelegramFlow() {
  const messages = ["Ahmed", "شقة", "سكني", "معايا 3 مليون", "التجمع الخامس", "01008920677", "تخطى", "صح"];
  let last = null;
  for (const [index, text] of messages.entries()) {
    last = await postJson("/api/telegram/webhook", telegramUpdate(text, { messageId: index + 2 }), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
  }
  return last;
}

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
  vi.spyOn(TelegramAdapter.prototype, "send").mockResolvedValue({ success: true, messageId: "tg-out" });
  vi.spyOn(WhatsAppAdapter.prototype, "send").mockResolvedValue({ success: true, messageId: "wa-out" });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function configureTelegram(enabled = true) {
  return upsertChannelConfig("demo", "telegram", {
    config: { botToken: "bot-token", webhookSecret: TELEGRAM_SECRET },
    enabled,
  });
}

async function configureWhatsApp(enabled = true) {
  return upsertChannelConfig("demo", "whatsapp", {
    config: {
      phoneNumberId: "123",
      accessToken: "token",
      verifyToken: WHATSAPP_VERIFY,
      appSecret: "wa-app-secret",
      approvedTemplates: ["lead_followup"],
    },
    enabled,
  });
}

describe("Telegram webhook", () => {
  it("rejects a webhook with an invalid secret token", async () => {
    await configureTelegram();
    const { response } = await postJson("/api/telegram/webhook", telegramUpdate("مرحبا"), {
      "x-telegram-bot-api-secret-token": "wrong",
    });
    expect(response.status).toBe(401);
    expect(await getChannelSession("demo", "telegram", "777")).toBeNull();
  });

  it("ignores a disabled channel without processing", async () => {
    await configureTelegram(false);
    const { response, json } = await postJson("/api/telegram/webhook", telegramUpdate("مرحبا"), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
    expect(response.status).toBe(200);
    expect(json).toMatchObject({ ok: true, skipped: "channel_disabled" });
    expect(await getChannelSession("demo", "telegram", "777")).toBeNull();
  });

  it("processes a message, replies and saves the lead after the full flow", async () => {
    await configureTelegram();
    const first = await postJson("/api/telegram/webhook", telegramUpdate("مرحبا"), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
    expect(first.response.status).toBe(200);
    expect(first.json.processed).toBe(1);
    expect(TelegramAdapter.prototype.send).toHaveBeenCalledWith(
      expect.objectContaining({ externalUserId: "777" }),
    );
    expect(await getChannelSession("demo", "telegram", "777")).toBeTruthy();

    const done = await walkTelegramFlow();
    expect(done.response.status).toBe(200);
    const { leads } = await getLeads({ tenantId: "demo" });
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ Source: "telegram", Phone: "01008920677", Name: "Ahmed" });
  });

  it("supports a tenant path segment", async () => {
    await configureTelegram();
    const { response } = await postJson("/api/telegram/webhook/demo", telegramUpdate("مرحبا"), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
    expect(response.status).toBe(200);
  });

  it("returns 200 with a skip when the tenant has no channel config", async () => {
    const { response, json } = await postJson("/api/telegram/webhook", telegramUpdate("مرحبا"));
    expect(response.status).toBe(200);
    expect(json).toMatchObject({ ok: true, skipped: "channel_not_configured" });
  });
});

describe("WhatsApp webhook", () => {
  it("answers the verification challenge", async () => {
    await configureWhatsApp();
    const response = await fetch(
      `${baseUrl}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${WHATSAPP_VERIFY}&hub.challenge=42`,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("42");
  });

  it("rejects a wrong verification token", async () => {
    await configureWhatsApp();
    const response = await fetch(
      `${baseUrl}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42`,
    );
    expect(response.status).toBe(403);
  });

  it("processes a message and saves a WhatsApp lead", async () => {
    await configureWhatsApp();
    const seen = [];
    for (const [index, text] of [
      "مرحبا",
      "Ahmed",
      "شقة",
      "سكني",
      "معايا 3 مليون",
      "التجمع الخامس",
      "01008920677",
      "تخطى",
      "صح",
    ].entries()) {
      const body = whatsappUpdate(text, { messageId: `wamid.${index}` });
      const { response, json } = await postJson(
        "/api/whatsapp/webhook",
        body,
        { "x-hub-signature-256": signWhatsAppBody(body) },
      );
      expect(response.status).toBe(200);
      seen.push(json);
    }
    const { leads } = await getLeads({ tenantId: "demo" });
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ Source: "whatsapp" });
    expect(seen.at(-1).processed).toBe(1);
  });

  it("keeps Telegram and WhatsApp sessions isolated for the same user", async () => {
    await configureTelegram();
    await configureWhatsApp();

    await postJson("/api/telegram/webhook", telegramUpdate("مرحبا"), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
    await postJson("/api/telegram/webhook", telegramUpdate("Ahmed", { messageId: 2 }), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
    const waBody = whatsappUpdate("مرحبا", { id: "777" });
    await postJson("/api/whatsapp/webhook", waBody, {
      "x-hub-signature-256": signWhatsAppBody(waBody),
    });

    expect((await getChannelSession("demo", "telegram", "777")).state.conversationState.step).toBe(
      "propertyType",
    );
    expect((await getChannelSession("demo", "whatsapp", "777")).state.conversationState.step).toBe(
      "name",
    );
  });

  it("does not send a reply after STOP", async () => {
    await configureWhatsApp();
    const firstBody = whatsappUpdate("مرحبا");
    await postJson("/api/whatsapp/webhook", firstBody, {
      "x-hub-signature-256": signWhatsAppBody(firstBody),
    });
    vi.mocked(WhatsAppAdapter.prototype.send).mockClear();

    const stopBody = whatsappUpdate("STOP", { messageId: "w2" });
    const { response } = await postJson("/api/whatsapp/webhook", stopBody, {
      "x-hub-signature-256": signWhatsAppBody(stopBody),
    });
    expect(response.status).toBe(200);
    expect(WhatsAppAdapter.prototype.send).not.toHaveBeenCalled();
    expect((await getChannelSession("demo", "whatsapp", "2010")).optedOut).toBe(true);
  });

  describe("WhatsApp legacy row without appSecret — security isolation", () => {
    const WHATSAPP_APP_SECRET = "legacy-server-secret";
    const LEGACY_WA_CONFIG = {
      phoneNumberId: "123",
      accessToken: "token",
      verifyToken: "wa-verify",
      approvedTemplates: ["lead_followup"],
      // appSecret intentionally omitted — legacy row
    };

    beforeEach(() => {
      // Ensure no env fallback can make these tests pass
      delete process.env.WHATSAPP_APP_SECRET;
    });

    it("rejects POST 401 when tenant row has no appSecret property (legacy)", async () => {
      // Direct DB insert bypassing enablement validation (legacy row)
      await upsertChannelConfig("demo", "whatsapp", {
        config: LEGACY_WA_CONFIG,
        enabled: true,
      });

      const body = whatsappUpdate("مرحبا", { messageId: "legacy-1" });
      const { response, json } = await postJson("/api/whatsapp/webhook", body, {});

      expect(response.status).toBe(401);
      expect(json).toMatchObject({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
      expect(await getChannelSession("demo", "whatsapp", "2010")).toBeNull();
      const { leads } = await getLeads({ tenantId: "demo" });
      expect(leads).toHaveLength(0);
      expect(WhatsAppAdapter.prototype.send).not.toHaveBeenCalled();
    });

    it("rejects POST 401 when tenant row has explicit empty appSecret (legacy)", async () => {
      await upsertChannelConfig("demo", "whatsapp", {
        config: { ...LEGACY_WA_CONFIG, appSecret: "" },
        enabled: true,
      });

      const body = whatsappUpdate("مرحبا", { messageId: "legacy-2" });
      const { response, json } = await postJson("/api/whatsapp/webhook", body, {});

      expect(response.status).toBe(401);
      expect(json).toMatchObject({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
      expect(await getChannelSession("demo", "whatsapp", "2010")).toBeNull();
      const { leads } = await getLeads({ tenantId: "demo" });
      expect(leads).toHaveLength(0);
      expect(WhatsAppAdapter.prototype.send).not.toHaveBeenCalled();
    });

    it("rejects POST 401 with wrong x-hub-signature-256 (valid appSecret, invalid signature)", async () => {
      const validAppSecret = "tenant-specific-secret";
      await upsertChannelConfig("demo", "whatsapp", {
        config: { ...LEGACY_WA_CONFIG, appSecret: validAppSecret },
        enabled: true,
      });

      const body = whatsappUpdate("مرحبا", { messageId: "legacy-3" });
      const { response, json } = await postJson("/api/whatsapp/webhook", body, {
        "x-hub-signature-256": "sha256=wrong-signature",
      });

      expect(response.status).toBe(401);
      expect(json).toMatchObject({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
      expect(await getChannelSession("demo", "whatsapp", "2010")).toBeNull();
      const { leads } = await getLeads({ tenantId: "demo" });
      expect(leads).toHaveLength(0);
      expect(WhatsAppAdapter.prototype.send).not.toHaveBeenCalled();
    });

    it("still works when tenant row has valid per-tenant appSecret", async () => {
      await upsertChannelConfig("demo", "whatsapp", {
        config: { ...LEGACY_WA_CONFIG, appSecret: "tenant-specific-secret" },
        enabled: true,
      });

      const body = whatsappUpdate("مرحبا", { messageId: "legacy-4" });
      const signature = "sha256=" + crypto.createHmac("sha256", "tenant-specific-secret").update(JSON.stringify(body)).digest("hex");
      const { response, json } = await postJson("/api/whatsapp/webhook", body, {
        "x-hub-signature-256": signature,
      });

      expect(response.status).toBe(200);
      expect(json.ok).toBe(true);
    });
  });
});

describe("channel hardening", () => {
  it("ignores a duplicate Telegram message id without replies or side effects", async () => {
    await configureTelegram();
    const first = await postJson("/api/telegram/webhook", telegramUpdate("مرحبا", { messageId: 50 }), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
    expect(first.response.status).toBe(200);
    expect(first.json.results[0]).toMatchObject({ ok: true, skipped: false, sent: true });
    expect(TelegramAdapter.prototype.send).toHaveBeenCalledTimes(1);
    expect(await getChannelStats("demo", "telegram")).toMatchObject({ messages: 2 });

    vi.mocked(TelegramAdapter.prototype.send).mockClear();
    const duplicate = await postJson(
      "/api/telegram/webhook",
      telegramUpdate("مرحبا", { messageId: 50 }),
      { "x-telegram-bot-api-secret-token": TELEGRAM_SECRET },
    );
    expect(duplicate.response.status).toBe(200);
    expect(duplicate.json.results[0]).toMatchObject({ ok: true, skipped: true });
    expect(TelegramAdapter.prototype.send).not.toHaveBeenCalled();
    expect(await getChannelStats("demo", "telegram")).toMatchObject({ messages: 2 });
    expect((await getChannelSession("demo", "telegram", "777")).state.conversationState.step).toBe(
      "name",
    );
    const { leads } = await getLeads({ tenantId: "demo" });
    expect(leads).toHaveLength(0);
  });

  it("ignores a duplicate WhatsApp message id without replies or side effects", async () => {
    await configureWhatsApp();
    const body = whatsappUpdate("مرحبا", { messageId: "wamid.dup" });
    const first = await postJson("/api/whatsapp/webhook", body, {
      "x-hub-signature-256": signWhatsAppBody(body),
    });
    expect(first.response.status).toBe(200);
    expect(first.json.results[0]).toMatchObject({ ok: true, skipped: false, sent: true });
    expect(WhatsAppAdapter.prototype.send).toHaveBeenCalledTimes(1);

    const duplicate = await postJson("/api/whatsapp/webhook", body, {
      "x-hub-signature-256": signWhatsAppBody(body),
    });
    expect(duplicate.response.status).toBe(200);
    expect(duplicate.json.results[0]).toMatchObject({ ok: true, skipped: true });
    expect(WhatsAppAdapter.prototype.send).toHaveBeenCalledTimes(1);
    expect((await getChannelSession("demo", "whatsapp", "2010")).state.conversationState.step).toBe(
      "name",
    );
    const { leads } = await getLeads({ tenantId: "demo" });
    expect(leads).toHaveLength(0);
  });

  it("replies with the Arabic media redirect for a caption-less WhatsApp image", async () => {
    await configureWhatsApp();
    const body = whatsappUpdate("", { messageId: "wamid.img" }, { type: "image" });
    const { response, json } = await postJson("/api/whatsapp/webhook", body, {
      "x-hub-signature-256": signWhatsAppBody(body),
    });
    expect(response.status).toBe(200);
    expect(json.processed).toBe(1);
    expect(WhatsAppAdapter.prototype.send).toHaveBeenCalledTimes(1);
    expect(WhatsAppAdapter.prototype.send).toHaveBeenCalledWith(
      expect.objectContaining({ message: MEDIA_ONLY_REPLY }),
    );
    const { leads } = await getLeads({ tenantId: "demo" });
    expect(leads).toHaveLength(0);
    expect(
      (await getChannelSession("demo", "whatsapp", "2010"))?.state?.conversationState,
    ).toBeUndefined();

    // A redelivered media webhook is deduped like a text message.
    const duplicate = await postJson("/api/whatsapp/webhook", body, {
      "x-hub-signature-256": signWhatsAppBody(body),
    });
    expect(duplicate.response.status).toBe(200);
    expect(duplicate.json.results[0]).toMatchObject({ ok: true, skipped: true });
    expect(WhatsAppAdapter.prototype.send).toHaveBeenCalledTimes(1);
  });

  it("treats a WhatsApp image caption as text and continues the flow", async () => {
    await configureWhatsApp();
    const body = whatsappUpdate("", { messageId: "wamid.cap" }, {
      type: "image",
      body: { caption: "دي شقة في التجمع" },
    });
    const { response, json } = await postJson("/api/whatsapp/webhook", body, {
      "x-hub-signature-256": signWhatsAppBody(body),
    });
    expect(response.status).toBe(200);
    expect(json.results[0]).toMatchObject({ ok: true, skipped: false });
    expect(WhatsAppAdapter.prototype.send).not.toHaveBeenCalledWith(
      expect.objectContaining({ message: MEDIA_ONLY_REPLY }),
    );
  });

  it("replies with the Arabic media redirect for a caption-less Telegram photo", async () => {
    await configureTelegram();
    const { response, json } = await postJson(
      "/api/telegram/webhook",
      telegramMediaUpdate("photo", { messageId: 90 }),
      { "x-telegram-bot-api-secret-token": TELEGRAM_SECRET },
    );
    expect(response.status).toBe(200);
    expect(json.processed).toBe(1);
    expect(TelegramAdapter.prototype.send).toHaveBeenCalledTimes(1);
    expect(TelegramAdapter.prototype.send).toHaveBeenCalledWith(
      expect.objectContaining({ message: MEDIA_ONLY_REPLY }),
    );
    const { leads } = await getLeads({ tenantId: "demo" });
    expect(leads).toHaveLength(0);
    expect(
      (await getChannelSession("demo", "telegram", "777"))?.state?.conversationState,
    ).toBeUndefined();
  });

  it("uses the tenant greeting as the first Telegram reply and keeps the flow after", async () => {
    await configureTelegram();
    await updateTenant("demo", { config: { greeting: "أهلاً بيك في YS Aqar 🏠" } });

    const first = await postJson("/api/telegram/webhook", telegramUpdate("مرحبا", { messageId: 60 }), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
    expect(first.response.status).toBe(200);
    expect(TelegramAdapter.prototype.send).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ message: "أهلاً بيك في YS Aqar 🏠" }),
    );

    const second = await postJson("/api/telegram/webhook", telegramUpdate("Ahmed", { messageId: 61 }), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
    expect(second.response.status).toBe(200);
    expect(TelegramAdapter.prototype.send).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ message: expect.stringContaining("نوع العقار") }),
    );
  });

  it("uses the tenant greeting as the first WhatsApp reply", async () => {
    await configureWhatsApp();
    await updateTenant("demo", { config: { greeting: "أهلاً بيك في YS Aqar 🏠" } });

    const body = whatsappUpdate("مرحبا", { messageId: "wamid.greet" });
    const { response } = await postJson("/api/whatsapp/webhook", body, {
      "x-hub-signature-256": signWhatsAppBody(body),
    });
    expect(response.status).toBe(200);
    expect(WhatsAppAdapter.prototype.send).toHaveBeenCalledWith(
      expect.objectContaining({ message: "أهلاً بيك في YS Aqar 🏠" }),
    );
  });

  it("falls back to the template greeting when the tenant greeting is unset", async () => {
    await configureTelegram();
    const first = await postJson("/api/telegram/webhook", telegramUpdate("مرحبا", { messageId: 70 }), {
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    });
    expect(first.response.status).toBe(200);
    expect(TelegramAdapter.prototype.send).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("المساعد العقاري") }),
    );
  });
});

describe("channel listing", () => {
  it("stores the configured channels for the tenant", async () => {
    await configureTelegram();
    await configureWhatsApp();
    const channels = await listChannelConfigs("demo");
    expect(channels.map((channel) => channel.channel).sort()).toEqual(["telegram", "whatsapp"]);
  });
});
