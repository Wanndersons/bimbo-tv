/**
 * BIMBO TV — TESTE REAL DE SUPABASE + NETLIFY (somente leitura)
 * Requer Node.js 18+.
 * Uso: node .\TESTAR_BIMBO_TV_REAL.mjs
 * Opcional: defina BIMBO_ADMIN_ACCESS_TOKEN com o access_token de uma sessão admin.
 * Não cria clientes, não altera o banco e não publica deploy.
 */
const C = {
  site: 'https://bimbotv.com.br',
  sb: 'https://ifhmnznfdfupimlrbfid.supabase.co',
  anon: 'sb_publishable_mb7f89_PecpkEBihWWkfCQ_WmGE68rz',
  fn: ['super-endpoint','device-auth','playlist-m3u','listas-admin','xtream-admin','xtream-api','admin-login']
};
const token = process.env.BIMBO_ADMIN_ACCESS_TOKEN?.trim() || '';
const origin = new URL(C.site).origin;
const results = [];
function log(name, ok, detail) {
  results.push(ok);
  console.log(`[${ok ? 'PASSOU' : 'FALHOU'}] ${name} — ${detail}`);
}
async function test(name, url, options, expected) {
  try {
    const r = await fetch(url, { ...options, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const body = (await r.text()).replace(/\s+/g, ' ').slice(0, 160);
    log(name, expected.includes(r.status), `HTTP ${r.status}${body ? `; ${body}` : ''}`);
    return r.status;
  } catch (e) { log(name, false, e.message); return 0; }
}
console.log('\n=== BIMBO TV | TESTE REAL WEB ===');
console.log('Site:', C.site, '| Supabase:', C.sb);
console.log('Modo:', token ? 'com sessão admin' : 'sem sessão admin');
console.log('Todos os testes são não destrutivos.\n');
await test('Site WEB publicado', C.site, { method: 'GET' }, [200]);
await test('Supabase Auth', `${C.sb}/auth/v1/health`, { headers: { apikey: C.anon } }, [200]);
await test('Supabase REST', `${C.sb}/rest/v1/`, { headers: { apikey: C.anon } }, [200, 401, 404]);
for (const name of C.fn) {
  await test(`Edge Function ${name} (preflight)`, `${C.sb}/functions/v1/${name}`, {
    method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' }
  }, [200, 204]);
}
await test('super-endpoint rejeita chamada sem sessão', `${C.sb}/functions/v1/super-endpoint`, {
  method: 'POST', headers: { apikey: C.anon, 'Content-Type': 'application/json', Origin: origin },
  body: JSON.stringify({ action: '__diagnostico_sem_mutacao__' })
}, [401]);
await test('Netlify publish-code CORS', `${C.site}/.netlify/functions/publish-code`, {
  method: 'OPTIONS', headers: { Origin: origin }
}, [200]);
await test('Netlify publish-code rejeita GET', `${C.site}/.netlify/functions/publish-code`, {
  method: 'GET', headers: { Origin: origin }
}, [405]);
if (token) {
  // HTML inválido propositalmente: se retornar 422, autenticação e autorização
  // passaram, mas o código para antes de criar qualquer deploy.
  await test('Netlify reconhece sessão e permissão admin (sem publicar)', `${C.site}/.netlify/functions/publish-code`, {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ html: 'TESTE BIMBO TV — NÃO PUBLICAR' })
  }, [422]);
  await test('Supabase reconhece sessão admin (sem executar ação)', `${C.sb}/functions/v1/super-endpoint`, {
    method: 'POST', headers: { apikey: C.anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ action: '__diagnostico_sem_mutacao__' })
  }, [400]);
} else {
  console.log('[AVISO] Teste de permissão admin não executado. Defina BIMBO_ADMIN_ACCESS_TOKEN com o access_token de uma sessão administrativa.');
}
const passed = results.filter(x => x === true).length;
const failed = results.filter(x => x === false).length;
console.log(`\nRESUMO: ${passed} passaram; ${failed} falharam.`);
if (failed) console.log('RESULTADO: NÃO HOMOLOGADO — corrija as falhas antes de publicar.');
else if (!token) console.log('RESULTADO: conectividade básica aprovada; falta validar permissão admin com sessão real.');
else console.log('RESULTADO: todos os testes deste roteiro passaram. Isso ainda não comprova os fluxos completos de negócio.');
console.log('Este roteiro não testa cadastro/pagamento real, RLS completa, dados de clientes, listas ou reprodução de canais.');
process.exitCode = failed ? 1 : 0;
