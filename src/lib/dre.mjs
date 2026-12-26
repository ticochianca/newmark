// DRE (demonstração do resultado): linhas = receitas e despesas por categoria/subcategoria, colunas = períodos.
// Regras puras usadas pela tela (src/components/DreModule.js) e pelos testes (tests/dre.test.mjs).
//
// Regime de caixa: data em que o dinheiro entrou/saiu (parcela paga, conta paga, saída do extrato).
// Regime de competência: mês de referência da parcela (vencimento original, ajustado por "cobrança no mesmo mês") e
// vencimento da conta a pagar.
// Regime Variável (base do cálculo do variável): receitas pelo caixa e despesas pela competência.
//
// Projeção (opcional): soma o que ainda vai acontecer, marcado como previsto — parcelas a receber, contas programadas
// e meses de recorrentes que ainda não têm conta gerada. No caixa, o que já venceu e não foi pago/recebido (se
// incluído) entra hoje; o resto, no vencimento. Na competência, no mês de referência.

const arred = (v) => Math.round(v * 100) / 100;
// Receitas: partido fixo (contratos recorrentes) × extras (projetos fechados — por etapas ou parcelados — e avulsos)
export const GRUPO_PARTIDO_FIXO = 'Partido Fixo';
export const GRUPO_EXTRAS = 'Extras';
export const grupoReceitaContrato = (contrato) => (contrato?.tipo_cobranca === 'partido_fixo' ? GRUPO_PARTIDO_FIXO : GRUPO_EXTRAS);
export const GRUPO_RETENCOES = 'Retenções na fonte (ISS)';
export const GRUPO_SEM_CATEGORIA = 'Sem categoria';
export const GRUPO_NAO_CLASSIFICADAS = 'Saídas não classificadas (extrato)';
// Categoria do plano que não é despesa: aparece abaixo do resultado ("Resultado após distribuição")
export const GRUPO_DISTRIBUICAO = 'Distribuição de lucros';
// Seções abaixo do "Resultado antes do Variável" (não entram nas despesas): cada uma por pessoa/favorecido.
//   Resultado antes do Variável − Variável = Resultado Operacional
//   − Rescisões − Antecipação de resultado − Distribuição de lucros = Resultado Líquido
export const SECOES_ABAIXO = {
  'Pessoal|Variável': 'variavel',
  'Pessoal|Rescisão': 'rescisao',
  'Pessoal|Antecipação de Resultado': 'antecipacao',
};
export const NOMES_SECAO = {
  receita: 'Receitas', despesa: 'Despesas', variavel: '(−) Variável', rescisao: '(−) Rescisões',
  antecipacao: '(−) Antecipação de resultado', distribuicao: '(−) Distribuição de lucros',
};
export const ORDEM_SECOES = ['receita', 'despesa', 'variavel', 'rescisao', 'antecipacao', 'distribuicao'];
export function secaoDaCategoria(cat) {
  if (!cat) return 'despesa';
  if (cat.grupo === GRUPO_DISTRIBUICAO) return 'distribuicao';
  return SECOES_ABAIXO[`${cat.grupo}|${cat.nome}`] || 'despesa';
}
// Nas seções abaixo do resultado a linha é a pessoa/favorecido (sem subcategoria)
const linhaDespesa = (cat, favorecido) => {
  const secao = secaoDaCategoria(cat);
  if (secao !== 'despesa') { const quem = favorecido || cat.nome; return { secao, grupo: quem, sub: quem }; }
  return { secao, grupo: cat ? cat.grupo : GRUPO_SEM_CATEGORIA, sub: cat ? cat.nome : (favorecido || 'Sem favorecido') };
};

// Parcelas que ainda vão entrar (Congelada = contrato pausado, fica fora)
export const PARCELAS_A_RECEBER = ['Pendente', 'NF Emitida'];

// ── Períodos ───────────────────────────────────────────────────────────────
export function periodoDe(data, agrupar = 'mes') {
  if (!data) return null;
  const ano = data.slice(0, 4), mes = Number(data.slice(5, 7));
  if (agrupar === 'ano') return ano;
  if (agrupar === 'semestre') return `${ano}-S${mes <= 6 ? 1 : 2}`;
  if (agrupar === 'trimestre') return `${ano}-T${Math.ceil(mes / 3)}`;
  return data.slice(0, 7);
}
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export function rotuloPeriodo(p) {
  if (/^\d{4}$/.test(p)) return p;
  if (/^\d{4}-S\d$/.test(p)) return `${p.slice(6)}º sem/${p.slice(2, 4)}`;
  if (/^\d{4}-T\d$/.test(p)) return `${p.slice(6)}º tri/${p.slice(2, 4)}`;
  return `${MESES[Number(p.slice(5, 7)) - 1]}/${p.slice(2, 4)}`;
}
// Primeiro e último mês (1–12) de um período: ano, semestre (S), trimestre (T) ou mês
export function mesesDoPeriodo(p) {
  const ano = Number(p.slice(0, 4));
  if (/^\d{4}$/.test(p)) return { ano, de: 1, ate: 12 };
  const n = Number(p.slice(6));
  if (/-S\d$/.test(p)) return { ano, de: n * 6 - 5, ate: n * 6 };
  if (/-T\d$/.test(p)) return { ano, de: n * 3 - 2, ate: n * 3 };
  const m = Number(p.slice(5, 7));
  return { ano, de: m, ate: m };
}
// Períodos entre dois meses (YYYY-MM), inclusive
export function listarPeriodos(mesDe, mesAte, agrupar = 'mes') {
  const out = [];
  let [a, m] = mesDe.split('-').map(Number);
  const [aFim, mFim] = mesAte.split('-').map(Number);
  while (a < aFim || (a === aFim && m <= mFim)) {
    const p = periodoDe(`${a}-${String(m).padStart(2, '0')}-01`, agrupar);
    if (out[out.length - 1] !== p) out.push(p);
    m++; if (m > 12) { m = 1; a++; }
  }
  return out;
}

// Mês de competência da parcela (mesma regra do Extrato): vencimento original; se a cobrança não é no mesmo mês
// do serviço, a competência é o mês anterior.
export function competenciaParcela(p) {
  const base = p.data_original || p.data_vencimento;
  if (!base) return null;
  const d = new Date(base.slice(0, 10) + 'T12:00:00Z');
  if (!p.contratos?.cobranca_mesmo_mes) d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 10);
}

// ── Lançamentos ────────────────────────────────────────────────────────────
// Cada lançamento: { secao: 'receita'|'despesa', grupo, sub, data, valor (positivo; retenção entra negativa), descricao, origem }
// creditos: entradas que devolvem uma despesa ({ data, valor, categoria_id, pagador, observacao }) — entram negativas
// na categoria creditada (ex.: restituição de imposto em Impostos, devolução de curso em Treinamento).
// projecao: null (só o realizado) ou { hoje, ate (YYYY-MM, último mês mostrado),
//   receitas: 'nenhuma' | 'futuras' | 'com_atrasadas', despesas: 'nenhuma' | 'futuras' | 'com_vencidas', recorrentes: bool }
// recorrentes + recorrenciasExistentes ({ recorrencia_id, vencimento } de todas as contas, inclusive canceladas):
// para projetar os meses de recorrente que ainda não têm conta.
export function lancamentosDre({ parcelas = [], contas = [], rateios = [], plano = [], avulsos = [], creditos = [], naoClassificadas = [], regime = 'caixa',
  projecao = null, recorrentes = [], recorrenciasExistentes = [], hoje: hojeParam = null }) {
  const out = [];
  // 'variavel' = receitas pelo caixa, despesas pela competência
  const caixaRec = regime === 'caixa' || regime === 'variavel';
  const caixa = regime === 'caixa'; // despesas
  const hoje = projecao?.hoje || hojeParam || new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const cliente = (p) => p.contratos?.clientes?.apelido || p.contratos?.clientes?.nome || 'Sem cliente';
  // data de um item previsto; null = fica fora (atrasado sem querer os atrasados)
  const dataPrevista = (venc, comp, incluirAtrasados, peloCaixa = caixa) => {
    if (!venc) return null;
    if (venc < hoje) return incluirAtrasados ? (peloCaixa ? hoje : comp) : null;
    return peloCaixa ? venc : comp;
  };

  for (const p of parcelas) {
    let data, previsto = false;
    if (p.status === 'Paga') data = caixaRec ? p.data_pagamento : competenciaParcela(p);
    else if (projecao && projecao.receitas !== 'nenhuma' && PARCELAS_A_RECEBER.includes(p.status)) {
      data = dataPrevista(p.data_vencimento, competenciaParcela(p), projecao.receitas === 'com_atrasadas', caixaRec);
      previsto = true;
    }
    if (!data) continue;
    const atrasada = previsto && p.data_vencimento < hoje;
    const desc = `${cliente(p)} — ${p.contratos?.titulo || 'contrato'}${p.numero ? ` #${p.numero}` : ''}${atrasada ? ` (atrasada, venceu ${p.data_vencimento.split('-').reverse().join('/')})` : ''}`;
    const extra = previsto ? { previsto: true } : {};
    out.push({ secao: 'receita', grupo: grupoReceitaContrato(p.contratos), sub: cliente(p), data, valor: Number(p.valor) || 0, descricao: desc, origem: 'parcela', id: p.id, ...extra });
    const ret = Number(p.retencao_issqn) || 0;
    if (ret > 0) out.push({ secao: 'receita', grupo: GRUPO_RETENCOES, sub: cliente(p), data, valor: -ret, descricao: `ISS retido — ${desc}`, origem: 'parcela', id: p.id, ...extra });
  }

  for (const a of avulsos) {
    if (!a.data) continue;
    // grupo/sub vêm prontos nos recebimentos tirados do extrato (receitas_extrato); nos avulsos do Inter, Extras
    // competência informada (mês do serviço) só vale fora do caixa
    const data = !caixaRec && a.competencia ? a.competencia : a.data;
    const ref = data !== a.data ? `recebido em ${a.data.split('-').reverse().join('/')}` : null;
    out.push({ secao: 'receita', grupo: a.grupo || GRUPO_EXTRAS, sub: a.sub || (a.observacao ? `Avulso · ${a.observacao}` : 'Avulso'), data, valor: Number(a.valor) || 0, descricao: [a.pagador, a.observacao, ref].filter(Boolean).join(' — '), origem: 'avulso' });
  }

  const catPorId = Object.fromEntries(plano.map(c => [c.id, c]));
  const partes = {};
  rateios.forEach(r => (partes[r.conta_id] ||= []).push(r));
  const lancarConta = (c, data, extra = {}) => {
    const pago = Number(c.valor_pago ?? c.valor) || 0;
    const devolvido = Number(c.valor_devolvido) || 0;      // Pix devolvido anula a saída (no todo ou em parte)
    const total = arred(pago - devolvido);
    if (total <= 0 && !partes[c.id]?.length) return; // ajuste sem pagamento (valor 0) entra pela divisão
    const fator = pago ? total / pago : 1;
    const detalheDev = devolvido > 0 ? `R$ ${devolvido.toFixed(2).replace('.', ',')} devolvido` : null;
    const itens = partes[c.id]?.length
      ? partes[c.id].map(r => ({ cat: r.categoria_id, valor: Number(r.valor) * fator, pessoa: r.pessoa, detalhe: [r.descricao, detalheDev].filter(Boolean).join(' — ') }))
      : [{ cat: c.categoria_id, valor: total, detalhe: detalheDev }];
    // abatimento da antecipação (linha negativa) fica no mesmo mês de referência do que ele abate (distribuição/variável)
    const ehAbat = (it) => it.valor < 0 && secaoDaCategoria(catPorId[it.cat]) === 'antecipacao';
    const principal = itens.find(it => !ehAbat(it));
    const compPrincipal = !caixa && principal ? competenciaDespesa(data, catPorId[principal.cat], c.competencia) : null;
    for (const it of itens) {
      const cat = catPorId[it.cat];
      // competência: mês de referência (regra da categoria ou mês informado na conta)
      const dataItem = caixa ? data : (ehAbat(it) && compPrincipal) ? compPrincipal : competenciaDespesa(data, cat, c.competencia);
      const ref = dataItem !== data ? `ref. ${rotuloPeriodo(dataItem.slice(0, 7))}, vence ${data.split('-').reverse().join('/')}` : null;
      out.push({
        ...linhaDespesa(cat, it.pessoa || c.favorecido), data: dataItem, valor: it.valor,
        descricao: [c.favorecido, c.descricao, it.detalhe, extra.nota, ref].filter(Boolean).join(' — '), origem: extra.origem || 'conta', id: c.id, ...(extra.previsto ? { previsto: true } : {}), ...(c.ajuste ? { ajuste: true } : {}),
      });
    }
  };
  for (const c of contas) {
    if (c.status === 'Cancelado') continue;
    if (['Pago', 'Conciliado'].includes(c.status)) {
      const data = caixa ? (c.data_pagamento || c.vencimento) : c.vencimento;
      // ajuste sem pagamento com data futura (parte de uma distribuição/variável ainda a pagar): é previsto, como o resto
      const ajusteFuturo = c.ajuste && (c.data_pagamento || c.vencimento) > hoje;
      if (ajusteFuturo) {
        if (projecao && projecao.despesas !== 'nenhuma') lancarConta(c, data, { previsto: true });
      } else if (data) lancarConta(c, data);
    } else if (projecao && projecao.despesas !== 'nenhuma' && c.status === 'Programado') {
      const data = dataPrevista(c.vencimento, c.vencimento, projecao.despesas === 'com_vencidas');
      if (data) lancarConta(c, data, { previsto: true, nota: c.vencimento < hoje ? `vencida em ${c.vencimento.split('-').reverse().join('/')}` : (c.valor_estimado ? 'estimativa' : null) });
    }
  }
  // Recorrentes: meses à frente que ainda não têm conta (a sincronização só cria 3 meses)
  if (projecao?.recorrentes && projecao.despesas !== 'nenhuma' && projecao.ate) {
    const tem = new Set(recorrenciasExistentes.map(e => `${e.recorrencia_id}|${String(e.vencimento).slice(0, 7)}`));
    for (const r of recorrentes) {
      if (!r.ativo) continue;
      // na competência vai um mês além: o que vence no mês seguinte ao último (DAS, encargos, salário até o dia 10) é dele
      const ultimoMes = caixa ? projecao.ate : proximoMes(projecao.ate);
      for (let mes = hoje.slice(0, 7); mes <= ultimoMes; mes = proximoMes(mes)) {
        if (mes < String(r.inicio).slice(0, 7) || (r.fim && mes > String(r.fim).slice(0, 7)) || tem.has(`${r.id}|${mes}`)) continue;
        const venc = vencimentoNoMes(r.dia_vencimento, mes);
        if (venc < hoje) continue;
        lancarConta({ id: null, favorecido: r.favorecido, descricao: r.descricao, valor: r.valor, categoria_id: r.categoria_id }, venc,
          { previsto: true, origem: 'recorrente', nota: 'recorrente, conta ainda não gerada' });
      }
    }
  }

  // Distribuição de lucros prevista: em janeiro e julho, pela média das 2 últimas distribuições (somando os pagamentos de
  // cada uma). Vai 6 meses além do último mês mostrado: na competência a de janeiro é de dezembro e a de julho, de junho.
  if (projecao?.distribuicao && projecao.ate) {
    const catDist = plano.find(c => c.grupo === GRUPO_DISTRIBUICAO);
    const idsDist = new Set(plano.filter(c => c.grupo === GRUPO_DISTRIBUICAO).map(c => c.id));
    const ehDist = (c) => idsDist.has(c.categoria_id) || (partes[c.id] || []).some(r => idsDist.has(r.categoria_id));
    const contasDist = contas.filter(c => c.status !== 'Cancelado' && ehDist(c));
    const porMes = {};
    for (const c of contasDist.filter(c => ['Pago', 'Conciliado'].includes(c.status))) {
      const mes = String(c.data_pagamento || c.vencimento).slice(0, 7);
      porMes[mes] = (porMes[mes] || 0) + Number(c.valor_pago ?? c.valor);
    }
    const ultimas = Object.keys(porMes).sort().slice(-2);
    const media = ultimas.length ? arred(ultimas.reduce((t, m) => t + porMes[m], 0) / ultimas.length) : 0;
    const jaTem = new Set(contasDist.map(c => String(c.data_pagamento || c.vencimento).slice(0, 7)));
    let ultimo = projecao.ate;
    for (let i = 0; i < 6; i++) ultimo = proximoMes(ultimo);
    if (catDist && media > 0) {
      for (let mes = hoje.slice(0, 7); mes <= ultimo; mes = proximoMes(mes)) {
        if (!['01', '07'].includes(mes.slice(5)) || jaTem.has(mes)) continue;
        const venc = vencimentoNoMes(10, mes) < hoje ? hoje : vencimentoNoMes(10, mes);
        lancarConta({ id: null, favorecido: 'Sócios', descricao: 'Distribuição de lucros prevista', valor: media, categoria_id: catDist.id, vencimento: venc }, venc,
          { previsto: true, origem: 'projecao', nota: `média das 2 últimas (${ultimas.map(m => rotuloPeriodo(m)).join(' e ')})` });
      }
    }
  }

  for (const cr of creditos) {
    if (!cr.data) continue;
    const cat = catPorId[cr.categoria_id];
    out.push({
      ...linhaDespesa(cat, cr.pagador || 'Crédito'), data: cr.data, valor: -(Number(cr.valor) || 0), descricao: ['Crédito', cr.pagador, cr.observacao].filter(Boolean).join(' — '), origem: 'credito',
    });
  }

  for (const s of naoClassificadas) {
    out.push({ secao: 'despesa', grupo: GRUPO_NAO_CLASSIFICADAS, sub: s.favorecido || 'Sem favorecido', data: s.data, valor: Number(s.valor) || 0, descricao: [s.favorecido, s.descricao].filter(Boolean).join(' — '), origem: 'extrato' });
  }
  return out.map(l => ({ ...l, valor: arred(l.valor) }));
}

// ── Competência das despesas ─────────────────────────────────────────────────
// Mês de referência de uma despesa no regime de competência: o mês informado na conta (contas_pagar.competencia,
// YYYY-MM); sem ele, o mês do vencimento — salvo as regras por categoria abaixo.
//   ate_dia_10:   o que vence até o dia 10 é do mês anterior (salário e PJ pagos no começo do mês seguinte)
//   mes_anterior: sempre do mês anterior (guias calculadas sobre a folha/faturamento do mês anterior)
//   fim_trimestre_anterior: último mês do trimestre anterior (variável trimestral pago em jan/abr/jul/out)
//   fim_semestre_anterior: último mês do semestre anterior (distribuição de lucros semestral, paga em jan/jul)
export const REGRAS_COMPETENCIA = {
  'Pessoal|Remuneração': 'ate_dia_10',
  'Pessoal|Equipe (PJ)': 'ate_dia_10',
  'Pessoal|Variável': 'fim_trimestre_anterior',
  'Distribuição de lucros|Distribuição de lucros': 'fim_semestre_anterior',
  'Pessoal|Encargos (FGTS, INSS, IRRF)': 'mes_anterior',
  'Impostos|Simples Nacional (DAS)': 'mes_anterior',
};
function mesAnterior(mes) {
  const [a, m] = mes.split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}
// venc: YYYY-MM-DD; cat: { grupo, nome } da categoria; mesInformado: YYYY-MM ou vazio → data (mesmo dia, no mês de referência)
export function competenciaDespesa(venc, cat, mesInformado) {
  if (!venc) return venc;
  let mes = venc.slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(mesInformado || '')) mes = mesInformado;
  else {
    const regra = cat && REGRAS_COMPETENCIA[`${cat.grupo}|${cat.nome}`];
    if (regra === 'mes_anterior' || (regra === 'ate_dia_10' && Number(venc.slice(8, 10)) <= 10)) mes = mesAnterior(mes);
    else if (regra === 'fim_trimestre_anterior' || regra === 'fim_semestre_anterior') {
      const meses = regra === 'fim_trimestre_anterior' ? 3 : 6;
      const [a, m] = mes.split('-').map(Number);
      const inicio = Math.floor((m - 1) / meses) * meses + 1; // trimestre: 1, 4, 7, 10; semestre: 1, 7
      mes = mesAnterior(`${a}-${String(inicio).padStart(2, '0')}`);
    }
  }
  return mes === venc.slice(0, 7) ? venc : vencimentoNoMes(Number(venc.slice(8, 10)), mes);
}

function proximoMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}
function vencimentoNoMes(dia, mes) {
  const [a, m] = mes.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${mes}-${String(Math.min(Number(dia) || 10, ultimo)).padStart(2, '0')}`;
}

// Último dia de um período (mês, trimestre, semestre ou ano)
export function fimPeriodo(p) {
  const { ano, ate } = mesesDoPeriodo(p);
  return vencimentoNoMes(31, `${ano}-${String(ate).padStart(2, '0')}`);
}

// Saldo bancário no fim de cada período. Período já fechado: saldo real do banco (saldosReais[data]). Período que
// termina hoje ou depois: saldo de hoje + o que está previsto (receitas − despesas − distribuição, pela data de caixa)
// até o fim dele. Sem projeção, só o período atual mostra o saldo (de hoje).
// → { periodo: { valor, tipo: 'real' | 'hoje' | 'projetado' } | null }
export function saldosPorPeriodo({ periodos, hoje, saldoHoje, saldosReais = {}, previstosCaixa = null }) {
  const out = {};
  for (const p of periodos) {
    const fim = fimPeriodo(p);
    if (fim < hoje) { out[p] = saldosReais[fim] == null ? null : { valor: saldosReais[fim], tipo: 'real' }; continue; }
    if (saldoHoje == null) { out[p] = null; continue; }
    const { ano, de } = mesesDoPeriodo(p);
    const comeco = `${ano}-${String(de).padStart(2, '0')}-01`;
    if (!previstosCaixa) { out[p] = comeco <= hoje ? { valor: saldoHoje, tipo: 'hoje' } : null; continue; }
    const fluxo = previstosCaixa.filter(l => l.previsto && l.data <= fim)
      .reduce((t, l) => t + (l.secao === 'receita' ? l.valor : -l.valor), 0);
    out[p] = { valor: arred(saldoHoje + fluxo), tipo: 'projetado' };
  }
  return out;
}

// ── Tabela ─────────────────────────────────────────────────────────────────
// ordemGrupos/ordemSubs: ordem do plano de contas (despesas). Receitas: Contratos, Avulsos, Retenções; subs por total.
// Linhas: { id, tipo: 'secao'|'grupo'|'sub'|'resultado'|'margem', secao, nome, nivel, pai, valores: {periodo: n}, total }
export function montarDre(lancamentos, { periodos, agrupar = 'mes', ordemGrupos = [], ordemSubs = {} }) {
  const dentro = new Set(periodos);
  // previstos: parte de cada célula que é projeção (para destacar na tela)
  const soma = (lista) => {
    const valores = Object.fromEntries(periodos.map(p => [p, 0]));
    const previstos = {};
    let total = 0, totalPrevisto = 0;
    for (const l of lista) {
      const p = periodoDe(l.data, agrupar);
      if (!dentro.has(p)) continue;
      valores[p] += l.valor; total += l.valor;
      if (l.previsto) { previstos[p] = (previstos[p] || 0) + l.valor; totalPrevisto += l.valor; }
    }
    for (const p of periodos) valores[p] = arred(valores[p]);
    for (const p of Object.keys(previstos)) previstos[p] = arred(previstos[p]);
    return { valores, total: arred(total), previstos, totalPrevisto: arred(totalPrevisto) };
  };
  const doPeriodo = lancamentos.filter(l => dentro.has(periodoDe(l.data, agrupar)));
  const linhas = [];
  const secao = (chave, nome, ordemFixa) => {
    const ls = doPeriodo.filter(l => l.secao === chave);
    const s = soma(ls);
    linhas.push({ id: chave, tipo: 'secao', secao: chave, nome, nivel: 0, pai: null, ...s, n: ls.length });
    const grupos = [...new Set(ls.map(l => l.grupo))].sort((a, b) => {
      const ia = ordemFixa.indexOf(a), ib = ordemFixa.indexOf(b);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
    });
    for (const g of grupos) {
      const lg = ls.filter(l => l.grupo === g);
      const gid = `${chave}|${g}`;
      const subs = [...new Set(lg.map(l => l.sub))];
      const folha = subs.length === 1 && subs[0] === g; // linha sem subcategoria (seções por pessoa)
      linhas.push({ id: gid, tipo: 'grupo', secao: chave, nome: g, nivel: 1, pai: chave, ...soma(lg), n: lg.length, ...(folha ? { folha: true } : {}) });
      if (folha) continue;
      const ord = ordemSubs[g] || [];
      const totais = Object.fromEntries(subs.map(s => [s, lg.filter(l => l.sub === s).reduce((t, l) => t + l.valor, 0)]));
      subs.sort((a, b) => {
        const ia = ord.indexOf(a), ib = ord.indexOf(b);
        if (ia >= 0 || ib >= 0) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
        return Math.abs(totais[b]) - Math.abs(totais[a]) || a.localeCompare(b);
      });
      for (const s of subs) {
        const lsub = lg.filter(l => l.sub === s);
        linhas.push({ id: `${gid}|${s}`, tipo: 'sub', secao: chave, grupo: g, nome: s, nivel: 2, pai: gid, ...soma(lsub), n: lsub.length });
      }
    }
    return s;
  };
  const rec = secao('receita', NOMES_SECAO.receita, [GRUPO_PARTIDO_FIXO, GRUPO_EXTRAS, GRUPO_RETENCOES]);
  const desp = secao('despesa', NOMES_SECAO.despesa, [...ordemGrupos, GRUPO_SEM_CATEGORIA, GRUPO_NAO_CLASSIFICADAS]);
  const vazio = { valores: Object.fromEntries(periodos.map(p => [p, 0])), total: 0, previstos: {}, totalPrevisto: 0 };
  // resultado = base − seções (com a parte prevista de cada período)
  const menos = (base, ...ss) => ({
    valores: Object.fromEntries(periodos.map(p => [p, arred(ss.reduce((t, x) => t - x.valores[p], base.valores[p]))])),
    total: arred(ss.reduce((t, x) => t - x.total, base.total)),
    previstos: Object.fromEntries(periodos.filter(p => [base, ...ss].some(x => x.previstos[p])).map(p => [p, arred(ss.reduce((t, x) => t - (x.previstos[p] || 0), base.previstos[p] || 0))])),
    totalPrevisto: arred(ss.reduce((t, x) => t - x.totalPrevisto, base.totalPrevisto)),
  });
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  const margem = (id, nome, r) => linhas.push({ id, tipo: 'margem', nome, nivel: 0, pai: null, valores: Object.fromEntries(periodos.map(p => [p, pct(r.valores[p], rec.valores[p])])), total: pct(r.total, rec.total) });
  const resultado = (id, nome, r) => linhas.push({ id, tipo: 'resultado', nome, nivel: 0, pai: null, ...r });
  // seções abaixo do resultado: só aparecem se houver lançamento no período
  const abaixo = (chave) => (doPeriodo.some(l => l.secao === chave) ? secao(chave, NOMES_SECAO[chave], []) : vazio);

  const res = menos(rec, desp);
  resultado('resultado', 'Resultado antes do Variável', res);
  margem('margem', 'Margem', res);
  const variavel = abaixo('variavel');
  const operacional = menos(res, variavel);
  resultado('resultado_operacional', 'Resultado Operacional', operacional);
  const resc = abaixo('rescisao'), ant = abaixo('antecipacao'), dist = abaixo('distribuicao');
  const liquido = menos(operacional, resc, ant, dist);
  resultado('resultado_liquido', 'Resultado Líquido', liquido);
  margem('margem_liquida', 'Margem líquida', liquido);
  return { periodos, linhas, receitaTotal: rec.total };
}

// ── Desconsiderar do resultado (filtro do momento) ───────────────────────────
// chaves: Set com 'secao|Grupo' (categoria inteira) ou 'secao|Grupo|Sub' (só a subcategoria)
export function desconsiderado(l, chaves) {
  return !!chaves?.size && (chaves.has(`${l.secao}|${l.grupo}`) || chaves.has(`${l.secao}|${l.grupo}|${l.sub}`));
}
export function separarDesconsiderados(lancamentos, chaves) {
  if (!chaves?.size) return { mantidos: lancamentos, fora: [] };
  const mantidos = [], fora = [];
  for (const l of lancamentos) (desconsiderado(l, chaves) ? fora : mantidos).push(l);
  return { mantidos, fora };
}
// Categorias que aparecem nos lançamentos, para montar a lista de escolha: [{ secao, grupo, subs: [] }]
export function categoriasDosLancamentos(lancamentos, { ordemGrupos = [] } = {}) {
  const mapa = new Map();
  for (const l of lancamentos) {
    const k = `${l.secao}|${l.grupo}`;
    if (!mapa.has(k)) mapa.set(k, { secao: l.secao, grupo: l.grupo, subs: new Set() });
    mapa.get(k).subs.add(l.sub);
  }
  const ordSecao = ['receita', 'despesa', 'distribuicao'];
  const pos = (g) => { const i = ordemGrupos.indexOf(g); return i < 0 ? 999 : i; };
  return [...mapa.values()]
    .map(c => ({ ...c, subs: [...c.subs].sort((a, b) => a.localeCompare(b)) }))
    .sort((a, b) => ordSecao.indexOf(a.secao) - ordSecao.indexOf(b.secao) || pos(a.grupo) - pos(b.grupo) || a.grupo.localeCompare(b.grupo));
}

// Lançamentos de uma célula (linha × período), para o detalhe
// periodo null = coluna Total: só os períodos mostrados (periodos), não o histórico todo
export function lancamentosDaCelula(lancamentos, linha, periodo, agrupar = 'mes', periodos = null) {
  const [secao, grupo, sub] = linha.id.split('|');
  const mostrados = periodos ? new Set(periodos) : null;
  return lancamentos
    .filter(l => (periodo ? periodoDe(l.data, agrupar) === periodo : !mostrados || mostrados.has(periodoDe(l.data, agrupar))) && l.secao === secao && (!grupo || l.grupo === grupo) && (!sub || l.sub === sub))
    .sort((a, b) => a.data.localeCompare(b.data) || b.valor - a.valor);
}

// CSV (ponto e vírgula, decimal com vírgula — abre direto no Excel em português)
export function csvDre({ periodos, linhas }, rotulo = rotuloPeriodo) {
  const num = (v) => (v == null ? '' : String(v).replace('.', ','));
  const cab = ['Linha', ...periodos.map(rotulo), 'Total'];
  const corpo = linhas.map(l => [`${'  '.repeat(l.nivel)}${l.nome}${l.tipo === 'margem' ? ' (%)' : ''}`, ...periodos.map(p => num(l.valores[p])), num(l.total)]);
  return [cab, ...corpo].map(r => r.map(c => /[;"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(';')).join('\n');
}
