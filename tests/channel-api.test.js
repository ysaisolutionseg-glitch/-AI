import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb } from "./helpers/mock-db.js";
import { getChannelConfig, upsertChannelConfig } from "../lib/db-service.js";
import { TelegramAdapter } from "../lib/channels/telegram-adapter.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;
const MASK = "********";

async function request(path, { method = "GET", body, auth = true } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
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
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/channels", () => {
  it("lists registered channels with capabilities and no secrets", async () => {
    const { response, json } = await request("/api/channels", { auth: false });
    expect(response.status).toBe(200);
    const names = json.channels.map((channel) => channel.channel);
    expect(names).toEqual(expect.arrayContaining(["web", "telegram", "whatsapp"]));
    const telegram = json.channels.find((channel) => channel.channel === "telegram");
    expect(telegram.capabilities.quickReplies).toBe(true);
    expect(telegram).not.toHaveProperty("config");
  });
});

describe("tenant channel management", () => {
  it("requires admin authentication", async () => {
    const { response } = await request("/api/tenants/demo/channels", { auth: false });
    expect(response.status).toBe(401);
  });

  it("always lists web plus configured channels with stats", async () => {
    await upsertChannelConfig("demo", "telegram", {
      config: { botToken: "secret-token" },
      enabled: true,
    });
    const { response, json } = await request("/api/tenants/demo/channels");
    expect(response.status).toBe(200);
    const web = json.channels.find((channel) => channel.channel === "web");
    const telegram = json.channels.find((channel) => channel.channel === "telegram");
    expect(web).toMatchObject({ enabled: true, stats: { leads: 0, messages: 0 } });
    expect(telegram.config.botToken).toBe(MASK);
    expect(telegram.stats).toEqual({ leads: 0, messages: 0 });
  });

  it("adds a channel and stores the real secret", async () => {
    const { response, json } = await request("/api/tenants/demo/channels", {
      method: "POST",
      body: { channel: "telegram", config: { botToken: "real-token", webhookSecret: "s3cret" }, enabled: true },
    });
    expect(response.status).toBe(201);
    expect(json.channel).toMatchObject({ channel: "telegram", enabled: true });
    expect(json.channel.config.botToken).toBe(MASK);
    expect(json.channel.config.webhookSecret).toBe(MASK);

    const stored = await getChannelConfig("demo", "telegram");
    expect(stored.config.botToken).toBe("real-token");
    expect(JSON.stringify(json)).not.toContain("real-token");
  });

  it("rejects unknown channels and tenants", async () => {
    const unknownChannel = await request("/api/tenants/demo/channels", {
      method: "POST",
      body: { channel: "pigeon", config: {} },
    });
    expect(unknownChannel.response.status).toBe(404);

    const unknownTenant = await request("/api/tenants/nope/channels", {
      method: "POST",
      body: { channel: "telegram", config: {} },
    });
    expect(unknownTenant.response.status).toBe(404);
  });

  it("refuses to create the built-in web channel", async () => {
    const { response } = await request("/api/tenants/demo/channels", {
      method: "POST",
      body: { channel: "web", config: {} },
    });
    expect(response.status).toBe(400);
  });

  it("patches config and preserves a masked secret", async () => {
    await request("/api/tenants/demo/channels", {
      method: "POST",
      body: { channel: "telegram", config: { botToken: "real-token", webhookSecret: "old-secret" } },
    });

    const patched = await request("/api/tenants/demo/channels/telegram", {
      method: "PATCH",
      body: { enabled: false, config: { botToken: MASK, webhookSecret: "new-secret" } },
    });
    expect(patched.response.status).toBe(200);
    expect(patched.json.channel.enabled).toBe(false);
    expect(patched.json.channel.config.botToken).toBe(MASK);

    const stored = await getChannelConfig("demo", "telegram");
    expect(stored.config.botToken).toBe("real-token");
    expect(stored.config.webhookSecret).toBe("new-secret");
  });

  it("returns 404 when patching or deleting an unconfigured channel", async () => {
    const patch = await request("/api/tenants/demo/channels/telegram", {
      method: "PATCH",
      body: { enabled: true },
    });
    expect(patch.response.status).toBe(404);
    const del = await request("/api/tenants/demo/channels/telegram", { method: "DELETE" });
    expect(del.response.status).toBe(404);
  });

  it("deletes a configured channel", async () => {
    await upsertChannelConfig("demo", "whatsapp", { config: { phoneNumberId: "1" } });
    const { response } = await request("/api/tenants/demo/channels/whatsapp", { method: "DELETE" });
    expect(response.status).toBe(200);
    expect(await getChannelConfig("demo", "whatsapp")).toBeNull();
  });

  it("isolates channels by tenant", async () => {
    await request("/api/tenants/demo/channels", {
      method: "POST",
      body: { channel: "telegram", config: { botToken: "a" } },
    });
    const { json } = await request("/api/tenants/demo/channels");
    expect(json.channels.filter((channel) => channel.channel === "telegram")).toHaveLength(1);
  });
});

describe("POST /api/channels/:channel/test", () => {
  it("skips a test when the channel is not configured", async () => {
    const { response, json } = await request("/api/channels/telegram/test", {
      method: "POST",
      body: { tenantId: "demo", externalUserId: "777", message: "test" },
    });
    expect(response.status).toBe(200);
    expect(json).toMatchObject({ success: false, skipped: true, error: "TELEGRAM_NOT_CONFIGURED" });
  });

  it("sends a test message through the configured adapter", async () => {
    await upsertChannelConfig("demo", "telegram", {
      config: { botToken: "token" },
      enabled: true,
    });
    const send = vi
      .spyOn(TelegramAdapter.prototype, "send")
      .mockResolvedValue({ success: true, messageId: "42" });

    const { response, json } = await request("/api/channels/telegram/test", {
      method: "POST",
      body: { tenantId: "demo", externalUserId: "777", message: "اختبار" },
    });
    expect(response.status).toBe(200);
    expect(json).toMatchObject({ success: true, messageId: "42" });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ externalUserId: "777", message: "اختبار", config: { botToken: "token" } }),
    );
  });

  it("rejects an unknown channel", async () => {
    const { response } = await request("/api/channels/pigeon/test", {
      method: "POST",
      body: { tenantId: "demo", externalUserId: "1" },
    });
    expect(response.status).toBe(404);
  });

  it("requires a target external user id", async () => {
    await upsertChannelConfig("demo", "telegram", { config: { botToken: "token" } });
    const { response } = await request("/api/channels/telegram/test", {
      method: "POST",
      body: { tenantId: "demo", message: "hi" },
    });
    expect(response.status).toBe(400);
  });
});
