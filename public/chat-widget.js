/* YS AI Solutions — Real Estate Lead Qualification Chat Widget (Phase 1 frontend). */

(function () {
  "use strict";

  // document.currentScript is only the script element while this file is
  // executing. The widget may boot later, on DOMContentLoaded, when
  // currentScript is already null — so the reference is captured here.
  var SCRIPT_TAG = document.currentScript;

  var DEFAULT_CONFIG = {
    apiUrl: "/api/chat",
    leadUrl: "/api/lead",
    title: "مساعد YS Aqar",
    subtitle: "من أول سؤال لحد السيلز.",
    greeting: "أهلًا بيك. معاك مساعد YS Aqar العقاري. هساعدك تلاقي العقار المناسب ليك، نبدأ؟",
    placeholder: "اكتب رسالتك هنا...",
    quickReplies: ["شقة", "فيلا", "مكتب"],
  };

  var ERROR_TEXT = "حدث خطأ في الاتصال. جرّب تاني.";

  // One UUID generator backs both the per-submission Idempotency-Key and the
  // stable per-visitor id.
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

  // The visitor id is generated once and persisted so the server can key the
  // web chat session per visitor instead of per tenant embed.
  var VISITOR_ID_KEY = "ys-dalil-visitor-id";
  var cachedVisitorId = null;

  function getVisitorId() {
    if (cachedVisitorId) return cachedVisitorId;
    var existing = null;
    try {
      existing = window.localStorage.getItem(VISITOR_ID_KEY);
    } catch (e) {
      /* storage unavailable */
    }
    if (existing) {
      cachedVisitorId = existing;
      return cachedVisitorId;
    }
    cachedVisitorId = generateUuid();
    try {
      window.localStorage.setItem(VISITOR_ID_KEY, cachedVisitorId);
    } catch (e) {
      /* keep the id in memory for this page */
    }
    return cachedVisitorId;
  }

  function readConfig() {
    var source = window.YS_AI_WIDGET || window.YS_AI || {};
    var config = Object.assign({}, DEFAULT_CONFIG, source);
    var script = SCRIPT_TAG;
    if (script) {
      var apiUrl = script.getAttribute("data-api-url");
      var leadUrl = script.getAttribute("data-lead-url");
      var title = script.getAttribute("data-title");
      var subtitle = script.getAttribute("data-subtitle");
      var greeting = script.getAttribute("data-greeting");
      var placeholder = script.getAttribute("data-placeholder");
      var avatar = script.getAttribute("data-avatar");
      var accent = script.getAttribute("data-accent");
      var clientId = script.getAttribute("data-client-id") || script.getAttribute("data-bot-id");
      if (apiUrl) config.apiUrl = apiUrl;
      if (leadUrl) config.leadUrl = leadUrl;
      // An embeddable widget is tenant-scoped: it carries the client id and
      // submits leads through the widget endpoint. A plain page widget keeps
      // the generic lead endpoint.
      if (clientId) config.clientId = clientId;
      if (title) config.title = title;
      if (subtitle) config.subtitle = subtitle;
      if (greeting) config.greeting = greeting;
      if (placeholder) config.placeholder = placeholder;
      // Optional product identity: a product may give the widget its own mark
      // and its own colour. Without an accent the widget keeps its own look.
      if (avatar) config.avatar = avatar;
      // Product mode is opted into by the attribute itself, so a value that
      // arrives through the global widget configuration cannot switch a
      // consumer into product mode by accident.
      if (script.hasAttribute("data-accent")) {
        config.accent = accent;
        config.productMode = true;
      }
    }
    return config;
  }

  function persistState(state) {
    try {
      var raw = JSON.stringify(state);
      var b64 = btoa(unescape(encodeURIComponent(raw)));
      document.cookie = "ys_ai_conversation=" + encodeURIComponent(b64) + ";path=/;max-age=86400";
    } catch (e) {
      /* cookie storage unavailable — conversation continues in memory */
    }
  }

  function loadState() {
    try {
      var cookies = document.cookie ? document.cookie.split(";") : [];
      var found = null;
      for (var i = 0; i < cookies.length; i += 1) {
        var cookie = cookies[i].trim();
        if (cookie.indexOf("ys_ai_conversation=") === 0) {
          found = cookie;
          break;
        }
      }
      if (!found) return { step: "intro", data: {}, extractedData: {}, greetingCount: 0 };
      var b64 = decodeURIComponent(found.split("=").slice(1).join("="));
      var json = decodeURIComponent(escape(atob(b64)));
      var parsed = JSON.parse(json);
      // Restore the FULL state: dropping extractedData re-asked already
      // answered questions after a reload, and dropping greetingCount made
      // the same greeting line repeat every visit (live /aqar/ defect).
      return {
        step: parsed.step || "intro",
        data: parsed.data && typeof parsed.data === "object" ? parsed.data : {},
        extractedData:
          parsed.extractedData && typeof parsed.extractedData === "object" ? parsed.extractedData : {},
        greetingCount: Number.isFinite(Number(parsed.greetingCount)) ? Number(parsed.greetingCount) : 0,
      };
    } catch (e) {
      return { step: "intro", data: {}, extractedData: {}, greetingCount: 0 };
    }
  }

  function createWidget(config) {
    var host = document.getElementById("ys-ai-widget-root") || document.body;
    var root = document.createElement("div");
    root.id = "ys-ai-widget";
    root.className = "ys-ai-widget";
    if (config.productMode && config.accent) {
      // Product mode: the page opted the widget into its own identity.
      root.classList.add("ys-ai-widget--product");
      root.style.setProperty("--ys-w-accent", config.accent);
    }

    var launcher = document.createElement("button");
    launcher.type = "button";
    launcher.className = "ys-ai-launcher";
    launcher.setAttribute("aria-label", "افتح محادثة المساعد العقاري");
    launcher.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M12 3C6.99 3 3 6.58 3 11c0 2.07.92 3.96 2.44 5.4L4 21l4.9-1.5c.97.27 2 .4 3.1.4 5.01 0 9-3.58 9-8s-3.99-8-9-8z"/>' +
      "</svg>";
    launcher.addEventListener("click", function () {
      togglePanel();
    });
    root.appendChild(launcher);

    var panel = document.createElement("div");
    panel.className = "ys-ai-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "محادثة مساعد YS Aqar العقاري");
    panel.setAttribute("aria-live", "polite");

    var header = document.createElement("div");
    header.className = "ys-ai-header";
    var avatar = document.createElement("div");
    avatar.className = "ys-ai-avatar";
    if (config.avatar) {
      var avatarImage = document.createElement("img");
      avatarImage.className = "ys-ai-avatar-image";
      avatarImage.setAttribute("src", config.avatar);
      avatarImage.setAttribute("alt", "");
      avatar.appendChild(avatarImage);
    } else {
      avatar.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3C6.99 3 3 6.58 3 11c0 2.07.92 3.96 2.44 5.4L4 21l4.9-1.5c.97.27 2 .4 3.1.4 5.01 0 9-3.58 9-8s-3.99-8-9-8z"/></svg>';
    }
    var headerText = document.createElement("div");
    headerText.className = "ys-ai-header-text";
    var headerTitle = document.createElement("div");
    headerTitle.className = "ys-ai-header-title";
    headerTitle.textContent = config.title;
    var headerSubtitle = document.createElement("div");
    headerSubtitle.className = "ys-ai-header-subtitle";
    headerSubtitle.textContent = config.subtitle;
    headerText.appendChild(headerTitle);
    headerText.appendChild(headerSubtitle);
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ys-ai-close";
    closeBtn.setAttribute("aria-label", "إغلاق المحادثة");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", function () {
      setPanelOpen(false);
    });
    header.appendChild(avatar);
    header.appendChild(headerText);
    header.appendChild(closeBtn);
    panel.appendChild(header);

    var messagesEl = document.createElement("div");
    messagesEl.className = "ys-ai-messages";
    panel.appendChild(messagesEl);

    var quickRepliesEl = document.createElement("div");
    quickRepliesEl.className = "ys-ai-quick-replies";
    panel.appendChild(quickRepliesEl);

    var form = document.createElement("form");
    form.className = "ys-ai-input-row";
    var input = document.createElement("input");
    input.className = "ys-ai-input";
    input.type = "text";
    input.setAttribute("name", "message");
    input.setAttribute("autocomplete", "off");
    input.placeholder = config.placeholder;
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        sendMessage(input.value);
        input.value = "";
      }
    });
    var sendBtn = document.createElement("button");
    sendBtn.type = "submit";
    sendBtn.className = "ys-ai-send";
    sendBtn.setAttribute("aria-label", "إرسال الرسالة");
    sendBtn.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path transform="scale(-1,1) translate(-24,0)" d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>';
    form.appendChild(input);
    form.appendChild(sendBtn);
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      sendMessage(input.value);
      input.value = "";
    });
    panel.appendChild(form);

    root.appendChild(panel);
    host.appendChild(root);

    var state = loadState();
    var messages = [];
    var messagesElRef = messagesEl;
    var typingEl = null;
    var leadSubmitted = false;

    function normalizeState(next) {
      var value = next && typeof next === "object" ? next : {};
      return {
        step: value.step || "intro",
        data: value.data && typeof value.data === "object" ? value.data : {},
        extractedData: value.extractedData && typeof value.extractedData === "object" ? value.extractedData : {},
        greetingCount: Number.isFinite(Number(value.greetingCount)) ? Number(value.greetingCount) : 0,
      };
    }

    function setState(next) {
      state = next;
      persistState(state);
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

    function hasRequiredLeadFields(data) {
      if (!data || !data.name || !data.phone) return false;
      for (var i = 0; i < LEAD_TOPIC_KEYS.length; i += 1) {
        if (data[LEAD_TOPIC_KEYS[i]]) return true;
      }
      return false;
    }

    function submitLead(data) {
      var payload = { name: data.name, phone: data.phone };
      for (var i = 0; i < LEAD_PAYLOAD_KEYS.length; i += 1) {
        var key = LEAD_PAYLOAD_KEYS[i];
        if (data[key] !== undefined && data[key] !== null && data[key] !== "") {
          payload[key] = data[key];
        }
      }
      // Embeddable widgets submit through the tenant-scoped widget endpoint;
      // plain pages keep the generic lead endpoint.
      var useWidgetRoute = Boolean(config.clientId);
      var url = useWidgetRoute ? "/api/widget/lead" : config.leadUrl;
      if (useWidgetRoute) {
        payload.clientId = config.clientId;
        payload.visitorId = getVisitorId();
      }
      var headers = { "Content-Type": "application/json" };
      var idempotencyKey = generateUuid();
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
      return fetch(url, {
        method: "POST",
        headers: headers,
        body: JSON.stringify(payload),
      })
        .then(function (response) {
          return response.ok;
        })
        .catch(function () {
          return false;
        });
    }

    function setPanelOpen(open) {
      panel.classList.toggle("open", open);
      var launcher = root.querySelector(".ys-ai-launcher");
      if (launcher) launcher.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        if (messagesEl.children.length === 0) {
          addMessage("bot", config.greeting, config.quickReplies);
        }
        window.setTimeout(function () {
          if (input.parentNode) input.focus();
        }, 60);
      }
    }

    function togglePanel() {
      setPanelOpen(panel.classList.contains("open") ? false : true);
    }

    function scrollToBottom() {
      if (messagesElRef.scrollTop + messagesElRef.clientHeight + 80 >= messagesElRef.scrollHeight) {
        messagesElRef.scrollTop = messagesElRef.scrollHeight;
      }
    }

    function addMessage(role, text, quickReplies) {
      var row = document.createElement("div");
      row.className = "ys-ai-msg " + role;
      var bubble = document.createElement("div");
      bubble.className = "ys-ai-bubble";
      bubble.textContent = text;
      row.appendChild(bubble);
      messagesElRef.appendChild(row);
      scrollToBottom();
      if (quickReplies && quickReplies.length) {
        renderQuickReplies(quickReplies);
      } else {
        clearQuickReplies();
      }
      return row;
    }

    function showTyping() {
      var row = document.createElement("div");
      row.className = "ys-ai-msg bot";
      var bubble = document.createElement("div");
      bubble.className = "ys-ai-bubble ys-ai-typing";
      var dot1 = document.createElement("span");
      dot1.textContent = "";
      var dot2 = document.createElement("span");
      var dot3 = document.createElement("span");
      bubble.appendChild(dot1);
      bubble.appendChild(dot2);
      bubble.appendChild(dot3);
      row.appendChild(bubble);
      messagesElRef.appendChild(row);
      scrollToBottom();
      return row;
    }

    function clearQuickReplies() {
      var existing = root.querySelector(".ys-ai-quick-replies");
      if (existing) existing.innerHTML = "";
    }

    function renderQuickReplies(list) {
      var container = root.querySelector(".ys-ai-quick-replies");
      if (!container) return;
      container.innerHTML = "";
      list.forEach(function (item) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "ys-ai-quick-reply";
        button.textContent = item;
        button.addEventListener("click", function () {
          sendMessage(item, true);
        });
        container.appendChild(button);
      });
    }

    function setInputEnabled(enabled) {
      if (input.parentNode) input.disabled = !enabled;
      if (sendBtn.parentNode) sendBtn.disabled = !enabled;
    }

    function focusInput() {
      if (input.parentNode && document.activeElement !== input) input.focus();
    }

    function sendMessage(text, viaQuickReply) {
      var clean = (text || "").trim();
      if (!clean) return Promise.resolve();
      addMessage("user", clean);
      clearQuickReplies();
      setInputEnabled(false);

      var typing = showTyping();

      var chatPayload = { message: clean, state: state };
      // Tenant-scoped chats: the server keys the persisted session by the
      // visitor id (falling back to the embed clientId). Plain pages stay
      // stateless.
      if (config.clientId) {
        chatPayload.clientId = config.clientId;
        chatPayload.visitorId = getVisitorId();
      }

      return fetch(config.apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(chatPayload),
      })
        .then(function (response) {
          return response.json().then(function (json) {
            return { ok: response.ok, json: json };
          });
        })
        .then(function (result) {
          var payload = result.json && typeof result.json === "object" ? result.json : {};
          // The server is the source of truth for the conversation state.
          if (payload.state) setState(normalizeState(payload.state));

          var replyText = result.ok && typeof payload.reply === "string" ? payload.reply : null;
          var quicks = result.ok && Array.isArray(payload.quickReplies) ? payload.quickReplies : null;
          // Human takeover: the session is paused by an operator, so the bot
          // stays silent — no bot bubble (and no error) is rendered for this
          // turn; the conversation simply continues once it is resumed.
          var paused = result.ok && payload.paused === true;
          // A keyed chat whose server response already carries a leadId means
          // the server created the lead: skip this widget's own submission so
          // exactly one lead exists per completed chat.
          var serverSavedLead =
            result.ok && payload.isComplete === true && Boolean(payload.leadId);
          var shouldSubmit =
            !serverSavedLead &&
            result.ok &&
            payload.isComplete === true &&
            !leadSubmitted &&
            hasRequiredLeadFields(state.data);
          if (serverSavedLead || shouldSubmit) leadSubmitted = true;
          var savedPromise = serverSavedLead
            ? Promise.resolve(true)
            : shouldSubmit
              ? submitLead(state.data)
              : Promise.resolve(false);

          return savedPromise.then(function (saved) {
            window.setTimeout(function () {
              typing.remove();
              if (paused) {
                // Render nothing for a paused turn — the empty reply must not
                // surface as an empty bubble or as a connection error.
              } else if (replyText) {
                addMessage("bot", replyText, viaQuickReply ? null : quicks);
              } else {
                addMessage("bot", ERROR_TEXT, null);
              }
              if (saved) {
                addMessage("bot", "تم حفظ بياناتك — هيتواصل معاك فريق المبيعات قريباً.", null);
              }
              setInputEnabled(true);
              focusInput();
            }, 650);
          });
        })
        .catch(function () {
          window.setTimeout(function () {
            if (typing.parentNode) typing.remove();
            addMessage("bot", ERROR_TEXT, null);
            setInputEnabled(true);
            focusInput();
          }, 650);
        });
    }

    return {
      root: root,
      state: function () {
        return state;
      },
      setState: setState,
      sendMessage: sendMessage,
      setPanelOpen: setPanelOpen,
      getMessagesEl: function () {
        return messagesElRef;
      },
    };
  }

  function init() {
    var config = readConfig();
    var widgetApi = createWidget(config);
    window.YS_AI_WIDGET_API = widgetApi;

    document.addEventListener("click", function (event) {
      var target = event.target;
      while (target) {
        if (target.getAttribute && target.getAttribute("data-ys-ai-open-chat")) {
          if (window.YS_AI_WIDGET_API && typeof window.YS_AI_WIDGET_API.setPanelOpen === "function") {
            window.YS_AI_WIDGET_API.setPanelOpen(true);
          }
          return;
        }
        target = target.parentNode;
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
