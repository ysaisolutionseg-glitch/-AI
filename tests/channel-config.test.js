import { describe, it, expect, beforeEach } from "vitest";
import * as memory from "../lib/memory-store.js";
import { mapConversationRow } from "../lib/lead-mapper.js";

beforeEach(() => {
  memory.resetMemoryStore();
});

describe("conversation metadata", () => {
  it("defaults old conversations to the web channel", () => {
    const { id } = memory.saveConversation(null, "demo", "user", "hello");
    expect(id).toBeTruthy();
    const { conversations } = memory.getConversations(null);
    expect(conversations).toHaveLength(1);
    expect(conversations[0]).toMatchObject({
      channel: "web",
      externalUserId: null,
      externalMessageId: null,
      state: {},
    });
  });

  it("stores channel-specific metadata", () => {
    memory.saveConversation(null, "demo", "user", "hi", {
      channel: "telegram",
      externalUserId: "777",
      externalMessageId: "55",
      state: { step: "name" },
    });
    const [conversation] = memory.getConversations(null).conversations;
    expect(conversation).toMatchObject({
      channel: "telegram",
      externalUserId: "777",
      externalMessageId: "55",
      state: { step: "name" },
    });
  });

  it("filters conversations by channel", () => {
    memory.saveConversation(null, "demo", "user", "web msg", { channel: "web" });
    memory.saveConversation(null, "demo", "user", "tg msg", { channel: "telegram" });
    expect(memory.getConversations(null, { channel: "telegram" }).conversations).toHaveLength(1);
    expect(memory.getConversations(null).conversations).toHaveLength(2);
  });

  it("maps unknown channel columns to web", () => {
    const mapped = mapConversationRow({
      id: "1",
      lead_id: null,
      tenant_id: "demo",
      role: "user",
      message: "x",
      created_at: new Date(),
    });
    expect(mapped.channel).toBe("web");
    expect(mapped.state).toEqual({});
  });
});

describe("channel configs", () => {
  it("returns an empty list for a tenant without channels", () => {
    expect(memory.listChannelConfigs("demo")).toEqual([]);
    expect(memory.getChannelConfig("demo", "telegram")).toBeNull();
  });

  it("creates, reads and updates a channel config", () => {
    const created = memory.upsertChannelConfig("demo", "telegram", {
      config: { botToken: "token-1" },
      enabled: true,
    });
    expect(created).toMatchObject({
      tenantId: "demo",
      channel: "telegram",
      config: { botToken: "token-1" },
      enabled: true,
    });

    const updated = memory.upsertChannelConfig("demo", "telegram", {
      config: { botToken: "token-2" },
      enabled: false,
    });
    expect(updated.config.botToken).toBe("token-2");
    expect(updated.enabled).toBe(false);
    expect(memory.listChannelConfigs("demo")).toHaveLength(1);
  });

  it("keeps existing config values when the patch omits them", () => {
    memory.upsertChannelConfig("demo", "whatsapp", {
      config: { phoneNumberId: "1" },
      enabled: true,
    });
    memory.upsertChannelConfig("demo", "whatsapp", { enabled: false });
    const stored = memory.getChannelConfig("demo", "whatsapp");
    expect(stored.config.phoneNumberId).toBe("1");
    expect(stored.enabled).toBe(false);
  });

  it("isolates channels per tenant", () => {
    memory.createTenant({ id: "tenant-b", name: "B", slug: "b" });
    memory.upsertChannelConfig("demo", "telegram", { config: { botToken: "a" } });
    memory.upsertChannelConfig("tenant-b", "telegram", { config: { botToken: "b" } });
    expect(memory.getChannelConfig("demo", "telegram").config.botToken).toBe("a");
    expect(memory.getChannelConfig("tenant-b", "telegram").config.botToken).toBe("b");
    expect(memory.listChannelConfigs("tenant-b")).toHaveLength(1);
  });

  it("deletes a channel config", () => {
    memory.upsertChannelConfig("demo", "telegram", { config: {} });
    expect(memory.deleteChannelConfig("demo", "telegram")).toEqual({ deleted: true });
    expect(memory.getChannelConfig("demo", "telegram")).toBeNull();
    expect(memory.deleteChannelConfig("demo", "telegram")).toEqual({ deleted: false });
  });
});

describe("channel sessions", () => {
  it("creates and updates a session keyed by tenant, channel and user", () => {
    const created = memory.upsertChannelSession({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "777",
      state: { step: "name", data: { name: "Yahia" } },
      lastInboundAt: "2026-12-05T10:00:00.000Z",
    });
    expect(created).toMatchObject({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "777",
      optedOut: false,
      state: { step: "name", data: { name: "Yahia" } },
    });

    const updated = memory.upsertChannelSession({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "777",
      state: { step: "phone" },
    });
    expect(updated.id).toBe(created.id);
    expect(updated.state).toEqual({ step: "phone" });
    expect(updated.lastInboundAt).toBe("2026-12-05T10:00:00.000Z");
  });

  it("isolates the same external user across channels and tenants", () => {
    memory.createTenant({ id: "tenant-b", name: "B", slug: "b" });
    memory.upsertChannelSession({ tenantId: "demo", channel: "telegram", externalUserId: "u1", state: { step: "a" } });
    memory.upsertChannelSession({ tenantId: "demo", channel: "whatsapp", externalUserId: "u1", state: { step: "b" } });
    memory.upsertChannelSession({ tenantId: "tenant-b", channel: "telegram", externalUserId: "u1", state: { step: "c" } });

    expect(memory.getChannelSession("demo", "telegram", "u1").state.step).toBe("a");
    expect(memory.getChannelSession("demo", "whatsapp", "u1").state.step).toBe("b");
    expect(memory.getChannelSession("tenant-b", "telegram", "u1").state.step).toBe("c");
  });

  it("records opt-out state and outbound timestamps", () => {
    const session = memory.upsertChannelSession({
      tenantId: "demo",
      channel: "whatsapp",
      externalUserId: "u2",
      optedOut: true,
      lastOutboundAt: "2026-12-05T11:00:00.000Z",
    });
    expect(session.optedOut).toBe(true);
    expect(session.lastOutboundAt).toBe("2026-12-05T11:00:00.000Z");
    expect(memory.getChannelSession("demo", "whatsapp", "missing")).toBeNull();
  });
});

describe("channel statistics", () => {
  it("counts leads and messages per channel", () => {
    memory.upsertChannelConfig("demo", "telegram", { config: {} });
    memory.saveLead({ tenantId: "demo", name: "TG Lead", phone: "01000000000", source: "telegram" });
    memory.saveLead({ tenantId: "demo", name: "Web Lead", phone: "01000000001", source: "web" });
    memory.saveConversation(null, "demo", "user", "a", { channel: "telegram" });
    memory.saveConversation(null, "demo", "assistant", "b", { channel: "telegram" });
    memory.saveConversation(null, "demo", "user", "c", { channel: "web" });

    expect(memory.getChannelStats("demo", "telegram")).toEqual({ leads: 1, messages: 2 });
    expect(memory.getChannelStats("demo", "web")).toEqual({ leads: 1, messages: 1 });
    expect(memory.getChannelStats("demo", "whatsapp")).toEqual({ leads: 0, messages: 0 });
  });
});

describe("snapshot round-trip", () => {
  it("restores channel configs and sessions", () => {
    memory.upsertChannelConfig("demo", "telegram", { config: { botToken: "x" }, enabled: true });
    memory.upsertChannelSession({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "777",
      state: { step: "phone" },
    });
    const snapshot = memory.exportSnapshot();
    expect(snapshot.channelConfigs).toHaveLength(1);
    expect(snapshot.channelSessions).toHaveLength(1);

    memory.resetMemoryStore();
    expect(memory.listChannelConfigs("demo")).toEqual([]);

    memory.restoreSnapshot(snapshot);
    expect(memory.getChannelConfig("demo", "telegram").config.botToken).toBe("x");
    expect(memory.getChannelSession("demo", "telegram", "777").state.step).toBe("phone");
  });
});
