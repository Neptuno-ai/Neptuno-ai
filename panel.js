/* Panel de ajustes: claves, guías, apariencia, datos y ayuda. */
(() => {
  "use strict";

  const SETTINGS_KEY = "neptuno_v1";
  const HISTORY_KEY = "neptuno_history_v1";
  const ERROR_LOG_KEY = "neptuno_error_log_v1";
  const $ = (sel) => document.querySelector(sel);
  const NAMES = { auto: "Auto", google: "Gemini", openrouter: "OpenRouter", custom: "Otra API", free: "Neptuno Free" };

  function read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) || fallback;
    } catch (_) {
      return fallback;
    }
  }

  let settings = read(SETTINGS_KEY, {});

  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove("show"), 2200);
  }

  function save() {
    // Se relee para no pisar cambios hechos en otra pestaña.
    const current = read(SETTINGS_KEY, {});
    document.querySelectorAll("[data-setting]").forEach((input) => {
      current[input.dataset.setting] = input.value.trim();
    });
    delete current.apiKey; // formato antiguo: ya hay un campo por proveedor
    delete current.model;
    settings = current;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(current));
    applyLook();
    renderSummary();
  }

  function fill() {
    // Claves guardadas con el formato antiguo.
    if (settings.apiKey && !settings.googleKey && !settings.openrouterKey) {
      settings[String(settings.apiKey).startsWith("AIza") ? "googleKey" : "openrouterKey"] = settings.apiKey;
    }
    const defaults = {
      provider: "auto", theme: "dark", background: "dynamic",
      googleModel: window.NeptunoIA.DEFAULT_GOOGLE_MODEL,
      openrouterModel: window.NeptunoIA.DEFAULT_OPENROUTER_MODEL
    };
    document.querySelectorAll("[data-setting]").forEach((input) => {
      const key = input.dataset.setting;
      input.value = settings[key] || defaults[key] || "";
    });
  }

  function applyLook() {
    const theme = settings.theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.setAttribute("data-bg", settings.background === "solid" ? "solid" : "dynamic");
    $("#panel-logo").src = "icons/icon-" + theme + ".svg";
  }

  function renderSummary() {
    const keys = [
      settings.googleKey && "Gemini",
      settings.openrouterKey && "OpenRouter",
      settings.customKey && settings.customBase && "Otra API"
    ].filter(Boolean);
    $("#stat-provider").textContent = NAMES[settings.provider || "auto"];
    $("#stat-keys").textContent = keys.join(", ") || "Ninguna";
    $("#stat-chats").textContent = read(HISTORY_KEY, []).length;
  }

  function explain(err) {
    if (err.fromProxy) return err.message;
    if (err.status === 401 || err.status === 403) return "La clave no es válida o no tiene permiso.";
    if (err.status === 402) return "Ese modelo requiere saldo. Usa un modelo gratuito.";
    if (err.status === 404) return "El modelo o la dirección no existe.";
    if (err.status === 429) return "Límite alcanzado. Espera un momento.";
    return err.message || "No se pudo conectar.";
  }

  async function test(provider, button) {
    save();
    const out = button.parentElement.querySelector(".result");
    out.className = "result";
    out.textContent = "Probando…";
    button.disabled = true;
    const start = performance.now();
    try {
      await window.NeptunoIA.ask([{ role: "user", content: "Responde solo: ok" }], { ...settings, provider });
      out.classList.add("ok");
      out.textContent = "Funciona (" + ((performance.now() - start) / 1000).toFixed(1) + " s)";
    } catch (err) {
      out.classList.add("bad");
      out.textContent = explain(err);
    } finally {
      button.disabled = false;
    }
  }

  function showView() {
    const id = location.hash.slice(1);
    const view = document.getElementById("view-" + id) ? id : "resumen";
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    document.querySelectorAll(".tabs-nav a").forEach((a) => a.classList.toggle("active", a.hash === "#" + view));
    renderLogs();
    window.scrollTo(0, 0);
  }

  // ─── Datos ────────────────────────────────────────────────
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportHistory() {
    const data = { version: 1, exportedAt: new Date().toISOString(), conversations: read(HISTORY_KEY, []) };
    download("neptuno-historial-" + Date.now() + ".json", JSON.stringify(data, null, 2), "application/json");
  }

  async function importHistory(file) {
    try {
      const data = JSON.parse(await file.text());
      const list = data.conversations;
      if (!Array.isArray(list) || !list.every((c) => c && c.id && Array.isArray(c.messages))) throw new Error("formato");
      if (!confirm("Esto reemplaza tus chats actuales. ¿Continuar?")) return;
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
      renderSummary();
      toast("Historial importado");
    } catch (_) {
      toast("Archivo no válido");
    }
  }

  function logsText() {
    return read(ERROR_LOG_KEY, []).map((e) => `[${e.ts}] ${e.source}: ${e.detail}`).join("\n");
  }

  function renderLogs() {
    $("#error-log-view").value = logsText();
  }

  function init() {
    fill();
    applyLook();
    renderSummary();
    showView();
    window.addEventListener("hashchange", showView);
    document.querySelectorAll("[data-setting]").forEach((input) => {
      input.addEventListener("change", () => {
        save();
        toast("Guardado");
      });
    });
    document.querySelectorAll("[data-test]").forEach((b) => b.addEventListener("click", () => test(b.dataset.test, b)));
    $("#btn-export").addEventListener("click", exportHistory);
    $("#btn-import").addEventListener("click", () => $("#import-file").click());
    $("#import-file").addEventListener("change", (e) => {
      if (e.target.files[0]) importHistory(e.target.files[0]);
      e.target.value = "";
    });
    $("#btn-clear-history").addEventListener("click", () => {
      if (!confirm("¿Borrar todo el historial?")) return;
      localStorage.removeItem(HISTORY_KEY);
      renderSummary();
      toast("Historial borrado");
    });
    $("#btn-copy-logs").addEventListener("click", () => {
      navigator.clipboard.writeText(logsText()).then(() => toast("Copiado"), () => toast("No se pudo copiar"));
    });
    $("#btn-clear-logs").addEventListener("click", () => {
      localStorage.removeItem(ERROR_LOG_KEY);
      renderLogs();
    });
  }

  init();
})();
