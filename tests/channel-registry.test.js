import { describe, it, expect, beforeEach } from "vitest";
import {
  ChannelAdapter,
  normalizeInboundMessage,
} from "../lib/channels/adapter-interface.js";
import { WebAdapter } from "../lib/channels/web-adapter.js";
import {
  registerChannel,
  getChannel,
  getAllChannels,
  resetChannelRegistry,
} from "../lib/channels/registry.js";

class TestAdapter extends ChannelAdapter {
  constructor(name = "test") {
    super(name);
  }
}

beforeEach(() => {
  resetChannelRegistry();
});

describe("ChannelAdapter contract", () => {
  it("requires a non-empty name", () => {
    expect(() => new ChannelAdapter("")).toThrow();
    expect(() => new ChannelAdapter("   ")).toThrow();
    expect(() => new ChannelAdapter()).toThrow();
  });

  it("normalises the channel name to lowercase", () => {
    expect(new ChannelAdapter("TeleGram").name).toBe("telegram");
  });

  it("exposes conservative default capabilities", () => {
    const caps = new TestAdapter().capabilities();
    expect(caps).toEqual({
      quickReplies: false,
      templates: false,
      media: false,
      maxTextLength: 4096,
    });
  });

  it("is not configured by default and does not implement send", async () => {
    const adapter = new TestAdapter();
    expect(adapter.isConfigured({})).toBe(false);
    const result = await adapter.send({});
    expect(result.success).toBe(false);
    expect(result.skipped).toBe(true);
  });

  it("accepts webhooks by default and returns no inbound messages", async () => {
    const adapter = new TestAdapter();
    await expect(adapter.verifyWebhook({})).resolves.toEqual({ ok: true });
    expect(adapter.parseInbound({})).toEqual({ messages: [], statuses: [] });
    await expect(adapter.getUserInfo({})).resolves.toBeNull();
  });
});

describe("normalizeInboundMessage", () => {
  it("rejects messages without an external user id", () => {
    expect(() => normalizeInboundMessage({ message: "hi" })).toThrow(/externalUserId/);
  });

  it("fills defaults and stringifies ids", () => {
    const message = normalizeInboundMessage({
      channel: "Telegram",
      externalUserId: 42,
      externalMessageId: 99,
      message: "hello",
    });
    expect(message.channel).toBe("telegram");
    expect(message.externalUserId).toBe("42");
    expect(message.externalMessageId).toBe("99");
    expect(message.message).toBe("hello");
    expect(message.quickReply).toBeNull();
    expect(message.profile).toBeNull();
    expect(message.metadata).toEqual({});
    expect(typeof message.timestamp).toBe("string");
  });

  it("keeps profile and metadata objects without sharing references", () => {
    const profile = { name: "Yahia" };
    const metadata = { locale: "ar" };
    const message = normalizeInboundMessage({
      externalUserId: "u1",
      profile,
      metadata,
    });
    expect(message.profile).toEqual(profile);
    expect(message.profile).not.toBe(profile);
    expect(message.metadata).toEqual(metadata);
    expect(message.metadata).not.toBe(metadata);
  });
});

describe("WebAdapter", () => {
  it("is always configured and supports quick replies", () => {
    const adapter = new WebAdapter();
    expect(adapter.name).toBe("web");
    expect(adapter.isConfigured({})).toBe(true);
    expect(adapter.capabilities().quickReplies).toBe(true);
    expect(adapter.capabilities().templates).toBe(false);
  });

  it("does not push outbound messages because replies use the HTTP response", async () => {
    const result = await new WebAdapter().send({});
    expect(result.skipped).toBe(true);
    expect(result.success).toBe(false);
  });
});

describe("channel registry", () => {
  it("registers web by default", () => {
    expect(getChannel("web")).toBeInstanceOf(WebAdapter);
    expect(getAllChannels().map((adapter) => adapter.name)).toContain("web");
  });

  it("registers telegram and whatsapp by default", () => {
    expect(getAllChannels().map((adapter) => adapter.name)).toEqual(
      expect.arrayContaining(["web", "telegram", "whatsapp"]),
    );
  });

  it("registers and retrieves a custom adapter", () => {
    const adapter = new TestAdapter("custom");
    registerChannel(adapter);
    expect(getChannel("custom")).toBe(adapter);
    expect(getChannel("CUSTOM")).toBe(adapter);
  });

  it("rejects invalid adapters", () => {
    expect(() => registerChannel(null)).toThrow();
    expect(() => registerChannel({})).toThrow();
  });

  it("returns null for unknown channels", () => {
    expect(getChannel("nope")).toBeNull();
  });

  it("reset restores only default channels", () => {
    registerChannel(new TestAdapter("custom"));
    resetChannelRegistry();
    expect(getChannel("custom")).toBeNull();
    expect(getChannel("web")).toBeInstanceOf(WebAdapter);
  });
});
