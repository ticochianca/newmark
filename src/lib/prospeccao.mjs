// Comissões de prospecção em duas origens, lidas num formato só (tela Reembolsos, Teco, lembrete diário e MCP):
//   • "contrato": a comissão única antiga, guardada no próprio contrato (contratos.prospeccao_*)
//   • "parcela":  comissões geradas por regra a cada parcela paga (prospeccao_comissoes; ver migration_prospeccao_regras.sql)

const clienteDe = (k) => k?.clientes?.apelido || k?.clientes?.nome || 'cliente';
const arred = (v) => Math.round(Number(v) * 100) / 100;

// Valor da comissão de uma parcela (mesma conta do trigger no banco): parcela × (1 − abatimento%) × percentual%
export const comissaoDaParcela = (valorParcela, percentual, abatimento = 0) =>
  arred((Number(valorParcela) || 0) * (1 - (Number(abatimento) || 0) / 100) * (Number(percentual) || 0) / 100);
// "Parcela 3 — 30% do líquido (−15% imposto)" (mesmo texto do trigger)
export const descricaoDaComissao = (numero, percentual, abatimento = 0) =>
  `Parcela ${numero ?? '?'} — ${fmtPercentual(percentual)}${Number(abatimento) > 0 ? ` do líquido (−${fmtPercentual(abatimento)} imposto)` : ''}`;
// Abatimento digitado (0 a <100) → número, ou null se inválido
export function lerAbatimento(s) {
  const t = String(s ?? '').replace('%', '').replace(',', '.').trim();
  if (t === '') return 0;
  const n = Number(t);
  return n >= 0 && n < 100 ? Math.round(n * 100) / 100 : null;
}
export const fmtPercentual = (p) => String(Number(p)).replace('.', ',') + '%';

// Percentual digitado ("42,5", "42.5%") → número, ou null se inválido
export function lerPercentual(s) {
  const n = Number(String(s ?? '').replace('%', '').replace(',', '.').trim());
  return n > 0 && n <= 100 ? Math.round(n * 1000) / 1000 : null;
}

// contratos: [{ id, titulo, prospeccao_usuario_id, prospeccao_valor, prospeccao_data, prospeccao_status, prospeccao_obs, clientes }]
// geradas:   [{ id, contrato_id, usuario_id, valor, status, data, data_pagamento, descricao, observacao, parcela_id, regra_id,
//               created_at, updated_at, contratos: { titulo, clientes } }]
export function comissoesUnificadas({ contratos = [], geradas = [], nomePorId = {} }) {
  return [
    ...contratos.filter(k => k.prospeccao_usuario_id).map(k => ({
      origem: 'contrato',
      id: k.id,
      contrato_id: k.id,
      usuario_id: k.prospeccao_usuario_id,
      pessoa: nomePorId[k.prospeccao_usuario_id] || 'Desconhecido',
      cliente: clienteDe(k),
      titulo: k.titulo || null,
      detalhe: null,
      descricao: `Prospecção ${clienteDe(k)}${k.titulo ? ` (${k.titulo})` : ''}`,
      valor: Number(k.prospeccao_valor) || 0,
      status: k.prospeccao_status || 'Pendente',
      data: k.prospeccao_data || null,
      data_pagamento: null,
      observacao: k.prospeccao_obs || null,
      atualizado_em: k.updated_at || k.created_at || null,
    })),
    ...geradas.map(c => ({
      origem: 'parcela',
      id: c.id,
      contrato_id: c.contrato_id,
      usuario_id: c.usuario_id,
      pessoa: nomePorId[c.usuario_id] || 'Desconhecido',
      cliente: clienteDe(c.contratos),
      titulo: c.contratos?.titulo || null,
      detalhe: c.descricao || null,
      descricao: `Prospecção ${clienteDe(c.contratos)}${c.descricao ? ` — ${c.descricao}` : ''}`,
      valor: Number(c.valor) || 0,
      status: c.status || 'Pendente',
      data: c.data || null,
      data_pagamento: c.data_pagamento || null,
      observacao: c.observacao || null,
      parcela_id: c.parcela_id || null,
      regra_id: c.regra_id || null,
      atualizado_em: c.updated_at || c.created_at || null,
    })),
  ];
}

// Parcelas já pagas de um contrato que ainda não têm comissão desta regra (para lançar ao criar a regra)
export function parcelasPagasSemComissao({ parcelas = [], comissoes = [], regraId = null, usuarioId = null }) {
  const ja = new Set(comissoes.filter(c => (regraId ? c.regra_id === regraId : true) && (!usuarioId || c.usuario_id === usuarioId)).map(c => c.parcela_id));
  return parcelas.filter(p => p.status === 'Paga' && !ja.has(p.id))
    .sort((a, b) => (a.numero || 0) - (b.numero || 0));
}
