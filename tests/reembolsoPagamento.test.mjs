import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mesmaPessoa, candidatosPagamento } from '../src/lib/reembolsoPagamento.mjs';

test('mesma pessoa: nome do painel × nome do banco', () => {
  assert.ok(mesmaPessoa('Renata Chianca', 'Renata Domingos De Lira Chianca'));
  assert.ok(mesmaPessoa('Rogério Morais', 'Rogerio De Melo Morais'));
  assert.ok(mesmaPessoa('thiago', 'Thiago Sirjames Chianca De Oliveira Aquino'));
  assert.ok(!mesmaPessoa('Renata Chianca', 'Erika Macedo Maia Souza'));
  assert.ok(!mesmaPessoa('Renata Chianca', 'Renata Souza'), 'mesmo primeiro nome, outro sobrenome');
});

test('candidatos: valor exato, bruto (comissão sem os 15%), maior; antes do pedido fica fora', () => {
  const contas = [
    { id: 'a', status: 'Conciliado', favorecido: 'Renata Domingos De Lira Chianca', valor: 1800, data_pagamento: '2026-08-26' },
    { id: 'b', status: 'Conciliado', favorecido: 'Renata Domingos De Lira Chianca', valor: 1530, data_pagamento: '2026-09-10' },
    { id: 'c', status: 'Conciliado', favorecido: 'Renata Domingos De Lira Chianca', valor: 5000, data_pagamento: '2026-09-30' },
    { id: 'd', status: 'Programado', favorecido: 'Renata Domingos De Lira Chianca', valor: 1530, vencimento: '2026-09-30' },
    { id: 'e', status: 'Conciliado', favorecido: 'Renata Domingos De Lira Chianca', valor: 1530, data_pagamento: '2026-06-01' },
    { id: 'f', status: 'Conciliado', favorecido: 'Erika Maia', valor: 1530, data_pagamento: '2026-09-10' },
  ];
  const c = candidatosPagamento({ tipo: 'prospeccao', pessoa: 'Renata Chianca', valor: 1530, desde: '2026-08-20' }, contas, { hoje: '2026-12-23', vinculos: { c: 'Reembolso de outubro' } });
  assert.deepEqual(c.map(x => [x.conta.id, x.relacao]), [['b', 'exato'], ['a', 'bruto'], ['c', 'maior']]);
  assert.equal(c[2].ja_ligada, 'Reembolso de outubro');
  const r = candidatosPagamento({ tipo: 'reembolso', pessoa: 'Renata Chianca', valor: 1530, desde: '2026-08-20' }, contas, { hoje: '2026-12-23' });
  assert.equal(r.find(x => x.conta.id === 'a').relacao, 'maior', 'em reembolso não existe "bruto"');
});

test('candidatos: valor diferente só se não for de outra categoria (salário)', () => {
  const contas = [
    { id: 'sal', status: 'Conciliado', favorecido: 'Renata Chianca', valor: 7338.46, data_pagamento: '2026-08-31', categoria_id: 'rem' },
    { id: 'pix', status: 'Conciliado', favorecido: 'Renata Chianca', valor: 2500, data_pagamento: '2026-09-02', categoria_id: null },
    { id: 'ree', status: 'Conciliado', favorecido: 'Renata Chianca', valor: 3000, data_pagamento: '2026-09-03', categoria_id: 'reemb' },
  ];
  const c = candidatosPagamento({ tipo: 'reembolso', pessoa: 'Renata Chianca', valor: 1000, desde: '2026-08-20' }, contas, { categoriasAlvo: new Set(['reemb']) });
  assert.deepEqual(c.map(x => x.conta.id).sort(), ['pix', 'ree']);
});
