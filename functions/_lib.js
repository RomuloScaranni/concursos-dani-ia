export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

export function jsonResponse(request, env, data, status = 200) {
  const headers = new Headers(JSON_HEADERS);
  headers.set("vary", "Origin");
  headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
  headers.set("access-control-allow-headers", "Content-Type, X-App-Device");
  const origin = request.headers.get("Origin");
  const ownOrigin = new URL(request.url).origin;
  if (origin && (origin === ownOrigin || (env.APP_ORIGIN && origin === env.APP_ORIGIN))) {
    headers.set("access-control-allow-origin", origin);
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export function preflight(request, env) {
  if (request.method !== "OPTIONS") return null;
  const headers = new Headers(JSON_HEADERS);
  headers.set("vary", "Origin");
  headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
  headers.set("access-control-allow-headers", "Content-Type, X-App-Device");
  const origin = request.headers.get("Origin");
  const ownOrigin = new URL(request.url).origin;
  if (origin && (origin === ownOrigin || (env.APP_ORIGIN && origin === env.APP_ORIGIN))) {
    headers.set("access-control-allow-origin", origin);
  }
  return new Response(null, { status: 204, headers });
}

export function assertOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return; // Native same-origin WebView may omit Origin.
  const ownOrigin = new URL(request.url).origin;
  if (origin !== ownOrigin && (!env.APP_ORIGIN || origin !== env.APP_ORIGIN)) {
    throw new ApiError(403, "Origem não autorizada. Abra o aplicativo pelo endereço oficial.");
  }
}

export function clean(value, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

export async function readJson(request, maxBytes = 220000) {
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > maxBytes) throw new ApiError(413, "Solicitação muito grande.");
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) throw new ApiError(413, "Solicitação muito grande.");
  try { return JSON.parse(text || "{}"); }
  catch { throw new ApiError(400, "JSON inválido."); }
}

async function digest(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

async function increment(db, key, ttlSeconds) {
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  const row = await db.prepare(
    "INSERT INTO api_rate_limits (bucket, hits, expires_at) VALUES (?, 1, ?) " +
    "ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1, expires_at = excluded.expires_at RETURNING hits"
  ).bind(key, expires).first();
  return Number(row?.hits || 1);
}

export async function enforceLimits(request, env, action) {
  if (!env.DB) throw new ApiError(503, "Proteção do servidor ainda não configurada: falta vincular o banco D1 como DB.");
  const device = request.headers.get("X-App-Device") || "";
  if (device.length < 12 || device.length > 160) {
    throw new ApiError(400, "Identificador do aplicativo inválido. Feche e abra o aplicativo novamente.");
  }
  const salt = env.RATE_LIMIT_SALT || env.GEMINI_API_KEY || "concursos-dani-rate-limit";
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const window10 = Math.floor(Date.now() / 600000);
  const day = new Date().toISOString().slice(0, 10);
  const ipHash = await digest(salt + ":ip:" + ip);
  const deviceHash = await digest(salt + ":device:" + device);
  const ipLimit = Math.max(10, Number(env.IP_LIMIT_10M || 120));
  const deviceLimit = Math.max(5, Number(env.DEVICE_LIMIT_10M || 45));
  const dailyLimit = Math.max(50, Number(env.GLOBAL_DAILY_LIMIT || 500));

  const checks = [
    { key: `ip:${ipHash}:${window10}`, limit: ipLimit, message: "Muitas solicitações desta rede. Aguarde alguns minutos e tente novamente." },
    { key: `device:${deviceHash}:${window10}`, limit: deviceLimit, message: "Este aparelho atingiu o limite temporário de uso. Aguarde alguns minutos." },
    { key: `global:${day}`, limit: dailyLimit, message: "O limite diário de uso do aplicativo foi atingido. Tente novamente amanhã." }
  ];
  for (const check of checks) {
    const hits = await increment(env.DB, check.key, check.key.startsWith("global:") ? 172800 : 86400);
    if (hits > check.limit) throw new ApiError(429, check.message);
  }

  // Limpeza oportunista para não deixar os contadores antigos crescerem indefinidamente.
  if (Math.random() < 0.02) {
    await env.DB.prepare("DELETE FROM api_rate_limits WHERE expires_at < ?")
      .bind(Math.floor(Date.now() / 1000)).run();
  }
}

export async function cacheGet(env, key) {
  if (!env.DB) return null;
  const row = await env.DB.prepare("SELECT value, expires_at FROM api_cache WHERE cache_key = ?")
    .bind(key).first();
  if (!row || Number(row.expires_at) < Math.floor(Date.now() / 1000)) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}

export async function cachePut(env, key, value, ttlSeconds) {
  if (!env.DB) return;
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  await env.DB.prepare(
    "INSERT INTO api_cache (cache_key, value, expires_at) VALUES (?, ?, ?) " +
    "ON CONFLICT(cache_key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at"
  ).bind(key, JSON.stringify(value), expires).run();
  if (Math.random() < 0.02) {
    await env.DB.prepare("DELETE FROM api_cache WHERE expires_at < ?")
      .bind(Math.floor(Date.now() / 1000)).run();
  }
}

export async function cacheKey(prefix, value) {
  return prefix + ":" + await digest(JSON.stringify(value));
}

export async function postJson(url, key, body, service, timeout = 20000, auth = "bearer") {
  const headers = { "content-type": "application/json" };
  if (auth === "google") headers["x-goog-api-key"] = key;
  else headers.authorization = "Bearer " + key;

  // Uma chamada por ação. Não repetir 429/503: isso consome cota e pode multiplicar falhas.
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    });
  } catch {
    throw new ApiError(502, service + " indisponível ou excedeu o tempo limite. Nenhuma repetição automática foi feita.");
  }

  if (!response.ok) {
    const code = response.status;
    const requestId = response.headers.get("x-goog-request-id") || response.headers.get("x-request-id") || null;
    const retryAfterHeader = response.headers.get("retry-after");
    let upstreamMessage = "";
    try {
      const payload = await response.clone().json();
      upstreamMessage = clean(payload?.error?.message || payload?.message || "", 350);
    } catch {}

    const hint = code === 429 ? "Limite de uso ou créditos atingidos. A solicitação não será repetida automaticamente."
      : code === 401 || code === 403 ? "Confira a chave e as permissões no Cloudflare."
      : code === 404 ? "Modelo ou endpoint não encontrado."
      : code === 503 ? "O Google informou indisponibilidade temporária ou excesso de demanda."
      : code >= 500 ? "O serviço externo está indisponível no momento."
      : "Confira os parâmetros da solicitação.";
    const message = `${service} HTTP ${code}. ${upstreamMessage || hint}`;
    const error = new ApiError(code === 429 ? 429 : 502, message);
    error.upstreamStatus = code;
    error.requestId = requestId;
    error.providerMessage = upstreamMessage;
    error.retryAfter = retryAfterHeader || null;
    throw error;
  }

  try { return await response.json(); }
  catch { throw new ApiError(502, service + " retornou uma resposta inválida."); }
}

export async function callGemini(env, prompt, options = {}) {
  const key = env.GEMINI_API_KEY || env.AI_API_KEY;
  const model = env.GEMINI_MODEL || env.AI_MODEL;
  if (!key || !model) throw new ApiError(503, "Gemini ainda não foi configurado nos Secrets/Variables do Cloudflare.");
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(model) + ":generateContent";
  const data = await postJson(url, key, {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: options.temperature ?? 0.7,
      maxOutputTokens: Math.min(8000, Math.max(256, Number(env.GEMINI_MAX_OUTPUT_TOKENS || options.maxOutputTokens || 6000)))
    }
  }, "Gemini", options.timeout || 45000, "google");
  const result = data.candidates?.[0]?.content?.parts
    ?.filter(part => !part.thought).map(part => part.text || "").join("") || "";
  if (!result) throw new ApiError(502, "Gemini não retornou conteúdo. Verifique o modelo e a cota.");
  const cleaned = result.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { JSON.parse(cleaned); }
  catch { throw new ApiError(502, "Gemini retornou JSON inválido ou incompleto. Tente um lote menor."); }
  return cleaned;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const PROVIDER_DEFAULTS = {
  gemini: { label: "Gemini", rpm: 4, rpd: 18 },
  groq: { label: "Groq", rpm: 8, rpd: 80 },
  openrouter: { label: "OpenRouter", rpm: 12, rpd: 45 }
};

function providerSettings(env) {
  const all = {
    gemini: {
      id: "gemini", label: PROVIDER_DEFAULTS.gemini.label,
      key: env.GEMINI_API_KEY || env.AI_API_KEY,
      model: env.GEMINI_MODEL || env.AI_MODEL || "",
      call: callGemini
    },
    groq: {
      id: "groq", label: PROVIDER_DEFAULTS.groq.label,
      key: env.GROQ_API_KEY,
      model: env.GROQ_MODEL || "openai/gpt-oss-120b",
      call: callGroq
    },
    openrouter: {
      id: "openrouter", label: PROVIDER_DEFAULTS.openrouter.label,
      key: env.OPENROUTER_API_KEY,
      model: env.OPENROUTER_MODEL || "openrouter/free",
      call: callOpenRouter
    }
  };
  const configuredOrder = clean(env.AI_PROVIDER_ORDER || "gemini,groq,openrouter", 120)
    .split(",").map(x => x.trim().toLowerCase()).filter((x, i, a) =>
      Object.prototype.hasOwnProperty.call(all, x) && a.indexOf(x) === i
    );
  const order = [...configuredOrder, ...Object.keys(all).filter(x => !configuredOrder.includes(x))];
  return order.map(id => all[id]).filter(p => p.key && p.model);
}

function providerSafeLimit(env, provider, metric) {
  const fallback = PROVIDER_DEFAULTS[provider]?.[metric] || 1;
  const key = provider.toUpperCase() + "_SAFE_" + (metric === "rpm" ? "RPM" : "RPD");
  return Math.max(1, Math.min(10000, Number(env[key] || fallback)));
}

async function reserveProviderSlot(env, provider) {
  if (!env.DB) throw new ApiError(503, "Banco D1 indisponível para controlar a fila compartilhada.");
  const dailyLimit = providerSafeLimit(env, provider, "rpd");
  const day = new Date().toISOString().slice(0, 10);
  try {
    const current = await env.DB.prepare(
      "SELECT hits FROM api_provider_daily WHERE provider = ? AND day = ?"
    ).bind(provider, day).first();
    if (Number(current?.hits || 0) >= dailyLimit) {
      const error = new ApiError(429, `${PROVIDER_DEFAULTS[provider].label} atingiu o limite diário de segurança configurado para o aplicativo. A próxima IA será tentada automaticamente.`);
      error.upstreamStatus = 429;
      error.dailyLimit = true;
      throw error;
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, "Atualize o schema D1 para habilitar os limites diários por IA.");
  }

  const safeRpm = providerSafeLimit(env, provider, "rpm");
  const interval = Math.ceil(60000 / safeRpm);
  const maxQueueWait = Math.max(1000, Math.min(6000, Number(env.PROVIDER_MAX_QUEUE_WAIT_MS || 6000)));
  const now = Date.now();
  let row;
  try {
    row = await env.DB.prepare(
      "INSERT INTO api_provider_queue (provider, next_at) VALUES (?, ?) " +
      "ON CONFLICT(provider) DO UPDATE SET next_at = MAX(api_provider_queue.next_at, ?) + ? " +
      "WHERE api_provider_queue.next_at <= ? RETURNING next_at - ? AS scheduled_at"
    ).bind(provider, now + interval, now, interval, now + maxQueueWait, interval).first();
  } catch {
    throw new ApiError(503, "Atualize o schema D1 para habilitar a fila compartilhada da IA.");
  }
  if (!row) {
    const error = new ApiError(429, `${PROVIDER_DEFAULTS[provider].label} está ocupado com outras solicitações. O sistema tentará outra IA, sem repetir esta chamada.`);
    error.queueFull = true;
    throw error;
  }
  const scheduledAt = Number(row?.scheduled_at || now);
  const wait = Math.max(0, scheduledAt - Date.now());
  if (wait) await sleep(wait);
  let daily;
  try {
    daily = await env.DB.prepare(
      "INSERT INTO api_provider_daily (provider, day, hits) VALUES (?, ?, 1) " +
      "ON CONFLICT(provider, day) DO UPDATE SET hits = hits + 1 " +
      "WHERE api_provider_daily.hits < ? RETURNING hits"
    ).bind(provider, day, dailyLimit).first();
  } catch {
    throw new ApiError(503, "Atualize o schema D1 para habilitar os limites diários por IA.");
  }
  if (!daily) {
    const error = new ApiError(429, `${PROVIDER_DEFAULTS[provider].label} atingiu o limite diário de segurança configurado para o aplicativo. A próxima IA será tentada automaticamente.`);
    error.upstreamStatus = 429;
    error.dailyLimit = true;
    throw error;
  }
  return { waitMs: wait, dailyRemaining: Math.max(0, dailyLimit - Number(daily.hits || 0)) };
}

async function logProviderEvent(env, event) {
  if (!env.DB) return;
  try {
    await env.DB.prepare(
      "INSERT INTO api_provider_events (created_at, operation, provider, model, status, upstream_status, duration_ms, prompt_chars, request_id, note) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      Date.now(), clean(event.operation || "unknown", 40), clean(event.provider || "unknown", 20),
      clean(event.model || "", 100), Number(event.status || 0), event.upstreamStatus || null,
      Math.max(0, Number(event.durationMs || 0)), Math.max(0, Number(event.promptChars || 0)),
      clean(event.requestId || "", 100) || null, clean(event.note || "", 350) || null
    ).run();
  } catch {
    // Falha de auditoria não deve impedir a geração.
  }
}

async function getProviderCooldown(env, provider) {
  try {
    const row = await env.DB.prepare("SELECT cooldown_until FROM api_provider_state WHERE provider = ?")
      .bind(provider).first();
    return Number(row?.cooldown_until || 0);
  } catch { return 0; }
}

async function setProviderCooldown(env, provider, until, reason) {
  try {
    await env.DB.prepare(
      "INSERT INTO api_provider_state (provider, cooldown_until, last_error, updated_at) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(provider) DO UPDATE SET cooldown_until = excluded.cooldown_until, last_error = excluded.last_error, updated_at = excluded.updated_at"
    ).bind(provider, until, clean(reason, 350), Date.now()).run();
  } catch {}
}

function validJsonText(value, provider) {
  const text = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  if (!text) throw new ApiError(502, provider + " não retornou conteúdo.");
  try { JSON.parse(text); }
  catch { throw new ApiError(502, provider + " retornou JSON inválido ou incompleto."); }
  return text;
}

export async function callGroq(env, prompt, options = {}) {
  const key = env.GROQ_API_KEY;
  const model = env.GROQ_MODEL || "openai/gpt-oss-120b";
  if (!key) throw new ApiError(503, "A chave GROQ_API_KEY ainda não foi configurada no Cloudflare.");
  if (String(prompt).length > 16000) throw new ApiError(413, "Prompt longo demais para o limite conservador da Groq; tentando a próxima IA.");
  const maxTokens = Math.min(3500, Math.max(500, Number(env.GROQ_MAX_COMPLETION_TOKENS || 2800)));
  let response;
  try {
    response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt + "\n\nRetorne exclusivamente um objeto JSON válido, sem Markdown." }],
        response_format: { type: "json_object" },
        temperature: options.temperature ?? 0.4,
        max_completion_tokens: maxTokens
      }),
      signal: AbortSignal.timeout(options.timeout || 28000)
    });
  } catch {
    throw new ApiError(502, "Groq indisponível ou excedeu o tempo limite.");
  }
  if (!response.ok) {
    let detail = "";
    try { const data = await response.clone().json(); detail = clean(data?.error?.message || "", 300); } catch {}
    const error = new ApiError(response.status === 429 ? 429 : 502, "Groq HTTP " + response.status + ". " + (detail || (response.status === 429 ? "Limite de uso da Groq atingido." : "Falha no provedor alternativo.")));
    error.upstreamStatus = response.status;
    error.requestId = response.headers.get("x-request-id") || null;
    throw error;
  }
  let data;
  try { data = await response.json(); } catch { throw new ApiError(502, "Groq retornou uma resposta inválida."); }
  const content = data.choices?.[0]?.message?.content || "";
  return validJsonText(content, "Groq");
}

export async function callOpenRouter(env, prompt, options = {}) {
  const key = env.OPENROUTER_API_KEY;
  const model = env.OPENROUTER_MODEL || "openrouter/free";
  if (!key) throw new ApiError(503, "A chave OPENROUTER_API_KEY ainda não foi configurada no Cloudflare.");
  const maxTokens = Math.min(3500, Math.max(500, Number(env.OPENROUTER_MAX_TOKENS || 2800)));
  const headers = {
    "content-type": "application/json",
    authorization: "Bearer " + key,
    "x-title": "Concursos para Dani"
  };
  if (env.APP_ORIGIN) headers["http-referer"] = env.APP_ORIGIN;
  let response;
  try {
    response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt + "\n\nRetorne exclusivamente um objeto JSON válido, sem Markdown." }],
        response_format: { type: "json_object" },
        provider: { require_parameters: true, allow_fallbacks: true, sort: "throughput" },
        temperature: options.temperature ?? 0.4,
        max_tokens: maxTokens,
        stream: false
      }),
      signal: AbortSignal.timeout(options.timeout || 28000)
    });
  } catch {
    throw new ApiError(502, "OpenRouter indisponível ou excedeu o tempo limite.");
  }
  if (!response.ok) {
    let detail = "";
    try { const data = await response.clone().json(); detail = clean(data?.error?.message || data?.message || "", 300); } catch {}
    const error = new ApiError(response.status === 429 ? 429 : 502, "OpenRouter HTTP " + response.status + ". " + (detail || (response.status === 429 ? "Limite gratuito do OpenRouter atingido." : "Falha no terceiro provedor.")));
    error.upstreamStatus = response.status;
    error.requestId = response.headers.get("x-request-id") || null;
    throw error;
  }
  let data;
  try { data = await response.json(); } catch { throw new ApiError(502, "OpenRouter retornou uma resposta inválida."); }
  const raw = data.choices?.[0]?.message?.content || "";
  const content = Array.isArray(raw) ? raw.map(part => typeof part === "string" ? part : part?.text || "").join("") : raw;
  return validJsonText(content, "OpenRouter");
}

async function nextProviderStart(env, count) {
  if (count <= 1) return 0;
  try {
    const row = await env.DB.prepare(
      "INSERT INTO api_provider_rotation (id, next_index) VALUES (1, 1) " +
      "ON CONFLICT(id) DO UPDATE SET next_index = (api_provider_rotation.next_index + 1) % ? " +
      "RETURNING next_index"
    ).bind(count).first();
    return (Number(row?.next_index ?? 1) + count - 1) % count;
  } catch { return 0; }
}

function providerCooldownMs(error) {
  if (error?.dailyLimit || /requests per day|per_day|\bRPD\b|daily limit|limite di[aá]rio/i.test(String(error?.message || ""))) return 12 * 60 * 60 * 1000;
  const status = Number(error?.upstreamStatus || error?.status || 0);
  if (status === 429) return 60 * 1000;
  if (status === 401 || status === 403 || status === 404) return 6 * 60 * 60 * 1000;
  if (status >= 500 || !status) return 30 * 1000;
  return 0;
}

export async function callAIWithFallback(env, prompt, options = {}) {
  const operation = options.operation || "generate";
  const providers = providerSettings(env);
  if (!providers.length) throw new ApiError(503, "Nenhuma IA está configurada. Configure pelo menos uma chave Gemini, Groq ou OpenRouter no Cloudflare.");
  const startIndex = await nextProviderStart(env, providers.length);
  const ordered = [...providers.slice(startIndex), ...providers.slice(0, startIndex)];
  const failures = [];
  const now = Date.now();

  for (const provider of ordered) {
    const cooldownUntil = await getProviderCooldown(env, provider.id);
    if (cooldownUntil > now) {
      failures.push({ provider: provider.id, status: 429, message: "em pausa temporária para evitar novas chamadas a um provedor que já falhou" });
      continue;
    }
    const started = Date.now();
    try {
      const slot = await reserveProviderSlot(env, provider.id);
      const result = await provider.call(env, prompt, { ...options, timeout: Math.min(30000, Number(options.timeout || 28000)) });
      await setProviderCooldown(env, provider.id, 0, "");
      const note = failures.length
        ? "Assumiu automaticamente após falha/limite em: " + failures.map(x => x.provider).join(", ")
        : (slot.waitMs ? `Fila: ${Math.round(slot.waitMs / 1000)}s` : "Atendimento normal");
      await logProviderEvent(env, {
        operation, provider: provider.id, model: provider.model, status: 200,
        durationMs: Date.now() - started, promptChars: String(prompt).length,
        note: note + (slot.dailyRemaining <= 5 ? ` • restam até ${slot.dailyRemaining} chamadas no limite local diário` : "")
      });
      return {
        result, provider: provider.id, model: provider.model,
        fallbackUsed: failures.length > 0,
        attempts: [...failures, { provider: provider.id, status: 200, message: "concluído" }]
      };
    } catch (error) {
      const status = Number(error?.upstreamStatus || error?.status || 502);
      await logProviderEvent(env, {
        operation, provider: provider.id, model: provider.model,
        status: error?.status || 502, upstreamStatus: error?.upstreamStatus,
        durationMs: Date.now() - started, promptChars: String(prompt).length,
        requestId: error?.requestId, note: error?.message || "Falha no provedor"
      });
      failures.push({ provider: provider.id, status, message: clean(error?.message || "falha", 260) });
      const cooldown = providerCooldownMs(error);
      if (cooldown && !error?.queueFull) {
        await setProviderCooldown(env, provider.id, Date.now() + cooldown, error?.message || "Falha temporária");
      }
    }
  }

  const summary = failures.map(item => `${item.provider}: ${item.message}`).join(" | ");
  const error = new ApiError(503, "Não foi possível concluir a solicitação. As IAs configuradas foram tentadas uma vez cada, sem repetição automática. " + summary);
  error.providerFailures = failures;
  throw error;
}

export async function callTavily(env, endpoint, body, timeout = 20000) {
  if (!env.TAVILY_API_KEY) throw new ApiError(503, "Pesquisa de editais não configurada: falta TAVILY_API_KEY nos Secrets do Cloudflare.");
  return postJson("https://api.tavily.com/" + endpoint, env.TAVILY_API_KEY, body, "Tavily", timeout, "bearer");
}

export function publicHttpsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !url.hostname.includes(".") ||
      /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url.hostname) ||
      /\.(local|internal|localhost)$/i.test(url.hostname)) return null;
    return url;
  } catch { return null; }
}

export function isOfficialUrl(value) {
  try {
    const host = new URL(value).hostname;
    return /(^|\.)(gov\.br|in\.gov\.br|petrobras\.com\.br|cebraspe\.org\.br|fgv\.br|cesgranrio\.com\.br|concursosfcc\.com\.br|vunesp\.com\.br|institutoaocp\.org\.br|ibfc\.org\.br|idecan\.org\.br|quadrix\.org\.br|iades\.org\.br|funatec\.org\.br)$/.test(host);
  } catch { return false; }
}

export function stripJsonFence(value) {
  return String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
}

export function toBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function errorResponse(request, env, error) {
  const status = error instanceof ApiError ? error.status : 502;
  const message = error instanceof ApiError ? error.message : "Serviço temporariamente indisponível. Tente novamente.";
  const payload = { error: message };
  if (error?.upstreamStatus) payload.upstreamStatus = error.upstreamStatus;
  if (error?.requestId) payload.requestId = error.requestId;
  if (Array.isArray(error?.providerFailures)) payload.providerFailures = error.providerFailures;
  return jsonResponse(request, env, payload, status);
}
