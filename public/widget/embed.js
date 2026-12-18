// Embeddable chat widget loader — floating button + chat panel, Shadow DOM isolated.
// Loads as a classic <script>; exposes window.YSAWidget.
//
// HTML and CSS are inlined so the widget works when served from a different
// origin (Vercel static assets do not inherit the Express CORS middleware).

(function (global) {
  "use strict";

  var DEFAULT_BASE_URL = "https://ys-ai-solutions.vercel.app";
  var DEFAULTS = {
    primaryColor: "#14b8a6",
    accentColor: "#f59e0b",
    greeting: "",
    position: "bottom-right",
  };

  var WIDGET_HTML =
    '<button class="w-fab" id="w-fab" type="button" aria-label="Open chat">💬</button>' +
    '<div class="w-panel" id="w-panel" hidden>' +
    '<div class="w-header">' +
    '<img class="w-logo" id="w-logo" alt="" hidden />' +
    '<div class="w-title" id="w-title">YS AI Solutions</div>' +
    '<button class="w-close" id="w-close" type="button" aria-label="Close chat">×</button>' +
    "</div>" +
    '<div class="w-messages" id="w-messages"></div>' +
    '<div class="w-quick" id="w-quick"></div>' +
    '<div class="w-input">' +
    '<input class="w-input-field" id="w-input" type="text" placeholder="اكتب رسالتك..." autocomplete="off" />' +
    '<button class="w-send" id="w-send" type="button">➤</button>' +
    "</div>" +
    '<div class="w-powered">Powered by YS AI Solutions</div>' +
    "</div>";

  var WIDGET_CSS = [
    ":host { --w-primary: #14b8a6; --w-accent: #f59e0b; --w-header-bg: #0b1220; --w-surface: #111a2e; --w-bg: #ffffff; --w-messages-bg: #f1f5f9; --w-bot-bubble: #e6f7f5; --w-text: #0b1220; --w-text-inverse: #f1f5f9; --w-muted: #5b6b82; --w-border: #cbd5e1; --w-radius: 20px; --w-radius-bubble: 16px; --w-radius-button: 12px; --w-fab-size: 56px; --w-font: \"IBM Plex Sans Arabic\", \"Segoe UI\", Tahoma, \"Helvetica Neue\", Arial, sans-serif; font-family: var(--w-font); }",
    ".w-fab { position: absolute; bottom: 0; right: 0; width: var(--w-fab-size); height: var(--w-fab-size); border-radius: 50%; border: none; background: var(--w-primary); color: var(--w-header-bg); font-family: var(--w-font); font-size: 24px; line-height: 1; cursor: pointer; box-shadow: 0 12px 30px rgba(11, 18, 32, 0.35); z-index: 2; transition: transform 200ms cubic-bezier(0.2, 0, 0.2, 1), background 200ms ease; }",
    ".w-fab:hover { transform: scale(1.06); }",
    ".w-fab:focus-visible { outline: 3px solid rgba(20, 184, 166, 0.55); outline-offset: 3px; }",
    ".w-fab::after { content: \"\"; position: absolute; inset: 0; border-radius: 50%; box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.45); animation: w-pulse 2.4s ease-out infinite; }",
    "@keyframes w-pulse { 70% { box-shadow: 0 0 0 12px rgba(245, 158, 11, 0); } 100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0); } }",
    ".w-panel { position: absolute; bottom: 76px; right: 0; width: min(400px, calc(100vw - 24px)); height: min(620px, calc(100vh - 110px)); background: var(--w-bg); color: var(--w-text); font-family: var(--w-font); border: 1px solid rgba(11, 18, 32, 0.08); border-radius: var(--w-radius); box-shadow: 0 24px 70px rgba(11, 18, 32, 0.35); display: flex; flex-direction: column; overflow: hidden; z-index: 3; }",
    ".w-panel[hidden] { display: none; }",
    ".w-header { padding: 14px 16px; background: var(--w-header-bg); color: var(--w-text-inverse); border-bottom: 1px solid rgba(241, 245, 249, 0.08); display: flex; align-items: center; justify-content: space-between; gap: 10px; }",
    ".w-logo { height: 28px; width: 28px; object-fit: contain; border-radius: 8px; flex: none; }",
    ".w-logo[hidden] { display: none; }",
    ".w-title { font-size: 15px; font-weight: 700; line-height: 1.3; flex: 1; }",
    ".w-close { background: transparent; border: none; color: var(--w-text-inverse); font-family: var(--w-font); font-size: 22px; cursor: pointer; line-height: 1; padding: 4px 8px; border-radius: 8px; }",
    ".w-close:hover { background: rgba(241, 245, 249, 0.12); }",
    ".w-messages { flex: 1; overflow-y: auto; padding: 14px; background: var(--w-messages-bg); display: flex; flex-direction: column; gap: 8px; }",
    ".w-msg { max-width: 82%; padding: 10px 12px; border-radius: var(--w-radius-bubble); background: var(--w-bot-bubble); color: var(--w-text); border: 1px solid rgba(20, 184, 166, 0.24); font-size: 14px; line-height: 1.6; box-shadow: 0 1px 2px rgba(11, 18, 32, 0.06); white-space: pre-wrap; word-break: break-word; }",
    ".w-msg.bot { align-self: flex-start; border-bottom-left-radius: 4px; }",
    ".w-msg.user { align-self: flex-end; background: var(--w-surface); color: var(--w-text-inverse); border-color: rgba(241, 245, 249, 0.08); border-bottom-right-radius: 4px; }",
    ".w-quick { padding: 8px 12px; display: flex; gap: 8px; flex-wrap: wrap; background: var(--w-bg); border-top: 1px solid #e6eaf2; }",
    ".w-quick button { border: 1px solid var(--w-primary); color: var(--w-text); background: var(--w-bg); border-radius: 999px; padding: 6px 12px; font-size: 13px; font-family: var(--w-font); cursor: pointer; transition: background 200ms ease, color 200ms ease; }",
    ".w-quick button:hover { background: var(--w-primary); color: var(--w-header-bg); }",
    ".w-quick button:focus-visible { outline: 3px solid rgba(20, 184, 166, 0.45); outline-offset: 2px; }",
    ".w-input { display: flex; gap: 8px; padding: 10px; border-top: 1px solid #e6eaf2; background: var(--w-bg); }",
    ".w-input input { flex: 1; border: 1px solid var(--w-border); border-radius: 999px; padding: 10px 14px; font-size: 14px; font-family: var(--w-font); color: var(--w-text); background: #f8fafc; outline: none; }",
    ".w-input input:focus { border-color: var(--w-primary); box-shadow: 0 0 0 3px rgba(20, 184, 166, 0.2); }",
    ".w-send { background: var(--w-accent); color: var(--w-header-bg); border: none; border-radius: 50%; width: 42px; height: 42px; cursor: pointer; font-family: var(--w-font); font-size: 16px; transition: background 200ms ease, transform 200ms ease; }",
    ".w-send:hover { background: #d97706; transform: scale(1.04); }",
    ".w-send:disabled { opacity: 0.55; cursor: not-allowed; transform: none; }",
    ".w-powered { text-align: center; font-size: 11px; color: var(--w-muted); padding: 6px; background: var(--w-bg); }",
    ".w-pos-left .w-panel { left: 0; right: auto; }",
    "@media (max-width: 520px) { :host { bottom: 0; right: 0; left: 0; top: 0; width: auto; height: auto; } .w-panel { bottom: 0; right: 0; left: 0; width: auto; height: calc(100vh - 0px); border-radius: 0; } }",
  ].join("\n");

  function normalizeBaseUrl(value) {
    if (!value) return "";
    return String(value).replace(/\/+$/, "");
  }

  function currentOrigin() {
    try {
      if (typeof location !== "undefined" && location.origin) return location.origin;
    } catch (e) {
      /* fall through */
    }
    return DEFAULT_BASE_URL;
  }

  function resolveBaseUrl(script) {
    var raw = script && typeof script.getAttribute === "function" ? script.getAttribute("data-bot-url") : "";
    if (!raw && script && script.src) {
      try {
        raw = new URL(script.src, currentOrigin()).origin;
      } catch (e) {
        raw = "";
      }
    }
    return normalizeBaseUrl(raw) || currentOrigin();
  }

  function escapeAttribute(value) {
    return String(value || "").replace(/"/g, "&quot;");
  }

  // One UUID generator backs both the per-submission Idempotency-Key and the
  // stable per-visitor id (same semantics as chat-widget.js).
  function generateUuid() {
    try {
      if (typeof crypto !== "undefined" && crypto && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
      }
    } catch (e) {
      /* crypto unavailable — fall back to a timestamped random value */
    }
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
  }

  // Runtime branding source: the public widget config endpoint. Resolves to
  // the parsed body on success and to null on expected failures (network error,
  // non-OK status, non-JSON body). Programming errors (invalid baseUrl/clientId)
  // are validated upfront and throw immediately so they surface during development.
  function fetchWidgetConfig(params) {
    var base = normalizeBaseUrl(params && params.baseUrl);
    var id = String((params && params.clientId) || "demo");

    // Validate required params upfront — programming errors should throw.
    if (!base) throw new Error("fetchWidgetConfig: baseUrl is required");
    if (!id) throw new Error("fetchWidgetConfig: clientId is required");

    return Promise.resolve()
      .then(function () {
        return fetch(base + "/api/widget/" + encodeURIComponent(id), {
          headers: { Accept: "application/json" },
        });
      })
      .then(function (res) {
        if (!res || !res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        return data && typeof data === "object" ? data : null;
      })
      .catch(function (err) {
        // Only swallow expected runtime failures (network, CORS, 404, non-JSON).
        // Programming errors (TypeError, ReferenceError from invalid params above)
        // have already thrown and are not caught here.
        if (err instanceof TypeError || err instanceof SyntaxError) return null;
        // Any other unexpected error: log and fall back silently.
        return null;
      });
  }

  var LEAD_TOPIC_KEYS = ["propertyType", "specialty", "cuisine", "service", "subject", "goal"];
  var LEAD_PAYLOAD_KEYS = LEAD_TOPIC_KEYS.concat([
    "purpose",
    "budget",
    "location",
    "concern",
    "timePreference",
    "occasion",
    "level",
  ]);

  function buildLeadPayload(data, clientId) {
    var lead = data && typeof data === "object" ? data : {};
    var payload = { clientId: String(clientId || "demo") };
    if (lead.name) payload.name = lead.name;
    if (lead.phone) payload.phone = lead.phone;
    for (var i = 0; i < LEAD_PAYLOAD_KEYS.length; i += 1) {
      var key = LEAD_PAYLOAD_KEYS[i];
      if (lead[key] !== undefined && lead[key] !== null && lead[key] !== "") {
        payload[key] = lead[key];
      }
    }
    return payload;
  }

  function hasRequiredLeadFields(data) {
    if (!data || !data.name || !data.phone) return false;
    for (var i = 0; i < LEAD_TOPIC_KEYS.length; i += 1) {
      if (data[LEAD_TOPIC_KEYS[i]]) return true;
    }
    return false;
  }

  function getEmbedCode(botId, options) {
    options = options || {};
    var baseUrl = normalizeBaseUrl(options.botUrl) || currentOrigin();
    var primaryColor = options.primaryColor || DEFAULTS.primaryColor;
    var accentColor = options.accentColor || DEFAULTS.accentColor;
    var greeting = options.greeting || DEFAULTS.greeting;
    var name = options.name ? String(options.name) : "";
    var position = options.position || DEFAULTS.position;
    var autoOpen = options.autoOpen ? "true" : "false";
    return (
      '<script src="' +
      baseUrl +
      '/widget/embed.js" data-bot-id="' +
      botId +
      '" data-bot-url="' +
      baseUrl +
      '" data-primary-color="' +
      primaryColor +
      '" data-accent-color="' +
      accentColor +
      '" data-greeting="' +
      escapeAttribute(greeting) +
      '"' +
      (name ? ' data-name="' + escapeAttribute(name) + '"' : "") +
      ' data-position="' +
      position +
      '" data-auto-open="' +
      autoOpen +
      '"></script>'
    );
  }

  function ensureBrandFont() {
    if (document.getElementById("ys-ai-brand-font")) return;
    var head = document.head || document.documentElement;
    if (!head) return;
    var link = document.createElement("link");
    link.id = "ys-ai-brand-font";
    link.rel = "stylesheet";
    link.href =
      "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap";
    head.appendChild(link);
  }

  function createWidget(options) {
    options = options || {};
    ensureBrandFont();
    var botId = options.botId;
    var baseUrl = normalizeBaseUrl(options.baseUrl) || currentOrigin();
    var name = options.name ? String(options.name) : "";
    var primaryColor = options.primaryColor;
    var accentColor = options.accentColor;
    var greeting = options.greeting;
    var position = options.position;
    var autoOpen = options.autoOpen === true;

    var hostId = "ys-ai-widget-host";
    var host = document.getElementById(hostId);
    if (!host) {
      host = document.createElement("div");
      host.id = hostId;
      host.style.position = "fixed";
      host.style.bottom = "24px";
      host.style.right = "24px";
      host.style.width = "56px";
      host.style.height = "56px";
      host.style.zIndex = "2147483647";
      host.style.fontFamily = "inherit";
      document.body.appendChild(host);
    }
    var shadow = host.shadowRoot || host.attachShadow({ mode: "open" });

    var refs = {
      fab: null,
      panel: null,
      closeBtn: null,
      messagesEl: null,
      quickEl: null,
      inputEl: null,
      sendBtn: null,
      titleEl: null,
      logoEl: null,
    };
    var state = { step: "intro", data: {}, extractedData: {}, greetingCount: 0 };
    var clientId = String(botId || "demo");
    var greeted = false;
    var destroyed = false;
    var leadSubmitted = false;

    // The visitor id is generated once and persisted per client so the server
    // can key the web chat session per visitor instead of per tenant embed.
    var cachedVisitorId = null;

    function getVisitorId() {
      if (cachedVisitorId) return cachedVisitorId;
      var storageKey = "ys-dalil-visitor-id:" + clientId;
      var existing = null;
      try {
        existing = window.localStorage.getItem(storageKey);
      } catch (e) {
        /* storage unavailable */
      }
      if (existing) {
        cachedVisitorId = existing;
        return cachedVisitorId;
      }
      cachedVisitorId = generateUuid();
      try {
        window.localStorage.setItem(storageKey, cachedVisitorId);
      } catch (e) {
        /* keep the id in memory for this page */
      }
      return cachedVisitorId;
    }

    host.style.setProperty("--w-primary", primaryColor || DEFAULTS.primaryColor);
    host.style.setProperty("--w-accent", accentColor || DEFAULTS.accentColor);
    host.classList.toggle("w-pos-left", position === "bottom-left");
    if (position === "bottom-left") {
      host.style.right = "auto";
      host.style.left = "24px";
    } else {
      host.style.left = "auto";
      host.style.right = "24px";
    }

    function addMessage(role, text) {
      if (!refs.messagesEl) return;
      var el = document.createElement("div");
      el.className = "w-msg " + role;
      el.textContent = text;
      refs.messagesEl.appendChild(el);
      refs.messagesEl.scrollTop = refs.messagesEl.scrollHeight;
    }

    function renderQuickReplies(list) {
      if (!refs.quickEl) return;
      refs.quickEl.innerHTML = "";
      if (!Array.isArray(list)) return;
      for (var i = 0; i < list.length; i += 1) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = String(list[i]);
        btn.addEventListener(
          "click",
          (function (value) {
            return function () {
              sendMessage(value, value);
            };
          })(String(list[i])),
        );
        refs.quickEl.appendChild(btn);
      }
    }

    function submitLead(data) {
      var payload = buildLeadPayload(data, clientId);
      payload.visitorId = getVisitorId();
      return fetch(baseUrl + "/api/widget/lead", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": generateUuid(),
        },
        body: JSON.stringify(payload),
      })
        .then(function (res) {
          if (!res.ok) throw new Error("lead save failed");
          return res.json();
        })
        .then(function () {
          addMessage("bot", "تم حفظ بياناتك ✅ هيتواصل معاك فريق المبيعات قريباً.");
        })
        .catch(function () {
          leadSubmitted = false;
          addMessage("bot", "تعذّر حفظ البيانات. جرّب تاني بعد شوية.");
        });
    }

    function sendMessage(text, quickReply) {
      var payload = {
        message: text,
        quickReply: quickReply || null,
        state: state,
        clientId: clientId,
        visitorId: getVisitorId(),
      };
      return fetch(baseUrl + "/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
        .then(function (res) {
          return res.json();
        })
        .then(function (data) {
          state.step = data && data.state && data.state.step ? data.state.step : state.step;
          state.data = data && data.state && data.state.data ? data.state.data : state.data;
          state.extractedData = data && data.state && data.state.extractedData ? data.state.extractedData : state.extractedData;
          state.greetingCount = Number(data && data.state && data.state.greetingCount ? data.state.greetingCount : state.greetingCount);
          if (data && typeof data.reply === "string") {
            addMessage("bot", data.reply);
          }
          if (data && Array.isArray(data.quickReplies) && data.quickReplies.length) {
            renderQuickReplies(data.quickReplies);
          }
          if (data && data.isComplete === true && !leadSubmitted && hasRequiredLeadFields(state.data)) {
            leadSubmitted = true;
            // The server already created the lead for this keyed chat: skip
            // the widget's own submission so exactly one lead exists.
            if (data.leadId) {
              addMessage("bot", "تم حفظ بياناتك ✅ هيتواصل معاك فريق المبيعات قريباً.");
              return undefined;
            }
            return submitLead(state.data);
          }
          return undefined;
        })
        .catch(function () {
          addMessage("bot", "حدث خطأ في الاتصال. جرّب تاني.");
        });
    }

    function open() {
      if (!refs.panel) return;
      refs.panel.hidden = false;
      if (!greeted && refs.messagesEl && refs.messagesEl.childElementCount === 0) {
        greeted = true;
        sendMessage("مرحبا");
      }
    }

    function close() {
      if (refs.panel) refs.panel.hidden = true;
    }

    // Title precedence: data-name -> server name -> data-greeting -> default.
    function resolveTitle(config) {
      if (name) return name;
      if (config && config.name) return String(config.name);
      if (greeting) return String(greeting);
      return "YS AI Solutions";
    }

    // Applies a successfully fetched server config. data-* attributes always
    // win over the server values; every failure is swallowed so the widget
    // keeps working (and stays silent) on its built-in defaults.
    function applyWidgetConfig(config) {
      if (!config || typeof config !== "object") return;
      var nextPrimary = primaryColor || config.primaryColor || DEFAULTS.primaryColor;
      var nextAccent = accentColor || config.accentColor || DEFAULTS.accentColor;
      host.style.setProperty("--w-primary", nextPrimary);
      host.style.setProperty("--w-accent", nextAccent);
      if (refs.titleEl) refs.titleEl.textContent = resolveTitle(config);
      if (refs.logoEl) {
        var logo = typeof config.logo === "string" ? config.logo.trim() : "";
        if (logo) {
          refs.logoEl.onerror = function () {
            refs.logoEl.hidden = true;
          };
          refs.logoEl.src = logo;
          refs.logoEl.hidden = false;
        } else {
          refs.logoEl.hidden = true;
        }
      }
      if (Array.isArray(config.quickReplies)) renderQuickReplies(config.quickReplies);
    }

    function wire() {
      if (destroyed) return;
      if (refs.titleEl) refs.titleEl.textContent = resolveTitle(null);
      if (refs.fab) {
        refs.fab.addEventListener("click", function () {
          if (refs.panel && refs.panel.hidden) open();
          else close();
        });
      }
      if (refs.closeBtn) refs.closeBtn.addEventListener("click", close);
      if (refs.sendBtn) {
        refs.sendBtn.addEventListener("click", function () {
          var value = refs.inputEl ? refs.inputEl.value.trim() : "";
          if (!value) return;
          refs.inputEl.value = "";
          addMessage("user", value);
          sendMessage(value);
        });
      }
      if (refs.inputEl) {
        refs.inputEl.addEventListener("keydown", function (event) {
          if (event.key !== "Enter") return;
          var value = refs.inputEl.value.trim();
          if (!value) return;
          refs.inputEl.value = "";
          addMessage("user", value);
          sendMessage(value);
        });
      }
    }

    function mount() {
      if (destroyed) return;
      // Inline HTML + CSS: no cross-origin fetch and no lost <style> node.
      shadow.innerHTML = WIDGET_HTML;
      var style = document.createElement("style");
      style.textContent = WIDGET_CSS;
      shadow.appendChild(style);
      refs.fab = shadow.getElementById("w-fab");
      refs.panel = shadow.getElementById("w-panel");
      refs.closeBtn = shadow.getElementById("w-close");
      refs.messagesEl = shadow.getElementById("w-messages");
      refs.quickEl = shadow.getElementById("w-quick");
      refs.inputEl = shadow.getElementById("w-input");
      refs.sendBtn = shadow.getElementById("w-send");
      refs.titleEl = shadow.getElementById("w-title");
      refs.logoEl = shadow.getElementById("w-logo");
      wire();
    }

    var ready = Promise.resolve().then(mount);

    // Branding is best-effort: fetched right after mount, applied only on
    // success, and every failure (including a rejected mount) is swallowed.
    var branding = ready
      .then(function () {
        return fetchWidgetConfig({ baseUrl: baseUrl, clientId: clientId });
      })
      .then(function (config) {
        if (!config || destroyed) return;
        try {
          applyWidgetConfig(config);
        } catch (e) {
          /* keep the defaults */
        }
      })
      .catch(function () {
        /* never surface a config failure to the page */
      });

    var autoOpenTimer = null;
    if (autoOpen) {
      autoOpenTimer = setTimeout(function () {
        ready.then(function () {
          if (refs.panel && refs.panel.hidden) open();
        });
      }, 5000);
    }

    return {
      open: function () {
        return ready.then(open);
      },
      close: function () {
        return ready.then(close);
      },
      send: function (text, quickReply) {
        return ready.then(function () {
          return sendMessage(text, quickReply);
        });
      },
      destroy: function () {
        destroyed = true;
        if (autoOpenTimer) clearTimeout(autoOpenTimer);
        if (host && host.parentNode) host.parentNode.removeChild(host);
      },
    };
  }

  function initWidgetFromScript(scriptArg) {
    var script = scriptArg || document.currentScript;
    if (!script) return null;
    var botId = script.getAttribute("data-bot-id") || "demo";
    return createWidget({
      botId: botId,
      baseUrl: resolveBaseUrl(script),
      name: script.getAttribute("data-name"),
      // Raw attributes (null when absent): createWidget falls back to the
      // built-in defaults itself, and a present data-* attribute must win
      // over the server branding fetched at runtime.
      primaryColor: script.getAttribute("data-primary-color"),
      accentColor: script.getAttribute("data-accent-color"),
      greeting: script.getAttribute("data-greeting") || DEFAULTS.greeting,
      position: script.getAttribute("data-position") || DEFAULTS.position,
      autoOpen: script.getAttribute("data-auto-open") === "true",
    });
  }

  // document.currentScript is only available while the script is executing,
  // so capture it before a DOMContentLoaded callback runs.
  var bootScript = typeof document !== "undefined" ? document.currentScript : null;

  function init() {
    // The boot widget instance is stored so host pages (e.g. the per-client
    // landing page CTA) can open the panel via window.YSAWidget.instance.open().
    var instance = bootScript ? initWidgetFromScript(bootScript) : null;
    global.YSAWidget = {
      getEmbedCode: getEmbedCode,
      createWidget: createWidget,
      initWidgetFromScript: initWidgetFromScript,
      resolveBaseUrl: resolveBaseUrl,
      buildLeadPayload: buildLeadPayload,
      hasRequiredLeadFields: hasRequiredLeadFields,
      DEFAULT_BASE_URL: DEFAULT_BASE_URL,
      instance: instance,
    };
  }

  if (typeof document !== "undefined" && document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(typeof window !== "undefined" ? window : globalThis);
