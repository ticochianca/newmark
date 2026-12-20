// Endpoint de token OAuth 2.1: authorization_code (com PKCE S256) e refresh_token (com rotação).
import { supabaseAdmin } from '@/lib/agenteApi';
import { baseUrl, json, opcoes, erroOauth, httpsObrigatorio, hash, pkceConfere, autenticarCliente, emitirTokens, usuarioAutorizado } from '@/lib/mcpOauth';

async function lerCampos(request) {
  const ct = request.headers.get('content-type') || '';
  if (ct.includes('application/json')) return (await request.json().catch(() => ({}))) || {};
  return Object.fromEntries(new URLSearchParams(await request.text()));
}

export async function POST(request) {
  if (baseUrl(request).inseguro) return httpsObrigatorio();
  const f = await lerCampos(request);
  const { cliente, erro } = await autenticarCliente(request, f);
  if (erro) return erro;

  if (f.grant_type === 'authorization_code') {
    if (!f.code || !f.code_verifier) return erroOauth('invalid_request', 'code e code_verifier são obrigatórios');
    // Uso único: marca como usado na mesma operação que lê
    const { data: cod } = await supabaseAdmin.from('mcp_oauth_codigos').update({ usado: true })
      .eq('codigo_hash', hash(f.code)).eq('usado', false).select('*').maybeSingle();
    if (!cod || Date.parse(cod.expira_em) <= Date.now()) return erroOauth('invalid_grant', 'código inválido, expirado ou já usado');
    if (cod.client_id !== cliente.client_id) return erroOauth('invalid_grant', 'código de outro cliente');
    if (f.redirect_uri && f.redirect_uri !== cod.redirect_uri) return erroOauth('invalid_grant', 'redirect_uri diferente da autorização');
    if (!pkceConfere(f.code_verifier, cod.code_challenge)) return erroOauth('invalid_grant', 'code_verifier não confere (PKCE)');
    if (f.resource && cod.recurso && f.resource !== cod.recurso) return erroOauth('invalid_target', 'resource diferente da autorização');
    if (!(await usuarioAutorizado(cod.usuario_id))) return erroOauth('access_denied', 'usuário sem permissão no painel');
    return json(await emitirTokens({ clientId: cliente.client_id, usuarioId: cod.usuario_id, escopo: cod.escopo, recurso: cod.recurso }));
  }

  if (f.grant_type === 'refresh_token') {
    if (!f.refresh_token) return erroOauth('invalid_request', 'refresh_token é obrigatório');
    const { data: t } = await supabaseAdmin.from('mcp_oauth_tokens').update({ revogado: true })
      .eq('token_hash', hash(f.refresh_token)).eq('tipo', 'renovacao').eq('revogado', false).select('*').maybeSingle();
    if (!t || Date.parse(t.expira_em) <= Date.now() || t.client_id !== cliente.client_id) return erroOauth('invalid_grant', 'refresh_token inválido ou expirado');
    if (!(await usuarioAutorizado(t.usuario_id))) return erroOauth('access_denied', 'usuário sem permissão no painel');
    return json(await emitirTokens({ clientId: cliente.client_id, usuarioId: t.usuario_id, escopo: t.escopo, recurso: t.recurso }));
  }

  return erroOauth('unsupported_grant_type', 'use authorization_code ou refresh_token');
}
export const OPTIONS = opcoes;
