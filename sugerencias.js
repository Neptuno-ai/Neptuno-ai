/* Sugerencias al escribir en el editor de Proteo (HTML, CSS y JavaScript). */
window.activarSugerencias = (cm) => {
  "use strict";

  // Etiquetas habituales: se muestran primero, en este orden.
  const COMMON = ["div", "span", "p", "a", "button", "img", "input", "ul", "li", "h1", "h2", "h3",
    "section", "header", "footer", "nav", "main", "form", "label", "script", "style", "link", "meta"];
  const rank = (item) => {
    const i = COMMON.indexOf(String(item.text || item).replace(/^<\/?/, ""));
    return i === -1 ? COMMON.length : i;
  };

  function htmlHint(editor) {
    const result = CodeMirror.hint.html(editor);
    if (result) result.list.sort((a, b) => rank(a) - rank(b));
    return result;
  }

  // Un archivo HTML mezcla lenguajes: se mira cuál hay donde está el cursor.
  function hint(editor) {
    const token = editor.getTokenAt(editor.getCursor());
    const mode = CodeMirror.innerMode(editor.getMode(), token.state).mode.name;
    if (mode === "css") return CodeMirror.hint.css(editor);
    if (mode === "javascript") return CodeMirror.hint.javascript(editor);
    if (mode === "xml") return htmlHint(editor);
    return null;
  }

  const show = () => cm.showHint({ hint, completeSingle: false });

  // Ctrl + Espacio las pide a mano.
  cm.addKeyMap({ "Ctrl-Space": show });
  // Se abren solas al escribir una palabra o empezar una etiqueta.
  cm.on("inputRead", (editor, change) => {
    if (editor.state.completionActive) return;
    const typed = change.text[0];
    if (/^[A-Za-z<\/.-]$/.test(typed)) show();
  });
};
