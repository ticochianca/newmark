// POST /api/agente/clientes — o Teco cadastra um cliente novo a partir do CNPJ.
// { cnpj, emails_cobranca: [...], apelido, solicitado_por, grupo? } — cliente entra como Ativo (só se cadastra quem fechou)
// Razão social, endereço, CEP e telefone vêm da Receita. Não duplica: se o CNPJ já existe, avisa.
import { supabaseAdmin, verificarChave } from '@/lib/agenteApi';
import { criarClienteDoCnpj, clientePorCnpj } from '@/lib/clientesCadastro';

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
    status: 'Ativo',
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

// PATCH /api/agente/clientes — o Teco atualiza o APELIDO e/ou os E-MAILS DE COBRANÇA de um cliente existente.
// { cnpj, apelido?, emails_cobranca?: [...], emails_modo?: 'adicionar' | 'substituir', solicitado_por, grupo? }
// Nenhum outro campo pode ser alterado por aqui. A mudança fica registrada nas observações do cliente.
export async function PATCH(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  let b;
  try { b = await request.json(); } catch { return Response.json({ error: 'corpo JSON inválido' }, { status: 400 }); }
  if (!(b.solicitado_por || '').trim()) return Response.json({ error: 'solicitado_por é obrigatório' }, { status: 400 });

  const cliente = await clientePorCnpj(supabaseAdmin, b.cnpj);
  if (!cliente) return Response.json({ error: 'nenhum cliente cadastrado com esse CNPJ' }, { status: 404 });

  const novoApelido = (b.apelido || '').trim();
  const emailsInformados = (b.emails_cobranca || []).map(e => String(e).trim()).filter(Boolean);
  if (!novoApelido && !emailsInformados.length) return Response.json({ error: 'informe apelido e/ou emails_cobranca' }, { status: 400 });
  const invalidos = emailsInformados.filter(e => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (invalidos.length) return Response.json({ error: `e-mail inválido: ${invalidos.join(', ')}` }, { status: 400 });

  const update = {};
  const registro = [];
  if (novoApelido && novoApelido !== cliente.apelido) {
    update.apelido = novoApelido;
    registro.push(`apelido "${cliente.apelido || '-'}" → "${novoApelido}"`);
  }
  if (emailsInformados.length) {
    const atuais = (cliente.email_cobranca || '').split(/[;,]/).map(e => e.trim()).filter(Boolean);
    const lista = b.emails_modo === 'substituir'
      ? emailsInformados
      : [...atuais, ...emailsInformados.filter(e => !atuais.map(a => a.toLowerCase()).includes(e.toLowerCase()))];
    const novo = lista.join(', ');
    if (novo !== (cliente.email_cobranca || '')) {
      update.email_cobranca = novo;
      registro.push(`e-mails de cobrança "${cliente.email_cobranca || '-'}" → "${novo}"`);
    }
  }
  if (!registro.length) return Response.json({ atualizado: false, mensagem: 'Nada mudou: os dados informados já são os atuais.' });

  const { data: atual } = await supabaseAdmin.from('clientes').select('observacoes').eq('id', cliente.id).single();
  const nota = `[${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Recife' })}] Teco, a pedido de ${b.solicitado_por.trim()}${b.grupo ? ` (${b.grupo})` : ''}: ${registro.join('; ')}.`;
  update.observacoes = [atual?.observacoes, nota].filter(Boolean).join('\n');

  const { data, error } = await supabaseAdmin.from('clientes').update(update).eq('id', cliente.id).select('apelido, nome, cnpj, email_cobranca').single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({
    atualizado: true,
    alteracoes: registro,
    cliente: { apelido: data.apelido, razao_social: data.nome, cnpj: data.cnpj, emails_cobranca: data.email_cobranca },
  });
}
