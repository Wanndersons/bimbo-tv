// BIMBO TV - Geração segura de credenciais Xtream individuais.
// A senha em texto puro é retornada somente nesta resposta e nunca é armazenada.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});

function randomHex(bytes = 8) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return [...data].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Método não permitido." }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return reply({ error: "Faça login como administrador." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) return reply({ error: "Configure SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY nos secrets da função." }, 500);

    const caller = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } }, auth: { persistSession: false },
    });
    const { data: authData, error: authError } = await caller.auth.getUser();
    if (authError || !authData.user) return reply({ error: "Sessão inválida. Entre novamente." }, 401);

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const { data: adminRow, error: adminError } = await admin.from("administradores")
      .select("id,ativo").eq("id", authData.user.id).maybeSingle();
    if (adminError) return reply({ error: "Não foi possível validar o administrador: " + adminError.message }, 500);
    if (!adminRow || adminRow.ativo !== true) return reply({ error: "Somente um administrador ativo pode gerar acessos Xtream." }, 403);

    const body = await req.json();
    const clienteId = String(body.cliente_id || "").trim();
    if (!clienteId || clienteId.length > 100) return reply({ error: "Informe o cliente que receberá o acesso." }, 400);

    const { data: cliente, error: clienteError } = await admin.from("clientes")
      .select("auth_user_id,nome,xtream_username").eq("auth_user_id", clienteId).maybeSingle();
    if (clienteError) return reply({ error: "Falha ao localizar cliente: " + clienteError.message }, 500);
    if (!cliente) return reply({ error: "Cliente não encontrado." }, 404);

    // Até cinco tentativas para garantir username exclusivo pelo índice único.
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const username = "bimbo" + randomHex(5);
      const password = randomHex(12);
      const passwordHash = await sha256(password);
      const { error: updateError } = await admin.from("clientes").update({
        xtream_username: username,
        xtream_password_hash: passwordHash,
      }).eq("auth_user_id", clienteId);

      if (!updateError) {
        return reply({ ok: true, cliente_id: clienteId, nome: cliente.nome, username, password }, 200);
      }
      if (updateError.code !== "23505") {
        return reply({ error: "Não foi possível gravar as credenciais Xtream: " + updateError.message }, 500);
      }
    }
    return reply({ error: "Não foi possível reservar um login exclusivo. Tente novamente." }, 503);
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "Erro interno ao gerar credenciais." }, 500);
  }
});
