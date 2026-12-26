import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarMapa, mesmoFavorecido, listarMeses, somaMes, situacao } from '../src/lib/recorrentesMapa.mjs';

const plano = [
  { id: 'rem', grupo: 'Pessoal', nome: 'Remuneração', ordem: 100 },
  { id: 'sau', grupo: 'Pessoal', nome: 'Plano de saúde', ordem: 103 },
  { id: 'cont', grupo: 'Administrativo', nome: 'Contabilidade', ordem: 300 },
];
const rec = (o) => ({ ativo: true, inicio: '2026-12-01', fim: null, valor_variavel: false, ...o });

test('meses', () => {
  assert.equal(somaMes('2026-11', 2), '2027-01');
  assert.deepEqual(listarMeses('2026-11', 3), ['2026-11', '2026-12', '2027-01']);
});

test('mesmo favorecido por documento ou nome', () => {
  assert.ok(mesmoFavorecido({ favorecido: 'Sul América' }, { favorecido: 'SUL AMERICA COMPANHIA DE SEGURO SAUDE' }));
  assert.ok(mesmoFavorecido({ favorecido: 'Mota e Carvalho Contabilidade' }, { favorecido: 'MOTA CARVALHO CONTABILIDADE LTDA' }));
  assert.ok(!mesmoFavorecido({ favorecido: 'Renata', favorecido_doc: '111' }, { favorecido: 'Renata', favorecido_doc: '222' }));
  assert.ok(!mesmoFavorecido({ favorecido: 'Receita Federal' }, { favorecido: 'Cef Matriz' }));
});

test('situações: pago, vencida, a vencer, sem conta, previsto, fora', () => {
  const r = rec({ valor: 100 });
  const hoje = '2026-12-22';
  assert.equal(situacao(r, '2026-12', { status: 'Conciliado', valor: 100, valor_pago: 102, data_pagamento: '2026-12-07' }, { hoje }).valor, 102);
  assert.equal(situacao(r, '2026-12', { status: 'Programado', valor: 100, vencimento: '2026-12-10' }, { hoje }).estado, 'vencida');
  assert.equal(situacao(r, '2026-12', { status: 'Programado', valor: 100, vencimento: '2026-12-30' }, { hoje }).estado, 'a_vencer');
  assert.equal(situacao(r, '2026-12', null, { hoje }).estado, 'sem_conta');
  assert.equal(situacao(r, '2027-04', null, { hoje }).estado, 'previsto');
  assert.equal(situacao(r, '2026-11', null, { hoje }).estado, 'fora', 'antes de começar não cobra');
  assert.equal(situacao({ ...r, fim: '2027-01-31' }, '2027-02', null, { hoje }).estado, 'fora');
});

test('mapa: agrupa como a DRE, acha pagamento antigo pelo nome e valor, aponta o que falta', () => {
  const recorrentes = [
    rec({ id: 'r1', favorecido: 'Sul América', valor: 7969.32, categoria_id: 'sau', inicio: '2027-01-01' }),
    rec({ id: 'r2', favorecido: 'Sul América', valor: 122.98, categoria_id: 'sau', inicio: '2027-01-01' }),
    rec({ id: 'r3', favorecido: 'Renata', favorecido_doc: '083', valor: 13000, categoria_id: 'rem' }),
    rec({ id: 'r4', favorecido: 'Mota e Carvalho', valor: 1621, categoria_id: 'cont', inicio: '2026-11-01' }),
    rec({ id: 'r5', favorecido: 'Antiga', valor: 50, categoria_id: 'cont', ativo: false }),
  ];
  const contas = [
    { id: 'a', status: 'Conciliado', favorecido: 'SUL AMERICA CIA', categoria_id: 'sau', valor: 122.98, data_pagamento: '2026-12-07' },
    { id: 'b', status: 'Conciliado', favorecido: 'SUL AMERICA CIA', categoria_id: 'sau', valor: 7969.32, data_pagamento: '2026-12-07' },
    { id: 'c', status: 'Programado', favorecido: 'Renata', categoria_id: 'rem', valor: 13000, vencimento: '2026-12-30', recorrencia_id: 'r3' },
    { id: 'd', status: 'Conciliado', favorecido: 'MOTA CARVALHO', categoria_id: 'cont', valor: 1621, data_pagamento: '2026-11-16' },
  ];
  const m = montarMapa({ recorrentes, contas, plano, ordemGrupos: ['Pessoal', 'Administrativo'], meses: ['2026-11', '2026-12', '2027-01'], hoje: '2026-12-22' });
  assert.deepEqual(m.blocos.map(b => b.nome), ['Pessoal', 'Administrativo']);
  assert.deepEqual(m.blocos[0].subs.map(s => s.nome), ['Remuneração', 'Plano de saúde']);
  const linha = (id) => m.blocos.flatMap(b => b.subs.flatMap(s => s.linhas)).find(l => l.rec.id === id);
  assert.equal(linha('r1').celulas['2026-12'].conta.id, 'b', 'boleto grande casa com a recorrente grande');
  assert.equal(linha('r2').celulas['2026-12'].conta.id, 'a');
  assert.equal(linha('r1').celulas['2027-01'].estado, 'previsto');
  assert.equal(linha('r3').celulas['2026-12'].estado, 'a_vencer');
  assert.equal(linha('r4').celulas['2026-11'].estado, 'pago');
  assert.equal(linha('r4').celulas['2026-12'].estado, 'sem_conta', 'contabilidade de dezembro não lançada');
  assert.deepEqual(m.alertas.map(a => [a.rec.id, a.mes]), [['r4', '2026-12']]);
  assert.equal(m.pausadas.length, 1);
  assert.equal(m.blocos[0].totais['2026-12'], 13000 + 7969.32 + 122.98);
  // r1 começa em jan, mas foi paga em dez: vale desde dez; em nov (antes) fica fora
  assert.equal(linha('r1').celulas['2026-11'].estado, 'fora');
});

test('mapa: pagamento atrasado conta no mês certo, dia ainda não chegou não é alerta, valor antigo diferente não puxa o início', () => {
  const recorrentes = [
    rec({ id: 'sal', favorecido: 'Renata', valor: 3000, dia_vencimento: 30, categoria_id: 'rem', inicio: '2027-01-01' }),
    rec({ id: 'nova', favorecido: 'Erika', valor: 13000, dia_vencimento: 30, categoria_id: 'rem', inicio: '2026-12-01' }),
    rec({ id: 'cont', favorecido: 'Mota', valor: 1621, dia_vencimento: 15, categoria_id: 'cont', inicio: '2027-01-01' }),
  ];
  const contas = [
    { id: 's1', status: 'Conciliado', favorecido: 'Renata', categoria_id: 'rem', valor: 3000, vencimento: '2026-10-30' },
    { id: 's2', status: 'Conciliado', favorecido: 'Renata', categoria_id: 'rem', valor: 3000, vencimento: '2026-12-03' }, // é a de novembro
    { id: 'e1', status: 'Conciliado', favorecido: 'Erika', categoria_id: 'rem', valor: 7200, vencimento: '2026-11-30' },
    { id: 'm1', status: 'Conciliado', favorecido: 'Mota', categoria_id: 'cont', valor: 1621, vencimento: '2026-11-15' },
    { id: 'm2', status: 'Conciliado', favorecido: 'Mota', categoria_id: 'cont', valor: 3242, vencimento: '2026-12-15' },
  ];
  const m = montarMapa({ recorrentes, contas, plano, meses: ['2026-10', '2026-11', '2026-12'], hoje: '2026-12-22' });
  const linha = (id) => m.blocos.flatMap(b => b.subs.flatMap(s => s.linhas)).find(l => l.rec.id === id);
  assert.equal(linha('sal').celulas['2026-11'].conta.id, 's2');
  assert.equal(linha('sal').celulas['2026-12'].estado, 'previsto', 'vence dia 30, ainda não chegou');
  assert.equal(linha('nova').celulas['2026-11'].estado, 'fora', 'salário antigo de outro valor não conta');
  assert.equal(linha('cont').celulas['2026-12'].conta.id, 'm2', 'múltiplo do valor vale');
  assert.deepEqual(m.alertas, []);
});

test('mapa: mês pago junto com outro lançamento aparece como incluído e o lançamento não serve para outra recorrente', async () => {
  const { candidatosPagoJunto } = await import('../src/lib/recorrentesMapa.mjs');
  const recorrentes = [
    rec({ id: 'thi', favorecido: 'Renata', descricao: 'Pró-labore — Thiago', valor: 4454, dia_vencimento: 30, categoria_id: 'rem' }),
    rec({ id: 'rog', favorecido: 'Rogerio', valor: 4454, dia_vencimento: 30, categoria_id: 'rem' }),
  ];
  const contas = [
    { id: 'p1', status: 'Conciliado', favorecido: 'Rogerio', categoria_id: 'rem', valor: 4454, vencimento: '2026-12-16', descricao: 'Para Thiago' },
    { id: 'x', status: 'Cancelado', favorecido: 'Renata', valor: 4454, vencimento: '2026-12-30', recorrencia_id: 'thi', pago_em_conta_id: 'p1' },
    { id: 'outra', status: 'Conciliado', favorecido: 'Sul America', categoria_id: 'sau', valor: 100, vencimento: '2026-12-20' },
  ];
  const m = montarMapa({ recorrentes, contas, plano, meses: ['2026-12'], hoje: '2027-01-05' });
  const linha = (id) => m.blocos.flatMap(b => b.subs.flatMap(s => s.linhas)).find(l => l.rec.id === id);
  const c = linha('thi').celulas['2026-12'];
  assert.equal(c.estado, 'incluido');
  assert.equal(c.em.id, 'p1');
  assert.equal(linha('rog').celulas['2026-12'].estado, 'sem_conta', 'o Pix "Para Thiago" não conta como o do Rogério');
  assert.equal(m.blocos[0].totais['2026-12'], 4454 + 4454);
  assert.deepEqual(candidatosPagoJunto(recorrentes[0], '2026-12', contas).map(x => x.id), ['p1', 'outra']);
  assert.deepEqual(candidatosPagoJunto(recorrentes[0], '2026-12', contas, { busca: 'thiago' }).map(x => x.id), ['p1']);
});

test('mesmo favorecido: "Federal" sozinho não casa Receita Federal com Caixa Econômica Federal', () => {
  assert.equal(mesmoFavorecido({ favorecido: 'Receita Federal' }, { favorecido: 'Caixa Econômica Federal' }), false);
  assert.equal(mesmoFavorecido({ favorecido: 'Receita Federal' }, { favorecido: 'Receita Federal' }), true);
});
