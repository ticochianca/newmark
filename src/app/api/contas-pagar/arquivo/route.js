// POST /api/contas-pagar/arquivo  (multipart: conta_id, tipo = documento | comprovante, arquivo)
// Anexa o boleto/cobrança ou o comprovante de pagamento a uma conta a pagar. Só Administrador.
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';
import { validarArquivo, salvarArquivo } from '@/lib/pedidoArquivo';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function POST(request) {
  const negado = await exigirLogin(request, { areas: ['contas_pagar'], nivel: 'alterar' });
  if (negado) return negado;
  const fd = await request.formData().catch(() => null);
  const contaId = fd?.get('conta_id');
  const tipo = fd?.get('tipo');
  const f = fd?.get('arquivo');
  if (!contaId || !['documento', 'comprovante'].includes(tipo) || !f || typeof f === 'string') {
    return Response.json({ error: 'parâmetros inválidos' }, { status: 400 });
  }
  const arq = { buffer: Buffer.from(await f.arrayBuffer()), ext: (f.name.split('.').pop() || '').toLowerCase(), tipo: f.type };
  const erro = validarArquivo(arq, tipo);
  if (erro) return Response.json({ error: erro }, { status: 400 });
  try {
    const url = await salvarArquivo(supabaseAdmin, `contas-pagar/${contaId}/${tipo}`, arq);
    const { error } = await supabaseAdmin.from('contas_pagar').update({ [`${tipo}_url`]: url, updated_at: new Date().toISOString() }).eq('id', contaId);
    if (error) throw error;
    return Response.json({ url });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
