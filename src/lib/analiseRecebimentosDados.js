// Carrega o que a análise de recebimentos precisa (src/lib/analiseRecebimentos.mjs). Cliente do Supabase com RLS de
// administrador (a tela) ou service role (scripts).
import { itensReceita } from './analiseRecebimentos.mjs';

async function tudo(consulta) {
  const out = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await consulta().range(de, de + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

export async function carregarItensReceita(sb) {
  const [parcelas, clientes, boletos, pix, extrato] = await Promise.all([
    tudo(() => sb.from('parcelas').select('id, numero, valor, status, data_pagamento, data_vencimento, data_original, contrato_id, contratos(id, titulo, tipo_cobranca, cobranca_mesmo_mes, status, congelado, cliente_id, clientes(id, nome, apelido), contrato_atendentes(percentual, data_inicio, data_fim, profiles(nome)))').order('id')),
    tudo(() => sb.from('clientes').select('id, nome, apelido').order('id')),
    tudo(() => sb.from('inter_cobrancas').select('*').eq('status_confirmacao', 'avulso').in('situacao', ['RECEBIDO', 'MARCADO_RECEBIDO']).order('id')),
    tudo(() => sb.from('inter_pix_recebidos').select('*').eq('status', 'avulso').order('id')),
    tudo(() => sb.from('receitas_extrato').select('*').eq('tipo', 'receita').order('id')).catch(() => []),
  ]);
  const avulsos = [
    ...boletos.map(b => ({ id: `b${b.id}`, data: b.data_situacao?.slice(0, 10), valor: b.valor_recebido ?? b.valor_nominal, pagador: b.pagador_nome, observacao: b.observacao, competencia: b.competencia, alocacao: b.alocacao })),
    ...pix.map(p => ({ id: `p${p.id}`, data: p.data_transacao?.slice(0, 10), valor: p.valor, pagador: p.pagador_nome, observacao: p.observacao, competencia: p.competencia, alocacao: p.alocacao })),
  ];
  return itensReceita({ parcelas, avulsos, extrato, clientes });
}
