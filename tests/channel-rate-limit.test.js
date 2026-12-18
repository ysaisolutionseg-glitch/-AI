import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

// Must run before config.js is imported (vi.hoisted executes before imports).
vi.hoisted(() => {
  process.env.CHAT_RATE_LIMIT_MAX = "3";
  process.env.CHAT_RATE_LIMIT_WINDOW_MS = "60000";
});

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { resetMockDb, upsertChannelConfig } from "./helpers/mock-db.js";

let server;
let baseUrl;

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

function telegramUpdate(messageId) {
  return {
    update_id: messageId,
    message: {
      message_id: messageId,
      from: { id: 777, first_name: "Yahia" },
      chat: { id: 777, type: "private" },
      date: 1_700_000_000 + messageId,
      text: "مرحبا",
    },
  };
}

async function postTelegram(messageId) {
  const response = await fetch(`${baseUrl}/api/telegram/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-telegram-bot-api-secret-token": TELEGRAM_SECRET,
    },
    body: JSON.stringify(telegramUpdate(messageId)),
  });
  const json = await response.json().catch(() => null);
  return { response, json };
}

describe("channel webhooks — rate limiting", () => {
  it("rate limits webhook POST bursts from the same IP", async () => {
    await upsertChannelConfig("demo", "telegram", {
      config: { botToken: "bot-token", webhookSecret: TELEGRAM_SECRET },
      enabled: true,
    });

    // The limiter allows 3 requests per window for this file (vi.hoisted env).
    for (let messageId = 1; messageId <= 3; messageId += 1) {
      const { response } = await postTelegram(messageId);
      expect(response.status).toBe(200);
    }

    const { response, json } = await postTelegram(4);
    expect(response.status).toBe(429);
    expect(response.headers.get("content-type") || "").toContain("application/json");
    expect(json.error.code).toBe("RATE_LIMITED");
    expect(json.message).toBe("أرسلت طلبات كثيرة — انتظر قليلاً وحاول مرة أخرى");
  });

  it("keeps the WhatsApp verification GET outside the webhook rate limit", async () => {
    await upsertChannelConfig("demo", "whatsapp", {
      config: { phoneNumberId: "123", accessToken: "token", verifyToken: "wa-verify" },
      enabled: true,
    });

    // The POST budget is already exhausted by the previous test; the GET
    // verification endpoint must stay reachable for Meta.
    const response = await fetch(
      `${baseUrl}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wa-verify&hub.challenge=42`,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("42");
  });
});
