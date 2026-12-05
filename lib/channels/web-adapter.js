// Web is the existing HTTP/widget channel. It has no external webhook or
// outbound sender: replies travel back in the HTTP response, so this adapter
// exists mainly for the channel registry, admin list and statistics.

import { ChannelAdapter } from "./adapter-interface.js";

export class WebAdapter extends ChannelAdapter {
  constructor() {
    super("web");
  }

  capabilities() {
    return {
      quickReplies: true,
      templates: false,
      media: false,
      maxTextLength: 2000,
      windowHours: null,
    };
  }

  isConfigured() {
    return true;
  }

  async verifyWebhook() {
    return { ok: true };
  }

  parseInbound() {
    return { messages: [], statuses: [] };
  }

  async send() {
    return {
      success: false,
      skipped: true,
      error: "WEB_CHANNEL_REPLIES_USE_HTTP_RESPONSE",
    };
  }

  async getUserInfo() {
    return null;
  }
}
