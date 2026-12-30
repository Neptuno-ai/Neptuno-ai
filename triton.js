/* Tritón — ruta de estudio generada por la IA y chat con el profe. */
(() => {
  "use strict";

  const SETTINGS_KEY = "neptuno_v1";
  const STORE_KEY = "triton_v1";
  const SUBJECTS = { matematicas: "Matemáticas" };
  const LEVELS = ["Bachillerato", "Universidad", "Otro"];
  const TYPES = { leccion: "Lección", explica: "Explícalo tú", prueba: "Repaso" };
  const $ = (sel, root = document) => root.querySelector(sel);

  let data = { courses: [], activeId: null };
  let selected = 0;
  let busy = false;

  // ─── Guardado ─────────────────────────────────────────────
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)) || null; } catch (_) { return null; }
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); }
    catch (_) { alert("No se pudo guardar tu avance: el almacenamiento del navegador está lleno o bloqueado."); }
  }
  const course = () => data.courses.find((c) => c.id === data.activeId) || null;
  // "grade >= 10" respeta lo aprobado antes de quitar la nota obligatoria.
  const completed = (p) => p.done || p.grade >= 10;
  const firstPending = (c) => c.points.findIndex((p) => !completed(p));

  // ─── Utilidades ───────────────────────────────────────────
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  function renderMath(node) {
    if (!window.renderMathInElement) return;
    window.renderMathInElement(node, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "\\[", right: "\\]", display: true },
        { left: "\\(", right: "\\)", display: false },
        { left: "$", right: "$", display: false },
      ],
      throwOnError: false,
    });
  }

  function ask(messages, maxTokens = 1600) {
    return window.NeptunoIA.ask(messages, read(SETTINGS_KEY) || {}, {
      temperature: 0.4, maxTokens, googleMaxTokens: 4096, title: "Triton",
    });
  }

  function parseJSON(text) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end < start) throw new Error("La IA no devolvió el formato esperado.");
    // La IA escribe LaTeX (\frac) sin duplicar la barra, y eso rompe el JSON.
    const body = text.slice(start, end + 1)
      .replace(/\\\\|\\n(?![a-z])|\\(?!["\/]|u[0-9a-fA-F]{4})/g, (m) => (m.length === 2 ? m : "\\\\"));
    try { return JSON.parse(body); }
    catch (_) { throw new Error("La IA devolvió una respuesta incompleta."); }
  }

  // Un segundo intento si la primera respuesta no sirve.
  async function askJSON(messages, check, maxTokens) {
    let lastError;
    for (let i = 0; i < 2; i++) {
      const reply = await ask(messages, maxTokens);
      try { return check(parseJSON(reply)); } catch (err) { lastError = err; }
    }
    throw lastError;
  }

  // ─── Generar la ruta ──────────────────────────────────────
  const describe = (f) => `Materia: ${SUBJECTS[f.subject]}. Tema: ${f.topic}. Nivel: ${f.level}.` +
    (f.goal ? ` Objetivo del estudiante: ${f.goal}.` : "");

  function diagnosticQuestions(f) {
    return askJSON([
      { role: "system", content: 'Eres un profesor. Responde SOLO con JSON válido: {"preguntas":["...","...","..."]}. Tres preguntas cortas, de fácil a difícil, para medir qué sabe ya el estudiante. Fórmulas en texto simple, sin LaTeX. En español neutro.' },
      { role: "user", content: describe(f) },
    ], (json) => {
      const list = (json.preguntas || []).filter((q) => typeof q === "string" && q.trim()).slice(0, 3);
      if (!list.length) throw new Error("La IA no devolvió preguntas.");
      return list;
    });
  }

  function buildRoute(f, diagnostic) {
    const system = 'Eres un profesor que diseña rutas de estudio. Responde SOLO con JSON válido, sin texto alrededor:\n' +
      '{"titulo":"nombre corto del curso","puntos":[{"titulo":"máximo 5 palabras","meta":"qué sabrá hacer el estudiante, una frase","tipo":"leccion|explica|prueba"}]}\n' +
      "Entre 6 y 10 puntos, ordenados de lo básico a lo avanzado y ajustados al nivel. La mayoría son \"leccion\"; incluye al menos un \"explica\" (el estudiante explica con sus palabras) y un \"prueba\". " +
      "No incluyas el examen final. Sin LaTeX. En español neutro.";
    const answers = diagnostic ? "\n\nDiagnóstico (si sabe algo, no lo repitas de más; si no responde o falla, empieza desde la base):\n" + diagnostic : "";
    return askJSON([
      { role: "system", content: system },
      { role: "user", content: describe(f) + answers },
    ], (json) => {
      const points = (Array.isArray(json.puntos) ? json.puntos : [])
        .filter((p) => p && String(p.titulo || "").trim())
        .slice(0, 12)
        .map((p) => ({
          title: String(p.titulo).trim().slice(0, 60),
          goal: String(p.meta || "").trim().slice(0, 240),
          type: TYPES[p.tipo] ? p.tipo : "leccion",
          grade: null,
        }));
      if (points.length < 3) throw new Error("La ruta llegó incompleta.");
      return { title: String(json.titulo || f.topic).trim().slice(0, 50), points };
    });
  }

  // ─── Ventanas ─────────────────────────────────────────────
  let dialogId = 0; // cerrar la ventana cancela lo que se esté generando

  function closeDialog() {
    dialogId++;
    document.querySelectorAll(".guide-bg").forEach((n) => n.remove());
  }

  function dialog(html) {
    closeDialog();
    const bg = document.createElement("div");
    bg.className = "guide-bg";
    bg.innerHTML = `<div class="guide-card" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(bg);
    bg.querySelectorAll("[data-close]").forEach((b) => (b.onclick = closeDialog));
    return bg;
  }

  function startDialog(prev = {}) {
    const cards = Object.entries(SUBJECTS)
      .map(([id, name], i) => `<label class="guide-option"><input type="radio" name="subject" value="${id}"${i ? "" : " checked"} /><strong>∑ ${name}</strong><span>Álgebra, cálculo, geometría y más</span></label>`)
      .join("");
    const levels = LEVELS.map((l) => `<option${prev.level === l ? " selected" : ""}>${l}</option>`).join("");
    const bg = dialog(`
      <h2>¿Qué quieres estudiar?</h2>
      <form>
        <div class="guide-grid">${cards}</div>
        <label for="f-topic">Tema</label>
        <input type="text" id="f-topic" maxlength="80" required placeholder="Ejemplo: derivadas, fracciones, trigonometría" value="${esc(prev.topic || "")}" />
        <label for="f-level">Nivel</label>
        <select id="f-level">${levels}</select>
        <label for="f-goal">¿Para qué? (opcional)</label>
        <input type="text" id="f-goal" maxlength="120" placeholder="Ejemplo: tengo un examen el viernes" value="${esc(prev.goal || "")}" />
        <label class="t-check"><input type="checkbox" id="f-diag" checked /> Hacerme 3 preguntas para ajustar la ruta</label>
        <div class="guide-actions">
          <button type="button" class="btn btn-ghost" data-close>Cerrar</button>
          <button type="submit" class="btn btn-primary">Crear mi ruta</button>
        </div>
      </form>`);
    $("form", bg).onsubmit = async (e) => {
      e.preventDefault();
      const f = {
        subject: $("input[name=subject]:checked", bg).value,
        topic: $("#f-topic", bg).value.trim(),
        level: $("#f-level", bg).value,
        goal: $("#f-goal", bg).value.trim(),
      };
      if (!f.topic) return $("#f-topic", bg).focus();
      if (!$("#f-diag", bg).checked) return generate(f, "");
      const id = waitDialog("Preparando tus preguntas…", f);
      try {
        const questions = await diagnosticQuestions(f);
        if (id === dialogId) diagnosticDialog(f, questions);
      } catch (err) {
        if (id === dialogId) errorDialog(err, () => startDialog(f));
      }
    };
    $("#f-topic", bg).focus();
  }

  function waitDialog(text, f) {
    dialog(`<h2>${esc(text)}</h2><p>${esc(f.topic)} · ${esc(f.level)}</p><p>Puede tardar unos segundos.</p>
      <div class="guide-actions"><button type="button" class="btn btn-ghost" data-close>Cancelar</button></div>`);
    return dialogId;
  }

  function errorDialog(err, retry) {
    const bg = dialog(`<h2>No se pudo generar</h2><p class="t-error">${esc(err.message || err)}</p>
      <p>Puedes intentarlo otra vez o revisar tu clave en <a href="panel.html">Ajustes</a>.</p>
      <div class="guide-actions">
        <button type="button" class="btn btn-ghost" data-close>Cerrar</button>
        <button type="button" class="btn btn-primary" data-retry>Reintentar</button>
      </div>`);
    $("[data-retry]", bg).onclick = retry;
  }

  function diagnosticDialog(f, questions) {
    const fields = questions.map((q, i) => `<label for="q${i}">${i + 1}. ${esc(q)}</label><input type="text" id="q${i}" maxlength="200" placeholder="Si no sabes, déjalo vacío" autocomplete="off" />`).join("");
    const bg = dialog(`<h2>Antes de empezar</h2><p>No lleva nota. Sirve para saber desde dónde partir.</p>
      <form>${fields}
        <div class="guide-actions">
          <button type="button" class="btn btn-ghost" data-skip>Saltar</button>
          <button type="submit" class="btn btn-primary">Continuar</button>
        </div>
      </form>`);
    $("[data-skip]", bg).onclick = () => generate(f, "");
    $("form", bg).onsubmit = (e) => {
      e.preventDefault();
      generate(f, questions.map((q, i) => `${q} → ${$("#q" + i, bg).value.trim() || "(sin respuesta)"}`).join("\n"));
    };
  }

  async function generate(f, diagnostic) {
    const id = waitDialog("Armando tu ruta…", f);
    try {
      const route = await buildRoute(f, diagnostic);
      if (id !== dialogId) return;
      const c = { id: Date.now().toString(36), ...f, ...route, chat: [] };
      data.courses.push(c);
      data.activeId = c.id;
      selected = 0;
      save();
      closeDialog();
      render();
      showTab("pizarra");
    } catch (err) {
      if (id === dialogId) errorDialog(err, () => generate(f, diagnostic));
    }
  }

  // ─── Pantalla ─────────────────────────────────────────────
  function render() {
    renderCourses();
    renderPath();
    renderBoard();
    renderChat();
  }

  function renderCourses() {
    $("#courses-box").hidden = !data.courses.length;
    $("#courses").innerHTML = data.courses
      .map((c) => `<option value="${esc(c.id)}"${c.id === data.activeId ? " selected" : ""}>${esc(c.title)}</option>`)
      .join("");
  }

  function renderPath() {
    const c = course();
    if (!c) { $("#path").innerHTML = ""; return; }
    const current = firstPending(c);
    const nodes = c.points.map((p, i) => {
      const passed = completed(p);
      const state = passed ? "passed" : i === current ? "current" : "locked";
      const label = passed ? "✔" : p.type === "prueba" ? "★" : p.type === "explica" ? "✎" : i + 1;
      return { state, label, title: p.title };
    });
    nodes.push({ state: current < 0 ? "current" : "locked", label: "🏆", title: "Examen final" });
    $("#path").innerHTML = nodes.map((n, i) =>
      `<li class="t-step ${n.state}${i === selected ? " selected" : ""}"><button type="button" class="t-node" data-i="${i}"><span class="t-dot">${esc(n.label)}</span>${esc(n.title)}</button></li>`
    ).join("");
  }

  function renderBoard() {
    const board = $("#board");
    const c = course();
    if (!c) {
      board.innerHTML = `<h1>¡Hola! Soy tu pizarrón.</h1><p>Elige qué quieres estudiar y armo una ruta para ti.</p><button type="button" class="btn" data-action="new">Elegir qué estudiar</button>`;
      return;
    }
    const current = firstPending(c);
    const p = c.points[selected];
    if (!p) {
      board.innerHTML = `<h1>Examen final</h1><p>Se abre cuando completes todos los puntos. Aquí no habrá ayuda del profe.</p>`;
      return;
    }
    const locked = current >= 0 && selected > current;
    if (!locked || completed(p)) return window.TritonLeccion.render(board, c, selected);
    board.innerHTML = header(c, selected) + '<p>🔒 Se desbloquea al completar la práctica del punto anterior.</p>';
  }

  function header(c, i) {
    const p = c.points[i];
    return `<header class="t-head"><p class="t-small">${esc(c.title)} · Punto ${i + 1} de ${c.points.length} · ${esc(TYPES[p.type] || "")}</p>
      <h1>${esc(p.title)}</h1><p class="t-goal"><b>Meta:</b> ${esc(p.goal || "Dominar este punto.")}</p></header>`;
  }

  function renderChat() {
    const c = course();
    const box = $("#msgs");
    const list = c ? c.chat : [];
    box.innerHTML = list.length
      ? list.map((m) => `<div class="t-msg ${m.role === "user" ? "user" : m.error ? "error" : ""}">${esc(m.content).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")}</div>`).join("")
      : `<div class="t-msg">${c ? "Pregúntame lo que no entiendas de " + esc(c.title) + "." : "Cuando elijas qué estudiar, aquí resolveré tus dudas."}</div>`;
    if (c && busy === c.id) box.insertAdjacentHTML("beforeend", '<div class="t-msg wait">Pensando…</div>');
    renderMath(box);
    box.scrollTop = box.scrollHeight;
    $("#send").disabled = !c || !!busy;
  }

  // ─── Chat con el profe ────────────────────────────────────
  function send(text) {
    const c = course();
    if (!c || busy || !text.trim()) return false;
    const p = c.points[selected];
    c.chat.push({ role: "user", content: text.trim() });
    busy = c.id;
    save();
    showTab("chat");
    renderChat();
    const system = `Eres Tritón, un profesor de matemáticas paciente y claro. ${describe(c)}` +
      (p ? ` El estudiante está en el punto "${p.title}": ${p.goal}` : "") + window.TritonLeccion.context(p) +
      " Resuelve sus dudas como un profesor: explica paso a paso, con un ejemplo corto si ayuda, sin alargarte. " +
      "Escribe las fórmulas en LaTeX entre signos $...$ o $$...$$. No uses títulos ni tablas en Markdown. Responde en español neutro.";
    reply(c, system);
    return true;
  }

  async function reply(c, system) {
    const history = c.chat.filter((m) => !m.error).slice(-12).map(({ role, content }) => ({ role, content }));
    try {
      const answer = await ask([{ role: "system", content: system }, ...history]);
      c.chat.push({ role: "assistant", content: answer });
    } catch (err) {
      c.chat.push({ role: "assistant", error: true, content: "No pude responder: " + (err.message || err) });
    }
    c.chat = c.chat.slice(-40);
    busy = false;
    save();
    renderChat();
  }

  // ─── Eventos ──────────────────────────────────────────────
  function showTab(tab) {
    $("#work").dataset.tab = tab;
    document.querySelectorAll(".t-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  }

  function applyTheme(theme, background) {
    const root = document.documentElement;
    root.setAttribute("data-theme", theme === "light" ? "light" : "dark");
    root.setAttribute("data-bg", background === "solid" ? "solid" : "dynamic");
    $("#header-logo").src = theme === "light" ? "icons/icon-light.svg" : "icons/icon-dark.svg";
  }

  document.querySelectorAll(".t-tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
  $("#btn-new").onclick = () => startDialog();
  $("#courses").onchange = (e) => {
    data.activeId = e.target.value;
    selected = Math.max(0, firstPending(course()));
    save();
    render();
  };
  $("#btn-delete").onclick = () => {
    const c = course();
    if (!c || !confirm(`¿Eliminar el curso "${c.title}" y su chat?`)) return;
    data.courses = data.courses.filter((x) => x.id !== c.id);
    data.activeId = data.courses.at(-1)?.id || null;
    selected = 0;
    save();
    render();
  };
  function select(i) {
    selected = i;
    renderPath();
    renderBoard();
    $("#board").scrollTop = 0;
    showTab("pizarra");
  }
  $("#path").onclick = (e) => {
    const node = e.target.closest(".t-node");
    if (node) select(Number(node.dataset.i));
  };
  $("#board").onclick = (e) => {
    if (e.target.dataset.action === "new") startDialog();
  };
  $("#form").onsubmit = (e) => {
    e.preventDefault();
    const input = $("#input");
    if (busy || !course()) return;
    const text = input.value;
    input.value = "";
    send(text);
  };
  $("#input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $("#form").requestSubmit();
    }
  });
  $("#btn-theme").onclick = () => {
    const s = read(SETTINGS_KEY) || {};
    s.theme = s.theme === "light" ? "dark" : "light";
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (_) {}
    applyTheme(s.theme, s.background);
  };
  addEventListener("keydown", (e) => { if (e.key === "Escape") closeDialog(); });

  // Lo que usa triton-leccion.js
  window.Triton = {
    course, save, askJSON, describe, esc, renderMath, renderPath, renderBoard, select, header, send,
    selected: () => selected,
    point: () => course()?.points[selected] || null,
    isViewing: (c, i) => course() === c && selected === i,
  };

  // ─── Inicio ───────────────────────────────────────────────
  const settings = read(SETTINGS_KEY) || {};
  applyTheme(settings.theme, settings.background);
  const stored = read(STORE_KEY);
  if (stored && Array.isArray(stored.courses)) data = stored;
  if (course()) selected = Math.max(0, firstPending(course()));
  render();
  if (!data.courses.length) startDialog();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
})();