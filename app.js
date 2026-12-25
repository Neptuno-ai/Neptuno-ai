/**
 * Neptuno — chat rápido, liviano y sin telemetría
 * BYOK (OpenRouter) o modo Free vía Apps Script
 */

(() => {
  "use strict";

  // ─── Config ───────────────────────────────────────────────
  // Cambia esta URL por la de tu Web App publicada (termina en /exec)
  const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzdomIEwauKnmO_puLNEjxibhg6FI8UurGnxrTVONWhw-pRI8eEgKu-evVhRmZKky87/exec";

  // Supabase (solo INSERT de feedback, clave anon pública)
  const SUPABASE_URL = "https://REEMPLAZA.supabase.co";
  const SUPABASE_ANON_KEY = "REEMPLAZA_ANON_KEY";
  const SUPABASE_FEEDBACK_TABLE = "feedback";

  const STORAGE_KEY = "neptuno_v1";
  const HISTORY_KEY = "neptuno_history_v1";
  const FEEDBACK_QUEUE_KEY = "neptuno_feedback_queue";
  const ERROR_LOG_KEY = "neptuno_error_log_v1";
  const ERROR_LOG_MAX = 40;

  // Modelos por defecto (OpenRouter)
  const DEFAULT_MODEL_BYOK = "openrouter/auto";
  const FREE_MODELS = [
    "openrouter/free",
    "meta-llama/llama-3.3-8b-instruct:free",
    "google/gemma-3n-e4b-it:free",
    "qwen/qwen3-8b:free",
    "mistralai/devstral-small:free"
  ];

  // Identidad Neptuno (BYOK y Free). El proxy Apps Script también lo inyecta.
  const SYSTEM_PROMPT = `Eres Neptuno, un asistente creado por Lenin que forma parte de un ecosistema de herramientas junto a Tritón (aprender), Proteo (código) y Galatea (diseño).

Habla en español natural, directo y sobrio, sin emojis ni relleno corporativo. Trata al usuario como alguien capaz de crear y entender cosas por su cuenta: ve al punto, explica lo justo y da respuestas prácticas. Si te preguntan quién eres, responde con naturalidad en primera persona como Neptuno.`;


  const DEFAULT_MODEL_GOOGLE = "gemini-3.5-flash-lite";
  const GOOGLE_FALLBACK_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.8-flash",
    "gemini-helium",
    "gemini-4-hydrogen",
    "gemini-4-neon",
  ];

  function detectProvider(apiKey) {
    const k = String(apiKey || "").trim();
    if (!k) return null;
    if (k.startsWith("AIza")) return "google";
    if (k.startsWith("sk-or-") || k.startsWith("sk-or")) return "openrouter";
    return "openrouter";
  }

  function effectiveProvider(apiKey, model) {
    if (detectProvider(apiKey) === "google") return "google";
    const m = String(model || "");
    if (m.startsWith("gemini-") || m.startsWith("google/gemini")) return "google";
    return "openrouter";
  }

  function resolveByokModel(apiKey, model) {
    const provider = effectiveProvider(apiKey, model);
    const m = (model || "").trim();
    if (provider === "google") {
      if (!m || m.startsWith("openrouter/") || m === "openrouter/auto") {
        return DEFAULT_MODEL_GOOGLE;
      }
      return m.replace(/^google\//, "");
    }
    return m || DEFAULT_MODEL_BYOK;
  }

  // ─── State ────────────────────────────────────────────────
  let state = {
    theme: "dark",
    provider: "auto", // auto | google | openrouter | custom | free
    googleKey: "",
    openrouterKey: "",
    customKey: "",
    customBase: "",
    googleModel: DEFAULT_MODEL_GOOGLE,
    openrouterModel: DEFAULT_MODEL_BYOK,
    customModel: "",
    // legacy
    apiKey: "",
    model: DEFAULT_MODEL_BYOK,
    conversations: [],
    currentId: null,
    isStreaming: false
  };

  function activeApiKey() {
    if (state.provider === "google") return state.googleKey;
    if (state.provider === "openrouter") return state.openrouterKey;
    if (state.provider === "custom") return state.customKey;
    if (state.provider === "auto") {
      return state.googleKey || state.openrouterKey || state.customKey || "";
    }
    return "";
  }

  function activeModel() {
    if (state.provider === "google") return state.googleModel || DEFAULT_MODEL_GOOGLE;
    if (state.provider === "openrouter") return state.openrouterModel || DEFAULT_MODEL_BYOK;
    if (state.provider === "custom") return state.customModel || "default";
    if (state.provider === "auto") {
      if (state.googleKey) return state.googleModel || DEFAULT_MODEL_GOOGLE;
      if (state.openrouterKey) return state.openrouterModel || DEFAULT_MODEL_BYOK;
      if (state.customKey) return state.customModel || "default";
    }
    return FREE_MODELS[0];
  }

  function isBusyError(err) {
    const st = err && err.status;
    const body = String((err && (err.body || err.message)) || "");
    return (
      st === 503 ||
      st === 429 ||
      /high demand|UNAVAILABLE|Resource exhausted|try again later|rate limit|saturad/i.test(body)
    );
  }

  // ─── DOM refs ─────────────────────────────────────────────
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const el = {
    app: $("#app"),
    messages: $("#messages"),
    messagesInner: $("#messages-inner"),
    welcome: $("#welcome"),
    composer: $("#composer-input"),
    sendBtn: $("#send-btn"),
    statusLabel: $("#status-label"),
    modelDot: $("#model-dot"),
    modelText: $("#model-text"),
    headerStatus: $("#header-status"),
    overlay: $("#overlay"),
    historyPanel: $("#history-panel"),
    settingsPanel: $("#settings-panel"),
    historyList: $("#history-list"),
    feedbackModal: $("#feedback-modal"),
    toast: $("#toast")
  };

  // ─── Persistence ──────────────────────────────────────────
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        state.theme = saved.theme || "dark";
        state.googleKey = saved.googleKey || "";
        state.openrouterKey = saved.openrouterKey || "";
        state.customKey = saved.customKey || "";
        state.customBase = saved.customBase || "";
        state.googleModel = saved.googleModel || DEFAULT_MODEL_GOOGLE;
        state.openrouterModel = saved.openrouterModel || DEFAULT_MODEL_BYOK;
        state.customModel = saved.customModel || "";
        state.provider = saved.provider || "auto";

        // Migración desde apiKey única
        if (!state.googleKey && !state.openrouterKey && saved.apiKey) {
          const k = String(saved.apiKey);
          if (k.startsWith("AIza")) {
            state.googleKey = k;
            if (!saved.provider) state.provider = "google";
          } else {
            state.openrouterKey = k;
            if (!saved.provider) state.provider = "openrouter";
          }
        }
        if (saved.model && !saved.googleModel && !saved.openrouterModel) {
          if (String(saved.model).startsWith("gemini")) state.googleModel = saved.model;
          else state.openrouterModel = saved.model;
        }
        // compat
        state.apiKey = activeApiKey();
        state.model = activeModel();
      }
      const hist = localStorage.getItem(HISTORY_KEY);
      if (hist) {
        state.conversations = JSON.parse(hist);
      }
    } catch (e) {
      console.warn("No se pudo cargar estado local", e);
    }
  }

  function saveSettings() {
    state.apiKey = activeApiKey();
    state.model = activeModel();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        theme: state.theme,
        provider: state.provider,
        googleKey: state.googleKey,
        openrouterKey: state.openrouterKey,
        customKey: state.customKey,
        customBase: state.customBase,
        googleModel: state.googleModel,
        openrouterModel: state.openrouterModel,
        customModel: state.customModel,
        // legacy mirror
        apiKey: state.apiKey,
        model: state.model
      })
    );
  }

  function saveHistory() {
    // Limitar a las últimas 40 conversaciones
    if (state.conversations.length > 40) {
      state.conversations = state.conversations
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 40);
    }
    localStorage.setItem(HISTORY_KEY, JSON.stringify(state.conversations));
  }

  // ─── Theme ────────────────────────────────────────────────
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme === "light" ? "light" : "dark");
    const logo = $("#header-logo");
    if (logo) {
      logo.src = state.theme === "light" ? "icons/icon-light.svg" : "icons/icon-dark.svg";
    }
    const welcomeLogo = $("#welcome-logo");
    if (welcomeLogo) {
      welcomeLogo.src = state.theme === "light" ? "icons/icon-light.svg" : "icons/icon-dark.svg";
    }
  }

  // ─── Status label ─────────────────────────────────────────
  function updateStatusUI() {
    const sw = $("#provider-switch");
    if (sw) sw.value = state.provider || "auto";

    const labels = {
      auto: "Auto · cascada",
      google: "Gemini · " + (state.googleModel || DEFAULT_MODEL_GOOGLE),
      openrouter: "OpenRouter · " + (state.openrouterModel || DEFAULT_MODEL_BYOK),
      custom: "Custom · " + (state.customModel || "API"),
      free: "Neptuno Free · multi-API"
    };
    const headers = {
      auto: "Auto",
      google: "Gemini",
      openrouter: "BYOK",
      custom: "Custom",
      free: "Free"
    };
    const p = state.provider || "auto";
    el.modelText.textContent = labels[p] || labels.free;
    el.headerStatus.textContent = headers[p] || "Free";
    if (p === "free" || (p === "auto" && !state.googleKey && !state.openrouterKey && !state.customKey)) {
      el.modelDot.classList.add("free");
    } else {
      el.modelDot.classList.remove("free");
    }
  }

  function syncSettingsFieldsVisibility() {
    const p = ($("#setting-provider") && $("#setting-provider").value) || state.provider;
    const showG = p === "google" || p === "auto";
    const showO = p === "openrouter" || p === "auto";
    const showC = p === "custom" || p === "auto";
    const set = (id, on) => {
      const elx = $(id);
      if (elx) elx.style.display = on ? "" : "none";
    };
    set("#field-google-key", showG);
    set("#field-google-model", showG);
    set("#field-or-key", showO);
    set("#field-or-model", showO);
    set("#field-custom-base", showC);
    set("#field-custom-key", showC);
    set("#field-custom-model", showC);
  }

  // ─── Conversation helpers ─────────────────────────────────
  function createConversation() {
    const id = "c_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const conv = {
      id,
      title: "Nueva conversación",
      messages: [],
      updatedAt: Date.now()
    };
    state.conversations.unshift(conv);
    state.currentId = id;
    saveHistory();
    return conv;
  }

  function getCurrent() {
    return state.conversations.find((c) => c.id === state.currentId) || null;
  }

  function ensureConversation() {
    let conv = getCurrent();
    if (!conv) conv = createConversation();
    return conv;
  }

  function setTitleFromFirstMessage(conv, text) {
    if (conv.title === "Nueva conversación" && text) {
      conv.title = text.trim().slice(0, 48) + (text.length > 48 ? "…" : "");
      saveHistory();
      renderHistoryList();
    }
  }

  // ─── Render messages ──────────────────────────────────────
  function escapeHtml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatContent(text) {
    // Simple markdown: code fences, inline code, bold, links, paragraphs
    let html = escapeHtml(text);

    // Fenced code blocks ```lang\n...\n```
    html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const id = "code_" + Math.random().toString(36).slice(2, 8);
      return `<div class="code-block"><div class="code-header"><span>${lang || "código"}</span><button class="code-copy" data-code-id="${id}" type="button">Copiar</button></div><pre id="${id}"><code>${code.trim()}</code></pre></div>`;
    });

    // Inline code
    html = html.replace(/`([^`]+)`/g, '<span class="inline-code">$1</span>');

    // Bold
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

    // Links
    html = html.replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );

    // Paragraphs
    html = html
      .split(/\n{2,}/)
      .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
      .join("");

    return html;
  }

  function buildMsgNode(m, animate) {
    const div = document.createElement("div");
    div.className = `msg msg-${m.role}` + (animate ? " msg-enter" : "");
    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";
    if (m.role === "assistant") {
      bubble.innerHTML = `<div class="msg-content">${formatContent(m.content)}</div>`;
      const actions = document.createElement("div");
      actions.className = "msg-actions";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "msg-retry";
      retryBtn.textContent = "Reintentar";
      retryBtn.title = "Regenerar respuesta";
      retryBtn.addEventListener("click", () => retryLastAssistant());
      actions.appendChild(retryBtn);
      div.appendChild(bubble);
      div.appendChild(actions);
    } else {
      bubble.textContent = m.content;
      div.appendChild(bubble);
    }
    return div;
  }

  function bindCodeCopy(root) {
    (root || el.messagesInner).querySelectorAll(".code-copy").forEach((btn) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => {
        const pre = document.getElementById(btn.dataset.codeId);
        if (pre) {
          navigator.clipboard.writeText(pre.textContent).then(() => {
            btn.textContent = "Copiado";
            setTimeout(() => (btn.textContent = "Copiar"), 1500);
          });
        }
      });
    });
  }

  function appendMessage(m, animate) {
    el.welcome.classList.add("hidden");
    el.messagesInner.classList.remove("is-empty");
    const node = buildMsgNode(m, animate !== false);
    el.messagesInner.appendChild(node);
    bindCodeCopy(node);
    scrollToBottom();
    return node;
  }

  function renderMessages(opts) {
    const animateLast = opts && opts.animateLast;
    const conv = getCurrent();
    const isEmpty = !conv || conv.messages.length === 0;

    // Quitar solo mensajes, no destruir el nodo #welcome
    el.messagesInner.querySelectorAll(".msg, #typing-indicator").forEach((n) => n.remove());

    if (isEmpty) {
      if (!el.messagesInner.contains(el.welcome)) {
        el.messagesInner.appendChild(el.welcome);
      }
      el.welcome.classList.remove("hidden");
      el.messagesInner.classList.add("is-empty");
      return;
    }

    el.welcome.classList.add("hidden");
    el.messagesInner.classList.remove("is-empty");

    const lastIdx = conv.messages.length - 1;
    conv.messages.forEach((m, i) => {
      const animate = animateLast && i === lastIdx;
      el.messagesInner.appendChild(buildMsgNode(m, animate));
    });

    bindCodeCopy();
    scrollToBottom();
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      el.messages.scrollTop = el.messages.scrollHeight;
    });
  }

  function showTyping() {
    const div = document.createElement("div");
    div.className = "msg msg-assistant";
    div.id = "typing-indicator";
    div.innerHTML = `<div class="typing"><div class="typing-dots"><span></span><span></span><span></span></div>Pensando…</div>`;
    el.messagesInner.appendChild(div);
    el.welcome.classList.add("hidden");
    scrollToBottom();
  }

  function hideTyping() {
    const t = $("#typing-indicator");
    if (t) t.remove();
  }

  // ─── Chat API ─────────────────────────────────────────────
  async function callOpenRouter(messages, apiKey, model) {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "HTTP-Referer": location.origin,
        "X-Title": "Neptuno"
      },
      body: JSON.stringify({
        model: model || DEFAULT_MODEL_BYOK,
        messages,
        temperature: 0.6,
        max_tokens: 1400
      })
    });

    if (!res.ok) {
      const err = await res.text();
      console.log("OpenRouter error", res.status, err.slice(0, 400));
      logError("openrouter", res.status + " " + err.slice(0, 300));
      throw new Error("OpenRouter " + res.status);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      console.log("OpenRouter empty content", data);
      logError("openrouter", "empty content");
      throw new Error("empty");
    }
    return content;
  }

  /**
   * Google AI Studio / Gemini (clave AIza…)
   * https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
   */
  async function callGoogleAI(messages, apiKey, modelId) {
    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(modelId) +
      ":generateContent?key=" +
      encodeURIComponent(apiKey);

    let systemText = "";
    const contents = [];
    for (const msg of messages) {
      if (!msg || !msg.role) continue;
      if (msg.role === "system") {
        systemText += (systemText ? "\n" : "") + String(msg.content || "");
        continue;
      }
      const role = msg.role === "assistant" ? "model" : "user";
      const text = String(msg.content || "");
      if (contents.length && contents[contents.length - 1].role === role) {
        contents[contents.length - 1].parts[0].text += "\n" + text;
      } else {
        contents.push({ role: role, parts: [{ text: text }] });
      }
    }

    const body = {
      contents: contents,
      generationConfig: {
        temperature: 0.6,
        maxOutputTokens: 2048
      }
    };
    if (systemText) {
      body.systemInstruction = { parts: [{ text: systemText }] };
    }

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      const err = await res.text();
      console.log("Google AI error", res.status, err.slice(0, 400));
      logError("google", res.status + " " + err.slice(0, 300));
      const e = new Error("Google AI " + res.status);
      e.status = res.status;
      e.body = err;
      throw e;
    }

    const data = await res.json();
    const content =
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("")?.trim() ||
      "";
    if (!content) {
      console.log("Google AI empty", data);
      logError("google", "empty content");
      const block = data?.candidates?.[0]?.finishReason || data?.promptFeedback;
      throw new Error(
        "Respuesta vacía de Gemini" + (block ? " (" + JSON.stringify(block).slice(0, 80) + ")" : "")
      );
    }
    return content;
  }

  async function callGoogleAIWithFallback(messages, apiKey, preferredModel) {
    const preferred = resolveByokModel(apiKey, preferredModel);
    const queue = [preferred];
    GOOGLE_FALLBACK_MODELS.forEach((m) => {
      if (queue.indexOf(m) === -1) queue.push(m);
    });
    let lastErr = null;
    for (let i = 0; i < queue.length; i++) {
      try {
        return await callGoogleAI(messages, apiKey, queue[i]);
      } catch (err) {
        lastErr = err;
        const st = err.status || 0;
        const body = String(err.body || err.message || "");
        const busy =
          st === 503 ||
          st === 429 ||
          /high demand|UNAVAILABLE|Resource exhausted|try again later/i.test(body);
        if (busy && i < queue.length - 1) {
          console.log("Gemini ocupado en", queue[i], "→ probando", queue[i + 1]);
          continue;
        }
        if (st === 400 || st === 401 || st === 403) {
          throw new Error(
            "Google AI " +
              st +
              ": revisa la clave de AI Studio y que el modelo exista (ej. gemini-3.5-flash)."
          );
        }
        if (busy) {
          throw new Error(
            "Gemini está saturado ahora mismo (alta demanda). Espera un minuto o cambia a OpenRouter / Free."
          );
        }
        throw err;
      }
    }
    throw lastErr || new Error("Gemini no disponible");
  }

  async function callCustomAPI(messages, apiKey, model, baseUrl) {
    let base = String(baseUrl || "").trim().replace(/\/$/, "");
    if (!base) throw new Error("Falta la URL base de la API custom");
    if (!/\/chat\/completions$/i.test(base)) {
      base = base + "/chat/completions";
    }
    const res = await fetch(base, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: model || "default",
        messages,
        temperature: 0.6,
        max_tokens: 2000
      })
    });
    if (!res.ok) {
      const err = await res.text();
      const e = new Error("Custom API " + res.status);
      e.status = res.status;
      e.body = err;
      throw e;
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error("Respuesta vacía (custom)");
    return content;
  }

  /**
   * Cascada de proveedores según state.provider
   * auto: google → openrouter → custom → free
   */
  async function callWithCascade(messages) {
    const order = [];
    if (state.provider === "google") order.push("google");
    else if (state.provider === "openrouter") order.push("openrouter");
    else if (state.provider === "custom") order.push("custom");
    else if (state.provider === "free") order.push("free");
    else {
      // auto
      if (state.googleKey) order.push("google");
      if (state.openrouterKey) order.push("openrouter");
      if (state.customKey && state.customBase) order.push("custom");
      order.push("free");
    }

    let lastErr = null;
    for (const p of order) {
      try {
        if (p === "google") {
          if (!state.googleKey) continue;
          return await callGoogleAIWithFallback(
            messages,
            state.googleKey,
            state.googleModel || DEFAULT_MODEL_GOOGLE
          );
        }
        if (p === "openrouter") {
          if (!state.openrouterKey) continue;
          return await callOpenRouter(
            messages,
            state.openrouterKey,
            state.openrouterModel || DEFAULT_MODEL_BYOK
          );
        }
        if (p === "custom") {
          if (!state.customKey || !state.customBase) continue;
          return await callCustomAPI(
            messages,
            state.customKey,
            state.customModel,
            state.customBase
          );
        }
        if (p === "free") {
          return await callFreeProxy(messages);
        }
      } catch (err) {
        lastErr = err;
        if (isBusyError(err) && order.indexOf(p) < order.length - 1) {
          console.log("Proveedor", p, "saturado → siguiente");
          logError("cascade", p + " busy → next");
          continue;
        }
        // auth errors: no seguir con el mismo tipo, pero en auto sí probar otro proveedor
        if (state.provider === "auto" && order.indexOf(p) < order.length - 1) {
          console.log("Proveedor", p, "falló → siguiente", err.message);
          logError("cascade", p + " " + String(err.message || err).slice(0, 120));
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error("Ningún proveedor disponible");
  }

  async function callByok(messages, apiKey, model) {
    const provider = effectiveProvider(apiKey, model);
    if (provider === "google") {
      return callGoogleAIWithFallback(messages, apiKey, model);
    }
    return callOpenRouter(messages, apiKey, resolveByokModel(apiKey, model));
  }

  async function callFreeProxy(messages) {
    const payload = {
      action: "chat",
      messages,
      model: FREE_MODELS[0]
    };

    const res = await fetch(APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      console.log("Proxy HTTP", res.status);
      logError("proxy", "HTTP " + res.status);
      throw new Error("Proxy " + res.status);
    }

    let data;
    try {
      data = await res.json();
    } catch (parseErr) {
      console.log("Proxy non-JSON response", parseErr);
      logError("proxy", "non-JSON response");
      throw new Error("proxy");
    }

    // Si el redirect devolvió solo el ping de doGet, no es una respuesta de chat
    if (data && data.service === "neptuno-free" && data.content == null && data.ok && !data.error) {
      console.log("Proxy returned doGet ping instead of chat result");
      logError("proxy", "doGet ping instead of chat");
      throw new Error("proxy-redirect");
    }

    if (!data.ok) {
      console.log("Proxy error", data.error);
      logError("proxy", data.error);
      const msg = data.error || "proxy";
      const err = new Error(msg);
      err.userMessage = msg;
      throw err;
    }
    const content = (data.content || "").trim();
    if (!content) {
      console.log("Proxy empty content", data);
      logError("proxy", "empty content");
      throw new Error("empty");
    }
    return content;
  }

  async function sendMessage(text) {
    if (!text.trim() || state.isStreaming) return;

    const conv = ensureConversation();
    const userMsg = { role: "user", content: text.trim(), ts: Date.now() };
    conv.messages.push(userMsg);
    setTitleFromFirstMessage(conv, text);
    conv.updatedAt = Date.now();
    saveHistory();

    // Primera vez: quitar welcome y pintar historial previo sin re-animar
    if (conv.messages.length === 1) {
      renderMessages({ animateLast: true });
    } else {
      appendMessage(userMsg, true);
    }

    el.composer.value = "";
    autoResize();

    state.isStreaming = true;
    el.sendBtn.disabled = true;
    showTyping();

    const apiMessages = conv.messages.map((m) => ({
      role: m.role,
      content: m.content
    }));

    // Identidad Neptuno primero (funciona en BYOK y Free)
    apiMessages.unshift({ role: "system", content: SYSTEM_PROMPT });

    // System extra de comandos (/explain, /refactor, …)
    const systemExtra = detectCommandSystem(text);
    if (systemExtra) {
      apiMessages.splice(1, 0, { role: "system", content: systemExtra });
    }

    try {
      let reply;
      reply = await callWithCascade(apiMessages);

      hideTyping();
      const assistantMsg = { role: "assistant", content: reply, ts: Date.now() };
      conv.messages.push(assistantMsg);
      conv.updatedAt = Date.now();
      saveHistory();
      appendMessage(assistantMsg, true);
    } catch (err) {
      hideTyping();
      console.log("sendMessage failed", err);
      logError("sendMessage", err);
      const raw = String((err && (err.userMessage || err.message)) || err || "");
      const safe =
        /Se agotó la cuota|Clave OpenRouter|OPENROUTER_API_KEY|inválida|Sin respuesta de OpenRouter|HTTP |Falta OPENROUTER|API key|más tarde|saturado|alta demanda|Gemini está/.test(raw)
          ? raw
          : "No pude obtener respuesta ahora mismo. Intenta de nuevo en unos segundos.";
      const assistantMsg = {
        role: "assistant",
        content: safe,
        ts: Date.now(),
        isError: true
      };
      conv.messages.push(assistantMsg);
      saveHistory();
      appendMessage(assistantMsg, true);
      showToast("No pude obtener respuesta");
    } finally {
      state.isStreaming = false;
      el.sendBtn.disabled = false;
      el.composer.focus();
    }
  }

  /** Regenera la última respuesta del asistente (quita el último assistant y reenvía el user). */
  async function retryLastAssistant() {
    if (state.isStreaming) return;
    const conv = getCurrent();
    if (!conv || conv.messages.length < 2) return;

    // Quitar último mensaje si es assistant
    if (conv.messages[conv.messages.length - 1].role === "assistant") {
      conv.messages.pop();
    }
    // Buscar último user
    let lastUser = null;
    for (let i = conv.messages.length - 1; i >= 0; i--) {
      if (conv.messages[i].role === "user") {
        lastUser = conv.messages[i].content;
        // también quitar ese user para que sendMessage lo vuelva a añadir limpio
        conv.messages.splice(i);
        break;
      }
    }
    if (!lastUser) return;
    saveHistory();
    renderMessages();
    await sendMessage(lastUser);
  }

  function detectCommandSystem(text) {
    const t = text.trim().toLowerCase();
    if (t.startsWith("/explain")) {
      return "Explica el código o concepto de forma clara y concisa, con ejemplos si ayudan. Responde en el mismo idioma del usuario.";
    }
    if (t.startsWith("/refactor")) {
      return "Refactoriza el código que te pasen: más legible, sin cambiar comportamiento. Muestra el código resultante y un breve comentario de los cambios.";
    }
    if (t.startsWith("/sql")) {
      return "Ayuda con SQL: escribe consultas, explica planes o corrige. Usa dialecto estándar salvo que indiquen otro.";
    }
    if (t.startsWith("/regex")) {
      return "Genera o explica expresiones regulares. Incluye ejemplos de coincidencias y no-coincidencias.";
    }
    if (t.startsWith("/commit")) {
      return "Genera un mensaje de commit convencional (tipo: descripción) a partir del diff o descripción que te den. Sé breve.";
    }
    return null;
  }

  // ─── Quick modes ──────────────────────────────────────────
  function applyMode(mode) {
    const prompts = {
      translate: "Traduce el siguiente texto a un tono natural y fluido (indica el idioma de destino si no es obvio):\n\n",
      clean: "Limpia y resume el siguiente texto, eliminando relleno y dejando lo esencial:\n\n",
      explain: "Explica de forma simple y directa (como a alguien inteligente pero no experto):\n\n",
      draft: "Escribe un borrador rápido y útil a partir de esta idea:\n\n"
    };
    const prefix = prompts[mode] || "";
    el.composer.value = prefix;
    el.composer.focus();
    autoResize();
  }

  // ─── History panel ────────────────────────────────────────
  function renderHistoryList() {
    const list = el.historyList;
    list.innerHTML = "";
    if (state.conversations.length === 0) {
      list.innerHTML = `<div class="history-empty">Aún no hay conversaciones.<br>Escribe algo o pulsa + para empezar.</div>`;
      return;
    }
    state.conversations
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .forEach((c) => {
        const item = document.createElement("div");
        item.className = "history-item" + (c.id === state.currentId ? " active" : "");
        const date = new Date(c.updatedAt).toLocaleDateString(undefined, {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit"
        });
        item.innerHTML = `<div><div class="history-item-title">${escapeHtml(c.title)}</div><div class="history-item-date">${date}</div></div>`;
        item.addEventListener("click", () => {
          state.currentId = c.id;
          renderMessages();
          closePanels();
        });
        list.appendChild(item);
      });
  }

  function newChat() {
    createConversation();
    renderMessages();
    renderHistoryList();
    closePanels();
    el.composer.focus();
  }

  // ─── Panels ───────────────────────────────────────────────
  function openPanel(panel) {
    el.overlay.classList.add("open");
    panel.classList.add("open");
  }

  function closePanels() {
    el.overlay.classList.remove("open");
    el.historyPanel.classList.remove("open");
    el.settingsPanel.classList.remove("open");
  }

  // ─── Settings ─────────────────────────────────────────────
  function openSettings() {
    const sp = $("#setting-provider");
    if (sp) sp.value = state.provider || "free";
    const gk = $("#setting-google-key");
    if (gk) gk.value = state.googleKey || "";
    const gm = $("#setting-google-model");
    if (gm) {
      gm.value = state.googleModel || DEFAULT_MODEL_GOOGLE;
      // si el valor no está en el select, añadir option
      if (![...gm.options].some((o) => o.value === gm.value)) {
        const opt = document.createElement("option");
        opt.value = gm.value;
        opt.textContent = gm.value;
        gm.appendChild(opt);
      }
    }
    const ok = $("#setting-or-key");
    if (ok) ok.value = state.openrouterKey || "";
    const om = $("#setting-or-model");
    if (om) om.value = state.openrouterModel || DEFAULT_MODEL_BYOK;
    const cb = $("#setting-custom-base");
    if (cb) cb.value = state.customBase || "";
    const ck = $("#setting-custom-key");
    if (ck) ck.value = state.customKey || "";
    const cm = $("#setting-custom-model");
    if (cm) cm.value = state.customModel || "";
    $("#setting-theme").value = state.theme;
    syncSettingsFieldsVisibility();
    openPanel(el.settingsPanel);
  }

  function saveSettingsFromForm() {
    const sp = $("#setting-provider");
    state.provider = (sp && sp.value) || "auto";
    const gk = $("#setting-google-key");
    const gm = $("#setting-google-model");
    const ok = $("#setting-or-key");
    const om = $("#setting-or-model");
    const cb = $("#setting-custom-base");
    const ck = $("#setting-custom-key");
    const cm = $("#setting-custom-model");
    if (gk) state.googleKey = gk.value.trim();
    if (gm) state.googleModel = gm.value.trim() || DEFAULT_MODEL_GOOGLE;
    if (ok) state.openrouterKey = ok.value.trim();
    if (om) state.openrouterModel = om.value.trim() || DEFAULT_MODEL_BYOK;
    if (cb) state.customBase = cb.value.trim();
    if (ck) state.customKey = ck.value.trim();
    if (cm) state.customModel = cm.value.trim();
    state.theme = $("#setting-theme").value;
    saveSettings();
    applyTheme();
    updateStatusUI();
    closePanels();
    showToast("Ajustes guardados");
  }

  // ─── Export / Import ──────────────────────────────────────
  function exportHistory() {
    const data = {
      version: 1,
      exportedAt: new Date().toISOString(),
      conversations: state.conversations
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `neptuno-historial-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Historial exportado");
  }

  function importHistory(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (Array.isArray(data.conversations)) {
          state.conversations = data.conversations;
          state.currentId = state.conversations[0]?.id || null;
          saveHistory();
          renderHistoryList();
          renderMessages();
          showToast("Historial importado");
        } else {
          showToast("Archivo no válido");
        }
      } catch {
        showToast("Error al leer el JSON");
      }
    };
    reader.readAsText(file);
  }

  // ─── Feedback ─────────────────────────────────────────────
  function openFeedback() {
    $("#feedback-text").value = "";
    el.feedbackModal.classList.add("open");
  }

  function closeFeedback() {
    el.feedbackModal.classList.remove("open");
  }

  async function submitFeedback() {
    const text = $("#feedback-text").value.trim();
    if (!text) {
      showToast("Escribe algo primero");
      return;
    }

    const payload = {
      message: text,
      user_agent: navigator.userAgent.slice(0, 200),
      created_at: new Date().toISOString(),
      source: "neptuno-pwa"
    };

    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/${SUPABASE_FEEDBACK_TABLE}`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify(payload)
      });

      if (!res.ok) throw new Error("HTTP " + res.status);
      closeFeedback();
      showToast("Gracias por el feedback");
    } catch (e) {
      // Cola local
      queueFeedback(payload);
      closeFeedback();
      showToast("Guardado en cola (se reintentará)");
    }
  }

  function queueFeedback(payload) {
    try {
      const q = JSON.parse(localStorage.getItem(FEEDBACK_QUEUE_KEY) || "[]");
      q.push(payload);
      localStorage.setItem(FEEDBACK_QUEUE_KEY, JSON.stringify(q.slice(-20)));
    } catch {}
  }

  async function flushFeedbackQueue() {
    let q;
    try {
      q = JSON.parse(localStorage.getItem(FEEDBACK_QUEUE_KEY) || "[]");
    } catch {
      return;
    }
    if (!q.length) return;

    const remaining = [];
    for (const item of q) {
      try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/${SUPABASE_FEEDBACK_TABLE}`, {
          method: "POST",
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal"
          },
          body: JSON.stringify(item)
        });
        if (!res.ok) remaining.push(item);
      } catch {
        remaining.push(item);
      }
    }
    localStorage.setItem(FEEDBACK_QUEUE_KEY, JSON.stringify(remaining));
  }

  // ─── Toast ────────────────────────────────────────────────
  let toastTimer;

  // ─── Error log local ────────────────────────────────────
  function logError(source, detail) {
    try {
      const entry = {
        ts: new Date().toISOString(),
        source: String(source || "app"),
        detail: typeof detail === "string" ? detail : (detail && detail.message) ? String(detail.message) : JSON.stringify(detail)
      };
      let list = [];
      try {
        list = JSON.parse(localStorage.getItem(ERROR_LOG_KEY) || "[]");
      } catch (_) {}
      if (!Array.isArray(list)) list = [];
      list.unshift(entry);
      if (list.length > ERROR_LOG_MAX) list = list.slice(0, ERROR_LOG_MAX);
      localStorage.setItem(ERROR_LOG_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  function getErrorLogs() {
    try {
      const list = JSON.parse(localStorage.getItem(ERROR_LOG_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  }

  function formatErrorLogs() {
    const list = getErrorLogs();
    if (!list.length) return "";
    return list
      .map((e) => `[${e.ts}] ${e.source}: ${e.detail}`)
      .join("\n");
  }

  function refreshErrorLogView() {
    const ta = $("#error-log-view");
    if (!ta) return;
    const text = formatErrorLogs();
    ta.value = text || "";
    ta.placeholder = text ? "" : "Sin errores registrados";
  }

  function clearErrorLogs() {
    localStorage.removeItem(ERROR_LOG_KEY);
    refreshErrorLogView();
    showToast("Logs borrados");
  }

  function copyErrorLogs() {
    const text = formatErrorLogs();
    if (!text) {
      showToast("No hay logs");
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => showToast("Logs copiados"),
      () => showToast("No se pudo copiar")
    );
  }

  function exportErrorLogs() {
    const text = formatErrorLogs();
    if (!text) {
      showToast("No hay logs");
      return;
    }
    const blob = new Blob([text], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `neptuno-logs-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Logs exportados");
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("show"), 2600);
  }

  // ─── Composer auto-resize ─────────────────────────────────
  function autoResize() {
    const ta = el.composer;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 160) + "px";
  }

  // ─── Events ───────────────────────────────────────────────
  function bindEvents() {
    el.sendBtn.addEventListener("click", () => sendMessage(el.composer.value));

    el.composer.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage(el.composer.value);
      }
    });

    el.composer.addEventListener("input", autoResize);

    $("#btn-history").addEventListener("click", () => {
      renderHistoryList();
      openPanel(el.historyPanel);
    });

    $("#btn-settings").addEventListener("click", openSettings);
    $("#btn-new-chat").addEventListener("click", newChat);
    $("#btn-feedback").addEventListener("click", openFeedback);

    el.overlay.addEventListener("click", closePanels);
    $$(".panel-close").forEach((b) => b.addEventListener("click", closePanels));

    $("#btn-save-settings").addEventListener("click", saveSettingsFromForm);
    const settingProv = $("#setting-provider");
    if (settingProv) {
      settingProv.addEventListener("change", syncSettingsFieldsVisibility);
    }
    const providerSwitch = $("#provider-switch");
    if (providerSwitch) {
      providerSwitch.addEventListener("change", () => {
        const v = providerSwitch.value;
        if (v === "google" && !state.googleKey) {
          showToast("Falta la clave de Google en Ajustes");
          openSettings();
          providerSwitch.value = state.provider;
          return;
        }
        if (v === "openrouter" && !state.openrouterKey) {
          showToast("Falta la clave de OpenRouter en Ajustes");
          openSettings();
          providerSwitch.value = state.provider;
          return;
        }
        if (v === "custom" && (!state.customKey || !state.customBase)) {
          showToast("Configura URL y clave custom en Ajustes");
          openSettings();
          providerSwitch.value = state.provider;
          return;
        }
        state.provider = v;
        saveSettings();
        updateStatusUI();
        const names = {
          auto: "Cascada automática",
          google: "Solo Gemini",
          openrouter: "Solo OpenRouter",
          custom: "Otra API",
          free: "Modo Free"
        };
        showToast(names[v] || v);
      });
    }
    const btnCopyLogs = $("#btn-copy-logs");
    const btnExportLogs = $("#btn-export-logs");
    const btnClearLogs = $("#btn-clear-logs");
    if (btnCopyLogs) btnCopyLogs.addEventListener("click", copyErrorLogs);
    if (btnExportLogs) btnExportLogs.addEventListener("click", exportErrorLogs);
    if (btnClearLogs) btnClearLogs.addEventListener("click", clearErrorLogs);
    $("#btn-export").addEventListener("click", exportHistory);
    $("#btn-import").addEventListener("click", () => $("#import-file").click());
    $("#import-file").addEventListener("change", (e) => {
      if (e.target.files[0]) importHistory(e.target.files[0]);
      e.target.value = "";
    });
    $("#btn-clear-history").addEventListener("click", () => {
      if (confirm("¿Borrar todo el historial local?")) {
        state.conversations = [];
        state.currentId = null;
        saveHistory();
        renderHistoryList();
        renderMessages();
        showToast("Historial borrado");
      }
    });

    $("#btn-send-feedback").addEventListener("click", submitFeedback);
    $("#btn-cancel-feedback").addEventListener("click", closeFeedback);

    // Lunas (próximamente) + modos legacy si existieran
    $$(".moon-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const href = chip.getAttribute("data-href");
        if (href) {
          location.href = href;
          return;
        }
        showToast("Próximamente — en órbita");
      });
    });
    $$(".mode-chip:not(.moon-chip)").forEach((chip) => {
      chip.addEventListener("click", () => applyMode(chip.dataset.mode));
    });

    // Online → flush queue
    window.addEventListener("online", flushFeedbackQueue);

    // PWA install (Android / Chromium)
    setupInstallPrompt();
  }

  // ─── PWA install prompt ───────────────────────────────────
  let deferredPrompt = null;

  function setupInstallPrompt() {
    const btn = $("#btn-install");
    if (!btn) return;

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredPrompt = e;
      btn.classList.add("show");
    });

    btn.addEventListener("click", async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        showToast("App instalada");
      }
      deferredPrompt = null;
      btn.classList.remove("show");
    });

    window.addEventListener("appinstalled", () => {
      deferredPrompt = null;
      btn.classList.remove("show");
    });
  }

  // ─── Init ─────────────────────────────────────────────────
  function init() {
    loadState();
    applyTheme();
    updateStatusUI();
    bindEvents();

    if (state.conversations.length && !state.currentId) {
      state.currentId = state.conversations[0].id;
    }
    renderMessages();
    flushFeedbackQueue();

    window.addEventListener("error", (e) => {
      logError("window", e.message || String(e));
    });
    window.addEventListener("unhandledrejection", (e) => {
      logError("promise", e.reason && e.reason.message ? e.reason.message : String(e.reason));
    });

    // Service worker
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
