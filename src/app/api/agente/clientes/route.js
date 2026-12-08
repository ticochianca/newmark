// POST /api/agente/clientes — o Teco cadastra um cliente novo a partir do CNPJ.
// { cnpj, emails_cobranca: [...], apelido?, status?: 'Prospect'|'Ativo', solicitado_por, grupo? }
// Razão social, endereço, CEP e telefone vêm da Receita. Não duplica: se o CNPJ já existe, avisa.
import { supabaseAdmin, verificarChave } from '@/lib/agenteApi';
import { criarClienteDoCnpj } from '@/lib/clientesCadastro';

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  let b;
  try { b = await request.json(); } catch { return Response.json({ error: 'corpo JSON inválido' }, { status: 400 }); }
  if (!(b.solicitado_por || '').trim()) return Response.json({ error: 'solicitado_por é obrigatório' }, { status: 400 });

  const r = await criarClienteDoCnpj(supabaseAdmin, {
    cnpj: b.cnpj,
    apelido: b.apelido,
    emails: b.emails_cobranca || [],
    status: b.status === 'Ativo' ? 'Ativo' : 'Prospect',
    observacoes: `Cadastrado pelo Teco a pedido de ${b.solicitado_por.trim()}${b.grupo ? ` (${b.grupo})` : ''}.`,
  });
  if (r.erro) return Response.json({ error: r.erro }, { status: 400 });
  return Response.json({
    criado: r.criado,
    ja_cadastrado: r.existente,
    cliente: { apelido: r.cliente.apelido, razao_social: r.cliente.nome, cnpj: r.cliente.cnpj, status: r.cliente.status, emails_cobranca: r.cliente.email_cobranca },
    faltando: r.faltando,
    avisos: r.avisos,
  });
}
