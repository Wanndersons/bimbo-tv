import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
function validRows(value: unknown) {
  if (!Array.isArray(value) || value.length > 10000) throw new Error("Envie uma lista válida com até 10.000 itens.");
  return value.map((x: any) => {
    const nome = String(x?.nome || "").trim(), categoria = String(x?.categoria || "Geral").trim(), url = String(x?.url || "").trim(), logo = String(x?.logo || "").trim();
    if (!nome || !/^https?:\/\//i.test(url)) throw new Error("Cada item precisa de nome e URL HTTP/HTTPS válida.");
    return { nome, categoria, url, logo: /^https?:\/\//i.test(logo) ? logo : null };
  });
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ ok: false, error: "Método não permitido." }, 405);
  const url = Deno.env.get("SUPABASE_URL"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return reply({ ok: false, error: "Configuração do servidor incompleta." }, 500);
  const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return reply({ ok: false, error: "Entre com sua conta de administrador." }, 401);
  const token = auth.slice(7);
  const { data: userData, error: userErr } = await db.auth.getUser(token);
  if (userErr || !userData.user) return reply({ ok: false, error: "Sessão inválida. Entre novamente." }, 401);
  const { data: admin, error: adminErr } = await db.from("administradores").select("id,ativo").eq("id", userData.user.id).maybeSingle();
  if (adminErr || !admin?.ativo) return reply({ ok: false, error: "Somente o proprietário/administrador autorizado pode gerenciar a lista privada." }, 403);
  try {
    const body = await req.json(), action = String(body?.action || "");
    if (action === "replace_admin_private") {
      const rows = validRows(body.items);
      const { error: delErr } = await db.from("m3u_admin_privada").delete().not("id", "is", null);
      if (delErr) throw delErr;
      if (rows.length) { const { error } = await db.from("m3u_admin_privada").insert(rows); if (error) throw error; }
      return reply({ ok: true, count: rows.length, scope: "admin_private" });
    }
    if (action === "replace_client") {
      const clienteId = String(body.cliente_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(clienteId)) throw new Error("Cliente inválido.");
      const rows = validRows(body.items);
      const { data: cliente, error: clienteErr } = await db.from("clientes").select("id").eq("id", clienteId).maybeSingle();
      if (clienteErr) throw clienteErr;
      if (!cliente) throw new Error("Cliente não encontrado.");
      // A RPC valida todas as URLs e troca os vínculos em uma única transação.
      const { data: count, error: rpcErr } = await db.rpc("admin_substituir_lista_cliente", { p_cliente_id: clienteId, p_items: rows });
      if (rpcErr) throw rpcErr;
      return reply({ ok: true, count: Number(count || 0), cliente_id: clienteId });
    }
    if (action === "list_admin_private") {
      const { data, error } = await db.from("m3u_admin_privada").select("id,nome,categoria,url,logo").order("criado_em", { ascending: true });
      if (error) throw error; return reply({ ok: true, items: data || [] });
    }
    if (action === "list_client") {
      const clienteId = String(body.cliente_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(clienteId)) throw new Error("Cliente inválido.");
      const { data, error } = await db.from("cliente_m3u_canais").select("canal:m3u_canais(nome,categoria,url,logo)").eq("cliente_id", clienteId);
      if (error) throw error;
      return reply({ ok: true, items: (data || []).map((x: any) => x.canal).filter(Boolean) });
    }
    return reply({ ok: false, error: "Ação desconhecida." }, 400);
  } catch (e) { return reply({ ok: false, error: e?.message || "Falha ao processar listas." }, 400); }
});
