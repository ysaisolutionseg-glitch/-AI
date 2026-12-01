// Phase 2 real AI chat endpoint handler.

import { createAiAdapter } from "../lib/ai/index.js";
import { buildSystemPrompt } from "../lib/conversation/system-prompt.js";
import { evaluatePrompt, INJECTION_REPLY } from "../lib/prompt-guard.js";
import { getTenantConfig } from "../lib/tenant.js";
import { getTemplate } from "../lib/templates/index.js";

/**
 * Chat handler — prompt guard, AI adapter, qualification response.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function chatHandler(req, res) {
  const { message, state, quickReply } = req.body || {};
  const promptText = quickReply ? String(quickReply) : String(message || "");
  const guard = evaluatePrompt(promptText);
  if (guard.blocked) {
    return res.json({
      reply: INJECTION_REPLY,
      quickReplies: null,
      state: state || { step: "intro", data: {}, extractedData: {} },
      extracted: state?.extractedData || {},
      isComplete: false,
    });
  }
  const adapter = createAiAdapter();
  const clientId = String(req.body?.clientId || "");
  const tenantConfig = clientId ? await getTenantConfig(clientId) : null;
  const template = getTemplate(tenantConfig?.templateId) || getTemplate("realestate");
  const aiResult = await adapter.generateReply({
    message,
    quickReply,
    state,
    systemPrompt: buildSystemPrompt(template),
    tenantConfig,
    template,
  });
  return res.json({
    reply: aiResult.reply,
    quickReplies: aiResult.quickReplies ?? null,
    state: aiResult.state,
    extracted: aiResult.extracted,
    isComplete: aiResult.isComplete,
  });
}
