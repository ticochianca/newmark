import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comissaoDaParcela, descricaoDaComissao, lerAbatimento, fmtPercentual, lerPercentual, comissoesUnificadas, parcelasPagasSemComissao } from '../src/lib/prospeccao.mjs';

test('comissão da parcela e percentual', () => {
  assert.equal(comissaoDaParcela(2500, 42.5), 1062.5);
  assert.equal(comissaoDaParcela(5500, 30, 15), 1402.5);
  assert.equal(comissaoDaParcela(2500, 50, 15), 1062.5);
  assert.equal(descricaoDaComissao(3, 30, 15), 'Parcela 3 — 30% do líquido (−15% imposto)');
  assert.equal(descricaoDaComissao(1, 42.5), 'Parcela 1 — 42,5%');
  assert.deepEqual([lerAbatimento(''), lerAbatimento('15%'), lerAbatimento('100')], [0, 15, null]);
  assert.equal(comissaoDaParcela('1000.01', 33.333), 333.33);
  assert.equal(fmtPercentual(42.5), '42,5%');
  assert.equal(lerPercentual('42,5%'), 42.5);
  assert.equal(lerPercentual('0'), null);
  assert.equal(lerPercentual('101'), null);
  assert.equal(lerPercentual('abc'), null);
});

test('comissoesUnificadas junta comissão única do contrato e as lançadas por parcela', () => {
  const l = comissoesUnificadas({
    contratos: [
      { id: 'k1', titulo: 'Consultoria', prospeccao_usuario_id: 'u1', prospeccao_valor: '960', prospeccao_status: null, prospeccao_data: '2026-06-20', clientes: { apelido: 'Pedra' } },
      { id: 'k2', titulo: 'X', prospeccao_usuario_id: null },
    ],
    geradas: [{ id: 'c1', contrato_id: 'k3', usuario_id: 'u1', valor: '1062.50', status: 'Pendente', data: '2026-12-30', descricao: 'Parcela 3 — 42,5%', parcela_id: 'p3', regra_id: 'r1', contratos: { titulo: 'Governança', clientes: { apelido: 'Cambrige' } } }],
    nomePorId: { u1: 'Renata Chianca' },
  });
  assert.equal(l.length, 2);
  assert.deepEqual([l[0].origem, l[0].status, l[0].valor, l[0].descricao], ['contrato', 'Pendente', 960, 'Prospecção Pedra (Consultoria)']);
  assert.deepEqual([l[1].origem, l[1].pessoa, l[1].valor, l[1].descricao, l[1].detalhe], ['parcela', 'Renata Chianca', 1062.5, 'Prospecção Cambrige — Parcela 3 — 42,5%', 'Parcela 3 — 42,5%']);
});

test('parcelasPagasSemComissao: só pagas e sem comissão da mesma pessoa', () => {
  const parcelas = [
    { id: 'p2', numero: 2, status: 'Paga' }, { id: 'p1', numero: 1, status: 'Paga' },
    { id: 'p3', numero: 3, status: 'Pendente' }, { id: 'p4', numero: 4, status: 'Paga' },
  ];
  const comissoes = [{ parcela_id: 'p4', usuario_id: 'u1' }, { parcela_id: 'p2', usuario_id: 'u2' }];
  assert.deepEqual(parcelasPagasSemComissao({ parcelas, comissoes, usuarioId: 'u1' }).map(p => p.id), ['p1', 'p2']);
  assert.deepEqual(parcelasPagasSemComissao({ parcelas, comissoes }).map(p => p.id), ['p1']);
});
