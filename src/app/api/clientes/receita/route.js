// POST /api/clientes/receita  { cnpj }
// Dados da Receita para preencher o formulário de cliente; diz se o CNPJ já está cadastrado.
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';
import { dadosReceita, clientePorCnpj } from '@/lib/clientesCadastro';
import { soDigitos } from '@/lib/cnpj';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function POST(request) {
  const negado = await exigirLogin(request, { areas: ['clientes'], nivel: 'alterar' });
  if (negado) return negado;
  const { cnpj } = await request.json().catch(() => ({}));
  if (soDigitos(cnpj).length !== 14) return Response.json({ error: 'Informe um CNPJ com 14 dígitos.' }, { status: 400 });

  const existente = await clientePorCnpj(supabaseAdmin, cnpj);
  const receita = await dadosReceita(cnpj);
  if (!receita.ok) return Response.json({ error: receita.erro, existente }, { status: 404 });
  return Response.json({ ...receita, existente });
}
