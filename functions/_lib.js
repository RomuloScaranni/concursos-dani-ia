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
  let response;
  const headers = { "content-type": "application/json" };
  if (auth === "google") headers["x-goog-api-key"] = key;
  else headers.authorization = "Bearer " + key;
  try {
    response = await fetch(url, {
      method: "POST", headers, body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    });
  } catch {
    throw new ApiError(502, service + " indisponível ou excedeu o tempo limite.");
  }
  if (!response.ok) {
    const code = response.status;
    const hint = code === 429 ? "Limite de uso ou créditos atingidos."
      : code === 401 || code === 403 ? "Confira a chave e as permissões no Cloudflare."
      : code === 404 ? "Modelo ou endpoint não encontrado."
      : code >= 500 ? "Serviço temporariamente indisponível."
      : "Confira os parâmetros da solicitação.";
    throw new ApiError(code === 429 ? 429 : 502, `${service} HTTP ${code}. ${hint}`);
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
      maxOutputTokens: Math.min(16000, Math.max(256, Number(env.GEMINI_MAX_OUTPUT_TOKENS || options.maxOutputTokens || 12000)))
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
  return jsonResponse(request, env, { error: message }, status);
}
