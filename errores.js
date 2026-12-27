/* Avisa de errores mientras se escribe en el editor de Proteo. */
window.activarErrores = (cm) => {
  "use strict";
  if (!CodeMirror.optionHandlers.lint) return; // sin conexión al CDN

  // Traducción de los avisos más comunes. El resto se muestra tal cual.
  const TEXT = [
    [/Tag must be paired.*missing: \[ (.+?) \].*/i, "Falta cerrar una etiqueta: $1"],
    [/Tag must be paired, no start tag: \[ (.+?) \]/i, "Etiqueta de cierre sin apertura: $1"],
    [/Duplicate of attribute name \[ (.+?) \].*/i, "Atributo repetido: $1"],
    [/The id value \[ (.+?) \] must be unique.*/i, "El id \"$1\" está repetido"],
    [/^Unexpected (token|keyword).*/i, "Símbolo inesperado: falta o sobra algo aquí"],
    [/^Unterminated (string|template).*/i, "Texto entre comillas sin cerrar"],
    [/^Unterminated comment.*/i, "Comentario sin cerrar"],
    [/^Unterminated regular expression.*/i, "Expresión sin cerrar"],
    [/^Identifier '(.+?)' has already been declared.*/i, "\"$1\" ya estaba declarado"],
    [/Expected RBRACE.*/i, "Falta cerrar una llave }"],
    [/Expected LBRACE.*/i, "Falta abrir una llave {"],
    [/Expected (.+?) at line.*/i, "Se esperaba $1"],
    [/Unexpected (.+?) at line.*/i, "Símbolo inesperado: $1"]
  ];
  const translate = (msg) => {
    const rule = TEXT.find(([re]) => re.test(msg));
    return rule ? msg.replace(rule[0], rule[1]) : msg;
  };

  const note = (line, ch, message) => ({
    from: CodeMirror.Pos(Math.max(0, line), Math.max(0, ch)),
    to: CodeMirror.Pos(Math.max(0, line), Math.max(0, ch) + 1),
    message: translate(message),
    severity: "error"
  });

  function checkJs(code, offset) {
    if (!window.acorn) return [];
    const sourceType = /^\s*(import|export)\s/m.test(code) ? "module" : "script";
    try {
      window.acorn.parse(code, { ecmaVersion: "latest", sourceType });
      return [];
    } catch (e) {
      // Se muestra el primer error de sintaxis; al corregirlo aparece el siguiente.
      if (!e.loc) return [];
      return [note(e.loc.line - 1 + offset, e.loc.column, e.message.replace(/ \(\d+:\d+\)$/, ""))];
    }
  }

  function checkCss(code, offset) {
    if (!window.CSSLint) return [];
    return window.CSSLint.verify(code, { errors: 1 }).messages
      .filter((m) => m.type === "error" && m.line)
      .map((m) => note(m.line - 1 + offset, m.col - 1, m.message));
  }

  function checkHtml(code) {
    if (!window.HTMLHint) return [];
    const found = window.HTMLHint.HTMLHint
      ? window.HTMLHint.HTMLHint.verify(code, rules)
      : window.HTMLHint.verify(code, rules);
    const notes = found.map((m) => note(m.line - 1, m.col - 1, m.message));
    // También se revisa lo que va dentro de <style> y <script>.
    const blocks = /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    let match;
    while ((match = blocks.exec(code))) {
      const [all, tag, attrs, body] = match;
      if (!body.trim() || /type\s*=\s*["'](?!text\/javascript|module)/i.test(attrs)) continue;
      const offset = code.slice(0, match.index + all.indexOf(">") + 1).split("\n").length - 1;
      notes.push(...(tag.toLowerCase() === "style" ? checkCss(body, offset) : checkJs(body, offset)));
    }
    return notes;
  }
  const rules = { "tag-pair": true, "attr-no-duplication": true, "id-unique": true };

  function annotate(code) {
    const mode = cm.getOption("mode");
    let notes = [];
    if (code.trim()) {
      if (mode === "htmlmixed") notes = checkHtml(code);
      else if (mode === "css") notes = checkCss(code, 0);
      else if (mode === "javascript") notes = checkJs(code, 0);
    }
    showCount(notes);
    return notes;
  }

  // Aviso con el número de errores; al tocarlo salta al primero.
  const badge = document.createElement("button");
  badge.type = "button";
  badge.className = "error-badge";
  badge.hidden = true;
  document.getElementById("editor-filename").after(badge);
  function showCount(notes) {
    badge.hidden = !notes.length;
    badge.textContent = notes.length === 1 ? "1 error" : notes.length + " errores";
    if (!notes.length) return;
    const first = notes.slice().sort((a, b) => a.from.line - b.from.line)[0];
    badge.title = "Línea " + (first.from.line + 1) + ": " + first.message;
    badge.onclick = () => {
      cm.focus();
      cm.setCursor(first.from);
      cm.scrollIntoView(first.from, 80);
      // En pantallas táctiles no hay cursor para ver el detalle.
      window.dispatchEvent(new CustomEvent("proteo-aviso", { detail: badge.title }));
    };
  }

  cm.setOption("gutters", ["CodeMirror-lint-markers", "CodeMirror-linenumbers"]);
  cm.setOption("lint", { getAnnotations: annotate, delay: 600 });
};
