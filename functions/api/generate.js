import { ApiError, preflight, assertOrigin, readJson, enforceLimits, callGemini, jsonResponse, errorResponse } from "../_lib.js";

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
    const result = await callGemini(env, prompt, { temperature: 0.7, timeout: 50000 });
    return jsonResponse(request, env, { result });
  } catch (error) {
    return errorResponse(request, env, error);
  }
}
