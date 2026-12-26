// Fluxo de caixa projetado, dia a dia: parte do saldo de hoje no Inter e soma o que está previsto para entrar
// (parcelas a receber) e sair (contas programadas, recorrentes ainda sem conta, distribuição de lucros prevista).
// Usa os lançamentos previstos da DRE no regime de caixa (lancamentosDre com projeção) — mesma regra de datas:
// o que vence daqui em diante entra no vencimento; atrasados (se incluídos) entram hoje.

const arred = (v) => Math.round(v * 100) / 100;
export const somaDias = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// lancamentos: saída de lancamentosDre({ regime: 'caixa', projecao }); contam os previstos de hoje até `ate` e os
// ajustes sem pagamento já lançados com data futura (contas_pagar.ajuste, ex.: distribuição abatida da antecipação — somam zero).
// → { dias: [{ data, entradas, saidas, saldo, itens }], minimo: { data, saldo }, totalEntradas, totalSaidas, saldoFinal }
// Todos os dias do intervalo aparecem (dia sem movimento repete o saldo). Entradas: receitas (ISS retido reduz).
// Saídas: despesas e distribuição (crédito/devolução reduz).
export function fluxoDiario({ lancamentos, hoje, ate, saldoHoje }) {
  const porDia = {};
  for (const l of lancamentos) {
    if (l.data < hoje || l.data > ate || !(l.previsto || (l.ajuste && l.data > hoje))) continue;
    (porDia[l.data] ||= []).push(l);
  }
  const dias = [];
  let saldo = Number(saldoHoje) || 0;
  let totalEntradas = 0, totalSaidas = 0, minimo = null;
  for (let d = hoje; d <= ate; d = somaDias(d, 1)) {
    const itens = (porDia[d] || []).sort((a, b) => (a.secao === 'receita' ? 0 : 1) - (b.secao === 'receita' ? 0 : 1) || b.valor - a.valor);
    const entradas = arred(itens.filter(l => l.secao === 'receita').reduce((t, l) => t + l.valor, 0));
    const saidas = arred(itens.filter(l => l.secao !== 'receita').reduce((t, l) => t + l.valor, 0));
    saldo = arred(saldo + entradas - saidas);
    totalEntradas += entradas; totalSaidas += saidas;
    dias.push({ data: d, entradas, saidas, saldo, itens });
    if (!minimo || saldo < minimo.saldo) minimo = { data: d, saldo };
  }
  return { dias, minimo, totalEntradas: arred(totalEntradas), totalSaidas: arred(totalSaidas), saldoFinal: dias.length ? dias[dias.length - 1].saldo : arred(Number(saldoHoje) || 0) };
}

// Soma ao saldo de cada dia o valor (líquido) dos investimentos naquele dia (invPorDia: { data: { liquido } };
// dia sem valor = o último conhecido antes dele). Recalcula menor saldo e saldo final.
export function somarInvestimentos(fluxo, invPorDia) {
  const datas = Object.keys(invPorDia || {}).sort();
  if (!datas.length) return { ...fluxo, investido: null };
  let k = -1;
  const dias = fluxo.dias.map(d => {
    while (k + 1 < datas.length && datas[k + 1] <= d.data) k++;
    const inv = k >= 0 ? invPorDia[datas[k]].liquido : 0;
    return { ...d, investido: inv, saldoConta: d.saldo, saldo: arred(d.saldo + inv) };
  });
  const minimo = dias.reduce((m, d) => (!m || d.saldo < m.saldo ? { data: d.data, saldo: d.saldo } : m), null);
  return { ...fluxo, dias, minimo, saldoFinal: dias.length ? dias[dias.length - 1].saldo : fluxo.saldoFinal, investido: dias.length ? dias[0].investido : 0 };
}
