import { PARCELAS_A_RECEBER } from '@/lib/dre.mjs';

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
  const [parcelas, contas, rateios, plano, grupos, boletos, pix, recorrentes, recorrenciasExistentes] = await Promise.all([
    // pagas (realizado) e a receber (projeção)
    tudo(() => supabase.from('parcelas').select('id, numero, valor, retencao_issqn, status, data_pagamento, data_vencimento, data_original, contratos(titulo, tipo_cobranca, cobranca_mesmo_mes, clientes(nome, apelido))').in('status', ['Paga', ...PARCELAS_A_RECEBER]).order('id')),
    tudo(() => supabase.from('contas_pagar').select('*') /* inclui valor_devolvido quando a coluna existir */.neq('status', 'Cancelado').order('id')),
    tudo(() => supabase.from('contas_pagar_rateio').select('*').order('conta_id')),
    tudo(() => supabase.from('plano_contas').select('*').order('ordem')),
    tudo(() => supabase.from('plano_grupos').select('id, nome, ordem').order('ordem')),
    // avulso = receita fora de contrato; credito = devolução que reduz uma despesa (categoria_id). Só o que foi recebido.
    tudo(() => supabase.from('inter_cobrancas').select('*').in('status_confirmacao', ['avulso', 'credito']).in('situacao', ['RECEBIDO', 'MARCADO_RECEBIDO']).order('id')),
    tudo(() => supabase.from('inter_pix_recebidos').select('*').in('status', ['avulso', 'credito']).order('id')),
    // projeção das recorrentes: meses que já têm conta (qualquer status) não são projetados de novo
    tudo(() => supabase.from('contas_recorrentes').select('*').order('id')),
    tudo(() => supabase.from('contas_pagar').select('id, recorrencia_id, vencimento').not('recorrencia_id', 'is', null).order('id')),
  ]);
  const entradas = [
    ...boletos.map(b => ({ tipo: b.status_confirmacao, data: b.data_situacao?.slice(0, 10), valor: b.valor_recebido ?? b.valor_nominal, pagador: b.pagador_nome, observacao: b.observacao, categoria_id: b.categoria_id || null, competencia: b.competencia || null })),
    ...pix.map(p => ({ tipo: p.status, data: p.data_transacao?.slice(0, 10), valor: p.valor, pagador: p.pagador_nome, observacao: p.observacao, categoria_id: p.categoria_id || null, competencia: p.competencia || null })),
  ];
  // Recebimentos tirados do extrato (2025, antes do painel ter as parcelas) — a tabela pode ainda não existir
  const doExtrato = await tudo(() => supabase.from('receitas_extrato').select('*').order('id')).catch(() => []);
  const avulsos = [
    ...entradas.filter(e => e.tipo === 'avulso'),
    ...doExtrato.filter(r => r.tipo === 'receita').map(r => ({ data: r.data, competencia: r.competencia || null, valor: r.valor, pagador: r.pagador, observacao: r.observacao, grupo: r.grupo, sub: r.sub })),
  ];
  const creditos = [
    ...entradas.filter(e => e.tipo === 'credito'),
    ...doExtrato.filter(r => r.tipo === 'credito').map(r => ({ data: r.data, valor: r.valor, pagador: r.pagador, observacao: r.observacao, categoria_id: r.categoria_id })),
  ];
  const ordemGrupos = grupos.map(g => g.nome);
  const ordemSubs = {};
  plano.forEach(c => (ordemSubs[c.grupo] ||= []).push(c.nome));
  return { parcelas, contas, rateios, plano, avulsos, creditos, ordemGrupos, ordemSubs, recorrentes, recorrenciasExistentes };
}
