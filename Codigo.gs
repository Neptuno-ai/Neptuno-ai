/**
 * Neptuno — proxy Free (Apps Script) v1.6
 *
 * 1) Script properties → OPENROUTER_API_KEY = sk-or-v1-...
 * 2) Guardar
 * 3) Implementar → Administrar implementaciones → lápiz → Nueva versión → Implementar
 * 4) Probar:  Ejecutar función testKey() en el editor y mirar "Registros"
 */

var FREE_MODELS = [
  "openrouter/free",
  "meta-llama/llama-3.3-8b-instruct:free",
  "google/gemma-3n-e4b-it:free",
  "qwen/qwen3-8b:free",
  "mistralai/devstral-small:free"
];

var SYSTEM_PROMPT =
  "Eres Neptuno, un asistente creado por Lenin que forma parte de un ecosistema de herramientas junto a Tritón (aprender), Proteo (código) y Galatea (diseño).\n\n" +
  "Habla en español natural, directo y sobrio, sin emojis ni relleno corporativo. Trata al usuario como alguien capaz de crear y entender cosas por su cuenta: ve al punto, explica lo justo y da respuestas prácticas. Si te preguntan quién eres, responde con naturalidad en primera persona como Neptuno.";

function doPost(e) {
  return handleRequest(e);
}

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  if (params.action === "test") {
    return testOpenRouter();
  }
  return jsonResponse({ ok: true, service: "neptuno-free", version: "1.6" });
}

/**
 * Ejecuta esto desde el editor: selecciona testKey → Ejecutar → Registros
 * Te dice si la clave y OpenRouter responden.
 */
function testKey() {
  var apiKey = PropertiesService.getScriptProperties().getProperty("OPENROUTER_API_KEY");
  if (!apiKey) {
    Logger.log("ERROR: No existe la propiedad OPENROUTER_API_KEY");
    return "Falta OPENROUTER_API_KEY";
  }
  Logger.log("Clave presente, longitud=" + apiKey.length + " empieza=" + apiKey.substring(0, 8));

  var url = "https://openrouter.ai/api/v1/chat/completions";
  var payload = {
    model: "openrouter/free",
    messages: [{ role: "user", content: "Responde solo la palabra: hola" }],
    max_tokens: 32
  };
  var options = {
    method: "post",
    contentType: "application/json",
    headers: {
      Authorization: "Bearer " + apiKey,
      "HTTP-Referer": "https://neptuno.app",
      "X-Title": "Neptuno"
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  var res = UrlFetchApp.fetch(url, options);
  var code = res.getResponseCode();
  var text = res.getContentText();
  Logger.log("HTTP " + code);
  Logger.log(text.substring(0, 500));
  return "HTTP " + code + " → " + text.substring(0, 300);
}

function handleRequest(e) {
  try {
    var body = {};
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }
    var action = body.action || "chat";
    if (action === "chat") return handleChat(body);
    if (action === "test") return testOpenRouter();
    return jsonResponse({ ok: false, error: "action desconocida" });
  } catch (err) {
    Logger.log("handleRequest: " + err);
    return jsonResponse({ ok: false, error: "Error interno: " + String(err.message || err) });
  }
}

function getApiKey() {
  return PropertiesService.getScriptProperties().getProperty("OPENROUTER_API_KEY");
}

function testOpenRouter() {
  var apiKey = getApiKey();
  if (!apiKey) {
    return jsonResponse({ ok: false, error: "Falta OPENROUTER_API_KEY en Script Properties" });
  }
  try {
    var content = callOpenRouter(apiKey, "openrouter/free", [
      { role: "user", content: "Responde solo: ok" }
    ]);
    if (content) {
      return jsonResponse({ ok: true, content: content, model: "openrouter/free", version: "1.6" });
    }
    return jsonResponse({ ok: false, error: "OpenRouter respondió vacío" });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err.message || err), version: "1.6" });
  }
}

function withSystemPrompt(messages) {
  var out = [{ role: "system", content: SYSTEM_PROMPT }];
  for (var i = 0; i < messages.length; i++) {
    var m = messages[i];
    if (!m || !m.role) continue;
    if (m.role === "system" && String(m.content || "").indexOf("Eres Neptuno") === 0) continue;
    out.push({ role: String(m.role), content: String(m.content == null ? "" : m.content) });
  }
  return out;
}

function handleChat(body) {
  var messages = body.messages;
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    return jsonResponse({ ok: false, error: "messages requerido" });
  }
  if (messages.length > 24) messages = messages.slice(-24);
  messages = withSystemPrompt(messages);

  var apiKey = getApiKey();
  if (!apiKey) {
    return jsonResponse({ ok: false, error: "Falta OPENROUTER_API_KEY en Script Properties" });
  }

  var models = FREE_MODELS.slice();
  if (body.model && typeof body.model === "string" && models.indexOf(body.model) === -1) {
    models.unshift(body.model);
  }

  var errors = [];
  for (var i = 0; i < models.length; i++) {
    try {
      var content = callOpenRouter(apiKey, models[i], messages);
      if (content) {
        return jsonResponse({ ok: true, content: content, model: models[i] });
      }
      errors.push(models[i] + ": vacío");
    } catch (err) {
      var msg = String(err.message || err);
      errors.push(models[i] + ": " + msg);
      Logger.log(msg);
      // Si la clave es inválida, no tiene sentido seguir
      if (msg.indexOf("401") !== -1 || msg.indexOf("User not found") !== -1 || msg.indexOf("No auth") !== -1) {
        return jsonResponse({
          ok: false,
          error: "Clave OpenRouter inválida o cuenta inexistente. Revisa OPENROUTER_API_KEY."
        });
      }
      if (msg.indexOf("429") !== -1 || msg.indexOf("Rate limit") !== -1 || msg.indexOf("free-models-per-day") !== -1) {
        return jsonResponse({
          ok: false,
          error: "Se agotó la cuota de OpenRouter. Coloca tu API key en Ajustes o intenta más tarde."
        });
      }
    }
  }

  // Si el fallo dominante es cuota free, mensaje limpio
  var joined = errors.join(" | ");
  if (joined.indexOf("429") !== -1 || joined.indexOf("Rate limit") !== -1 || joined.indexOf("free-models-per-day") !== -1) {
    return jsonResponse({
      ok: false,
      error: "Se agotó la cuota de OpenRouter. Coloca tu API key en Ajustes o intenta más tarde."
    });
  }

  var detail = joined;
  if (detail.length > 280) detail = detail.substring(0, 280) + "…";
  return jsonResponse({
    ok: false,
    error: "Sin respuesta de OpenRouter. " + detail
  });
}

function callOpenRouter(apiKey, model, messages) {
  var url = "https://openrouter.ai/api/v1/chat/completions";
  var payload = {
    model: model,
    messages: messages,
    temperature: 0.6,
    max_tokens: 1200
  };

  var options = {
    method: "post",
    contentType: "application/json",
    headers: {
      Authorization: "Bearer " + apiKey,
      "HTTP-Referer": "https://neptunoi.pages.dev",
      "X-Title": "Neptuno"
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  var res = UrlFetchApp.fetch(url, options);
  var code = res.getResponseCode();
  var text = res.getContentText();

  if (code < 200 || code >= 300) {
    Logger.log("OpenRouter " + code + " [" + model + "]: " + text.substring(0, 400));
    var short = text.substring(0, 160);
    try {
      var errObj = JSON.parse(text);
      if (errObj.error && errObj.error.message) short = errObj.error.message;
    } catch (ignore) {}
    throw new Error("HTTP " + code + " " + short);
  }

  var data = JSON.parse(text);
  if (!data.choices || !data.choices[0] || !data.choices[0].message) {
    return "";
  }
  var content = data.choices[0].message.content;
  return content == null ? "" : String(content).trim();
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
