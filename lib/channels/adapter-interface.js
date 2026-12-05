// Channel adapter contract. Every messaging channel implements the same small
// surface so the conversation handler never needs to know provider details.
//
// Inbound payloads are normalised to:
//   { messages: [{ channel, externalUserId, externalMessageId, message,
//                  quickReply, profile, timestamp, metadata }], statuses: [] }

export class ChannelAdapter {
  /**
   * @param {string} name stable channel id (`web`, `telegram`, `whatsapp`)
   */
  constructor(name) {
    const value = String(name || "").trim().toLowerCase();
    if (!value) throw new Error("ChannelAdapter requires a name");
    this.name = value;
  }

  /**
   * Provider capabilities used by the admin UI and the handler.
   *
   * @returns {{quickReplies: boolean, templates: boolean, media: boolean, maxTextLength: number}}
   */
  capabilities() {
    return {
      quickReplies: false,
      templates: false,
      media: false,
      maxTextLength: 4096,
    };
  }

  /**
   * Whether the adapter has the credentials it needs.
   *
   * @param {object} [config] tenant channel config
   * @returns {boolean}
   */
  isConfigured() {
    return false;
  }

  /**
   * Verify an inbound webhook request.
   *
   * @param {object} input
   * @returns {Promise<{ok: boolean, challenge?: string, reason?: string}>}
   */
  async verifyWebhook() {
    return { ok: true };
  }

  /**
   * Parse a provider webhook payload into normalised inbound messages.
   *
   * @param {object} body
   * @returns {{messages: object[], statuses: object[]}}
   */
  parseInbound() {
    return { messages: [], statuses: [] };
  }

  /**
   * Send a message to an external user.
   *
   * @param {object} input
   * @returns {Promise<{success: boolean, messageId?: string, skipped?: boolean, error?: string}>}
   */
  async send() {
    return { success: false, skipped: true, error: "CHANNEL_SEND_NOT_IMPLEMENTED" };
  }

  /**
   * Resolve a display profile for an external user when the provider supports it.
   *
   * @param {object} input
   * @returns {Promise<object|null>}
   */
  async getUserInfo() {
    return null;
  }
}

/**
 * Validate and normalise one inbound message from a provider parser.
 *
 * @param {object} message
 * @returns {object}
 */
export function normalizeInboundMessage(message = {}) {
  const externalUserId = String(message.externalUserId ?? "").trim();
  if (!externalUserId) {
    throw new Error("Inbound message is missing externalUserId");
  }
  return {
    channel: String(message.channel || "").trim().toLowerCase() || null,
    externalUserId,
    externalMessageId:
      message.externalMessageId === undefined || message.externalMessageId === null
        ? null
        : String(message.externalMessageId),
    message: String(message.message ?? ""),
    quickReply:
      message.quickReply === undefined || message.quickReply === null
        ? null
        : String(message.quickReply),
    profile:
      message.profile && typeof message.profile === "object" ? { ...message.profile } : null,
    timestamp: message.timestamp ? String(message.timestamp) : new Date().toISOString(),
    metadata:
      message.metadata && typeof message.metadata === "object" ? { ...message.metadata } : {},
  };
}
