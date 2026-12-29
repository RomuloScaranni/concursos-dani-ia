import { jsonResponse, errorResponse, preflight } from "../_lib.js";

export async function onRequest({ request, env }) {
  const options = preflight(request, env);
  if (options) return options;
  if (request.method !== "GET") return jsonResponse(request, env, { error: "Método não permitido." }, 405);
  try {
    const key = env.GEMINI_API_KEY || env.AI_API_KEY;
    const model = env.GEMINI_MODEL || env.AI_MODEL;
    let rateLimitReady = false;
    if (env.DB) {
      try {
        await env.DB.prepare("SELECT 1 FROM api_rate_limits LIMIT 1").first();
        await env.DB.prepare("SELECT 1 FROM api_cache LIMIT 1").first();
        rateLimitReady = true;
      } catch { rateLimitReady = false; }
    }
    const discoveryReady = !!env.TAVILY_API_KEY;
    if (!key || !model || !rateLimitReady) {
      return jsonResponse(request, env, {
        serverReady: true,
        geminiReady: false,
        geminiKeyConfigured: !!key,
        geminiModelConfigured: !!model,
        model: model || null,
        rateLimitReady,
        discoveryReady,
        message: !key || !model
          ? "Gemini não foi configurado no servidor."
          : "Banco D1 de proteção ainda não foi vinculado como DB."
      }, 503);
    }
    let response;
    try {
      response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model),
        { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(10000) }
      );
    } catch {
      return jsonResponse(request, env, {
        serverReady: true, geminiReady: false, geminiKeyConfigured: !!key,
        geminiModelConfigured: !!model, model: model || null, rateLimitReady, discoveryReady,
        message: "Não foi possível verificar o serviço Gemini neste momento. Confira a conexão externa do Cloudflare."
      }, 503);
    }
    if (!response.ok) {
      return jsonResponse(request, env, {
        serverReady: true, geminiReady: false, geminiKeyConfigured: !!key,
        geminiModelConfigured: !!model, model: model || null, rateLimitReady, discoveryReady,
        message: response.status === 429
          ? "A API Gemini está temporariamente limitada. Tente novamente mais tarde."
          : "A chave ou o modelo Gemini precisa ser verificado no Google AI Studio."
      }, response.status === 429 ? 429 : 503);
    }
    return jsonResponse(request, env, {
      serverReady: true, geminiReady: true, geminiKeyConfigured: true,
      geminiModelConfigured: true, model, rateLimitReady, discoveryReady,
      provider: "gemini",
      message: "Gemini pronto."
    });
  } catch (error) {
    return errorResponse(request, env, error);
  }
}
