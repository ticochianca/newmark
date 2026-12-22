// DRE (demonstração do resultado): linhas = receitas e despesas por categoria/subcategoria, colunas = períodos.
// Regras puras usadas pela tela (src/components/DreModule.js) e pelos testes (tests/dre.test.mjs).
//
// Regime de caixa: data em que o dinheiro entrou/saiu (parcela paga, conta paga, saída do extrato).
// Regime de competência: mês de referência da parcela (vencimento original, ajustado por "cobrança no mesmo mês") e
// vencimento da conta a pagar (inclui contas ainda programadas).

const arred = (v) => Math.round(v * 100) / 100;
export const GRUPO_CONTRATOS = 'Contratos';
export const GRUPO_AVULSOS = 'Serviços avulsos';
export const GRUPO_RETENCOES = 'Retenções na fonte (ISS)';
export const GRUPO_SEM_CATEGORIA = 'Sem categoria';
export const GRUPO_NAO_CLASSIFICADAS = 'Saídas não classificadas (extrato)';
// Categoria do plano que não é despesa: aparece abaixo do resultado ("Resultado após distribuição")
export const GRUPO_DISTRIBUICAO = 'Distribuição de lucros';

// ── Períodos ───────────────────────────────────────────────────────────────
export function periodoDe(data, agrupar = 'mes') {
  if (!data) return null;
  const ano = data.slice(0, 4), mes = Number(data.slice(5, 7));
  if (agrupar === 'ano') return ano;
  if (agrupar === 'trimestre') return `${ano}-T${Math.ceil(mes / 3)}`;
  return data.slice(0, 7);
}
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export function rotuloPeriodo(p) {
  if (/^\d{4}$/.test(p)) return p;
  if (/^\d{4}-T\d$/.test(p)) return `${p.slice(6)}º tri/${p.slice(2, 4)}`;
  return `${MESES[Number(p.slice(5, 7)) - 1]}/${p.slice(2, 4)}`;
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
export function lancamentosDre({ parcelas = [], contas = [], rateios = [], plano = [], avulsos = [], creditos = [], naoClassificadas = [], regime = 'caixa' }) {
  const out = [];
  const caixa = regime === 'caixa';
  const cliente = (p) => p.contratos?.clientes?.apelido || p.contratos?.clientes?.nome || 'Sem cliente';

  for (const p of parcelas) {
    if (p.status !== 'Paga') continue;
    const data = caixa ? p.data_pagamento : competenciaParcela(p);
    if (!data) continue;
    const desc = `${cliente(p)} — ${p.contratos?.titulo || 'contrato'}${p.numero ? ` #${p.numero}` : ''}`;
    out.push({ secao: 'receita', grupo: GRUPO_CONTRATOS, sub: cliente(p), data, valor: Number(p.valor) || 0, descricao: desc, origem: 'parcela', id: p.id });
    const ret = Number(p.retencao_issqn) || 0;
    if (ret > 0) out.push({ secao: 'receita', grupo: GRUPO_RETENCOES, sub: cliente(p), data, valor: -ret, descricao: `ISS retido — ${desc}`, origem: 'parcela', id: p.id });
  }

  for (const a of avulsos) {
    if (!a.data) continue;
    out.push({ secao: 'receita', grupo: GRUPO_AVULSOS, sub: a.observacao || 'Avulso', data: a.data, valor: Number(a.valor) || 0, descricao: [a.pagador, a.observacao].filter(Boolean).join(' — '), origem: 'avulso' });
  }

  const catPorId = Object.fromEntries(plano.map(c => [c.id, c]));
  const partes = {};
  rateios.forEach(r => (partes[r.conta_id] ||= []).push(r));
  for (const c of contas) {
    if (c.status === 'Cancelado') continue;
    if (caixa && !['Pago', 'Conciliado'].includes(c.status)) continue;
    const data = caixa ? (c.data_pagamento || c.vencimento) : c.vencimento;
    if (!data) continue;
    const pago = Number(c.valor_pago ?? c.valor) || 0;
    const devolvido = Number(c.valor_devolvido) || 0;      // Pix devolvido anula a saída (no todo ou em parte)
    const total = arred(pago - devolvido);
    if (total <= 0) continue;
    const fator = pago ? total / pago : 1;
    const detalheDev = devolvido > 0 ? `R$ ${devolvido.toFixed(2).replace('.', ',')} devolvido` : null;
    const itens = partes[c.id]?.length
      ? partes[c.id].map(r => ({ cat: r.categoria_id, valor: Number(r.valor) * fator, detalhe: [r.descricao, detalheDev].filter(Boolean).join(' — ') }))
      : [{ cat: c.categoria_id, valor: total, detalhe: detalheDev }];
    for (const it of itens) {
      const cat = catPorId[it.cat];
      out.push({
        secao: cat?.grupo === GRUPO_DISTRIBUICAO ? 'distribuicao' : 'despesa', grupo: cat ? cat.grupo : GRUPO_SEM_CATEGORIA, sub: cat ? cat.nome : (c.favorecido || 'Sem favorecido'), data, valor: it.valor,
        descricao: [c.favorecido, c.descricao, it.detalhe].filter(Boolean).join(' — '), origem: 'conta', id: c.id,
      });
    }
  }

  for (const cr of creditos) {
    if (!cr.data) continue;
    const cat = catPorId[cr.categoria_id];
    out.push({
      secao: cat?.grupo === GRUPO_DISTRIBUICAO ? 'distribuicao' : 'despesa', grupo: cat ? cat.grupo : GRUPO_SEM_CATEGORIA, sub: cat ? cat.nome : (cr.pagador || 'Crédito'),
      data: cr.data, valor: -(Number(cr.valor) || 0), descricao: ['Crédito', cr.pagador, cr.observacao].filter(Boolean).join(' — '), origem: 'credito',
    });
  }

  for (const s of naoClassificadas) {
    out.push({ secao: 'despesa', grupo: GRUPO_NAO_CLASSIFICADAS, sub: s.favorecido || 'Sem favorecido', data: s.data, valor: Number(s.valor) || 0, descricao: [s.favorecido, s.descricao].filter(Boolean).join(' — '), origem: 'extrato' });
  }
  return out.map(l => ({ ...l, valor: arred(l.valor) }));
}

// ── Tabela ─────────────────────────────────────────────────────────────────
// ordemGrupos/ordemSubs: ordem do plano de contas (despesas). Receitas: Contratos, Avulsos, Retenções; subs por total.
// Linhas: { id, tipo: 'secao'|'grupo'|'sub'|'resultado'|'margem', secao, nome, nivel, pai, valores: {periodo: n}, total }
export function montarDre(lancamentos, { periodos, agrupar = 'mes', ordemGrupos = [], ordemSubs = {} }) {
  const dentro = new Set(periodos);
  const soma = (lista) => {
    const valores = Object.fromEntries(periodos.map(p => [p, 0]));
    let total = 0;
    for (const l of lista) { const p = periodoDe(l.data, agrupar); if (dentro.has(p)) { valores[p] += l.valor; total += l.valor; } }
    for (const p of periodos) valores[p] = arred(valores[p]);
    return { valores, total: arred(total) };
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
      linhas.push({ id: gid, tipo: 'grupo', secao: chave, nome: g, nivel: 1, pai: chave, ...soma(lg), n: lg.length });
      const subs = [...new Set(lg.map(l => l.sub))];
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
  const rec = secao('receita', 'Receitas', [GRUPO_CONTRATOS, GRUPO_AVULSOS, GRUPO_RETENCOES]);
  const desp = secao('despesa', 'Despesas', [...ordemGrupos, GRUPO_SEM_CATEGORIA, GRUPO_NAO_CLASSIFICADAS]);
  const res = { valores: Object.fromEntries(periodos.map(p => [p, arred(rec.valores[p] - desp.valores[p])])), total: arred(rec.total - desp.total) };
  linhas.push({ id: 'resultado', tipo: 'resultado', nome: 'Resultado', nivel: 0, pai: null, ...res });
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  linhas.push({ id: 'margem', tipo: 'margem', nome: 'Margem', nivel: 0, pai: null, valores: Object.fromEntries(periodos.map(p => [p, pct(res.valores[p], rec.valores[p])])), total: pct(res.total, rec.total) });
  // Distribuição de lucros: só aparece se houver no período
  if (doPeriodo.some(l => l.secao === 'distribuicao')) {
    const dist = secao('distribuicao', 'Distribuição de lucros', []);
    linhas.push({ id: 'resultado_final', tipo: 'resultado', nome: 'Resultado após distribuição', nivel: 0, pai: null,
      valores: Object.fromEntries(periodos.map(p => [p, arred(res.valores[p] - dist.valores[p])])), total: arred(res.total - dist.total) });
  }
  return { periodos, linhas, receitaTotal: rec.total };
}

// Lançamentos de uma célula (linha × período), para o detalhe
export function lancamentosDaCelula(lancamentos, linha, periodo, agrupar = 'mes') {
  const [secao, grupo, sub] = linha.id.split('|');
  return lancamentos
    .filter(l => (!periodo || periodoDe(l.data, agrupar) === periodo) && l.secao === secao && (!grupo || l.grupo === grupo) && (!sub || l.sub === sub))
    .sort((a, b) => a.data.localeCompare(b.data) || b.valor - a.valor);
}

// CSV (ponto e vírgula, decimal com vírgula — abre direto no Excel em português)
export function csvDre({ periodos, linhas }, rotulo = rotuloPeriodo) {
  const num = (v) => (v == null ? '' : String(v).replace('.', ','));
  const cab = ['Linha', ...periodos.map(rotulo), 'Total'];
  const corpo = linhas.map(l => [`${'  '.repeat(l.nivel)}${l.nome}${l.tipo === 'margem' ? ' (%)' : ''}`, ...periodos.map(p => num(l.valores[p])), num(l.total)]);
  return [cab, ...corpo].map(r => r.map(c => /[;"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(';')).join('\n');
}
