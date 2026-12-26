// Verificação de login nas rotas de API usadas pelo painel.
// O navegador envia Authorization: Bearer <access_token da sessão Supabase> (ver src/lib/apiFetch.js).
import { createClient } from '@supabase/supabase-js';
import { nivelPainel, atende } from '@/lib/permissoes.mjs';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// Retorna uma Response de erro (401/403) quando não autorizado; null quando pode seguir.
// admin: true exige perfil Administrador. areas + nivel: exige esse nível em pelo menos uma das áreas (tela Usuários).
export async function exigirLogin(request, { admin = false, areas = null, nivel = 'ver_proprio' } = {}) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return Response.json({ error: 'Faça login para continuar.' }, { status: 401 });

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) return Response.json({ error: 'Sessão inválida ou expirada. Faça login novamente.' }, { status: 401 });

  const { data: perfil } = await supabaseAdmin.from('profiles').select('perfil, ativo, permissoes').eq('id', data.user.id).single();
  if (!perfil || perfil.ativo === false) return Response.json({ error: 'Usuário sem acesso ao painel.' }, { status: 403 });
  if (admin && perfil.perfil !== 'Administrador') return Response.json({ error: 'Apenas administradores podem fazer isso.' }, { status: 403 });
  if (areas && !areas.some(a => atende(nivelPainel(perfil, a), nivel))) return Response.json({ error: 'Seu usuário não tem permissão para isso. Fale com o administrador.' }, { status: 403 });

  return null;
}
