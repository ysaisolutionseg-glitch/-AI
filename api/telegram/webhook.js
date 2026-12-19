// Telegram webhook receiver.
//
// Resolves the tenant channel config, verifies the optional secret token,
// normalises the update through the adapter, drives the shared conversation
// handler and sends the reply back through the Bot API.

import { getChannelConfig, upsertChannelSession } from "../../lib/db-service.js";
import { getChannel } from "../../lib/channels/registry.js";
import { handleChannelMessage } from "../../lib/conversation/handler.js";

export function resolveWebhookTenantId(req, fallback = "demo") {
  return String(
    req.params?.tenantId || req.params?.id || req.headers?.["x-tenant-id"] || fallback,
  ).trim();
}

export async function telegramWebhookHandler(req, res) {
  const tenantId = resolveWebhookTenantId(req);
  const configRow = await getChannelConfig(tenantId, "telegram");
  if (!configRow) {
    return res.json({ ok: true, skipped: "channel_not_configured" });
  }
  if (!configRow.enabled) {
    return res.json({ ok: true, skipped: "channel_disabled" });
  }

  const adapter = getChannel("telegram");
  const config = configRow.config || {};
  const verification = await adapter.verifyWebhook({ headers: req.headers, config });
  if (!verification.ok) {
    return res.status(401).json({ ok: false, error: "INVALID_WEBHOOK_SECRET" });
  }

  const parsed = adapter.parseInbound(req.body || {});
  const results = [];
  for (const inbound of parsed.messages) {
    const result = await handleChannelMessage({
      tenantId,
      channel: "telegram",
      externalUserId: inbound.externalUserId,
      externalMessageId: inbound.externalMessageId,
      message: inbound.message,
      quickReply: inbound.quickReply,
      profile: inbound.profile,
      metadata: inbound.metadata,
    });

    let delivery = null;
    if (result.reply && !result.skipped) {
      try {
        delivery = await adapter.send({
          externalUserId: inbound.externalUserId,
          message: result.reply,
          quickReplies: result.quickReplies,
          session: result.session,
          config,
        });
        if (delivery?.success) {
          await upsertChannelSession({
            tenantId,
            channel: "telegram",
            externalUserId: inbound.externalUserId,
            state: result.session?.state,
            lastOutboundAt: new Date().toISOString(),
          });
        }
      } catch {
        delivery = { success: false, error: "TELEGRAM_SEND_FAILED" };
      }
    }

    results.push({
      ok: true,
      skipped: Boolean(result.skipped),
      leadId: result.lead?.id || null,
      sent: Boolean(delivery?.success),
      sendSkipped: Boolean(delivery?.skipped),
      sendError: delivery?.error || null,
    });
  }

  return res.json({ ok: true, processed: parsed.messages.length, results });
}
