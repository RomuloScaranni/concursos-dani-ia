import { ApiError, preflight, assertOrigin, readJson, enforceLimits, callAIWithFallback, jsonResponse, errorResponse, cacheGet, cachePut, cacheKey } from "../_lib.js";

export async function onRequest({ request, env }) {
  const options = preflight(request, env);
  if (options) return options;
  if (request.method !== "POST") return jsonResponse(request, env, { error: "Método não permitido." }, 405);
  try {
    assertOrigin(request, env);
    await enforceLimits(request, env, "generate");
    const body = await readJson(request, 220000);
    const prompt = body.prompt;
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 150000) {
      throw new ApiError(400, "Prompt ausente ou maior que 150 mil caracteres.");
    }
    const kind = String(body.kind || "generate").slice(0, 40);
    const cacheable = ["explain", "theory", "lesson", "plan"].includes(kind);
    const cacheTtl = kind === "plan" ? 43200 : 30 * 86400;
    const key = cacheable ? await cacheKey("ai:" + kind, {
      prompt,
      geminiModel: env.GEMINI_MODEL || "",
      groqModel: env.GROQ_MODEL || "openai/gpt-oss-120b",
      openrouterModel: env.OPENROUTER_MODEL || "openrouter/free"
    }) : null;
    if (key) {
      const cached = await cacheGet(env, key);
      if (cached && typeof cached.result === "string") {
        return jsonResponse(request, env, { result: cached.result, provider: "cache", cached: true });
      }
    }
    const generated = await callAIWithFallback(env, prompt, {
      operation: kind,
      temperature: 0.7,
      maxOutputTokens: 6000,
      timeout: 50000
    });
    if (key) await cachePut(env, key, { result: generated.result }, cacheTtl);
    return jsonResponse(request, env, {
      result: generated.result,
      provider: generated.provider,
      model: generated.model,
      fallbackUsed: generated.fallbackUsed,
      attempts: generated.attempts,
      cached: false
    });
  } catch (error) {
    return errorResponse(request, env, error);
  }
}
