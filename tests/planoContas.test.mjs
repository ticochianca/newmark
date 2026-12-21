import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarNome, erroDeNome, montarArvore, moverSub, moverGrupo, passoSub, passoGrupo, alteracoesDeOrdem, usoPorSubcategoria } from '../src/lib/planoContas.mjs';

const grupos = [
  { id: 'g2', nome: 'Pessoal', ordem: 2 },
  { id: 'g1', nome: 'Operacional', ordem: 1 },
  { id: 'g3', nome: 'Outros', ordem: 3 },
];
const subs = [
  { id: 'a', grupo_id: 'g1', nome: 'Aluguel', ordem: 100 },
  { id: 'b', grupo_id: 'g1', nome: 'Energia', ordem: 101 },
  { id: 'c', grupo_id: 'g2', nome: 'Salários', ordem: 200 },
  { id: 'd', grupo_id: 'g2', nome: 'Plano de saúde', ordem: 201 },
  { id: 'e', grupo_id: 'g3', nome: 'Outras despesas', ordem: 300 },
];
const ids = (arv) => arv.map(g => `${g.id}:${g.subs.map(s => s.id).join('')}`).join(' ');

test('normalizarNome ignora acento, caixa e espaços', () => {
  assert.equal(normalizarNome('  Plano  de SAÚDE '), 'plano de saude');
});

test('erroDeNome: nomes não se repetem no plano', () => {
  const ctx = { grupos, subs };
  assert.equal(erroDeNome('  ', { tipo: 'sub', ...ctx }), 'Informe um nome.');
  assert.match(erroDeNome('salarios', { tipo: 'sub', ...ctx }), /Já existe a subcategoria "Salários" em Pessoal/);
  assert.match(erroDeNome('Outros', { tipo: 'sub', ...ctx }), /já é o nome de uma categoria/);
  assert.match(erroDeNome('pessoal', { tipo: 'grupo', ...ctx }), /Já existe a categoria/);
  assert.match(erroDeNome('Aluguel', { tipo: 'grupo', ...ctx }), /já é subcategoria de Operacional/);
  assert.equal(erroDeNome('Salários', { tipo: 'sub', id: 'c', ...ctx }), null, 'renomear para o mesmo nome (mudando só a caixa) pode');
  assert.equal(erroDeNome('Internet', { tipo: 'sub', ...ctx }), null);
  assert.match(erroDeNome('x'.repeat(81), { tipo: 'sub', ...ctx }), /muito longo/);
});

test('montarArvore ordena categorias e subcategorias', () => {
  assert.equal(ids(montarArvore(grupos, subs)), 'g1:ab g2:cd g3:e');
});

test('moverSub entre categorias e dentro da mesma', () => {
  const arv = montarArvore(grupos, subs);
  assert.equal(ids(moverSub(arv, 'b', 'g2', 'd')), 'g1:a g2:cbd g3:e');
  assert.equal(ids(moverSub(arv, 'a', 'g3', null)), 'g1:b g2:cd g3:ea');
  assert.equal(ids(moverSub(arv, 'b', 'g1', 'a')), 'g1:ba g2:cd g3:e');
  assert.equal(moverSub(arv, 'b', 'g2', 'd').find(g => g.id === 'g2').subs[1].grupo_id, 'g2');
  assert.equal(moverSub(arv, 'zz', 'g2'), arv);
});

test('moverGrupo e passos de teclado', () => {
  const arv = montarArvore(grupos, subs);
  assert.equal(ids(moverGrupo(arv, 'g3', 'g1')), 'g3:e g1:ab g2:cd');
  assert.equal(ids(passoGrupo(arv, 'g1', 1)), 'g2:cd g1:ab g3:e');
  assert.equal(ids(passoGrupo(arv, 'g1', -1)), ids(arv), 'na ponta não mexe');
  assert.equal(ids(passoSub(arv, 'a', 1)), 'g1:ba g2:cd g3:e');
  assert.equal(ids(passoSub(arv, 'b', 1)), 'g1:a g2:bcd g3:e', 'no fim, pula para o início da próxima');
  assert.equal(ids(passoSub(arv, 'c', -1)), 'g1:abc g2:d g3:e', 'no início, pula para o fim da anterior');
  assert.equal(ids(passoSub(arv, 'e', 1)), ids(arv));
});

test('alteracoesDeOrdem grava só o que mudou', () => {
  const arv = montarArvore(grupos, subs);
  assert.deepEqual(alteracoesDeOrdem(arv, { grupos, subs }), { grupos: [], subs: [] });
  const r = alteracoesDeOrdem(moverSub(arv, 'b', 'g2', 'd'), { grupos, subs });
  assert.deepEqual(r.grupos, []);
  assert.deepEqual(r.subs, [{ id: 'b', ordem: 201, grupo_id: 'g2' }, { id: 'd', ordem: 202, grupo_id: 'g2' }]);
  const r2 = alteracoesDeOrdem(passoGrupo(arv, 'g1', 1), { grupos, subs });
  assert.deepEqual(r2.grupos, [{ id: 'g2', ordem: 1 }, { id: 'g1', ordem: 2 }]);
  assert.deepEqual(r2.subs.map(x => `${x.id}${x.ordem}`), ['c100', 'd101', 'a200', 'b201']);
});

test('usoPorSubcategoria: lançamentos, 12 meses, rateio, canceladas e recorrentes', () => {
  const uso = usoPorSubcategoria({
    hoje: '2026-12-20',
    contas: [
      { id: 1, categoria_id: 'a', valor: 1000, valor_pago: 1000, status: 'Pago', favorecido: 'Imob', data_pagamento: '2026-12-05' },
      { id: 2, categoria_id: 'a', valor: 1000, status: 'Programado', favorecido: 'Imob', vencimento: '2027-01-05' },
      { id: 3, categoria_id: 'a', valor: 900, valor_pago: 950, status: 'Pago', favorecido: 'Imob', data_pagamento: '2025-11-05' },
      { id: 4, categoria_id: 'b', valor: 80, status: 'Cancelado', favorecido: 'Luz', vencimento: '2026-10-01' },
      { id: 5, categoria_id: 'a', valor: 300, valor_pago: 300, status: 'Pago', favorecido: 'Misto', data_pagamento: '2026-06-01' },
    ],
    rateios: [{ conta_id: 5, categoria_id: 'a', valor: 100 }, { conta_id: 5, categoria_id: 'c', valor: 200 }],
    recorrentes: [{ id: 'r', categoria_id: 'd' }],
  });
  assert.equal(uso.a.n, 4);
  assert.equal(uso.a.total12, 1100, 'pago em dez + parte do rateio; futuro e de 2025 ficam fora');
  assert.equal(uso.a.ultimo, '2027-01-05');
  assert.equal(uso.a.recentes[0].id, 2);
  assert.equal(uso.c.total12, 200);
  assert.deepEqual([uso.b.n, uso.b.todos, uso.b.total12], [0, 1, 0], 'cancelada só impede apagar');
  assert.deepEqual([uso.d.recorrentes, uso.d.todos, uso.d.n], [1, 1, 0]);
});
