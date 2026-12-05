// BIMBO TV — Xtream/M3U Plus API.
// Proxy HTTP(S) com reescrita de playlists HLS e limite aproximado de sessões.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type, range",
  "access-control-expose-headers": "content-length, content-range, accept-ranges",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});
const unauthorized = () => json({ user_info: { auth: 0, status: "Disabled", message: "Invalid credentials" } }, 401);
const denied = () => json({ error: "Limite de sessões simultâneas atingido." }, 429);

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function b64url(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromB64url(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}
function safeText(value: unknown, fallback = "") {
  return String(value ?? fallback).replace(/[\r\n\"]+/g, " ").trim();
}
function clientIp(req: Request) {
  // Supabase/edge proxy normalmente encaminha x-forwarded-for. Nunca usar como identidade forte.
  return (req.headers.get("x-forwarded-for") || req.headers.get("cf-connecting-ip") || "unknown").split(",")[0].trim();
}
function makeProxyUrl(base: string, username: string, password: string, id: string, target: string) {
  const u = new URL(`${base}/stream.php`);
  u.searchParams.set("username", username);
  u.searchParams.set("password", password);
  u.searchParams.set("id", id);
  u.searchParams.set("target", b64url(target));
  return u.toString();
}
function isUnsafeHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "metadata.google.internal") return true;
  // Bloqueia IPs literais privados/reservados para reduzir risco de SSRF.
  const parts = host.split(".");
  if (parts.length === 4 && parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255)) {
    const [a,b] = parts.map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127)) return true;
  }
  if (host === "::" || host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) return true;
  return false;
}

async function fetchSameHost(startUrl: URL, allowedHost: string, method: string, headers: Headers) {
  let current = new URL(startUrl);
  for (let hop = 0; hop <= 5; hop++) {
    if (!["http:", "https:"].includes(current.protocol) || current.username || current.password ||
        current.host.toLowerCase() !== allowedHost.toLowerCase() || isUnsafeHost(current.hostname)) {
      throw new Error("URL de origem/redirect não autorizada.");
    }
    const response = await fetch(current, { method, headers, redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    if (hop === 5) throw new Error("Redirecionamentos demais na fonte.");
    const next = new URL(location, current);
    if (next.host.toLowerCase() !== allowedHost.toLowerCase()) {
      throw new Error("Redirecionamento para host não autorizado.");
    }
    current = next;
  }
  throw new Error("Não foi possível resolver a fonte.");
}

function rewriteHls(body: string, upstreamUrl: URL, base: string, username: string, password: string, id: string) {
  return body.split(/\r?\n/).map(line => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith("#")) {
      // Reescreve URI="..." em chaves AES, mapas e playlists alternativas.
      return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
        try { return `URI="${makeProxyUrl(base, username, password, id, new URL(uri, upstreamUrl).toString())}"`; }
        catch { return `URI="${uri}"`; }
      });
    }
    try { return makeProxyUrl(base, username, password, id, new URL(trimmed, upstreamUrl).toString()); }
    catch { return line; }
  }).join("\n");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "Method not allowed" }, 405);

  const requestUrl = new URL(req.url);
  const username = (requestUrl.searchParams.get("username") || "").trim();
  const password = requestUrl.searchParams.get("password") || "";
  if (!username || !password || username.length > 100 || password.length > 200) return unauthorized();

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ error: "Configuração interna incompleta." }, 500);
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: client, error: clientErr } = await sb.from("clientes")
    .select("auth_user_id,nome,status,validade,limite_dispositivos,xtream_username,xtream_password_hash")
    .eq("xtream_username", username).maybeSingle();
  if (clientErr || !client || !client.xtream_password_hash) return unauthorized();

  const validStatus = String(client.status || "").toLowerCase() === "ativo";
  const expiry = client.validade ? new Date(client.validade).getTime() : 0;
  const validDate = Number.isFinite(expiry) && expiry > Date.now();
  const passOk = (await sha256(password)) === client.xtream_password_hash;
  if (!validStatus || !validDate || !passOk) return unauthorized();

  const origin = `${supabaseUrl}/functions/v1/xtream-api`;
  const path = requestUrl.pathname.toLowerCase();
  const isStream = path.endsWith("/stream.php") || requestUrl.searchParams.get("action") === "stream";

  if (isStream) {
    const channelId = requestUrl.searchParams.get("id") || "";
    const { data: channel, error } = await sb.from("m3u_canais")
      .select("id,nome,url").eq("id", channelId).maybeSingle();
    if (error || !channel?.url) return json({ error: "Stream not found" }, 404);

    let source: URL;
    let target: URL;
    try {
      source = new URL(channel.url);
      target = requestUrl.searchParams.has("target")
        ? new URL(fromB64url(requestUrl.searchParams.get("target")!))
        : source;
    } catch { return json({ error: "Invalid stream URL" }, 502); }
    if (!["http:", "https:"].includes(source.protocol) || !["http:", "https:"].includes(target.protocol) ||
        source.username || source.password || target.username || target.password || isUnsafeHost(source.hostname)) {
      return json({ error: "URL de stream não permitida" }, 502);
    }
    // Evita proxy aberto: segmentos e redirects precisam permanecer no host cadastrado.
    if (target.host.toLowerCase() !== source.host.toLowerCase() || isUnsafeHost(target.hostname)) {
      return json({ error: "URL HLS fora do host autorizado" }, 403);
    }

    const ua = (req.headers.get("user-agent") || "unknown").slice(0, 300);
    const fingerprint = await sha256(`${client.auth_user_id}|${clientIp(req)}|${ua}`);
    const { data: allowed, error: sessionError } = await sb.rpc("xtream_touch_session", {
      p_cliente_auth_user_id: client.auth_user_id,
      p_session_key: fingerprint,
      p_max_sessions: Number(client.limite_dispositivos || 1),
      p_ttl_seconds: 240,
    });
    if (sessionError) return json({ error: "Controle de sessões indisponível. Execute xtream_sessions.sql antes de publicar." }, 503);
    if (allowed !== true) return denied();

    try {
      const headers = new Headers({ "user-agent": "BIMBO-TV/1.1", "accept": "*/*" });
      const range = req.headers.get("range");
      if (range) headers.set("range", range);
      const upstreamResponse = await fetchSameHost(target, source.host, req.method, headers);
      if (!upstreamResponse.ok) return json({ error: `Upstream returned ${upstreamResponse.status}` }, 502);
      const contentType = (upstreamResponse.headers.get("content-type") || "").toLowerCase();
      const looksHls = contentType.includes("mpegurl") || /\.m3u8?($|\?)/i.test(target.pathname);
      const responseHeaders = new Headers(cors);
      responseHeaders.set("cache-control", "no-store");
      responseHeaders.set("content-type", looksHls ? "application/vnd.apple.mpegurl" : (upstreamResponse.headers.get("content-type") || "video/mp2t"));
      if (upstreamResponse.headers.has("content-range")) responseHeaders.set("content-range", upstreamResponse.headers.get("content-range")!);
      if (upstreamResponse.headers.has("accept-ranges")) responseHeaders.set("accept-ranges", upstreamResponse.headers.get("accept-ranges")!);
      if (req.method === "HEAD") return new Response(null, { status: upstreamResponse.status, headers: responseHeaders });
      if (!upstreamResponse.body) return json({ error: "A fonte não retornou conteúdo de reprodução." }, 502);
      if (looksHls) {
        const playlist = await upstreamResponse.text();
        return new Response(rewriteHls(playlist, target, origin, username, password, channelId), { status: 200, headers: responseHeaders });
      }
      return new Response(upstreamResponse.body, { status: upstreamResponse.status, headers: responseHeaders });
    } catch {
      return json({ error: "Não foi possível acessar a fonte autorizada." }, 502);
    }
  }

  const { data: channels, error: channelsErr } = await sb.from("m3u_canais")
    .select("id,nome,categoria,url,logo").order("criado_em", { ascending: true });
  if (channelsErr) return json({ error: "Unable to load channel catalog" }, 500);
  const list = channels || [];
  const categories = [...new Set(list.map(c => c.categoria).filter(Boolean))];
  const serverInfo = {
    url: requestUrl.host, port: "443", https_port: "443", server_protocol: "https",
    rtmp_port: "0", timezone: "America/Sao_Paulo", timestamp_now: Math.floor(Date.now() / 1000), time_now: new Date().toISOString(),
  };
  const userInfo = {
    username, password, message: "BIMBO TV", auth: 1, status: "Active",
    exp_date: String(Math.floor(expiry / 1000)), is_trial: "0", active_cons: "0", created_at: "0",
    max_connections: String(Math.max(1, Number(client.limite_dispositivos || 1))),
    allowed_output_formats: ["m3u8", "ts"],
  };

  if (path.endsWith("/player_api.php")) {
    const action = requestUrl.searchParams.get("action") || "";
    if (action === "get_live_categories") return json(categories.map((name, i) => ({ category_id: String(i + 1), category_name: name, parent_id: 0 })));
    if (action === "get_live_streams") return json(list.map((c, i) => ({
      num: i + 1, name: c.nome, stream_type: "live", stream_id: String(c.id), stream_icon: c.logo || "",
      epg_channel_id: "", added: "0", category_id: String(Math.max(1, categories.indexOf(c.categoria) + 1)),
      category_ids: [], container_extension: "m3u8",
      direct_source: `${origin}/stream.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&id=${encodeURIComponent(c.id)}`,
      custom_sid: "", tv_archive: 0, tv_archive_duration: 0,
    })));
    return json({ user_info: userInfo, server_info: serverInfo });
  }

  const lines = ["#EXTM3U"];
  for (const c of list) {
    const attrs = [
      `tvg-name="${safeText(c.nome)}"`, `group-title="${safeText(c.categoria, "Geral")}"`,
      c.logo ? `tvg-logo="${safeText(c.logo)}"` : "",
    ].filter(Boolean).join(" ");
    lines.push(`#EXTINF:-1 ${attrs},${safeText(c.nome, "Canal")}`);
    lines.push(`${origin}/stream.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&id=${encodeURIComponent(c.id)}`);
  }
  return new Response(lines.join("\n") + "\n", { headers: { ...cors, "content-type": "application/x-mpegURL; charset=utf-8", "cache-control": "no-store" } });
});
