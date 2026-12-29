const state = {
  leads: [],
  filters: { search: "", classification: "", status: "", from: "", to: "" },
  sort: { key: "date", dir: "desc" },
  page: 1,
  pageSize: 20,
  loading: false,
  error: null,
  selectedLead: null,
  tenants: [],
  templates: [],
  settingsTenantId: null,
  scopeTenantId: "",
  editingClientId: "",
  analytics: null,
  analyticsDays: 30,
  analyticsLoading: false,
  channels: [],
  knowledgeFiles: [],
  knowledgePendingFile: null,
  aiUsage: null,
  aiProviders: [],
  aiEvents: [],
  editingAIProviderId: "",
  aiModelPresets: [],
  aiDiscoveredModels: [],
  overview: null,
  usageMonthly: null,
  accounts: [],
  accountsTenantId: "",
  resetAccountId: "",
  gaps: [],
  gapsSummary: null,
  gapsTenantId: "",
  gapsAnswerGapId: "",
  systemHealth: null,
  auditEntries: [],
};

const TEMPLATE_LABELS = {
  realestate: "عقارات",
  clinic: "عيادات",
  restaurant: "مطاعم",
  beauty: "تجميل",
  education: "تعليم",
  gym: "لياقة",
};

const STATUS_LABELS = {
  new: "جديد",
  contacted: "تم التواصل",
  qualified: "مؤهل",
  won: "تم البيع",
  lost: "خسارة",
  deleted: "محذوف",
};

// Mirrors lib/lead-status.js so the modal only offers transitions the API
// accepts. The API remains the source of truth.
const STATUS_TRANSITIONS = {
  new: ["new", "contacted", "lost"],
  contacted: ["contacted", "qualified", "won", "lost"],
  qualified: ["qualified", "won", "lost"],
  won: ["won"],
  lost: ["lost"],
  deleted: ["deleted"],
};

const STATUS_ALIASES = {
  new: "new",
  "new lead": "new",
  contacted: "contacted",
  interested: "contacted",
  qualified: "qualified",
  meeting: "qualified",
  won: "won",
  lost: "lost",
  deleted: "deleted",
};

function canonicalStatus(value) {
  const key = String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return STATUS_ALIASES[key] || null;
}

function statusLabel(value) {
  const canonical = canonicalStatus(value);
  return canonical ? STATUS_LABELS[canonical] : String(value ?? "—");
}

function escapeHtml(value) {
  return String(value === null || value === undefined ? "" : value).replace(/[&<>"']/g, (ch) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
  });
}

const el = {
  statsToday: document.getElementById("ysa-stat-today"),
  statsWeek: document.getElementById("ysa-stat-week"),
  statsHot: document.getElementById("ysa-stat-hot"),
  statsConversion: document.getElementById("ysa-stat-conversion"),
  search: document.getElementById("ysa-search"),
  filterClassification: document.getElementById("ysa-filter-classification"),
  filterStatus: document.getElementById("ysa-filter-status"),
  filterFrom: document.getElementById("ysa-filter-from"),
  filterTo: document.getElementById("ysa-filter-to"),
  exportBtn: document.getElementById("ysa-export"),
  errorBanner: document.getElementById("ysa-error-banner"),
  errorRetry: document.getElementById("ysa-error-retry"),
  tbody: document.getElementById("ysa-leads-body"),
  empty: document.getElementById("ysa-empty"),
  pageInfo: document.getElementById("ysa-page-info"),
  pagePrev: document.getElementById("ysa-page-prev"),
  pageNext: document.getElementById("ysa-page-next"),
  backdrop: document.getElementById("ysa-modal-backdrop"),
  modalBody: document.getElementById("ysa-modal-body"),
  logout: document.getElementById("ysa-admin-logout"),
  modalClose: document.getElementById("ysa-modal-close"),
  tenantSelect: document.getElementById("ysa-tenant-select"),
  templateSelect: document.getElementById("ysa-template-select"),
  originsInput: document.getElementById("ysa-origins-input"),
  saveSettings: document.getElementById("ysa-save-settings"),
  settingsStatus: document.getElementById("ysa-settings-status"),
  analyticsScope: document.getElementById("ysa-analytics-scope"),
  leadsScope: document.getElementById("ysa-leads-scope"),
  clientsList: document.getElementById("ysa-clients-list"),
  clientsStatus: document.getElementById("ysa-clients-status"),
  clientForm: document.getElementById("ysa-client-form"),
  clientName: document.getElementById("ysa-client-name"),
  clientSlug: document.getElementById("ysa-client-slug"),
  clientTemplate: document.getElementById("ysa-client-template"),
  clientPrimaryColor: document.getElementById("ysa-client-primary-color"),
  clientAccentColor: document.getElementById("ysa-client-accent-color"),
  clientLogo: document.getElementById("ysa-client-logo"),
  clientPhone: document.getElementById("ysa-client-phone"),
  clientEmail: document.getElementById("ysa-client-email"),
  clientGreeting: document.getElementById("ysa-client-greeting"),
  clientOrigins: document.getElementById("ysa-client-origins"),
  clientSubmit: document.getElementById("ysa-client-submit"),
  clientReset: document.getElementById("ysa-client-reset"),
  clientEmbed: document.getElementById("ysa-client-embed"),
  clientEmbedCopy: document.getElementById("ysa-client-embed-copy"),
  analyticsDays: document.getElementById("ysa-analytics-days"),
  analyticsRefresh: document.getElementById("ysa-analytics-refresh"),
  analyticsStatus: document.getElementById("ysa-analytics-status"),
  analyticsTotal: document.getElementById("ysa-analytics-total"),
  analyticsConversion: document.getElementById("ysa-analytics-conversion"),
  analyticsHotRate: document.getElementById("ysa-analytics-hotrate"),
  analyticsWon: document.getElementById("ysa-analytics-won"),
  analyticsChart: document.getElementById("ysa-analytics-chart"),
  analyticsFunnel: document.getElementById("ysa-analytics-funnel"),
  analyticsSources: document.getElementById("ysa-analytics-sources"),
  channelsList: document.getElementById("ysa-channels-list"),
  channelsStatus: document.getElementById("ysa-channels-status"),
  knowledgeFile: document.getElementById("ysa-knowledge-file"),
  knowledgeUpload: document.getElementById("ysa-knowledge-upload"),
  knowledgeStatus: document.getElementById("ysa-knowledge-status"),
  knowledgeList: document.getElementById("ysa-knowledge-list"),
  knowledgePreview: document.getElementById("ysa-knowledge-preview"),
  knowledgeMapping: document.getElementById("ysa-knowledge-mapping"),
  aiMessagesToday: document.getElementById("ysa-ai-messages-today"),
  aiTokensToday: document.getElementById("ysa-ai-tokens-today"),
  aiCostToday: document.getElementById("ysa-ai-cost-today"),
  aiUsagePct: document.getElementById("ysa-ai-usage-pct"),
  aiUsageChart: document.getElementById("ysa-ai-usage-chart"),
  aiProvidersBody: document.getElementById("ysa-ai-providers-body"),
  aiAlerts: document.getElementById("ysa-ai-alerts"),
  aiUsageStatus: document.getElementById("ysa-ai-usage-status"),
  aiProviderForm: document.getElementById("ysa-ai-provider-form"),
  aiProviderName: document.getElementById("ysa-ai-provider-name"),
  aiProviderBaseUrl: document.getElementById("ysa-ai-provider-base-url"),
  aiProviderApiKey: document.getElementById("ysa-ai-provider-api-key"),
  aiProviderModel: document.getElementById("ysa-ai-provider-model"),
  aiProviderEnabled: document.getElementById("ysa-ai-provider-enabled"),
  aiProviderPriority: document.getElementById("ysa-ai-provider-priority"),
  aiProviderRateLimitRpm: document.getElementById("ysa-ai-provider-rate-limit-rpm"),
  aiProviderRateLimitTpm: document.getElementById("ysa-ai-provider-rate-limit-tpm"),
  aiProviderMonthlyBudget: document.getElementById("ysa-ai-provider-monthly-budget"),
  aiProviderSubmit: document.getElementById("ysa-ai-provider-submit"),
  aiProviderReset: document.getElementById("ysa-ai-provider-reset"),
  aiProvidersList: document.getElementById("ysa-ai-providers-list"),
  aiProvidersStatus: document.getElementById("ysa-ai-providers-status"),
  aiEventsList: document.getElementById("ysa-ai-events-list"),
  aiAddModelsForm: document.getElementById("ysa-ai-add-models-form"),
  aiAddPreset: document.getElementById("ysa-ai-add-preset"),
  aiAddName: document.getElementById("ysa-ai-add-name"),
  aiAddApiKey: document.getElementById("ysa-ai-add-api-key"),
  aiAddBaseUrlField: document.getElementById("ysa-ai-add-base-url-field"),
  aiAddBaseUrl: document.getElementById("ysa-ai-add-base-url"),
  aiAddDiscover: document.getElementById("ysa-ai-add-discover"),
  aiDiscoveredList: document.getElementById("ysa-ai-discovered-list"),
  aiAddSubmit: document.getElementById("ysa-ai-add-submit"),
  overviewStatus: document.getElementById("ysa-overview-status"),
  ovActiveTenants: document.getElementById("ysa-ov-active-tenants"),
  ovLeadsToday: document.getElementById("ysa-ov-leads-today"),
  ovHotToday: document.getElementById("ysa-ov-hot-today"),
  ovProviders: document.getElementById("ysa-ov-providers"),
  ovDb: document.getElementById("ysa-ov-db"),
  ovSchema: document.getElementById("ysa-ov-schema"),
  accountsTenant: document.getElementById("ysa-accounts-tenant"),
  accountsStatus: document.getElementById("ysa-accounts-status"),
  accountsList: document.getElementById("ysa-accounts-list"),
  accountCreateForm: document.getElementById("ysa-account-create-form"),
  accountEmail: document.getElementById("ysa-account-email"),
  accountPassword: document.getElementById("ysa-account-password"),
  accountResetBox: document.getElementById("ysa-account-reset-box"),
  accountResetTarget: document.getElementById("ysa-account-reset-target"),
  accountResetPassword: document.getElementById("ysa-account-reset-password"),
  accountResetSubmit: document.getElementById("ysa-account-reset-submit"),
  accountResetCancel: document.getElementById("ysa-account-reset-cancel"),
  gapsTenant: document.getElementById("ysa-gaps-tenant"),
  gapsStatus: document.getElementById("ysa-gaps-status"),
  gapsOpen: document.getElementById("ysa-gaps-open"),
  gapsClosed: document.getElementById("ysa-gaps-closed"),
  gapsAvg: document.getElementById("ysa-gaps-avg"),
  gapsList: document.getElementById("ysa-gaps-list"),
  gapsCloseForm: document.getElementById("ysa-gaps-close-form"),
  gapsCloseTarget: document.getElementById("ysa-gaps-close-target"),
  gapsAnswer: document.getElementById("ysa-gaps-answer"),
  gapsCloseSubmit: document.getElementById("ysa-gaps-close-submit"),
  sessionInput: document.getElementById("ysa-session-id"),
  sessionPause: document.getElementById("ysa-session-pause"),
  sessionResume: document.getElementById("ysa-session-resume"),
  sessionsStatus: document.getElementById("ysa-sessions-status"),
  supportToggle: document.getElementById("ysa-support-toggle"),
  supportLeads: document.getElementById("ysa-support-leads"),
  usageMonth: document.getElementById("ysa-usage-month"),
  usageRefresh: document.getElementById("ysa-usage-refresh"),
  usageStatus: document.getElementById("ysa-usage-status"),
  usageBody: document.getElementById("ysa-usage-body"),
  healthDb: document.getElementById("ysa-health-db"),
  healthSchema: document.getElementById("ysa-health-schema"),
  healthRedis: document.getElementById("ysa-health-redis"),
  healthUptime: document.getElementById("ysa-health-uptime"),
  healthVersion: document.getElementById("ysa-health-version"),
  healthRefresh: document.getElementById("ysa-health-refresh"),
  healthStatus: document.getElementById("ysa-health-status"),
  auditList: document.getElementById("ysa-audit-list"),
  auditRefresh: document.getElementById("ysa-audit-refresh"),
  auditStatus: document.getElementById("ysa-audit-status"),
};

const authHeaders = { "Content-Type": "application/json" };

async function ensureAuthed() {
  const res = await fetch("/api/leads", { credentials: "include", headers: authHeaders });
  if (res.status === 401) {
    window.location.href = "/admin-login.html";
    return false;
  }
  if (!res.ok) throw new Error("auth");
  return true;
}

let leadsRequestGeneration = 0;

async function loadLeads() {
  const requestGeneration = ++leadsRequestGeneration;
  state.loading = true;
  state.error = null;
  renderLoading();
  try {
    const params = new URLSearchParams();
    if (state.filters.classification) params.set("classification", state.filters.classification);
    if (state.filters.status) params.set("status", state.filters.status);
    if (state.filters.from) params.set("from", state.filters.from);
    if (state.filters.to) params.set("to", state.filters.to);
    if (state.filters.search) params.set("search", state.filters.search);
    if (state.scopeTenantId) params.set("tenantId", state.scopeTenantId);
    const qs = params.toString();
    const res = await fetch(`/api/leads${qs ? `?${qs}` : ""}`, { credentials: "include", headers: authHeaders });
    if (requestGeneration !== leadsRequestGeneration) return;
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("load");
    const body = await res.json();
    if (requestGeneration !== leadsRequestGeneration) return;
    state.leads = body.leads || [];
    render();
  } catch (e) {
    if (requestGeneration !== leadsRequestGeneration) return;
    state.error = "حدث خطأ في تحميل البيانات — حاول مرة أخرى";
    el.errorBanner.hidden = false;
  } finally {
    if (requestGeneration === leadsRequestGeneration) {
      state.loading = false;
      render();
    }
  }
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function computeStats(leads) {
  const today = todayKey();
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const todayCount = leads.filter((l) => String(l?.Timestamp || "").slice(0, 10) === today).length;
  const weekCount = leads.filter((l) => String(l?.Timestamp || "").slice(0, 10) >= weekAgo).length;
  const hotCount = leads.filter((l) => l?.Classification === "Hot").length;
  const won = leads.filter((l) => canonicalStatus(l?.Status) === "won").length;
  const conversion = leads.length ? Math.round((won / leads.length) * 100) : 0;
  el.statsToday.textContent = String(todayCount);
  el.statsWeek.textContent = String(weekCount);
  el.statsHot.textContent = String(hotCount);
  el.statsConversion.textContent = `${conversion}%`;
}

function sortedLeads() {
  const leads = [...state.leads];
  const dir = state.sort.dir === "asc" ? 1 : -1;
  const key = state.sort.key;
  leads.sort((a, b) => {
    const av = a?.[key];
    const bv = b?.[key];
    const cmp = String(av ?? "").localeCompare(String(bv ?? ""), "ar");
    if (cmp !== 0) return state.sort.key === "date" ? -cmp : cmp;
    return 0;
  });
  return leads;
}

function render() {
  if (state.error) {
    el.errorBanner.hidden = false;
  } else {
    el.errorBanner.hidden = true;
  }
  if (state.loading) {
    el.statsToday.textContent = "…";
    el.statsWeek.textContent = "…";
    el.statsHot.textContent = "…";
    el.statsConversion.textContent = "…";
  }
  computeStats(state.leads);
  const leads = sortedLeads();
  const start = (state.page - 1) * state.pageSize;
  const pageLeads = leads.slice(start, start + state.pageSize);
  if (!state.leads.length) {
    el.tbody.innerHTML = "";
    el.empty.hidden = false;
    el.pageInfo.textContent = "0 / 0";
    return;
  }
  el.empty.hidden = true;
  let html = "";
  for (const lead of pageLeads) {
    const rowNumber = escapeHtml(lead.rowNumber || "");
    const tenant = state.tenants.find((item) => item.id === lead.tenantId);
    const clientName = tenant ? tenant.name : "—";
    html += `<tr data-row="${rowNumber}">`;
    html += `<td>${lead.Timestamp ? escapeHtml(String(lead.Timestamp).slice(0, 10)) : "—"}</td>`;
    html += `<td>${escapeHtml(lead.Name || "—")}</td>`;
    html += `<td>${escapeHtml(clientName)}</td>`;
    html += `<td dir="ltr">${escapeHtml(lead.Phone || "—")}</td>`;
    html += `<td>${escapeHtml(lead.PropertyType || "—")}</td>`;
    html += `<td>${escapeHtml(lead.Location || "—")}</td>`;
    html += `<td>${escapeHtml(lead.Budget ?? "—")}</td>`;
    html += `<td>${escapeHtml(lead.Score ?? "—")}</td>`;
    html += `<td>${escapeHtml(lead.Classification || "—")}</td>`;
    html += `<td><span class="ysa-badge">${escapeHtml(statusLabel(lead.Status))}</span></td>`;
    html += `<td>
      <div class="ysa-actions">
        <button type="button" class="ysa-action-btn" data-action="view" data-row="${rowNumber}">View</button>
        <button type="button" class="ysa-action-btn" data-action="edit" data-row="${rowNumber}">Edit</button>
        <button type="button" class="ysa-action-btn ysa-action-btn-danger" data-action="delete" data-row="${rowNumber}">Delete</button>
      </div>
    </td>`;
    html += `</tr>`;
  }
  el.tbody.innerHTML = html;
  el.pageInfo.textContent = `${start + 1} - ${Math.min(start + state.pageSize, leads.length)} / ${leads.length}`;
  el.pagePrev.disabled = state.page <= 1;
  el.pageNext.disabled = state.page * state.pageSize >= leads.length;
}

function renderLoading() {}

// ---------- table interactions ----------
el.tbody.addEventListener("click", async (event) => {
  const target = event.target;
  const row = target.closest("tr");
  if (!row) return;
  const actionEl = target.closest("[data-action]");
  // Lead ids are UUIDs, so they must stay strings: Number(uuid) is NaN and
  // every row action would silently do nothing.
  const rowId = String(
    actionEl?.getAttribute("data-row") || row.getAttribute("data-row") || ""
  );
  if (actionEl) {
    const action = actionEl.getAttribute("data-action");
    if (action === "view") {
      const lead = state.leads.find((l) => String(l?.rowNumber) === rowId) || null;
      openLeadModal(lead);
    } else if (action === "delete") {
      if (rowId) {
        const res = await fetch(`/api/leads/${encodeURIComponent(rowId)}`, { method: "DELETE", credentials: "include", headers: authHeaders });
        if (res.ok) await loadLeads();
      }
    } else if (action === "edit") {
      const lead = state.leads.find((l) => String(l?.rowNumber) === rowId) || null;
      openLeadModal(lead);
    }
    return;
  }
  await openLeadModal(null, rowId);
});

document.querySelectorAll("[data-sort]").forEach((node) => {
  node.addEventListener("click", () => {
    const key = node.getAttribute("data-sort");
    if (!key) return;
    if (state.sort.key === key) {
      state.sort.dir = state.sort.dir === "asc" ? "desc" : "asc";
    } else {
      state.sort.key = key;
      state.sort.dir = key === "date" ? "desc" : "asc";
    }
    render();
  });
});

el.pageNext.addEventListener("click", () => {
  state.page += 1;
  render();
});
el.pagePrev.addEventListener("click", () => {
  state.page = Math.max(1, state.page - 1);
  render();
});

function syncFilters() {
  state.filters = {
    search: el.search?.value.trim() || "",
    classification: el.filterClassification?.value || "",
    status: el.filterStatus?.value || "",
    from: el.filterFrom?.value || "",
    to: el.filterTo?.value || "",
  };
}

let searchTimer = null;
el.search?.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    syncFilters();
    state.page = 1;
    loadLeads();
  }, 250);
});
[el.filterClassification, el.filterStatus, el.filterFrom, el.filterTo].forEach((node) => {
  node?.addEventListener("change", () => {
    syncFilters();
    state.page = 1;
    loadLeads();
    loadAnalytics();
  });
});

// ---------- lead modal ----------
async function openLeadModal(lead, rowNumber) {
  if (rowNumber) {
    const res = await fetch(`/api/leads/${encodeURIComponent(rowNumber)}`, { credentials: "include", headers: authHeaders });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    const body = await res.json();
    openLeadModalById(body.lead);
    return;
  }
  if (lead) openLeadModalById(lead);
}

async function openLeadModalById(lead) {
  if (!lead) return;
  state.selectedLead = lead;
  el.modalBody.innerHTML = "";
  const item = (k, v) => `<div class="ysa-detail-item"><span class="k">${k}</span><span class="v">${escapeHtml(v ?? "—")}</span></div>`;
  const currentStatus = canonicalStatus(lead.Status) || "new";
  const allowedStatuses = STATUS_TRANSITIONS[currentStatus] || [currentStatus];
  el.modalBody.innerHTML = `
    <div class="ysa-detail-grid">
      ${item("الاسم", lead.Name)}
      ${item("الموبايل", lead.Phone)}
      ${item("نوع العقار", lead.PropertyType)}
      ${item("الغرض", lead.Purpose)}
      ${item("الميزانية", lead.Budget)}
      ${item("المكان", lead.Location)}
      ${item("Score", lead.Score)}
      ${item("Classification", lead.Classification)}
      ${item("Status", statusLabel(lead.Status))}
      ${item("Summary", lead.Summary)}
    </div>
    <div style="margin-top:14px;">
      <div style="font-weight:900;margin-bottom:8px;">📝 Notes</div>
      <textarea id="ysa-note-textarea" class="ysa-note-box">${escapeHtml(lead.Notes || "")}</textarea>
      <button type="button" id="ysa-note-add" class="ysa-btn">إضافة ملاحظة</button>
    </div>
    <div style="margin-top:14px;">
      <div style="font-weight:900;margin-bottom:8px;">🔄 تغيير الحالة</div>
      <select id="ysa-lead-status" class="ysa-select">
        ${allowedStatuses.map((s) => `<option value="${s}" ${s === currentStatus ? "selected" : ""}>${STATUS_LABELS[s] || s}</option>`).join("")}
      </select>
      <button type="button" id="ysa-lead-status-add" class="ysa-btn" style="margin-top:8px;">حفظ الحالة</button>
      <div id="ysa-lead-status-error" class="ysa-analytics-status" data-tone="error" role="alert"></div>
    </div>
  `;
  el.backdrop.hidden = false;
  document.getElementById("ysa-note-add").addEventListener("click", async () => {
    const textarea = document.getElementById("ysa-note-textarea");
    const notes = textarea.value;
    await patchLead(lead.rowNumber, { notes });
  });
  document.getElementById("ysa-lead-status-add").addEventListener("click", async () => {
    const select = document.getElementById("ysa-lead-status");
    const errorNode = document.getElementById("ysa-lead-status-error");
    if (errorNode) errorNode.textContent = "";
    const result = await changeLeadStatus(lead.rowNumber, select.value);
    if (!result.ok && errorNode) errorNode.textContent = result.message || "تعذّر تغيير الحالة";
  });
}

function closeLeadModal() {
  state.selectedLead = null;
  el.backdrop.hidden = true;
  el.modalBody.innerHTML = "";
}

el.backdrop.addEventListener("click", (event) => {
  if (event.target === el.backdrop) closeLeadModal();
});
el.modalClose.addEventListener("click", closeLeadModal);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeLeadModal();
});

async function changeLeadStatus(leadId, status) {
  if (!leadId) return { ok: false, message: "معرّف غير صالح" };
  try {
    const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}/status`, {
      method: "PATCH",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ status }),
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return { ok: false };
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, message: body?.error?.message || "تعذّر تغيير الحالة" };
    }
    closeLeadModal();
    await loadLeads();
    await loadAnalytics();
    return { ok: true, lead: body.lead };
  } catch {
    return { ok: false, message: "تعذّر تغيير الحالة — حاول مرة أخرى" };
  }
}

async function patchLead(rowNumber, patch) {
  const res = await fetch(`/api/leads/${encodeURIComponent(rowNumber)}`, {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify(patch),
  });
  if (res.ok) {
    await loadLeads();
    return true;
  }
  return false;
}

// ---------- bot settings (template + allowed widget origins) ----------
function setSettingsStatus(text, tone) {
  el.settingsStatus.textContent = text || "";
  if (tone) el.settingsStatus.dataset.tone = tone;
  else delete el.settingsStatus.dataset.tone;
}

function renderTenantOptions() {
  el.tenantSelect.innerHTML = state.tenants
    .map(
      (tenant) =>
        `<option value="${escapeHtml(tenant.id)}">${escapeHtml(tenant.name)} (${escapeHtml(tenant.slug)})</option>`,
    )
    .join("");
  if (state.settingsTenantId && state.tenants.some((tenant) => tenant.id === state.settingsTenantId)) {
    el.tenantSelect.value = state.settingsTenantId;
  }
}

function renderTemplateOptions(selectedId) {
  el.templateSelect.innerHTML = state.templates
    .map((template) => {
      const label = TEMPLATE_LABELS[template.id] || template.name;
      const selected = template.id === selectedId ? " selected" : "";
      return `<option value="${escapeHtml(template.id)}"${selected}>${escapeHtml(label)} — ${escapeHtml(template.name)}</option>`;
    })
    .join("");
}

function applyTenantSettings(tenantId) {
  const tenant = state.tenants.find((item) => item.id === tenantId) || state.tenants[0];
  if (!tenant) return;
  state.settingsTenantId = tenant.id;
  el.tenantSelect.value = tenant.id;
  renderTemplateOptions(tenant.templateId || "realestate");
  el.originsInput.value = (tenant.allowedOrigins || []).join("\n");
  setSettingsStatus("");
}

async function loadSettings() {
  try {
    const [clientsLoaded, templatesRes] = await Promise.all([
      loadClients(),
      fetch("/api/templates", { credentials: "include", headers: authHeaders }),
    ]);
    if (templatesRes.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!clientsLoaded || !templatesRes.ok) throw new Error("settings");
    state.templates = await templatesRes.json();
    renderTenantOptions();
    applyTenantSettings(state.settingsTenantId);
    if (!state.editingClientId) resetClientForm();
  } catch {
    setSettingsStatus("تعذّر تحميل إعدادات البوت", "error");
  }
}

function normalizeOriginsInput() {
  const list = el.originsInput.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const origin of list) {
    try {
      const url = new URL(origin);
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("protocol");
    } catch {
      return { error: origin };
    }
  }
  return { origins: list };
}

async function saveSettings() {
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  const { origins, error } = normalizeOriginsInput();
  if (error) {
    setSettingsStatus(`نطاق غير صالح: ${error}`, "error");
    return;
  }
  setSettingsStatus("جارٍ الحفظ…");
  try {
    const templateRes = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ templateId: el.templateSelect.value }),
    });
    if (!templateRes.ok) throw new Error("template");
    const templateBody = await templateRes.json();

    const originsRes = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/origins`, {
      method: "PUT",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ origins }),
    });
    if (!originsRes.ok) throw new Error("origins");
    const originsBody = await originsRes.json();

    const index = state.tenants.findIndex((item) => item.id === tenantId);
    if (index !== -1) {
      state.tenants[index] = { ...state.tenants[index], ...templateBody.tenant, allowedOrigins: originsBody.allowedOrigins };
    }
    setSettingsStatus("تم حفظ الإعدادات ✅");
  } catch {
    setSettingsStatus("تعذّر حفظ الإعدادات — حاول مرة أخرى", "error");
  }
}

el.tenantSelect.addEventListener("change", () => {
  applyTenantSettings(el.tenantSelect.value);
  loadChannels();
  loadKnowledge();
  loadAIUsage();
  loadAIProviders();
  loadAIEvents();
  // Keep the Clients accounts panel synced with the settings tenant selector.
  state.accountsTenantId = state.settingsTenantId;
  if (el.accountsTenant) el.accountsTenant.value = state.settingsTenantId;
  loadTenantAccounts(state.settingsTenantId);
});
el.saveSettings.addEventListener("click", saveSettings);

// ---------- client onboarding and reporting scope ----------
function setClientsStatus(text, tone) {
  if (!el.clientsStatus) return;
  el.clientsStatus.textContent = text || "";
  if (tone) el.clientsStatus.dataset.tone = tone;
  else delete el.clientsStatus.dataset.tone;
}

function renderClientScopeOptions() {
  if (state.scopeTenantId && !state.tenants.some((tenant) => tenant.id === state.scopeTenantId)) {
    state.scopeTenantId = "";
  }
  const options = ['<option value="">كل العملاء</option>']
    .concat(
      state.tenants.map(
        (tenant) =>
          `<option value="${escapeHtml(tenant.id)}">${escapeHtml(tenant.name)} (${escapeHtml(tenant.slug)})</option>`,
      ),
    )
    .join("");
  if (el.analyticsScope) {
    el.analyticsScope.innerHTML = options;
    el.analyticsScope.value = state.scopeTenantId;
  }
  if (el.leadsScope) {
    el.leadsScope.innerHTML = options;
    el.leadsScope.value = state.scopeTenantId;
  }
}

async function applyClientScope(tenantId) {
  state.scopeTenantId = String(tenantId || "");
  if (el.analyticsScope) el.analyticsScope.value = state.scopeTenantId;
  if (el.leadsScope) el.leadsScope.value = state.scopeTenantId;
  state.page = 1;
  await Promise.all([loadLeads(), loadAnalytics()]);
}

el.analyticsScope?.addEventListener("change", () => applyClientScope(el.analyticsScope.value));
el.leadsScope?.addEventListener("change", () => applyClientScope(el.leadsScope.value));

function renderClientTemplateOptions(selectedId) {
  if (!el.clientTemplate) return;
  const templates = state.templates.length
    ? state.templates
    : [{ id: "realestate", name: TEMPLATE_LABELS.realestate }];
  const selected = selectedId || "realestate";
  el.clientTemplate.innerHTML = templates
    .map((template) => {
      const label = TEMPLATE_LABELS[template.id] || template.name;
      const isSelected = template.id === selected ? " selected" : "";
      return `<option value="${escapeHtml(template.id)}"${isSelected}>${escapeHtml(label)} — ${escapeHtml(template.name)}</option>`;
    })
    .join("");
  el.clientTemplate.value = selected;
}

function getClientEmbedCode(tenant) {
  const slug = escapeHtml(tenant?.slug || "");
  return `<script src="${window.location.origin}/widget/embed.js" data-bot-id="${slug}"></script>`;
}

function renderClients() {
  if (!el.clientsList) return;
  if (state.tenants.length === 0) {
    el.clientsList.innerHTML = '<tr><td colspan="6" class="ysa-knowledge-empty">لا يوجد عملاء بعد.</td></tr>';
    return;
  }
  el.clientsList.innerHTML = state.tenants
    .map((tenant) => {
      const config = tenant.config || {};
      const suspended = tenant.status === "suspended";
      const statusLabel = suspended ? "موقوف" : "نشط";
      const statusClass = suspended ? "ysa-badge-unqualified" : "ysa-badge-cold";
      const templateLabel = TEMPLATE_LABELS[tenant.templateId] || tenant.templateId || "—";
      const phone = config.phone ? `<span dir="ltr">${escapeHtml(config.phone)}</span>` : "";
      const email = config.email ? `<span dir="ltr">${escapeHtml(config.email)}</span>` : "";
      const contact = phone || email ? `<div class="ysa-client-contact">${phone}${email}</div>` : "—";
      const statusAction = suspended ? "تفعيل" : "تعليق";
      const nextStatus = suspended ? "active" : "suspended";
      return `<tr>
        <td>${escapeHtml(tenant.name || "—")}</td>
        <td dir="ltr">${escapeHtml(tenant.slug || "—")}</td>
        <td>${escapeHtml(templateLabel)}</td>
        <td>${contact}</td>
        <td><span class="ysa-badge ${statusClass}">${statusLabel}</span></td>
        <td>
          <div class="ysa-actions">
            <button type="button" class="ysa-action-btn" data-client-edit="${escapeHtml(tenant.id)}">تعديل</button>
            <button type="button" class="ysa-action-btn${suspended ? "" : " ysa-action-btn-danger"}" data-client-status="${escapeHtml(tenant.id)}" data-next-status="${nextStatus}">${statusAction}</button>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  el.clientsList.querySelectorAll("[data-client-edit]").forEach((button) => {
    button.addEventListener("click", () => editClient(button.dataset.clientEdit));
  });
  el.clientsList.querySelectorAll("[data-client-status]").forEach((button) => {
    button.addEventListener("click", () => setClientStatus(button.dataset.clientStatus, button.dataset.nextStatus));
  });
}

async function loadClients() {
  if (!el.clientsList) return false;
  setClientsStatus("جارٍ التحميل…");
  try {
    const res = await fetch("/api/tenants", { credentials: "include", headers: authHeaders });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) throw new Error("clients");
    const body = await res.json();
    state.tenants = Array.isArray(body.tenants) ? body.tenants : [];
    renderClients();
    renderClientScopeOptions();
    renderTenantOptions();
    render();
    setClientsStatus("");
    return true;
  } catch {
    setClientsStatus("تعذّر تحميل العملاء — حاول مرة أخرى", "error");
    return false;
  }
}

function normalizeClientColor(value, fallback) {
  const color = String(value || "").trim();
  if (/^#[0-9a-f]{3}$/i.test(color)) {
    return `#${color.slice(1).split("").map((channel) => channel + channel).join("")}`;
  }
  return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

function editClient(tenantId) {
  const tenant = state.tenants.find((item) => item.id === tenantId);
  if (!tenant) return;
  const config = tenant.config || {};
  state.editingClientId = tenant.id;
  setClientsStatus("");
  renderClientTemplateOptions(tenant.templateId || "realestate");
  el.clientName.value = tenant.name || "";
  el.clientSlug.value = tenant.slug || "";
  el.clientPrimaryColor.value = normalizeClientColor(config.primaryColor, "#14b8a6");
  el.clientAccentColor.value = normalizeClientColor(config.accentColor, "#f59e0b");
  el.clientLogo.value = config.logo || "";
  el.clientPhone.value = config.phone || "";
  el.clientEmail.value = config.email || "";
  el.clientGreeting.value = config.greeting || "";
  el.clientOrigins.value = (tenant.allowedOrigins || []).join("\n");
  el.clientSlug.disabled = true;
  el.clientTemplate.disabled = true;
  el.clientSubmit.textContent = "حفظ التعديلات";
  el.clientEmbed.textContent = getClientEmbedCode(tenant);
  el.clientEmbedCopy.disabled = !el.clientEmbed.textContent;
  el.clientName.focus();
  el.clientForm.scrollIntoView?.({ block: "nearest" });
}

function resetClientForm() {
  state.editingClientId = "";
  el.clientForm.reset?.();
  el.clientName.value = "";
  el.clientSlug.value = "";
  renderClientTemplateOptions("realestate");
  el.clientPrimaryColor.value = "#14b8a6";
  el.clientAccentColor.value = "#f59e0b";
  el.clientLogo.value = "";
  el.clientPhone.value = "";
  el.clientEmail.value = "";
  el.clientGreeting.value = "";
  el.clientOrigins.value = "";
  el.clientSlug.disabled = false;
  el.clientTemplate.disabled = false;
  el.clientSubmit.textContent = "إنشاء عميل";
  el.clientEmbed.textContent = "";
  el.clientEmbedCopy.disabled = true;
  setClientsStatus("");
}

function normalizeClientOrigins() {
  const origins = el.clientOrigins.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("protocol");
    } catch {
      return { error: origin };
    }
  }
  return { origins };
}

function readClientBranding() {
  return {
    primaryColor: el.clientPrimaryColor.value.trim(),
    accentColor: el.clientAccentColor.value.trim(),
    greeting: el.clientGreeting.value.trim(),
    logo: el.clientLogo.value.trim(),
    phone: el.clientPhone.value.trim(),
    email: el.clientEmail.value.trim(),
  };
}

function upsertClient(tenant) {
  const index = state.tenants.findIndex((item) => item.id === tenant.id);
  if (index === -1) state.tenants.push(tenant);
  else state.tenants[index] = tenant;
}

async function submitClientForm() {
  if (el.clientSubmit.disabled) return false;
  const editingId = state.editingClientId;
  const existing = editingId ? state.tenants.find((tenant) => tenant.id === editingId) : null;
  if (editingId && !existing) {
    setClientsStatus("العميل غير موجود — حدّث القائمة وحاول مرة أخرى", "error");
    return false;
  }
  const name = el.clientName.value.trim();
  if (!name) {
    setClientsStatus("اسم العميل مطلوب", "error");
    el.clientName.focus();
    return false;
  }
  const { origins, error } = normalizeClientOrigins();
  if (error) {
    setClientsStatus(`نطاق غير صالح: ${error}`, "error");
    el.clientOrigins.focus();
    return false;
  }

  const creating = !editingId;
  const config = readClientBranding();
  el.clientSubmit.disabled = true;
  el.clientSubmit.textContent = "جارٍ الحفظ…";
  setClientsStatus("جارٍ الحفظ…");
  try {
    let response;
    if (creating) {
      const payload = { name, templateId: el.clientTemplate.value, config };
      const slug = el.clientSlug.value.trim();
      if (slug) payload.slug = slug;
      response = await fetch("/api/tenants", {
        method: "POST",
        credentials: "include",
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
    } else {
      response = await fetch(`/api/tenants/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: authHeaders,
        body: JSON.stringify({ name, status: existing.status || "active", config }),
      });
    }
    const body = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!response.ok) {
      setClientsStatus(body?.error?.message || "تعذّر حفظ العميل — حاول مرة أخرى", "error");
      return false;
    }

    let tenant = body.tenant;
    if (!tenant) throw new Error("tenant");
    let embedCode = body.embedCode || getClientEmbedCode(tenant);
    upsertClient(tenant);
    // Switch immediately after a successful create so a failed origins request
    // can be retried as an edit instead of creating a duplicate client.
    if (creating) {
      state.editingClientId = tenant.id;
      el.clientSlug.disabled = true;
      el.clientTemplate.disabled = true;
    }

    const originsRes = await fetch(`/api/tenants/${encodeURIComponent(tenant.id)}/origins`, {
      method: "PUT",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ origins }),
    });
    const originsBody = await originsRes.json().catch(() => ({}));
    if (originsRes.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!originsRes.ok) {
      setClientsStatus(originsBody?.error?.message || "تعذّر حفظ النطاقات — حاول مرة أخرى", "error");
      return false;
    }
    tenant = { ...tenant, allowedOrigins: originsBody.allowedOrigins || origins };
    upsertClient(tenant);
    await loadClients();
    editClient(tenant.id);
    embedCode = embedCode || getClientEmbedCode(tenant);
    el.clientEmbed.textContent = embedCode;
    el.clientEmbedCopy.disabled = !embedCode;
    if (!state.settingsTenantId) applyTenantSettings(tenant.id);
    setClientsStatus(creating ? "تم إنشاء العميل ✅" : "تم حفظ بيانات العميل ✅");
    return true;
  } catch {
    setClientsStatus("تعذّر حفظ العميل — حاول مرة أخرى", "error");
    return false;
  } finally {
    el.clientSubmit.disabled = false;
    el.clientSubmit.textContent = state.editingClientId ? "حفظ التعديلات" : "إنشاء عميل";
  }
}

async function setClientStatus(tenantId, status) {
  const tenant = state.tenants.find((item) => item.id === tenantId);
  if (!tenant || (status !== "active" && status !== "suspended")) return false;
  setClientsStatus(status === "active" ? "جارٍ تفعيل العميل…" : "جارٍ تعليق العميل…");
  try {
    const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ status }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) {
      setClientsStatus(body?.error?.message || "تعذّر تحديث حالة العميل", "error");
      return false;
    }
    if (body.tenant) upsertClient(body.tenant);
    await loadClients();
    setClientsStatus(status === "active" ? "تم تفعيل العميل ✅" : "تم تعليق العميل ✅");
    return true;
  } catch {
    setClientsStatus("تعذّر تحديث حالة العميل — حاول مرة أخرى", "error");
    return false;
  }
}

function copyEmbedWithExecCommand(code) {
  if (typeof document.execCommand !== "function") return false;
  const textarea = document.createElement("textarea");
  textarea.value = code;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return document.execCommand("copy");
  } finally {
    textarea.remove();
    el.clientEmbedCopy.focus();
  }
}

async function copyEmbedCode() {
  const code = el.clientEmbed.textContent || "";
  if (!code) {
    setClientsStatus("لا يوجد كود للنسخ", "error");
    return;
  }
  let copied = false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
    } catch {
      copied = false;
    }
  }
  if (!copied) {
    try {
      copied = copyEmbedWithExecCommand(code);
    } catch {
      copied = false;
    }
  }
  if (copied) setClientsStatus("تم النسخ ✅");
  else setClientsStatus("تعذّر النسخ — حاول مرة أخرى", "error");
}

el.clientForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  submitClientForm();
});
el.clientReset?.addEventListener("click", () => {
  resetClientForm();
  el.clientName.focus();
});
el.clientEmbedCopy?.addEventListener("click", copyEmbedCode);

// ---------- channel management (Telegram / WhatsApp) ----------
const CHANNEL_LABELS = {
  web: "الموقع (Widget)",
  telegram: "تيليجرام",
  whatsapp: "واتساب",
};

const CHANNEL_FIELDS = {
  telegram: [
    { key: "botToken", label: "Bot Token", secret: true },
    { key: "webhookSecret", label: "Webhook Secret", secret: true },
  ],
  whatsapp: [
    { key: "phoneNumberId", label: "Phone Number ID" },
    { key: "accessToken", label: "Access Token", secret: true },
    { key: "verifyToken", label: "Verify Token", secret: true },
    { key: "businessAccountId", label: "Business Account ID" },
    { key: "appSecret", label: "App Secret", secret: true },
    { key: "approvedTemplates", label: "قوالب معتمدة (مفصولة بفواصل)", list: true },
  ],
};

function setChannelsStatus(text, tone) {
  if (!el.channelsStatus) return;
  el.channelsStatus.textContent = text || "";
  if (tone) el.channelsStatus.dataset.tone = tone;
  else delete el.channelsStatus.dataset.tone;
}

function setChannelStatus(node, text, tone) {
  if (!node) return;
  node.textContent = text || "";
  if (tone) node.dataset.tone = tone;
  else delete node.dataset.tone;
}

function renderChannelField(channelName, field, value) {
  const id = `ysa-channel-${channelName}-${field.key}`;
  const raw = field.list
    ? Array.isArray(value)
      ? value.join(", ")
      : String(value || "")
    : String(value ?? "");
  return `<label class="ysa-channel-field" for="${id}">
    <span>${escapeHtml(field.label)}</span>
    <input id="${id}" class="ysa-input" type="${field.secret ? "password" : "text"}"
      data-channel-field="${escapeHtml(field.key)}"
      ${field.list ? 'data-list="true"' : ""}
      value="${escapeHtml(raw)}" autocomplete="off" />
  </label>`;
}

function renderChannelCard(channel) {
  const name = channel.channel;
  const label = CHANNEL_LABELS[name] || name;
  const stats = channel.stats || { leads: 0, messages: 0 };

  if (name === "web") {
    return `<div class="ysa-channel-card" data-channel="${escapeHtml(name)}">
      <div class="ysa-channel-card-head">
        <span class="ysa-channel-name">${escapeHtml(label)} <span class="ysa-channel-badge">قناة أساسية</span></span>
        <span class="ysa-channel-stats">Leads: ${stats.leads} · رسائل: ${stats.messages}</span>
      </div>
      <p class="ysa-channels-hint">تعمل تلقائياً داخل الموقع ولا تحتاج إعداداً.</p>
    </div>`;
  }

  const fields = CHANNEL_FIELDS[name] || [];
  const config = channel.config || {};
  const fieldsHtml = fields.map((field) => renderChannelField(name, field, config[field.key])).join("");
  const checked = channel.enabled ? " checked" : "";
  const badge = channel.exists
    ? channel.configured
      ? "مفعّل"
      : "ناقص الإعداد"
    : "غير مضاف";

  return `<div class="ysa-channel-card" data-channel="${escapeHtml(name)}" data-exists="${channel.exists ? "true" : "false"}">
    <div class="ysa-channel-card-head">
      <span class="ysa-channel-name">${escapeHtml(label)} <span class="ysa-channel-badge">${escapeHtml(badge)}</span></span>
      <span class="ysa-channel-stats">Leads: ${stats.leads} · رسائل: ${stats.messages}</span>
    </div>
    <div class="ysa-channel-grid">${fieldsHtml}</div>
    <div class="ysa-channel-actions">
      <label class="ysa-channel-toggle">
        <input type="checkbox" id="ysa-channel-${escapeHtml(name)}-enabled"${checked} />
        <span>مفعّلة</span>
      </label>
      <input class="ysa-input" type="text" data-channel-test
        placeholder="معرّف المستخدم للاختبار" aria-label="معرّف المستخدم للاختبار" />
      <button type="button" class="ysa-btn" data-channel-save>حفظ</button>
      <button type="button" class="ysa-action-btn" data-channel-test-send>إرسال اختبار</button>
      <span class="ysa-channel-status" role="status"></span>
    </div>
  </div>`;
}

function renderChannels() {
  if (!el.channelsList) return;
  el.channelsList.innerHTML = state.channels.map(renderChannelCard).join("");
  el.channelsList.querySelectorAll("[data-channel]").forEach((card) => {
    const name = card.dataset.channel;
    if (name === "web") return;
    card.querySelector("[data-channel-save]")?.addEventListener("click", () => saveChannel(name, card));
    card.querySelector("[data-channel-test-send]")?.addEventListener("click", () => testChannel(name, card));
  });
}

function readChannelConfig(card) {
  const config = {};
  card.querySelectorAll("[data-channel-field]").forEach((input) => {
    const key = input.dataset.channelField;
    const value = input.value.trim();
    if (input.dataset.list === "true") {
      config[key] = value
        ? value
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean)
        : [];
    } else {
      config[key] = value;
    }
  });
  return config;
}

async function loadChannels() {
  if (!el.channelsList) return;
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  setChannelsStatus("جارٍ التحميل…");
  try {
    const res = await fetch(`/api/tenants/${encodeURIComponent(tenantId)}/channels`, {
      credentials: "include",
      headers: authHeaders,
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("channels");
    const body = await res.json();
    state.channels = Array.isArray(body.channels) ? body.channels : [];
    renderChannels();
    setChannelsStatus("");
  } catch {
    setChannelsStatus("تعذّر تحميل القنوات — حاول مرة أخرى", "error");
  }
}

async function saveChannel(name, card) {
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  const statusNode = card.querySelector(".ysa-channel-status");
  const config = readChannelConfig(card);
  const enabled = card.querySelector(`#ysa-channel-${name}-enabled`)?.checked ?? true;
  const exists = card.dataset.exists === "true";
  setChannelStatus(statusNode, "جارٍ الحفظ…");

  const url = exists
    ? `/api/tenants/${encodeURIComponent(tenantId)}/channels/${encodeURIComponent(name)}`
    : `/api/tenants/${encodeURIComponent(tenantId)}/channels`;
  const body = exists ? { config, enabled } : { channel: name, config, enabled };

  try {
    const res = await fetch(url, {
      method: exists ? "PATCH" : "POST",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify(body),
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("save");
    setChannelStatus(statusNode, "تم الحفظ ✅");
    await loadChannels();
  } catch {
    setChannelStatus(statusNode, "تعذّر الحفظ — حاول مرة أخرى", "error");
  }
}

async function testChannel(name, card) {
  const tenantId = state.settingsTenantId;
  const externalUserId = card.querySelector("[data-channel-test]")?.value.trim();
  const statusNode = card.querySelector(".ysa-channel-status");
  if (!tenantId) return;
  if (!externalUserId) {
    setChannelStatus(statusNode, "اكتب معرّف المستخدم أولاً", "error");
    return;
  }
  setChannelStatus(statusNode, "جارٍ الإرسال…");
  try {
    const res = await fetch(`/api/channels/${encodeURIComponent(name)}/test`, {
      method: "POST",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ tenantId, externalUserId, message: "رسالة تجريبية من YS AI Solutions" }),
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("test");
    const body = await res.json();
    if (body.success) setChannelStatus(statusNode, "تم إرسال الاختبار ✅");
    else setChannelStatus(statusNode, body.error || "لم يُرسل الاختبار", "error");
  } catch {
    setChannelStatus(statusNode, "تعذّر إرسال الاختبار", "error");
  }
}

// ---------- analytics ----------
function setAnalyticsStatus(text, tone) {
  if (!el.analyticsStatus) return;
  el.analyticsStatus.textContent = text || "";
  if (tone) el.analyticsStatus.dataset.tone = tone;
  else delete el.analyticsStatus.dataset.tone;
}

function renderAnalytics() {
  const data = state.analytics;
  if (!data) return;
  const totals = data.totals || {};
  el.analyticsTotal.textContent = String(totals.leads ?? 0);
  el.analyticsConversion.textContent = `${totals.conversionRate ?? 0}%`;
  el.analyticsHotRate.textContent = `${totals.hotRate ?? 0}%`;
  el.analyticsWon.textContent = String(totals.won ?? 0);

  const byDay = Array.isArray(data.byDay) ? data.byDay : [];
  const max = Math.max(1, ...byDay.map((item) => Number(item.count) || 0));
  el.analyticsChart.innerHTML = byDay
    .map((item) => {
      const count = Number(item.count) || 0;
      const height = Math.round((count / max) * 100);
      const date = String(item.date || "");
      return `<div class="ysa-chart-col" title="${escapeHtml(date)}: ${count}">
        <div class="ysa-chart-bar" style="height:${height}%"></div>
        <div class="ysa-chart-date">${escapeHtml(date.slice(5))}</div>
      </div>`;
    })
    .join("");

  const funnel = Array.isArray(data.funnel) ? data.funnel : [];
  el.analyticsFunnel.innerHTML = funnel
    .map((stage) => {
      const rate = Math.max(0, Math.min(100, Number(stage.rate) || 0));
      return `<li class="ysa-funnel-item">
        <div class="ysa-funnel-meta"><span>${escapeHtml(stage.label)}</span><span>${Number(stage.count) || 0} · ${rate}%</span></div>
        <div class="ysa-funnel-track"><div class="ysa-funnel-fill" style="width:${rate}%"></div></div>
      </li>`;
    })
    .join("");

  const total = Number(totals.leads) || 0;
  const sources = Object.entries(data.bySource || {}).sort((a, b) => Number(b[1]) - Number(a[1]));
  el.analyticsSources.innerHTML = sources.length
    ? sources
        .map(([source, count]) => {
          const percentage = total ? Math.round((Number(count) / total) * 100) : 0;
          return `<tr><td>${escapeHtml(source)}</td><td>${Number(count) || 0}</td><td>${percentage}%</td></tr>`;
        })
        .join("")
    : `<tr><td colspan="3" style="color:var(--muted)">لا توجد بيانات</td></tr>`;
}

let analyticsRequestGeneration = 0;

async function loadAnalytics() {
  if (!el.analyticsChart) return;
  const requestGeneration = ++analyticsRequestGeneration;
  state.analyticsLoading = true;
  setAnalyticsStatus("جارٍ التحميل…");
  try {
    const params = new URLSearchParams({ days: String(state.analyticsDays) });
    if (state.scopeTenantId) params.set("tenantId", state.scopeTenantId);
    const res = await fetch(`/api/analytics/overview?${params.toString()}`, {
      credentials: "include",
      headers: authHeaders,
    });
    if (requestGeneration !== analyticsRequestGeneration) return;
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("analytics");
    const body = await res.json();
    if (requestGeneration !== analyticsRequestGeneration) return;
    state.analytics = body;
    renderAnalytics();
    setAnalyticsStatus("");
  } catch {
    if (requestGeneration === analyticsRequestGeneration) {
      setAnalyticsStatus("تعذّر تحميل التحليلات", "error");
    }
  } finally {
    if (requestGeneration === analyticsRequestGeneration) {
      state.analyticsLoading = false;
    }
  }
}

el.analyticsRefresh?.addEventListener("click", loadAnalytics);
el.analyticsDays?.addEventListener("change", () => {
  state.analyticsDays = Number(el.analyticsDays.value) || 30;
  loadAnalytics();
});

// ---------- export CSV ----------
el.exportBtn.addEventListener("click", async () => {
  const params = new URLSearchParams();
  params.set("days", String(state.analyticsDays));
  if (state.filters.status) params.set("status", state.filters.status);
  if (state.filters.classification) params.set("classification", state.filters.classification);
  if (state.filters.from) params.set("from", state.filters.from);
  if (state.filters.to) params.set("to", state.filters.to);
  if (state.scopeTenantId) params.set("tenantId", state.scopeTenantId);
  try {
    const res = await fetch(`/api/analytics/export?${params.toString()}`, {
      credentials: "include",
      headers: authHeaders,
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("export");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ys-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch {
    state.error = "تعذّر تصدير الملف — حاول مرة أخرى";
    el.errorBanner.hidden = false;
  }
});

// ---------- knowledge base (Excel / CSV) ----------
const KNOWLEDGE_FIELD_LABELS = {
  name: "الاسم",
  price: "السعر",
  location: "المكان",
  area: "المساحة",
  bedrooms: "غرف النوم",
  bathrooms: "الحمامات",
  type: "النوع",
  purpose: "الغرض",
  description: "الوصف",
  phone: "الموبايل",
  url: "الرابط",
  status: "الحالة",
};

const KNOWLEDGE_STATUS_LABELS = {
  ready: "جاهز ✅",
  partial: "جاهز مع أخطاء ⚠️",
  failed: "فشل ❌",
};

function setKnowledgeStatus(text, tone) {
  if (!el.knowledgeStatus) return;
  el.knowledgeStatus.textContent = text || "";
  if (tone) el.knowledgeStatus.dataset.tone = tone;
  else delete el.knowledgeStatus.dataset.tone;
}

function formatKnowledgeDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toISOString().slice(0, 10);
}

function renderKnowledgeList() {
  if (!el.knowledgeList) return;
  if (state.knowledgeFiles.length === 0) {
    el.knowledgeList.innerHTML =
      '<tr><td colspan="8" class="ysa-knowledge-empty">مفيش ملفات مرفوعة للعميل ده لحد الآن.</td></tr>';
    return;
  }
  el.knowledgeList.innerHTML = state.knowledgeFiles
    .map((file) => {
      const status = KNOWLEDGE_STATUS_LABELS[file.status] || file.status || "—";
      const isPdf = file.fileType === "pdf";
      const chunksCount = isPdf ? Number(file.chunksCount || 0) : 0;
      return `<tr>
        <td>${escapeHtml(file.name)}</td>
        <td>${escapeHtml(String(file.fileType || "—").toUpperCase())}</td>
        <td>${Number(file.rowCount) || 0}</td>
        <td>${isPdf ? chunksCount : "—"}</td>
        <td>${Number(file.errorCount) || 0}</td>
        <td>${escapeHtml(formatKnowledgeDate(file.createdAt))}</td>
        <td>${escapeHtml(status)}</td>
        <td class="ysa-actions">
          <button type="button" class="ysa-action-btn" data-knowledge-preview="${escapeHtml(file.id)}">معاينة</button>
          <button type="button" class="ysa-action-btn ysa-action-btn-danger" data-knowledge-delete="${escapeHtml(file.id)}">حذف</button>
        </td>
      </tr>`;
    })
    .join("");

  el.knowledgeList.querySelectorAll("[data-knowledge-preview]").forEach((button) => {
    button.addEventListener("click", () => previewKnowledgeFile(button.dataset.knowledgePreview));
  });
  el.knowledgeList.querySelectorAll("[data-knowledge-delete]").forEach((button) => {
    button.addEventListener("click", () => deleteKnowledgeFile(button.dataset.knowledgeDelete));
  });
}

async function loadKnowledge() {
  if (!el.knowledgeList) return;
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  setKnowledgeStatus("جارٍ التحميل…");
  try {
    const res = await fetch(
      `/api/knowledge/files?tenantId=${encodeURIComponent(tenantId)}`,
      { credentials: "include", headers: authHeaders },
    );
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("knowledge");
    const body = await res.json();
    state.knowledgeFiles = Array.isArray(body.files) ? body.files : [];
    renderKnowledgeList();
    setKnowledgeStatus("");
  } catch {
    setKnowledgeStatus("تعذّر تحميل قاعدة المعرفة — حاول مرة أخرى", "error");
  }
}

async function loadAIUsage() {
  if (!el.aiMessagesToday) return;
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  try {
    const res = await fetch(
      `/api/llm/usage?tenantId=${encodeURIComponent(tenantId)}`,
      { credentials: "include", headers: authHeaders },
    );
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("ai-usage");
    const body = await res.json();
    state.aiUsage = body;
    renderAIUsage();
  } catch {
    // Silently fail, AI usage is optional
  }
}

function renderAIUsage() {
  if (!state.aiUsage || !el.aiMessagesToday) return;
  const usage = state.aiUsage;
  const today = usage.today || {};
  const limits = usage.limits || {};
  const usagePct = usage.usagePercent || {};
  const history = usage.history || [];

  el.aiMessagesToday.textContent = today.messages?.toLocaleString() || "0";
  el.aiTokensToday.textContent = today.tokens?.toLocaleString() || "0";
  el.aiCostToday.textContent = today.cost ? `${today.cost.toFixed(4)} $` : "0 $";
  
  const pct = Math.max(usagePct.tokens || 0, usagePct.messages || 0);
  el.aiUsagePct.textContent = `${pct}%`;
  if (pct >= 80) {
    el.aiUsagePct.style.color = "var(--ys-danger-fg-on-dark)";
  } else if (pct >= 50) {
    el.aiUsagePct.style.color = "var(--ys-warning-fg-on-dark, #f59e0b)";
  } else {
    el.aiUsagePct.style.color = "var(--ys-teal)";
  }

  // Render providers table
  if (el.aiProvidersBody) {
    const byProvider = today.byProvider || {};
    const costRates = usage.costRates || {};
    el.aiProvidersBody.innerHTML = Object.entries(byProvider)
      .map(([provider, tokens]) => {
        const rate = costRates[provider] ?? 0;
        const cost = tokens > 0 ? (tokens / 1000) * rate : 0;
        return `<tr>
          <td>${escapeHtml(provider)}</td>
          <td>${today.messages ? Math.round(today.messages * (tokens / (today.tokens || 1))) : 0}</td>
          <td>${Number(tokens).toLocaleString()}</td>
          <td>${cost.toFixed(4)} $</td>
        </tr>`;
      })
      .join("");
  }

  // Render alerts
  if (el.aiAlerts) {
    const alerts = [];
    if (usage.isLimited) {
      alerts.push(`⚠️ تم تجاوز الحد اليومي — سيتم استخدام القواعد فقط`);
    } else if (pct >= 80) {
      alerts.push(`⚠️ استخدام عالي (${pct}%) — قريب من الحد اليومي`);
    }
    if (alerts.length > 0) {
      el.aiAlerts.innerHTML = alerts.map(a => `<div class="ysa-alert ysa-alert-warning">${a}</div>`).join("");
    } else {
      el.aiAlerts.innerHTML = "";
    }
  }

  // Render chart
  if (el.aiUsageChart && history.length > 0) {
    const ctx = el.aiUsageChart.getContext("2d");
    ctx.clearRect(0, 0, el.aiUsageChart.width, el.aiUsageChart.height);
    const maxTokens = Math.max(...history.map(d => d.tokens || 0), 1);
    const width = el.aiUsageChart.width;
    const height = el.aiUsageChart.height;
    const barWidth = width / history.length;
    history.slice().reverse().forEach((day, i) => {
      const x = i * barWidth;
      const barHeight = ((day.tokens || 0) / maxTokens) * (height - 20);
      const y = height - barHeight - 10;
      ctx.fillStyle = day.tokens > (limits.maxTokensPerDay || 100000) * 0.8 ? "rgba(239, 68, 68, 0.8)" : "rgba(20, 184, 166, 0.8)";
      ctx.fillRect(x + 2, y, barWidth - 4, barHeight);
      ctx.fillStyle = "rgba(255,255,255,0.6)";
      ctx.font = "9px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(day.date?.slice(5) || "", x + barWidth / 2, height - 2);
    });
  }
}

function hideKnowledgeMapping() {
  if (!el.knowledgeMapping) return;
  el.knowledgeMapping.hidden = true;
  el.knowledgeMapping.innerHTML = "";
}

function readKnowledgeMapping() {
  const mapping = {};
  el.knowledgeMapping?.querySelectorAll("[data-knowledge-map]").forEach((select) => {
    const value = select.value;
    if (value) mapping[select.dataset.knowledgeMap] = value;
  });
  return mapping;
}

function renderKnowledgeMapping(payload) {
  if (!el.knowledgeMapping) return;
  const columns = Array.isArray(payload.columns) ? payload.columns : [];
  const detected = payload.mapping && typeof payload.mapping === "object" ? payload.mapping : {};
  const rows = Object.keys(KNOWLEDGE_FIELD_LABELS)
    .map((field) => {
      const selected = detected[field] || "";
      const options = ['<option value="">— بدون —</option>']
        .concat(
          columns.map((column) => {
            const isSelected = column === selected ? " selected" : "";
            return `<option value="${escapeHtml(column)}"${isSelected}>${escapeHtml(column)}</option>`;
          }),
        )
        .join("");
      const required = field === "name" ? " *" : "";
      return `<label class="ysa-channel-field">
        <span>${escapeHtml(KNOWLEDGE_FIELD_LABELS[field])}${required}</span>
        <select class="ysa-select" data-knowledge-map="${escapeHtml(field)}">${options}</select>
      </label>`;
    })
    .join("");
  el.knowledgeMapping.innerHTML = `<div class="ysa-knowledge-mapping-grid">${rows}</div>
    <div class="ysa-channel-actions">
      <button type="button" class="ysa-btn" id="ysa-knowledge-apply-mapping">تطبيق الربط ورفع الملف</button>
      <span class="ysa-channels-hint">اختار عمود الاسم على الأقل.</span>
    </div>`;
  el.knowledgeMapping.hidden = false;
  el.knowledgeMapping
    .querySelector("#ysa-knowledge-apply-mapping")
    ?.addEventListener("click", () => uploadKnowledge());
}

async function uploadKnowledge() {
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  const file = state.knowledgePendingFile || el.knowledgeFile?.files?.[0];
  if (!file) {
    setKnowledgeStatus("اختار ملف .xlsx أو .csv الأول", "error");
    return;
  }
  state.knowledgePendingFile = file;
  const form = new FormData();
  form.append("file", file);
  form.append("tenantId", tenantId);
  const mapping = readKnowledgeMapping();
  if (Object.keys(mapping).length > 0) {
    form.append("mapping", JSON.stringify(mapping));
  }

  setKnowledgeStatus("جارٍ رفع الملف…");
  try {
    const res = await fetch("/api/knowledge/upload", {
      method: "POST",
      credentials: "include",
      body: form,
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    const body = await res.json().catch(() => null);
    if (res.status === 422 && body?.error?.code === "MAPPING_REQUIRED") {
      renderKnowledgeMapping(body);
      setKnowledgeStatus("مش قادرين نحدد عمود الاسم. اختار الأعمدة المناسبة.", "error");
      return;
    }
    if (!res.ok) {
      setKnowledgeStatus(body?.error?.message || "تعذّر رفع الملف — حاول مرة أخرى", "error");
      return;
    }
    state.knowledgePendingFile = null;
    if (el.knowledgeFile) el.knowledgeFile.value = "";
    hideKnowledgeMapping();
    const rowCount = Number(body?.file?.rowCount) || 0;
    const errors = Number(body?.file?.errorCount) || 0;
    setKnowledgeStatus(
      errors > 0
        ? `تم رفع الملف: ${rowCount} صف سليم و${errors} صف فيه أخطاء.`
        : `تم رفع الملف: ${rowCount} صف.`,
    );
    await loadKnowledge();
    await loadAIUsage();
  } catch {
    setKnowledgeStatus("تعذّر رفع الملف — حاول مرة أخرى", "error");
  }
}

async function previewKnowledgeFile(fileId) {
  if (!el.knowledgePreview) return;
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  try {
    const res = await fetch(
      `/api/knowledge/files/${encodeURIComponent(fileId)}/preview?tenantId=${encodeURIComponent(tenantId)}`,
      { credentials: "include", headers: authHeaders },
    );
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("preview");
    const body = await res.json();
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const file = body.file || {};
    const isPdf = file.fileType === "pdf";
    const total = Number(body.total) || 0;
    const header = `<h3>معاينة: ${escapeHtml(file.name || "")} (${total} ${isPdf ? "شظية" : "صف"})</h3>`;
    if (rows.length === 0) {
      el.knowledgePreview.innerHTML = `${header}<div class="ysa-knowledge-empty">${isPdf ? "الملف مفيهوش شظايا صالحة." : "الملف مفيهوش صفوف صالحة."}</div>`;
      return;
    }
    if (isPdf) {
      // PDF chunks preview
      const head = `<tr><th>#</th><th>المحتوى</th><th>التوكنز</th><th>الصفحة</th></tr>`;
      const bodyRows = rows
        .map(
          (row) =>
            `<tr><td>${escapeHtml(String(row.chunkIndex ?? ""))}</td><td>${escapeHtml(String(row.content ?? "").slice(0, 300))}${String(row.content ?? "").length > 300 ? "…" : ""}</td><td>${escapeHtml(String(row.tokens ?? ""))}</td><td>${escapeHtml(String(row.pageNumber ?? "—"))}</td></tr>`,
        )
        .join("");
      el.knowledgePreview.innerHTML = `${header}
        <div class="ysa-table-wrap">
          <table class="ysa-table">
            <thead>${head}</thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>`;
    } else {
      // Excel/CSV rows preview
      const columns = [];
      rows.forEach((row) => {
        Object.keys(row || {}).forEach((key) => {
          if (!columns.includes(key)) columns.push(key);
        });
      });
      const head = columns
        .map((column) => `<th>${escapeHtml(KNOWLEDGE_FIELD_LABELS[column] || column)}</th>`)
        .join("");
      const bodyRows = rows
        .map(
          (row) =>
            `<tr>${columns
              .map((column) => `<td>${escapeHtml(row?.[column] ?? "")}</td>`)
              .join("")}</tr>`,
        )
        .join("");
      el.knowledgePreview.innerHTML = `${header}
        <div class="ysa-table-wrap">
          <table class="ysa-table">
            <thead><tr>${head}</tr></thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>`;
    }
  } catch {
    el.knowledgePreview.innerHTML =
      '<div class="ysa-knowledge-empty">تعذّر تحميل المعاينة — حاول مرة أخرى.</div>';
  }
}

async function deleteKnowledgeFile(fileId) {
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  if (!window.confirm("تحب تحذف الملف ده وكل صفوفه؟")) return;
  try {
    const res = await fetch(
      `/api/knowledge/files/${encodeURIComponent(fileId)}?tenantId=${encodeURIComponent(tenantId)}`,
      { method: "DELETE", credentials: "include", headers: authHeaders },
    );
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("delete");
    if (el.knowledgePreview) el.knowledgePreview.innerHTML = "";
    setKnowledgeStatus("تم حذف الملف.");
    await loadKnowledge();
    await loadAIUsage();
  } catch {
    setKnowledgeStatus("تعذّر حذف الملف — حاول مرة أخرى", "error");
  }
}

el.knowledgeUpload?.addEventListener("click", () => uploadKnowledge());
el.knowledgeFile?.addEventListener("change", () => {
  state.knowledgePendingFile = null;
  hideKnowledgeMapping();
  setKnowledgeStatus("");
});

// ---------- AI Provider Management ----------
const AI_PROVIDER_LABELS = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  groq: "Groq",
  google: "Google (Gemini)",
  custom: "مخصص",
};

// Health dot per provider status (migration v7 `status` column): green /
// amber / red / gray. The label is the dot's accessible name; lastError (when
// present) rides along as the dot's title text.
const AI_PROVIDER_HEALTH = {
  healthy: { className: "ysa-health-healthy", labelKey: "admin.models.health.healthy", fallback: "سليم" },
  suspect: { className: "ysa-health-suspect", labelKey: "admin.models.health.suspect", fallback: "مشكوك في صحته" },
  down: { className: "ysa-health-down", labelKey: "admin.models.health.down", fallback: "متوقف" },
  disabled: { className: "ysa-health-disabled", labelKey: "admin.models.health.disabled", fallback: "معطّل" },
};

function setAIProvidersStatus(text, tone) {
  if (!el.aiProvidersStatus) return;
  el.aiProvidersStatus.textContent = text || "";
  if (tone) el.aiProvidersStatus.dataset.tone = tone;
  else delete el.aiProvidersStatus.dataset.tone;
}

function formatBudget(value) {
  const num = Number(value);
  if (Number.isNaN(num) || num === 0) return "—";
  return `${num.toLocaleString()} $`;
}

function renderAIProviders() {
  if (!el.aiProvidersList) return;
  if (!state.aiProviders.length) {
    el.aiProvidersList.innerHTML = '<tr><td colspan="11" class="ysa-knowledge-empty">لا يوجد مزودون مضافون بعد.</td></tr>';
    return;
  }
  el.aiProvidersList.innerHTML = state.aiProviders
    .map((provider) => {
      const label = AI_PROVIDER_LABELS[provider.name] || provider.name;
      const statusLabel = provider.enabled ? "مفعّل" : "معطّل";
      const statusClass = provider.enabled ? "ysa-badge-cold" : "ysa-badge-unqualified";
      const health = AI_PROVIDER_HEALTH[provider.status] || AI_PROVIDER_HEALTH.healthy;
      const healthLabel = adminT(health.labelKey) || health.fallback;
      const healthTitle = provider.lastError ? ` title="${escapeHtml(provider.lastError)}"` : "";
      return `<tr data-provider-id="${escapeHtml(provider.id)}">
        <td>${escapeHtml(label)}</td>
        <td dir="ltr">${escapeHtml(provider.baseUrl || "—")}</td>
        <td dir="ltr">${escapeHtml(provider.model || "—")}</td>
        <td dir="ltr"><code>********</code></td>
        <td><span class="ysa-badge ${statusClass}">${escapeHtml(statusLabel)}</span></td>
        <td><span class="ysa-health-dot ${health.className}" role="img" aria-label="${escapeHtml(healthLabel)}"${healthTitle}></span></td>
        <td>${escapeHtml(String(provider.priority ?? "—"))}</td>
        <td>${escapeHtml(String(provider.rateLimitRpm ?? "—"))}</td>
        <td>${escapeHtml(String(provider.rateLimitTpm ?? "—"))}</td>
        <td>${escapeHtml(formatBudget(provider.monthlyBudgetUsd))}</td>
        <td>
          <div class="ysa-actions">
            <button type="button" class="ysa-action-btn" data-ai-provider-edit="${escapeHtml(provider.id)}">تعديل</button>
            <button type="button" class="ysa-action-btn" data-ai-provider-test="${escapeHtml(provider.id)}">اختبار</button>
            <button type="button" class="ysa-action-btn${provider.enabled ? " ysa-action-btn-danger" : ""}" data-ai-provider-toggle="${escapeHtml(provider.id)}" data-next-status="${provider.enabled ? "false" : "true"}">${provider.enabled ? "تعطيل" : "تفعيل"}</button>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  el.aiProvidersList.querySelectorAll("[data-ai-provider-edit]").forEach((button) => {
    button.addEventListener("click", () => editAIProvider(button.dataset.aiProviderEdit));
  });
  el.aiProvidersList.querySelectorAll("[data-ai-provider-test]").forEach((button) => {
    button.addEventListener("click", () => testAIProvider(button.dataset.aiProviderTest, button.closest("tr")));
  });
  el.aiProvidersList.querySelectorAll("[data-ai-provider-toggle]").forEach((button) => {
    button.addEventListener("click", () => setAIProviderStatus(button.dataset.aiProviderToggle, button.dataset.nextStatus === "true"));
  });
}

async function loadAIProviders() {
  if (!el.aiProvidersList) return;
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  setAIProvidersStatus("جارٍ التحميل…");
  try {
    const res = await fetch(
      `/api/ai-providers?tenantId=${encodeURIComponent(tenantId)}`,
      { credentials: "include", headers: authHeaders },
    );
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("ai-providers");
    const body = await res.json();
    state.aiProviders = Array.isArray(body.providers) ? body.providers : [];
    renderAIProviders();
    setAIProvidersStatus("");
  } catch {
    setAIProvidersStatus("تعذّر تحميل المزودين — حاول مرة أخرى", "error");
  }
}

function resetAIProviderForm() {
  state.editingAIProviderId = "";
  if (el.aiProviderForm) el.aiProviderForm.reset?.();
  el.aiProviderName.value = "";
  el.aiProviderBaseUrl.value = "";
  el.aiProviderApiKey.value = "";
  el.aiProviderModel.value = "";
  el.aiProviderEnabled.value = "true";
  el.aiProviderPriority.value = "100";
  el.aiProviderRateLimitRpm.value = "60";
  el.aiProviderRateLimitTpm.value = "100000";
  el.aiProviderMonthlyBudget.value = "0";
  el.aiProviderSubmit.textContent = "إنشاء مزود";
  setAIProvidersStatus("");
}

function editAIProvider(providerId) {
  const provider = state.aiProviders.find((p) => p.id === providerId);
  if (!provider) return;
  state.editingAIProviderId = providerId;
  setAIProvidersStatus("");
  el.aiProviderName.value = provider.name;
  el.aiProviderBaseUrl.value = provider.baseUrl || "";
  el.aiProviderApiKey.value = "********"; // masked
  el.aiProviderModel.value = provider.model || "";
  el.aiProviderEnabled.value = provider.enabled ? "true" : "false";
  el.aiProviderPriority.value = String(provider.priority ?? 100);
  el.aiProviderRateLimitRpm.value = String(provider.rateLimitRpm ?? 60);
  el.aiProviderRateLimitTpm.value = String(provider.rateLimitTpm ?? 100000);
  el.aiProviderMonthlyBudget.value = String(provider.monthlyBudgetUsd ?? 0);
  el.aiProviderSubmit.textContent = "حفظ التعديلات";
  el.aiProviderForm.scrollIntoView?.({ block: "nearest" });
}

async function submitAIProviderForm() {
  if (el.aiProviderSubmit.disabled) return false;
  const editingId = state.editingAIProviderId;
  const name = el.aiProviderName.value.trim();
  const baseUrl = el.aiProviderBaseUrl.value.trim();
  const apiKey = el.aiProviderApiKey.value;
  const model = el.aiProviderModel.value.trim();
  const enabled = el.aiProviderEnabled.value === "true";
  const priority = Number(el.aiProviderPriority.value) || 100;
  const rateLimitRpm = Number(el.aiProviderRateLimitRpm.value) || 60;
  const rateLimitTpm = Number(el.aiProviderRateLimitTpm.value) || 100000;
  const monthlyBudgetUsd = Number(el.aiProviderMonthlyBudget.value) || 0;

  if (!name) {
    setAIProvidersStatus("اسم المزود مطلوب", "error");
    el.aiProviderName.focus();
    return false;
  }
  if (!baseUrl) {
    setAIProvidersStatus("الرابط الأساسي مطلوب", "error");
    el.aiProviderBaseUrl.focus();
    return false;
  }
  if (!model) {
    setAIProvidersStatus("النموذج مطلوب", "error");
    el.aiProviderModel.focus();
    return false;
  }
  // For create, apiKey is required. For edit, if masked (********), we omit apiKey to preserve the stored key.
  const creating = !editingId;
  if (creating && !apiKey) {
    setAIProvidersStatus("مفتاح API مطلوب", "error");
    el.aiProviderApiKey.focus();
    return false;
  }

  const tenantId = state.settingsTenantId;
  if (!tenantId) {
    setAIProvidersStatus("اختر عميلاً أولاً", "error");
    return false;
  }

  el.aiProviderSubmit.disabled = true;
  el.aiProviderSubmit.textContent = "جارٍ الحفظ…";
  setAIProvidersStatus("جارٍ الحفظ…");

  try {
    let response;
    const payload = {
      tenantId,
      model,
      enabled,
      priority,
      rateLimitRpm,
      rateLimitTpm,
      monthlyBudgetUsd,
    };
    // Only include name and baseUrl on create
    if (creating) {
      payload.name = name;
      payload.baseUrl = baseUrl;
    }
    // Only include apiKey on create or when explicitly providing a new key (not masked)
    if (creating || (apiKey !== "********")) {
      payload.apiKey = apiKey;
    }
    // For masked edit, apiKey is omitted entirely - the API treats undefined as preserve-key
    if (creating) {
      response = await fetch("/api/ai-providers", {
        method: "POST",
        credentials: "include",
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
    } else {
      response = await fetch(`/api/ai-providers/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
    }
    const body = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!response.ok) {
      let msg = body?.error?.message || (creating ? "تعذّر إنشاء المزود" : "تعذّر تحديث المزود");
      // Translate common error messages
      if (msg.includes("already exists") || msg.includes("duplicate")) {
        msg = "المزود موجود بالفعل";
      }
      setAIProvidersStatus(msg, "error");
      return false;
    }
    await loadAIProviders();
    resetAIProviderForm();
    setAIProvidersStatus(creating ? "تم إنشاء المزود ✅" : "تم حفظ التعديلات ✅");
    return true;
  } catch {
    setAIProvidersStatus("تعذّر الحفظ — حاول مرة أخرى", "error");
    return false;
  } finally {
    el.aiProviderSubmit.disabled = false;
    el.aiProviderSubmit.textContent = state.editingAIProviderId ? "حفظ التعديلات" : "إنشاء مزود";
  }
}

async function testAIProvider(providerId, card) {
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  const statusNode = card?.querySelector(".ysa-channel-status") || card?.querySelector("[role=status]") || null;
  if (statusNode) statusNode.textContent = "جارٍ الاختبار…";
  try {
    const res = await fetch(`/api/ai-providers/${encodeURIComponent(providerId)}/test`, {
      method: "POST",
      credentials: "include",
      headers: authHeaders,
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (res.ok && body.success) {
      if (statusNode) statusNode.textContent = `نجاح (${body.latencyMs}ms) ✅`;
      else setAIProvidersStatus(`اختبار ناجح (${body.latencyMs}ms) ✅`);
    } else {
      const rawError = body.error;
      const msg = typeof rawError === "string"
        ? rawError
        : (rawError?.message || "فشل الاتصال");
      if (statusNode) statusNode.textContent = msg;
      else setAIProvidersStatus(msg, "error");
    }
  } catch {
    if (statusNode) statusNode.textContent = "تعذّر الاختبار";
    else setAIProvidersStatus("تعذّر الاختبار — حاول مرة أخرى", "error");
  }
}

async function setAIProviderStatus(providerId, enabled) {
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  setAIProvidersStatus(enabled ? "جارٍ تفعيل المزود…" : "جارٍ تعطيل المزود…");
  try {
    const res = await fetch(`/api/ai-providers/${encodeURIComponent(providerId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ enabled }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) {
      setAIProvidersStatus(body?.error?.message || "تعذّر تحديث حالة المزود", "error");
      return false;
    }
    await loadAIProviders();
    setAIProvidersStatus(enabled ? "تم تفعيل المزود ✅" : "تم تعطيل المزود ✅");
    return true;
  } catch {
    setAIProvidersStatus("تعذّر تحديث حالة المزود — حاول مرة أخرى", "error");
    return false;
  }
}

// ---------- Recent model events (llm_events) ----------
function renderAIEvents() {
  if (!el.aiEventsList) return;
  if (!state.aiEvents.length) {
    el.aiEventsList.innerHTML = `<tr><td colspan="4" class="ysa-knowledge-empty">${escapeHtml(adminT("admin.models.events.empty") || "مفيش أحداث مسجلة لسه")}</td></tr>`;
    return;
  }
  el.aiEventsList.innerHTML = state.aiEvents
    .map((event) => {
      // Same time format as the audit log: ISO sliced, no milliseconds.
      const when = event.createdAt ? String(event.createdAt).slice(0, 19).replace("T", " ") : "—";
      return `<tr>
        <td dir="ltr">${escapeHtml(when)}</td>
        <td>${escapeHtml(event.providerName || "—")}</td>
        <td dir="ltr">${escapeHtml(event.eventType || "—")}</td>
        <td dir="ltr">${escapeHtml(event.detail || "—")}</td>
      </tr>`;
    })
    .join("");
}

async function loadAIEvents() {
  if (!el.aiEventsList) return;
  const tenantId = state.settingsTenantId;
  if (!tenantId) return;
  try {
    const res = await fetch(
      `/api/ai-providers/events?limit=20&tenantId=${encodeURIComponent(tenantId)}`,
      { credentials: "include", headers: authHeaders },
    );
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("ai-events");
    const body = await res.json();
    state.aiEvents = Array.isArray(body.events) ? body.events : [];
    renderAIEvents();
  } catch {
    state.aiEvents = [];
    el.aiEventsList.innerHTML = `<tr><td colspan="4" class="ysa-knowledge-empty">${escapeHtml(adminT("admin.models.events.error") || "تعذّر تحميل أحداث النماذج — حاول مرة أخرى")}</td></tr>`;
  }
}

// ---------- AI Provider event listeners ----------
el.aiProviderForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  submitAIProviderForm();
});
el.aiProviderReset?.addEventListener("click", () => {
  resetAIProviderForm();
});

// ---------- Add-model flow: presets → discover → ticks → batch (Task 5) ----------
//
// One-flow add-model: pick a preset, type a group name + API key, discover
// the provider's models, tick the ones to add (with an editable purpose per
// row), then submit a single batch request. The API key is used for the
// discover + batch calls only — it is cleared after a successful add and is
// never rendered back into the page.

// Static fallback preset ids (mirrors lib/ai/presets.js order) used when the
// /api/ai-providers/presets endpoint is unavailable.
const FALLBACK_AI_MODEL_PRESETS = ["nvidia", "deepseek", "google", "openai", "custom"];

// Client mirror of lib/ai/presets.js (FAST_MODEL_HINTS checked before
// STRONG_MODEL_HINTS) so each discovered row's purpose tag matches what the
// batch endpoint stores when the admin doesn't override it. Keep both lists
// in sync with the server module.
const AI_FAST_PURPOSE_HINTS = ["mini", "nano", "flash", "lite", "small", "instant", "haiku", "8b", "7b", "6b", "4b", "3b", "1b"];
const AI_STRONG_PURPOSE_HINTS = ["70b", "72b", "90b", "235b", "253b", "340b", "405b", "550b", "671b", "deepseek-r1", "deepseek-chat", "deepseek-v3", "gpt-4", "gpt-5", "o1", "o3", "ultra", "opus", "reasoning"];

function aiModelPurposeHint(modelId) {
  const id = String(modelId ?? "").toLowerCase();
  if (!id) return "chat-fast";
  if (AI_FAST_PURPOSE_HINTS.some((hint) => id.includes(hint))) return "chat-fast";
  return AI_STRONG_PURPOSE_HINTS.some((hint) => id.includes(hint)) ? "chat-strong" : "chat-fast";
}

async function loadAIModelPresets() {
  try {
    const res = await fetch("/api/ai-providers/presets", { credentials: "include", headers: authHeaders });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("ai-presets");
    const body = await res.json();
    state.aiModelPresets = Array.isArray(body.presets) ? body.presets : [];
  } catch {
    // Keep the flow alive on the static fallback list.
    state.aiModelPresets = [];
  }
  renderAIModelPresetOptions();
}

function renderAIModelPresetOptions() {
  if (!el.aiAddPreset) return;
  const ids = state.aiModelPresets.length
    ? state.aiModelPresets.map((preset) => String(preset?.id ?? "")).filter(Boolean)
    : FALLBACK_AI_MODEL_PRESETS;
  const current = el.aiAddPreset.value;
  el.aiAddPreset.innerHTML = ids
    .map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`)
    .join("");
  // Default to nvidia when present, else the first preset; keep the current
  // selection when it is still offered.
  const preferred = ids.includes(current) ? current : ids.includes("nvidia") ? "nvidia" : ids[0];
  el.aiAddPreset.value = preferred || "";
  toggleAIAddBaseUrlField();
}

// True when the selected preset needs an owner-typed base URL (only custom).
function aiAddPresetRequiresBaseUrl() {
  const presetId = el.aiAddPreset?.value || "nvidia";
  const known = state.aiModelPresets.find((preset) => preset?.id === presetId);
  return known ? Boolean(known.requiresBaseUrl) : presetId === "custom";
}

function toggleAIAddBaseUrlField() {
  if (!el.aiAddBaseUrlField) return;
  el.aiAddBaseUrlField.hidden = !aiAddPresetRequiresBaseUrl();
}

async function discoverAIModels() {
  if (!el.aiAddDiscover || el.aiAddDiscover.disabled) return false;
  const preset = el.aiAddPreset.value || "nvidia";
  const apiKey = el.aiAddApiKey.value;
  const requiresBaseUrl = aiAddPresetRequiresBaseUrl();
  const baseUrl = el.aiAddBaseUrl.value.trim();

  if (!apiKey) {
    setAIProvidersStatus(adminT("admin.models.add.keyRequired") || "مفتاح API مطلوب", "error");
    el.aiAddApiKey.focus();
    return false;
  }
  if (requiresBaseUrl && !baseUrl) {
    setAIProvidersStatus(adminT("admin.models.add.baseUrlRequired") || "الرابط الأساسي مطلوب", "error");
    el.aiAddBaseUrl.focus();
    return false;
  }

  const discoverLabel = adminT("admin.models.add.discover") || "اكتشاف الموديلات";
  const discoveringLabel = adminT("admin.models.add.discovering") || "جارٍ اكتشاف الموديلات…";
  el.aiAddDiscover.disabled = true;
  el.aiAddDiscover.textContent = discoveringLabel;
  setAIProvidersStatus(discoveringLabel);
  try {
    const payload = { preset, apiKey };
    if (requiresBaseUrl) payload.baseUrl = baseUrl;
    const res = await fetch("/api/ai-providers/discover", {
      method: "POST",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) {
      setAIProvidersStatus(
        body?.error?.message || adminT("admin.models.add.discoverError") || "تعذّر اكتشاف الموديلات — حاول مرة أخرى",
        "error",
      );
      return false;
    }
    const models = Array.isArray(body.models) ? body.models : [];
    state.aiDiscoveredModels = models
      .map((model) => ({
        id: String(model?.id ?? "").trim(),
        purpose: aiModelPurposeHint(model?.id),
        checked: true,
      }))
      .filter((model) => model.id);
    renderAIDiscoveredModels();
    setAIProvidersStatus("");
    return true;
  } catch {
    setAIProvidersStatus(
      adminT("admin.models.add.discoverError") || "تعذّر اكتشاف الموديلات — حاول مرة أخرى",
      "error",
    );
    return false;
  } finally {
    if (el.aiAddDiscover) {
      el.aiAddDiscover.disabled = false;
      el.aiAddDiscover.textContent = discoverLabel;
    }
  }
}

function renderAIDiscoveredModels() {
  if (!el.aiDiscoveredList) return;
  if (!state.aiDiscoveredModels.length) {
    el.aiDiscoveredList.innerHTML = `<p class="ysa-knowledge-empty">${escapeHtml(adminT("admin.models.add.discoveredEmpty") || "المزود مرجّعش موديلات")}</p>`;
    el.aiDiscoveredList.hidden = false;
    if (el.aiAddSubmit) el.aiAddSubmit.hidden = true;
    return;
  }
  const fastLabel = adminT("admin.models.purpose.fast") || "سريع";
  const strongLabel = adminT("admin.models.purpose.strong") || "قوي";
  const purposeLabel = adminT("admin.models.add.purposeLabel") || "نوع الاستخدام";
  el.aiDiscoveredList.innerHTML = state.aiDiscoveredModels
    .map(
      (model, index) => `<div class="ysa-discovered-row" data-ai-model-row="${index}">
        <label class="ysa-discovered-check">
          <input type="checkbox" data-ai-model-check="${index}"${model.checked ? " checked" : ""} />
          <span dir="ltr">${escapeHtml(model.id)}</span>
        </label>
        <select class="ysa-select ysa-discovered-purpose" data-ai-model-purpose="${index}" aria-label="${escapeHtml(purposeLabel)}">
          <option value="chat-fast"${model.purpose === "chat-fast" ? " selected" : ""}>${escapeHtml(fastLabel)}</option>
          <option value="chat-strong"${model.purpose === "chat-strong" ? " selected" : ""}>${escapeHtml(strongLabel)}</option>
        </select>
      </div>`,
    )
    .join("");
  el.aiDiscoveredList.hidden = false;
  if (el.aiAddSubmit) el.aiAddSubmit.hidden = false;

  // Wire the per-row controls back into state (real DOM only — the test
  // harness's fake elements expose no children).
  el.aiDiscoveredList.querySelectorAll("[data-ai-model-check]").forEach((input) => {
    input.addEventListener("change", () => {
      const index = Number(input.dataset.aiModelCheck);
      if (state.aiDiscoveredModels[index]) state.aiDiscoveredModels[index].checked = input.checked;
    });
  });
  el.aiDiscoveredList.querySelectorAll("[data-ai-model-purpose]").forEach((select) => {
    select.addEventListener("change", () => {
      const index = Number(select.dataset.aiModelPurpose);
      if (state.aiDiscoveredModels[index]) state.aiDiscoveredModels[index].purpose = select.value;
    });
  });
}

async function submitAIModelsBatch() {
  if (!el.aiAddSubmit || el.aiAddSubmit.disabled) return false;
  const tenantId = state.settingsTenantId;
  if (!tenantId) {
    setAIProvidersStatus(adminT("admin.models.add.noTenant") || "اختر عميلاً أولاً", "error");
    return false;
  }
  const preset = el.aiAddPreset.value || "nvidia";
  const name = el.aiAddName.value.trim();
  const apiKey = el.aiAddApiKey.value;
  const requiresBaseUrl = aiAddPresetRequiresBaseUrl();
  const baseUrl = el.aiAddBaseUrl.value.trim();
  const selected = state.aiDiscoveredModels.filter((model) => model.checked !== false);

  if (!name) {
    setAIProvidersStatus(adminT("admin.models.add.nameRequired") || "اسم المجموعة مطلوب", "error");
    el.aiAddName.focus();
    return false;
  }
  if (!apiKey) {
    setAIProvidersStatus(adminT("admin.models.add.keyRequired") || "مفتاح API مطلوب", "error");
    el.aiAddApiKey.focus();
    return false;
  }
  if (requiresBaseUrl && !baseUrl) {
    setAIProvidersStatus(adminT("admin.models.add.baseUrlRequired") || "الرابط الأساسي مطلوب", "error");
    el.aiAddBaseUrl.focus();
    return false;
  }
  if (!selected.length) {
    setAIProvidersStatus(adminT("admin.models.add.selectRequired") || "اختار موديل واحد على الأقل", "error");
    return false;
  }

  const submitLabel = adminT("admin.models.add.submit") || "إضافة";
  el.aiAddSubmit.disabled = true;
  el.aiAddSubmit.textContent = adminT("admin.models.add.saving") || "جارٍ الإضافة…";
  setAIProvidersStatus(adminT("admin.models.add.saving") || "جارٍ الإضافة…");
  try {
    const payload = {
      tenantId,
      preset,
      apiKey,
      name,
      models: selected.map((model) => ({ id: model.id, purpose: model.purpose })),
    };
    if (requiresBaseUrl) payload.baseUrl = baseUrl;
    const res = await fetch("/api/ai-providers/batch", {
      method: "POST",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) {
      setAIProvidersStatus(
        body?.error?.message || adminT("admin.models.add.error") || "تعذّرت إضافة الموديلات — حاول مرة أخرى",
        "error",
      );
      return false;
    }
    const created = Array.isArray(body.providers) ? body.providers : [];
    const failed = Array.isArray(body.failed) ? body.failed : [];
    // Clear the used key and the discovered list, then refresh the providers.
    el.aiAddApiKey.value = "";
    state.aiDiscoveredModels = [];
    renderAIDiscoveredModels();
    await loadAIProviders();
    let message = (adminT("admin.models.add.added") || "تمت إضافة {count} موديل ✅").replace(
      "{count}",
      String(created.length),
    );
    if (failed.length) {
      const failedModels = failed.map((entry) => entry?.model).filter(Boolean).join("، ");
      message += ` — ${adminT("admin.models.add.partialFailed") || "تعذّرت إضافة"}: ${failedModels}`;
    }
    setAIProvidersStatus(message, failed.length ? "error" : undefined);
    return true;
  } catch {
    setAIProvidersStatus(
      adminT("admin.models.add.error") || "تعذّرت إضافة الموديلات — حاول مرة أخرى",
      "error",
    );
    return false;
  } finally {
    if (el.aiAddSubmit) {
      el.aiAddSubmit.disabled = false;
      el.aiAddSubmit.textContent = submitLabel;
    }
  }
}

el.aiAddModelsForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  discoverAIModels();
});
el.aiAddPreset?.addEventListener("change", () => {
  toggleAIAddBaseUrlField();
});
el.aiAddSubmit?.addEventListener("click", () => {
  submitAIModelsBatch();
});

// ---------- five-section navigation and support mode (Task 8) ----------
const ADMIN_SECTION_KEYS = ["overview", "clients", "usage", "models", "system"];

// Bilingual lookup against the shared platform dictionary (platform-i18n.js).
// Falls back to the Arabic literal at each call site when a key is missing.
function adminT(key) {
  const translations = globalThis.ysSiteTranslations || null;
  const lang = document.documentElement?.lang === "en" ? "en" : "ar";
  const value = translations?.[lang]?.[key];
  return typeof value === "string" && value.trim() ? value : null;
}

function setSectionStatus(node, text, tone) {
  if (!node) return;
  node.textContent = text || "";
  if (tone) node.dataset.tone = tone;
  else delete node.dataset.tone;
}

function showAdminSection(sectionKey) {
  const key = ADMIN_SECTION_KEYS.includes(sectionKey) ? sectionKey : "overview";
  document.querySelectorAll("[data-admin-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.adminPanel !== key;
  });
  document.querySelectorAll("[data-admin-section]").forEach((button) => {
    const active = button.dataset.adminSection === key;
    button.classList?.toggle("is-active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
}

document.querySelectorAll("[data-admin-section]").forEach((button) => {
  button.addEventListener("click", () => showAdminSection(button.dataset.adminSection));
});
document.querySelectorAll("[data-admin-goto]").forEach((button) => {
  button.addEventListener("click", () => showAdminSection(button.dataset.adminGoto));
});

// Support mode: per-tenant leads/conversation browsing moved off the home
// screen behind an explicit click (design §5.3 / anti-goal A1 hygiene). The
// leads elements stay in the DOM, so the existing lead handlers keep working.
function toggleSupportMode() {
  if (!el.supportLeads) return;
  const show = el.supportLeads.hidden;
  el.supportLeads.hidden = !show;
  if (el.supportToggle) {
    el.supportToggle.textContent = show
      ? adminT("admin.support.close") || "إخفاء الـ Leads"
      : adminT("admin.support.open") || "وضع الدعم — عرض الـ Leads";
  }
}
el.supportToggle?.addEventListener("click", toggleSupportMode);

// ---------- platform overview (Task 8) ----------
function renderOverview() {
  const data = state.overview;
  if (!data || !el.ovActiveTenants) return;
  el.ovActiveTenants.textContent = String(data.activeTenants ?? 0);
  el.ovLeadsToday.textContent = String(data.leadsToday ?? 0);
  el.ovHotToday.textContent = String(data.hotLeadsToday ?? 0);
  const providers = data.providers || {};
  el.ovProviders.textContent = `${providers.enabled ?? 0} / ${providers.total ?? 0}`;
  if (el.ovDb) {
    el.ovDb.textContent = data.dbConnected ? "●" : "○";
    el.ovDb.dataset.tone = data.dbConnected ? "ok" : "error";
  }
  if (el.ovSchema) el.ovSchema.textContent = String(data.schemaVersion ?? 0);
  setSectionStatus(el.overviewStatus, "");
}

async function loadOverview() {
  if (!el.ovActiveTenants) return;
  setSectionStatus(el.overviewStatus, adminT("admin.common.loading") || "جارٍ التحميل…");
  try {
    const res = await fetch("/api/admin/overview", { credentials: "include", headers: authHeaders });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("overview");
    state.overview = await res.json();
    renderOverview();
  } catch {
    setSectionStatus(
      el.overviewStatus,
      adminT("admin.overview.error") || "تعذّر تحميل النظرة العامة — حاول مرة أخرى",
      "error",
    );
  }
}

// ---------- monthly usage & cost (Task 8) ----------
function renderUsageMonthly() {
  if (!el.usageBody) return;
  const rows = Array.isArray(state.usageMonthly?.tenants) ? state.usageMonthly.tenants : [];
  if (!rows.length) {
    el.usageBody.innerHTML = `<tr><td colspan="7" class="ysa-knowledge-empty">${escapeHtml(adminT("admin.usage.empty") || "مفيش استخدام مسجل للشهر ده")}</td></tr>`;
    return;
  }
  el.usageBody.innerHTML = rows
    .map((row) => {
      const cap = row.dailyCap || {};
      const byProvider =
        Object.entries(row.byProvider || {})
          .map(([provider, tokens]) => `${escapeHtml(provider)}: ${escapeHtml(String(tokens))}`)
          .join(" · ") || "—";
      // Task 6 / Review Focus #4: how often the tenant hit its daily cap this
      // month. Tenants without the field honestly report 0.
      const rateLimited = escapeHtml(Number(row.rateLimitedEvents || 0).toLocaleString());
      return `<tr>
        <td>${escapeHtml(row.tenantName || "—")}</td>
        <td>${escapeHtml(Number(row.tokens || 0).toLocaleString())}</td>
        <td>${escapeHtml(Number(row.messages || 0).toLocaleString())}</td>
        <td>${escapeHtml(Number(row.cost || 0).toFixed(4))} $</td>
        <td>${byProvider}</td>
        <td>${escapeHtml(String(cap.tokensLimit ?? "—"))} / ${escapeHtml(String(cap.messagesLimit ?? "—"))}</td>
        <td>${rateLimited}</td>
      </tr>`;
    })
    .join("");
}

async function loadUsageMonthly() {
  if (!el.usageBody) return;
  const month = el.usageMonth?.value || "";
  const qs = month ? `?month=${encodeURIComponent(month)}` : "";
  setSectionStatus(el.usageStatus, adminT("admin.common.loading") || "جارٍ التحميل…");
  try {
    const res = await fetch(`/api/admin/usage/monthly${qs}`, {
      credentials: "include",
      headers: authHeaders,
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("usage");
    state.usageMonthly = await res.json();
    renderUsageMonthly();
    setSectionStatus(el.usageStatus, "");
  } catch {
    setSectionStatus(
      el.usageStatus,
      adminT("admin.usage.error") || "تعذّر تحميل الاستخدام الشهري — حاول مرة أخرى",
      "error",
    );
  }
}

// ---------- client portal accounts (Task 3 endpoints, Task 8 UI) ----------
const ACCOUNT_STATUS_LABELS = { active: "نشط", disabled: "موقوف" };

function setAccountsStatus(text, tone) {
  setSectionStatus(el.accountsStatus, text, tone);
}

function renderAccountsTenantOptions() {
  if (!el.accountsTenant) return;
  el.accountsTenant.innerHTML = state.tenants
    .map(
      (tenant) =>
        `<option value="${escapeHtml(tenant.id)}">${escapeHtml(tenant.name)} (${escapeHtml(tenant.slug)})</option>`,
    )
    .join("");
}

function renderTenantAccounts() {
  if (!el.accountsList) return;
  if (!state.accounts.length) {
    el.accountsList.innerHTML = `<tr><td colspan="4" class="ysa-knowledge-empty">${escapeHtml(adminT("admin.accounts.empty") || "مفيش حسابات لبوابة العميل ده لسه")}</td></tr>`;
    return;
  }
  el.accountsList.innerHTML = state.accounts
    .map((account) => {
      const statusLabel = ACCOUNT_STATUS_LABELS[account.status] || account.status || "—";
      const isActive = account.status === "active";
      const nextStatus = isActive ? "disabled" : "active";
      const toggleLabel = isActive
        ? adminT("admin.accounts.disable") || "تعطيل"
        : adminT("admin.accounts.enable") || "تفعيل";
      return `<tr>
        <td dir="ltr">${escapeHtml(account.email || "—")}</td>
        <td><span class="ysa-badge ${isActive ? "ysa-badge-cold" : "ysa-badge-unqualified"}">${escapeHtml(statusLabel)}</span></td>
        <td>${escapeHtml(account.lastLoginAt ? String(account.lastLoginAt).slice(0, 10) : "—")}</td>
        <td class="ysa-actions">
          <button type="button" class="ysa-action-btn" data-account-reset="${escapeHtml(account.id)}">${escapeHtml(adminT("admin.accounts.reset") || "إعادة تعيين كلمة السر")}</button>
          <button type="button" class="ysa-action-btn${isActive ? " ysa-action-btn-danger" : ""}" data-account-status="${escapeHtml(account.id)}" data-next-status="${nextStatus}">${escapeHtml(toggleLabel)}</button>
        </td>
      </tr>`;
    })
    .join("");

  el.accountsList.querySelectorAll("[data-account-reset]").forEach((button) => {
    button.addEventListener("click", () => startAccountReset(button.dataset.accountReset));
  });
  el.accountsList.querySelectorAll("[data-account-status]").forEach((button) => {
    button.addEventListener("click", () => setAccountStatus(button.dataset.accountStatus, button.dataset.nextStatus));
  });
}

async function loadTenantAccounts(tenantId) {
  if (!el.accountsList) return;
  const id = String(tenantId || el.accountsTenant?.value || state.accountsTenantId || "");
  if (!id) return;
  state.accountsTenantId = id;
  setAccountsStatus(adminT("admin.accounts.loading") || "جارٍ تحميل الحسابات…");
  try {
    const res = await fetch(`/api/admin/tenants/${encodeURIComponent(id)}/accounts`, {
      credentials: "include",
      headers: authHeaders,
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("accounts");
    const body = await res.json();
    state.accounts = Array.isArray(body.accounts) ? body.accounts : [];
    renderTenantAccounts();
    setAccountsStatus("");
  } catch {
    setAccountsStatus(adminT("admin.accounts.error") || "تعذّر تحميل الحسابات — حاول مرة أخرى", "error");
  }
}

async function createTenantAccount() {
  const tenantId = state.accountsTenantId || el.accountsTenant?.value || "";
  if (!tenantId) {
    setAccountsStatus(adminT("admin.accounts.noTenant") || "اختار عميلًا الأول", "error");
    return false;
  }
  const email = String(el.accountEmail?.value || "").trim();
  const password = String(el.accountPassword?.value || "");
  if (!email || !password) {
    setAccountsStatus(adminT("admin.accounts.required") || "البريد الإلكتروني وكلمة السر مطلوبين", "error");
    return false;
  }
  try {
    const res = await fetch(`/api/admin/tenants/${encodeURIComponent(tenantId)}/accounts`, {
      method: "POST",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ email, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) {
      const code = body?.error?.code;
      let message;
      if (code === "EMAIL_TAKEN") {
        message = adminT("admin.accounts.emailTaken") || "البريد الإلكتروني مستخدم بالفعل";
      } else if (code === "WEAK_PASSWORD") {
        message = adminT("admin.accounts.weakPassword") || "كلمة السر لازم تكون 8 حروف على الأقل";
      } else {
        message = adminT("admin.accounts.createError") || "تعذّر إنشاء الحساب — حاول مرة أخرى";
      }
      setAccountsStatus(message, "error");
      return false;
    }
    if (el.accountEmail) el.accountEmail.value = "";
    if (el.accountPassword) el.accountPassword.value = "";
    await loadTenantAccounts(tenantId);
    setAccountsStatus(adminT("admin.accounts.createDone") || "تم إنشاء الحساب ✅");
    return true;
  } catch {
    setAccountsStatus(adminT("admin.accounts.createError") || "تعذّر إنشاء الحساب — حاول مرة أخرى", "error");
    return false;
  }
}

function startAccountReset(accountId) {
  state.resetAccountId = String(accountId || "");
  const account = state.accounts.find((item) => item.id === state.resetAccountId);
  if (el.accountResetTarget) el.accountResetTarget.textContent = account?.email || state.resetAccountId;
  if (el.accountResetBox) el.accountResetBox.hidden = false;
  el.accountResetPassword?.focus?.();
}

function cancelAccountReset() {
  state.resetAccountId = "";
  if (el.accountResetBox) el.accountResetBox.hidden = true;
  if (el.accountResetPassword) el.accountResetPassword.value = "";
  if (el.accountResetTarget) el.accountResetTarget.textContent = "";
}

async function submitAccountReset() {
  const accountId = state.resetAccountId;
  if (!accountId) return false;
  const password = String(el.accountResetPassword?.value || "");
  if (!password) {
    setAccountsStatus(adminT("admin.accounts.resetRequired") || "كلمة السر الجديدة مطلوبة", "error");
    return false;
  }
  try {
    const res = await fetch(`/api/admin/accounts/${encodeURIComponent(accountId)}/reset-password`, {
      method: "POST",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ password }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) {
      const message =
        body?.error?.code === "WEAK_PASSWORD"
          ? adminT("admin.accounts.weakPassword") || "كلمة السر لازم تكون 8 حروف على الأقل"
          : adminT("admin.accounts.resetError") || "تعذّر تغيير كلمة السر — حاول مرة أخرى";
      setAccountsStatus(message, "error");
      return false;
    }
    cancelAccountReset();
    await loadTenantAccounts(state.accountsTenantId);
    setAccountsStatus(adminT("admin.accounts.resetDone") || "تم تغيير كلمة السر ✅");
    return true;
  } catch {
    setAccountsStatus(adminT("admin.accounts.resetError") || "تعذّر تغيير كلمة السر — حاول مرة أخرى", "error");
    return false;
  }
}

async function setAccountStatus(accountId, status) {
  const id = String(accountId || "");
  const next = status === "active" ? "active" : "disabled";
  if (!id) return false;
  try {
    const res = await fetch(`/api/admin/accounts/${encodeURIComponent(id)}/set-status`, {
      method: "POST",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ status: next }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) {
      setAccountsStatus(
        adminT("admin.accounts.statusError") || "تعذّر تحديث حالة الحساب — حاول مرة أخرى",
        "error",
      );
      return false;
    }
    await loadTenantAccounts(state.accountsTenantId);
    setAccountsStatus(
      next === "active"
        ? adminT("admin.accounts.enabledDone") || "الحساب اتفعل ✅"
        : adminT("admin.accounts.disabledDone") || "الحساب اتعطل ✅",
    );
    return true;
  } catch {
    setAccountsStatus(
      adminT("admin.accounts.statusError") || "تعذّر تحديث حالة الحساب — حاول مرة أخرى",
      "error",
    );
    return false;
  }
}

el.accountsTenant?.addEventListener("change", () => loadTenantAccounts(el.accountsTenant.value));
el.accountCreateForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  createTenantAccount();
});
el.accountResetSubmit?.addEventListener("click", () => submitAccountReset());
el.accountResetCancel?.addEventListener("click", () => cancelAccountReset());

// ---------- knowledge gaps per client (Task 10 APIs, Task 11 UI) ----------
// The ask-and-learn loop's admin surface: the selected tenant's knowledge
// gaps (open/closed counts + avg time-to-answer from the summary), the gap
// list, and an inline close form wired to POST /api/admin/knowledge-gaps/:id/close.

function setGapsStatus(text, tone) {
  setSectionStatus(el.gapsStatus, text, tone);
}

function renderGapsTenantOptions() {
  if (!el.gapsTenant) return;
  el.gapsTenant.innerHTML = state.tenants
    .map(
      (tenant) =>
        `<option value="${escapeHtml(tenant.id)}">${escapeHtml(tenant.name)} (${escapeHtml(tenant.slug)})</option>`,
    )
    .join("");
}

// Human-readable avg time-to-answer from milliseconds — the two largest
// non-zero units, never a raw millisecond dump. Zero (nothing closed yet)
// renders as an em dash, not a fabricated number.
function formatGapAvgTime(value) {
  const totalMs = Math.max(Number(value) || 0, 0);
  if (!totalMs) return "—";
  const totalSeconds = Math.round(totalMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];
  if (hours) parts.push(`${hours} ${adminT("admin.gaps.avgHours") || "ساعة"}`);
  if (minutes) parts.push(`${minutes} ${adminT("admin.gaps.avgMinutes") || "دقيقة"}`);
  if (!hours && seconds) parts.push(`${seconds} ${adminT("admin.gaps.avgSeconds") || "ثانية"}`);
  return parts.join(" ") || "—";
}

function renderTenantGaps() {
  if (!el.gapsList) return;
  const summary = state.gapsSummary || {};
  if (el.gapsOpen) el.gapsOpen.textContent = String(Number(summary.open) || 0);
  if (el.gapsClosed) el.gapsClosed.textContent = String(Number(summary.closed) || 0);
  if (el.gapsAvg) el.gapsAvg.textContent = formatGapAvgTime(summary.avgTimeToAnswerMs);

  if (!state.gaps.length) {
    el.gapsList.innerHTML = `<tr><td colspan="4" class="ysa-knowledge-empty">${escapeHtml(adminT("admin.gaps.empty") || "مفيش فجوات معرفية لسه")}</td></tr>`;
    return;
  }
  el.gapsList.innerHTML = state.gaps
    .map((gap) => {
      const isOpen = gap.status === "open";
      const statusLabel = isOpen
        ? adminT("admin.gaps.statusOpen") || "مفتوح"
        : adminT("admin.gaps.statusClosed") || "متجاوب عليه";
      const answer = gap.answer ? String(gap.answer) : "—";
      const action = isOpen
        ? `<button type="button" class="ysa-action-btn" data-gap-answer="${escapeHtml(gap.id)}">${escapeHtml(adminT("admin.gaps.answerAction") || "أجب")}</button>`
        : "";
      return `<tr>
        <td>${escapeHtml(gap.question || "—")}</td>
        <td>${escapeHtml(answer)}</td>
        <td><span class="ysa-badge ${isOpen ? "ysa-badge-warm" : "ysa-badge-cold"}">${escapeHtml(statusLabel)}</span></td>
        <td class="ysa-actions">${action}</td>
      </tr>`;
    })
    .join("");

  el.gapsList.querySelectorAll("[data-gap-answer]").forEach((button) => {
    button.addEventListener("click", () => startGapClose(button.dataset.gapAnswer));
  });
}

function startGapClose(gapId) {
  state.gapsAnswerGapId = String(gapId || "");
  const gap = state.gaps.find((item) => item.id === state.gapsAnswerGapId);
  if (el.gapsCloseTarget) el.gapsCloseTarget.textContent = gap?.question || state.gapsAnswerGapId;
  el.gapsAnswer?.focus?.();
}

async function closeKnowledgeGapAnswer() {
  const gapId = state.gapsAnswerGapId;
  if (!gapId) {
    setGapsStatus(adminT("admin.gaps.needGap") || "اختار سؤال من القائمة الأول", "error");
    return false;
  }
  const answer = String(el.gapsAnswer?.value || "").trim();
  if (!answer) {
    setGapsStatus(adminT("admin.gaps.answerRequired") || "الإجابة مطلوبة", "error");
    return false;
  }
  try {
    const res = await fetch(`/api/admin/knowledge-gaps/${encodeURIComponent(gapId)}/close`, {
      method: "POST",
      credentials: "include",
      headers: authHeaders,
      body: JSON.stringify({ answer }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) {
      const message =
        body?.error?.code === "GAP_NOT_FOUND"
          ? adminT("admin.gaps.notFound") || "السؤال ده مش موجود"
          : adminT("admin.gaps.closeError") || "تعذّر تسجيل الإجابة — حاول مرة أخرى";
      setGapsStatus(message, "error");
      return false;
    }
    if (el.gapsAnswer) el.gapsAnswer.value = "";
    state.gapsAnswerGapId = "";
    if (el.gapsCloseTarget) el.gapsCloseTarget.textContent = "";
    await loadTenantGaps(state.gapsTenantId);
    setGapsStatus(adminT("admin.gaps.closeDone") || "تم تسجيل الإجابة ✅");
    return true;
  } catch {
    setGapsStatus(adminT("admin.gaps.closeError") || "تعذّر تسجيل الإجابة — حاول مرة أخرى", "error");
    return false;
  }
}

async function loadTenantGaps(tenantId) {
  if (!el.gapsList) return;
  const id = String(tenantId || el.gapsTenant?.value || state.gapsTenantId || "");
  if (!id) return;
  state.gapsTenantId = id;
  setGapsStatus(adminT("admin.gaps.loading") || "جارٍ تحميل الفجوات…");
  try {
    const res = await fetch(`/api/admin/knowledge-gaps?tenantId=${encodeURIComponent(id)}`, {
      credentials: "include",
      headers: authHeaders,
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("gaps");
    const body = await res.json();
    state.gaps = Array.isArray(body.gaps) ? body.gaps : [];
    state.gapsSummary = body.summary && typeof body.summary === "object" ? body.summary : null;
    renderTenantGaps();
    setGapsStatus("");
  } catch {
    setGapsStatus(adminT("admin.gaps.error") || "تعذّر تحميل الفجوات — حاول مرة أخرى", "error");
  }
}

el.gapsTenant?.addEventListener("change", () => loadTenantGaps(el.gapsTenant.value));
el.gapsCloseForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  closeKnowledgeGapAnswer();
});

// ---------- session pause/resume (human takeover, Task 8 UI) ----------
function currentSessionTenantId() {
  return state.settingsTenantId || state.accountsTenantId || el.accountsTenant?.value || "";
}

function setSessionsStatus(text, tone) {
  setSectionStatus(el.sessionsStatus, text, tone);
}

async function setSessionPaused(action) {
  const tenantId = currentSessionTenantId();
  const sessionId = String(el.sessionInput?.value || "").trim();
  if (!tenantId || !sessionId) {
    setSessionsStatus(adminT("admin.sessions.needBoth") || "لازم تختار عميلًا وتلصق معرّف الجلسة", "error");
    return false;
  }
  setSessionsStatus(adminT("admin.sessions.working") || "جارٍ التنفيذ…");
  try {
    const res = await fetch(
      `/api/admin/tenants/${encodeURIComponent(tenantId)}/sessions/${encodeURIComponent(sessionId)}/${action}`,
      {
        method: "PATCH",
        credentials: "include",
        headers: authHeaders,
        body: JSON.stringify(action === "pause" ? { paused: true, by: "admin" } : { by: "admin" }),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return false;
    }
    if (!res.ok) {
      const code = body?.error?.code;
      let message;
      if (code === "SESSION_NOT_FOUND") {
        message = adminT("admin.sessions.notFound") || "جلسة غير موجودة";
      } else if (code === "TENANT_NOT_FOUND") {
        message = adminT("admin.sessions.tenantNotFound") || "عميل غير موجود";
      } else {
        message = adminT("admin.sessions.error") || "تعذّر تنفيذ العملية — حاول مرة أخرى";
      }
      setSessionsStatus(message, "error");
      return false;
    }
    if (el.sessionInput) el.sessionInput.value = "";
    setSessionsStatus(
      action === "pause"
        ? adminT("admin.sessions.paused") || "البوت متوقف في الجلسة دي ✅"
        : adminT("admin.sessions.resumed") || "البوت رجع شغال في الجلسة دي ✅",
    );
    return true;
  } catch {
    setSessionsStatus(adminT("admin.sessions.error") || "تعذّر تنفيذ العملية — حاول مرة أخرى", "error");
    return false;
  }
}

el.sessionPause?.addEventListener("click", () => setSessionPaused("pause"));
el.sessionResume?.addEventListener("click", () => setSessionPaused("resume"));

// ---------- system health + audit viewer (Task 8) ----------
function setHealthStatus(text, tone) {
  setSectionStatus(el.healthStatus, text, tone);
}

function formatUptime(seconds) {
  const total = Math.max(Number(seconds) || 0, 0);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function renderSystemHealth() {
  const data = state.systemHealth;
  if (!data || !el.healthDb) return;
  const dbConnected = data.database === "connected";
  el.healthDb.textContent = dbConnected
    ? adminT("admin.system.connected") || "متصل"
    : adminT("admin.system.disconnected") || "غير متصل";
  el.healthDb.dataset.tone = dbConnected ? "ok" : "error";
  if (el.healthSchema) el.healthSchema.textContent = String(data.schemaVersion ?? 0);
  if (el.healthRedis) el.healthRedis.textContent = String(data.redis || "—");
  if (el.healthUptime) el.healthUptime.textContent = formatUptime(data.uptime);
  if (el.healthVersion) el.healthVersion.textContent = String(data.version || "—");
  setHealthStatus("");
}

async function loadSystemHealth() {
  if (!el.healthDb) return;
  setHealthStatus(adminT("admin.common.loading") || "جارٍ التحميل…");
  try {
    const res = await fetch("/api/admin/health", { credentials: "include", headers: authHeaders });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("health");
    state.systemHealth = await res.json();
    renderSystemHealth();
  } catch {
    setHealthStatus(
      el.healthStatus,
      adminT("admin.system.error") || "تعذّر تحميل حالة النظام — حاول مرة أخرى",
      "error",
    );
  }
}

el.healthRefresh?.addEventListener("click", () => loadSystemHealth());

function setAuditStatus(text, tone) {
  setSectionStatus(el.auditStatus, text, tone);
}

function renderAuditLog() {
  if (!el.auditList) return;
  if (!state.auditEntries.length) {
    el.auditList.innerHTML = `<tr><td colspan="4" class="ysa-knowledge-empty">${escapeHtml(adminT("admin.audit.empty") || "مفيش أحداث مسجلة لسه")}</td></tr>`;
    return;
  }
  el.auditList.innerHTML = state.auditEntries
    .map((entry) => {
      const when = entry.createdAt ? String(entry.createdAt).slice(0, 19).replace("T", " ") : "—";
      return `<tr>
        <td dir="ltr">${escapeHtml(when)}</td>
        <td>${escapeHtml(entry.actor || "—")}</td>
        <td dir="ltr">${escapeHtml(entry.action || "—")}</td>
        <td dir="ltr">${escapeHtml(entry.tenantId || "—")}</td>
      </tr>`;
    })
    .join("");
}

async function loadAuditLog() {
  if (!el.auditList) return;
  setAuditStatus(adminT("admin.audit.loading") || "جارٍ التحميل…");
  try {
    const res = await fetch("/api/admin/audit?limit=50", { credentials: "include", headers: authHeaders });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("audit");
    const body = await res.json();
    state.auditEntries = Array.isArray(body.entries) ? body.entries : [];
    renderAuditLog();
    setAuditStatus("");
  } catch {
    setAuditStatus(
      el.auditStatus,
      adminT("admin.audit.error") || "تعذّر تحميل سجل التدقيق — حاول مرة أخرى",
      "error",
    );
  }
}

el.auditRefresh?.addEventListener("click", () => loadAuditLog());
el.usageRefresh?.addEventListener("click", () => loadUsageMonthly());
el.usageMonth?.addEventListener("change", () => loadUsageMonthly());

// ---------- init ----------
el.logout.addEventListener("click", async () => {
  await fetch("/api/admin/logout", { method: "POST", credentials: "include", headers: authHeaders });
  window.location.href = "/admin-login.html";
});

const authed = await ensureAuthed();
if (authed) {
  await loadSettings();
  await Promise.all([loadLeads(), loadAnalytics(), loadChannels(), loadKnowledge(), loadAIUsage(), loadAIProviders(), loadAIEvents(), loadAIModelPresets()]);
  // Task 8 five-section loaders. Every loader is guarded by element presence,
  // so a partially rendered page can never throw here.
  if (el.usageMonth && !el.usageMonth.value) el.usageMonth.value = new Date().toISOString().slice(0, 7);
  state.accountsTenantId = state.settingsTenantId || state.tenants[0]?.id || "";
  renderAccountsTenantOptions();
  if (el.accountsTenant && state.accountsTenantId) el.accountsTenant.value = state.accountsTenantId;
  await loadTenantAccounts(state.accountsTenantId);
  // Task 11 gaps panel: same selected tenant as the accounts panel by default.
  state.gapsTenantId = state.accountsTenantId;
  renderGapsTenantOptions();
  if (el.gapsTenant && state.gapsTenantId) el.gapsTenant.value = state.gapsTenantId;
  loadTenantGaps(state.gapsTenantId);
  loadOverview();
  loadUsageMonthly();
  loadSystemHealth();
  loadAuditLog();
}
