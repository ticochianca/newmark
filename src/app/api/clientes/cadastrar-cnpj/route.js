// POST /api/clientes/cadastrar-cnpj  { cnpj, apelido?, emails?, status? }
// Cadastra o cliente direto com os dados da Receita (ex.: pagador de uma pendência do Inter).
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';
import { criarClienteDoCnpj } from '@/lib/clientesCadastro';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function POST(request) {
  const negado = await exigirLogin(request);
  if (negado) return negado;
  const b = await request.json().catch(() => ({}));
  const r = await criarClienteDoCnpj(supabaseAdmin, {
    cnpj: b.cnpj,
    apelido: b.apelido,
    emails: b.emails || [],
    status: ['Ativo', 'Prospect', 'Inativo'].includes(b.status) ? b.status : 'Ativo',
    observacoes: b.observacoes || 'Cadastrado a partir dos dados da Receita (pagamento identificado no Banco Inter).',
  });
  if (r.erro) return Response.json({ error: r.erro }, { status: 400 });
  return Response.json(r);
}
