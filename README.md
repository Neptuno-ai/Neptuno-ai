# Neptuno

**Tu espacio de creación con órbita propia.**

App web ligera (HTML, CSS y JavaScript, sin frameworks) con herramientas potenciadas por IA. Sin registro. Creada por Lenin. En beta.

## Módulos

| Módulo | Para qué | Estado |
|---|---|---|
| Chat | Conversar con varias IA | Funciona |
| Proteo | Programar | Funciona |
| Tritón | Estudiar paso a paso | En construcción (parte 3 de 4) |
| Galatea | Diseñar | Pendiente |

## Archivos

| Archivo | Contenido |
|---|---|
| `index.html`, `style.css`, `app.js` | Chat |
| `proteo.html`, `proteo.css`, `proteo.js` | Editor de código |
| `panel.html`, `panel.css`, `panel.js` | Panel de ajustes y guías |
| `fondo.css` | Fondo de estrellas, compartido |
| `sugerencias.js` | Autocompletado del editor |
| `errores.js` | Aviso de errores en el editor |
| `proyectos.js` | Tipos de proyecto y sus reglas |
| `guia.js` | Bienvenida, recorrido y proyecto nuevo |
| `triton.html`, `triton.css`, `triton.js` | Tritón (plan en `TRITON.md`) |
| `triton-leccion.js`, `triton-math.js`, `triton-grafico.js` | Lecciones, corrección local y gráficos de Tritón |
| `ia.js` | Conexión con las IA (la usan el chat, Proteo y Tritón) |
| `sw.js`, `manifest.json`, `icons/` | App instalable y uso sin conexión |
| `cloudflare-worker.js` | Proxy del modo Free (se pega en Cloudflare) |
| `feedback.gs` | Copia del script que guarda el feedback en Google Sheets |

## Proveedores de IA

- **Free:** pasa por el Worker de Cloudflare con una clave compartida y limitada. Es para probar.
- **Clave propia:** Gemini, OpenRouter u otra API compatible con OpenAI. Se guarda en el navegador y la petición va directa al proveedor.
- **Auto:** prueba Gemini, OpenRouter, Otra API y Free, en ese orden.

## Publicar

- **Web:** subir los archivos a un hosting HTTPS.
- **Worker:** ver `DEPLOY-CLOUDFLARE.md`. Requiere el secreto `OPENROUTER_API_KEY`.
- **Feedback:** pegar `feedback.gs` en Apps Script, implementarlo como aplicación web y poner la URL en `FEEDBACK_URL` (`app.js`).

Nunca subas API keys al repositorio.

## Privacidad

Sin telemetría. El historial y las claves quedan en el navegador. En modo Free los mensajes pasan por el Worker hacia OpenRouter. El feedback guarda solo el texto y la fecha.