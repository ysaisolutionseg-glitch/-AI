// WhatsApp Cloud API webhook receiver.
//
// GET answers Meta's verification challenge with the tenant verify token.
// POST verifies the optional X-Hub-Signature-256, normalises messages through
// the adapter and drives the shared conversation handler.

import { getChannelConfig, upsertChannelSession } from "../../lib/db-service.js";
import { getChannel } from "../../lib/channels/registry.js";
import { handleChannelMessage } from "../../lib/conversation/handler.js";
import { isWindowOpen } from "../../lib/channels/whatsapp-adapter.js";
import { resolveWebhookTenantId } from "../telegram/webhook.js";

export async function whatsappVerifyHandler(req, res) {
  const tenantId = resolveWebhookTenantId(req);
  const configRow = await getChannelConfig(tenantId, "whatsapp");
  if (!configRow || !configRow.enabled) {
    return res.status(403).send("channel_not_configured");
  }
  const adapter = getChannel("whatsapp");
  const verification = await adapter.verifyWebhook({
    method: "GET",
    query: req.query || {},
    config: configRow.config || {},
  });
  if (!verification.ok) {
    return res.status(403).send("verification_failed");
  }
  return res.status(200).send(String(verification.challenge ?? ""));
}

export async function whatsappWebhookHandler(req, res) {
  const tenantId = resolveWebhookTenantId(req);
  const configRow = await getChannelConfig(tenantId, "whatsapp");
  if (!configRow) {
    return res.json({ ok: true, skipped: "channel_not_configured" });
  }
  if (!configRow.enabled) {
    return res.json({ ok: true, skipped: "channel_disabled" });
  }

  const adapter = getChannel("whatsapp");
  const config = configRow.config || {};
  const verification = await adapter.verifyWebhook({
    method: "POST",
    headers: req.headers,
    rawBody: req.rawBody,
    config,
  });
  if (!verification.ok) {
    return res.status(401).json({ ok: false, error: "INVALID_WEBHOOK_SIGNATURE" });
  }

  const parsed = adapter.parseInbound(req.body || {});
  const results = [];
  for (const inbound of parsed.messages) {
    const result = await handleChannelMessage({
      tenantId,
      channel: "whatsapp",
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
          windowOpen: isWindowOpen(result.session?.lastInboundAt),
          session: result.session,
          config,
        });
        if (delivery?.success) {
          await upsertChannelSession({
            tenantId,
            channel: "whatsapp",
            externalUserId: inbound.externalUserId,
            state: result.session?.state,
            lastOutboundAt: new Date().toISOString(),
          });
        }
      } catch {
        delivery = { success: false, error: "WHATSAPP_SEND_FAILED" };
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
