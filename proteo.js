/**
 * Proteo 2.0 — agente de código multiarchivo (ecosistema Neptuno)
 * BYOK OpenRouter · Free Apps Script · aprobación obligatoria · TaskManager
 */
(() => {
  "use strict";

  // ─── Config ───────────────────────────────────────────────
  const WORKER_URL = "https://neptuno-proxy.neptunodeep26.workers.dev/";
  const APPS_SCRIPT_URL = WORKER_URL;
  const NEPTUNO_SETTINGS_KEY = "neptuno_v1";
  const PROJECT_KEY = "proteo_project_v1";
  const UNDO_KEY = "proteo_undo_v1";
  const REDO_KEY = "proteo_redo_v1";
  const TASK_KEY = "proteo_task_v1";
  const DEFAULT_MODEL = "openrouter/auto";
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
      if (!m || m.startsWith("openrouter/") || m === "openrouter/auto") return DEFAULT_MODEL_GOOGLE;
      return m.replace(/^google\//, "");
    }
    return m || DEFAULT_MODEL;
  }

  const FREE_MODELS = [
    "openrouter/free",
    "meta-llama/llama-3.3-8b-instruct:free",
    "google/gemma-3n-e4b-it:free",
    "qwen/qwen3-8b:free"
  ];
  const MAX_CTX_CHARS = 72000;
  const MAX_FILE_CHARS = 48000;
  const UNDO_MAX = 20;

  const AGENT_SYSTEM = `Eres Proteo, agente de programación del ecosistema Neptuno (creado por Lenin).
Trabajas sobre proyectos web en el navegador (HTML, CSS, JS y texto).

REGLAS:
- Responde SIEMPRE con un único objeto JSON válido (puedes envolverlo en \`\`\`json ... \`\`\`).
- No uses emojis. Español claro y directo.
- NUNCA asumas que los cambios ya están aplicados: solo propones operaciones.
- Paths relativos al proyecto, sin ".." ni rutas absolutas.
- Si no puedes terminar todas las operaciones, pon "status":"partial" y "continueFrom" con el path siguiente.

Formato obligatorio:
{
  "taskSummary": "frase corta",
  "plan": [
    { "path": "carpeta/index.html", "action": "modify|create|delete|rename", "note": "qué harás" }
  ],
  "operations": [
    {
      "opId": "op_1",
      "type": "create|modify|delete|rename",
      "path": "carpeta/index.html",
      "newPath": "solo si rename",
      "content": "contenido completo del archivo si create/modify"
    }
  ],
  "status": "complete|partial",
  "continueFrom": null
}

Para modify/create incluye SIEMPRE el contenido completo del archivo en "content".
Para delete solo path. Para rename: path + newPath.
Si el usuario pide varios archivos relacionados (HTML+CSS+JS), incluye operaciones para todos en el mismo JSON cuando quepa.
Si el contexto incluye un bloque REGLAS DEL PROYECTO (PROTEO.md o contexto.json), respétalo con prioridad sobre preferencias genéricas.
En fase "plan": devuelve plan detallado y operations: [] (sin código largo).
En fase "base": crea estructura mínima funcional (HTML/CSS/JS).
En fase "pulir": solo mejoras de responsive, estilos, accesibilidad y detalles; no reescribas todo si no hace falta.
En fase "revisar": solo parches puntuales (etiquetas, enlaces, errores claros).`;

  // ─── State ────────────────────────────────────────────────
  let project = {
    nodes: {},
    rootIds: [],
    openTabs: [],
    activeFileId: null
  };

  let agentMode = "autonomous"; // autonomous | manual
  let phaseMode = false; // Oleada C: Plan → Base → Pulir
  let manualSelected = new Set(); // node ids
  let activeTask = null;
  let cm = null;
  let suppressChange = false;
  let chatBusy = false;
  let ctxTargetId = null;
  let undoStack = [];
  let redoStack = [];
  let progressStage = "idle"; // idle|sending|waiting|parsing|awaiting_approval|applying|done

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);

  // ─── Utils ────────────────────────────────────────────────
  function uid(prefix) {
    return (prefix || "n") + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function simpleHash(str) {
    let h = 0;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
      h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
    }
    return String(h);
  }

  function safePath(path) {
    if (!path || typeof path !== "string") return null;
    let p = path.trim().replace(/\\/g, "/");
    if (p.startsWith("/")) p = p.slice(1);
    if (!p || p.includes("..") || p.includes("//")) return null;
    return p;
  }

  let toastTimer;
  function toast(msg) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
  }

  // ─── Persistencia proyecto ────────────────────────────────
  function loadProject() {
    try {
      const raw = localStorage.getItem(PROJECT_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (data && data.nodes) {
          project = data;
          return;
        }
      }
    } catch (_) {}
    seedDefaultProject();
  }

  function saveProject() {
    try {
      localStorage.setItem(PROJECT_KEY, JSON.stringify(project));
    } catch (_) {
      toast("No se pudo guardar (storage lleno?)");
    }
  }

  function loadNeptunoSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(NEPTUNO_SETTINGS_KEY) || "{}");
      let googleKey = s.googleKey || "";
      let openrouterKey = s.openrouterKey || "";
      let customKey = s.customKey || "";
      let customBase = s.customBase || "";
      let provider = s.provider || "auto";
      if (!googleKey && !openrouterKey && s.apiKey) {
        if (String(s.apiKey).startsWith("AIza")) {
          googleKey = s.apiKey;
          if (!s.provider) provider = "google";
        } else {
          openrouterKey = s.apiKey;
          if (!s.provider) provider = "openrouter";
        }
      }
      const googleModel = s.googleModel || DEFAULT_MODEL_GOOGLE;
      const openrouterModel = s.openrouterModel || DEFAULT_MODEL;
      const customModel = s.customModel || "";
      let apiKey = "";
      let model = DEFAULT_MODEL;
      if (provider === "google") {
        apiKey = googleKey;
        model = googleModel;
      } else if (provider === "openrouter") {
        apiKey = openrouterKey;
        model = openrouterModel;
      } else if (provider === "custom") {
        apiKey = customKey;
        model = customModel;
      } else if (provider === "auto") {
        apiKey = googleKey || openrouterKey || customKey;
        model = googleKey ? googleModel : openrouterKey ? openrouterModel : customModel;
      }
      return {
        provider,
        googleKey,
        openrouterKey,
        customKey,
        customBase,
        googleModel,
        openrouterModel,
        customModel,
        apiKey,
        model,
        theme: s.theme || "dark"
      };
    } catch (_) {
      return {
        provider: "auto",
        googleKey: "",
        openrouterKey: "",
        customKey: "",
        customBase: "",
        googleModel: DEFAULT_MODEL_GOOGLE,
        openrouterModel: DEFAULT_MODEL,
        customModel: "",
        apiKey: "",
        model: DEFAULT_MODEL,
        theme: "dark"
      };
    }
  }

  function saveNeptunoProvider(provider) {
    try {
      const s = JSON.parse(localStorage.getItem(NEPTUNO_SETTINGS_KEY) || "{}");
      s.provider = provider;
      // mirror apiKey/model for compat
      if (provider === "google") {
        s.apiKey = s.googleKey || "";
        s.model = s.googleModel || DEFAULT_MODEL_GOOGLE;
      } else if (provider === "openrouter") {
        s.apiKey = s.openrouterKey || "";
        s.model = s.openrouterModel || DEFAULT_MODEL;
      } else {
        s.apiKey = "";
      }
      localStorage.setItem(NEPTUNO_SETTINGS_KEY, JSON.stringify(s));
    } catch (_) {}
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme === "light" ? "light" : "dark");
    const logo = $("#header-logo");
    if (logo) {
      logo.src = theme === "light" ? "icons/icon-light.svg" : "icons/icon-dark.svg";
    }
    if (cm) cm.setOption("theme", theme === "light" ? "default" : "material-darker");
  }

  function seedDefaultProject() {
    const folderId = uid();
    const htmlId = uid();
    const cssId = uid();
    const jsId = uid();
    project = {
      nodes: {
        [folderId]: {
          id: folderId,
          name: "mi-sitio",
          type: "folder",
          parentId: null,
          children: [htmlId, cssId, jsId]
        },
        [htmlId]: {
          id: htmlId,
          name: "index.html",
          type: "file",
          parentId: folderId,
          content: defaultHtml()
        },
        [cssId]: {
          id: cssId,
          name: "styles.css",
          type: "file",
          parentId: folderId,
          content: defaultCss()
        },
        [jsId]: {
          id: jsId,
          name: "app.js",
          type: "file",
          parentId: folderId,
          content: defaultJs()
        }
      },
      rootIds: [folderId],
      openTabs: [htmlId],
      activeFileId: htmlId
    };
    saveProject();
  }

  function defaultHtml() {
    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Hola mundo</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main>
    <h1>Hola mundo</h1>
    <p>Editado con Proteo.</p>
  </main>
  <script src="app.js"><\/script>
</body>
</html>
`;
  }

  function defaultCss() {
    return `* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  font-family: system-ui, sans-serif;
  display: grid;
  place-items: center;
  background: #0B1220;
  color: #E2E8F0;
}
main { text-align: center; padding: 2rem; }
h1 { font-weight: 600; letter-spacing: -0.03em; }
`;
  }

  function defaultJs() {
    return `console.log("Proteo · listo");
`;
  }

  function emptyHtml() {
    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Sitio</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main></main>
  <script src="app.js"><\/script>
</body>
</html>
`;
  }

  function emptyCss() {
    return `* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; }
`;
  }

  function emptyJs() {
    return `// app.js
`;
  }

  // ─── Paths / ProjectContext ───────────────────────────────
  function pathOf(id) {
    const parts = [];
    let cur = project.nodes[id];
    while (cur) {
      parts.unshift(cur.name);
      cur = cur.parentId ? project.nodes[cur.parentId] : null;
    }
    return parts.join("/");
  }

  function findByPath(path) {
    const safe = safePath(path);
    if (!safe) return null;
    for (const id of Object.keys(project.nodes)) {
      if (pathOf(id) === safe) return project.nodes[id];
    }
    return null;
  }

  function ensureFolderPath(dirPath) {
    if (!dirPath) return null;
    const parts = dirPath.split("/").filter(Boolean);
    let parentId = null;
    let acc = [];
    for (const part of parts) {
      acc.push(part);
      const full = acc.join("/");
      let node = findByPath(full);
      if (!node) {
        const id = uid();
        project.nodes[id] = {
          id,
          name: part,
          type: "folder",
          parentId,
          children: []
        };
        if (parentId && project.nodes[parentId]) {
          project.nodes[parentId].children = project.nodes[parentId].children || [];
          project.nodes[parentId].children.push(id);
        } else {
          project.rootIds.push(id);
        }
        node = project.nodes[id];
      }
      if (node.type !== "folder") return null;
      parentId = node.id;
    }
    return parentId;
  }

  function listFilePaths() {
    return Object.values(project.nodes)
      .filter((n) => n.type === "file")
      .map((n) => pathOf(n.id));
  }

  function truncate(str, max) {
    const s = String(str || "");
    if (s.length <= max) return s;
    return s.slice(0, max) + "\n/* … truncado (" + s.length + " chars) */";
  }


  const RULES_MAX = 4000;

  function loadProjectRules() {
    const names = ["PROTEO.md", "proteo.md", "contexto.json", "CONTEXTO.json", "contexto.md"];
    const files = Object.values(project.nodes).filter((n) => n.type === "file");
    for (const name of names) {
      const node = files.find((n) => n.name === name || pathOf(n.id) === name);
      if (node) {
        return {
          path: pathOf(node.id),
          content: truncate(node.content || "", RULES_MAX)
        };
      }
    }
    return null;
  }

  /**
   * Construye contexto inteligente: árbol + activos + relacionados + autorizados.
   */
  function buildProjectContext(opts) {
    opts = opts || {};
    const allowedPaths = opts.allowedPaths || null;
    const lines = [];
    lines.push("Árbol de archivos:");
    listFilePaths().forEach((p) => lines.push(" - " + p));

    const include = new Map(); // path -> content

    function addFile(node, force) {
      if (!node || node.type !== "file") return;
      const p = pathOf(node.id);
      if (allowedPaths && !force && !allowedPaths.has(p) && agentMode === "manual") {
        // en manual aún damos lectura de contexto permitido
      }
      if (include.has(p)) return;
      include.set(p, truncate(node.content || "", MAX_FILE_CHARS));
    }

    // Activo siempre
    if (project.activeFileId && project.nodes[project.activeFileId]) {
      addFile(project.nodes[project.activeFileId], true);
    }

    // Manual: seleccionados
    if (agentMode === "manual") {
      manualSelected.forEach((id) => {
        if (project.nodes[id]) addFile(project.nodes[id], true);
      });
    }

    // Relacionados: mismos hermanos del activo + refs href/src
    const active = project.activeFileId && project.nodes[project.activeFileId];
    if (active) {
      const parent = active.parentId;
      if (parent && project.nodes[parent] && project.nodes[parent].children) {
        project.nodes[parent].children.forEach((cid) => {
          const n = project.nodes[cid];
          if (n && n.type === "file") addFile(n, agentMode !== "manual");
        });
      }
      const content = active.content || "";
      const re = /(?:href|src)=["']([^"']+)["']/gi;
      let m;
      while ((m = re.exec(content))) {
        const ref = m[1];
        if (ref.startsWith("http") || ref.startsWith("data:")) continue;
        const base = parent ? pathOf(parent) : "";
        const candidate = safePath(base ? base + "/" + ref : ref);
        if (!candidate) continue;
        const node = findByPath(candidate) || findByPath(ref);
        if (node) addFile(node, agentMode !== "manual");
      }
    }

    // Autónomo: si aún pocos, añade index/styles/app típicos
    if (agentMode === "autonomous" && include.size < 4) {
      listFilePaths().forEach((p) => {
        if (include.size >= 6) return;
        if (/(index\.html|styles?\.css|app\.js|main\.js)$/i.test(p)) {
          const n = findByPath(p);
          if (n) addFile(n, true);
        }
      });
    }

    // Recortar por presupuesto
    let used = lines.join("\n").length;
    const body = [];
    for (const [p, c] of include) {
      const chunk = "\n--- FILE: " + p + " ---\n" + c + "\n";
      if (used + chunk.length > MAX_CTX_CHARS) {
        body.push("\n--- FILE: " + p + " --- (omitido por límite de contexto)\n");
        break;
      }
      body.push(chunk);
      used += chunk.length;
    }

    if (agentMode === "manual") {
      const allowed = [...manualSelected]
        .map((id) => project.nodes[id] && pathOf(id))
        .filter(Boolean);
      lines.push(
        "\nModo MANUAL. Solo puedes proponer create/modify/delete/rename sobre estos paths (u otros solo pidiendo permiso en el plan sin content):"
      );
      allowed.forEach((p) => lines.push(" * " + p));
    } else {
      lines.push("\nModo AUTÓNOMO: puedes proponer crear/modificar los archivos necesarios del proyecto.");
    }

    if (phaseMode) {
      lines.push("\nModo POR FASES activo. Respeta la fase indicada en el pedido (plan / base / pulir / revisar).");
    }

    const rules = loadProjectRules();
    let rulesBlock = "";
    if (rules) {
      rulesBlock =
        "\n\n=== REGLAS DEL PROYECTO (" +
        rules.path +
        ") ===\n" +
        rules.content +
        "\n=== FIN REGLAS ===\n";
    }

    return lines.join("\n") + rulesBlock + body.join("");
  }

  // ─── Tree UI ──────────────────────────────────────────────
  function renderTree() {
    const el = $("#file-tree");
    el.innerHTML = "";
    if (!project.rootIds.length) {
      el.innerHTML = '<div class="tree-empty">Sin archivos. Usa + para una plantilla.</div>';
      return;
    }
    project.rootIds.forEach((id) => el.appendChild(renderNode(id, 0)));
  }

  function renderNode(id, depth) {
    const node = project.nodes[id];
    if (!node) return document.createDocumentFragment();

    const wrap = document.createElement("div");
    const row = document.createElement("div");
    row.className =
      "tree-item " +
      (node.type === "folder" ? "folder" : "file") +
      (project.activeFileId === id ? " active" : "");
    row.dataset.id = id;
    row.style.paddingLeft = 8 + depth * 12 + "px";

    if (node.type === "file") {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "man-check";
      cb.checked = manualSelected.has(id);
      cb.title = "Autorizar en modo manual";
      cb.addEventListener("click", (e) => e.stopPropagation());
      cb.addEventListener("change", () => {
        if (cb.checked) manualSelected.add(id);
        else manualSelected.delete(id);
      });
      row.appendChild(cb);
    }

    const icon = document.createElement("span");
    icon.className = "icon";
    icon.textContent = node.type === "folder" ? "▸" : "·";

    const label = document.createElement("span");
    label.textContent = node.name;
    row.appendChild(icon);
    row.appendChild(label);

    row.addEventListener("click", (e) => {
      e.stopPropagation();
      if (node.type === "file") openFile(id);
      else {
        const kids = wrap.querySelector(".tree-children");
        if (kids) {
          kids.hidden = !kids.hidden;
          icon.textContent = kids.hidden ? "▸" : "▾";
        }
      }
    });

    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openCtx(e.clientX, e.clientY, id);
    });

    wrap.appendChild(row);

    if (node.type === "folder" && node.children && node.children.length) {
      const kids = document.createElement("div");
      kids.className = "tree-children";
      node.children.forEach((cid) => kids.appendChild(renderNode(cid, depth + 1)));
      wrap.appendChild(kids);
    }
    return wrap;
  }

  // ─── Editor ───────────────────────────────────────────────
  function modeForName(name) {
    if (name.endsWith(".css")) return "css";
    if (name.endsWith(".js") || name.endsWith(".mjs") || name.endsWith(".ts")) return "javascript";
    if (name.endsWith(".html") || name.endsWith(".htm")) return "htmlmixed";
    if (name.endsWith(".json")) return "application/json";
    return "text/plain";
  }

  function ensureCM() {
    if (cm) return cm;
    const host = $("#cm-host");
    const theme =
      document.documentElement.getAttribute("data-theme") === "light"
        ? "default"
        : "material-darker";
    cm = CodeMirror(host, {
      value: "",
      mode: "htmlmixed",
      theme,
      lineNumbers: true,
      lineWrapping: true,
      indentUnit: 2,
      tabSize: 2,
      autoCloseBrackets: true,
      autoCloseTags: true,
      matchBrackets: true
    });
    cm.on("change", () => {
      if (suppressChange) return;
      const id = project.activeFileId;
      if (!id || !project.nodes[id]) return;
      project.nodes[id].content = cm.getValue();
      saveProject();
    });
    return cm;
  }

  function openFile(id) {
    const node = project.nodes[id];
    if (!node || node.type !== "file") return;
    // deduplicar pestañas
    project.openTabs = project.openTabs.filter((t) => t !== id && project.nodes[t]);
    project.openTabs.push(id);
    project.activeFileId = id;
    saveProject();

    $("#editor-toolbar").hidden = false;
    ensureCM();
    suppressChange = true;
    cm.setOption("mode", modeForName(node.name));
    cm.setValue(node.content || "");
    suppressChange = false;
    cm.focus();
    $("#editor-filename").textContent = pathOf(id);
    renderTabs();
    renderTree();
  }

  function renderTabs() {
    const el = $("#tabs");
    el.innerHTML = "";
    // limpiar ids huérfanos
    project.openTabs = project.openTabs.filter((id) => project.nodes[id] && project.nodes[id].type === "file");
    // dedupe por si el estado antiguo tenía duplicados
    project.openTabs = project.openTabs.filter((id, i, arr) => arr.indexOf(id) === i);
    project.openTabs.forEach((id) => {
      const node = project.nodes[id];
      if (!node) return;
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "tab" + (project.activeFileId === id ? " active" : "");
      tab.innerHTML =
        '<span class="tab-name">' +
        escapeHtml(node.name) +
        '</span><span class="tab-close" data-close="' +
        id +
        '">×</span>';
      tab.addEventListener("click", (e) => {
        if (e.target.dataset.close) {
          closeTab(e.target.dataset.close);
          return;
        }
        openFile(id);
      });
      el.appendChild(tab);
    });
  }

  function closeTab(id) {
    project.openTabs = project.openTabs.filter((t) => t !== id);
    if (project.activeFileId === id) {
      project.activeFileId = project.openTabs[project.openTabs.length - 1] || null;
      if (project.activeFileId) openFile(project.activeFileId);
      else {
        $("#editor-toolbar").hidden = true;
        if (cm) {
          suppressChange = true;
          cm.setValue("");
          suppressChange = false;
        }
        renderTabs();
        renderTree();
      }
    } else renderTabs();
    saveProject();
  }

  // ─── CRUD ─────────────────────────────────────────────────
  function createFile(parentId, name, content) {
    const id = uid();
    project.nodes[id] = {
      id,
      name,
      type: "file",
      parentId: parentId || null,
      content: content || ""
    };
    if (parentId && project.nodes[parentId]) {
      project.nodes[parentId].children = project.nodes[parentId].children || [];
      project.nodes[parentId].children.push(id);
    } else project.rootIds.push(id);
    saveProject();
    renderTree();
    openFile(id);
    return id;
  }

  function createFolder(parentId, name) {
    const id = uid();
    project.nodes[id] = {
      id,
      name,
      type: "folder",
      parentId: parentId || null,
      children: []
    };
    if (parentId && project.nodes[parentId]) {
      project.nodes[parentId].children = project.nodes[parentId].children || [];
      project.nodes[parentId].children.push(id);
    } else project.rootIds.push(id);
    saveProject();
    renderTree();
    return id;
  }

  function createTemplate(parentId, kind) {
    kind = kind || "hello";
    const base = kind === "empty" ? "vacio" : "sitio";
    const folderId = createFolder(parentId, base + "-" + Date.now().toString(36).slice(-4));
    if (kind === "empty") {
      createFile(folderId, "index.html", emptyHtml());
      createFile(folderId, "styles.css", emptyCss());
      createFile(folderId, "app.js", emptyJs());
      createFile(
        folderId,
        "PROTEO.md",
        "# Reglas del proyecto\n\n- Español claro, sin emojis.\n- HTML semántico y CSS simple.\n- No añadir dependencias externas salvo que se pida.\n- Mobile-first si hay UI.\n"
      );
      toast("Sitio vacío creado (con PROTEO.md)");
    } else {
      createFile(folderId, "index.html", defaultHtml());
      createFile(folderId, "styles.css", defaultCss());
      createFile(folderId, "app.js", defaultJs());
      toast("Plantilla Hola mundo creada");
    }
  }

  function deleteNode(id) {
    const node = project.nodes[id];
    if (!node) return;
    if (!confirm("¿Eliminar «" + node.name + "»? Se puede deshacer.")) return;
    pushUndo("Antes de eliminar " + node.name);
    function wipe(nid) {
      const n = project.nodes[nid];
      if (!n) return;
      if (n.children) n.children.forEach(wipe);
      delete project.nodes[nid];
      project.openTabs = project.openTabs.filter((t) => t !== nid);
      manualSelected.delete(nid);
    }
    wipe(id);
    if (node.parentId && project.nodes[node.parentId]) {
      project.nodes[node.parentId].children = project.nodes[node.parentId].children.filter(
        (c) => c !== id
      );
    } else project.rootIds = project.rootIds.filter((r) => r !== id);
    if (!project.nodes[project.activeFileId]) {
      project.activeFileId = project.openTabs[0] || null;
    }
    saveProject();
    renderTree();
    renderTabs();
    if (project.activeFileId) openFile(project.activeFileId);
    else {
      $("#editor-toolbar").hidden = true;
      if (cm) {
        suppressChange = true;
        cm.setValue("");
        suppressChange = false;
      }
    }
  }

  function renameNode(id, newName) {
    const node = project.nodes[id];
    if (!node || !newName.trim()) return;
    node.name = newName.trim();
    saveProject();
    renderTree();
    renderTabs();
    if (project.activeFileId === id) {
      $("#editor-filename").textContent = pathOf(id);
      if (cm) cm.setOption("mode", modeForName(node.name));
    }
  }

  // ─── Preview ──────────────────────────────────────────────
  function openPreviewModal() {
    const modal = $("#preview-modal");
    if (!modal) return;
    modal.hidden = false;
    clearPreviewConsole();
    refreshPreview();
  }

  function closePreviewModal() {
    const modal = $("#preview-modal");
    if (modal) {
      modal.hidden = true;
      modal.classList.remove("is-expanded");
    }
  }

  function clearPreviewConsole() {
    const box = $("#preview-console");
    if (box) box.innerHTML = "";
  }

  function logPreviewError(msg) {
    const box = $("#preview-console");
    if (!box) return;
    const line = document.createElement("div");
    line.className = "preview-console-line";
    line.textContent = msg;
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
  }

  function buildPreviewDocument() {
    const htmlFile = findPreviewHtml();
    if (!htmlFile) {
      return "<p style='font-family:system-ui;padding:1rem;color:#64748B'>Abre o crea un index.html para previsualizar.</p>";
    }
    let html = htmlFile.content || "";
    const folderId = htmlFile.parentId;
    const cssNode =
      findSibling(folderId, "styles.css") || findSibling(folderId, "style.css");
    const jsNode = findSibling(folderId, "app.js") || findSibling(folderId, "main.js");

    if (cssNode) {
      const tag = "<style>\n" + cssNode.content + "\n</style>";
      if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, tag + "\n</head>");
      else html = tag + html;
      html = html.replace(/<link[^>]+href=["']styles\.css["'][^>]*>/gi, "");
      html = html.replace(/<link[^>]+href=["']style\.css["'][^>]*>/gi, "");
    }

    const bridge =
      "<script>(function(){function send(t,m){try{parent.postMessage({source:'proteo-preview',type:t,message:String(m)},'*');}catch(e){}}window.onerror=function(msg,src,line,col,err){send('error',msg+' ('+(line||'?')+':'+(col||'?')+')');};window.addEventListener('unhandledrejection',function(e){send('error','Unhandled: '+(e.reason&&e.reason.message?e.reason.message:e.reason));});})();<\/script>";

    // La vista previa está aislada y no tiene localStorage real: se le da uno
    // temporal para que las páginas que lo usan no fallen.
    const storage =
      "<script>(function(){['localStorage','sessionStorage'].forEach(function(n){var d={};Object.defineProperty(window,n,{configurable:true,value:{getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}})})})();<\/script>";
    if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, (m) => m + storage);
    else html = storage + html;

    if (jsNode) {
      const tag = "<script>\n" + jsNode.content + "\n</script>";
      if (/<\/body>/i.test(html)) html = html.replace(/<\/body>/i, bridge + tag + "\n</body>");
      else html += bridge + tag;
      html = html.replace(/<script[^>]+src=["']app\.js["'][^>]*>\s*<\/script>/gi, "");
      html = html.replace(/<script[^>]+src=["']main\.js["'][^>]*>\s*<\/script>/gi, "");
    } else {
      if (/<\/body>/i.test(html)) html = html.replace(/<\/body>/i, bridge + "\n</body>");
      else html += bridge;
    }
    return html;
  }

  function refreshPreview() {
    const iframe = $("#preview");
    if (!iframe) return;
    clearPreviewConsole();
    iframe.srcdoc = buildPreviewDocument();
  }

  function openPreviewExternal() {
    const html = buildPreviewDocument();
    // Una URL blob: hereda el origen de Neptuno, así que el código se mete
    // en un iframe aislado, igual que en la vista previa.
    const safe = html.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const page =
      '<!DOCTYPE html><meta charset="UTF-8"><title>Vista previa</title>' +
      '<style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;background:#fff}</style>' +
      '<iframe sandbox="allow-scripts allow-forms allow-modals" srcdoc="' + safe + '"></iframe>';
    const blob = new Blob([page], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const w = window.open(url, "_blank");
    if (!w) {
      toast("El navegador bloqueó la ventana. Permite popups o usa Expandir.");
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function togglePreviewExpand() {
    const modal = $("#preview-modal");
    if (!modal) return;
    modal.classList.toggle("is-expanded");
  }

  function findPreviewHtml() {
    const active = project.activeFileId && project.nodes[project.activeFileId];
    if (active) {
      if (active.name === "index.html") return active;
      const sib = findSibling(active.parentId, "index.html");
      if (sib) return sib;
    }
    return Object.values(project.nodes).find(
      (n) => n.type === "file" && n.name === "index.html"
    );
  }

  function findSibling(parentId, name) {
    if (!parentId || !project.nodes[parentId]) {
      return Object.values(project.nodes).find(
        (n) => n.type === "file" && n.name === name && !n.parentId
      );
    }
    const kids = project.nodes[parentId].children || [];
    for (const id of kids) {
      const n = project.nodes[id];
      if (n && n.type === "file" && n.name === name) return n;
    }
    return null;
  }


  // ─── Import local (sin zip) ────────────────────────────────
  const IMPORT_SKIP = /(^|\/)(node_modules|\.git)(\/|$)/i;
  const IMPORT_TEXT_EXT = /\.(html?|css|js|mjs|cjs|ts|tsx|jsx|json|md|txt|svg|xml|csv|yml|yaml|toml|env|gitignore|editorconfig)$/i;
  const IMPORT_MAX_FILES = 80;
  const IMPORT_MAX_BYTES = 1.8 * 1024 * 1024; // ~1.8 MB

  function isImportableFile(file) {
    const name = file.name || "";
    const path = file.webkitRelativePath || name;
    if (IMPORT_SKIP.test(path)) return false;
    if (file.type && /^(image\/(?!svg)|audio|video|font|application\/(zip|pdf|octet))/.test(file.type)) {
      return false;
    }
    return IMPORT_TEXT_EXT.test(name) || file.type.startsWith("text/") || file.type === "application/json";
  }

  async function importLocalFiles(fileList, targetParentId) {
    const files = Array.from(fileList || []).filter(isImportableFile);
    if (!files.length) {
      toast("No hay archivos de texto/código para importar");
      return;
    }
    if (files.length > IMPORT_MAX_FILES) {
      toast("Demasiados archivos (máx. " + IMPORT_MAX_FILES + "). Reduce la selección.");
      return;
    }
    let total = 0;
    for (const f of files) total += f.size || 0;
    if (total > IMPORT_MAX_BYTES) {
      toast("Importación demasiado grande (máx. ~1.8 MB de texto).");
      return;
    }

    pushUndo("Antes de importar archivos");

    let created = 0;
    let overwritten = 0;
    let skipped = 0;

    // Agrupar por carpeta relativa si viene webkitdirectory
    for (const file of files) {
      try {
        const rel = (file.webkitRelativePath || file.name).replace(/^\/+/, "");
        const parts = rel.split("/").filter(Boolean);
        const fileName = parts.pop();
        if (!fileName) continue;

        let parentId = targetParentId || null;
        // si el path incluye carpeta raíz del picker, conservar estructura
        for (let i = 0; i < parts.length; i++) {
          const seg = parts[i];
          // buscar hijo con ese nombre
          let found = null;
          const kids = parentId && project.nodes[parentId]
            ? project.nodes[parentId].children || []
            : project.rootIds;
          for (const cid of kids) {
            const n = project.nodes[cid];
            if (n && n.type === "folder" && n.name === seg) {
              found = cid;
              break;
            }
          }
          if (found) parentId = found;
          else parentId = createFolder(parentId, seg);
        }

        const text = await file.text();
        // conflicto de nombre
        let existing = null;
        const kids = parentId && project.nodes[parentId]
          ? project.nodes[parentId].children || []
          : project.rootIds;
        for (const cid of kids) {
          const n = project.nodes[cid];
          if (n && n.type === "file" && n.name === fileName) {
            existing = n;
            break;
          }
        }
        if (existing) {
          // sobrescribir por defecto en import batch (simple y predecible)
          existing.content = text;
          overwritten++;
        } else {
          const id = uid();
          project.nodes[id] = {
            id,
            name: fileName,
            type: "file",
            parentId: parentId || null,
            content: text
          };
          if (parentId && project.nodes[parentId]) {
            project.nodes[parentId].children = project.nodes[parentId].children || [];
            project.nodes[parentId].children.push(id);
          } else project.rootIds.push(id);
          created++;
        }
      } catch (err) {
        skipped++;
        console.log("import skip", err);
      }
    }

    // probar persistencia
    try {
      saveProject();
    } catch (err) {
      toast("No se pudo guardar: localStorage lleno. Reduce el proyecto.");
      return;
    }

    renderTree();
    renderTabs();
    toast(
      "Importado: " +
        created +
        " nuevos, " +
        overwritten +
        " sobrescritos" +
        (skipped ? ", " + skipped + " omitidos" : "")
    );
  }

  function exportProject() {
    const files = Object.values(project.nodes).filter((n) => n.type === "file");
    if (!files.length) {
      toast("No hay archivos");
      return;
    }
    files.forEach((f, i) => {
      setTimeout(() => {
        const blob = new Blob([f.content || ""], { type: "text/plain;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = f.name;
        a.click();
        URL.revokeObjectURL(a.href);
      }, i * 150);
    });
    toast("Descargando " + files.length + " archivo(s)");
  }

  function downloadCurrentFile() {
    const node = project.activeFileId && project.nodes[project.activeFileId];
    if (!node) return;
    const blob = new Blob([node.content || ""], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = node.name;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function copyCurrentFile() {
    const node = project.activeFileId && project.nodes[project.activeFileId];
    if (!node) return;
    navigator.clipboard.writeText(node.content || "").then(
      () => toast("Copiado"),
      () => toast("No se pudo copiar")
    );
  }

  // ─── ChangeHistory ────────────────────────────────────────
  // ─── Undo / Redo (snapshots completos del proyecto) ───────
  function cloneProjectState() {
    return JSON.parse(
      JSON.stringify({
        nodes: project.nodes,
        rootIds: project.rootIds,
        openTabs: project.openTabs,
        activeFileId: project.activeFileId
      })
    );
  }

  function persistStacks() {
    try {
      localStorage.setItem(UNDO_KEY, JSON.stringify(undoStack.slice(-UNDO_MAX)));
      localStorage.setItem(REDO_KEY, JSON.stringify(redoStack.slice(-UNDO_MAX)));
    } catch (_) {
      // si se llena, recortar
      try {
        undoStack = undoStack.slice(-8);
        redoStack = redoStack.slice(-8);
        localStorage.setItem(UNDO_KEY, JSON.stringify(undoStack));
        localStorage.setItem(REDO_KEY, JSON.stringify(redoStack));
      } catch (__) {
        toast("Almacenamiento lleno: historial de deshacer reducido");
      }
    }
  }

  function loadStacks() {
    try {
      const u = JSON.parse(localStorage.getItem(UNDO_KEY) || "[]");
      const r = JSON.parse(localStorage.getItem(REDO_KEY) || "[]");
      undoStack = Array.isArray(u) ? u : [];
      redoStack = Array.isArray(r) ? r : [];
    } catch (_) {
      undoStack = [];
      redoStack = [];
    }
  }

  function updateUndoRedoUI() {
    const bu = $("#btn-undo-task");
    const br = $("#btn-redo-task");
    if (bu) {
      bu.disabled = !undoStack.length;
      bu.title = undoStack.length
        ? "Deshacer: " + (undoStack[undoStack.length - 1].label || "cambio")
        : "Nada que deshacer";
    }
    if (br) {
      br.disabled = !redoStack.length;
      br.title = redoStack.length
        ? "Rehacer: " + (redoStack[redoStack.length - 1].label || "cambio")
        : "Nada que rehacer";
    }
  }

  function pushUndo(label) {
    if (restoringSnapshot) return;
    undoStack.push({
      id: uid("undo"),
      ts: Date.now(),
      label: label || "cambio",
      snapshot: cloneProjectState()
    });
    if (undoStack.length > UNDO_MAX) undoStack = undoStack.slice(-UNDO_MAX);
    redoStack = [];
    persistStacks();
    updateUndoRedoUI();
  }

  let restoringSnapshot = false;

  function applyProjectSnapshot(snapshot) {
    if (!snapshot) return;
    restoringSnapshot = true;
    try {
      project.nodes = snapshot.nodes || {};
      project.rootIds = snapshot.rootIds || [];
      project.openTabs = (snapshot.openTabs || []).filter((id) => project.nodes[id]);
      project.activeFileId =
        snapshot.activeFileId && project.nodes[snapshot.activeFileId]
          ? snapshot.activeFileId
          : project.openTabs[0] || null;
      saveProject();
      renderTree();
      renderTabs();
      if (project.activeFileId) openFile(project.activeFileId);
      else {
        const tb = $("#editor-toolbar");
        if (tb) tb.hidden = true;
        if (cm) {
          suppressChange = true;
          cm.setValue("");
          suppressChange = false;
        }
      }
    } finally {
      restoringSnapshot = false;
    }
  }

  function undoChange() {
    if (!undoStack.length) {
      toast("Nada que deshacer");
      return;
    }
    const entry = undoStack[undoStack.length - 1];
    if (!confirm("¿Deshacer «" + (entry.label || "cambio") + "»?")) return;
    const current = {
      id: uid("redo"),
      ts: Date.now(),
      label: entry.label || "cambio",
      snapshot: cloneProjectState()
    };
    undoStack.pop();
    redoStack.push(current);
    if (redoStack.length > UNDO_MAX) redoStack = redoStack.slice(-UNDO_MAX);
    applyProjectSnapshot(entry.snapshot);
    persistStacks();
    updateUndoRedoUI();
    toast("Deshecho: " + (entry.label || "cambio"));
  }

  function redoChange() {
    if (!redoStack.length) {
      toast("Nada que rehacer");
      return;
    }
    const entry = redoStack[redoStack.length - 1];
    const current = {
      id: uid("undo"),
      ts: Date.now(),
      label: entry.label || "cambio",
      snapshot: cloneProjectState()
    };
    redoStack.pop();
    undoStack.push(current);
    if (undoStack.length > UNDO_MAX) undoStack = undoStack.slice(-UNDO_MAX);
    applyProjectSnapshot(entry.snapshot);
    persistStacks();
    updateUndoRedoUI();
    toast("Rehecho: " + (entry.label || "cambio"));
  }

  /** @deprecated nombre antiguo — alias */
  function undoLastTask() {
    undoChange();
  }

  function pushHistorySnapshot(label) {
    pushUndo(label);
  }

  function recentSnapshotsSummary() {
    if (!undoStack.length) return "No hay snapshots recientes en el historial de deshacer.";
    return (
      "Snapshots recientes (más nuevo primero):\n" +
      undoStack
        .slice()
        .reverse()
        .slice(0, 5)
        .map((e, i) => i + 1 + ". " + (e.label || "cambio") + " — " + new Date(e.ts).toLocaleString())
        .join("\n") +
      "\nUsa Deshacer (Ctrl+Z) o el botón del árbol para recuperar."
    );
  }

  // ─── TaskManager + progreso ───────────────────────────────
  function newTask(instruction) {
    return {
      id: uid("task"),
      instruction,
      mode: agentMode,
      phaseMode: !!phaseMode,
      phase: phaseMode ? "plan" : "single",
      status: "planning",
      plan: [],
      operations: [],
      opState: {}, // opId -> pending|approved|rejected|applied
      partialRaw: "",
      interruptReason: null,
      continueCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      summary: ""
    };
  }

  function phaseLabel(phase) {
    const map = {
      single: "única",
      plan: "Plan",
      base: "Base",
      polish: "Pulir",
      review: "Revisar"
    };
    return map[phase] || phase || "única";
  }

  function nextPhase(phase) {
    if (phase === "plan") return "base";
    if (phase === "base") return "polish";
    if (phase === "polish") return "done";
    if (phase === "review") return "done";
    return "done";
  }

  function phasePromptExtra(phase, instruction) {
    if (phase === "plan") {
      return (
        "FASE PLAN (sin código largo).\n" +
        "Pedido: " + instruction + "\n" +
        "Devuelve JSON con taskSummary, plan (lista de archivos y acciones con notas), operations: [] y status: complete.\n" +
        "No incluyas contenido de archivos todavía."
      );
    }
    if (phase === "base") {
      return (
        "FASE BASE. Construye la estructura mínima funcional (HTML/CSS/JS necesarios).\n" +
        "Pedido original: " + instruction + "\n" +
        "Incluye operations con content completo. Prioriza que se pueda previsualizar."
      );
    }
    if (phase === "polish") {
      return (
        "FASE PULIR. Mejora responsive, estilos, legibilidad y detalles. No reescribas todo si un parche basta.\n" +
        "Pedido original: " + instruction + "\n" +
        "Devuelve solo operations de mejora con content completo."
      );
    }
    if (phase === "review") {
      return (
        "FASE REVISAR. Auditoría ligera: etiquetas sin cerrar, enlaces rotos a styles.css/app.js, JS obvio roto.\n" +
        "Solo propone parches puntuales en operations. Pedido: " + instruction
      );
    }
    return instruction + "\n\nDevuelve el JSON con plan y operations.";
  }

  function saveTask() {
    try {
      if (activeTask) localStorage.setItem(TASK_KEY, JSON.stringify(activeTask));
      else localStorage.removeItem(TASK_KEY);
    } catch (_) {}
  }

  function loadTask() {
    try {
      const t = JSON.parse(localStorage.getItem(TASK_KEY) || "null");
      if (t && t.id) activeTask = t;
    } catch (_) {}
  }

  function stagePct(stage) {
    const map = {
      idle: 0,
      sending: 4,
      waiting: 12,
      parsing: 45,
      awaiting_approval: 72,
      applying: 90,
      done: 100,
      failed: 100
    };
    return map[stage] != null ? map[stage] : 8;
  }

  function setProgressStage(stage) {
    progressStage = stage || "idle";
    updateProgressUI();
  }

  function updateProgressUI() {
    const panel = $("#progress-panel");
    if (!activeTask || activeTask.status === "cancelled") {
      if (panel) panel.hidden = true;
      if (!chatBusy) setBusy(false);
      return;
    }
    const morePhases =
      activeTask.phaseMode &&
      activeTask.status === "completed" &&
      nextPhase(activeTask.phase) !== "done";
    if (activeTask.status === "completed" && !morePhases) {
      if (panel) panel.hidden = true;
      if (!chatBusy) setBusy(false);
      return;
    }
    panel.hidden = false;

    // etapas reales del cliente (no % inventado por tokens)
    let stage = progressStage;
    if (activeTask.status === "generating" || activeTask.status === "planning") {
      if (stage === "idle" || stage === "done") stage = "waiting";
    } else if (activeTask.status === "awaiting_approval") {
      stage = "awaiting_approval";
    } else if (activeTask.status === "applying") {
      stage = "applying";
    } else if (activeTask.status === "failed") {
      stage = "failed";
    } else if (activeTask.status === "interrupted") {
      stage = "parsing";
    }

    let pct = stagePct(stage);
    // nunca 100% hasta que termine de verdad
    if (activeTask.status !== "completed" && pct >= 100) pct = 92;

    const plan = activeTask.plan && activeTask.plan.length
      ? activeTask.plan
      : (activeTask.operations || []).map((o) => ({
          path: o.path,
          action: o.type,
          note: ""
        }));

    $("#progress-title").textContent = activeTask.summary || activeTask.instruction.slice(0, 48);
    $("#progress-pct").textContent = pct + "%";
    $("#progress-bar-fill").style.width = pct + "%";

    const ul = $("#progress-files");
    ul.innerHTML = "";
    plan.forEach((step) => {
      const op = (activeTask.operations || []).find((o) => o.path === step.path);
      const st = document.createElement("li");
      let mark = "○";
      let cls = "wait";
      const opSt = op ? activeTask.opState[op.opId] : null;
      if (opSt === "applied") {
        mark = "✓";
        cls = "done";
      } else if (opSt === "rejected") {
        mark = "×";
        cls = "err";
      } else if (op && (op.content || op.type === "delete" || op.type === "rename")) {
        mark = "◉";
        cls = "work";
      } else if (activeTask.status === "generating" || activeTask.status === "planning") {
        mark = "◉";
        cls = "work";
      }
      if (activeTask.status === "interrupted") {
        mark = "!";
        cls = "err";
      }
      st.innerHTML =
        '<span class="st ' +
        cls +
        '">' +
        mark +
        "</span><span>" +
        escapeHtml(step.path) +
        (step.note ? " — " + escapeHtml(step.note) : "") +
        "</span>";
      ul.appendChild(st);
    });

    const statusEl = $("#progress-status");
    const map = {
      planning: "Planificando…",
      generating: "Generando…",
      interrupted: "Interrumpido — puedes continuar",
      awaiting_approval: "Esperando tu aprobación",
      applying: "Aplicando cambios…",
      failed: "Error en la tarea",
      completed: morePhases
        ? "Fase lista — siguiente: " + phaseLabel(nextPhase(activeTask.phase))
        : "Listo",
      phase_plan_done: "Plan listo — pulsa Siguiente fase"
    };
    const stageLabel = {
      sending: "Enviando petición…",
      waiting: "Esperando respuesta del modelo…",
      parsing: "Validando operaciones…",
      awaiting_approval: "Listo para revisar",
      applying: "Aplicando cambios…",
      done: "Listo",
      failed: "Error"
    };
    if (activeTask.status === "phase_plan_done" || morePhases) {
      statusEl.textContent = map[activeTask.status] || map.completed;
    } else {
      statusEl.textContent =
        stageLabel[stage] || map[activeTask.status] || activeTask.status;
    }

    const canContinuePhase =
      activeTask.status === "interrupted" ||
      activeTask.status === "phase_plan_done" ||
      (activeTask.phaseMode &&
        activeTask.status === "completed" &&
        nextPhase(activeTask.phase) !== "done");
    $("#btn-continue-task").hidden = !canContinuePhase;
    if (canContinuePhase) {
      $("#btn-continue-task").textContent =
        activeTask.status === "interrupted"
          ? "Continuar"
          : "Siguiente fase";
    }
    $("#btn-review-ops").hidden = !(
      activeTask.status === "awaiting_approval" &&
      activeTask.operations.some((o) => activeTask.opState[o.opId] !== "applied" && activeTask.opState[o.opId] !== "rejected")
    );
  }

  function setBusy(on, label) {
    chatBusy = !!on;
    const btn = $("#btn-send-chat");
    const ind = $("#chat-generating");
    if (btn) {
      btn.disabled = !!on;
      btn.classList.toggle("is-busy", !!on);
      btn.textContent = on ? "…" : "Enviar";
    }
    if (ind) {
      ind.hidden = !on;
      if (label) ind.querySelector(".gen-label").textContent = label;
    }
    updateChatStatus(on);
  }

  // ─── Parser de operaciones ────────────────────────────────
  function parseAgentResponse(text) {
    let raw = String(text || "").trim();
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) raw = fence[1].trim();

    // intentar JSON directo
    try {
      const data = JSON.parse(raw);
      return normalizeAgentPayload(data);
    } catch (_) {}

    // buscar primer { ... } balanceado
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const data = JSON.parse(raw.slice(start, end + 1));
        return normalizeAgentPayload(data);
      } catch (_) {}
    }

    // fallback: múltiples fences con language
    const ops = [];
    const re = /```(\w+)?\s*\n([\s\S]*?)```/g;
    let m;
    let i = 0;
    while ((m = re.exec(text))) {
      const lang = (m[1] || "").toLowerCase();
      const content = m[2].trim();
      if (!content || lang === "json") continue;
      let name = "archivo_" + ++i;
      if (lang === "html" || lang === "htm") name = i === 1 ? "index.html" : name + ".html";
      else if (lang === "css") name = "styles.css";
      else if (lang === "javascript" || lang === "js") name = "app.js";
      ops.push({
        opId: "op_fb_" + i,
        type: "modify",
        path: name,
        content,
        baseHash: null
      });
    }
    if (ops.length) {
      return {
        summary: "Cambios detectados en bloques de código",
        plan: ops.map((o) => ({ path: o.path, action: "modify", note: "" })),
        operations: ops,
        status: "complete",
        continueFrom: null,
        parseWarning: "Respuesta no JSON; se usaron bloques de código"
      };
    }
    return null;
  }

  function normalizeAgentPayload(data) {
    if (!data || typeof data !== "object") return null;
    const plan = Array.isArray(data.plan) ? data.plan : [];
    let operations = Array.isArray(data.operations) ? data.operations : [];
    operations = operations
      .map((op, idx) => {
        const path = safePath(op.path);
        if (!path) return null;
        const type = String(op.type || "modify").toLowerCase();
        if (!["create", "modify", "delete", "rename"].includes(type)) return null;
        const out = {
          opId: "op_" + (idx + 1),
          type,
          path,
          content: op.content != null ? String(op.content) : "",
          newPath: op.newPath ? safePath(op.newPath) : null,
          baseHash: null,
          decision: "pending"
        };
        // hash base si existe
        const existing = findByPath(path);
        if (existing) out.baseHash = simpleHash(existing.content || "");
        return out;
      })
      .filter(Boolean);

    return {
      summary: String(data.taskSummary || data.summary || "").slice(0, 120),
      plan: plan
        .map((p) => ({
          path: safePath(p.path) || String(p.path || ""),
          action: p.action || "modify",
          note: String(p.note || "")
        }))
        .filter((p) => p.path),
      operations,
      status: data.status === "partial" ? "partial" : "complete",
      continueFrom: data.continueFrom || null,
      parseWarning: null
    };
  }

  // ─── Diff simple ──────────────────────────────────────────
  function buildDiffHtml(before, after) {
    const a = String(before || "").split("\n");
    const b = String(after || "").split("\n");
    // diff muy simple: si cortos, línea a línea; si no, cabecera + cola
    const max = 80;
    let html = "";
    if (a.length + b.length < 120) {
      const maxLines = Math.max(a.length, b.length);
      for (let i = 0; i < maxLines; i++) {
        const la = a[i];
        const lb = b[i];
        if (la === lb) {
          if (la != null)
            html += '<div class="diff-line ctx">' + escapeHtml(la) + "</div>";
        } else {
          if (la != null)
            html += '<div class="diff-line del">- ' + escapeHtml(la) + "</div>";
          if (lb != null)
            html += '<div class="diff-line add">+ ' + escapeHtml(lb) + "</div>";
        }
      }
    } else {
      html +=
        '<div class="diff-line ctx">… archivo largo: mostrando inicio del nuevo contenido …</div>';
      b.slice(0, max).forEach((line) => {
        html += '<div class="diff-line add">+ ' + escapeHtml(line) + "</div>";
      });
      if (b.length > max)
        html +=
          '<div class="diff-line ctx">… +' + (b.length - max) + " líneas …</div>";
    }
    return html || '<div class="diff-line ctx">(sin contenido)</div>';
  }

  // ─── Approval UI ──────────────────────────────────────────
  function pendingOps() {
    if (!activeTask) return [];
    return (activeTask.operations || []).filter((op) => {
      const st = activeTask.opState[op.opId];
      return st !== "applied" && st !== "rejected";
    });
  }

  function openApprovalPanel() {
    if (!activeTask) {
      toast("No hay operaciones");
      return;
    }
    const pending = pendingOps();
    if (!pending.length) {
      toast("No quedan cambios pendientes");
      closeApprovalPanel();
      return;
    }
    const list = $("#approval-list");
    list.innerHTML = "";
    pending.forEach((op) => {
      const existing = findByPath(op.path);
      const before = existing ? existing.content || "" : "";
      const item = document.createElement("div");
      item.className = "approval-item";
      item.dataset.opid = op.opId;

      let body = "";
      if (op.type === "delete") {
        body = '<div class="diff-line del">Se eliminará este archivo</div>';
      } else if (op.type === "rename") {
        body =
          '<div class="diff-line ctx">' +
          escapeHtml(op.path) +
          " → " +
          escapeHtml(op.newPath || "") +
          "</div>";
      } else {
        body = buildDiffHtml(before, op.content);
      }

      item.innerHTML =
        '<div class="approval-item-head">' +
        '<div><div class="op-type">' +
        escapeHtml(op.type) +
        '</div><div class="path">' +
        escapeHtml(op.path) +
        (op.newPath ? " → " + escapeHtml(op.newPath) : "") +
        "</div></div>" +
        '<div class="approval-item-actions">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-rej="' +
        op.opId +
        '">Rechazar</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-ok="' +
        op.opId +
        '">Aprobar</button>' +
        "</div></div>" +
        '<div class="diff-view">' +
        body +
        "</div>";
      list.appendChild(item);
    });

    list.onclick = (e) => {
      const ok = e.target.getAttribute("data-ok");
      const rej = e.target.getAttribute("data-rej");
      if (ok) {
        e.stopPropagation();
        approveOneOp(ok);
      }
      if (rej) {
        e.stopPropagation();
        rejectOneOp(rej);
      }
    };

    $("#approval-modal").hidden = false;
  }

  function closeApprovalPanel() {
    $("#approval-modal").hidden = true;
  }

  function checkOpConflict(op) {
    if (op.type === "modify" || op.type === "delete") {
      const node = findByPath(op.path);
      if (node && op.baseHash && simpleHash(node.content || "") !== op.baseHash) {
        return true;
      }
    }
    return false;
  }

  function approveOneOp(opId) {
    if (!activeTask) return;
    const op = activeTask.operations.find((o) => o.opId === opId);
    if (!op) return;
    if (activeTask.opState[opId] === "applied") return;

    if (checkOpConflict(op)) {
      toast("Conflicto en " + op.path + ": el archivo cambió. Regenera la tarea.");
      return;
    }

    pushUndo("Antes de aprobar " + op.path);
    setProgressStage("applying");
    activeTask.status = "applying";
    applyOneOp(op);
    activeTask.opState[opId] = "applied";
    saveProject();
    renderTree();
    if (project.activeFileId && project.nodes[project.activeFileId]) {
      openFile(project.activeFileId);
    }
    saveTask();
    toast("Aprobado: " + op.path);

    const left = pendingOps();
    if (!left.length) {
      activeTask.status = "completed";
      setProgressStage("done");
      updateProgressUI();
      saveTask();
      closeApprovalPanel();
      appendChat(
        "assistant",
        "Todos los cambios pendientes fueron aplicados. Puedes deshacer con Ctrl+Z o el botón del árbol."
      );
    } else {
      activeTask.status = "awaiting_approval";
      setProgressStage("awaiting_approval");
      updateProgressUI();
      saveTask();
      openApprovalPanel(); // refrescar lista sin el aprobado
    }
  }

  function rejectOneOp(opId) {
    if (!activeTask) return;
    const op = activeTask.operations.find((o) => o.opId === opId);
    if (!op) return;
    activeTask.opState[opId] = "rejected";
    saveTask();
    toast("Rechazado: " + op.path);

    const left = pendingOps();
    if (!left.length) {
      activeTask.status = "completed";
      setProgressStage("done");
      updateProgressUI();
      saveTask();
      closeApprovalPanel();
      appendChat("assistant", "No quedan cambios pendientes (todos rechazados o aplicados).");
    } else {
      openApprovalPanel();
      updateProgressUI();
    }
  }

  function applyApprovedOps(all) {
    if (!activeTask) return;
    const ops = pendingOps();
    if (!ops.length) {
      toast("No hay operaciones pendientes");
      return;
    }

    if (all) {
      if (!confirm("¿Aplicar los " + ops.length + " cambio(s) pendiente(s)?")) return;
    }

    for (const op of ops) {
      if (checkOpConflict(op)) {
        toast("Conflicto en " + op.path + ": el archivo cambió. Regenera la tarea.");
        activeTask.status = "interrupted";
        activeTask.interruptReason = "conflict:" + op.path;
        updateProgressUI();
        saveTask();
        return;
      }
    }

    pushUndo(activeTask.summary || activeTask.instruction || "Aplicar cambios IA");
    activeTask.status = "applying";
    setProgressStage("applying");
    updateProgressUI();

    ops.forEach((op) => {
      applyOneOp(op);
      activeTask.opState[op.opId] = "applied";
    });

    saveProject();
    renderTree();
    if (project.activeFileId && project.nodes[project.activeFileId]) {
      openFile(project.activeFileId);
    }

    activeTask.status = "completed";
    setProgressStage("done");
    updateProgressUI();
    saveTask();
    closeApprovalPanel();
    let extra = "";
    if (activeTask.phaseMode && nextPhase(activeTask.phase) !== "done") {
      extra =
        "\nFase " +
        phaseLabel(activeTask.phase) +
        " aplicada. Puedes pulsar «Siguiente fase» para " +
        phaseLabel(nextPhase(activeTask.phase)) +
        ".";
    }
    appendChat(
      "assistant",
      "Cambios aplicados (" + ops.length + "). Deshacer: Ctrl+Z o el botón del árbol." + extra
    );
    toast("Cambios aplicados");
  }

  function applyOneOp(op) {
    if (op.type === "create" || op.type === "modify") {
      let node = findByPath(op.path);
      if (node) {
        node.content = op.content || "";
        return;
      }
      const parts = op.path.split("/");
      const name = parts.pop();
      const dir = parts.join("/");
      const parentId = dir ? ensureFolderPath(dir) : null;
      const id = uid();
      project.nodes[id] = {
        id,
        name,
        type: "file",
        parentId,
        content: op.content || ""
      };
      if (parentId && project.nodes[parentId]) {
        project.nodes[parentId].children = project.nodes[parentId].children || [];
        project.nodes[parentId].children.push(id);
      } else project.rootIds.push(id);
    } else if (op.type === "delete") {
      const node = findByPath(op.path);
      if (node) {
        // delete without confirm (already approved)
        const id = node.id;
        function wipe(nid) {
          const n = project.nodes[nid];
          if (!n) return;
          if (n.children) n.children.forEach(wipe);
          delete project.nodes[nid];
          project.openTabs = project.openTabs.filter((t) => t !== nid);
        }
        wipe(id);
        if (node.parentId && project.nodes[node.parentId]) {
          project.nodes[node.parentId].children = project.nodes[
            node.parentId
          ].children.filter((c) => c !== id);
        } else project.rootIds = project.rootIds.filter((r) => r !== id);
      }
    } else if (op.type === "rename" && op.newPath) {
      const node = findByPath(op.path);
      if (!node) return;
      const parts = op.newPath.split("/");
      const newName = parts.pop();
      const dir = parts.join("/");
      // simple rename within same parent if only name changes
      if (!dir || pathOf(node.parentId || "") === dir || (!node.parentId && !dir)) {
        node.name = newName;
      } else {
        // move: recreate
        const content = node.content;
        const id = node.id;
        function wipe(nid) {
          const n = project.nodes[nid];
          if (!n) return;
          if (n.children) n.children.forEach(wipe);
          delete project.nodes[nid];
        }
        const parentOld = node.parentId;
        wipe(id);
        if (parentOld && project.nodes[parentOld]) {
          project.nodes[parentOld].children = project.nodes[parentOld].children.filter(
            (c) => c !== id
          );
        } else project.rootIds = project.rootIds.filter((r) => r !== id);
        const parentId = dir ? ensureFolderPath(dir) : null;
        const nid = uid();
        project.nodes[nid] = {
          id: nid,
          name: newName,
          type: "file",
          parentId,
          content
        };
        if (parentId && project.nodes[parentId]) {
          project.nodes[parentId].children = project.nodes[parentId].children || [];
          project.nodes[parentId].children.push(nid);
        } else project.rootIds.push(nid);
      }
    }
  }

  // ─── Chat / IA ────────────────────────────────────────────
  async function callOpenRouter(messages, apiKey, model) {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "HTTP-Referer": location.origin,
        "X-Title": "Proteo"
      },
      body: JSON.stringify({
        model: model || DEFAULT_MODEL,
        messages,
        temperature: 0.35,
        max_tokens: 4000
      })
    });
    if (!res.ok) {
      const err = await res.text();
      throw new Error("OpenRouter " + res.status + " " + err.slice(0, 160));
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error("Respuesta vacía");
    return content;
  }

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
      generationConfig: { temperature: 0.35, maxOutputTokens: 8192 }
    };
    if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const err = await res.text();
      const e = new Error("Google AI " + res.status + " " + err.slice(0, 160));
      e.status = res.status;
      e.body = err;
      throw e;
    }
    const data = await res.json();
    const content =
      (data?.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();
    if (!content) throw new Error("Respuesta vacía de Gemini");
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
        if (busy && i < queue.length - 1) continue;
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
    if (!base) throw new Error("Falta URL custom");
    if (!/\/chat\/completions$/i.test(base)) base += "/chat/completions";
    const res = await fetch(base, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: model || "default",
        messages,
        temperature: 0.35,
        max_tokens: 4000
      })
    });
    if (!res.ok) {
      const err = await res.text();
      const e = new Error("Custom " + res.status);
      e.status = res.status;
      e.body = err;
      throw e;
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error("Respuesta vacía");
    return content;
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

  async function callWithCascade(messages, settings) {
    const order = [];
    const p = settings.provider || "auto";
    if (p === "google") order.push("google");
    else if (p === "openrouter") order.push("openrouter");
    else if (p === "custom") order.push("custom");
    else if (p === "free") order.push("free");
    else {
      if (settings.googleKey) order.push("google");
      if (settings.openrouterKey) order.push("openrouter");
      if (settings.customKey && settings.customBase) order.push("custom");
      order.push("free");
    }
    let lastErr = null;
    for (const prov of order) {
      try {
        if (prov === "google") {
          return await callGoogleAIWithFallback(
            messages,
            settings.googleKey,
            settings.googleModel
          );
        }
        if (prov === "openrouter") {
          return await callOpenRouter(
            messages,
            settings.openrouterKey,
            settings.openrouterModel
          );
        }
        if (prov === "custom") {
          return await callCustomAPI(
            messages,
            settings.customKey,
            settings.customModel,
            settings.customBase
          );
        }
        if (prov === "free") return await callFreeProxy(messages);
      } catch (err) {
        lastErr = err;
        if (p === "auto" && order.indexOf(prov) < order.length - 1) {
          console.log("Proteo cascade", prov, "→ next");
          continue;
        }
        if (isBusyError(err) && order.indexOf(prov) < order.length - 1) continue;
        throw err;
      }
    }
    throw lastErr || new Error("Sin proveedor");
  }

  async function callByok(messages, apiKey, model) {
    if (effectiveProvider(apiKey, model) === "google") {
      return callGoogleAIWithFallback(messages, apiKey, model);
    }
    return callOpenRouter(messages, apiKey, resolveByokModel(apiKey, model));
  }

  async function callFreeProxy(messages) {
    const res = await fetch(WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages })
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      throw new Error("Proxy: respuesta no JSON (" + res.status + ")");
    }
    if (!res.ok || data.ok === false) {
      throw new Error((data && (data.error || data.message)) || ("Proxy HTTP " + res.status));
    }
    const reply =
      (data.reply && String(data.reply).trim()) ||
      (data.content && String(data.content).trim()) ||
      (data.choices?.[0]?.message?.content && String(data.choices[0].message.content).trim()) ||
      "";
    if (!reply) throw new Error("Proxy: respuesta vacía");
    return reply;
  }

  function looksLikeAgentPayload(text) {
    const s = String(text || "");
    return /"operations"\s*:|"taskSummary"\s*:|"plan"\s*:/.test(s) && s.indexOf("{") >= 0;
  }

  function appendChat(role, text, opts) {
    opts = opts || {};
    const box = $("#chat-messages");
    const div = document.createElement("div");
    div.className = "chat-msg " + role;

    const raw = String(text || "");
    // payload técnico → resumen + acordeón
    if (role === "assistant" && (opts.payload || looksLikeAgentPayload(raw))) {
      const summary =
        opts.summary ||
        "Respuesta técnica del agente (JSON de operaciones). Usa el panel de cambios para revisar.";
      div.innerHTML =
        '<div class="chat-summary">' +
        escapeHtml(summary).replace(/\n/g, "<br>") +
        "</div>" +
        '<details class="tech-payload"><summary>Ver detalle técnico</summary><pre><code>' +
        escapeHtml(raw.slice(0, 12000)) +
        "</code></pre></details>";
    } else {
      let html = escapeHtml(raw);
      html = html.replace(/```[\w]*\n?([\s\S]*?)```/g, (_, code) => {
        return "<pre><code>" + escapeHtml(code.trim()) + "</code></pre>";
      });
      html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
      html = html.replace(/\n/g, "<br>");
      div.innerHTML = html;
    }
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  function buildAgentMessages(instruction, isContinue) {
    const ctx = buildProjectContext();
    const rules = loadProjectRules();
    let system = AGENT_SYSTEM;
    if (rules) {
      system +=
        "\n\nReglas del proyecto (" +
        rules.path +
        ") ya van en el contexto. Cúmplelas.";
    }
    const msgs = [{ role: "system", content: system }];

    const phase = (activeTask && activeTask.phase) || (phaseMode ? "plan" : "single");

    if (isContinue && activeTask && activeTask.status === "interrupted") {
      const done = (activeTask.operations || [])
        .map((o) => o.path + " (" + o.type + ")")
        .join(", ");
      msgs.push({
        role: "user",
        content:
          "Contexto del proyecto:\n" +
          ctx +
          "\n\nTarea original:\n" +
          activeTask.instruction +
          "\n\nFase: " +
          phaseLabel(activeTask.phase) +
          "\n\nYa generaste operaciones para: " +
          (done || "(ninguna)") +
          "\nContinúa SOLO con lo pendiente" +
          (activeTask.continueFrom ? " desde " + activeTask.continueFrom : "") +
          ". No regeneres archivos ya listados. Responde con el JSON de operaciones restantes."
      });
    } else if (isContinue && activeTask && activeTask.phaseMode) {
      // avanzar de fase
      msgs.push({
        role: "user",
        content:
          "Contexto del proyecto:\n" +
          ctx +
          "\n\n" +
          phasePromptExtra(activeTask.phase, activeTask.instruction)
      });
    } else {
      const userBody =
        phase === "single"
          ? instruction + "\n\nDevuelve el JSON con plan y operations."
          : phasePromptExtra(phase, instruction);
      msgs.push({
        role: "user",
        content: "Contexto del proyecto:\n" + ctx + "\n\n" + userBody
      });
    }
    return msgs;
  }

  async function runAgent(instruction, isContinue) {
    if (chatBusy) return;
    if (!isContinue) {
      if (agentMode === "manual" && manualSelected.size === 0) {
        toast("Modo manual: marca al menos un archivo en el árbol");
        return;
      }
      // atajo local: preguntar por snapshots
      if (/deshacer|snapshot|historial|recuperar cambios|ctrl\+z/i.test(instruction || "")) {
        appendChat("user", instruction);
        appendChat("assistant", recentSnapshotsSummary());
        return;
      }
      activeTask = newTask(instruction);
      activeTask.status = "generating";
      setProgressStage("sending");
      updateProgressUI();
      saveTask();
      appendChat("user", instruction);
    } else {
      if (!activeTask) return;
      activeTask.status = "generating";
      activeTask.continueCount += 1;
      setProgressStage("sending");
      updateProgressUI();
      saveTask();
      appendChat("user", "Continuar tarea");
    }

    setBusy(true, "Generando…");
    setProgressStage("waiting");

    const settings = loadNeptunoSettings();
    const messages = buildAgentMessages(instruction, isContinue);

    try {
      let reply;
      reply = await callWithCascade(messages, settings);

      setProgressStage("parsing");
      updateProgressUI();

      const parsed = parseAgentResponse(reply);
      const phase = activeTask.phase || "single";
      const isPlanOnly =
        phase === "plan" &&
        parsed &&
        (parsed.plan.length || parsed.summary) &&
        !(parsed.operations && parsed.operations.length);

      if (!parsed || (!parsed.operations.length && !isPlanOnly && !parsed.plan.length)) {
        activeTask.status = "failed";
        activeTask.partialRaw = reply;
        setProgressStage("failed");
        updateProgressUI();
        saveTask();
        appendChat(
          "assistant",
          "No pude extraer un plan u operaciones válidas. Prueba reformular o un modelo más capaz.",
          { payload: true, summary: "Sin estructura válida. Detalle técnico abajo." }
        );
        if (reply && reply.length > 40) {
          const last = $("#chat-messages").lastElementChild;
          if (last) {
            last.innerHTML +=
              '<details class="tech-payload"><summary>Ver respuesta cruda</summary><pre><code>' +
              escapeHtml(reply.slice(0, 12000)) +
              "</code></pre></details>";
          }
        }
        return;
      }

      if (parsed.summary) activeTask.summary = parsed.summary;
      if (parsed.plan.length) activeTask.plan = parsed.plan;

      (parsed.operations || []).forEach((op) => {
        const exists = activeTask.operations.find(
          (o) => o.path === op.path && o.type === op.type && o.content
        );
        if (!exists) {
          activeTask.operations.push(op);
          activeTask.opState[op.opId] = "pending";
        }
      });

      if (isPlanOnly || (phase === "plan" && !pendingOps().length)) {
        activeTask.status = "phase_plan_done";
        setProgressStage("awaiting_approval");
        updateProgressUI();
        saveTask();
        const planText = (activeTask.plan || [])
          .map((p) => "- " + p.path + " (" + p.action + ")" + (p.note ? ": " + p.note : ""))
          .join("\n");
        appendChat(
          "assistant",
          (parsed.summary ? parsed.summary + "\n\n" : "") +
            "Fase Plan lista.\n" +
            (planText || "(sin pasos listados)") +
            "\n\nPulsa «Siguiente fase» para generar la Base (código)."
        );
      } else if (parsed.status === "partial") {
        activeTask.status = "interrupted";
        activeTask.continueFrom = parsed.continueFrom;
        activeTask.interruptReason = "partial";
        setProgressStage("parsing");
        updateProgressUI();
        saveTask();
        appendChat(
          "assistant",
          (parsed.parseWarning ? parsed.parseWarning + "\n" : "") +
            "Respuesta parcial (" +
            activeTask.operations.length +
            " ops). Pulsa Continuar para el resto."
        );
      } else {
        activeTask.status = "awaiting_approval";
        setProgressStage("awaiting_approval");
        updateProgressUI();
        saveTask();
        const paths = activeTask.operations.map((o) => o.path).join(", ");
        appendChat(
          "assistant",
          (parsed.parseWarning ? parsed.parseWarning + "\n" : "") +
            (parsed.summary ? parsed.summary + "\n" : "") +
            "Fase " +
            phaseLabel(phase) +
            ": " +
            activeTask.operations.length +
            " operación(es)" +
            (paths ? " — " + paths : "") +
            ". Revisa y aprueba los cambios."
        );
        openApprovalPanel();
      }
    } catch (err) {
      const msg = String(err.message || err);
      const friendly = /429|Rate limit|cuota|agot|403|limit exceeded/i.test(msg)
        ? "Límite de API. Revisa tu clave en Ajustes de Neptuno o intenta más tarde."
        : /503|saturad|high demand|UNAVAILABLE/i.test(msg)
          ? "El modelo está saturado. Espera un momento o cambia de proveedor (Auto / OpenRouter)."
          : "No pude completar la petición: " + msg.slice(0, 160);
      if (activeTask) {
        activeTask.status = "failed";
        setProgressStage("failed");
        updateProgressUI();
        saveTask();
      }
      appendChat("assistant", friendly);
    } finally {
      setBusy(false);
    }
  }

  async function sendChat(text) {
    const t = (text || "").trim();
    if (!t) return;
    $("#chat-input").value = "";
    if (t.toLowerCase() === "/continue" || t.toLowerCase() === "continuar") {
      if (activeTask && activeTask.status === "interrupted") {
        await runAgent(activeTask.instruction, true);
      } else toast("No hay tarea interrumpida");
      return;
    }
    await runAgent(t, false);
  }

  function updateChatStatus(busy) {
    const s = loadNeptunoSettings();
    const sel = $("#proteo-provider");
    if (sel) sel.value = s.provider || "free";
    if (busy) {
      $("#chat-status").textContent = "Generando…";
      return;
    }
    const labels = {
      auto: "Auto · cascada",
      google: "Gemini · " + (s.googleModel || DEFAULT_MODEL_GOOGLE),
      openrouter: "OpenRouter · " + (s.openrouterModel || DEFAULT_MODEL),
      custom: "Custom · " + (s.customModel || "API"),
      free: "Neptuno Free"
    };
    $("#chat-status").textContent = labels[s.provider] || labels.free;
  }

  function setAgentMode(mode) {
    agentMode = mode === "manual" ? "manual" : "autonomous";
    $("#mode-auto").classList.toggle("active", agentMode === "autonomous");
    $("#mode-manual").classList.toggle("active", agentMode === "manual");
    $("#workspace").classList.toggle("manual-mode", agentMode === "manual");
    renderTree();
  }

  function setPhaseMode(on) {
    phaseMode = !!on;
    const btn = $("#mode-phases");
    if (btn) {
      btn.classList.toggle("active", phaseMode);
      btn.setAttribute("aria-pressed", phaseMode ? "true" : "false");
    }
    try {
      localStorage.setItem("proteo_phase_mode", phaseMode ? "1" : "0");
    } catch (_) {}
    toast(phaseMode ? "Modo por fases: Plan → Base → Pulir" : "Modo de una sola pasada");
  }

  // ─── Modal / ctx ──────────────────────────────────────────
  let modalResolve = null;
  function promptModal(title, desc, initial) {
    return new Promise((resolve) => {
      modalResolve = resolve;
      $("#modal-title").textContent = title;
      $("#modal-desc").textContent = desc || "";
      $("#modal-input").value = initial || "";
      $("#modal-bg").classList.add("open");
      setTimeout(() => $("#modal-input").focus(), 50);
    });
  }
  function closeModal(val) {
    $("#modal-bg").classList.remove("open");
    if (modalResolve) {
      modalResolve(val);
      modalResolve = null;
    }
  }

  function openCtx(x, y, id) {
    ctxTargetId = id;
    const menu = $("#ctx-menu");
    menu.classList.add("open");
    menu.style.left = Math.min(x, window.innerWidth - 200) + "px";
    menu.style.top = Math.min(y, window.innerHeight - 200) + "px";
  }
  function closeCtx() {
    $("#ctx-menu").classList.remove("open");
    ctxTargetId = null;
  }
  function parentForNew() {
    if (!ctxTargetId) return null;
    const n = project.nodes[ctxTargetId];
    if (!n) return null;
    return n.type === "folder" ? n.id : n.parentId;
  }

  // ─── Events ───────────────────────────────────────────────
  function bind() {
    $("#btn-new-file").addEventListener("click", async () => {
      const name = await promptModal("Nuevo archivo", "Nombre con extensión", "nuevo.html");
      if (!name) return;
      createFile(parentForNew(), name, "");
    });
    $("#btn-new-folder").addEventListener("click", async () => {
      const name = await promptModal("Nueva carpeta", "Nombre", "carpeta");
      if (!name) return;
      createFolder(parentForNew(), name);
    });
    $("#btn-template").addEventListener("click", () => createTemplate(parentForNew(), "hello"));
    const btnEmpty = $("#btn-template-empty");
    if (btnEmpty) btnEmpty.addEventListener("click", () => createTemplate(parentForNew(), "empty"));
    $("#btn-export-project").addEventListener("click", exportProject);
    const btnImport = $("#btn-import-local");
    const inputImport = $("#input-import-local");
    if (btnImport && inputImport) {
      btnImport.addEventListener("click", () => inputImport.click());
      inputImport.addEventListener("change", async () => {
        const files = inputImport.files;
        await importLocalFiles(files, parentForNew());
        inputImport.value = "";
      });
    }
    const btnToggleFiles = $("#btn-toggle-files");
    if (btnToggleFiles) {
      btnToggleFiles.addEventListener("click", () => {
        $("#workspace").classList.toggle("files-collapsed");
      });
    }
    // drag & drop sobre el árbol
    const treeEl = $("#file-tree");
    if (treeEl) {
      treeEl.addEventListener("dragover", (e) => {
        e.preventDefault();
        treeEl.classList.add("drag-over");
      });
      treeEl.addEventListener("dragleave", () => treeEl.classList.remove("drag-over"));
      treeEl.addEventListener("drop", async (e) => {
        e.preventDefault();
        treeEl.classList.remove("drag-over");
        const dt = e.dataTransfer;
        if (!dt || !dt.files || !dt.files.length) return;
        await importLocalFiles(dt.files, parentForNew());
      });
    }
    $("#btn-undo-task").addEventListener("click", undoLastTask);
    $("#btn-copy-file").addEventListener("click", copyCurrentFile);
    $("#btn-download-file").addEventListener("click", downloadCurrentFile);
    $("#btn-preview").addEventListener("click", openPreviewModal);
    $("#btn-preview-refresh").addEventListener("click", refreshPreview);
    $("#btn-preview-close").addEventListener("click", closePreviewModal);
    const btnExp = $("#btn-preview-expand");
    if (btnExp) btnExp.addEventListener("click", togglePreviewExpand);
    const btnExt = $("#btn-preview-external");
    if (btnExt) btnExt.addEventListener("click", openPreviewExternal);
    $("#preview-modal").addEventListener("click", (e) => {
      if (e.target === $("#preview-modal")) closePreviewModal();
    });
    window.addEventListener("message", (e) => {
      // Solo se aceptan avisos de la propia vista previa.
      if (e.source !== $("#preview").contentWindow) return;
      const d = e.data;
      if (!d || d.source !== "proteo-preview") return;
      if (d.type === "error") logPreviewError(d.message || "Error en preview");
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closePreviewModal();
        closeApprovalPanel();
      }
    });

    $("#btn-review").addEventListener("click", () => {
      // auditoría ligera bajo demanda
      const prevPhase = phaseMode;
      // forzar una pasada de review sin activar todo el pipeline
      sendChat(
        "FASE REVISAR. Auditoría ligera del archivo activo y relacionados: etiquetas, enlaces a CSS/JS, errores obvios. Solo parches en operations JSON con content completo."
      );
    });

    $("#btn-toggle-chat").addEventListener("click", () => {
      $("#workspace").classList.toggle("chat-collapsed");
    });
    $("#btn-clear-chat").addEventListener("click", () => {
      $("#chat-messages").innerHTML = "";
    });
    $("#btn-send-chat").addEventListener("click", () => sendChat($("#chat-input").value));
    $("#chat-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendChat($("#chat-input").value);
      }
    });

    $("#mode-auto").addEventListener("click", () => setAgentMode("autonomous"));
    $("#mode-manual").addEventListener("click", () => setAgentMode("manual"));
    const modePhases = $("#mode-phases");
    if (modePhases) {
      modePhases.addEventListener("click", () => setPhaseMode(!phaseMode));
    }

    $("#btn-continue-task").addEventListener("click", () => {
      if (!activeTask) {
        toast("No hay tarea activa");
        return;
      }
      if (activeTask.status === "interrupted") {
        runAgent(activeTask.instruction, true);
        return;
      }
      // avanzar fase (plan → base → pulir)
      const phased =
        activeTask.phaseMode ||
        activeTask.phase === "plan" ||
        activeTask.phase === "base" ||
        activeTask.phase === "polish" ||
        activeTask.status === "phase_plan_done";
      if (phased) {
        const current =
          activeTask.status === "phase_plan_done" ? "plan" : activeTask.phase || "plan";
        const nxt = nextPhase(current);
        if (nxt === "done") {
          toast("No hay más fases");
          return;
        }
        activeTask.phaseMode = true;
        activeTask.phase = nxt;
        activeTask.operations = [];
        activeTask.opState = {};
        activeTask.plan = activeTask.plan || [];
        activeTask.status = "generating";
        activeTask.continueFrom = null;
        activeTask.interruptReason = null;
        saveTask();
        updateProgressUI();
        appendChat("assistant", "Iniciando fase " + phaseLabel(nxt) + "…");
        runAgent(activeTask.instruction, true);
        return;
      }
      toast("Nada que continuar");
    });
    $("#btn-review-ops").addEventListener("click", openApprovalPanel);
    $("#btn-cancel-task").addEventListener("click", () => {
      if (!activeTask) return;
      activeTask.status = "cancelled";
      updateProgressUI();
      saveTask();
      activeTask = null;
      saveTask();
      $("#progress-panel").hidden = true;
      toast("Tarea cancelada");
    });

    $("#btn-approval-close").addEventListener("click", closeApprovalPanel);
    $("#btn-approve-all").addEventListener("click", () => applyApprovedOps(true));
    $("#btn-reject-all").addEventListener("click", () => {
      if (!activeTask) return;
      activeTask.operations.forEach((op) => {
        activeTask.opState[op.opId] = "rejected";
      });
      activeTask.status = "cancelled";
      updateProgressUI();
      saveTask();
      closeApprovalPanel();
      toast("Cambios rechazados");
    });

    $("#btn-theme").addEventListener("click", () => {
      const cur =
        document.documentElement.getAttribute("data-theme") === "light"
          ? "light"
          : "dark";
      const next = cur === "light" ? "dark" : "light";
      applyTheme(next);
      try {
        const s = JSON.parse(localStorage.getItem(NEPTUNO_SETTINGS_KEY) || "{}");
        s.theme = next;
        localStorage.setItem(NEPTUNO_SETTINGS_KEY, JSON.stringify(s));
      } catch (_) {}
    });

    $("#modal-cancel").addEventListener("click", () => closeModal(null));
    $("#modal-ok").addEventListener("click", () => closeModal($("#modal-input").value));
    $("#modal-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") closeModal($("#modal-input").value);
      if (e.key === "Escape") closeModal(null);
    });
    $("#modal-bg").addEventListener("click", (e) => {
      if (e.target === $("#modal-bg")) closeModal(null);
    });

    document.addEventListener("click", closeCtx);
    $("#ctx-menu").addEventListener("click", async (e) => {
      const action = e.target.dataset && e.target.dataset.action;
      if (!action) return;
      e.stopPropagation();
      const target = ctxTargetId;
      const parent =
        target && project.nodes[target]
          ? project.nodes[target].type === "folder"
            ? target
            : project.nodes[target].parentId
          : null;
      closeCtx();
      if (action === "new-file") {
        const name = await promptModal("Nuevo archivo", "", "nuevo.html");
        if (name) createFile(parent, name, "");
      } else if (action === "new-folder") {
        const name = await promptModal("Nueva carpeta", "", "carpeta");
        if (name) createFolder(parent, name);
      } else if (action === "template") createTemplate(parent, "hello");
      else if (action === "template-empty") createTemplate(parent, "empty");
      else if (action === "rename" && target) {
        const n = project.nodes[target];
        const name = await promptModal("Renombrar", "", n ? n.name : "");
        if (name) renameNode(target, name);
      } else if (action === "delete" && target) deleteNode(target);
    });
  }

  function init() {
    const settings = loadNeptunoSettings();
    applyTheme(settings.theme);
    loadProject();
    loadTask();
    loadStacks();
    try {
      phaseMode = localStorage.getItem("proteo_phase_mode") === "1";
    } catch (_) {
      phaseMode = false;
    }
    bind();
    setAgentMode("autonomous");
    const mp = $("#mode-phases");
    if (mp) mp.classList.toggle("active", phaseMode);
    renderTree();
    renderTabs();
    updateChatStatus(false);
    updateUndoRedoUI();
    ensureCM();
    if (project.activeFileId && project.nodes[project.activeFileId]) {
      openFile(project.activeFileId);
    } else {
      const first = Object.values(project.nodes).find((n) => n.type === "file");
      if (first) openFile(first.id);
    }
    if (
      activeTask &&
      ["interrupted", "awaiting_approval", "generating"].includes(activeTask.status)
    ) {
      updateProgressUI();
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
