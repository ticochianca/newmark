// OAuth 2.1 do servidor MCP "Newmark" (conector personalizado do claude.ai). O próprio painel é o servidor de
// autorização: registro dinâmico de cliente (RFC 7591), código de autorização com PKCE S256, tokens opacos
// guardados só como hash (tabelas de migration_mcp.sql). Quem autoriza é um Administrador ativo do painel.
// Ver MCP_NEWMARK.md.
import { createHash, randomBytes } from 'node:crypto';
import { supabaseAdmin } from '@/lib/agenteApi';

export const ESCOPO = 'newmark:leitura';
export const TTL_CODIGO = 10 * 60;            // 10 min
export const TTL_ACESSO = 60 * 60;            // 1 h
export const TTL_RENOVACAO = 30 * 24 * 3600;  // 30 dias

export const hash = (s) => createHash('sha256').update(String(s)).digest('hex');
export const aleatorio = (bytes = 32) => randomBytes(bytes).toString('base64url');
export { pkceConfere } from '@/lib/mcpPkce.mjs';

// URL pública do painel a partir do pedido. Só HTTPS (http apenas em localhost, para testes locais).
export function baseUrl(request) {
  const url = new URL(request.url);
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
  const proto = (request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '')).split(',')[0].trim();
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  return { base: `${local ? proto : 'https'}://${host}`, inseguro: proto !== 'https' && !local };
}
export const recursoMcp = (base) => `${base}/mcp`;
// "resource" (RFC 8707) aceito: o endpoint /mcp ou a raiz do painel
export const recursoValido = (r, base) => [recursoMcp(base), base, `${base}/`].includes(String(r || '').trim());

// Cabeçalho HTTP só aceita ASCII: tira acentos
const ascii = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').replace(/"/g, "'");

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version',
};
export const opcoes = () => new Response(null, { status: 204, headers: CORS });
export const json = (corpo, status = 200, extra = {}) =>
  Response.json(corpo, { status, headers: { ...CORS, 'Cache-Control': 'no-store', ...extra } });
export const erroOauth = (error, descricao, status = 400) => json({ error, error_description: descricao }, status);
export const httpsObrigatorio = () => json({ error: 'invalid_request', error_description: 'use HTTPS' }, 400);

// ── Metadados (descoberta) ────────────────────────────────────────────────────────────────────────
export const metadadosRecurso = (base) => ({
  resource: recursoMcp(base),
  authorization_servers: [base],
  scopes_supported: [ESCOPO],
  bearer_methods_supported: ['header'],
  resource_name: 'Newmark',
});
export const metadadosServidor = (base) => ({
  issuer: base,
  authorization_endpoint: `${base}/oauth/authorize`,
  token_endpoint: `${base}/api/oauth/token`,
  registration_endpoint: `${base}/api/oauth/register`,
  revocation_endpoint: `${base}/api/oauth/revoke`,
  scopes_supported: [ESCOPO],
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
  revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
});

// ── Registro dinâmico de cliente ──────────────────────────────────────────────────────────────────
// redirect_uri: HTTPS, ou http em localhost/127.0.0.1 (MCP Inspector local)
export function redirectValida(u) {
  try {
    const x = new URL(u);
    if (x.hash) return false;
    return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname));
  } catch { return false; }
}

// Usuário do painel pode usar o conector? Administrador ativo.
export async function usuarioAutorizado(usuarioId) {
  const { data } = await supabaseAdmin.from('profiles').select('id, nome, perfil, ativo').eq('id', usuarioId).maybeSingle();
  return data && data.ativo !== false && data.perfil === 'Administrador' ? data : null;
}

// Autenticação do cliente no token/revoke: público (sem segredo) ou segredo em post/basic
export async function autenticarCliente(request, campos) {
  let clientId = campos.client_id, segredo = campos.client_secret;
  const auth = request.headers.get('authorization') || '';
  if (/^Basic\s+/i.test(auth)) {
    const [id, sec] = Buffer.from(auth.replace(/^Basic\s+/i, ''), 'base64').toString().split(':');
    clientId = decodeURIComponent(id || ''); segredo = decodeURIComponent(sec || '');
  }
  if (!clientId) return { erro: erroOauth('invalid_client', 'client_id ausente', 401) };
  const { data: cliente } = await supabaseAdmin.from('mcp_oauth_clientes').select('*').eq('client_id', clientId).maybeSingle();
  if (!cliente) return { erro: erroOauth('invalid_client', 'cliente desconhecido', 401) };
  if (cliente.segredo_hash && hash(segredo || '') !== cliente.segredo_hash) return { erro: erroOauth('invalid_client', 'segredo do cliente inválido', 401) };
  return { cliente };
}

// Emite par acesso + renovação
export async function emitirTokens({ clientId, usuarioId, escopo, recurso }) {
  const acesso = aleatorio(), renovacao = aleatorio();
  const agora = Date.now();
  const { error } = await supabaseAdmin.from('mcp_oauth_tokens').insert([
    { token_hash: hash(acesso), tipo: 'acesso', client_id: clientId, usuario_id: usuarioId, escopo, recurso, expira_em: new Date(agora + TTL_ACESSO * 1000).toISOString() },
    { token_hash: hash(renovacao), tipo: 'renovacao', client_id: clientId, usuario_id: usuarioId, escopo, recurso, expira_em: new Date(agora + TTL_RENOVACAO * 1000).toISOString() },
  ]);
  if (error) throw new Error(error.message);
  return { access_token: acesso, token_type: 'Bearer', expires_in: TTL_ACESSO, refresh_token: renovacao, scope: escopo || ESCOPO };
}

// Valida o Bearer de um pedido ao /mcp. Devolve { usuario } ou { resposta } (401/403 com WWW-Authenticate).
export async function validarAcesso(request, base) {
  const meta = `${base}/.well-known/oauth-protected-resource/mcp`;
  const negar = (status, erro, descricao) => json(
    { error: erro || 'unauthorized', error_description: descricao },
    status,
    { 'WWW-Authenticate': `Bearer resource_metadata="${meta}"${erro ? `, error="${erro}", error_description="${ascii(descricao)}"` : ''}` },
  );
  const token = (request.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) return { resposta: negar(401, null, 'faça login para usar o conector Newmark') };
  const { data: t } = await supabaseAdmin.from('mcp_oauth_tokens').select('*').eq('token_hash', hash(token)).maybeSingle();
  if (!t || t.tipo !== 'acesso' || t.revogado || Date.parse(t.expira_em) <= Date.now()) {
    return { resposta: negar(401, 'invalid_token', 'token inválido ou expirado') };
  }
  if (t.recurso && !recursoValido(t.recurso, base)) return { resposta: negar(401, 'invalid_token', 'token emitido para outro recurso') };
  const usuario = await usuarioAutorizado(t.usuario_id);
  if (!usuario) return { resposta: negar(403, 'insufficient_scope', 'usuário sem permissão no painel') };
  return { usuario };
}
