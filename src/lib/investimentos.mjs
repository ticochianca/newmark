// Posição de um investimento pós-fixado (CDB % do CDI), dia a dia — regras puras (tests/investimentos.test.mjs).
//
// A API PJ do Inter não informa o saldo aplicado. Parte-se do saldo informado numa data e das aplicações/resgates do
// extrato; o rendimento é o CDI diário (Banco Central, só dias úteis) × % do CDI. O saldo antes da primeira aplicação
// conhecida (saldo inicial) é achado de forma que a simulação chegue ao saldo informado.
// Cada aplicação é um lote (para o IR regressivo pela idade); resgate tira dos lotes mais antigos e, com IR, o valor
// que cai na conta é o líquido — o lote perde o bruto correspondente.

const arred = (v) => Math.round(v * 100) / 100;
export const somaDias = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const diasEntre = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);

// Tabela regressiva do IR em renda fixa
export function aliquotaIR(dias) {
  if (dias <= 180) return 0.225;
  if (dias <= 360) return 0.2;
  if (dias <= 720) return 0.175;
  return 0.15;
}

// movimentos: [{ data, tipo: 'aplicacao'|'resgate', valor }]; cdi: { 'YYYY-MM-DD': taxa % ao dia }; percentual: % do CDI
// → { porDia: { data: { bruto, liquido } }, bruto, liquido, aplicado (principal restante), falta }
// falta > 0: resgates maiores que o saldo simulado (o saldo inicial está baixo demais)
export function simular({ inicio, fim, saldoInicial = 0, movimentos = [], cdi = {}, percentual = 100, ir = true }) {
  const lotes = saldoInicial > 0 ? [{ data: inicio, principal: saldoInicial, valor: saldoInicial }] : [];
  const porData = {};
  for (const m of movimentos) (porData[m.data] ||= []).push(m);
  const irDe = (l, d) => (ir ? Math.max(0, l.valor - l.principal) * aliquotaIR(diasEntre(l.data, d)) : 0);
  let falta = 0;
  const porDia = {};
  for (let d = inicio; d <= fim; d = somaDias(d, 1)) {
    // movimentos do dia: aplicação vira lote; resgate (líquido) sai dos lotes mais antigos
    for (const m of (porData[d] || []).sort((a, b) => (a.tipo === 'aplicacao' ? -1 : 1) - (b.tipo === 'aplicacao' ? -1 : 1))) {
      const v = Number(m.valor);
      if (m.tipo === 'aplicacao') { lotes.push({ data: d, principal: v, valor: v }); continue; }
      let resta = v;
      for (const l of lotes) {
        if (resta <= 0.000001 || l.valor <= 0) continue;
        const liq = l.valor - irDe(l, d);
        const q = Math.min(1, resta / liq);
        resta -= liq * q;
        l.valor *= 1 - q; l.principal *= 1 - q;
      }
      falta += Math.max(0, resta);
    }
    // rende o CDI do dia (dia útil) sobre o que ficou aplicado
    const taxa = Number(cdi[d]) || 0;
    if (taxa) { const f = 1 + (taxa / 100) * (percentual / 100); for (const l of lotes) l.valor *= f; }
    const bruto = lotes.reduce((t, l) => t + l.valor, 0);
    const liquido = bruto - lotes.reduce((t, l) => t + irDe(l, d), 0);
    porDia[d] = { bruto: arred(bruto - falta), liquido: arred(liquido - falta) };
  }
  const ult = porDia[fim] || { bruto: 0, liquido: 0 };
  return { porDia, bruto: ult.bruto, liquido: ult.liquido, aplicado: arred(lotes.reduce((t, l) => t + l.principal, 0)), falta: arred(falta) };
}

// Acha o saldo inicial que faz a simulação chegar ao saldo informado (bruto) na data_saldo.
// Se mesmo com saldo inicial zero a simulação passa do informado, fica zero e `diferenca` diz quanto sobra
// (resgates que faltam no extrato, % do CDI menor ou saldo informado líquido).
export function posicao({ inicio, dataSaldo, saldoInformado, movimentos = [], cdi = {}, percentual = 100, ir = true }) {
  const base = { inicio, fim: dataSaldo, movimentos, cdi, percentual, ir };
  const final = (s0) => simular({ ...base, saldoInicial: s0 }).bruto;
  let saldoInicial = 0, diferenca = 0;
  const comZero = final(0);
  if (comZero > saldoInformado) diferenca = arred(comZero - saldoInformado);
  else {
    let lo = 0, hi = Math.max(1000, saldoInformado * 2 + movimentos.reduce((t, m) => t + Number(m.valor), 0));
    while (final(hi) < saldoInformado) hi *= 2;
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (final(mid) < saldoInformado) lo = mid; else hi = mid; }
    saldoInicial = arred((lo + hi) / 2);
  }
  const sim = simular({ ...base, saldoInicial });
  return { ...sim, saldoInicial, diferenca };
}

// Projeção para frente (sem novas aplicações/resgates): rende a última taxa do CDI nos dias úteis (seg–sex).
// O líquido acompanha na mesma proporção do líquido/bruto de hoje. → { data: { bruto, liquido } }
export function projetar({ de, ate, bruto, liquido, taxa, percentual = 100 }) {
  const out = {};
  const f = 1 + (Number(taxa) / 100) * (percentual / 100);
  const prop = bruto ? liquido / bruto : 1;
  let b = bruto;
  for (let d = somaDias(de, 1); d <= ate; d = somaDias(d, 1)) {
    const dow = new Date(d + 'T12:00:00Z').getUTCDay();
    if (dow !== 0 && dow !== 6) b *= f;
    out[d] = { bruto: arred(b), liquido: arred(b * prop) };
  }
  return out;
}

// Valor (líquido) no fim de cada data; datas antes do primeiro dia = 0; depois do último conhecido = último
export function investidoNasDatas(porDia, datas) {
  const dias = Object.keys(porDia).sort();
  return Object.fromEntries(datas.map(d => {
    if (porDia[d]) return [d, porDia[d].liquido];
    const ant = dias.filter(x => x <= d).pop();
    return [d, ant ? porDia[ant].liquido : 0];
  }));
}
