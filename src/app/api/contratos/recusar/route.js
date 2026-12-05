// POST /api/contratos/recusar  { contrato_id }
// Descarta um contrato lançado pelo Teco que ainda aguarda aprovação. Se o cliente foi criado só
// para essa proposta (e não tem outros contratos), apaga o cliente também. Só Administrador.
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function POST(request) {
  const negado = await exigirLogin(request, { admin: true });
  if (negado) return negado;

  const b = await request.json().catch(() => ({}));
  const { data: contrato } = await supabaseAdmin.from('contratos').select('id, cliente_id, status, rascunho').eq('id', b.contrato_id).single();
  if (!contrato) return Response.json({ error: 'contrato não encontrado' }, { status: 404 });
  if (contrato.status !== 'Aguardando aprovação') return Response.json({ error: 'só é possível recusar contratos aguardando aprovação' }, { status: 400 });

  // A pendência "Aprovar contrato" é apagada junto (on delete cascade)
  const { error } = await supabaseAdmin.from('contratos').delete().eq('id', contrato.id);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  let clienteApagado = false;
  if (contrato.rascunho?.cliente_criado) {
    const { count } = await supabaseAdmin.from('contratos').select('id', { count: 'exact', head: true }).eq('cliente_id', contrato.cliente_id);
    if (!count) {
      await supabaseAdmin.from('pendencias').update({ cliente_id: null }).eq('cliente_id', contrato.cliente_id);
      const { error: eCli } = await supabaseAdmin.from('clientes').delete().eq('id', contrato.cliente_id);
      clienteApagado = !eCli;
    }
  }
  return Response.json({ recusado: true, cliente_apagado: clienteApagado });
}
