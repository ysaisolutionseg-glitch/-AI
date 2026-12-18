import { describe, it, expect, vi, afterEach } from "vitest";
import crypto from "node:crypto";
import {
  WhatsAppAdapter,
  isOptOutMessage,
  isOptInMessage,
  isWindowOpen,
} from "../lib/channels/whatsapp-adapter.js";

const CONFIG = {
  phoneNumberId: "1234567890",
  accessToken: "test-access-token",
  verifyToken: "verify-me",
  approvedTemplates: ["lead_followup"],
};

const inbound = {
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
                text: { body: "عايز شقة" },
              },
            ],
          },
        },
      ],
    },
  ],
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
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  delete process.env.WHATSAPP_VERIFY_TOKEN;
});

describe("WhatsAppAdapter", () => {
  it("is configured only with a phone number id and access token", () => {
    const adapter = new WhatsAppAdapter();
    expect(adapter.isConfigured(CONFIG)).toBe(true);
    expect(adapter.isConfigured({ phoneNumberId: "1" })).toBe(false);
    process.env.WHATSAPP_PHONE_NUMBER_ID = "1";
    process.env.WHATSAPP_ACCESS_TOKEN = "t";
    expect(adapter.isConfigured({})).toBe(true);
  });

  it("declares templates, quick replies and the 24-hour window", () => {
    const caps = new WhatsAppAdapter().capabilities();
    expect(caps).toMatchObject({ quickReplies: true, templates: true, windowHours: 24 });
  });

  it("answers the Meta verification challenge", async () => {
    const result = await new WhatsAppAdapter().verifyWebhook({
      method: "GET",
      query: { "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "12345" },
      config: CONFIG,
    });
    expect(result).toEqual({ ok: true, challenge: "12345" });
  });

  it("rejects a wrong verification token", async () => {
    const result = await new WhatsAppAdapter().verifyWebhook({
      method: "GET",
      query: { "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "1" },
      config: CONFIG,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("invalid_token");
  });

  it("verifies POST signatures when an app secret is configured", async () => {
    const rawBody = JSON.stringify(inbound);
    const appSecret = "app-secret";
    const signature =
      "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
    const adapter = new WhatsAppAdapter();
    await expect(
      adapter.verifyWebhook({
        method: "POST",
        rawBody,
        headers: { "x-hub-signature-256": signature },
        config: { ...CONFIG, appSecret },
      }),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      adapter.verifyWebhook({
        method: "POST",
        rawBody,
        headers: { "x-hub-signature-256": "sha256=bad" },
        config: { ...CONFIG, appSecret },
      }),
    ).resolves.toMatchObject({ ok: false, reason: "invalid_signature" });
  });

  it("parses an inbound text message with the contact name", () => {
    const { messages, statuses } = new WhatsAppAdapter().parseInbound(inbound);
    expect(statuses).toEqual([]);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      channel: "whatsapp",
      externalUserId: "201012345678",
      externalMessageId: "wamid.1",
      message: "عايز شقة",
      quickReply: null,
      profile: { id: "201012345678", name: "Yahia" },
    });
    expect(messages[0].timestamp).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it("parses interactive button and list replies", () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ profile: { name: "Yahia" }, wa_id: "2010" }],
                messages: [
                  {
                    from: "2010",
                    id: "wamid.2",
                    timestamp: "1700000001",
                    type: "interactive",
                    interactive: { type: "button_reply", button_reply: { id: "btn-1", title: "شقة" } },
                  },
                  {
                    from: "2010",
                    id: "wamid.3",
                    timestamp: "1700000002",
                    type: "interactive",
                    interactive: { type: "list_reply", list_reply: { id: "row-1", title: "فيلا" } },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const { messages } = new WhatsAppAdapter().parseInbound(body);
    expect(messages.map((m) => m.message)).toEqual(["شقة", "فيلا"]);
    expect(messages[0].quickReply).toBe("btn-1");
    expect(messages[1].quickReply).toBe("row-1");
  });

  it("parses delivery statuses", () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  { id: "wamid.1", status: "delivered", timestamp: "1700000003", recipient_id: "2010" },
                ],
              },
            },
          ],
        },
      ],
    };
    const { messages, statuses } = new WhatsAppAdapter().parseInbound(body);
    expect(messages).toEqual([]);
    expect(statuses[0]).toMatchObject({ externalMessageId: "wamid.1", status: "delivered" });
  });

  it("keeps a caption-less media message flagged for the Arabic redirect", () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ profile: { name: "Yahia" }, wa_id: "2010" }],
                messages: [
                  { from: "2010", id: "wamid.img", timestamp: "1700000000", type: "image", image: {} },
                  { from: "2010", id: "wamid.doc", timestamp: "1700000001", type: "document", document: {} },
                  { from: "2010", id: "wamid.aud", timestamp: "1700000002", type: "audio", audio: {} },
                ],
              },
            },
          ],
        },
      ],
    };
    const { messages } = new WhatsAppAdapter().parseInbound(body);
    expect(messages).toHaveLength(3);
    for (const message of messages) {
      expect(message.message).toBe("");
      expect(message.metadata.mediaOnly).toBe(true);
      expect(message.externalMessageId).toBeTruthy();
    }
    expect(messages.map((m) => m.externalMessageId)).toEqual([
      "wamid.img",
      "wamid.doc",
      "wamid.aud",
    ]);
  });

  it("keeps non-media empty-text messages dropped", () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  { from: "2010", id: "wamid.unsupported", timestamp: "1700000000", type: "unsupported" },
                ],
              },
            },
          ],
        },
      ],
    };
    const { messages } = new WhatsAppAdapter().parseInbound(body);
    expect(messages).toEqual([]);
  });

  it("treats a media caption as text, not a media-only message", () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    from: "2010",
                    id: "wamid.cap",
                    timestamp: "1700000000",
                    type: "image",
                    image: { caption: "دي الشقة" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const { messages } = new WhatsAppAdapter().parseInbound(body);
    expect(messages).toHaveLength(1);
    expect(messages[0].message).toBe("دي الشقة");
    expect(messages[0].metadata.mediaOnly).toBeUndefined();
  });

  it("ignores malformed payloads", () => {
    const adapter = new WhatsAppAdapter();
    expect(adapter.parseInbound(null)).toEqual({ messages: [], statuses: [] });
    expect(adapter.parseInbound({ entry: [] })).toEqual({ messages: [], statuses: [] });
  });

  it("sends free text inside the 24-hour window", async () => {
    const fetchMock = mockFetch({ messages: [{ id: "wamid.out" }] });
    const result = await new WhatsAppAdapter().send({
      externalUserId: "2010",
      message: "أهلاً",
      windowOpen: true,
      config: CONFIG,
    });
    expect(result).toMatchObject({ success: true, messageId: "wamid.out" });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v21.0/1234567890/messages");
    expect(options.headers.Authorization).toBe("Bearer test-access-token");
    const body = JSON.parse(options.body);
    expect(body).toMatchObject({ messaging_product: "whatsapp", to: "2010", type: "text" });
    expect(body.text.body).toBe("أهلاً");
  });

  it("refuses free text outside the 24-hour window", async () => {
    const fetchMock = mockFetch({});
    const result = await new WhatsAppAdapter().send({
      externalUserId: "2010",
      message: "أهلاً",
      windowOpen: false,
      config: CONFIG,
    });
    expect(result).toMatchObject({ success: false, skipped: true, error: "WHATSAPP_WINDOW_CLOSED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends an approved template outside the window", async () => {
    const fetchMock = mockFetch({ messages: [{ id: "wamid.tpl" }] });
    const result = await new WhatsAppAdapter().send({
      externalUserId: "2010",
      template: { name: "lead_followup", language: "ar", components: [] },
      windowOpen: false,
      config: CONFIG,
    });
    expect(result).toMatchObject({ success: true, messageId: "wamid.tpl" });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.type).toBe("template");
    expect(body.template.name).toBe("lead_followup");
  });

  it("rejects templates that are not approved", async () => {
    const fetchMock = mockFetch({});
    const result = await new WhatsAppAdapter().send({
      externalUserId: "2010",
      template: { name: "unapproved" },
      windowOpen: false,
      config: CONFIG,
    });
    expect(result).toMatchObject({
      success: false,
      skipped: true,
      error: "WHATSAPP_TEMPLATE_NOT_APPROVED",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends quick replies as interactive buttons", async () => {
    const fetchMock = mockFetch({ messages: [{ id: "wamid.btn" }] });
    await new WhatsAppAdapter().send({
      externalUserId: "2010",
      message: "اختار",
      quickReplies: ["شقة", "فيلا"],
      windowOpen: true,
      config: CONFIG,
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.type).toBe("interactive");
    expect(body.interactive.action.buttons).toHaveLength(2);
  });

  it("skips sending when credentials are missing", async () => {
    const fetchMock = mockFetch({});
    const result = await new WhatsAppAdapter().send({
      externalUserId: "2010",
      message: "hi",
      windowOpen: true,
      config: {},
    });
    expect(result).toMatchObject({ success: false, skipped: true, error: "WHATSAPP_NOT_CONFIGURED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports provider errors without throwing", async () => {
    mockFetch({ error: { message: "bad" } }, { ok: false, status: 400 });
    const result = await new WhatsAppAdapter().send({
      externalUserId: "2010",
      message: "hi",
      windowOpen: true,
      config: CONFIG,
    });
    expect(result).toMatchObject({ success: false, error: "WHATSAPP_SEND_FAILED" });
  });

  it("returns a minimal profile because Graph has no phone lookup", async () => {
    await expect(
      new WhatsAppAdapter().getUserInfo({ externalUserId: "2010", config: CONFIG }),
    ).resolves.toEqual({ id: "2010", name: null });
  });
});

describe("WhatsApp helpers", () => {
  it("recognises English and Arabic opt-out keywords", () => {
    for (const text of ["STOP", " stop ", "unsubscribe", "إلغاء", "الغاء", "توقف", "ايقاف"]) {
      expect(isOptOutMessage(text)).toBe(true);
    }
    expect(isOptOutMessage("عايز شقة")).toBe(false);
  });

  it("recognises opt-in keywords", () => {
    for (const text of ["START", "start", "اشترك", "ابدأ", "ابدا"]) {
      expect(isOptInMessage(text)).toBe(true);
    }
    expect(isOptInMessage("stop")).toBe(false);
  });

  it("computes the 24-hour messaging window", () => {
    const now = new Date("2026-12-05T12:00:00.000Z");
    expect(isWindowOpen("2026-12-05T11:00:00.000Z", now)).toBe(true);
    expect(isWindowOpen("2026-12-04T11:59:00.000Z", now)).toBe(false);
    expect(isWindowOpen(null, now)).toBe(false);
  });
});
