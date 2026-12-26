/**
 * Neptuno IA — conexión con los proveedores de IA.
 * Lo usan el chat (app.js) y Proteo (proteo.js): cambiar aquí cambia ambos.
 */
window.NeptunoIA = (() => {
  "use strict";

  const WORKER_URL = "https://neptuno-proxy.neptunodeep26.workers.dev/";
  const DEFAULT_OPENROUTER_MODEL = "openrouter/auto";
  const DEFAULT_GOOGLE_MODEL = "gemini-3.5-flash-lite";
  // Si un modelo de Gemini está saturado se prueba el siguiente.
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

  function httpError(label, status, body) {
    const err = new Error(label + " " + status);
    err.status = status;
    err.body = body;
    return err;
  }

  function isBusy(err) {
    const text = String(err.body || err.message || "");
    return err.status === 503 || err.status === 429 ||
      /high demand|UNAVAILABLE|Resource exhausted|try again later|rate limit|saturad/i.test(text);
  }

  // OpenRouter y "Otra API" usan el mismo formato (compatible OpenAI).
  async function callOpenAIStyle(label, url, key, model, messages, opts, extraHeaders) {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", ...extraHeaders },
      body: JSON.stringify({ model, messages, temperature: opts.temperature, max_tokens: opts.maxTokens }),
    });
    if (!res.ok) throw httpError(label, res.status, (await res.text()).slice(0, 400));
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error(label + ": respuesta vacía");
    return content;
  }

  async function callGoogle(messages, key, model, opts) {
    const system = [];
    const contents = [];
    for (const m of messages) {
      const text = String(m.content || "");
      if (m.role === "system") { system.push(text); continue; }
      const role = m.role === "assistant" ? "model" : "user";
      const last = contents[contents.length - 1];
      if (last && last.role === role) last.parts[0].text += "\n" + text;
      else contents.push({ role, parts: [{ text }] });
    }
    const body = {
      contents,
      generationConfig: { temperature: opts.temperature, maxOutputTokens: opts.googleMaxTokens },
    };
    if (system.length) body.systemInstruction = { parts: [{ text: system.join("\n") }] };

    const url = "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(key);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw httpError("Google AI", res.status, (await res.text()).slice(0, 400));
    const data = await res.json();
    const content = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
    if (!content) throw new Error("Respuesta vacía de Gemini");
    return content;
  }

  async function callGoogleWithFallback(messages, key, preferred, opts) {
    const first = String(preferred || DEFAULT_GOOGLE_MODEL).replace(/^google\//, "");
    const queue = [...new Set([first, ...GOOGLE_FALLBACK_MODELS])];
    for (const model of queue) {
      try {
        return await callGoogle(messages, key, model, opts);
      } catch (err) {
        if (isBusy(err)) continue;
        if ([400, 401, 403].includes(err.status)) {
          throw new Error("Google AI " + err.status + ": revisa la clave de AI Studio y que el modelo exista.");
        }
        throw err;
      }
    }
    throw new Error("Gemini está saturado ahora mismo (alta demanda). Espera un minuto o cambia de proveedor.");
  }

  async function callFree(messages) {
    const res = await fetch(WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages }),
    });
    let data;
    try {
      data = await res.json();
    } catch (_) {
      throw httpError("Proxy: respuesta no JSON", res.status, "");
    }
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || "Proxy HTTP " + res.status);
      err.status = res.status;
      err.fromProxy = true; // el mensaje ya viene explicado para el usuario
      throw err;
    }
    const reply = String(data.reply || data.content || "").trim();
    if (!reply) throw new Error("Proxy: respuesta vacía");
    return reply;
  }

  const PROVIDERS = {
    google: {
      ready: (s) => !!s.googleKey,
      call: (msgs, s, o) => callGoogleWithFallback(msgs, s.googleKey, s.googleModel, o),
    },
    openrouter: {
      ready: (s) => !!s.openrouterKey,
      call: (msgs, s, o) => callOpenAIStyle(
        "OpenRouter", "https://openrouter.ai/api/v1/chat/completions", s.openrouterKey,
        s.openrouterModel || DEFAULT_OPENROUTER_MODEL, msgs, o,
        { "HTTP-Referer": location.origin, "X-Title": o.title }),
    },
    custom: {
      ready: (s) => !!(s.customKey && s.customBase),
      call: (msgs, s, o) => {
        let url = s.customBase.trim().replace(/\/$/, "");
        if (!/\/chat\/completions$/i.test(url)) url += "/chat/completions";
        return callOpenAIStyle("Custom API", url, s.customKey, s.customModel || "default", msgs, o);
      },
    },
    free: { ready: () => true, call: (msgs) => callFree(msgs) },
  };

  /**
   * Pide una respuesta según los ajustes del usuario.
   * En "auto" prueba: Gemini → OpenRouter → Otra API → Free.
   */
  async function ask(messages, settings, options = {}) {
    const opts = {
      temperature: 0.6, maxTokens: 1400, googleMaxTokens: 2048,
      title: "Neptuno", onError: () => {}, ...options,
    };
    const choice = settings.provider || "auto";
    const order = choice === "auto"
      ? Object.keys(PROVIDERS).filter((name) => PROVIDERS[name].ready(settings))
      : [choice];

    let lastError;
    for (const name of order) {
      const provider = PROVIDERS[name] || PROVIDERS.free;
      if (!provider.ready(settings)) throw new Error("Falta la API key de este proveedor. Revisa Ajustes.");
      try {
        return await provider.call(messages, settings, opts);
      } catch (err) {
        lastError = err;
        opts.onError(name, err);
      }
    }
    throw lastError;
  }

  return { ask, DEFAULT_OPENROUTER_MODEL, DEFAULT_GOOGLE_MODEL };
})();
