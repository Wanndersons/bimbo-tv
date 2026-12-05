import crypto from 'node:crypto';

const ALLOWED_ORIGIN = process.env.EDITOR_ALLOWED_ORIGIN || 'https://bimbotv.com.br';

const json = (body, statusCode = 200, origin = ALLOWED_ORIGIN) => ({
  statusCode,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'vary': 'Origin',
    ...(origin === ALLOWED_ORIGIN ? { 'access-control-allow-origin': ALLOWED_ORIGIN } : {}),
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'POST, OPTIONS'
  },
  body: JSON.stringify(body)
});

export async function handler(event) {
  const requestOrigin = event.headers.origin || event.headers.Origin || '';
  if (requestOrigin && requestOrigin !== ALLOWED_ORIGIN) return json({ error: 'Origem não autorizada.' }, 403, '');
  if (event.httpMethod === 'OPTIONS') return json({ ok: true }, 200, requestOrigin || ALLOWED_ORIGIN);
  if (event.httpMethod !== 'POST') return json({ error: 'Método não permitido.' }, 405);

  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const netlifyToken = process.env.NETLIFY_AUTH_TOKEN;
  const siteId = process.env.NETLIFY_SITE_ID;
  if (!supabaseUrl || !anonKey || !netlifyToken || !siteId) {
    return json({ error: 'Configuração protegida incompleta no servidor.' }, 503);
  }

  const authorization = event.headers.authorization || event.headers.Authorization || '';
  if (!authorization.startsWith('Bearer ')) return json({ error: 'Sessão administrativa necessária.' }, 401);
  const accessToken = authorization.slice(7);

  try {
    const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, authorization: `Bearer ${accessToken}` }
    });
    if (!userResponse.ok) return json({ error: 'Sessão inválida ou expirada.' }, 401);
    const user = await userResponse.json();

    const adminResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/is_admin`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json'
      },
      body: '{}'
    });
    if (!adminResponse.ok) return json({ error: 'Não foi possível validar a permissão administrativa.' }, 403);
    if (await adminResponse.json() !== true) return json({ error: 'Acesso exclusivo do administrador.' }, 403);

    let payload;
    try { payload = JSON.parse(event.body || '{}'); } catch { return json({ error: 'Conteúdo inválido.' }, 400); }
    const html = payload.html;
    if (typeof html !== 'string' || !html.trim()) return json({ error: 'O arquivo HTML está vazio.' }, 400);
    if (Buffer.byteLength(html, 'utf8') > 2_000_000) return json({ error: 'O arquivo ultrapassa o limite de 2 MB.' }, 413);
    if (!/<html[\s>]/i.test(html) || !/<\/html\s*>/i.test(html)) return json({ error: 'HTML incompleto: confira as tags html.' }, 422);

    const content = Buffer.from(html, 'utf8');
    const digest = crypto.createHash('sha1').update(content).digest('hex');

    // Preserve the complete current deploy manifest. Creating a deploy with only
    // index.html would otherwise omit the site's images, scripts and other assets.
    const latestResponse = await fetch(`https://api.netlify.com/api/v1/sites/${encodeURIComponent(siteId)}/deploys?per_page=1`, {
      headers: { authorization: `Bearer ${netlifyToken}` }
    });
    if (!latestResponse.ok) return json({ error: 'Não foi possível ler a versão atual do site; publicação cancelada para proteger os arquivos.' }, 502);
    const latestList = await latestResponse.json();
    const latest = Array.isArray(latestList) ? latestList[0] : null;
    if (!latest?.id) return json({ error: 'Nenhuma publicação anterior encontrada para preservar os arquivos. Publicação cancelada.' }, 409);

    const filesResponse = await fetch(`https://api.netlify.com/api/v1/deploys/${encodeURIComponent(latest.id)}/files`, {
      headers: { authorization: `Bearer ${netlifyToken}` }
    });
    if (!filesResponse.ok) return json({ error: 'Não foi possível obter os arquivos da versão atual; publicação cancelada.' }, 502);
    const previousFiles = await filesResponse.json();
    const files = {};
    for (const file of (Array.isArray(previousFiles) ? previousFiles : [])) {
      if (file.path && file.sha) files[file.path.startsWith('/') ? file.path : `/${file.path}`] = file.sha;
    }
    if (!Object.keys(files).length) return json({ error: 'Manifesto da versão atual vazio; publicação cancelada para evitar apagar o site.' }, 409);
    files['/index.html'] = digest;

    const deployResponse = await fetch(`https://api.netlify.com/api/v1/sites/${encodeURIComponent(siteId)}/deploys`, {
      method: 'POST',
      headers: { authorization: `Bearer ${netlifyToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ files, draft: false, title: `BIMBO TV editor ${new Date().toISOString()}` })
    });
    const deploy = await deployResponse.json().catch(() => ({}));
    if (!deployResponse.ok || !deploy.id) return json({ error: deploy.message || 'Netlify não aceitou a publicação.' }, 502);

    const uploadResponse = await fetch(`https://api.netlify.com/api/v1/deploys/${encodeURIComponent(deploy.id)}/files/index.html`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${netlifyToken}`, 'content-type': 'application/octet-stream' },
      body: content
    });
    if (!uploadResponse.ok) {
      const detail = await uploadResponse.text().catch(() => '');
      return json({ error: 'Deploy criado, mas o envio do HTML falhou. Confira o deploy no Netlify.', deploy_id: deploy.id, detail: detail.slice(0, 300) }, 502);
    }

    return json({ ok: true, deploy_id: deploy.id, state: deploy.state || 'uploading', user_id: user.id, message: 'Arquivo enviado ao Netlify. Aguarde o processamento do deploy.' }, 202);
  } catch (error) {
    return json({ error: 'Falha interna ao publicar.', detail: String(error?.message || error).slice(0, 300) }, 500);
  }
}
