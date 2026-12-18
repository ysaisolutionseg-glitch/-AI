import { describe, it, expect, vi, afterEach } from "vitest";
import { TelegramAdapter } from "../lib/channels/telegram-adapter.js";
import { setWebhook, getWebhookInfo, deleteWebhook } from "../lib/channels/telegram-setup.js";

const TOKEN = "123456:test-token";

const telegramUpdate = {
  update_id: 100,
  message: {
    message_id: 55,
    from: { id: 777, first_name: "Yahia", last_name: "S", username: "yahia" },
    chat: { id: 777, type: "private" },
    date: 1_700_000_000,
    text: "عايز شقة",
  },
};

function mockFetch(responseBody, { ok = true, status = 200 } = {}) {
  const fetchMock = vi.fn(async () => ({
    ok,
    status,
    json: async () => responseBody,
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
});

describe("TelegramAdapter", () => {
  it("is configured from the tenant config or environment", () => {
    const adapter = new TelegramAdapter();
    expect(adapter.isConfigured({ botToken: TOKEN })).toBe(true);
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    expect(adapter.isConfigured({})).toBe(true);
    expect(adapter.isConfigured({ botToken: "" })).toBe(false);
  });

  it("supports quick replies and the Telegram text limit", () => {
    const caps = new TelegramAdapter().capabilities();
    expect(caps.quickReplies).toBe(true);
    expect(caps.maxTextLength).toBe(4096);
  });

  it("rejects webhooks when no secret is configured", async () => {
    const result = await new TelegramAdapter().verifyWebhook({ headers: {} });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("missing_secret");
  });

  it("rejects a webhook with the wrong secret token", async () => {
    const adapter = new TelegramAdapter();
    const config = { webhookSecret: "right-secret" };
    await expect(
      adapter.verifyWebhook({ headers: { "x-telegram-bot-api-secret-token": "wrong" }, config }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      adapter.verifyWebhook({ headers: { "x-telegram-bot-api-secret-token": "right-secret" }, config }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("rejects a webhook with a prefix of the secret", async () => {
    const adapter = new TelegramAdapter();
    const config = { webhookSecret: "right-secret" };
    await expect(
      adapter.verifyWebhook({ headers: { "x-telegram-bot-api-secret-token": "right-secr" }, config }),
    ).resolves.toMatchObject({ ok: false });
  });

  it("rejects a webhook with a longer secret", async () => {
    const adapter = new TelegramAdapter();
    const config = { webhookSecret: "right-secret" };
    await expect(
      adapter.verifyWebhook({ headers: { "x-telegram-bot-api-secret-token": "right-secret-extra" }, config }),
    ).resolves.toMatchObject({ ok: false });
  });

  it("parses a text message and extracts the profile name", () => {
    const { messages } = new TelegramAdapter().parseInbound(telegramUpdate);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      channel: "telegram",
      externalUserId: "777",
      externalMessageId: "55",
      message: "عايز شقة",
      quickReply: null,
      profile: { id: "777", name: "Yahia S", username: "yahia" },
    });
    expect(messages[0].timestamp).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it("parses a phone contact share", () => {
    const update = {
      message: {
        message_id: 56,
        from: { id: 777, first_name: "Yahia" },
        contact: { phone_number: "+201012345678", first_name: "Yahia" },
        date: 1_700_000_001,
      },
    };
    const { messages } = new TelegramAdapter().parseInbound(update);
    expect(messages[0].message).toBe("+201012345678");
    expect(messages[0].metadata.contact).toBe(true);
  });

  it("parses callback query quick replies", () => {
    const update = {
      callback_query: {
        id: "cb-1",
        from: { id: 777, first_name: "Yahia" },
        data: "شقة",
      },
    };
    const { messages } = new TelegramAdapter().parseInbound(update);
    expect(messages[0]).toMatchObject({
      externalUserId: "777",
      externalMessageId: "cb-1",
      message: "شقة",
      quickReply: "شقة",
    });
  });

  it("keeps a caption-less media message flagged for the Arabic redirect", () => {
    const update = {
      update_id: 101,
      message: {
        message_id: 57,
        from: { id: 777, first_name: "Yahia" },
        chat: { id: 777, type: "private" },
        date: 1_700_000_002,
        photo: [{ file_id: "f1" }],
      },
    };
    const { messages } = new TelegramAdapter().parseInbound(update);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      channel: "telegram",
      externalUserId: "777",
      externalMessageId: "57",
      message: "",
      metadata: { mediaOnly: true },
    });
  });

  it("keeps a captioned video as a text message, not media-only", () => {
    const update = {
      update_id: 102,
      message: {
        message_id: 58,
        from: { id: 777, first_name: "Yahia" },
        chat: { id: 777, type: "private" },
        date: 1_700_000_003,
        video: { file_id: "f2" },
        caption: "اتفرج على الفيديو ده",
      },
    };
    const { messages } = new TelegramAdapter().parseInbound(update);
    expect(messages).toHaveLength(1);
    expect(messages[0].message).toBe("اتفرج على الفيديو ده");
    expect(messages[0].metadata.mediaOnly).toBeUndefined();
  });

  it("ignores unrelated updates", () => {
    expect(new TelegramAdapter().parseInbound({ update_id: 1 })).toEqual({ messages: [], statuses: [] });
    expect(new TelegramAdapter().parseInbound(null)).toEqual({ messages: [], statuses: [] });
  });

  it("sends a message with a one-time keyboard", async () => {
    const fetchMock = mockFetch({ ok: true, result: { message_id: 900 } });
    const result = await new TelegramAdapter().send({
      externalUserId: "777",
      message: "أهلاً",
      quickReplies: ["شقة", "فيلا"],
      config: { botToken: TOKEN },
    });

    expect(result).toMatchObject({ success: true, messageId: "900" });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    const body = JSON.parse(options.body);
    expect(body.chat_id).toBe("777");
    expect(body.text).toBe("أهلاً");
    expect(body.reply_markup.keyboard[0][0].text).toBe("شقة");
  });

  it("skips sending when the bot token is missing", async () => {
    const fetchMock = mockFetch({ ok: true });
    const result = await new TelegramAdapter().send({ externalUserId: "777", message: "hi", config: {} });
    expect(result).toMatchObject({ success: false, skipped: true, error: "TELEGRAM_NOT_CONFIGURED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports provider errors without throwing", async () => {
    mockFetch({ ok: false, description: "chat not found" }, { ok: false, status: 400 });
    const result = await new TelegramAdapter().send({
      externalUserId: "777",
      message: "hi",
      config: { botToken: TOKEN },
    });
    expect(result.success).toBe(false);
    expect(result.error).toBe("TELEGRAM_SEND_FAILED");
  });

  it("reads a user profile through getChat", async () => {
    const fetchMock = mockFetch({ ok: true, result: { id: 777, first_name: "Yahia", username: "yahia" } });
    const profile = await new TelegramAdapter().getUserInfo({
      externalUserId: "777",
      config: { botToken: TOKEN },
    });
    expect(profile).toMatchObject({ id: "777", name: "Yahia", username: "yahia" });
    expect(fetchMock.mock.calls[0][0]).toBe(`https://api.telegram.org/bot${TOKEN}/getChat`);
  });
});

describe("telegram setup helpers", () => {
  it("sets the webhook with a secret token", async () => {
    const fetchMock = mockFetch({ ok: true, result: true });
    const result = await setWebhook({
      url: "https://example.com/api/telegram/webhook",
      secretToken: "s3cret",
      config: { botToken: TOKEN },
    });
    expect(result).toMatchObject({ success: true });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/setWebhook`);
    const body = JSON.parse(options.body);
    expect(body.url).toBe("https://example.com/api/telegram/webhook");
    expect(body.secret_token).toBe("s3cret");
  });

  it("reads webhook info", async () => {
    mockFetch({ ok: true, result: { url: "https://example.com/hook" } });
    const result = await getWebhookInfo({ config: { botToken: TOKEN } });
    expect(result).toMatchObject({ success: true, info: { url: "https://example.com/hook" } });
  });

  it("deletes the webhook", async () => {
    mockFetch({ ok: true, result: true });
    await expect(deleteWebhook({ config: { botToken: TOKEN } })).resolves.toMatchObject({ success: true });
  });

  it("skips setup calls when the token is missing", async () => {
    const fetchMock = mockFetch({ ok: true });
    await expect(setWebhook({ url: "x", config: {} })).resolves.toMatchObject({
      success: false,
      skipped: true,
      error: "TELEGRAM_NOT_CONFIGURED",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
