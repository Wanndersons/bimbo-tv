import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const adminEmail = Deno.env.get("BIMBO_ADMIN_AUTH_EMAIL");
  if (!url || !anonKey || !adminEmail) return json({ error: "Configuração protegida do administrador incompleta." }, 503);

  let body: { username?: string; password?: string };
  try { body = await req.json(); } catch { return json({ error: "Requisição inválida." }, 400); }
  if (String(body.username || "").trim().toLowerCase() !== "bimbo320@") return json({ error: "Usuário inválido." }, 401);
  const password = String(body.password || "");
  if (!password || password.length > 256) return json({ error: "Credenciais inválidas." }, 401);

  const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await authClient.auth.signInWithPassword({ email: adminEmail, password });
  if (error || !data.session || !data.user) return json({ error: "Usuário ou senha não conferem." }, 401);
  return json({ session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token }, user: { id: data.user.id } });
});
