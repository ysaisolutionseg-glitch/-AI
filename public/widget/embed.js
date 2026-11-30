// Embeddable chat widget loader — floating button + chat panel, Shadow DOM isolated.
// Loads as a classic <script>; exposes window.YSAWidget.

(function (global) {
  "use strict";

  var DEFAULT_BASE_URL = "https://ys-ai.vercel.app";
  var DEFAULTS = {
    primaryColor: "#1a2332",
    accentColor: "#d4af37",
    greeting: "",
    position: "bottom-right",
  };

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

  function greetingsSafe(value) {
    return String(value || "").replace(/"/g, "&quot;");
  }

  function getEmbedCode(botId, options) {
    options = options || {};
    var baseUrl = normalizeBaseUrl(options.botUrl) || currentOrigin();
    var primaryColor = options.primaryColor || DEFAULTS.primaryColor;
    var accentColor = options.accentColor || DEFAULTS.accentColor;
    var greeting = options.greeting || DEFAULTS.greeting;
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
      greetingsSafe(greeting) +
      '" data-position="' +
      position +
      '" data-auto-open="' +
      autoOpen +
      '"></script>'
    );
  }

  function createWidget(options) {
    options = options || {};
    var botId = options.botId;
    var baseUrl = normalizeBaseUrl(options.baseUrl) || currentOrigin();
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
    shadow.innerHTML = "";

    var style = document.createElement("style");
    shadow.appendChild(style);

    var refs = {
      fab: null,
      panel: null,
      closeBtn: null,
      messagesEl: null,
      quickEl: null,
      inputEl: null,
      sendBtn: null,
      titleEl: null,
    };
    var state = { step: "intro", data: {}, extractedData: {}, greetingCount: 0 };
    var clientId = String(botId || "demo");
    var greeted = false;
    var destroyed = false;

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

    function sendMessage(text, quickReply) {
      var payload = {
        message: text,
        quickReply: quickReply || null,
        state: state,
        clientId: clientId,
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
        })
        .catch(function () {
          addMessage("bot", "حاورنا معاك، خلينا نكمل.");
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

    function wire() {
      if (destroyed) return;
      if (refs.titleEl) refs.titleEl.textContent = greeting ? String(greeting) : "YS AI Solutions";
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

    var ready = Promise.all([
      fetch(baseUrl + "/widget/widget.css")
        .then(function (res) {
          return res.text();
        })
        .then(function (css) {
          style.textContent = css;
        })
        .catch(function () {}),
      fetch(baseUrl + "/widget/widget.html")
        .then(function (res) {
          return res.text();
        })
        .then(function (html) {
          if (destroyed) return;
          shadow.innerHTML = html;
          refs.fab = shadow.getElementById("w-fab");
          refs.panel = shadow.getElementById("w-panel");
          refs.closeBtn = shadow.getElementById("w-close");
          refs.messagesEl = shadow.getElementById("w-messages");
          refs.quickEl = shadow.getElementById("w-quick");
          refs.inputEl = shadow.getElementById("w-input");
          refs.sendBtn = shadow.getElementById("w-send");
          refs.titleEl = shadow.getElementById("w-title");
          wire();
        })
        .catch(function () {}),
    ]);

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
      primaryColor: script.getAttribute("data-primary-color") || DEFAULTS.primaryColor,
      accentColor: script.getAttribute("data-accent-color") || DEFAULTS.accentColor,
      greeting: script.getAttribute("data-greeting") || DEFAULTS.greeting,
      position: script.getAttribute("data-position") || DEFAULTS.position,
      autoOpen: script.getAttribute("data-auto-open") === "true",
    });
  }

  // document.currentScript is only available while the script is executing,
  // so capture it before a DOMContentLoaded callback runs.
  var bootScript = typeof document !== "undefined" ? document.currentScript : null;

  function init() {
    global.YSAWidget = {
      getEmbedCode: getEmbedCode,
      createWidget: createWidget,
      initWidgetFromScript: initWidgetFromScript,
      resolveBaseUrl: resolveBaseUrl,
    };
    if (bootScript) {
      initWidgetFromScript(bootScript);
    }
  }

  if (typeof document !== "undefined" && document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(typeof window !== "undefined" ? window : globalThis);
