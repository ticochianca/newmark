// POST /api/contratos/aprovar  { contrato_id, titulo?, cobranca?, alocacao?, prospeccao?, percentual_retencao? }
// Aprova um contrato lançado pelo Teco: usa o rascunho (ou os ajustes enviados pela tela), gera as
// parcelas, grava alocação e prospecção, ativa o contrato e o cliente e conclui a pendência.
// Só Administrador. A lógica fica em src/lib/aprovacaoContrato.js (a mesma usada pelo Teco).
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';
import { aprovarContrato } from '@/lib/aprovacaoContrato';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function POST(request) {
  const negado = await exigirLogin(request, { admin: true });
  if (negado) return negado;

  const b = await request.json().catch(() => ({}));
  const { data: { user } } = await supabaseAdmin.auth.getUser((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  const { data: perfil } = await supabaseAdmin.from('profiles').select('nome').eq('id', user.id).single();

  const { contrato_id, ...ajustes } = b;
  const r = await aprovarContrato(supabaseAdmin, contrato_id, ajustes, perfil?.nome || 'Administrador');
  return Response.json(r.body, { status: r.status });
}
