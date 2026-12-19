// Telegram Bot API channel adapter.
//
// Telegram delivers updates to a webhook; this adapter normalises them into the
// shared inbound shape and implements outbound sendMessage/getChat calls.

import { ChannelAdapter, normalizeInboundMessage } from "./adapter-interface.js";
import { safeEqual } from "../secure-compare.js";

const API_BASE = "https://api.telegram.org";

function resolveToken(config = {}) {
  // An explicit empty botToken disables the channel for that tenant instead of
  // silently falling back to the server-wide environment token.
  if (config && Object.prototype.hasOwnProperty.call(config, "botToken")) {
    return String(config.botToken || "").trim();
  }
  return String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
}

function resolveSecret(config = {}) {
  // Webhook verification secret MUST come from tenant config only.
  // No environment fallback to enforce strict per-tenant isolation.
  if (config && Object.prototype.hasOwnProperty.call(config, "webhookSecret")) {
    return String(config.webhookSecret || "").trim();
  }
  return "";
}

function profileFromUser(user = {}) {
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
  return {
    id: user.id === undefined || user.id === null ? null : String(user.id),
    name: name || user.username || null,
    username: user.username || null,
    firstName: user.first_name || null,
    lastName: user.last_name || null,
  };
}

function toIso(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return new Date().toISOString();
  return new Date(value * 1000).toISOString();
}

// Media attachments the pilot cannot read (design §8.3). A caption counts as
// text; only a bare attachment is flagged so the handler can reply with the
// Arabic media redirect instead of dropping the update silently.
const MEDIA_UPDATE_KEYS = [
  "photo",
  "video",
  "audio",
  "voice",
  "document",
  "sticker",
  "video_note",
  "animation",
];

function hasMediaAttachment(update = {}) {
  return MEDIA_UPDATE_KEYS.some((key) => update?.[key] !== undefined && update?.[key] !== null);
}

async function callTelegram(token, method, payload, fetchImpl) {
  const doFetch = fetchImpl || globalThis.fetch;
  const response = await doFetch(`${API_BASE}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { response, body };
}

export class TelegramAdapter extends ChannelAdapter {
  constructor() {
    super("telegram");
  }

  capabilities() {
    return {
      quickReplies: true,
      templates: false,
      media: true,
      maxTextLength: 4096,
    };
  }

  isConfigured(config = {}) {
    return Boolean(resolveToken(config));
  }

  async verifyWebhook({ headers, config } = {}) {
    const secret = resolveSecret(config);
    if (!secret) return { ok: false, reason: "missing_secret" };
    const provided = String(
      headers?.["x-telegram-bot-api-secret-token"] ??
        headers?.["X-Telegram-Bot-Api-Secret-Token"] ??
        "",
    );
    if (!safeEqual(provided, secret)) {
      return { ok: false, reason: "invalid_secret" };
    }
    return { ok: true };
  }

  parseInbound(body = {}) {
    const messages = [];
    const incoming = body?.message || body?.edited_message;
    if (incoming) {
      const text = incoming.text ?? incoming.caption ?? incoming.contact?.phone_number ?? "";
      if (String(text).trim() !== "") {
        messages.push(
          normalizeInboundMessage({
            channel: this.name,
            externalUserId: incoming.from?.id ?? incoming.chat?.id,
            externalMessageId: incoming.message_id,
            message: text,
            profile: profileFromUser(incoming.from),
            timestamp: toIso(incoming.date),
            metadata: incoming.contact ? { contact: true } : {},
          }),
        );
      } else if (hasMediaAttachment(incoming)) {
        messages.push(
          normalizeInboundMessage({
            channel: this.name,
            externalUserId: incoming.from?.id ?? incoming.chat?.id,
            externalMessageId: incoming.message_id,
            message: "",
            profile: profileFromUser(incoming.from),
            timestamp: toIso(incoming.date),
            metadata: { mediaOnly: true },
          }),
        );
      }
    }

    const callback = body?.callback_query;
    if (callback) {
      const data = String(callback.data ?? "").trim();
      if (data) {
        messages.push(
          normalizeInboundMessage({
            channel: this.name,
            externalUserId: callback.from?.id,
            externalMessageId: callback.id,
            message: data,
            quickReply: data,
            profile: profileFromUser(callback.from),
            timestamp: toIso(callback.message?.date),
            metadata: { callbackQuery: true },
          }),
        );
      }
    }

    return { messages, statuses: [] };
  }

  async send({ externalUserId, message, quickReplies, session, config, fetchImpl } = {}) {
    // Human takeover (design §9.2): a paused session never receives bot
    // traffic, even when a caller queued a send before the pause.
    if (session?.bot_paused || session?.botPaused) {
      return { success: false, skipped: true, error: "SESSION_PAUSED" };
    }
    const token = resolveToken(config);
    if (!token) {
      return { success: false, skipped: true, error: "TELEGRAM_NOT_CONFIGURED" };
    }
    const payload = {
      chat_id: String(externalUserId ?? ""),
      text: String(message ?? ""),
    };
    const options = Array.isArray(quickReplies) ? quickReplies.filter(Boolean) : [];
    if (options.length > 0) {
      payload.reply_markup = {
        keyboard: options.map((option) => [{ text: String(option) }]),
        resize_keyboard: true,
        one_time_keyboard: true,
      };
    }

    const { response, body } = await callTelegram(token, "sendMessage", payload, fetchImpl);
    if (!response.ok || !body?.ok) {
      return {
        success: false,
        error: "TELEGRAM_SEND_FAILED",
        details: body?.description || `HTTP ${response.status}`,
      };
    }
    return {
      success: true,
      messageId:
        body?.result?.message_id === undefined ? null : String(body.result.message_id),
    };
  }

  async getUserInfo({ externalUserId, config, fetchImpl } = {}) {
    const token = resolveToken(config);
    if (!token) return null;
    const { response, body } = await callTelegram(
      token,
      "getChat",
      { chat_id: String(externalUserId ?? "") },
      fetchImpl,
    );
    if (!response.ok || !body?.ok || !body?.result) return null;
    return profileFromUser(body.result);
  }
}

export { callTelegram, resolveToken, resolveSecret };
