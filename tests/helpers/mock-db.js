// Shared database-service mock for HTTP/server tests.
//
// The real lib/db-service.js transparently switches between PostgreSQL and the
// in-memory store. Unit tests replace it with this in-memory implementation so
// routes exercise real request/response behavior without a database.
//
// Usage:
//   vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { vi } from "vitest";
import * as memory from "../../lib/memory-store.js";

export const saveLead = vi.fn(async (lead) => {
  const saved = memory.saveLead(lead);
  const { lead: stored } = await memory.getLead(saved.id);
  return { ...saved, lead: stored };
});

export const getLeads = vi.fn(async (filters = {}) => memory.getLeads(filters));

export const getLead = vi.fn(async (id) => memory.getLead(id));

export const getLeadsForAnalytics = vi.fn(async (filters) => memory.getLeadsForAnalytics(filters));

export const updateLead = vi.fn(async (id, updates = {}) => memory.updateLead(id, updates));

export const deleteLead = vi.fn(async (id) => memory.deleteLead(id));

export const saveConversation = vi.fn(async (leadId, tenantId, role, message, meta) =>
  memory.saveConversation(leadId, tenantId, role, message, meta),
);

export const getConversations = vi.fn(async (leadId, options) =>
  memory.getConversations(leadId, options),
);

export const getRecentConversations = vi.fn(async (input) => memory.getRecentConversations(input));

export const findConversationByExternalMessageId = vi.fn(async (input) =>
  memory.findConversationByExternalMessageId(input),
);

export const listChannelConfigs = vi.fn(async (tenantId) => memory.listChannelConfigs(tenantId));

export const getChannelConfig = vi.fn(async (tenantId, channel) =>
  memory.getChannelConfig(tenantId, channel),
);

export const upsertChannelConfig = vi.fn(async (tenantId, channel, input) =>
  memory.upsertChannelConfig(tenantId, channel, input),
);

export const deleteChannelConfig = vi.fn(async (tenantId, channel) =>
  memory.deleteChannelConfig(tenantId, channel),
);

export const getChannelSession = vi.fn(async (tenantId, channel, externalUserId) =>
  memory.getChannelSession(tenantId, channel, externalUserId),
);

export const upsertChannelSession = vi.fn(async (params) => memory.upsertChannelSession(params));

export const setChannelSessionPause = vi.fn(async (tenantId, sessionId, input) =>
  memory.setChannelSessionPause(tenantId, sessionId, input),
);

export const getChannelStats = vi.fn(async (tenantId, channel) =>
  memory.getChannelStats(tenantId, channel),
);

export const linkConversationsToLead = vi.fn(async (input) => memory.linkConversationsToLead(input));

export const createKnowledgeFile = vi.fn(async (input) => memory.createKnowledgeFile(input));

export const listKnowledgeFiles = vi.fn(async (tenantId) => memory.listKnowledgeFiles(tenantId));

export const getKnowledgeFile = vi.fn(async (tenantId, id) => memory.getKnowledgeFile(tenantId, id));

export const getKnowledgeFileByChecksum = vi.fn(async (tenantId, checksum) =>
  memory.getKnowledgeFileByChecksum(tenantId, checksum),
);

export const updateKnowledgeFile = vi.fn(async (tenantId, id, patch) =>
  memory.updateKnowledgeFile(tenantId, id, patch),
);

export const deleteKnowledgeFile = vi.fn(async (tenantId, id) =>
  memory.deleteKnowledgeFile(tenantId, id),
);

export const replaceKnowledgeRows = vi.fn(async (tenantId, fileId, rows) =>
  memory.replaceKnowledgeRows(tenantId, fileId, rows),
);

export const getKnowledgeRows = vi.fn(async (tenantId, fileId, options) =>
  memory.getKnowledgeRows(tenantId, fileId, options),
);

export const searchKnowledgeRows = vi.fn(async (tenantId, options) =>
  memory.searchKnowledgeRows(tenantId, options),
);

export const countKnowledgeFiles = vi.fn(async (tenantId) => memory.countKnowledgeFiles(tenantId));
export const countKnowledgeFilesCached = vi.fn(async (tenantId) => memory.countKnowledgeFiles(tenantId));

export const getKnowledgeFileData = vi.fn(async (tenantId, id) => memory.getKnowledgeFileData(tenantId, id));

export const createKnowledgeChunks = vi.fn(async (tenantId, fileId, chunks) =>
  memory.createKnowledgeChunks(tenantId, fileId, chunks),
);

export const getKnowledgeChunks = vi.fn(async (tenantId, fileId, options) =>
  memory.getKnowledgeChunks(tenantId, fileId, options),
);

export const deleteKnowledgeChunks = vi.fn(async (tenantId, fileId) =>
  memory.deleteKnowledgeChunks(tenantId, fileId),
);

export const searchKnowledgeChunks = vi.fn(async (tenantId, options) =>
  memory.searchKnowledgeChunks(tenantId, options),
);

export const setKnowledgeFileVectorIndexed = vi.fn(async (tenantId, fileId) =>
  memory.setKnowledgeFileVectorIndexed(tenantId, fileId),
);

export const scheduleFollowupsForLead = vi.fn(async (params) => memory.scheduleFollowupsForLead(params));

export const cancelFollowupsForLead = vi.fn(async (leadId, reason) =>
  memory.cancelFollowupsForLead(leadId, reason),
);

export const getFollowupJobs = vi.fn(async (filters) => memory.getFollowupJobs(filters));

export const claimDueFollowupJobs = vi.fn(async (params) => memory.claimDueFollowupJobs(params));

export const updateFollowupJob = vi.fn(async (id, patch) => memory.updateFollowupJob(id, patch));

export const getTenantById = vi.fn(async (id) => memory.getTenantById(id));

export const getTenantBySlug = vi.fn(async (slug) => memory.getTenantBySlug(slug));

export const getTenantByClientId = vi.fn(async (clientId) => memory.getTenantByClientId(clientId));

export const listTenants = vi.fn(async () => memory.listTenants());

export const createTenant = vi.fn(async (tenant) => memory.createTenant(tenant));

export const updateTenant = vi.fn(async (id, patch) => memory.updateTenant(id, patch));

export const getTenantConfig = vi.fn(async (clientId) => {
  const tenant = memory.getTenantByClientId(clientId);
  if (!tenant || tenant.status !== "active") return null;
  return {
    clientId: tenant.id,
    tenantId: tenant.id,
    name: tenant.name,
    primaryColor: tenant.config?.primaryColor || "#14b8a6",
    accentColor: tenant.config?.accentColor || "#f59e0b",
    greeting: tenant.config?.greeting || "",
    logo: tenant.config?.logo || "",
    phone: tenant.config?.phone || "",
    email: tenant.config?.email || "",
    googleSheetId: tenant.config?.googleSheetId || "",
    webhookUrl: tenant.config?.webhookUrl || "",
    webhookSecret: tenant.config?.webhookSecret || "",
    status: tenant.status,
    subscription: tenant.subscription,
    templateId: tenant.templateId || tenant.config?.templateId || "realestate",
    industry: tenant.industry || tenant.config?.industry || "real-estate",
  };
});

export const getAnalytics = vi.fn(async (tenantId, days = 7) => memory.getAnalytics(tenantId, days));

export const countLeadsToday = vi.fn(async () => memory.countLeadsToday());

export const exportSnapshot = vi.fn(async () => memory.exportSnapshot());

export const restoreSnapshot = vi.fn(async (snapshot) => memory.restoreSnapshot(snapshot));

export const insertAdminAudit = vi.fn(async (entry) => memory.insertAdminAudit(entry));

export const listAdminAudit = vi.fn(async (options) => memory.listAdminAudit(options));

// Catalog v1
export const searchUnits = vi.fn(async (params) => memory.searchUnits(params));
export const searchProjects = vi.fn(async (params) => memory.searchProjects(params));
export const getUnitByExternalId = vi.fn(async (tenantId, externalId) => memory.getUnitByExternalId(tenantId, externalId));
export const getUnitsByExternalIds = vi.fn(async (tenantId, externalIds) => memory.getUnitsByExternalIds(tenantId, externalIds));
export const getProjectById = vi.fn(async (tenantId, projectId) => memory.getProjectById(tenantId, projectId));
export const getProjectBySlug = vi.fn(async (tenantId, slug) => memory.getProjectBySlug(tenantId, slug));
export const upsertProject = vi.fn(async (params) => memory.upsertProject(params));
export const upsertUnit = vi.fn(async (params) => memory.upsertUnit(params));
export const markUnitsNotInListAsReserved = vi.fn(async (tenantId, externalIds) => memory.markUnitsNotInListAsReserved(tenantId, externalIds));
export const updateKnowledgeFileSyncInfo = vi.fn(async (tenantId, fileId, params) => memory.updateKnowledgeFileSyncInfo(tenantId, fileId, params));
export const resolveTenantId = vi.fn(async (tenantId) => memory.resolveTenantId(tenantId));

// Tenant users (client portal, migration v5)
export const createTenantUser = vi.fn(async (input) => memory.createTenantUser(input));
export const getTenantUserByEmail = vi.fn(async (email) => memory.getTenantUserByEmail(email));
export const getTenantUserById = vi.fn(async (id) => memory.getTenantUserById(id));
export const setTenantUserStatus = vi.fn(async (userId, status) => memory.setTenantUserStatus(userId, status));
export const updateTenantUserPassword = vi.fn(async (userId, passwordHash) =>
  memory.updateTenantUserPassword(userId, passwordHash),
);
export const touchTenantUserLogin = vi.fn(async (userId) => memory.touchTenantUserLogin(userId));
export const listTenantUsersByTenant = vi.fn(async (tenantId) =>
  memory.listTenantUsersByTenant(tenantId),
);

// LLM usage + provider registry (admin usage/overview APIs)
export const listLLMUsageInRange = vi.fn(async ({ from, to } = {}) =>
  memory.listLLMUsageInRange({ from, to }),
);
export const getProviderCounts = vi.fn(async () => memory.getProviderCounts());

// Notifications (client portal, migration v6)
export const createNotification = vi.fn(async (input) => memory.createNotification(input));
export const listNotifications = vi.fn(async (tenantId, options) =>
  memory.listNotifications(tenantId, options),
);
export const markNotificationRead = vi.fn(async (tenantId, notificationId) =>
  memory.markNotificationRead(tenantId, notificationId),
);
export const countUnreadNotifications = vi.fn(async (tenantId) =>
  memory.countUnreadNotifications(tenantId),
);

// LLM events + knowledge gaps (AI model layer, migration v7)
export const insertLLMEvent = vi.fn(async (input) => memory.insertLLMEvent(input));
export const listLLMEvents = vi.fn(async (options) => memory.listLLMEvents(options));
export const createKnowledgeGap = vi.fn(async (input) => memory.createKnowledgeGap(input));
export const getKnowledgeGap = vi.fn(async (tenantId, gapId) => memory.getKnowledgeGap(tenantId, gapId));
export const closeKnowledgeGap = vi.fn(async (input) => memory.closeKnowledgeGap(input));
export const listKnowledgeGaps = vi.fn(async (options) => memory.listKnowledgeGaps(options));
export const summarizeKnowledgeGaps = vi.fn(async (input) => memory.summarizeKnowledgeGaps(input));

export function resetMockDb() {
  memory.resetMemoryStore();
  vi.clearAllMocks();
}
