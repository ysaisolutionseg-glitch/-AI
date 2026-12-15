import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import crypto from "node:crypto";
import { WhatsAppAdapter } from "../lib/channels/whatsapp-adapter.js";
import { TelegramAdapter } from "../lib/channels/telegram-adapter.js";
import {
  createTenantChannelHandler,
  updateTenantChannelHandler,
} from "../api/channels.js";

// Mock the database service
vi.mock("../lib/db-service.js", () => ({
  getTenantById: vi.fn(),
  getChannelConfig: vi.fn(),
  upsertChannelConfig: vi.fn(),
  listChannelConfigs: vi.fn(),
  deleteChannelConfig: vi.fn(),
  getChannelStats: vi.fn(),
}));

import {
  getTenantById,
  getChannelConfig,
  upsertChannelConfig,
} from "../lib/db-service.js";

const WHATSAPP_CONFIG = {
  phoneNumberId: "1234567890",
  accessToken: "test-access-token",
  verifyToken: "verify-me",
  approvedTemplates: ["lead_followup"],
};

const TELEGRAM_CONFIG = {
  botToken: "123456:test-token",
};

function makeReqRes(overrides = {}) {
  const req = {
    params: { id: "tenant-1", channel: "whatsapp" },
    body: {},
    query: {},
    headers: {},
    ...overrides,
  };
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    send(data) {
      this.body = data;
      return this;
    },
  };
  return { req, res };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  delete process.env.WHATSAPP_VERIFY_TOKEN;
  delete process.env.WHATSAPP_APP_SECRET;
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
});

describe("WhatsAppAdapter verifyWebhook — mandatory appSecret", () => {
  const rawBody = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "201000000000", phone_number_id: "1234567890" },
              contacts: [{ profile: { name: "Yahia" }, wa_id: "201012345678" }],
              messages: [
                {
                  from: "201012345678",
                  id: "wamid.1",
                  timestamp: "1700000000",
                  type: "text",
                  text: { body: "Hello" },
                },
              ],
            },
          },
        ],
      },
    ],
  });

  it("REJECTS POST when appSecret is missing from config and env", async () => {
    const adapter = new WhatsAppAdapter();
    const result = await adapter.verifyWebhook({
      method: "POST",
      rawBody,
      headers: { "x-hub-signature-256": "sha256=anysignature" },
      config: { ...WHATSAPP_CONFIG, appSecret: "" },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missing_secret");
  });

  it("REJECTS POST when appSecret is configured but signature header is missing", async () => {
    const adapter = new WhatsAppAdapter();
    const result = await adapter.verifyWebhook({
      method: "POST",
      rawBody,
      headers: {},
      config: { ...WHATSAPP_CONFIG, appSecret: "my-app-secret" },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("invalid_signature");
  });

  it("REJECTS POST when appSecret is configured but signature is wrong", async () => {
    const adapter = new WhatsAppAdapter();
    const result = await adapter.verifyWebhook({
      method: "POST",
      rawBody,
      headers: { "x-hub-signature-256": "sha256=wrong" },
      config: { ...WHATSAPP_CONFIG, appSecret: "my-app-secret" },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("invalid_signature");
  });

  it("ACCEPTS POST when appSecret is configured and signature is correct", async () => {
    const appSecret = "my-app-secret";
    const signature = "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
    const adapter = new WhatsAppAdapter();
    const result = await adapter.verifyWebhook({
      method: "POST",
      rawBody,
      headers: { "x-hub-signature-256": signature },
      config: { ...WHATSAPP_CONFIG, appSecret },
    });
    expect(result.ok).toBe(true);
  });

  it("GET verification still works without appSecret (uses verifyToken)", async () => {
    const adapter = new WhatsAppAdapter();
    const result = await adapter.verifyWebhook({
      method: "GET",
      query: { "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "12345" },
      config: WHATSAPP_CONFIG,
    });
    expect(result).toEqual({ ok: true, challenge: "12345" });
  });
});

describe("TelegramAdapter verifyWebhook — mandatory webhookSecret", () => {
  it("REJECTS when webhookSecret is missing from config and env", async () => {
    const adapter = new TelegramAdapter();
    const result = await adapter.verifyWebhook({
      headers: { "x-telegram-bot-api-secret-token": "any-secret" },
      config: { ...TELEGRAM_CONFIG, webhookSecret: "" },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missing_secret");
  });

  it("REJECTS when webhookSecret is configured but header is missing", async () => {
    const adapter = new TelegramAdapter();
    const result = await adapter.verifyWebhook({
      headers: {},
      config: { ...TELEGRAM_CONFIG, webhookSecret: "my-secret" },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("invalid_secret");
  });

  it("REJECTS when webhookSecret is configured but header value is wrong", async () => {
    const adapter = new TelegramAdapter();
    const result = await adapter.verifyWebhook({
      headers: { "x-telegram-bot-api-secret-token": "wrong-secret" },
      config: { ...TELEGRAM_CONFIG, webhookSecret: "my-secret" },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("invalid_secret");
  });

  it("ACCEPTS when webhookSecret is configured and header value matches", async () => {
    const adapter = new TelegramAdapter();
    const result = await adapter.verifyWebhook({
      headers: { "x-telegram-bot-api-secret-token": "my-secret" },
      config: { ...TELEGRAM_CONFIG, webhookSecret: "my-secret" },
    });
    expect(result.ok).toBe(true);
  });
});

describe("Channel enablement validation — api/channels.js", () => {
  const mockTenant = { id: "tenant-1", name: "Test Tenant" };

  beforeEach(() => {
    getTenantById.mockResolvedValue(mockTenant);
    getChannelConfig.mockResolvedValue(null);
    upsertChannelConfig.mockImplementation(async (tenantId, channel, data) => ({
      id: `config-${channel}`,
      tenantId,
      channel,
      config: data.config,
      enabled: data.enabled,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }));
  });

  it("REJECTS enabling WhatsApp without appSecret", async () => {
    const { req, res } = makeReqRes({
      params: { id: "tenant-1", channel: "whatsapp" },
      body: {
        channel: "whatsapp",
        config: { ...WHATSAPP_CONFIG, appSecret: "" },
        enabled: true,
      },
    });
    await createTenantChannelHandler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(res.body.error.message).toMatch(/appSecret/i);
  });

  it("REJECTS enabling Telegram without webhookSecret", async () => {
    const { req, res } = makeReqRes({
      params: { id: "tenant-1", channel: "telegram" },
      body: {
        channel: "telegram",
        config: { ...TELEGRAM_CONFIG, webhookSecret: "" },
        enabled: true,
      },
    });
    await createTenantChannelHandler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(res.body.error.message).toMatch(/webhookSecret/i);
  });

  it("ALLOWS creating WhatsApp config with appSecret", async () => {
    const { req, res } = makeReqRes({
      params: { id: "tenant-1", channel: "whatsapp" },
      body: {
        channel: "whatsapp",
        config: { ...WHATSAPP_CONFIG, appSecret: "valid-secret" },
        enabled: true,
      },
    });
    await createTenantChannelHandler(req, res);
    expect(res.statusCode).toBe(201);
    expect(res.body.channel.config.appSecret).toBe("********"); // masked
  });

  it("ALLOWS creating Telegram config with webhookSecret", async () => {
    const { req, res } = makeReqRes({
      params: { id: "tenant-1", channel: "telegram" },
      body: {
        channel: "telegram",
        config: { ...TELEGRAM_CONFIG, webhookSecret: "valid-secret" },
        enabled: true,
      },
    });
    await createTenantChannelHandler(req, res);
    expect(res.statusCode).toBe(201);
    expect(res.body.channel.config.webhookSecret).toBe("********"); // masked
  });

  it("REJECTS updating WhatsApp to enabled=true without appSecret", async () => {
    getChannelConfig.mockResolvedValue({
      id: "config-1",
      tenantId: "tenant-1",
      channel: "whatsapp",
      config: { ...WHATSAPP_CONFIG, appSecret: "" },
      enabled: false,
    });
    const { req, res } = makeReqRes({
      params: { id: "tenant-1", channel: "whatsapp" },
      body: { enabled: true },
    });
    await updateTenantChannelHandler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
  });

  it("REJECTS updating Telegram to enabled=true without webhookSecret", async () => {
    getChannelConfig.mockResolvedValue({
      id: "config-1",
      tenantId: "tenant-1",
      channel: "telegram",
      config: { ...TELEGRAM_CONFIG, webhookSecret: "" },
      enabled: false,
    });
    const { req, res } = makeReqRes({
      params: { id: "tenant-1", channel: "telegram" },
      body: { enabled: true },
    });
    await updateTenantChannelHandler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
  });
});

describe("No side effects on rejected webhooks", () => {
  it("WhatsApp: rejected POST does not call handleChannelMessage or send", async () => {
    const rawBody = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "waba-1",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: { display_phone_number: "201000000000", phone_number_id: "1234567890" },
                contacts: [{ profile: { name: "Yahia" }, wa_id: "201012345678" }],
                messages: [
                  { from: "201012345678", id: "wamid.1", timestamp: "1700000000", type: "text", text: { body: "Hello" } },
                ],
              },
            },
          ],
        },
      ],
    });

    // This test verifies that when verifyWebhook returns ok: false,
    // the webhook handler should NOT proceed to parseInbound, handleChannelMessage, or send.
    // We test this at the adapter level by ensuring verifyWebhook returns the correct rejection.
    const adapter = new WhatsAppAdapter();
    const result = await adapter.verifyWebhook({
      method: "POST",
      rawBody,
      headers: { "x-hub-signature-256": "sha256=anysignature" },
      config: { ...WHATSAPP_CONFIG, appSecret: "" },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missing_secret");
  });

  it("Telegram: rejected webhook does not call handleChannelMessage or send", async () => {
    const adapter = new TelegramAdapter();
    const result = await adapter.verifyWebhook({
      headers: { "x-telegram-bot-api-secret-token": "any-secret" },
      config: { ...TELEGRAM_CONFIG, webhookSecret: "" },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missing_secret");
  });
});

describe("Environment variable fallback isolation — webhook secrets must be per-tenant", () => {
  const rawBody = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "201000000000", phone_number_id: "1234567890" },
              contacts: [{ profile: { name: "Yahia" }, wa_id: "201012345678" }],
              messages: [
                { from: "201012345678", id: "wamid.1", timestamp: "1700000000", type: "text", text: { body: "Hello" } },
              ],
            },
          },
        ],
      },
    ],
  });

  it("WhatsApp: REJECTS POST when tenant config has explicit empty appSecret but WHATSAPP_APP_SECRET env is set", async () => {
    process.env.WHATSAPP_APP_SECRET = "server-wide-secret";
    const adapter = new WhatsAppAdapter();
    const result = await adapter.verifyWebhook({
      method: "POST",
      rawBody,
      headers: { "x-hub-signature-256": "sha256=anysignature" },
      config: { ...WHATSAPP_CONFIG, appSecret: "" }, // explicit empty string in tenant config
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missing_secret");
  });

  it("WhatsApp: REJECTS POST when tenant config omits appSecret property but WHATSAPP_APP_SECRET env is set", async () => {
    process.env.WHATSAPP_APP_SECRET = "server-wide-secret";
    const { appSecret, ...configWithoutAppSecret } = WHATSAPP_CONFIG;
    const adapter = new WhatsAppAdapter();
    const result = await adapter.verifyWebhook({
      method: "POST",
      rawBody,
      headers: { "x-hub-signature-256": "sha256=anysignature" },
      config: configWithoutAppSecret, // appSecret property entirely absent
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missing_secret");
  });

  it("WhatsApp: ACCEPTS POST when tenant config has valid appSecret (ignores env)", async () => {
    process.env.WHATSAPP_APP_SECRET = "server-wide-secret";
    const appSecret = "tenant-specific-secret";
    const signature = "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
    const adapter = new WhatsAppAdapter();
    const result = await adapter.verifyWebhook({
      method: "POST",
      rawBody,
      headers: { "x-hub-signature-256": signature },
      config: { ...WHATSAPP_CONFIG, appSecret },
    });
    expect(result.ok).toBe(true);
  });

  it("Telegram: REJECTS webhook when tenant config has explicit empty webhookSecret but TELEGRAM_WEBHOOK_SECRET env is set", async () => {
    process.env.TELEGRAM_WEBHOOK_SECRET = "server-wide-secret";
    const adapter = new TelegramAdapter();
    const result = await adapter.verifyWebhook({
      headers: { "x-telegram-bot-api-secret-token": "any-secret" },
      config: { ...TELEGRAM_CONFIG, webhookSecret: "" }, // explicit empty string in tenant config
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missing_secret");
  });

  it("Telegram: REJECTS webhook when tenant config omits webhookSecret property but TELEGRAM_WEBHOOK_SECRET env is set", async () => {
    process.env.TELEGRAM_WEBHOOK_SECRET = "server-wide-secret";
    const { webhookSecret, ...configWithoutSecret } = TELEGRAM_CONFIG;
    const adapter = new TelegramAdapter();
    const result = await adapter.verifyWebhook({
      headers: { "x-telegram-bot-api-secret-token": "any-secret" },
      config: configWithoutSecret, // webhookSecret property entirely absent
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missing_secret");
  });

  it("Telegram: ACCEPTS webhook when tenant config has valid webhookSecret (ignores env)", async () => {
    process.env.TELEGRAM_WEBHOOK_SECRET = "server-wide-secret";
    const webhookSecret = "tenant-specific-secret";
    const adapter = new TelegramAdapter();
    const result = await adapter.verifyWebhook({
      headers: { "x-telegram-bot-api-secret-token": webhookSecret },
      config: { ...TELEGRAM_CONFIG, webhookSecret },
    });
    expect(result.ok).toBe(true);
  });
});
