// Registro dinâmico de cliente OAuth (RFC 7591) para o conector MCP "Newmark".
// Registrar um cliente não dá acesso a nada: o acesso só sai depois do login de um Administrador do painel.
import { supabaseAdmin } from '@/lib/agenteApi';
import { baseUrl, json, opcoes, erroOauth, httpsObrigatorio, redirectValida, aleatorio, hash } from '@/lib/mcpOauth';

export async function POST(request) {
  if (baseUrl(request).inseguro) return httpsObrigatorio();
  const b = await request.json().catch(() => null);
  if (!b || typeof b !== 'object') return erroOauth('invalid_client_metadata', 'corpo JSON inválido');
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 10 || !uris.every(redirectValida)) {
    return erroOauth('invalid_redirect_uri', 'redirect_uris deve ter de 1 a 10 URLs https (ou http://localhost)');
  }
  const metodo = b.token_endpoint_auth_method || 'none';
  if (!['none', 'client_secret_post', 'client_secret_basic'].includes(metodo)) return erroOauth('invalid_client_metadata', 'token_endpoint_auth_method não suportado');
  const grants = b.grant_types || ['authorization_code', 'refresh_token'];
  if (!Array.isArray(grants) || grants.some(g => !['authorization_code', 'refresh_token'].includes(g))) return erroOauth('invalid_client_metadata', 'grant_types não suportado');
  if (b.response_types && (!Array.isArray(b.response_types) || b.response_types.some(r => r !== 'code'))) return erroOauth('invalid_client_metadata', 'response_types deve ser ["code"]');

  const clientId = 'nmk_' + aleatorio(18);
  const segredo = metodo === 'none' ? null : aleatorio(32);
  const nome = String(b.client_name || 'Cliente MCP').slice(0, 100);
  const { error } = await supabaseAdmin.from('mcp_oauth_clientes').insert({ client_id: clientId, client_name: nome, redirect_uris: uris, segredo_hash: segredo ? hash(segredo) : null });
  if (error) return erroOauth('server_error', /mcp_oauth/.test(error.message) ? 'servidor MCP ainda não está ativo (rode migration_mcp.sql)' : 'não foi possível registrar', 500);
  return json({
    client_id: clientId, ...(segredo ? { client_secret: segredo, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: Math.floor(Date.now() / 1000), client_name: nome, redirect_uris: uris,
    grant_types: grants, response_types: ['code'], token_endpoint_auth_method: metodo,
  }, 201);
}
export const OPTIONS = opcoes;
