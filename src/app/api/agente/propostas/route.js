// POST /api/agente/propostas — lança uma proposta fechada como RASCUNHO para o Thiago aprovar.
// Cria o cliente (dados da Receita pelo CNPJ) se ainda não existir; se já existir, usa o cadastro
// existente. Cria o contrato com status 'Aguardando aprovação', sem parcelas, e a pendência
// "Aprovar contrato". Cobrança, alocação, prospecção e retenção ficam no rascunho e só são
// aplicadas quando o Thiago aprovar na tela de Contratos.
//
// Corpo:
// {
//   "cnpj": "00.000.000/0001-00",
//   "apelido": "Alfa",                         // da proposta (PDF)
//   "emails_cobranca": ["financeiro@alfa.com"],
//   "servico": "Consultoria",                  // título do contrato
//   "cobranca": { ...ver src/lib/contratoParcelas.js },
//   "alocacao": [{ "pessoa": "Erika", "percentual": 100 }],
//   "prospeccao": { "pessoa": "Renata", "valor": 1500 } | null,
//   "retem_iss": true | false, "percentual_retencao": 5,   // opcional
//   "condicoes": "texto com as condições da proposta",
//   "solicitado_por": "Renata", "grupo": "Propostas NM", "mensagem_origem": "..."
// }
import { supabaseAdmin, verificarChave, normalizar, nomeCliente } from '@/lib/agenteApi';
import { consultarCnpj, formatarCnpj, soDigitos } from '@/lib/cnpj';
import { validarCobranca, camposContrato, gerarParcelas, normalizarCobranca } from '@/lib/contratoParcelas';

const resolverPessoa = (profiles, nome) => {
  const termo = normalizar(nome);
  if (!termo) return null;
  const achados = profiles.filter(p => p.ativo !== false && (normalizar(p.nome) === termo || normalizar(p.nome).startsWith(termo + ' ') || normalizar(p.nome).includes(termo)));
  return achados.length === 1 ? achados[0] : null;
};

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;

  let b;
  try { b = await request.json(); } catch { return Response.json({ error: 'corpo JSON inválido' }, { status: 400 }); }

  const cnpj = soDigitos(b.cnpj);
  const erros = [];
  if (cnpj.length !== 14) erros.push('cnpj com 14 dígitos é obrigatório');
  if (!(b.servico || '').trim()) erros.push('servico (título do contrato) é obrigatório');
  if (!(b.solicitado_por || '').trim()) erros.push('solicitado_por é obrigatório');
  if (typeof b.retem_iss !== 'boolean') erros.push('retem_iss (true/false) é obrigatório — pergunte ao Thiago no privado');
  erros.push(...validarCobranca(b.cobranca));
  // Mensal recorrente e projeto mensal: o Teco sempre informa quando vence o primeiro boleto
  if ((b.cobranca?.modalidade === 'partido_fixo' || b.cobranca?.tipo_cobranca === 'mensal') && !b.cobranca?.primeiro_vencimento) {
    erros.push('primeiro_vencimento é obrigatório — pergunte "Quando vence o primeiro boleto?"');
  }

  const { data: profiles } = await supabaseAdmin.from('profiles').select('id, nome, ativo');
  const alocacao = [];
  for (const a of b.alocacao || []) {
    const p = resolverPessoa(profiles || [], a.pessoa);
    if (!p) erros.push(`pessoa da alocação não encontrada: ${a.pessoa}`);
    else alocacao.push({ usuario_id: p.id, pessoa: p.nome, percentual: Number(a.percentual) });
  }
  if (!alocacao.length) erros.push('alocacao é obrigatória (quem vai atender e com que %)');
  const somaAloc = alocacao.reduce((s, a) => s + a.percentual, 0);
  if (alocacao.length && Math.abs(somaAloc - 100) > 0.01) erros.push(`a alocação soma ${somaAloc}% (deve somar 100%)`);
  let prospeccao = null;
  if (b.prospeccao && b.prospeccao.pessoa) {
    const p = resolverPessoa(profiles || [], b.prospeccao.pessoa);
    if (!p) erros.push(`pessoa da prospecção não encontrada: ${b.prospeccao.pessoa}`);
    else prospeccao = { usuario_id: p.id, pessoa: p.nome, valor: Number(b.prospeccao.valor) || null };
  }
  if (erros.length) return Response.json({ error: 'dados incompletos', erros }, { status: 400 });

  const avisos = [];
  const emails = (b.emails_cobranca || []).map(e => String(e).trim()).filter(Boolean);

  // ── Cliente: existente pelo CNPJ ou novo com dados da Receita ──────────────
  const { data: clientes } = await supabaseAdmin.from('clientes').select('id, apelido, nome, cnpj, email_cobranca');
  let cliente = (clientes || []).find(c => soDigitos(c.cnpj) === cnpj);
  let clienteCriado = false;
  let emailsNovos = [];
  if (cliente) {
    const atuais = (cliente.email_cobranca || '').split(/[;,]/).map(e => normalizar(e)).filter(Boolean);
    emailsNovos = emails.filter(e => !atuais.includes(normalizar(e)));
    if (emailsNovos.length) avisos.push(`cliente já cadastrado; e-mails novos não foram alterados no cadastro: ${emailsNovos.join(', ')}`);
  } else {
    const receita = await consultarCnpj(cnpj);
    if (!receita.ok) avisos.push(`${receita.erro} — complete o cadastro do cliente antes de aprovar`);
    else if (receita.dados.situacao && receita.dados.situacao !== 'ATIVA') avisos.push(`situação do CNPJ na Receita: ${receita.dados.situacao}`);
    const r = receita.ok ? receita.dados : {};
    const { data: novo, error } = await supabaseAdmin.from('clientes').insert({
      nome: r.razao_social || b.apelido || 'Cliente sem razão social',
      apelido: (b.apelido || '').trim() || r.nome_fantasia || r.razao_social,
      cnpj: formatarCnpj(cnpj),
      email_cobranca: emails.join(', ') || null,
      status: 'Ativo',
      endereco: r.endereco || null,
      numero_endereco: r.numero_endereco || null,
      complemento_endereco: r.complemento_endereco || null,
      bairro: r.bairro || null,
      cidade: r.cidade || null,
      estado: r.estado || null,
      cep: r.cep || null,
      telefone: r.telefone || null,
      observacoes: `Cadastrado pelo Teco a partir da proposta fechada (pedido de ${b.solicitado_por.trim()}).`,
    }).select('id, apelido, nome, cnpj, email_cobranca').single();
    if (error) return Response.json({ error: 'erro ao criar cliente: ' + error.message }, { status: 500 });
    cliente = novo;
    clienteCriado = true;
  }

  // Não duplica: já existe rascunho do mesmo serviço para o cliente
  const { data: existente } = await supabaseAdmin.from('contratos').select('id')
    .eq('cliente_id', cliente.id).eq('status', 'Aguardando aprovação').ilike('titulo', b.servico.trim());
  if (existente?.length) {
    return Response.json({ criado: false, duplicado: true, mensagem: `Já existe um contrato "${b.servico}" de ${nomeCliente(cliente)} aguardando aprovação.` });
  }

  // ── Contrato em rascunho (sem parcelas) ────────────────────────────────────
  const cobranca = normalizarCobranca(b.cobranca);
  const parcelas = gerarParcelas(cobranca);
  const campos = camposContrato(cobranca);
  const pctRet = b.retem_iss ? (Number(b.percentual_retencao) || null) : 0;
  if (b.retem_iss && !pctRet) avisos.push('cliente retém ISS: informe o % na aprovação');

  const { data: contrato, error: eC } = await supabaseAdmin.from('contratos').insert({
    cliente_id: cliente.id,
    titulo: b.servico.trim(),
    data_inicio: cobranca.data_inicio || parcelas[0]?.data_vencimento,
    ...campos,
    status: 'Aguardando aprovação',
    origem: 'teco',
    tem_prospeccao: false,
    percentual_retencao: 0,
    rascunho: {
      cobranca: b.cobranca,
      alocacao,
      prospeccao,
      retem_iss: b.retem_iss,
      percentual_retencao: pctRet,
      condicoes: b.condicoes || null,
      emails_novos: emailsNovos,
      cliente_criado: clienteCriado,
      solicitado_por: b.solicitado_por.trim(),
      grupo: b.grupo || null,
      avisos,
    },
  }).select('id').single();
  if (eC) {
    if (clienteCriado) await supabaseAdmin.from('clientes').delete().eq('id', cliente.id);
    return Response.json({ error: 'erro ao criar contrato: ' + eC.message }, { status: 500 });
  }

  const total = parcelas.reduce((s, p) => s + p.valor, 0);
  const resumo = `${parcelas.length} parcela(s); 1ª em ${parcelas[0]?.data_vencimento} de R$ ${parcelas[0]?.valor.toFixed(2)}` +
    (campos.tipo_cobranca === 'partido_fixo' ? ' (mensal, recorrente)' : `; total R$ ${total.toFixed(2)}`);
  await supabaseAdmin.from('pendencias').insert({
    titulo: `Aprovar contrato ${b.servico.trim()}`,
    tipo: 'aprovar_contrato',
    cliente_id: cliente.id,
    cliente_nome: nomeCliente(cliente),
    contrato_id: contrato.id,
    mes_referencia: parcelas[0]?.data_vencimento?.slice(0, 7) || null,
    valor: campos.valor_total,
    detalhes: `Lançado pelo Teco — revise e aprove em Contratos. ${resumo}.${avisos.length ? ' Avisos: ' + avisos.join('; ') : ''}`,
    origem: 'teco',
    solicitado_por: b.solicitado_por.trim(),
    grupo: b.grupo || null,
    mensagem_origem: b.mensagem_origem ? String(b.mensagem_origem).slice(0, 1000) : null,
  });

  return Response.json({
    criado: true,
    cliente: { novo: clienteCriado, apelido: nomeCliente(cliente), razao_social: cliente.nome, cnpj: cliente.cnpj },
    contrato: { id: contrato.id, servico: b.servico.trim(), status: 'Aguardando aprovação', ...campos },
    previa_parcelas: {
      quantidade: parcelas.length,
      primeira: parcelas[0] || null,
      ultima: parcelas[parcelas.length - 1] || null,
      total,
    },
    avisos,
  });
}
