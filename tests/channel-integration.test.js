import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import crypto from "node:crypto";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { resetMockDb } from "./helpers/mock-db.js";
import {
  getChannelSession,
  getLeads,
  listChannelConfigs,
  upsertChannelConfig,
} from "../lib/db-service.js";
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

function whatsappUpdate(text, { id = "2010", messageId = "wamid.1" } = {}) {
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
                { from: id, id: messageId, timestamp: "1700000000", type: "text", text: { body: text } },
              ],
            },
          },
        ],
      },
    ],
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
  const messages = ["Ahmed", "شقة", "سكني", "معايا 3 مليون", "التجمع الخامس", "01008920677", "صح"];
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

describe("channel listing", () => {
  it("stores the configured channels for the tenant", async () => {
    await configureTelegram();
    await configureWhatsApp();
    const channels = await listChannelConfigs("demo");
    expect(channels.map((channel) => channel.channel).sort()).toEqual(["telegram", "whatsapp"]);
  });
});
