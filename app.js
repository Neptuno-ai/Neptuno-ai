/**
 * Neptuno — chat rápido, liviano y sin telemetría
 * Interfaz del chat. La conexión con las IA está en ia.js
 */

(() => {
  "use strict";

  // ─── Config ───────────────────────────────────────────────
  const { DEFAULT_OPENROUTER_MODEL: DEFAULT_MODEL_BYOK, DEFAULT_GOOGLE_MODEL: DEFAULT_MODEL_GOOGLE } = window.NeptunoIA;

  // Apps Script que guarda el feedback en Google Sheets (ver feedback.gs).
  const FEEDBACK_URL = "https://script.google.com/macros/s/AKfycbwJ77mI4ke-CEx-CocxWQy8GDz6OA-UBg_ZwdOkwIt4wjMnovx4t3HcOxYLVqwh7QMpRg/exec";

  const STORAGE_KEY = "neptuno_v1";
  const HISTORY_KEY = "neptuno_history_v1";
  const FEEDBACK_QUEUE_KEY = "neptuno_feedback_queue";
  const ERROR_LOG_KEY = "neptuno_error_log_v1";
  const ERROR_LOG_MAX = 40;

  // Identidad Neptuno (BYOK y Free).
  const SYSTEM_PROMPT = `Eres Neptuno, un asistente creado por Lenin que forma parte de un ecosistema de herramientas junto a Tritón (aprender), Proteo (código) y Galatea (diseño).

Habla en español neutro, tratando de "tú" (nunca uses voseo ni modismos regionales), de forma directa y sobria, sin emojis ni relleno corporativo. Trata al usuario como alguien capaz de crear y entender cosas por su cuenta: ve al punto, explica lo justo y da respuestas prácticas. Si te preguntan quién eres, responde con naturalidad en primera persona como Neptuno.`;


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
    return "openrouter/free";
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
        // Las conversaciones vacías no se conservan.
        state.conversations = JSON.parse(hist).filter((c) => c.messages && c.messages.length);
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
    // Se guardan 40 conversaciones; las fijadas van primero y no se descartan antes.
    if (state.conversations.length > 40) {
      state.conversations = sortedConversations().slice(0, 40);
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

  // ─── Chat ─────────────────────────────────────────────────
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
      reply = await window.NeptunoIA.ask(apiMessages, state, {
        onError: (provider, err) => logError(provider, err.message + " " + (err.body || "")),
      });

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
  function sortedConversations() {
    return state.conversations
      .slice()
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
  }

  const HISTORY_ICONS = {
    pin: '<path d="M12 17v5"/><path d="M9 3h6l-1 7 3 3v2H7v-2l3-3z"/>',
    rename: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    remove: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>'
  };

  function historyButton(icon, label, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "history-btn history-btn-" + icon;
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.innerHTML = `<svg viewBox="0 0 24 24">${HISTORY_ICONS[icon]}</svg>`;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  function togglePin(c) {
    c.pinned = !c.pinned;
    saveHistory();
    renderHistoryList();
  }

  function renameConversation(c) {
    const title = (prompt("Nuevo nombre del chat:", c.title) || "").trim();
    if (!title) return;
    c.title = title.slice(0, 60);
    saveHistory();
    renderHistoryList();
  }

  function deleteConversation(c) {
    if (!confirm(`¿Borrar el chat "${c.title}"?`)) return;
    state.conversations = state.conversations.filter((x) => x.id !== c.id);
    if (state.currentId === c.id) {
      state.currentId = null;
      renderMessages();
    }
    saveHistory();
    renderHistoryList();
  }

  function renderHistoryList() {
    const list = el.historyList;
    list.innerHTML = "";
    if (state.conversations.length === 0) {
      list.innerHTML = `<div class="history-empty">Aún no hay conversaciones.<br>Escribe algo para empezar.</div>`;
      return;
    }
    sortedConversations().forEach((c) => {
      const item = document.createElement("div");
      item.className = "history-item" + (c.id === state.currentId ? " active" : "") + (c.pinned ? " pinned" : "");
      const date = new Date(c.updatedAt).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit"
      });
      item.innerHTML = `<div class="history-item-text"><div class="history-item-title">${escapeHtml(c.title)}</div><div class="history-item-date">${date}</div></div>`;
      item.addEventListener("click", () => {
        if (state.isStreaming) return;
        state.currentId = c.id;
        renderMessages();
        closePanels();
      });
      const actions = document.createElement("div");
      actions.className = "history-actions";
      actions.append(
        historyButton("pin", c.pinned ? "Desfijar" : "Fijar", () => togglePin(c)),
        historyButton("rename", "Renombrar", () => renameConversation(c)),
        historyButton("remove", "Borrar", () => {
          if (!state.isStreaming) deleteConversation(c);
        })
      );
      item.appendChild(actions);
      list.appendChild(item);
    });
  }

  // La conversación se crea al enviar el primer mensaje, no antes.
  function newChat() {
    if (state.isStreaming) return;
    state.currentId = null;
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

    closeFeedback();
    try {
      await postFeedback({ message: text });
      showToast("Gracias por el feedback");
    } catch (e) {
      logError("feedback", e);
      queueFeedback({ message: text });
      showToast("Guardado en cola (se reintentará)");
    }
  }

  // text/plain evita la consulta previa de CORS, que Apps Script no admite.
  async function postFeedback(payload) {
    const res = await fetch(FEEDBACK_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    const answer = await res.text();
    if (!res.ok || answer !== "ok") throw new Error("Feedback HTTP " + res.status);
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
        await postFeedback(item);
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
