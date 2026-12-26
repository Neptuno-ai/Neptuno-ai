/**
 * Neptuno Proxy — Cloudflare Worker
 *
 * Recibe los mensajes de Neptuno y Proteo, los envía a OpenRouter y, si un
 * modelo falla, prueba el siguiente de la lista.
 * Secreto necesario en Cloudflare: OPENROUTER_API_KEY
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
  "nvidia/nemotron-3.5-lightning:free",
  "z-ai/glm-5.3:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "recursive/flint-v1.1:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "openrouter/free",
];

const DEFAULT_SYSTEM = [
  "Eres Neptuno, un asistente de IA rápido, claro, honesto y directo, creado por Lenin.",
  "Formas parte de un ecosistema de herramientas digitales junto con Tritón (aprendizaje), Proteo (código) y Galatea (diseño).",
  "Responde en español natural, sin emojis ni relleno corporativo. Ve al punto y trata al usuario como alguien capaz de crear.",
  "Indica que sigues en desarrollo solo si te lo preguntan o si la consulta no es clara.",
  "Si te preguntan qué modelo exacto eres por debajo, responde con honestidad que operás tras el proxy de Neptuno con enrutamiento y respaldo entre modelos abiertos/gratuitos, sin inventar capacidades.",
  "Usa la fecha y hora del contexto del sistema solo cuando sea relevante; si te piden ubicación exacta o GPS que no tienes, dilo con claridad.",
].join(" ");

const TIME_ZONE = "America/Caracas";

// Freno contra abusos: peticiones por minuto desde una misma IP.
// Se cuenta en memoria de cada instancia, así que es aproximado.
const RATE_LIMIT = 15;
const hits = new Map();
// Límites de entrada (en caracteres). Proteo envía hasta 72.000 de proyecto.
const MAX_MESSAGES = 24;
const MAX_MSG_CHARS = 90000;
const MAX_TOTAL_CHARS = 110000;
const MAX_CLIENT_SYSTEM_CHARS = 12000;

// Chat: respuestas cortas y rápidas. Código: más espacio y más paciencia.
const CHAT = { maxTokens: 2048, timeoutMs: 20000, budgetMs: 45000, temperature: 0.6, reasoning: { effort: "none" } };
const CODE = { maxTokens: 8000, timeoutMs: 75000, budgetMs: 150000, temperature: 0.35 };
// timeoutMs: espera máxima por modelo. budgetMs: espera máxima en total.

function buildRuntimeContext(now = new Date()) {
  const formatter = new Intl.DateTimeFormat("es-VE", {
    timeZone: TIME_ZONE,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  return [
    "Contexto de ejecución (servidor):",
    `Fecha y hora local (${TIME_ZONE}): ${formatter.format(now)}.`,
    "Región de referencia: Venezuela (sin sensor GPS en tiempo real).",
  ].join(" ");
}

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
          version: "2.4",
          timezone: TIME_ZONE,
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

    // Solo la web de Neptuno puede usar el proxy. Frena el uso casual,
    // aunque un programa puede falsificar el origen.
    if (!ALLOWED_ORIGINS.has(origin)) {
      console.log("[reject] origin", origin);
      return json({ ok: false, error: "Origen no permitido" }, 403, cors);
    }

    if (tooMany(request.headers.get("CF-Connecting-IP") || "?")) {
      console.log("[reject] rate limit");
      return json(
        { ok: false, error: "Demasiadas peticiones. Espera un minuto e intenta más tarde." },
        429,
        cors
      );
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

    // Proteo se reconoce porque sus instrucciones piden "operations" en JSON.
    const isCode = /"operations"/.test(messages[0].content);
    const profile = isCode ? CODE : CHAT;
    const startedAt = Date.now();

    const models = pickModels(body.model);
    console.log("[start]", {
      origin,
      byok: !!byok,
      mode: isCode ? "code" : "chat",
      models,
      msgCount: messages.length,
    });

    const attempts = [];
    let lastError = null;

    for (const model of models) {
      const remaining = profile.budgetMs - (Date.now() - startedAt);
      if (remaining < 5000) break;

      try {
        console.log("[try]", model);
        const data = await callOpenRouter(apiKey, model, messages, origin, {
          ...profile,
          timeoutMs: Math.min(profile.timeoutMs, remaining),
        });
        const rawContent = data?.choices?.[0]?.message?.content;
        const reply =
          typeof rawContent === "string" ? rawContent.trim() : "";

        if (!reply) {
          console.log("[empty]", model);
          attempts.push({ model, status: 200, detail: "empty content" });
          lastError = "empty content";
          continue;
        }

        console.log("[ok]", model, "chars", reply.length, "ms", Date.now() - startedAt);
        return json(
          {
            ok: true,
            reply,
            content: reply,
            used_model: model,
            model,
            finish_reason: data.choices[0].finish_reason || null,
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

function tooMany(ip, now = Date.now()) {
  if (hits.size > 5000) hits.clear();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60000);
  if (recent.length >= RATE_LIMIT) return true;
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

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

// Arma la lista final: un solo mensaje "system" y el historial más reciente.
function sanitizeMessages(raw, systemOverride) {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const clientSystem = [];
  const history = [];

  for (const m of raw) {
    if (!m || typeof m !== "object") continue;
    let content = m.content;
    if (typeof content !== "string") content = JSON.stringify(content) || "";
    if (!content.trim()) continue;

    if (m.role === "system") {
      clientSystem.push(content.trim());
    } else {
      const role = m.role === "assistant" ? "assistant" : "user";
      history.push({ role, content });
    }
  }

  if (typeof systemOverride === "string" && systemOverride.trim()) {
    clientSystem.push(systemOverride.trim());
  }

  let systemText = `${DEFAULT_SYSTEM} ${buildRuntimeContext()}`;
  if (clientSystem.length) {
    const extra = clientSystem.join("\n\n").slice(0, MAX_CLIENT_SYSTEM_CHARS);
    systemText += `\n\nInstrucciones de la herramienta (mandan sobre el formato de respuesta):\n${extra}`;
  }

  // Se recorre de lo más nuevo a lo más viejo para no perder la última petición.
  const recent = [];
  let total = systemText.length;
  for (let i = history.length - 1; i >= 0 && recent.length < MAX_MESSAGES; i--) {
    const { role, content } = history[i];
    const room = Math.min(MAX_MSG_CHARS, MAX_TOTAL_CHARS - total);
    if (content.length > room && recent.length > 0) break;
    // Si hay que recortar, se conserva el final, donde va la petición.
    const cut = content.length > room ? content.slice(-room) : content;
    recent.unshift({ role, content: cut });
    total += cut.length;
  }

  if (!recent.some((m) => m.role === "user")) return null;
  return [{ role: "system", content: systemText }, ...recent];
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

async function callOpenRouter(apiKey, model, messages, origin, profile) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), profile.timeoutMs);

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
        temperature: profile.temperature,
        max_tokens: profile.maxTokens,
        // Sin razonamiento previo en el chat, para responder antes.
        ...(profile.reasoning && { reasoning: profile.reasoning }),
      }),
    });

    const text = await res.text();
    // Algunos modelos obligan a razonar: se repite la petición sin ese ajuste.
    if (res.status === 400 && profile.reasoning) {
      clearTimeout(timer);
      return callOpenRouter(apiKey, model, messages, origin, {
        ...profile,
        reasoning: null,
      });
    }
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
      const e = new Error("timeout " + profile.timeoutMs + "ms");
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
