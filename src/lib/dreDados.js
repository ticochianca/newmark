// Dados da DRE (ver src/lib/dre.mjs). Recebe o cliente Supabase: o do navegador na tela, o de serviço em scripts.

// Busca paginada (o Supabase devolve no máximo 1000 linhas por consulta)
async function tudo(consulta) {
  const out = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await consulta().range(de, de + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

export async function carregarDadosDre(supabase) {
  const [parcelas, contas, rateios, plano, grupos, boletos, pix] = await Promise.all([
    tudo(() => supabase.from('parcelas').select('id, numero, valor, retencao_issqn, status, data_pagamento, data_vencimento, data_original, contratos(titulo, cobranca_mesmo_mes, clientes(nome, apelido))').eq('status', 'Paga').order('id')),
    tudo(() => supabase.from('contas_pagar').select('id, status, valor, valor_pago, data_pagamento, vencimento, categoria_id, favorecido, descricao').neq('status', 'Cancelado').order('id')),
    tudo(() => supabase.from('contas_pagar_rateio').select('conta_id, categoria_id, valor, descricao').order('conta_id')),
    tudo(() => supabase.from('plano_contas').select('id, grupo, nome, ordem').order('ordem')),
    tudo(() => supabase.from('plano_grupos').select('id, nome, ordem').order('ordem')),
    tudo(() => supabase.from('inter_cobrancas').select('id, data_situacao, valor_recebido, valor_nominal, pagador_nome, observacao').eq('status_confirmacao', 'avulso').order('id')),
    tudo(() => supabase.from('inter_pix_recebidos').select('id, data_transacao, valor, pagador_nome, observacao').eq('status', 'avulso').order('id')),
  ]);
  const avulsos = [
    ...boletos.map(b => ({ data: b.data_situacao?.slice(0, 10), valor: b.valor_recebido ?? b.valor_nominal, pagador: b.pagador_nome, observacao: b.observacao })),
    ...pix.map(p => ({ data: p.data_transacao?.slice(0, 10), valor: p.valor, pagador: p.pagador_nome, observacao: p.observacao })),
  ];
  const ordemGrupos = grupos.map(g => g.nome);
  const ordemSubs = {};
  plano.forEach(c => (ordemSubs[c.grupo] ||= []).push(c.nome));
  return { parcelas, contas, rateios, plano, avulsos, ordemGrupos, ordemSubs };
}
