/* Tipos de proyecto que ofrece Proteo: archivos iniciales y reglas para la IA. */
window.PROYECTOS = (() => {
  "use strict";

  const page = (title, body) => `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
${body}
  <script src="app.js"></script>
</body>
</html>
`;
  const BASE = `* { box-sizing: border-box; margin: 0; }
body { font-family: system-ui, sans-serif; background: #0b1220; color: #e2e8f0; min-height: 100vh; }
`;
  const COMMON = [
    "Español claro. HTML, CSS y JavaScript sin dependencias externas, salvo que se pidan.",
    "Usa solo index.html, styles.css y app.js en esta carpeta.",
    "Debe funcionar en teléfono y en PC.",
    "El usuario puede no saber programar: explica los cambios en palabras sencillas."
  ];

  const TYPES = {
    web: {
      name: "Página web",
      text: "Para un negocio, portafolio o evento",
      rules: ["Secciones claras: inicio, contenido y contacto.", "HTML semántico y diseño cuidado."],
      files: (t) => ({
        "index.html": page(t, `  <main>\n    <h1>${t}</h1>\n    <p>Pídele a Proteo lo que quieres en esta página.</p>\n  </main>`),
        "styles.css": BASE + "main { min-height: 100vh; display: grid; place-content: center; text-align: center; gap: 12px; padding: 24px; }\n",
        "app.js": "// Aquí va la interacción de la página.\n"
      })
    },
    dashboard: {
      name: "Panel o dashboard",
      text: "Herramienta para ver y organizar datos",
      rules: ["Menú, tarjetas de resumen y tablas o listas.", "Guarda los datos con localStorage.", "Usa datos de ejemplo y dilo en pantalla."],
      files: (t) => ({
        "index.html": page(t, `  <header><h1>${t}</h1></header>\n  <main class="cards">\n    <article><span>Ejemplo</span><strong id="total">0</strong></article>\n  </main>`),
        "styles.css": BASE + "header, main { padding: 20px; }\n.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }\narticle { background: #121c2e; border-radius: 12px; padding: 16px; display: grid; gap: 6px; }\n",
        "app.js": "document.getElementById(\"total\").textContent = 24;\n"
      })
    },
    juego: {
      name: "Videojuego",
      text: "Un juego que se juega en el navegador",
      rules: ["Dibuja con <canvas> y requestAnimationFrame.", "Controles de teclado y táctiles.", "Incluye puntuación, instrucciones y reinicio."],
      files: (t) => ({
        "index.html": page(t, `  <canvas id="juego" width="480" height="320"></canvas>`),
        "styles.css": BASE + "body { display: grid; place-items: center; }\ncanvas { width: min(100%, 720px); background: #121c2e; border-radius: 12px; }\n",
        "app.js": `const ctx = document.getElementById("juego").getContext("2d");\nctx.fillStyle = "#38bdf8";\nctx.font = "24px system-ui";\nctx.textAlign = "center";\nctx.fillText(${JSON.stringify(t)}, 240, 160);\n`
      })
    },
    presentacion: {
      name: "Presentación animada",
      text: "Diapositivas con movimiento",
      rules: ["Una idea por diapositiva, con texto grande y poco.", "Se avanza con flechas, clic o deslizando.", "Transiciones suaves con CSS."],
      files: (t) => ({
        "index.html": page(t, `  <section class="slide active"><h1>${t}</h1></section>\n  <section class="slide"><h2>Segunda diapositiva</h2></section>`),
        "styles.css": BASE + ".slide { position: fixed; inset: 0; display: grid; place-content: center; text-align: center; padding: 24px; opacity: 0; transform: translateY(20px); transition: 0.5s; }\n.slide.active { opacity: 1; transform: none; }\n",
        "app.js": "const slides = document.querySelectorAll(\".slide\");\nlet i = 0;\nfunction go(step) {\n  slides[i].classList.remove(\"active\");\n  i = (i + step + slides.length) % slides.length;\n  slides[i].classList.add(\"active\");\n}\naddEventListener(\"click\", () => go(1));\naddEventListener(\"keydown\", (e) => {\n  if (e.key === \"ArrowRight\") go(1);\n  if (e.key === \"ArrowLeft\") go(-1);\n});\n"
      })
    }
  };

  function build(type, title, idea) {
    const t = TYPES[type];
    const safe = title.replace(/[<>&"]/g, "");
    const rules = [
      "# " + safe, "",
      "Tipo de proyecto: " + t.name + ".",
      idea ? "Idea del usuario: " + idea : "", "",
      "## Reglas",
      ...t.rules.concat(COMMON).map((r) => "- " + r), ""
    ].join("\n");
    return { ...t.files(safe), "PROTEO.md": rules };
  }

  return { TYPES, build };
})();
