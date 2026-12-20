// Autorização OAuth 2.1 do conector MCP (chamado pela tela /oauth/authorize, depois do login no painel).
//   GET  ?client_id&redirect_uri&response_type&code_challenge&code_challenge_method&resource → valida e devolve o nome do cliente
//   POST { ...mesmos parâmetros, state?, scope?, decisao: "permitir"|"negar" } com Authorization: Bearer <sessão do painel>
//        → { redirect } para o redirect_uri do cliente, com ?code=… (ou ?error=access_denied) e o state
import { supabaseAdmin } from '@/lib/agenteApi';
import { baseUrl, json, httpsObrigatorio, ESCOPO, TTL_CODIGO, aleatorio, hash, recursoValido, recursoMcp, usuarioAutorizado } from '@/lib/mcpOauth';

// Erros antes de confiar no redirect_uri são mostrados na tela (nunca redireciona para URL não registrada)
async function validar(p, base) {
  if (!p.client_id) return { erro: 'client_id ausente' };
  const { data: cliente, error } = await supabaseAdmin.from('mcp_oauth_clientes').select('client_id, client_name, redirect_uris').eq('client_id', p.client_id).maybeSingle();
  if (error) return { erro: /mcp_oauth/.test(error.message) ? 'servidor MCP ainda não está ativo (rode migration_mcp.sql)' : 'erro ao consultar o cliente' };
  if (!cliente) return { erro: 'cliente OAuth desconhecido; registre o conector de novo' };
  if (!p.redirect_uri || !cliente.redirect_uris.includes(p.redirect_uri)) return { erro: 'redirect_uri não registrado para esse cliente' };
  const voltar = (params) => {
    const u = new URL(p.redirect_uri);
    Object.entries({ ...params, ...(p.state ? { state: p.state } : {}) }).forEach(([k, v]) => u.searchParams.set(k, v));
    return u.toString();
  };
  if (p.response_type !== 'code') return { cliente, redirectErro: voltar({ error: 'unsupported_response_type' }) };
  if (!p.code_challenge || p.code_challenge_method !== 'S256') return { cliente, redirectErro: voltar({ error: 'invalid_request', error_description: 'PKCE S256 obrigatório' }) };
  if (p.resource && !recursoValido(p.resource, base)) return { cliente, redirectErro: voltar({ error: 'invalid_target' }) };
  return { cliente, voltar };
}

export async function GET(request) {
  const { base, inseguro } = baseUrl(request);
  if (inseguro) return httpsObrigatorio();
  const p = Object.fromEntries(new URL(request.url).searchParams);
  const v = await validar(p, base);
  if (v.erro) return json({ ok: false, erro: v.erro }, 400);
  if (v.redirectErro) return json({ ok: false, redirect: v.redirectErro }, 400);
  return json({ ok: true, client_name: v.cliente.client_name || 'Cliente MCP', recurso: recursoMcp(base) });
}

export async function POST(request) {
  const { base, inseguro } = baseUrl(request);
  if (inseguro) return httpsObrigatorio();
  const p = (await request.json().catch(() => null)) || {};
  const v = await validar(p, base);
  if (v.erro) return json({ ok: false, erro: v.erro }, 400);
  if (v.redirectErro) return json({ ok: false, redirect: v.redirectErro }, 400);

  // Login do painel (sessão Supabase do navegador)
  const sessao = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = sessao ? await supabaseAdmin.auth.getUser(sessao) : { data: null };
  if (!u?.user) return json({ ok: false, erro: 'faça login no painel' }, 401);
  if (!(await usuarioAutorizado(u.user.id))) return json({ ok: false, erro: 'só Administradores ativos do painel podem autorizar o conector' }, 403);

  if (p.decisao !== 'permitir') return json({ ok: true, redirect: v.voltar({ error: 'access_denied' }) });

  const codigo = aleatorio();
  const { error } = await supabaseAdmin.from('mcp_oauth_codigos').insert({
    codigo_hash: hash(codigo), client_id: v.cliente.client_id, usuario_id: u.user.id, redirect_uri: p.redirect_uri,
    code_challenge: p.code_challenge, escopo: ESCOPO, recurso: p.resource || recursoMcp(base),
    expira_em: new Date(Date.now() + TTL_CODIGO * 1000).toISOString(),
  });
  if (error) return json({ ok: false, erro: 'não foi possível autorizar agora' }, 500);
  return json({ ok: true, redirect: v.voltar({ code: codigo }) });
}
