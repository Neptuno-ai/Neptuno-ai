/**
 * Neptuno Proxy — Cloudflare Worker
 * OpenRouter free models + BYOK + fallback + CORS
 *
 * Deploy:
 * 1. Workers & Pages → neptuno-proxy → Edit code → paste this file
 * 2. Settings → Variables → Secret OPENROUTER_API_KEY = sk-or-v1-...
 * 3. Save and deploy
 * 4. URL: https://neptuno-proxy.neptunodeep26.workers.dev/
 */

const ALLOWED_ORIGINS = new Set([
  "https://neptuno-ai.neptunodeep26.workers.dev",
  "https://neptunos.pages.dev",
  "http://localhost:3000",
  "http://127.0.0.1:5500",
  "http://localhost:5500",
  "http://127.0.0.1:3000",
]);

const FREE_MODELS = [
  "openrouter/free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "nvidia/nemotron-3-nano-30b-a3b:free",
  "google/gemma-3-27b-it:free",
];

const DEFAULT_SYSTEM =
  "Eres Neptuno, un asistente de IA rápido, claro, honesto y directo. " +
  "Responde en español natural, sin emojis ni relleno corporativo. " +
  "Ve al punto y trata al usuario como alguien capaz de crear.";

const MAX_MESSAGES = 24;
const MAX_MSG_CHARS = 12000;
const MAX_TOTAL_CHARS = 48000;
const MODEL_TIMEOUT_MS = 10000;
const MAX_TOKENS = 1536;

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin);

    if (request.method === "OPTIONS") {
      console.log("[cors] preflight", origin);
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method === "GET") {
      return json(
        {
          ok: true,
          service: "neptuno-proxy",
          version: "2.0",
          models: FREE_MODELS,
        },
        200,
        cors
      );
    }

    if (request.method !== "POST") {
      console.log("[reject] method", request.method);
      return json({ error: "Method not allowed" }, 405, cors);
    }

    let body;
    try {
      body = await request.json();
    } catch (err) {
      console.log("[reject] invalid json", String(err));
      return json({ error: "JSON inválido" }, 400, cors);
    }

    const byok = (request.headers.get("X-OpenRouter-Key") || "").trim();
    const apiKey = byok || (env.OPENROUTER_API_KEY || "").trim();
    if (!apiKey) {
      console.log("[reject] missing api key");
      return json(
        {
          error:
            "Falta OPENROUTER_API_KEY en el Worker o header X-OpenRouter-Key",
        },
        500,
        cors
      );
    }

    const messages = sanitizeMessages(body.messages, body.system);
    if (!messages) {
      console.log("[reject] bad messages");
      return json(
        {
          error:
            "messages debe ser un array con al menos un mensaje de usuario",
        },
        400,
        cors
      );
    }

    const models = pickModels(body.model);
    console.log("[start]", {
      origin,
      byok: !!byok,
      models,
      msgCount: messages.length,
    });

    const attempts = [];
    let lastError = null;

    for (const model of models) {
      try {
        console.log("[try]", model);
        const data = await callOpenRouter(apiKey, model, messages, origin);
        const reply =
          data?.choices?.[0]?.message?.content?.trim?.() ||
          (typeof data?.choices?.[0]?.message?.content === "string"
            ? data.choices[0].message.content.trim()
            : "");

        if (!reply) {
          console.log("[empty]", model);
          attempts.push({ model, status: 200, detail: "empty content" });
          lastError = "empty content";
          continue;
        }

        console.log("[ok]", model, "chars", reply.length);
        return json(
          {
            ok: true,
            reply,
            content: reply,
            used_model: model,
            model,
            choices: data.choices,
            usage: data.usage || null,
          },
          200,
          cors
        );
      } catch (err) {
        const status = err.status || 0;
        const detail = String(err.message || err).slice(0, 240);
        console.log("[fail]", model, status, detail);
        attempts.push({ model, status, detail });
        lastError = detail;

        if (status === 401 || status === 403) {
          console.log("[break] auth error");
          break;
        }
        continue;
      }
    }

    console.log("[exhausted]", attempts);
    const friendly = friendlyError(attempts, lastError);
    return json(
      {
        ok: false,
        error: friendly,
        attempts,
      },
      502,
      cors
    );
  },
};

function corsHeaders(origin) {
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : [...ALLOWED_ORIGINS][0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-OpenRouter-Key",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...cors,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function sanitizeMessages(raw, systemOverride) {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const out = [];
  let total = 0;

  const systemText =
    typeof systemOverride === "string" && systemOverride.trim()
      ? systemOverride.trim().slice(0, 4000)
      : DEFAULT_SYSTEM;

  out.push({ role: "system", content: systemText });
  total += systemText.length;

  for (const m of raw) {
    if (!m || typeof m !== "object") continue;
    let role = String(m.role || "user");
    if (role === "system") continue;
    if (role !== "assistant" && role !== "user") role = "user";

    let content = m.content;
    if (typeof content !== "string") {
      try {
        content = JSON.stringify(content);
      } catch {
        content = String(content || "");
      }
    }
    content = content.slice(0, MAX_MSG_CHARS);
    if (!content.trim()) continue;

    if (total + content.length > MAX_TOTAL_CHARS) {
      content = content.slice(0, Math.max(0, MAX_TOTAL_CHARS - total));
      if (!content.trim()) break;
    }

    out.push({ role, content });
    total += content.length;
    if (out.length >= MAX_MESSAGES + 1) break;
  }

  const hasUser = out.some((m) => m.role === "user");
  if (!hasUser) return null;
  return out;
}

function pickModels(preferred) {
  const list = [...FREE_MODELS];
  if (typeof preferred === "string" && preferred.includes(":free")) {
    const p = preferred.trim();
    if (!list.includes(p)) list.unshift(p);
    else {
      list.splice(list.indexOf(p), 1);
      list.unshift(p);
    }
  }
  return list;
}

async function callOpenRouter(apiKey, model, messages, origin) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);

  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "HTTP-Referer":
          origin || "https://neptuno-ai.neptunodeep26.workers.dev",
        "X-Title": "Neptuno",
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.6,
        max_tokens: MAX_TOKENS,
      }),
    });

    const text = await res.text();
    if (!res.ok) {
      const e = new Error(
        "OpenRouter " + res.status + ": " + text.slice(0, 180)
      );
      e.status = res.status;
      throw e;
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      const e = new Error("Respuesta no JSON de OpenRouter");
      e.status = 502;
      throw e;
    }
    return data;
  } catch (err) {
    if (err.name === "AbortError") {
      const e = new Error("timeout " + MODEL_TIMEOUT_MS + "ms");
      e.status = 408;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function friendlyError(attempts, lastError) {
  const statuses = (attempts || []).map((a) => a.status);
  if (statuses.includes(401) || statuses.includes(403)) {
    return "Clave de OpenRouter inválida o sin permiso. Revisa el secreto OPENROUTER_API_KEY o tu BYOK.";
  }
  if (statuses.includes(429)) {
    return "Se agotó la cuota free de OpenRouter. Coloca tu API key (BYOK) o intenta más tarde.";
  }
  if (statuses.length && statuses.every((s) => s === 404)) {
    return "Ningún modelo free está disponible ahora mismo. Intenta más tarde.";
  }
  return (
    "No hay respuesta disponible ahora. Intenta de nuevo en unos segundos." +
    (lastError ? " (" + String(lastError).slice(0, 80) + ")" : "")
  );
}
