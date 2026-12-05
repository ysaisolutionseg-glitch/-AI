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
  analytics: null,
  analyticsDays: 30,
  analyticsLoading: false,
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

async function loadLeads() {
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
    const qs = params.toString();
    const res = await fetch(`/api/leads${qs ? `?${qs}` : ""}`, { credentials: "include", headers: authHeaders });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("load");
    const body = await res.json();
    state.leads = body.leads || [];
    render();
  } catch (e) {
    state.error = "حدث خطأ في تحميل البيانات — حاول مرة أخرى";
    el.errorBanner.hidden = false;
  } finally {
    state.loading = false;
    render();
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
    html += `<tr data-row="${rowNumber}">`;
    html += `<td>${lead.Timestamp ? escapeHtml(String(lead.Timestamp).slice(0, 10)) : "—"}</td>`;
    html += `<td>${escapeHtml(lead.Name || "—")}</td>`;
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
    const [tenantsRes, templatesRes] = await Promise.all([
      fetch("/api/tenants", { credentials: "include", headers: authHeaders }),
      fetch("/api/templates", { credentials: "include", headers: authHeaders }),
    ]);
    if (tenantsRes.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!tenantsRes.ok || !templatesRes.ok) throw new Error("settings");
    const tenantsBody = await tenantsRes.json();
    state.tenants = Array.isArray(tenantsBody.tenants) ? tenantsBody.tenants : [];
    state.templates = await templatesRes.json();
    renderTenantOptions();
    applyTenantSettings(state.settingsTenantId);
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
});
el.saveSettings.addEventListener("click", saveSettings);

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

async function loadAnalytics() {
  if (!el.analyticsChart) return;
  state.analyticsLoading = true;
  setAnalyticsStatus("جارٍ التحميل…");
  try {
    const res = await fetch(`/api/analytics/overview?days=${state.analyticsDays}`, {
      credentials: "include",
      headers: authHeaders,
    });
    if (res.status === 401) {
      window.location.href = "/admin-login.html";
      return;
    }
    if (!res.ok) throw new Error("analytics");
    state.analytics = await res.json();
    renderAnalytics();
    setAnalyticsStatus("");
  } catch {
    setAnalyticsStatus("تعذّر تحميل التحليلات", "error");
  } finally {
    state.analyticsLoading = false;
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

// ---------- init ----------
el.logout.addEventListener("click", async () => {
  await fetch("/api/admin/logout", { method: "POST", credentials: "include", headers: authHeaders });
  window.location.href = "/admin-login.html";
});

const authed = await ensureAuthed();
if (authed) {
  await loadSettings();
  await Promise.all([loadLeads(), loadAnalytics()]);
}
