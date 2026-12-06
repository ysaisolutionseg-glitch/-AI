// Phase 2 real AI chat endpoint handler.

import { createAiAdapter } from "../lib/ai/index.js";
import { buildSystemPrompt } from "../lib/conversation/system-prompt.js";
import { evaluatePrompt, INJECTION_REPLY } from "../lib/prompt-guard.js";
import { getTenantConfig } from "../lib/tenant.js";
import { getTemplate } from "../lib/templates/index.js";
import { DEFAULT_TENANT_ID } from "../lib/tenant-defaults.js";
import {
  KNOWLEDGE_TOOL,
  executeKnowledgeTool,
  maybeAnswerKnowledge,
} from "../lib/knowledge/answer.js";
import { countKnowledgeFilesForTenant } from "../lib/knowledge/service.js";
import { logError } from "../lib/monitoring.js";

/**
 * Chat handler — prompt guard, knowledge grounding, AI adapter, qualification.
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
  const clientId = String(req.body?.clientId || "");
  const tenantId = String(req.body?.tenantId || clientId || "").trim() || DEFAULT_TENANT_ID;
  const tenantConfig = clientId ? await getTenantConfig(clientId) : null;
  const template = getTemplate(tenantConfig?.templateId) || getTemplate("realestate");

  // Answer catalogue questions from stored rows before calling the model. The
  // qualification state is deliberately not advanced.
  let knowledgeReply = null;
  try {
    knowledgeReply = await maybeAnswerKnowledge({ tenantId, text: promptText });
  } catch (error) {
    logError(error);
  }
  if (knowledgeReply) {
    return res.json({
      reply: knowledgeReply,
      quickReplies: null,
      state: state || { step: "intro", data: {}, extractedData: {} },
      extracted: state?.extractedData || {},
      isComplete: false,
      grounded: true,
    });
  }

  let tools;
  let executeTool;
  try {
    const knowledgeCount = await countKnowledgeFilesForTenant(tenantId);
    if (knowledgeCount > 0) {
      tools = [KNOWLEDGE_TOOL];
      executeTool = async (name, args) => {
        if (name !== KNOWLEDGE_TOOL.function.name) {
          return { error: "unknown_tool", name };
        }
        return executeKnowledgeTool({ tenantId, query: args?.query });
      };
    }
  } catch (error) {
    logError(error);
  }

  const adapter = createAiAdapter();
  const aiResult = await adapter.generateReply({
    message,
    quickReply,
    state,
    systemPrompt: buildSystemPrompt(template),
    tenantConfig,
    template,
    tools,
    executeTool,
  });
  return res.json({
    reply: aiResult.reply,
    quickReplies: aiResult.quickReplies ?? null,
    state: aiResult.state,
    extracted: aiResult.extracted,
    isComplete: aiResult.isComplete,
  });
}
