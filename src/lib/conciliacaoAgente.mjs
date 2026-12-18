// Conciliação de contas a pagar pela API de agente (Teco): regras puras, sem banco.
// Usadas por src/app/api/agente/contas-pagar/conciliacao/route.js e pelos testes em tests/conciliacaoAgente.test.mjs.
//
// A API só REGISTRA um pagamento que já aconteceu (saída liquidada no extrato do Inter). Nunca inicia,
// autoriza ou agenda pagamento.
//
// Baixa automática ("confirmavel") só quando TUDO vale:
//   • saída liquidada (está no extrato), sem estorno/devolução, ainda não vinculada nem marcada como "não é conta";
//   • identificador verificável que liga o pagamento à cobrança:
//       boleto → código de barras (ou linha digitável normalizada) igual ao da conta;
//       Pix    → endToEndId (do comprovante) ou txid (da cobrança/QR) igual ao gravado na conta;
//   • valor exato (centavo a centavo), sem juros/multa, e conta com valor que não é estimativa;
//   • correspondência única: a conta tem uma única saída assim e essa saída só serve para essa conta.
// "muito_provavel" (não dá baixa; vira sugestão para o Thiago confirmar em Contas a pagar) quando há UM único
// candidato, que só serve para essa conta, e:
//   • o identificador confere mas houve juros/multa, a saída foi maior ou o valor da conta ainda é estimativa; ou
//   • sem identificador, valor exato + data na janela + CNPJ, chave Pix ou nome do favorecido iguais.
// Pagamento parcial, estorno, mais de um candidato ou só valor/data → "ambigua" (revisão em Extrato → Tratar).
// Uma saída que o Thiago recusou para a conta (sugestoes_recusadas) nunca volta a ser candidata dela.
import { normalizarSaida, paraCodigoBarras, indicio, digitos, mesmoNome } from './contasPagar.mjs';

export const centavos = (v) => Math.round(Number(v || 0) * 100);
const isoDia = (d) => (d ? String(d).slice(0, 10) : null);
const diasEntre = (a, b) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000);
const MEIO = { PAGAMENTO: 'boleto', PIX: 'pix', DEBITO_EM_CONTA: 'debito', TRANSFERENCIA: 'transferencia' };
export const meioPagamento = (tipoTransacao) => MEIO[tipoTransacao] || 'outro';
const aberta = (c) => ['Programado', 'Pago'].includes(c.status) && !c.extrato_id;
const valorEsperado = (c) => Number(c.status === 'Pago' && c.valor_pago ? c.valor_pago : c.valor);

export const SITUACOES = ['confirmavel', 'muito_provavel', 'ambigua', 'sem_correspondencia', 'ja_conciliada'];
export const MOTIVOS = {
  codigo_barras: 'código de barras e valor exatos',
  pix_end_to_end: 'endToEndId do Pix e valor exatos',
  pix_txid: 'txid da cobrança Pix e valor exatos',
  sem_identificador: 'só nome/CNPJ/chave/valor/data coincidem; falta código de barras ou identificador Pix',
  pagamento_parcial: 'identificador confere, mas a saída é menor que a conta (pagamento parcial)',
  valor_maior: 'identificador confere, mas a saída é maior que a conta (juros/multa ou outro valor)',
  juros_ou_multa: 'boleto pago com juros ou multa',
  valor_estimado: 'o valor da conta ainda é estimativa',
  estornada: 'a saída foi estornada/devolvida',
  mais_de_uma_saida: 'mais de uma saída corresponde a essa conta',
  saida_disputada: 'a mesma saída corresponde a mais de uma conta',
  mais_de_um_candidato: 'mais de uma saída pode ser essa conta',
  conciliada: 'já conciliada',
  sugestao_recusada: 'o Thiago já disse que essa saída não é essa conta',
};

// Motivos que, com candidato único e exclusivo, tornam a correspondência "muito provável"
const PROVAVEIS = new Set(['juros_ou_multa', 'valor_maior', 'valor_estimado']);
export function muitoProvavel(m) {
  if (!m || m.forte) return false;
  if (PROVAVEIS.has(m.motivo)) return true;
  return m.motivo === 'sem_identificador' && (m.coincidencias || []).some(x => ['cnpj', 'chave_pix', 'nome'].includes(x));
}
const recusadas = (c) => new Set(Array.isArray(c.sugestoes_recusadas) ? c.sugestoes_recusadas : []);

// ---- Pix copia e cola (BR Code): txid do campo 62/05 (QR estático); "***" = sem txid ----
function lerTLV(s) {
  const out = {};
  for (let i = 0; i + 4 <= s.length;) {
    const id = s.slice(i, i + 2), n = Number(s.slice(i + 2, i + 4));
    if (!Number.isInteger(n) || i + 4 + n > s.length) return null;
    out[id] = s.slice(i + 4, i + 4 + n);
    i += 4 + n;
  }
  return out;
}
export function txidDoPixCopiaECola(brcode) {
  const top = lerTLV(String(brcode || '').trim());
  const adicional = top?.['62'] && lerTLV(top['62']);
  const txid = adicional?.['05'];
  return txid && txid !== '***' && /^[A-Za-z0-9]{1,35}$/.test(txid) ? txid : null;
}
export const e2eValido = (s) => /^[ED][0-9A-Za-z]{31}$/.test(String(s || '').trim());
export const txidValido = (s) => /^[A-Za-z0-9]{1,35}$/.test(String(s || '').trim());

// ---- Estorno ----
// Crédito que é estorno de pagamento (boleto/convênio). Pix devolvido vem dentro da própria saída (detalhes.devolucoes).
export const ehEstornoCredito = (t) => t.tipoOperacao === 'C' && (t.tipoTransacao === 'ESTORNO' || /estorn/i.test(`${t.titulo || ''} ${t.descricao || ''}`));

// A saída foi estornada/devolvida? Conservador: na dúvida sinaliza (o caminho seguro é mandar para revisão).
// creditos: transações C do extrato. Devolve { valor_centavos, evidencia, transacao_id? } ou null.
export function estornoDa(saida, creditos = []) {
  if (saida.devolvido > 0) return { valor_centavos: centavos(saida.devolvido), evidencia: 'devolucao_pix' };
  for (const c of creditos) {
    if (!ehEstornoCredito(c)) continue;
    const data = isoDia(c.dataTransacao || c.dataInclusao);
    if (!data || data < saida.data || diasEntre(data, saida.data) > 60) continue;
    const cod = paraCodigoBarras(c.detalhes?.codBarras) || paraCodigoBarras(c.detalhes?.linhaDigitavel);
    const mesmoCodigo = cod && saida.codigo_barras && cod === saida.codigo_barras;
    if (mesmoCodigo || centavos(c.valor) === centavos(saida.valor)) {
      return { valor_centavos: centavos(c.valor), evidencia: mesmoCodigo ? 'estorno_codigo_barras' : 'estorno_mesmo_valor', transacao_id: c.idTransacao };
    }
  }
  return null;
}

// ---- Correspondência de uma saída com uma conta em aberto ----
// Devolve null (não corresponde) ou { forte, motivo, identificador?, coincidencias? }
export function correspondencia(saida, conta, estorno = null) {
  if (!aberta(conta)) return null;
  let identificador = null;
  const cod = paraCodigoBarras(conta.codigo_barras);
  if (cod && saida.codigo_barras) {
    if (cod !== saida.codigo_barras) return null; // boleto: o código decide
    identificador = 'codigo_barras';
  } else if (saida.tipo === 'PIX') {
    const e2e = String(conta.pix_e2e || '').trim(), txid = String(conta.pix_txid || '').trim();
    if (e2e && saida.e2e) { if (e2e !== saida.e2e) return null; identificador = 'pix_end_to_end'; }
    else if (txid && saida.txid) { if (txid !== saida.txid) return null; identificador = 'pix_txid'; }
  }

  if (identificador) {
    const diff = centavos(saida.valor) - centavos(valorEsperado(conta));
    let motivo = identificador, forte = true;
    if (estorno) { motivo = 'estornada'; forte = false; }
    else if (saida.juros > 0) { motivo = 'juros_ou_multa'; forte = false; }
    else if (diff < 0) { motivo = 'pagamento_parcial'; forte = false; }
    else if (diff > 0) { motivo = 'valor_maior'; forte = false; }
    else if (conta.valor_estimado && conta.status !== 'Pago') { motivo = 'valor_estimado'; forte = false; }
    return { forte, motivo, identificador };
  }

  // Sem identificador: usa o mesmo indício do painel (valor exato + janela de data + CNPJ/chave), mas nunca é forte
  if (!indicio(saida, conta)) return null;
  const coincidencias = ['valor', 'data'];
  if (digitos(conta.favorecido_doc) && digitos(conta.favorecido_doc) === saida.doc) coincidencias.push('cnpj');
  if (conta.pix_chave && saida.pix_chave && conta.pix_chave.trim().toLowerCase() === saida.pix_chave.trim().toLowerCase()) coincidencias.push('chave_pix');
  if (mesmoNome(conta.favorecido, saida.favorecido)) coincidencias.push('nome');
  return { forte: false, motivo: estorno ? 'estornada' : 'sem_identificador', coincidencias };
}

const transacaoDe = (s) => ({ transacao_id: s.extrato_id, data_liquidacao: s.data, valor_centavos: centavos(s.valor), meio_pagamento: meioPagamento(s.tipo) });
const contaResumo = (c) => ({ favorecido: c.favorecido, descricao: c.descricao || null, vencimento: c.vencimento, valor_centavos: centavos(c.valor), status: c.status, observacao: c.observacao || null });

// Classifica cada conta.
//   contas: contas em aberto (todas — a unicidade é verificada contra todas) + as já vinculadas que interessam
//   transacoes: transações cruas do extrato do Inter (D e C) do período
//   ignoradas: extrato_ids marcados como "não é conta"
// Devolve [{ conta_id, situacao, transacao_id, data_liquidacao, valor_centavos, meio_pagamento, motivo, conta, candidatos, revisao }]
export function avaliarConciliacao({ contas, transacoes, ignoradas = [] }) {
  const saidas = transacoes.filter(t => t.tipoOperacao !== 'C').map(normalizarSaida).filter(s => s.extrato_id && s.valor > 0);
  const creditos = transacoes.filter(t => t.tipoOperacao === 'C');
  const saidaPorId = new Map(saidas.map(s => [s.extrato_id, s]));
  const estornos = new Map(saidas.map(s => [s.extrato_id, estornoDa(s, creditos)]));
  const vinculadas = new Set(contas.filter(c => c.extrato_id).map(c => c.extrato_id));
  const ign = new Set(ignoradas);
  const livres = saidas.filter(s => !vinculadas.has(s.extrato_id) && !ign.has(s.extrato_id));

  const porConta = new Map();
  const fortesPorSaida = new Map();
  const contasPorSaida = new Map(); // quantas contas em aberto cada saída poderia ser (qualquer correspondência)
  for (const c of contas.filter(aberta)) {
    const nao = recusadas(c);
    const ms = livres.filter(s => !nao.has(s.extrato_id)).map(s => ({ s, m: correspondencia(s, c, estornos.get(s.extrato_id)) })).filter(x => x.m);
    porConta.set(c.id, ms);
    ms.forEach(x => contasPorSaida.set(x.s.extrato_id, (contasPorSaida.get(x.s.extrato_id) || 0) + 1));
    ms.filter(x => x.m.forte).forEach(x => fortesPorSaida.set(x.s.extrato_id, (fortesPorSaida.get(x.s.extrato_id) || 0) + 1));
  }

  return contas.map(c => {
    const base = { conta_id: c.id, conta: contaResumo(c), transacao_id: null, data_liquidacao: null, valor_centavos: null, meio_pagamento: null, candidatos: [], revisao: null, sugestao: aberta(c) ? c.sugestao_conciliacao || null : null };
    if (c.extrato_id) {
      const s = saidaPorId.get(c.extrato_id);
      const est = s ? estornos.get(s.extrato_id) : null;
      return {
        ...base, situacao: 'ja_conciliada', motivo: 'conciliada',
        transacao_id: c.extrato_id, data_liquidacao: c.extrato_data || s?.data || null,
        valor_centavos: c.valor_pago != null ? centavos(c.valor_pago) : s ? centavos(s.valor) : null, meio_pagamento: s ? meioPagamento(s.tipo) : null,
        revisao: est ? { motivo: 'estornada', ...est } : c.revisao_conciliacao ? { motivo: c.revisao_conciliacao } : null,
      };
    }
    if (!aberta(c)) return { ...base, situacao: 'sem_correspondencia', motivo: `conta ${String(c.status).toLowerCase()}` };
    const ms = porConta.get(c.id) || [];
    const fortes = ms.filter(x => x.m.forte);
    if (fortes.length === 1 && fortesPorSaida.get(fortes[0].s.extrato_id) === 1) {
      return { ...base, situacao: 'confirmavel', motivo: fortes[0].m.motivo, ...transacaoDe(fortes[0].s) };
    }
    if (!ms.length) return { ...base, situacao: 'sem_correspondencia', motivo: 'nenhuma saída corresponde' };
    const unico = ms.length === 1 && !fortes.length && contasPorSaida.get(ms[0].s.extrato_id) === 1 && !fortesPorSaida.get(ms[0].s.extrato_id);
    if (unico && muitoProvavel(ms[0].m)) {
      const m = ms[0].m;
      return { ...base, situacao: 'muito_provavel', motivo: m.motivo, ...transacaoDe(ms[0].s), ...(m.coincidencias ? { coincidencias: m.coincidencias } : {}) };
    }
    const motivo = fortes.length > 1 ? 'mais_de_uma_saida'
      : fortes.length === 1 ? 'saida_disputada'
        : ms.length > 1 ? 'mais_de_um_candidato' : ms[0].m.motivo;
    return {
      ...base, situacao: 'ambigua', motivo,
      candidatos: ms.slice(0, 5).map(x => ({ ...transacaoDe(x.s), motivo: x.m.motivo, ...(x.m.coincidencias ? { coincidencias: x.m.coincidencias } : {}) })),
    };
  });
}

// Decide o que fazer com POST { conta_id, transacao_id }: conciliar (baixa), sugerir (muito provável: fica para o
// Thiago confirmar), ja_sugerida, ja_conciliada, conflito ou recusar. A gravação em si (função SQL) revalida tudo sob trava.
//   conta: a conta (ou null); vinculoDaTransacao: id da conta que já usa a transação (ou null);
//   ignorada: transação marcada como "não é conta"; avaliacao: item de avaliarConciliacao para a conta (ou null)
export function planejarBaixa({ conta, transacaoId, vinculoDaTransacao = null, ignorada = false, avaliacao = null }) {
  if (!conta) return { acao: 'recusar', status: 404, motivo: 'conta não encontrada' };
  if (conta.extrato_id && conta.extrato_id === transacaoId) return { acao: 'ja_conciliada' };
  if (conta.extrato_id) return { acao: 'conflito', motivo: 'a conta já está conciliada com outra transação' };
  if (vinculoDaTransacao && vinculoDaTransacao !== conta.id) return { acao: 'conflito', motivo: 'a transação já está vinculada a outra conta' };
  if (ignorada) return { acao: 'conflito', motivo: 'a transação foi marcada como "não é conta a pagar" no Extrato' };
  if (!['Programado', 'Pago'].includes(conta.status)) return { acao: 'recusar', status: 409, motivo: `a conta está "${conta.status}"` };
  if (recusadas(conta).has(transacaoId)) return { acao: 'recusar', status: 422, situacao: 'ambigua', motivo: 'sugestao_recusada' };
  if (!avaliacao) return { acao: 'recusar', status: 422, motivo: 'transação não encontrada entre as saídas do extrato' };
  if (avaliacao.situacao === 'muito_provavel' && avaliacao.transacao_id === transacaoId) {
    return conta.sugestao_conciliacao?.transacao_id === transacaoId ? { acao: 'ja_sugerida' } : { acao: 'sugerir' };
  }
  if (avaliacao.situacao !== 'confirmavel') return { acao: 'recusar', status: 422, situacao: avaliacao.situacao, motivo: avaliacao.motivo };
  if (avaliacao.transacao_id !== transacaoId) return { acao: 'recusar', status: 422, situacao: 'ambigua', motivo: 'a saída que corresponde a essa conta é outra transação' };
  return { acao: 'conciliar' };
}

// Ordena (o que pede ação primeiro) e pagina
const ORDEM = { confirmavel: 0, muito_provavel: 1, ambigua: 2, sem_correspondencia: 3, ja_conciliada: 4 };
export function paginar(itens, { pagina = 1, porPagina = 50 } = {}) {
  const ord = [...itens].sort((a, b) => ORDEM[a.situacao] - ORDEM[b.situacao] || String(a.conta.vencimento).localeCompare(String(b.conta.vencimento)));
  const total = ord.length, totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  return { total, total_paginas: totalPaginas, pagina, por_pagina: porPagina, itens: ord.slice((pagina - 1) * porPagina, pagina * porPagina) };
}
