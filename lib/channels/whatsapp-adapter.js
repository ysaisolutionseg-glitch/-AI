// WhatsApp Cloud API channel adapter.
//
// Inbound webhooks are normalised from the Meta `entry[].changes[].value`
// envelope. Outbound sends respect the 24-hour customer-service window: free
// text inside it, approved template messages outside it.

import crypto from "node:crypto";
import { ChannelAdapter, normalizeInboundMessage } from "./adapter-interface.js";

const GRAPH_VERSION = "v21.0";
const WINDOW_HOURS = 24;

const OPT_OUT_WORDS = new Set([
  "stop",
  "stop all",
  "unsubscribe",
  "cancel",
  "opt out",
  "إلغاء",
  "الغاء",
  "إلغاء الاشتراك",
  "الغاء الاشتراك",
  "توقف",
  "إيقاف",
  "ايقاف",
]);

const OPT_IN_WORDS = new Set([
  "start",
  "unstop",
  "subscribe",
  "opt in",
  "اشترك",
  "إشتراك",
  "اشتراك",
  "ابدأ",
  "ابدا",
  "تشغيل",
]);

function own(config, key, envKey) {
  if (config && Object.prototype.hasOwnProperty.call(config, key)) {
    return String(config[key] || "").trim();
  }
  return String(process.env[envKey] || "").trim();
}

function resolvePhoneNumberId(config = {}) {
  return own(config, "phoneNumberId", "WHATSAPP_PHONE_NUMBER_ID");
}

function resolveAccessToken(config = {}) {
  return own(config, "accessToken", "WHATSAPP_ACCESS_TOKEN");
}

function resolveVerifyToken(config = {}) {
  return own(config, "verifyToken", "WHATSAPP_VERIFY_TOKEN");
}

function resolveAppSecret(config = {}) {
  // Webhook verification secret MUST come from tenant config only.
  // No environment fallback to enforce strict per-tenant isolation.
  if (config && Object.prototype.hasOwnProperty.call(config, "appSecret")) {
    return String(config.appSecret || "").trim();
  }
  return "";
}

function normalizeKeyword(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[.!،,]+$/u, "")
    .trim();
}

/**
 * Whether an inbound message is an opt-out keyword.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isOptOutMessage(text) {
  return OPT_OUT_WORDS.has(normalizeKeyword(text));
}

/**
 * Whether an inbound message is an opt-in keyword.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isOptInMessage(text) {
  return OPT_IN_WORDS.has(normalizeKeyword(text));
}

/**
 * The 24-hour customer service window measured from the last inbound message.
 *
 * @param {Date|string|null} lastInboundAt
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isWindowOpen(lastInboundAt, now = new Date()) {
  if (!lastInboundAt) return false;
  const last = lastInboundAt instanceof Date ? lastInboundAt : new Date(lastInboundAt);
  if (Number.isNaN(last.getTime())) return false;
  const current = now instanceof Date ? now : new Date(now);
  return current.getTime() - last.getTime() <= WINDOW_HOURS * 60 * 60 * 1000;
}

function profileFor(contacts, waId) {
  const match = (contacts || []).find((contact) => String(contact?.wa_id) === String(waId));
  if (!match) return null;
  return {
    id: String(waId),
    name: match.profile?.name || null,
    phone: String(waId),
  };
}

function extractMessageText(message) {
  if (!message) return "";
  if (message.type === "text") return message.text?.body || "";
  if (message.type === "button") return message.button?.text || "";
  if (message.type === "interactive") {
    const interactive = message.interactive || {};
    if (interactive.type === "button_reply") return interactive.button_reply?.title || "";
    if (interactive.type === "list_reply") return interactive.list_reply?.title || "";
  }
  if (message.type === "location") {
    const location = message.location || {};
    return [location.name, location.address].filter(Boolean).join(" — ");
  }
  if (message.type === "image" || message.type === "document") {
    // Meta nests the caption inside the media object
    // (`message.image.caption` / `message.document.caption`); the top-level
    // key is kept as a tolerant fallback.
    return message.image?.caption ?? message.document?.caption ?? message.caption ?? "";
  }
  return "";
}

function extractQuickReply(message) {
  if (!message) return null;
  if (message.type === "interactive") {
    const interactive = message.interactive || {};
    if (interactive.type === "button_reply") return interactive.button_reply?.id || null;
    if (interactive.type === "list_reply") return interactive.list_reply?.id || null;
  }
  if (message.type === "button") return message.button?.payload || null;
  return null;
}

// Media attachments the pilot cannot read (design §8.3). A caption counts as
// text; only a bare attachment is flagged so the handler can reply with the
// Arabic media redirect instead of dropping the update silently.
const MEDIA_MESSAGE_TYPES = new Set(["image", "video", "audio", "voice", "document", "sticker"]);

function isMediaMessage(message) {
  return MEDIA_MESSAGE_TYPES.has(String(message?.type || ""));
}

function toIso(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return new Date().toISOString();
  return new Date(value * 1000).toISOString();
}

function buildInteractive(message, quickReplies) {
  const options = quickReplies.map((option) => String(option));
  if (options.length <= 3) {
    return {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: String(message || "") },
        action: {
          buttons: options.map((title, index) => ({
            type: "reply",
            reply: { id: `reply-${index + 1}`, title: title.slice(0, 20) },
          })),
        },
      },
    };
  }
  return {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: String(message || "") },
      action: {
        button: "اختر",
        sections: [
          {
            title: "خيارات",
            rows: options.slice(0, 10).map((title, index) => ({
              id: `reply-${index + 1}`,
              title: title.slice(0, 24),
            })),
          },
        ],
      },
    },
  };
}

export class WhatsAppAdapter extends ChannelAdapter {
  constructor() {
    super("whatsapp");
  }

  capabilities() {
    return {
      quickReplies: true,
      templates: true,
      media: true,
      maxTextLength: 4096,
      windowHours: WINDOW_HOURS,
    };
  }

  isConfigured(config = {}) {
    return Boolean(resolvePhoneNumberId(config) && resolveAccessToken(config));
  }

  async verifyWebhook({ method = "GET", query = {}, headers = {}, rawBody, config = {} } = {}) {
    const httpMethod = String(method || "GET").toUpperCase();
    if (httpMethod === "POST") {
      const appSecret = resolveAppSecret(config);
      if (!appSecret) return { ok: false, reason: "missing_secret" };
      const provided = String(headers?.["x-hub-signature-256"] || "");
      if (!rawBody || !provided.startsWith("sha256=")) {
        return { ok: false, reason: "invalid_signature" };
      }
      const expected =
        "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
      const a = Buffer.from(expected);
      const b = Buffer.from(provided);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return { ok: false, reason: "invalid_signature" };
      }
      return { ok: true };
    }

    const mode = String(query?.["hub.mode"] ?? query?.mode ?? "");
    if (mode !== "subscribe") return { ok: false, reason: "invalid_mode" };
    const expectedToken = resolveVerifyToken(config);
    const providedToken = String(query?.["hub.verify_token"] ?? query?.verify_token ?? "");
    if (!expectedToken || providedToken !== expectedToken) {
      return { ok: false, reason: "invalid_token" };
    }
    return {
      ok: true,
      challenge: String(query?.["hub.challenge"] ?? query?.challenge ?? ""),
    };
  }

  parseInbound(body = {}) {
    const messages = [];
    const statuses = [];
    const entries = Array.isArray(body?.entry) ? body.entry : [];

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = change?.value || {};
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];

        for (const message of Array.isArray(value.messages) ? value.messages : []) {
          const text = extractMessageText(message);
          if (String(text).trim() === "") {
            if (!isMediaMessage(message)) continue;
            messages.push(
              normalizeInboundMessage({
                channel: this.name,
                externalUserId: message.from,
                externalMessageId: message.id,
                message: "",
                quickReply: null,
                profile: profileFor(contacts, message.from),
                timestamp: toIso(message.timestamp),
                metadata: { type: message.type || "unknown", mediaOnly: true },
              }),
            );
            continue;
          }
          messages.push(
            normalizeInboundMessage({
              channel: this.name,
              externalUserId: message.from,
              externalMessageId: message.id,
              message: text,
              quickReply: extractQuickReply(message),
              profile: profileFor(contacts, message.from),
              timestamp: toIso(message.timestamp),
              metadata: { type: message.type || "unknown" },
            }),
          );
        }

        for (const status of Array.isArray(value.statuses) ? value.statuses : []) {
          statuses.push({
            channel: this.name,
            externalMessageId: status.id ? String(status.id) : null,
            status: String(status.status || ""),
            recipientId: status.recipient_id ? String(status.recipient_id) : null,
            timestamp: toIso(status.timestamp),
          });
        }
      }
    }

    return { messages, statuses };
  }

  async send({
    externalUserId,
    message,
    quickReplies,
    template,
    windowOpen,
    session,
    config = {},
    fetchImpl,
  } = {}) {
    // Human takeover (design §9.2): a paused session never receives bot
    // traffic, even when a caller queued a send before the pause.
    if (session?.bot_paused || session?.botPaused) {
      return { success: false, skipped: true, error: "SESSION_PAUSED" };
    }
    const phoneNumberId = resolvePhoneNumberId(config);
    const accessToken = resolveAccessToken(config);
    if (!phoneNumberId || !accessToken) {
      return { success: false, skipped: true, error: "WHATSAPP_NOT_CONFIGURED" };
    }

    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: String(externalUserId ?? ""),
    };

    if (template) {
      const name = String(template.name || "").trim();
      const approved = Array.isArray(config.approvedTemplates) ? config.approvedTemplates : [];
      if (!name || !approved.includes(name)) {
        return {
          success: false,
          skipped: true,
          error: "WHATSAPP_TEMPLATE_NOT_APPROVED",
        };
      }
      payload.type = "template";
      payload.template = {
        name,
        language: {
          code: String(template.language?.code || template.language || "ar"),
        },
        components: Array.isArray(template.components) ? template.components : [],
      };
    } else {
      if (windowOpen === false) {
        return { success: false, skipped: true, error: "WHATSAPP_WINDOW_CLOSED" };
      }
      const options = Array.isArray(quickReplies) ? quickReplies.filter(Boolean) : [];
      if (options.length > 0) {
        Object.assign(payload, buildInteractive(message, options));
      } else {
        payload.type = "text";
        payload.text = { body: String(message ?? "") };
      }
    }

    const doFetch = fetchImpl || globalThis.fetch;
    const response = await doFetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
    );

    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok || body?.error) {
      return {
        success: false,
        error: "WHATSAPP_SEND_FAILED",
        details: body?.error?.message || `HTTP ${response.status}`,
      };
    }

    return {
      success: true,
      messageId: body?.messages?.[0]?.id ? String(body.messages[0].id) : null,
    };
  }

  async getUserInfo({ externalUserId } = {}) {
    // WhatsApp Cloud API does not expose a profile lookup by phone number.
    return { id: String(externalUserId ?? ""), name: null };
  }
}

export { WINDOW_HOURS };
