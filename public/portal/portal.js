/* YS Dalil — client portal SPA.
   Classic script: no modules, no framework. Tenant identity (colors, logo,
   company name) is applied from /api/portal/branding through safe sinks
   only: colors go to CSS custom properties, the logo to an <img> src after
   an https:// check, and every API value is rendered with textContent /
   DOM creation — tenant config and API data are never interpolated into
   markup strings. All user-facing strings come from the shared bilingual
   dictionary (window.ysSiteTranslations, portal.* keys). */
(function () {
  "use strict";

  var LANGUAGE_STORAGE_KEY = "ys-dalil-language";
  var POLL_INTERVAL_MS = 30000;
  var DEFAULT_PRIMARY_COLOR = "#14b8a6";
  var DEFAULT_ACCENT_COLOR = "#f59e0b";
  var FALLBACK_COMPANY_NAME = "YS Dalil";
  var SECTION_NAMES = [
    "overview",
    "leads",
    "analytics",
    "knowledge",
    "widget",
    "notifications",
    "settings",
  ];
  // Explicit literals only — keys are never concatenated at runtime, so the
  // i18n contract test can see every reference in the source.
  var SECTION_TITLE_KEYS = {
    overview: "portal.nav.overview",
    leads: "portal.nav.leads",
    analytics: "portal.nav.analytics",
    knowledge: "portal.nav.knowledge",
    widget: "portal.nav.widget",
    notifications: "portal.nav.notifications",
    settings: "portal.nav.settings",
  };

  var state = {
    lang: "ar",
    session: false,
    section: "",
    branding: null,
    pollTimer: null,
    editingRowId: null,
    gapAnswerId: null,
  };

  // ---- i18n ------------------------------------------------------------------

  function readStoredLanguage() {
    try {
      var value = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
      return value === "en" ? "en" : "ar";
    } catch (error) {
      return "ar";
    }
  }

  function t(key) {
    var translations = window.ysSiteTranslations || {};
    var byLang = translations[state.lang];
    var value = byLang && byLang[key];
    if (typeof value !== "string" || !value) {
      value = translations.ar && translations.ar[key];
    }
    return typeof value === "string" && value ? value : key;
  }

  // ---- DOM helpers -------------------------------------------------------------

  function byId(id) {
    return document.getElementById(id);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function setText(id, key) {
    var node = byId(id);
    if (node) node.textContent = t(key);
  }

  function clearNode(node) {
    if (node) node.textContent = "";
  }

  // ---- API ---------------------------------------------------------------------

  async function apiFetch(path, options) {
    var response = await fetch(path, options || {});
    if (response.status === 401) {
      handleSessionExpired();
      var error = new Error("PORTAL_AUTH_REQUIRED");
      error.status = 401;
      throw error;
    }
    return response;
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch (error) {
      return null;
    }
  }

  function apiErrorMessage(body, fallbackKey) {
    if (body && body.error && typeof body.error.message === "string" && body.error.message) {
      return body.error.message;
    }
    return t(fallbackKey);
  }

  // ---- Views ---------------------------------------------------------------------

  function showLoginView() {
    byId("portal-app-view").hidden = true;
    byId("portal-login-view").hidden = false;
  }

  function showAppView() {
    byId("portal-login-view").hidden = true;
    byId("portal-app-view").hidden = false;
  }

  function handleSessionExpired() {
    stopPolling();
    state.session = false;
    state.branding = null;
    clearSectionData();
    showLoginView();
  }

  // ---- Branding --------------------------------------------------------------------

  function applyBranding(branding) {
    var data = branding && typeof branding === "object" ? branding : {};
    var primary =
      typeof data.primaryColor === "string" && data.primaryColor
        ? data.primaryColor
        : DEFAULT_PRIMARY_COLOR;
    var accent =
      typeof data.accentColor === "string" && data.accentColor
        ? data.accentColor
        : DEFAULT_ACCENT_COLOR;
    // CSS custom properties only — never markup, never style-string injection.
    document.documentElement.style.setProperty("--portal-primary", primary);
    document.documentElement.style.setProperty("--portal-accent", accent);

    var companyName =
      typeof data.companyName === "string" && data.companyName.trim()
        ? data.companyName.trim()
        : FALLBACK_COMPANY_NAME;
    byId("portal-brand-name").textContent = companyName;

    applyLogo(byId("portal-brand-logo"), data.logo);
  }

  function applyLogo(img, logo) {
    if (!img) return;
    // Defense in depth: the branding endpoint validates the URL server-side,
    // but the client never assigns a non-https URL to an image src either.
    var url = typeof logo === "string" ? logo.trim() : "";
    if (url.startsWith("https://")) {
      img.src = url;
      img.hidden = false;
    } else {
      img.removeAttribute("src");
      img.hidden = true;
    }
  }

  // ---- Navigation --------------------------------------------------------------------

  var notificationsBadgeNode = null;

  function buildNav() {
    var nav = byId("portal-nav");
    nav.textContent = "";
    for (const name of SECTION_NAMES) {
      const button = el("button", "portal-nav-item");
      button.type = "button";
      button.setAttribute("data-portal-section", name);
      button.textContent = t(SECTION_TITLE_KEYS[name]);
      if (name === "notifications") {
        if (!notificationsBadgeNode) {
          notificationsBadgeNode = el("span", "portal-nav-badge");
          notificationsBadgeNode.id = "portal-notif-badge";
          notificationsBadgeNode.hidden = true;
        }
        button.appendChild(notificationsBadgeNode);
      }
      button.addEventListener("click", function () {
        showSection(name);
      });
      nav.appendChild(button);
    }
    markActiveNav();
  }

  function markActiveNav() {
    var nav = byId("portal-nav");
    for (const child of nav.children) {
      if (child.getAttribute("data-portal-section") === state.section) {
        child.classList.add("is-active");
      } else {
        child.classList.remove("is-active");
      }
    }
  }

  async function showSection(name) {
    if (SECTION_NAMES.indexOf(name) === -1) return;
    state.section = name;
    for (const sectionName of SECTION_NAMES) {
      const section = byId("portal-section-" + sectionName);
      if (section) section.hidden = sectionName !== name;
    }
    markActiveNav();
    if (name === "overview") await renderOverview();
    else if (name === "leads") await renderLeads();
    else if (name === "analytics") await renderAnalytics();
    else if (name === "knowledge") await renderKnowledge();
    else if (name === "widget") await renderWidget();
    else if (name === "notifications") await renderNotifications();
    else if (name === "settings") renderSettings();
  }

  function applyStaticLabels() {
    for (const name of SECTION_NAMES) {
      setText("portal-section-" + name + "-title", SECTION_TITLE_KEYS[name]);
    }
    setText("portal-overview-note", "portal.overview.note");
    setText("portal-value-note", "portal.overview.valueNote");
    setText("portal-lead-detail-title", "portal.leads.details");
    setText("portal-lead-detail-attributes-title", "portal.leads.attributes");
    setText("portal-lead-detail-transcript-title", "portal.leads.transcript");
    setText("portal-analytics-daily-title", "portal.analytics.daily");
    setText("portal-analytics-sources-title", "portal.analytics.sources");
    setText("portal-analytics-funnel-title", "portal.analytics.funnel");
    setText("portal-analytics-locations-title", "portal.analytics.locations");
    setText("portal-knowledge-upload-title", "portal.knowledge.upload");
    setText("portal-knowledge-files-title", "portal.knowledge.files");
    setText("portal-knowledge-gaps-title", "portal.knowledge.gapsTitle");
    setText("portal-knowledge-qa-title", "portal.knowledge.addQa");
    setText("portal-knowledge-rows-title", "portal.knowledge.rows");
    setText("portal-widget-snippet-title", "portal.widget.snippet");
    setText("portal-widget-origins-title", "portal.widget.origins");
    setText("portal-settings-branding-title", "portal.settings.branding");
    setText("portal-settings-company-label", "portal.settings.companyName");
    setText("portal-settings-primary-label", "portal.settings.primaryColor");
    setText("portal-settings-accent-label", "portal.settings.accentColor");
    setText("portal-settings-logo-label", "portal.settings.logo");
    setText("portal-settings-no-logo", "portal.settings.noLogo");
    setText("portal-settings-password-title", "portal.settings.changePassword");
    setText("portal-settings-current-label", "portal.settings.currentPassword");
    setText("portal-settings-new-label", "portal.settings.newPassword");
  }

  // ---- Overview -----------------------------------------------------------------------

  async function renderOverview() {
    var strip = byId("portal-overview-strip");
    var valueStrip = byId("portal-value-strip");
    clearNode(strip);
    clearNode(valueStrip);
    strip.textContent = t("portal.loading");
    try {
      // Only real, measurable metrics: the leads stats come from the
      // tenant's own analytics, the value-snapshot cards (instantly-answered
      // share, gaps opened/closed, hot leads) from /api/portal/value-snapshot
      // — every number is persisted data, and the portal never fabricates
      // them. The honest note under the strip names what the percentage is
      // measured against.
      var analyticsResponse = await apiFetch("/api/portal/analytics");
      var analytics = (await readJson(analyticsResponse)) || {};
      var knowledgeResponse = await apiFetch("/api/portal/knowledge");
      var knowledge = (await readJson(knowledgeResponse)) || {};
      var snapshotResponse = await apiFetch("/api/portal/value-snapshot");
      var snapshot = (await readJson(snapshotResponse)) || {};

      clearNode(strip);
      var todayKey = new Date().toISOString().slice(0, 10);
      var series = Array.isArray(analytics.byDay) ? analytics.byDay : [];
      var today = 0;
      for (const day of series) {
        if (day && day.date === todayKey) today += Number(day.count) || 0;
      }
      var week = series.slice(-7).reduce(function (sum, day) {
        return sum + (Number(day && day.count) || 0);
      }, 0);

      var totals =
        analytics.totals && typeof analytics.totals === "object" ? analytics.totals : {};
      var classification =
        analytics.byClassification && typeof analytics.byClassification === "object"
          ? analytics.byClassification
          : {};
      var files = Array.isArray(knowledge.files) ? knowledge.files : [];
      var rows = Array.isArray(knowledge.rows) ? knowledge.rows : [];

      addStat(strip, "portal.overview.today", "today", today);
      addStat(strip, "portal.overview.week", "week", week);
      addStat(strip, "portal.overview.hot", "hot", Number(classification.Hot) || 0);
      addStat(strip, "portal.overview.warm", "warm", Number(classification.Warm) || 0);
      addStat(strip, "portal.overview.cold", "cold", Number(classification.Cold) || 0);
      addStat(strip, "portal.overview.knowledgeFiles", "knowledge-files", files.length);
      addStat(strip, "portal.overview.knowledgeRows", "knowledge-rows", rows.length);
      addStat(
        strip,
        "portal.overview.conversion",
        "conversion",
        (Number(totals.conversionRate) || 0) + "%",
      );
      addStat(strip, "portal.overview.hotRate", "hot-rate", (Number(totals.hotRate) || 0) + "%");

      // Learning-loop value snapshot strip (Task 11): four cards from the
      // value-snapshot endpoint. Missing/failed values render as 0, never as
      // an invented number.
      clearNode(valueStrip);
      addStat(
        valueStrip,
        "portal.overview.answeredInstantly",
        "answered-instantly",
        (Number(snapshot.answeredInstantlyPct) || 0) + "%",
      );
      addStat(valueStrip, "portal.overview.gapsOpened", "gaps-opened", Number(snapshot.gapsOpened) || 0);
      addStat(valueStrip, "portal.overview.gapsClosed", "gaps-closed", Number(snapshot.gapsClosed) || 0);
      addStat(valueStrip, "portal.overview.hotLeads", "hot-leads", Number(snapshot.hotLeads) || 0);
    } catch (error) {
      clearNode(strip);
      strip.textContent = t("portal.error.network");
      clearNode(valueStrip);
      valueStrip.textContent = t("portal.error.network");
    }
  }

  function addStat(strip, labelKey, statName, value) {
    var card = el("div", "portal-stat");
    card.appendChild(el("span", "portal-stat-label", t(labelKey)));
    var valueNode = el("span", "portal-stat-value", value);
    valueNode.setAttribute("data-portal-stat", statName);
    card.appendChild(valueNode);
    strip.appendChild(card);
  }

  // ---- Leads ------------------------------------------------------------------------------

  var LEAD_COLUMNS = [
    { labelKey: "portal.leads.date" },
    { labelKey: "portal.leads.name" },
    { labelKey: "portal.leads.phone" },
    { labelKey: "portal.leads.score" },
    { labelKey: "portal.leads.classification" },
    { labelKey: "portal.leads.status" },
    { labelKey: "portal.leads.source" },
  ];

  async function renderLeads() {
    var thead = byId("portal-leads-thead");
    var tbody = byId("portal-leads-tbody");
    thead.textContent = "";
    clearNode(tbody);
    byId("portal-lead-detail").hidden = true;

    var headRow = el("tr");
    for (const column of LEAD_COLUMNS) {
      headRow.appendChild(el("th", null, t(column.labelKey)));
    }
    thead.appendChild(headRow);

    try {
      var response = await apiFetch("/api/portal/leads?pageSize=20");
      var body = (await readJson(response)) || {};
      var leads = Array.isArray(body.leads) ? body.leads : [];
      if (leads.length === 0) {
        var emptyRow = el("tr");
        var emptyCell = el("td", "portal-empty-cell", t("portal.leads.empty"));
        emptyCell.colSpan = String(LEAD_COLUMNS.length);
        emptyRow.appendChild(emptyCell);
        tbody.appendChild(emptyRow);
        return;
      }
      for (const lead of leads) {
        tbody.appendChild(leadRow(lead));
      }
    } catch (error) {
      var errorRow = el("tr");
      errorRow.appendChild(el("td", "portal-empty-cell", t("portal.error.network")));
      tbody.appendChild(errorRow);
    }
  }

  function leadRow(lead) {
    var row = el("tr", "portal-lead-row");
    row.appendChild(
      el("td", null, lead.Timestamp ? String(lead.Timestamp).slice(0, 10) : "—"),
    );

    // Every cell is plain textContent — lead values never touch a markup sink.
    var nameCell = el("td", "portal-lead-name-cell");
    nameCell.textContent = String(lead.Name || "—");
    row.appendChild(nameCell);

    var phoneCell = el("td", "portal-lead-phone-cell");
    phoneCell.textContent = String(lead.Phone || "—");
    row.appendChild(phoneCell);

    var scoreCell = el("td");
    var score = lead.Score === null || lead.Score === undefined ? 0 : lead.Score;
    scoreCell.appendChild(el("span", "portal-badge portal-badge-score", String(score)));
    row.appendChild(scoreCell);

    var classificationCell = el("td");
    var classification = String(lead.Classification || "").trim();
    var badgeClass = classification
      ? "portal-badge portal-badge-" + classification.toLowerCase()
      : "portal-badge";
    classificationCell.appendChild(el("span", badgeClass, classification || "—"));
    row.appendChild(classificationCell);

    row.appendChild(el("td", null, String(lead.Status || "—")));
    row.appendChild(el("td", null, String(lead.Source || "—")));

    row.addEventListener("click", function () {
      openLeadDetail(lead.id);
    });
    return row;
  }

  async function openLeadDetail(leadId) {
    var detail = byId("portal-lead-detail");
    detail.hidden = false;
    var title = byId("portal-lead-detail-title");
    var attributes = byId("portal-lead-detail-attributes");
    var messages = byId("portal-lead-detail-messages");
    title.textContent = t("portal.leads.details");
    clearNode(attributes);
    messages.textContent = t("portal.loading");
    try {
      var response = await apiFetch(
        "/api/portal/leads/" + encodeURIComponent(String(leadId)),
      );
      var body = await readJson(response);
      if (!body || !body.lead) throw new Error("LEAD_NOT_FOUND");
      var lead = body.lead;
      var conversations = Array.isArray(body.conversations) ? body.conversations : [];

      var fields = [
        ["portal.leads.name", lead.Name],
        ["portal.leads.phone", lead.Phone],
        ["portal.leads.source", lead.Source],
        ["portal.leads.status", lead.Status],
        ["portal.leads.score", lead.Score],
      ];
      for (const field of fields) {
        var labelKey = field[0];
        var value = field[1];
        if (value === null || value === undefined || value === "") continue;
        var item = el("div", "portal-attr-item");
        item.appendChild(el("span", "portal-attr-label", t(labelKey)));
        item.appendChild(el("span", "portal-attr-value", String(value)));
        attributes.appendChild(item);
      }

      clearNode(messages);
      for (const conversation of conversations) {
        var isAssistant = String(conversation.role || "") === "assistant";
        var bubble = el(
          "div",
          isAssistant
            ? "portal-message portal-message-assistant"
            : "portal-message portal-message-user",
        );
        bubble.appendChild(
          el(
            "span",
            "portal-message-role",
            isAssistant ? t("portal.leads.assistant") : t("portal.leads.user"),
          ),
        );
        bubble.appendChild(el("div", "portal-message-text", String(conversation.message || "")));
        messages.appendChild(bubble);
      }
    } catch (error) {
      clearNode(messages);
      messages.textContent = t("portal.error.network");
    }
  }

  // ---- Analytics ---------------------------------------------------------------------------

  async function renderAnalytics() {
    var daily = byId("portal-analytics-daily");
    var sources = byId("portal-analytics-sources");
    var funnel = byId("portal-analytics-funnel");
    var locations = byId("portal-analytics-locations");
    clearNode(daily);
    clearNode(sources);
    clearNode(funnel);
    clearNode(locations);
    try {
      var response = await apiFetch("/api/portal/analytics");
      var analytics = (await readJson(response)) || {};

      var series = Array.isArray(analytics.byDay) ? analytics.byDay : [];
      var activeDays = series.filter(function (day) {
        return (Number(day && day.count) || 0) > 0;
      });
      if (activeDays.length === 0) {
        daily.appendChild(el("p", "portal-note", t("portal.analytics.empty")));
      } else {
        for (const day of activeDays) {
          daily.appendChild(
            el("div", "portal-list-row", String(day.date) + " — " + String(day.count)),
          );
        }
      }

      var bySource =
        analytics.bySource && typeof analytics.bySource === "object" ? analytics.bySource : {};
      var sourceEntries = Object.entries(bySource);
      if (sourceEntries.length === 0) {
        sources.appendChild(el("p", "portal-note", t("portal.analytics.empty")));
      } else {
        for (const entry of sourceEntries) {
          sources.appendChild(
            el("div", "portal-list-row", String(entry[0]) + " — " + String(entry[1])),
          );
        }
      }

      var stages = Array.isArray(analytics.funnel) ? analytics.funnel : [];
      for (const stage of stages) {
        funnel.appendChild(
          el(
            "div",
            "portal-list-row",
            String(stage.label || stage.stage || "") +
              " — " +
              String(stage.count || 0) +
              " (" +
              String(stage.rate || 0) +
              "%)",
          ),
        );
      }

      var topLocations = Array.isArray(analytics.topLocations) ? analytics.topLocations : [];
      if (topLocations.length === 0) {
        locations.appendChild(el("p", "portal-note", t("portal.analytics.empty")));
      } else {
        for (const place of topLocations) {
          locations.appendChild(
            el(
              "div",
              "portal-list-row",
              String(place.location || "—") + " — " + String(place.count || 0),
            ),
          );
        }
      }
    } catch (error) {
      clearNode(daily);
      daily.textContent = t("portal.error.network");
    }
  }

  // ---- Knowledge ------------------------------------------------------------------------------

  function isManualFile(file) {
    return !!(
      file &&
      file.metadata &&
      typeof file.metadata === "object" &&
      file.metadata.source === "manual"
    );
  }

  async function renderKnowledge() {
    var filesList = byId("portal-knowledge-files");
    var rowsList = byId("portal-knowledge-rows");
    var gapsList = byId("portal-knowledge-gaps");
    clearNode(filesList);
    clearNode(rowsList);
    clearNode(gapsList);
    try {
      var response = await apiFetch("/api/portal/knowledge");
      var gapsResponse = await apiFetch("/api/portal/knowledge/gaps");
      var body = (await readJson(response)) || {};
      var gapsBody = (await readJson(gapsResponse)) || {};
      var files = Array.isArray(body.files) ? body.files : [];
      var rows = Array.isArray(body.rows) ? body.rows : [];
      var gaps = Array.isArray(gapsBody.gaps) ? gapsBody.gaps : [];

      var manualFileId = "";
      for (const file of files) {
        if (isManualFile(file)) manualFileId = String(file.id || "");
      }

      if (files.length === 0) {
        filesList.appendChild(el("p", "portal-note", t("portal.knowledge.empty")));
      }
      for (const file of files) {
        filesList.appendChild(knowledgeFileItem(file));
      }
      for (const row of rows) {
        rowsList.appendChild(knowledgeRowItem(row, manualFileId));
      }

      // Ask-and-learn gaps (Task 11): "أسئلة محتاج إجابتك" — the tenant's own
      // unanswered questions with an inline close form.
      if (gaps.length === 0) {
        gapsList.appendChild(el("p", "portal-note", t("portal.knowledge.gapsEmpty")));
      }
      for (const gap of gaps) {
        gapsList.appendChild(knowledgeGapItem(gap));
      }
    } catch (error) {
      clearNode(filesList);
      filesList.textContent = t("portal.error.network");
      clearNode(gapsList);
      gapsList.textContent = t("portal.error.network");
    }
  }

  function knowledgeGapItem(gap) {
    var item = el("div", "portal-gap-item");
    item.setAttribute("data-gap-id", String(gap.id || ""));
    item.appendChild(el("div", "portal-gap-question", String(gap.question || "")));
    if (String(gap.status || "") !== "open") {
      // Answered gaps show the recorded answer — every value via textContent.
      item.appendChild(el("div", "portal-gap-answer", String(gap.answer || "")));
      item.appendChild(el("span", "portal-gap-status", t("portal.knowledge.gapAnswered")));
      return item;
    }
    var answerBtn = el("button", "portal-gap-answer-btn", t("portal.knowledge.answerGap"));
    answerBtn.type = "button";
    answerBtn.setAttribute("data-gap-id", String(gap.id || ""));
    answerBtn.addEventListener("click", function () {
      startGapAnswer(String(gap.id || ""), String(gap.question || ""));
    });
    item.appendChild(answerBtn);
    return item;
  }

  function startGapAnswer(gapId, question) {
    state.gapAnswerId = gapId;
    byId("portal-knowledge-gap-target").textContent = question;
    var answerInput = byId("portal-knowledge-gap-answer");
    if (answerInput && typeof answerInput.focus === "function") answerInput.focus();
  }

  async function onGapAnswerSubmit(event) {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    var status = byId("portal-knowledge-gap-status");
    var answerInput = byId("portal-knowledge-gap-answer");
    var answer = String(answerInput.value || "").trim();
    status.textContent = "";
    if (!state.gapAnswerId) {
      status.textContent = t("portal.knowledge.gapSelect");
      return;
    }
    if (!answer) {
      status.textContent = t("portal.knowledge.gapRequired");
      return;
    }
    try {
      var response = await apiFetch(
        "/api/portal/knowledge/gaps/" + encodeURIComponent(state.gapAnswerId) + "/close",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answer: answer }),
        },
      );
      var body = await readJson(response);
      if (!response.ok) {
        status.textContent = apiErrorMessage(body, "portal.knowledge.gapError");
        return;
      }
      answerInput.value = "";
      state.gapAnswerId = null;
      byId("portal-knowledge-gap-target").textContent = "";
      status.textContent = t("portal.knowledge.gapSaved");
      // The gap moved to answered — always re-fetch the lists.
      await renderKnowledge();
    } catch (error) {
      status.textContent = t("portal.knowledge.gapError");
    }
  }

  function knowledgeFileItem(file) {
    var item = el("div", "portal-file-item");
    item.setAttribute("data-file-id", String(file.id || ""));
    var info = el("div", "portal-file-info");
    info.appendChild(el("span", "portal-file-name", String(file.name || file.originalName || "")));
    info.appendChild(el("span", "portal-file-meta", String(file.rowCount || 0)));
    item.appendChild(info);
    if (isManualFile(file)) {
      // The manual Q&A file is listed but protected: no delete control at
      // all (the server answers 409 if one is ever attempted anyway).
      item.appendChild(el("span", "portal-file-protected", t("portal.knowledge.manualProtected")));
    } else {
      var remove = el("button", "portal-file-delete", t("portal.knowledge.delete"));
      remove.type = "button";
      remove.setAttribute("data-file-id", String(file.id || ""));
      remove.addEventListener("click", function () {
        deleteKnowledgeFile(String(file.id || ""));
      });
      item.appendChild(remove);
    }
    return item;
  }

  function knowledgeRowItem(row, manualFileId) {
    var item = el("div", "portal-knowledge-row");
    var data = row && row.data && typeof row.data === "object" ? row.data : {};
    var question = typeof data.question === "string" ? data.question : "";
    var answer = typeof data.answer === "string" ? data.answer : "";
    if (question || answer) {
      item.appendChild(el("div", "portal-knowledge-question", question || "—"));
      item.appendChild(el("div", "portal-knowledge-answer", answer));
      var isManualRow = manualFileId && String(row.fileId || "") === manualFileId;
      if (isManualRow) {
        var edit = el("button", "portal-knowledge-edit", t("portal.knowledge.edit"));
        edit.type = "button";
        edit.setAttribute("data-row-id", String(row.id || ""));
        edit.addEventListener("click", function () {
          startQaEdit(String(row.id || ""), question, answer);
        });
        item.appendChild(edit);
      }
      return item;
    }
    // Catalogue row: render the mapped key/value pairs as text.
    for (const entry of Object.entries(data)) {
      item.appendChild(el("div", "portal-knowledge-field", String(entry[0]) + ": " + String(entry[1])));
    }
    return item;
  }

  function startQaEdit(rowId, question, answer) {
    state.editingRowId = rowId;
    byId("portal-knowledge-question").value = question;
    byId("portal-knowledge-answer").value = answer;
    var submit = byId("portal-knowledge-qa-submit");
    if (submit) submit.textContent = t("portal.knowledge.save");
  }

  async function onKnowledgeQaSubmit(event) {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    var status = byId("portal-knowledge-qa-status");
    var questionInput = byId("portal-knowledge-question");
    var answerInput = byId("portal-knowledge-answer");
    var question = String(questionInput.value || "").trim();
    var answer = String(answerInput.value || "").trim();
    status.textContent = "";
    if (!question || !answer) {
      status.textContent = t("portal.knowledge.required");
      return;
    }
    try {
      var response;
      if (state.editingRowId) {
        // Editing updates the answer of the existing row (the question is
        // fixed once created — the API's upsert path keys on it).
        response = await apiFetch(
          "/api/portal/knowledge/rows/" + encodeURIComponent(state.editingRowId),
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ answer: answer }),
          },
        );
      } else {
        response = await apiFetch("/api/portal/knowledge/qa", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: question, answer: answer }),
        });
      }
      if (!response.ok) throw new Error("QA_FAILED");
      state.editingRowId = null;
      questionInput.value = "";
      answerInput.value = "";
      var submit = byId("portal-knowledge-qa-submit");
      if (submit) submit.textContent = t("portal.knowledge.addQa");
      status.textContent = t("portal.knowledge.qaSaved");
      // Manual-file row ids churn after mutations — always re-fetch.
      await renderKnowledge();
    } catch (error) {
      status.textContent = t("portal.error.network");
    }
  }

  async function deleteKnowledgeFile(fileId) {
    if (!fileId) return;
    if (
      typeof window.confirm === "function" &&
      !window.confirm(t("portal.knowledge.deleteConfirm"))
    ) {
      return;
    }
    try {
      var response = await apiFetch(
        "/api/portal/knowledge/files/" + encodeURIComponent(fileId),
        { method: "DELETE" },
      );
      if (!response.ok) throw new Error("DELETE_FAILED");
      await renderKnowledge();
    } catch (error) {
      // Keep the list as-is; the manual file is protected server-side (409).
    }
  }

  function uploadFormData(dryRun) {
    var input = byId("portal-knowledge-file");
    var file = input && input.files && input.files.length > 0 ? input.files[0] : null;
    if (!file) return null;
    var form = new FormData();
    form.append("file", file);
    if (dryRun) form.append("dryRun", "true");
    return form;
  }

  async function runKnowledgeUpload(dryRun) {
    var preview = byId("portal-knowledge-preview");
    clearNode(preview);
    var form = uploadFormData(dryRun);
    if (!form) {
      preview.textContent = t("portal.knowledge.required");
      return;
    }
    try {
      var response = await apiFetch("/api/portal/knowledge/upload", {
        method: "POST",
        body: form,
      });
      var body = await readJson(response);
      if (!response.ok) {
        preview.textContent = apiErrorMessage(body, "portal.error.network");
        return;
      }
      if (dryRun) {
        var accepted = Array.isArray(body && body.accepted) ? body.accepted.length : 0;
        var rejected = Array.isArray(body && body.rejected) ? body.rejected.length : 0;
        preview.appendChild(
          el("div", "portal-list-row", t("portal.knowledge.accepted") + ": " + String(accepted)),
        );
        preview.appendChild(
          el("div", "portal-list-row", t("portal.knowledge.rejected") + ": " + String(rejected)),
        );
        return;
      }
      preview.textContent = t("portal.knowledge.uploaded");
      var input = byId("portal-knowledge-file");
      if (input) input.value = "";
      await renderKnowledge();
    } catch (error) {
      clearNode(preview);
      preview.textContent = t("portal.error.network");
    }
  }

  // ---- Widget ---------------------------------------------------------------------------------

  async function renderWidget() {
    var snippetNode = byId("portal-widget-snippet");
    var originsInput = byId("portal-widget-origins");
    try {
      var response = await apiFetch("/api/portal/widget");
      var body = (await readJson(response)) || {};
      snippetNode.textContent = String(body.snippet || "");
      var origins = Array.isArray(body.origins) ? body.origins : [];
      originsInput.value = origins.join("\n");
    } catch (error) {
      snippetNode.textContent = t("portal.error.network");
    }
  }

  async function copyWidgetSnippet() {
    var status = byId("portal-widget-copy-status");
    var snippet = byId("portal-widget-snippet").textContent || "";
    try {
      if (
        window.navigator &&
        window.navigator.clipboard &&
        typeof window.navigator.clipboard.writeText === "function"
      ) {
        await window.navigator.clipboard.writeText(snippet);
        status.textContent = t("portal.widget.copied");
        return;
      }
      throw new Error("CLIPBOARD_UNAVAILABLE");
    } catch (error) {
      status.textContent = t("portal.widget.copyFallback");
    }
  }

  async function saveWidgetOrigins() {
    var status = byId("portal-widget-save-status");
    var originsInput = byId("portal-widget-origins");
    var origins = String(originsInput.value || "")
      .split("\n")
      .map(function (line) {
        return line.trim();
      })
      .filter(Boolean);
    status.textContent = "";
    try {
      var response = await apiFetch("/api/portal/origins", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origins: origins }),
      });
      var body = await readJson(response);
      if (!response.ok) {
        status.textContent = apiErrorMessage(body, "portal.error.network");
        return;
      }
      var saved = Array.isArray(body && body.allowedOrigins) ? body.allowedOrigins : [];
      originsInput.value = saved.join("\n");
      status.textContent = t("portal.widget.saved");
    } catch (error) {
      status.textContent = t("portal.error.network");
    }
  }

  // ---- Notifications ------------------------------------------------------------------------------

  async function refreshUnreadCount() {
    var response;
    try {
      response = await fetch("/api/portal/notifications/unread-count");
    } catch (error) {
      // Network failure: the badge simply stays as-is until the next poll.
      return;
    }
    if (response.status === 401) {
      handleSessionExpired();
      return;
    }
    if (!response.ok) return;
    var body = await readJson(response);
    var count = Number(body && body.count) || 0;
    var badge = byId("portal-notif-badge");
    badge.textContent = String(count);
    badge.hidden = count <= 0;
  }

  async function renderNotifications() {
    var list = byId("portal-notifications-list");
    clearNode(list);
    try {
      var response = await apiFetch("/api/portal/notifications");
      var body = (await readJson(response)) || {};
      var notifications = Array.isArray(body.notifications) ? body.notifications : [];
      if (notifications.length === 0) {
        list.appendChild(el("p", "portal-note", t("portal.notifications.empty")));
        return;
      }
      for (const notification of notifications) {
        list.appendChild(notificationItem(notification));
      }
    } catch (error) {
      clearNode(list);
      list.textContent = t("portal.error.network");
    }
  }

  function notificationItem(notification) {
    var isRead = Boolean(notification.readAt);
    var item = el(
      "div",
      isRead ? "portal-notification portal-notification-read" : "portal-notification",
    );
    item.appendChild(el("div", "portal-notification-title", String(notification.title || "")));
    if (notification.body) {
      item.appendChild(el("div", "portal-notification-body", String(notification.body)));
    }
    item.appendChild(el("div", "portal-notification-time", String(notification.createdAt || "")));
    if (!isRead) {
      var markRead = el("button", "portal-notification-read-btn", t("portal.notifications.markRead"));
      markRead.type = "button";
      markRead.setAttribute("data-notification-id", String(notification.id || ""));
      markRead.addEventListener("click", function () {
        markNotificationRead(String(notification.id || ""));
      });
      item.appendChild(markRead);
    }
    return item;
  }

  async function markNotificationRead(notificationId) {
    if (!notificationId) return;
    try {
      var response = await apiFetch(
        "/api/portal/notifications/" + encodeURIComponent(notificationId) + "/read",
        { method: "PATCH" },
      );
      if (!response.ok) throw new Error("MARK_READ_FAILED");
      await refreshUnreadCount();
      await renderNotifications();
    } catch (error) {
      // Silent: the badge and list stay as they are until the next poll.
    }
  }

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(pollNotifications, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    if (state.pollTimer !== null) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function pollNotifications() {
    // Silent by design: a failed poll must never spam the user or console.
    try {
      if (!state.session) return;
      await refreshUnreadCount();
      if (state.section === "notifications") {
        await renderNotifications();
      }
    } catch (error) {
      // Ignore — the next tick tries again.
    }
  }

  // ---- Settings -----------------------------------------------------------------------------------

  function renderSettings() {
    var branding = state.branding && typeof state.branding === "object" ? state.branding : {};
    byId("portal-settings-company").textContent = String(branding.companyName || "");

    var primary =
      typeof branding.primaryColor === "string" && branding.primaryColor
        ? branding.primaryColor
        : DEFAULT_PRIMARY_COLOR;
    var accent =
      typeof branding.accentColor === "string" && branding.accentColor
        ? branding.accentColor
        : DEFAULT_ACCENT_COLOR;
    byId("portal-settings-primary-swatch").style.setProperty("background-color", primary);
    byId("portal-settings-primary-value").textContent = primary;
    byId("portal-settings-accent-swatch").style.setProperty("background-color", accent);
    byId("portal-settings-accent-value").textContent = accent;

    var hasLogo =
      typeof branding.logo === "string" && branding.logo.startsWith("https://");
    applyLogo(byId("portal-settings-logo"), branding.logo);
    byId("portal-settings-no-logo").hidden = hasLogo;
  }

  async function onPasswordSubmit(event) {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    var status = byId("portal-settings-password-status");
    var currentInput = byId("portal-settings-current");
    var newInput = byId("portal-settings-new");
    var currentPassword = String(currentInput.value || "");
    var newPassword = String(newInput.value || "");
    status.textContent = "";
    try {
      var response = await apiFetch("/api/portal/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: currentPassword, newPassword: newPassword }),
      });
      var body = await readJson(response);
      if (!response.ok) {
        status.textContent = apiErrorMessage(body, "portal.error.network");
        return;
      }
      currentInput.value = "";
      newInput.value = "";
      status.textContent = t("portal.settings.passwordChanged");
    } catch (error) {
      status.textContent = t("portal.error.network");
    }
  }

  // ---- Session --------------------------------------------------------------------------------------

  async function onLoginSubmit(event) {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    var errorNode = byId("portal-login-error");
    var email = String(byId("portal-login-email").value || "");
    var password = String(byId("portal-login-password").value || "");
    errorNode.textContent = "";
    try {
      var response = await fetch("/api/portal/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email, password: password }),
      });
      var body = await readJson(response);
      if (response.ok) {
        byId("portal-login-password").value = "";
        await enterAppFromSession();
        return;
      }
      // One generic Arabic message from the API — no user enumeration.
      errorNode.textContent = apiErrorMessage(body, "portal.error.network");
    } catch (error) {
      errorNode.textContent = t("portal.error.network");
    }
  }

  async function enterAppFromSession() {
    var response;
    try {
      response = await fetch("/api/portal/branding");
    } catch (error) {
      response = null;
    }
    if (!response || !response.ok) {
      showLoginView();
      return;
    }
    var branding = await readJson(response);
    if (!branding) {
      showLoginView();
      return;
    }
    await enterApp(branding);
  }

  async function enterApp(branding) {
    state.branding = branding;
    state.session = true;
    applyBranding(branding);
    buildNav();
    applyStaticLabels();
    showAppView();
    startPolling();
    await refreshUnreadCount();
    await showSection("overview");
  }

  function clearSectionData() {
    clearNode(byId("portal-overview-strip"));
    clearNode(byId("portal-value-strip"));
    clearNode(byId("portal-leads-thead"));
    clearNode(byId("portal-leads-tbody"));
    byId("portal-lead-detail").hidden = true;
    clearNode(byId("portal-analytics-daily"));
    clearNode(byId("portal-analytics-sources"));
    clearNode(byId("portal-analytics-funnel"));
    clearNode(byId("portal-analytics-locations"));
    clearNode(byId("portal-knowledge-files"));
    clearNode(byId("portal-knowledge-rows"));
    clearNode(byId("portal-knowledge-gaps"));
    clearNode(byId("portal-knowledge-preview"));
    clearNode(byId("portal-notifications-list"));
    byId("portal-widget-snippet").textContent = "";
    byId("portal-widget-origins").value = "";
    clearNode(byId("portal-settings-company"));
    byId("portal-knowledge-question").value = "";
    byId("portal-knowledge-answer").value = "";
    byId("portal-knowledge-gap-answer").value = "";
    byId("portal-knowledge-gap-target").textContent = "";
    state.gapAnswerId = null;
    byId("portal-settings-current").value = "";
    byId("portal-settings-new").value = "";
  }

  async function logout() {
    stopPolling();
    try {
      await fetch("/api/portal/logout", { method: "POST" });
    } catch (error) {
      // Clearing the local view matters more than the server round-trip.
    }
    state.session = false;
    state.branding = null;
    state.editingRowId = null;
    clearSectionData();
    showLoginView();
  }

  // ---- Language -------------------------------------------------------------------------------------

  function onLanguageChange() {
    state.lang = readStoredLanguage();
    applyStaticLabels();
    buildNav();
    if (state.session) {
      showSection(state.section || "overview");
    }
  }

  function toggleLanguage() {
    var next = state.lang === "ar" ? "en" : "ar";
    if (typeof window.ysDalilSetLanguage === "function") {
      window.ysDalilSetLanguage(next);
      return;
    }
    // Without the shared i18n script, fall back to a local switch.
    state.lang = next;
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch (error) {
      /* Storage can be unavailable in private contexts. */
    }
    applyStaticLabels();
    buildNav();
    if (state.session) showSection(state.section || "overview");
  }

  // ---- Boot ------------------------------------------------------------------------------------------

  function bindStatic() {
    byId("portal-login-form").addEventListener("submit", onLoginSubmit);
    byId("portal-logout").addEventListener("click", logout);
    byId("portal-language-toggle").addEventListener("click", toggleLanguage);
    byId("portal-lead-detail-close").addEventListener("click", function () {
      byId("portal-lead-detail").hidden = true;
    });
    byId("portal-knowledge-qa-form").addEventListener("submit", onKnowledgeQaSubmit);
    byId("portal-knowledge-gap-form").addEventListener("submit", onGapAnswerSubmit);
    byId("portal-knowledge-dryrun").addEventListener("click", function () {
      runKnowledgeUpload(true);
    });
    byId("portal-knowledge-confirm").addEventListener("click", function () {
      runKnowledgeUpload(false);
    });
    byId("portal-widget-copy").addEventListener("click", copyWidgetSnippet);
    byId("portal-widget-save").addEventListener("click", saveWidgetOrigins);
    byId("portal-settings-password-form").addEventListener("submit", onPasswordSubmit);
    document.addEventListener("ys:languagechange", onLanguageChange);
  }

  async function boot() {
    state.lang = readStoredLanguage();
    bindStatic();
    applyStaticLabels();
    // Session probe: the branding endpoint is an authenticated GET — 200
    // means a live portal session, 401 means show the login view. No
    // tenant data is fetched before this succeeds.
    var response;
    try {
      response = await fetch("/api/portal/branding");
    } catch (error) {
      response = null;
    }
    if (!response || !response.ok) {
      showLoginView();
      return;
    }
    var branding = await readJson(response);
    if (!branding) {
      showLoginView();
      return;
    }
    await enterApp(branding);
  }

  var bootPromise = boot();

  window.YS_PORTAL = {
    boot: bootPromise,
    showSection: showSection,
    refreshUnreadCount: refreshUnreadCount,
    state: state,
  };
})();
