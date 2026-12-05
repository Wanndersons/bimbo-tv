import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function clean(value: unknown) {
  return String(value ?? "").replace(/[\r\n"]/g, " ").trim();
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") {
    return new Response("Método não permitido", { status: 405, headers: cors });
  }

  const url = new URL(req.url);
  const token = (url.searchParams.get("token") || "").trim();
  if (!/^[a-f0-9]{48}$/i.test(token)) {
    return new Response("Token inválido.", { status: 401, headers: cors });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return new Response("Configuração do servidor incompleta.", { status: 500, headers: cors });
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: cliente, error: clienteError } = await admin
    .from("clientes")
    .select("id,status,validade")
    .eq("playlist_token", token)
    .maybeSingle();

  if (clienteError) {
    console.error("Falha ao validar cliente:", clienteError.message);
    return new Response("Falha ao validar acesso.", { status: 500, headers: cors });
  }
  if (!cliente) return new Response("Acesso não encontrado.", { status: 403, headers: cors });

  const status = String(cliente.status || "").toLowerCase();
  const validade = cliente.validade ? new Date(cliente.validade).getTime() : 0;
  if (status !== "ativo" || !Number.isFinite(validade) || validade <= Date.now()) {
    return new Response("Acesso bloqueado ou assinatura vencida.", { status: 403, headers: cors });
  }

  // Entrega estritamente os canais associados ao cliente identificado pelo token.
  const { data: vinculados, error: canaisError } = await admin
    .from("cliente_m3u_canais")
    .select("canal:m3u_canais(nome,categoria,url,logo)")
    .eq("cliente_id", cliente.id);
  const canais = (vinculados || []).map((item: any) => item.canal).filter(Boolean);

  if (canaisError) {
    console.error("Falha ao carregar canais:", canaisError.message);
    return new Response("Não foi possível carregar a lista.", { status: 500, headers: cors });
  }

  const linhas = ["#EXTM3U"];
  for (const canal of canais || []) {
    const stream = String(canal.url || "").trim();
    if (!/^https?:\/\//i.test(stream)) continue;
    const nome = clean(canal.nome) || "Canal";
    const categoria = clean(canal.categoria) || "Geral";
    const logo = String(canal.logo || "").trim();
    const logoAttr = /^https?:\/\//i.test(logo) ? ` tvg-logo="${clean(logo)}"` : "";
    linhas.push(`#EXTINF:-1 tvg-name="${nome}" group-title="${categoria}"${logoAttr},${nome}`);
    linhas.push(stream);
  }

  return new Response(linhas.join("\n") + "\n", {
    status: 200,
    headers: {
      ...cors,
      "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
      "Content-Disposition": 'inline; filename="bimbo_tv.m3u"',
      "Cache-Control": "no-store",
    },
  });
});
