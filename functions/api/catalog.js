export async function onRequest(context) {
  const { request, env } = context;
  const cors = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };
  const json = (data, status=200) => new Response(JSON.stringify(data), { status, headers: cors });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (!env.DB) return json({ error: "Binding D1 DB não configurado no Cloudflare." }, 503);
  try {
    if (request.method === "GET") {
      const result = await env.DB.prepare(
        "SELECT id, title, org, cargo, bank, payload, updated_at FROM shared_exam_packs ORDER BY updated_at DESC"
      ).all();
      const packs = (result.results || []).map(row => {
        let pack;
        try { pack = JSON.parse(row.payload); } catch { return null; }
        return { id: row.id, title: row.title, org: row.org, cargo: row.cargo, bank: row.bank, updatedAt: row.updated_at, pack };
      }).filter(Boolean);
      return json({ ok: true, packs });
    }
    if (request.method !== "POST" && request.method !== "DELETE") return json({ error: "Método não permitido." }, 405);
    if (request.method === "POST") {
      const body = await request.json();
      const pack = body?.pack;
      if (!pack || typeof pack !== "object" || !pack.id || !pack.title || !Array.isArray(pack.modules)) return json({ error: "Pacote inválido." }, 400);
      const payload = JSON.stringify(pack);
      if (payload.length > 850000) return json({ error: "Pacote muito grande para uma única gravação. Reduza o conteúdo do edital." }, 413);
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO shared_exam_packs (id,title,org,cargo,bank,payload,created_at,updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?7)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title,org=excluded.org,cargo=excluded.cargo,bank=excluded.bank,payload=excluded.payload,updated_at=excluded.updated_at`
      ).bind(String(pack.id),String(pack.title),String(pack.org||""),String(pack.cargo||""),String(pack.bank||""),payload,now).run();
      return json({ ok: true, id: pack.id, updatedAt: now });
    }
    const body = await request.json();
    const id = String(body?.id || "");
    if (!id) return json({ error: "ID do edital ausente." }, 400);
    await env.DB.prepare("DELETE FROM shared_exam_packs WHERE id=?1").bind(id).run();
    return json({ ok: true, id });
  } catch (error) {
    return json({ error: "Erro ao acessar biblioteca central: " + (error?.message || "falha desconhecida") }, 500);
  }
}
