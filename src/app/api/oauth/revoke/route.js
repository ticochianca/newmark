// Revogação de token (RFC 7009). Revogar o refresh_token também derruba os tokens de acesso desse cliente/usuário.
import { supabaseAdmin } from '@/lib/agenteApi';
import { baseUrl, opcoes, httpsObrigatorio, hash, autenticarCliente, CORS } from '@/lib/mcpOauth';

export async function POST(request) {
  if (baseUrl(request).inseguro) return httpsObrigatorio();
  const ct = request.headers.get('content-type') || '';
  const f = ct.includes('application/json') ? (await request.json().catch(() => ({}))) || {} : Object.fromEntries(new URLSearchParams(await request.text()));
  const { cliente, erro } = await autenticarCliente(request, f);
  if (erro) return erro;
  if (f.token) {
    const { data: t } = await supabaseAdmin.from('mcp_oauth_tokens').update({ revogado: true })
      .eq('token_hash', hash(f.token)).eq('client_id', cliente.client_id).select('tipo, usuario_id').maybeSingle();
    if (t?.tipo === 'renovacao') {
      await supabaseAdmin.from('mcp_oauth_tokens').update({ revogado: true }).eq('client_id', cliente.client_id).eq('usuario_id', t.usuario_id);
    }
  }
  return new Response(null, { status: 200, headers: CORS }); // RFC 7009: sempre 200
}
export const OPTIONS = opcoes;
