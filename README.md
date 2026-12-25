# Neptuno

**Un chat rápido, liviano y sin telemetría.**

PWA minimalista con identidad visual propia (tema oscuro mate, Inter + JetBrains Mono).  
Sin login, sin telemetría, historial solo en el navegador.

---

## Características del MVP

- **BYOK (prioridad)**: pegas tu API key de [OpenRouter](https://openrouter.ai) en Ajustes → el front llama directo a OpenRouter. La clave no sale del `localStorage` de ese navegador.
- **Modo Free (respaldo)**: sin clave propia, el front hace POST al proxy `Codigo.gs` (Apps Script), que usa `OPENROUTER_API_KEY` de Script Properties y modelos `:free`.
- Modos de 1 clic: Traducir con tono, Limpiar/Resumir, Explicar simple, Borrador rápido.
- Comandos: `/explain`, `/refactor`, `/sql`, `/regex`, `/commit`.
- Historial local (localStorage) + exportar/importar JSON.
- Feedback anónimo → Supabase REST (solo INSERT, con cola offline).
- Instalable como PWA (manifest + service worker network-first).

---

## Estructura

```
neptuno/
├── index.html
├── style.css          # tokens :root y [data-theme="light"]
├── app.js
├── manifest.json
├── sw.js
├── Codigo.gs          # proxy Free (Apps Script)
├── icons/
│   ├── icon-192.png
│   ├── icon-512.png
│   ├── icon-dark.svg
│   └── icon-light.svg
├── README.md
└── .gitignore
```

---

## Despliegue rápido

### 1. Frontend (estático)

Sube la carpeta a cualquier hosting HTTPS:

- Cloudflare Pages
- GitHub Pages
- Netlify
- Vercel (static)

Asegúrate de que `index.html` sea la raíz y que `sw.js` se sirva con `Service-Worker-Allowed` si hace falta (normalmente no).

### 2. Proxy Free (Apps Script) — opcional pero recomendado

1. [script.google.com](https://script.google.com) → Nuevo proyecto.
2. Pega el contenido de `Codigo.gs`.
3. **Configuración del proyecto → Propiedades del script** → Añadir:
   - Clave: `OPENROUTER_API_KEY`
   - Valor: tu `sk-or-v1-…` (con cuota free o de pago).
4. **Implementar → Nueva implementación → Tipo: Aplicación web**
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquiera**
5. Copia la URL que termina en `/exec`.
6. En `app.js`, reemplaza:

```js
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/REEMPLAZA_TU_DEPLOYMENT_ID/exec";
```

7. Cada cambio en el script → **Administrar implementaciones → Editar → Nueva versión**.

### 3. Feedback (Supabase) — opcional

1. Crea un proyecto en [supabase.com](https://supabase.com).
2. Tabla `feedback` (SQL):

```sql
create table feedback (
  id bigint generated always as identity primary key,
  message text not null,
  user_agent text,
  created_at timestamptz default now(),
  source text
);

-- Solo INSERT público
alter table feedback enable row level security;

create policy "anon insert feedback"
  on feedback for insert
  to anon
  with check (true);
```

3. En `app.js`:

```js
const SUPABASE_URL = "https://xxxx.supabase.co";
const SUPABASE_ANON_KEY = "eyJ...";  // clave anon (pública)
```

Sin estos valores el botón de feedback encola en `localStorage` y no rompe el chat.

---

## Configuración en el navegador (usuario final)

1. Abre la PWA.
2. **Ajustes** (engranaje):
   - Pega tu clave OpenRouter → **BYOK activo**.
   - Elige modelo (ej. `anthropic/claude-3.5-sonnet` o `openrouter/auto`).
   - Tema oscuro / claro.
3. Sin clave → se usa automáticamente **Neptuno Free**.

---

## Identidad visual (resumen)

| Token            | Oscuro (default) | Claro        |
|------------------|------------------|--------------|
| Fondo            | `#0B1220`        | `#F4F7FB`    |
| Superficie       | `#121C2E`        | `#FFFFFF`    |
| Borde            | `#1E2C45`        | `#D8E1ED`    |
| Acento           | `#38BDF8`        | `#0369A1`    |
| Texto            | `#E2E8F0`        | `#0F172A`    |
| Texto secundario | `#94A3B8`        | `#526174`    |

Radios: botones 10px · inputs 12px · tarjetas 14px · modales 18px.  
Tipografía: Inter (UI) · JetBrains Mono (código).  
Isotipo: planeta + anillo a −22° (SVG oficial en `icons/`).

---

## Privacidad

- No hay telemetría ni analytics.
- Historial y clave API solo en el dispositivo del usuario.
- El modo Free envía los mensajes al proxy de Apps Script (que a su vez llama a OpenRouter). No se guarda conversación en el servidor del proxy.
- Feedback es opcional y anónimo.

---

## Criterio de “listo”

- [x] Login no requerido
- [x] BYOK + Free funcionando
- [x] Modos y comandos `/`
- [x] Historial local + export/import
- [x] Feedback con cola offline
- [x] PWA instalable (manifest + SW)
- [x] Tema oscuro/claro según manual

---

## Notas técnicas

- CORS: el front envía `Content-Type: text/plain;charset=utf-8` al Apps Script para evitar preflight.
- Service Worker: **network-first** en `index.html` para no atrapar versiones viejas; no cachea `script.google.com`, OpenRouter ni Supabase.
- Si cambias `sw.js`, sube versión de caché (`neptuno-shell-v2`) y pide al usuario que recargue dos veces o limpie el SW.

---

Neptuno · Manual de identidad visual v1.1 · Diciembre 2026  
*Menos interfaz. Más inteligencia.*
