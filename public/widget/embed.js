// Embeddable chat widget loader — floating button + chat panel, Shadow DOM isolated.

const DEFAULTS = {
  primaryColor: "#1a2332",
  accentColor: "#d4af37",
  greeting: "",
  position: "bottom-right",
};

export function getEmbedCode(botId, options = {}) {
  const params = new URLSearchParams();
  params.set("bot_id", String(botId));
  const primaryColor = options?.primaryColor || DEFAULTS.primaryColor;
  const accentColor = options?.accentColor || DEFAULTS.accentColor;
  const greeting = options?.greeting || DEFAULTS.greeting;
  const position = options?.position || DEFAULTS.position;
  const autoOpen = options?.autoOpen ? "true" : "false";
  return `<script src="https://ys-ai.vercel.app/widget/embed.js" data-bot-id="${botId}" data-primary-color="${primaryColor}" data-accent-color="${accentColor}" data-greeting="${greetingsSafe(greeting)}" data-position="${position}" data-auto-open="${autoOpen}"></script>`;
}

function greetingsSafe(value) {
  return String(value || "").replace(/"/g, "&quot;");
}

export function createWidget({ botId, primaryColor, accentColor, greeting, position, autoOpen = false } = {}) {
  const hostId = "ys-ai-widget-host";
  let host = document.getElementById(hostId);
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
  const shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
  shadow.innerHTML = "";

  const style = document.createElement("style");
  style.textContent = "";
  shadow.appendChild(style);
  const cssPromise = fetch("/widget/widget.css")
    .then((res) => res.text())
    .then((css) => {
      style.textContent = css;
    })
    .catch(() => {});
  const htmlPromise = fetch("/widget/widget.html")
    .then((res) => res.text())
    .then((html) => {
      shadow.innerHTML = html;
    })
    .catch(() => {});

  const fab = shadow.getElementById("w-fab");
  const panel = shadow.getElementById("w-panel");
  const closeBtn = shadow.getElementById("w-close");
  const messagesEl = shadow.getElementById("w-messages");
  const quickEl = shadow.getElementById("w-quick");
  const inputEl = shadow.getElementById("w-input");
  const sendBtn = shadow.getElementById("w-send");
  const titleEl = shadow.getElementById("w-title");

  if (titleEl) titleEl.textContent = greeting ? String(greeting) : "YS AI Solutions";

  const state = { step: "intro", data: {}, extractedData: {}, greetingCount: 0 };
  const clientId = String(botId || "demo");
  let greeted = false;

  function setColors() {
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
  }
  setColors();

  function addMessage(role, text) {
    const el = document.createElement("div");
    el.className = `w-msg ${role}`;
    el.textContent = text;
    messagesEl.appendChild(el);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  async function sendMessage(text, quickReply) {
    const payload = {
      message: text,
      quickReply: quickReply || null,
      state,
      clientId,
    };
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      state.step = data?.state?.step || state.step;
      state.data = data?.state?.data || state.data;
      state.extractedData = data?.state?.extractedData || state.extractedData;
      state.greetingCount = Number(data?.state?.greetingCount || state.greetingCount);
      if (typeof data?.reply === "string") {
        addMessage("bot", data.reply);
      }
      if (Array.isArray(data?.quickReplies) && data.quickReplies.length) {
        quickEl.innerHTML = "";
        for (const qr of data.quickReplies) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = String(qr);
          btn.addEventListener("click", () => sendMessage(String(qr), String(qr)));
          quickEl.appendChild(btn);
        }
      }
    } catch (err) {
      addMessage("bot", "حاورنا معاك، خلينا نكمل.");
    }
  }

  function open() {
    if (!panel) return;
    panel.hidden = false;
    if (!greeted && messagesEl.childElementCount === 0) {
      greeted = true;
      sendMessage("مرحبا");
    }
  }

  function close() {
    if (panel) panel.hidden = true;
  }

  fab?.addEventListener("click", () => {
    if (panel?.hidden) open();
    else close();
  });
  closeBtn?.addEventListener("click", () => close());
  sendBtn?.addEventListener("click", async () => {
    const value = inputEl?.value?.trim();
    if (!value) return;
    inputEl.value = "";
    addMessage("user", value);
    await sendMessage(value);
  });
  inputEl?.addEventListener("keydown", async (event) => {
    if (event.key !== "Enter") return;
    const value = inputEl.value?.trim();
    if (!value) return;
    inputEl.value = "";
    addMessage("user", value);
    await sendMessage(value);
  });

  const autoOpenTimer = autoOpen
    ? setTimeout(() => {
        if (panel && panel.hidden) open();
      }, 5000)
    : null;

  return {
    open,
    close,
    send: sendMessage,
    destroy() {
      if (autoOpenTimer) clearTimeout(autoOpenTimer);
    },
  };
}

export function initWidgetFromScript() {
  const script = document.currentScript;
  if (!script) return null;
  const botId = script.getAttribute("data-bot-id") || "demo";
  const widget = createWidget({
    botId,
    primaryColor: script.getAttribute("data-primary-color") || DEFAULTS.primaryColor,
    accentColor: script.getAttribute("data-accent-color") || DEFAULTS.accentColor,
    greeting: script.getAttribute("data-greeting") || DEFAULTS.greeting,
    position: script.getAttribute("data-position") || DEFAULTS.position,
    autoOpen: script.getAttribute("data-auto-open") === "true",
  });
  if (script.getAttribute("data-auto-open") === "true") {
    setTimeout(() => widget.open(), 5000);
  }
  return widget;
}

if (typeof window !== "undefined") {
  window.YSAWidget = { getEmbedCode, createWidget, initWidgetFromScript };
  if (typeof document !== "undefined" && document.currentScript) {
    initWidgetFromScript();
  }
}
