// fetch para as rotas /api do painel: envia o token da sessão logada (exigido por src/lib/authApi.js).
import { supabase } from '@/lib/supabase';

export async function apiFetch(url, options = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const headers = new Headers(options.headers || {});
  if (session?.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);
  return fetch(url, { ...options, headers });
}
