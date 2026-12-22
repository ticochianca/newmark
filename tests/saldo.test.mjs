import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saldosDiarios, movimentosInvestimento, hojeBrasil } from '../src/lib/saldo.mjs';

test('saldo do dia voltando pelas movimentações (caso real de 17-18/12)', () => {
  const itens = [
    { data: '2026-12-18', tipo: 'entrada', valor: 4200 }, { data: '2026-12-18', tipo: 'entrada', valor: 2640 }, { data: '2026-12-18', tipo: 'entrada', valor: 2960 },
    { data: '2026-12-18', tipo: 'saida', valor: 11695.93 }, { data: '2026-12-18', tipo: 'saida', valor: 5438.32 },
    { data: '2026-12-16', tipo: 'saida', valor: 1000 },
  ];
  const r = saldosDiarios(itens, 9993.76);
  assert.equal(r.porDia['2026-12-18'], 9993.76);
  assert.equal(r.porDia['2026-12-16'], 17328.01, 'fim do dia 16 = fim do dia 17 (sem movimento no 17)');
  assert.equal(r.inicial, 18328.01);
  assert.deepEqual(r.dias.map(d => d.data), ['2026-12-18', '2026-12-16']);
  assert.equal(r.dias[0].saidas, 17134.25);
});

test('movimentos de investimento', () => {
  const m = movimentosInvestimento([
    { data: '2026-11-01', tipo: 'saida', valor: 20000, tipo_transacao: 'INVESTIMENTO', titulo: 'Aplicação', descricao: 'Cdb Di Liq' },
    { data: '2026-11-10', tipo: 'entrada', valor: 500, tipo_transacao: 'INVESTIMENTO', titulo: 'Resgate', descricao: 'Cdb Di Liq' },
    { data: '2026-11-10', tipo: 'entrada', valor: 9, tipo_transacao: 'PIX' },
  ]);
  assert.deepEqual([m.aplicado, m.resgatado, m.movimentos.length, m.movimentos[0].tipo], [20000, 500, 2, 'aplicacao']);
});

test('hoje no fuso de Brasília', () => {
  assert.equal(hojeBrasil(new Date('2026-12-22T02:00:00Z')), '2026-12-21');
  assert.equal(hojeBrasil(new Date('2026-12-22T04:00:00Z')), '2026-12-22');
});

test('saldo nas datas: volta do saldo de hoje pelos movimentos', async () => {
  const { saldoNasDatas } = await import('../src/lib/saldo.mjs');
  const itens = [
    { data: '2026-11-30', tipo: 'entrada', valor: 500 }, // não conta para 30/11 (é do próprio dia)
    { data: '2026-12-05', tipo: 'saida', valor: 300 },
    { data: '2026-12-20', tipo: 'entrada', valor: 1000 },
  ];
  assert.deepEqual(saldoNasDatas(itens, 10000, ['2026-11-30', '2026-12-10']), { '2026-11-30': 9300, '2026-12-10': 9000 });
});
