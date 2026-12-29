import { jsonResponse, errorResponse, preflight } from "../_lib.js";

export async function onRequest({ request, env }) {
  const options = preflight(request, env);
  if (options) return options;
  if (request.method !== "GET") return jsonResponse(request, env, { error: "Método não permitido." }, 405);
  try {
    const providers = {
      gemini: { ready: !!(env.GEMINI_API_KEY || env.AI_API_KEY) && !!(env.GEMINI_MODEL || env.AI_MODEL), model: env.GEMINI_MODEL || env.AI_MODEL || null },
      groq: { ready: !!env.GROQ_API_KEY, model: env.GROQ_MODEL || "openai/gpt-oss-120b" },
      openrouter: { ready: !!env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || "openrouter/free" }
    };
    let rateLimitReady = false;
    let queueReady = false;
    let loggingReady = false;
    if (env.DB) {
      try {
        await env.DB.prepare("SELECT 1 FROM api_rate_limits LIMIT 1").first();
        await env.DB.prepare("SELECT 1 FROM api_cache LIMIT 1").first();
        rateLimitReady = true;
      } catch { rateLimitReady = false; }
      try {
        await env.DB.prepare("SELECT 1 FROM api_provider_queue LIMIT 1").first();
        await env.DB.prepare("SELECT 1 FROM api_provider_state LIMIT 1").first();
        await env.DB.prepare("SELECT 1 FROM api_provider_daily LIMIT 1").first();
        await env.DB.prepare("SELECT 1 FROM api_provider_rotation LIMIT 1").first();
        queueReady = true;
      } catch { queueReady = false; }
      try {
        await env.DB.prepare("SELECT 1 FROM api_provider_events LIMIT 1").first();
        loggingReady = true;
      } catch { loggingReady = false; }
    }
    const configuredCount = Object.values(providers).filter(x => x.ready).length;
    const discoveryReady = !!env.TAVILY_API_KEY;
    const aiReady = configuredCount > 0 && rateLimitReady && queueReady;
    return jsonResponse(request, env, {
      serverReady: true,
      aiReady,
      providers,
      configuredProviders: configuredCount,
      rateLimitReady,
      queueReady,
      loggingReady,
      discoveryReady,
      providerOrder: env.AI_PROVIDER_ORDER || "gemini,groq,openrouter",
      message: configuredCount === 0
        ? "Configure pelo menos uma chave Gemini, Groq ou OpenRouter no Cloudflare."
        : !rateLimitReady || !queueReady
          ? "Atualize o schema D1 para habilitar limites, fila e alternância automática."
          : "Configuração pronta. Esta verificação não chama nenhum provedor de IA; a disponibilidade é confirmada somente quando uma ação é solicitada."
    }, aiReady ? 200 : 503);
  } catch (error) {
    return errorResponse(request, env, error);
  }
}
