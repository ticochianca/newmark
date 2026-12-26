import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fluxoDiario } from '../src/lib/fluxoCaixa.mjs';

test('fluxo diário: saldo acumulado, todos os dias, só previstos no intervalo', () => {
  const lancamentos = [
    { secao: 'receita', data: '2026-12-26', valor: 5000, previsto: true },
    { secao: 'receita', data: '2026-12-26', valor: -250, previsto: true },          // ISS retido
    { secao: 'despesa', data: '2026-12-27', valor: 12000, previsto: true },
    { secao: 'distribuicao', data: '2026-12-27', valor: 1000, previsto: true },
    { secao: 'despesa', data: '2026-12-27', valor: 300, previsto: false },          // realizado: já está no saldo
    { secao: 'despesa', data: '2026-12-30', valor: 99, previsto: true },            // depois do fim
  ];
  const f = fluxoDiario({ lancamentos, hoje: '2026-12-25', ate: '2026-12-28', saldoHoje: 10000 });
  assert.deepEqual(f.dias.map(d => [d.data, d.entradas, d.saidas, d.saldo]), [
    ['2026-12-25', 0, 0, 10000], ['2026-12-26', 4750, 0, 14750], ['2026-12-27', 0, 13000, 1750], ['2026-12-28', 0, 0, 1750],
  ]);
  assert.deepEqual(f.minimo, { data: '2026-12-27', saldo: 1750 });
  assert.equal(f.totalEntradas, 4750);
  assert.equal(f.totalSaidas, 13000);
  assert.equal(f.saldoFinal, 1750);
});

test('fluxo diário: ajuste já lançado com data futura aparece no dia (soma zero)', () => {
  const lancamentos = [
    { data: '2027-01-20', secao: 'distribuicao', valor: 11250, ajuste: true },
    { data: '2027-01-20', secao: 'antecipacao', valor: -11250, ajuste: true },
    { data: '2026-12-25', secao: 'despesa', valor: 999, previsto: false }, // já realizado hoje: já está no saldo
  ];
  const f = fluxoDiario({ lancamentos, hoje: '2026-12-25', ate: '2027-01-31', saldoHoje: 100 });
  const dia = f.dias.find(d => d.data === '2027-01-20');
  assert.equal(dia.itens.length, 2);
  assert.equal(f.saldoFinal, 100);
  assert.equal(f.dias[0].itens.length, 0);
});
