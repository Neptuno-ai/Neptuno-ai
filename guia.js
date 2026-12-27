/* Asistente de proyecto nuevo, bienvenida y recorrido guiado de Proteo. */
(() => {
  "use strict";

  const SEEN_KEY = "proteo_welcome_v1";
  const $ = (sel) => document.querySelector(sel);

  function dialog(html) {
    closeAll();
    const bg = document.createElement("div");
    bg.className = "guide-bg";
    bg.innerHTML = `<div class="guide-card" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(bg);
    return bg;
  }

  function closeAll() {
    document.querySelectorAll(".guide-bg, .tour").forEach((n) => n.remove());
  }

  function seen() {
    try { localStorage.setItem(SEEN_KEY, "1"); } catch (_) {}
  }

  // ─── Proyecto nuevo ───────────────────────────────────────
  function newProject() {
    const options = Object.entries(window.PROYECTOS.TYPES)
      .map(([id, t], i) => `<label class="guide-option"><input type="radio" name="tipo" value="${id}"${i ? "" : " checked"} /><strong>${t.name}</strong><span>${t.text}</span></label>`)
      .join("");
    const bg = dialog(`
      <h2>¿Qué quieres crear?</h2>
      <form>
        <div class="guide-grid">${options}</div>
        <label for="guide-name">Nombre</label>
        <input type="text" id="guide-name" maxlength="40" placeholder="Mi proyecto" autocomplete="off" />
        <label for="guide-idea">¿De qué trata? (opcional)</label>
        <textarea id="guide-idea" rows="2" maxlength="500" placeholder="Ejemplo: una tienda de mascotas con catálogo"></textarea>
        <div class="guide-actions">
          <button type="button" class="btn btn-ghost" data-close>Cancelar</button>
          <button type="submit" class="btn btn-primary">Crear</button>
        </div>
      </form>`);
    bg.querySelector("[data-close]").onclick = closeAll;
    bg.querySelector("form").onsubmit = (e) => {
      e.preventDefault();
      const type = bg.querySelector("input[name=tipo]:checked").value;
      const title = $("#guide-name").value.trim() || window.PROYECTOS.TYPES[type].name;
      const idea = $("#guide-idea").value.trim().replace(/\s+/g, " ");
      window.Proteo.createProject(title, window.PROYECTOS.build(type, title, idea));
      closeAll();
      // La petición queda escrita; el usuario decide cuándo enviarla.
      if (idea) $("#chat-input").value = "Crea " + window.PROYECTOS.TYPES[type].name.toLowerCase() + ": " + idea;
    };
  }

  // ─── Bienvenida ───────────────────────────────────────────
  function welcome() {
    const bg = dialog(`
      <h2>Bienvenido a Proteo</h2>
      <p>Describe con tus palabras lo que quieres y Proteo escribe el código: páginas, paneles, juegos o presentaciones.</p>
      <p>Está pensado para <b>cualquier persona</b>, aunque no sepa programar, y también ayuda a programadores con el trabajo repetitivo.</p>
      <ol>
        <li>Crea un proyecto.</li>
        <li>Pide lo que quieres en el chat.</li>
        <li>Revisa y aprueba los cambios.</li>
        <li>Míralo en la vista previa y descárgalo.</li>
      </ol>
      <div class="guide-actions">
        <button type="button" class="btn btn-ghost" data-skip>Saltar</button>
        <button type="button" class="btn btn-primary" data-tour>Ver recorrido</button>
      </div>`);
    seen();
    bg.querySelector("[data-skip]").onclick = closeAll;
    bg.querySelector("[data-tour]").onclick = tour;
  }

  // ─── Recorrido ────────────────────────────────────────────
  const STEPS = [
    ["#btn-new-project", "Proyecto nuevo", "Elige qué quieres crear y Proteo prepara los archivos."],
    ["#file-tree", "Tus archivos", "El archivo PROTEO.md guarda las reglas de tu proyecto. La IA lo lee."],
    ["#cm-host", "Editor", "Aquí está el código. Te sugiere mientras escribes y marca los errores."],
    ["#chat-input", "Pide cambios", "Escribe, por ejemplo: «pon los botones en verde»."],
    [".mode-toggle", "Modos", "Autónomo decide qué archivos tocar. Manual solo toca los que marques."],
    ["#mode-phases", "Fases", "Para proyectos grandes: primero el plan, luego la base y al final los detalles."],
    ["#btn-preview", "Vista previa", "Prueba tu proyecto funcionando."],
    ["#btn-export-project", "Llévatelo", "Descarga tus archivos cuando quieras. Se guardan solo en este navegador."]
  ];

  function tour() {
    closeAll();
    // Se saltan los elementos ocultos (por ejemplo, en teléfono).
    const steps = STEPS.filter(([sel]) => $(sel) && $(sel).getClientRects().length);
    const layer = document.createElement("div");
    layer.className = "tour";
    layer.innerHTML = `<div class="tour-spot"></div><div class="tour-tip" role="dialog"></div>`;
    document.body.appendChild(layer);
    const [spot, tip] = layer.children;
    let i = 0;

    function show() {
      if (!layer.isConnected) return removeEventListener("resize", show);
      const [sel, title, text] = steps[i];
      const target = $(sel);
      target.scrollIntoView({ block: "nearest" });
      const r = target.getBoundingClientRect();
      Object.assign(spot.style, { left: r.left - 4 + "px", top: r.top - 4 + "px", width: r.width + 8 + "px", height: r.height + 8 + "px" });
      tip.innerHTML = `<h3>${title}</h3><p>${text}</p><div class="guide-actions"><span>${i + 1} de ${steps.length}</span><button type="button" class="btn btn-ghost btn-sm" data-end>Salir</button>${i ? '<button type="button" class="btn btn-secondary btn-sm" data-prev>Atrás</button>' : ""}<button type="button" class="btn btn-primary btn-sm" data-next>${i === steps.length - 1 ? "Listo" : "Siguiente"}</button></div>`;
      // Debajo del elemento; si no cabe, encima; si tampoco, abajo de la pantalla.
      const h = tip.offsetHeight, w = tip.offsetWidth;
      let top = r.bottom + 12;
      if (top + h > innerHeight) top = r.top - h - 12;
      if (top < 8) top = innerHeight - h - 12;
      tip.style.top = top + "px";
      tip.style.left = Math.min(Math.max(8, r.left), innerWidth - w - 8) + "px";
      tip.querySelector("[data-end]").onclick = closeAll;
      tip.querySelector("[data-next]").onclick = () => (++i < steps.length ? show() : closeAll());
      const prev = tip.querySelector("[data-prev]");
      if (prev) prev.onclick = () => { i--; show(); };
    }
    addEventListener("resize", show);
    show();
  }

  addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAll();
  });
  addEventListener("proteo-aviso", (e) => window.Proteo.toast(e.detail));
  $("#btn-help").addEventListener("click", welcome);
  window.Proteo.newProject = newProject;

  let first = false;
  try { first = !localStorage.getItem(SEEN_KEY); } catch (_) {}
  if (first) welcome();
})();
