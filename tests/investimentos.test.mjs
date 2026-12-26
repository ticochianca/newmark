import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aliquotaIR, simular, posicao, projetar, investidoNasDatas } from '../src/lib/investimentos.mjs';
import { fluxoDiario, somarInvestimentos } from '../src/lib/fluxoCaixa.mjs';

const cdiFixo = (de, ate, taxa) => {
  const o = {};
  for (let d = de; d <= ate; d = new Date(Date.parse(d + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10)) {
    const w = new Date(d + 'T12:00:00Z').getUTCDay();
    if (w && w !== 6) o[d] = taxa;
  }
  return o;
};

test('IR regressivo por prazo', () => {
  assert.equal(aliquotaIR(10), 0.225);
  assert.equal(aliquotaIR(181), 0.2);
  assert.equal(aliquotaIR(361), 0.175);
  assert.equal(aliquotaIR(721), 0.15);
});

test('simular: aplicação rende CDI e líquido desconta IR do rendimento', () => {
  const cdi = cdiFixo('2026-01-01', '2026-01-31', 0.05);
  const r = simular({ inicio: '2026-01-01', fim: '2026-01-31', movimentos: [{ data: '2026-01-02', tipo: 'aplicacao', valor: 10000 }], cdi });
  assert.ok(r.bruto > 10000);
  const rend = r.bruto - 10000;
  assert.ok(Math.abs(r.liquido - (10000 + rend * 0.775)) < 0.02);
  const semIr = simular({ inicio: '2026-01-01', fim: '2026-01-31', movimentos: [{ data: '2026-01-02', tipo: 'aplicacao', valor: 10000 }], cdi, ir: false });
  assert.equal(semIr.liquido, semIr.bruto);
});

test('posicao: acha o saldo inicial que bate com o saldo informado', () => {
  const cdi = cdiFixo('2026-01-01', '2026-03-31', 0.05);
  const movimentos = [{ data: '2026-02-02', tipo: 'resgate', valor: 1000 }];
  const alvo = simular({ inicio: '2026-01-01', fim: '2026-03-31', saldoInicial: 5000, movimentos, cdi });
  const p = posicao({ inicio: '2026-01-01', dataSaldo: '2026-03-31', saldoInformado: alvo.bruto, movimentos, cdi });
  assert.ok(Math.abs(p.saldoInicial - 5000) < 1);
  assert.ok(Math.abs(p.diferenca) < 0.05);
});

test('projetar rende só em dias úteis; investidoNasDatas usa o último conhecido', () => {
  const pr = projetar({ de: '2026-12-25', ate: '2026-12-28', bruto: 1000, liquido: 900, taxa: 0.05 }); // 26 sáb, 27 dom, 28 seg
  assert.equal(pr['2026-12-26'].bruto, 1000);
  assert.equal(pr['2026-12-27'].bruto, 1000);
  assert.equal(pr['2026-12-28'].bruto, 1000.5);
  assert.equal(pr['2026-12-28'].liquido, 900.45);
  const v = investidoNasDatas({ '2026-01-10': { liquido: 5 }, '2026-01-20': { liquido: 7 } }, ['2026-01-01', '2026-01-15', '2026-02-01']);
  assert.deepEqual(v, { '2026-01-01': 0, '2026-01-15': 5, '2026-02-01': 7 });
});

test('fluxo: somar investimentos ao saldo diário', () => {
  const f = fluxoDiario({ lancamentos: [], hoje: '2026-12-25', ate: '2026-12-27', saldoHoje: 100 });
  const g = somarInvestimentos(f, { '2026-12-25': { liquido: 50 }, '2026-12-27': { liquido: 60 } });
  assert.deepEqual(g.dias.map(d => d.saldo), [150, 150, 160]);
  assert.equal(g.saldoFinal, 160);
  assert.equal(g.minimo.saldo, 150);
});
