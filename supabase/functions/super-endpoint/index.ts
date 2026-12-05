// BIMBO TV — cadastro e confirmação manual de pagamento.
// Secrets necessários: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.
// A service-role key fica exclusivamente nos secrets do Supabase.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ ok: false, error: "Método não permitido." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return reply({ ok: false, error: "Servidor sem SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY configurado." }, 500);
  }

  const bearer = req.headers.get("Authorization") || "";
  const accessToken = bearer.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!accessToken) return reply({ ok: false, error: "Sessão ausente. Entre novamente no painel administrativo." }, 401);

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Validar o JWT do usuário e, em seguida, sua autorização administrativa.
  const { data: userData, error: userError } = await db.auth.getUser(accessToken);
  if (userError || !userData.user) return reply({ ok: false, error: "Sessão inválida ou expirada." }, 401);

  const { data: admin, error: adminError } = await db
    .from("administradores").select("id,ativo").eq("id", userData.user.id).maybeSingle();
  if (adminError) return reply({ ok: false, error: "Falha ao validar a tabela administradores: " + adminError.message }, 500);
  if (!admin || admin.ativo !== true) return reply({ ok: false, error: "Operação permitida somente ao administrador ativo." }, 403);

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ ok: false, error: "Corpo da requisição inválido." }, 400);
  }

  // Bloqueio/desbloqueio administrativo do cliente. Desbloquear não renova
  // assinatura: só permite acesso quando a validade já está vigente.
  if (body.action === "set_client_status") {
    const authUserId = String(body.auth_user_id || "").trim();
    const status = String(body.status || "").trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(authUserId)) {
      return reply({ ok: false, error: "Identificador do cliente inválido." }, 400);
    }
    if (!["ativo", "bloqueado"].includes(status)) {
      return reply({ ok: false, error: "Status solicitado inválido." }, 400);
    }
    const { data: client, error: findError } = await db
      .from("clientes").select("auth_user_id,status,validade").eq("auth_user_id", authUserId).maybeSingle();
    if (findError) return reply({ ok: false, error: "Falha ao localizar cliente: " + findError.message }, 500);
    if (!client) return reply({ ok: false, error: "Cliente não encontrado." }, 404);
    if (status === "ativo" && (!client.validade || !Number.isFinite(new Date(client.validade).getTime()) || new Date(client.validade).getTime() <= Date.now())) {
      return reply({ ok: false, error: "Não é possível liberar: assinatura sem validade vigente. Confirme o pagamento para iniciar os 30 dias." }, 409);
    }
    const { data: updated, error: updateError } = await db.from("clientes")
      .update({ status }).eq("auth_user_id", authUserId)
      .select("auth_user_id,nome,status,validade").single();
    if (updateError || !updated) return reply({ ok: false, error: "Não foi possível atualizar o acesso: " + (updateError?.message || "registro não atualizado") }, 500);
    return reply({ ok: true, cliente: updated, mensagem: status === "ativo" ? "Acesso liberado; validade mantida." : "Acesso bloqueado." });
  }

  // A confirmação é manual. A validade começa na data da confirmação,
  // ou é estendida a partir da validade futura já existente.
  if (body.action === "confirm_payment") {
    const authUserId = String(body.auth_user_id || "").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(authUserId)) {
      return reply({ ok: false, error: "Identificador do cliente inválido." }, 400);
    }
    const { data: client, error: findError } = await db
      .from("clientes").select("auth_user_id,nome,status,validade")
      .eq("auth_user_id", authUserId).maybeSingle();
    if (findError) return reply({ ok: false, error: "Falha ao localizar cliente: " + findError.message }, 500);
    if (!client) return reply({ ok: false, error: "Cliente não encontrado." }, 404);

    const now = new Date();
    const oldExpiry = client.validade ? new Date(client.validade) : null;
    const base = oldExpiry && Number.isFinite(oldExpiry.getTime()) && oldExpiry > now ? oldExpiry : now;
    const newExpiry = new Date(base);
    newExpiry.setDate(newExpiry.getDate() + 30);

    const { data: updated, error: updateError } = await db
      .from("clientes")
      .update({ status: "ativo", validade: newExpiry.toISOString() })
      .eq("auth_user_id", authUserId)
      .select("auth_user_id,nome,status,validade").single();
    if (updateError || !updated) {
      return reply({ ok: false, error: "Não foi possível liberar o cliente: " + (updateError?.message || "registro não atualizado") }, 500);
    }
    return reply({ ok: true, cliente: updated, mensagem: "Pagamento confirmado; acesso liberado por 30 dias." });
  }

  // Cadastro de cliente. Não aceita validade enviada pelo navegador:
  // todo novo cadastro fica pendente, com validade NULL, até a confirmação.
  const nome = String(body.nome || "").trim();
  const whatsapp = String(body.whatsapp || "").replace(/\D/g, "");
  const dataNascimento = String(body.data_nascimento || "");
  const aniversarioTvAutorizado = body.aniversario_tv_autorizado === true;
  const email = String(body.email || "").trim().toLowerCase();
  const senha = String(body.senha || "");
  const limite = Number(body.limite_dispositivos);

  if (nome.length < 2 || nome.length > 120) return reply({ ok: false, error: "Informe um nome entre 2 e 120 caracteres." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ ok: false, error: "E-mail inválido." }, 400);
  if (senha.length < 8 || senha.length > 72) return reply({ ok: false, error: "A senha inicial deve ter entre 8 e 72 caracteres." }, 400);
  if (whatsapp.length < 10 || whatsapp.length > 15) return reply({ ok: false, error: "WhatsApp inválido. Informe DDI e DDD." }, 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataNascimento) || Number.isNaN(Date.parse(dataNascimento + "T12:00:00Z")) || new Date(dataNascimento + "T12:00:00Z").toISOString().slice(0,10) !== dataNascimento) return reply({ ok: false, error: "Informe uma data de nascimento válida." }, 400);
  if (!Number.isInteger(limite) || limite < 1 || limite > 5) return reply({ ok: false, error: "Limite de dispositivos inválido." }, 400);

  const { data: created, error: createError } = await db.auth.admin.createUser({
    email, password: senha, email_confirm: true,
    user_metadata: { nome, whatsapp, data_nascimento: dataNascimento, origem: "painel_administrativo_bimbo_tv" },
  });
  if (createError || !created.user) {
    const message = createError?.message || "Não foi possível criar a conta.";
    const duplicate = /already.*registered|already.*exists|duplicate/i.test(message);
    return reply({ ok: false, error: duplicate ? "Este e-mail já está cadastrado." : message }, duplicate ? 409 : 400);
  }

  const authUserId = created.user.id;
  const playlistToken = Array.from(crypto.getRandomValues(new Uint8Array(24)))
    .map((value) => value.toString(16).padStart(2, "0")).join("");

  const { data: client, error: insertError } = await db.from("clientes").insert({
    auth_user_id: authUserId,
    nome,
    whatsapp,
    data_nascimento: dataNascimento,
    aniversario_tv_autorizado: aniversarioTvAutorizado,
    status: "pendente",
    validade: null,
    limite_dispositivos: limite,
    playlist_token: playlistToken,
  }).select("id,auth_user_id,nome,whatsapp,data_nascimento,aniversario_tv_autorizado,status,validade,limite_dispositivos,playlist_token").single();

  if (insertError || !client) {
    // Evita conta Auth órfã se a inserção na tabela clientes falhar.
    await db.auth.admin.deleteUser(authUserId);
    return reply({
      ok: false,
      error: "Não foi possível gravar o cliente na tabela clientes. " +
        (insertError?.message || "Registro não retornado") +
        " Confira se a migração de validade NULL foi aplicada e se as colunas exigidas existem.",
    }, 500);
  }

  return reply({
    ok: true,
    cliente: { ...client, email },
    mensagem: "Cliente criado como PENDENTE. A validade começa após a confirmação manual do pagamento.",
  }, 201);
});
