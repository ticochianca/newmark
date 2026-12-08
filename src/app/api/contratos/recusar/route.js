// POST /api/contratos/recusar  { contrato_id }
// Descarta um contrato lançado pelo Teco que ainda aguarda aprovação. O cliente continua cadastrado.
// Só Administrador.
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function POST(request) {
  const negado = await exigirLogin(request, { admin: true });
  if (negado) return negado;

  const b = await request.json().catch(() => ({}));
  const { data: contrato } = await supabaseAdmin.from('contratos').select('id, status').eq('id', b.contrato_id).single();
  if (!contrato) return Response.json({ error: 'contrato não encontrado' }, { status: 404 });
  if (contrato.status !== 'Aguardando aprovação') return Response.json({ error: 'só é possível recusar contratos aguardando aprovação' }, { status: 400 });

  // A pendência "Aprovar contrato" é apagada junto (on delete cascade)
  const { error } = await supabaseAdmin.from('contratos').delete().eq('id', contrato.id);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  return Response.json({ recusado: true });
}
