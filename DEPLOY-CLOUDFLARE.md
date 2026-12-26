# Neptuno — despliegue Cloudflare Worker (proxy Free)

## Archivos

| Archivo | Uso |
|---------|-----|
| `cloudflare-worker.js` | Código del Worker (pegar en Cloudflare) |
| `app.js` / `proteo.js` | Front ya apunta a `https://neptuno-proxy.neptunodeep26.workers.dev/` |
| `Codigo.gs` | Legado Apps Script (opcional; ya no es necesario) |

## 1. Desplegar el Worker

1. Cloudflare Dashboard → **Workers & Pages** → crea o abre `neptuno-proxy`.
2. **Edit code** → borra el boilerplate → pega **todo** el contenido de `cloudflare-worker.js`.
3. **Save and deploy**.

## 2. Secreto

1. Worker → **Settings** → **Variables and Secrets**.
2. **Add** → **Secret**:
   - Name: `OPENROUTER_API_KEY`
   - Value: `sk-or-v1-...` (tu clave OpenRouter)
3. Entorno **Production** → vuelve a **Deploy** si lo pide.

## 3. URL del proxy

```
https://neptuno-proxy.neptunodeep26.workers.dev/
```

En `app.js` y `proteo.js` está definido como:

```js
const WORKER_URL = "https://neptuno-proxy.neptunodeep26.workers.dev/";
```

Si cambias el nombre del Worker, actualiza esa constante en ambos archivos.

## 4. CORS (orígenes permitidos)

El Worker acepta:

- `https://neptuno-ai.neptunodeep26.workers.dev`
- `https://neptunos.pages.dev`
- `http://localhost:3000`
- `http://127.0.0.1:5500`
- `http://localhost:5500`
- `http://127.0.0.1:3000`

Si publicas el front en otro dominio, añádelo al `ALLOWED_ORIGINS` del Worker y redespliega.

## 5. Pruebas rápidas

```bash
# Salud
curl -sS "https://neptuno-proxy.neptunodeep26.workers.dev/"

# Chat
curl -sS -X POST "https://neptuno-proxy.neptunodeep26.workers.dev/" \
  -H "Content-Type: application/json" \
  -H "Origin: https://neptuno-ai.neptunodeep26.workers.dev" \
  -d '{"messages":[{"role":"user","content":"Di solo: hola"}]}'
```

Respuesta OK:

```json
{ "ok": true, "reply": "...", "used_model": "...", "choices": [ ... ] }
```

Error:

```json
{ "ok": false, "error": "...", "attempts": [ { "model": "...", "status": 429, "detail": "..." } ] }
```

## 6. Front (Neptuno + Proteo)

Sube la carpeta `neptuno/` a tu hosting (Workers Sites, Pages, etc.).

Modos de IA en la app:

| Modo | Ruta |
|------|------|
| **Free** | Front → Worker → OpenRouter (secreto del Worker) |
| **OpenRouter BYOK** | Front → OpenRouter directo (`sk-or-...` en localStorage) |
| **Gemini** | Front → Google AI Studio directo (`AIza...`) |
| **Otra API** | Front → URL compatible OpenAI |
| **Auto** | Cascada: Gemini → OpenRouter → Custom → Free |

## 7. Logs

Worker → **Observability / Logs** → busca:

- `[start]` `[try]` `[ok]` `[fail]` `[exhausted]`
