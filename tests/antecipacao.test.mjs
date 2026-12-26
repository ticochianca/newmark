import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarRateio, saldoAntecipacao, validarAbatimento, chavePessoa } from '../src/lib/contasPagar.mjs';
import { lancamentosDre } from '../src/lib/dre.mjs';

const plano = [
  { id: 'ant', grupo: 'Pessoal', nome: 'Antecipação de Resultado' },
  { id: 'resc', grupo: 'Pessoal', nome: 'Rescisão' },
  { id: 'dist', grupo: 'Distribuição de lucros', nome: 'Distribuição de lucros' },
  { id: 'var', grupo: 'Pessoal', nome: 'Variável' },
];
// FGTS pago à Caixa com a antecipação da Renata e da Erika (pessoa na linha)
const contas = [
  { id: 'fgts1', favorecido: 'Caixa Econômica Federal', status: 'Conciliado', valor: 24316.2, valor_pago: 24316.2 },
  { id: 'fgts2', favorecido: 'Caixa Econômica Federal', status: 'Conciliado', valor: 23709.01, valor_pago: 23709.01 },
  { id: 'renJan', favorecido: 'Renata Domingos De Lira Chianca', status: 'Programado', valor: 5298 },
];
const rateios = [
  { conta_id: 'fgts1', categoria_id: 'ant', valor: 19452, pessoa: 'Renata Domingos De Lira Chianca' },
  { conta_id: 'fgts1', categoria_id: 'resc', valor: 4864.2 },
  { conta_id: 'fgts2', categoria_id: 'ant', valor: 18967, pessoa: 'Erika Macedo Maia Souza' },
  { conta_id: 'fgts2', categoria_id: 'resc', valor: 4742.01 },
  { conta_id: 'renJan', categoria_id: 'dist', valor: 24750 },
  { conta_id: 'renJan', categoria_id: 'ant', valor: -19452 },
];

test('rateio: negativo só em Antecipação de Resultado', () => {
  assert.deepEqual(validarRateio([{ categoria_id: 'dist', valor: 24750 }, { categoria_id: 'ant', valor: -19452 }], 5298, plano).erros, []);
  assert.match(validarRateio([{ categoria_id: 'dist', valor: 6000 }, { categoria_id: 'var', valor: -702 }], 5298, plano).erros[0], /só em Antecipação/);
  assert.equal(validarRateio([{ categoria_id: 'dist', valor: 12375 }, { categoria_id: 'ant', valor: -12375, pessoa: 'Erika' }], 0, plano).itens[1].pessoa, 'Erika');
});

test('saldo de antecipação por pessoa (primeiro nome), sem a conta editada', () => {
  assert.equal(chavePessoa('Érika Macedo'), 'erika');
  assert.equal(saldoAntecipacao({ contas, rateios, plano, pessoa: 'Renata' }), 0);
  assert.equal(saldoAntecipacao({ contas, rateios, plano, pessoa: 'Renata Domingos De Lira', exceto: 'renJan' }), 19452);
  assert.equal(saldoAntecipacao({ contas, rateios, plano, pessoa: 'Erika' }), 18967);
});

test('abatimento não passa do saldo da pessoa', () => {
  const conta = { id: 'renJan', favorecido: 'Renata Domingos De Lira Chianca' };
  assert.deepEqual(validarAbatimento({ itens: [{ categoria_id: 'dist', valor: 24750 }, { categoria_id: 'ant', valor: -19452 }], conta, contas, rateios, plano }), []);
  assert.match(validarAbatimento({ itens: [{ categoria_id: 'dist', valor: 24750 }, { categoria_id: 'ant', valor: -19453 }], conta, contas, rateios, plano })[0], /maior que o saldo de antecipação de Renata \(19452.00\)/);
  // variável também pode abater; outra conta nova da Renata já não tem saldo (o de jan abateu tudo)
  const nova = { id: null, favorecido: 'Renata Domingos De Lira Chianca' };
  assert.equal(validarAbatimento({ itens: [{ categoria_id: 'var', valor: 5000 }, { categoria_id: 'ant', valor: -100 }], conta: nova, contas, rateios, plano }).length, 1);
  // Erika: ajuste sem pagamento abatendo 12.375 de 18.967
  const erika = { id: 'eriJan', favorecido: 'Erika Macedo Maia Souza' };
  assert.deepEqual(validarAbatimento({ itens: [{ categoria_id: 'dist', valor: 12375 }, { categoria_id: 'ant', valor: -12375 }], conta: erika, contas, rateios, plano }), []);
});

test('DRE: linha da antecipação vai para a pessoa; ajuste de valor 0 entra pela divisão', () => {
  const cs = [...contas, { id: 'eriJan', favorecido: 'Erika Macedo Maia Souza', status: 'Conciliado', ajuste: true, valor: 0, valor_pago: 0, data_pagamento: '2027-01-10', vencimento: '2027-01-10' }];
  const rs = [...rateios, { conta_id: 'eriJan', categoria_id: 'dist', valor: 12375 }, { conta_id: 'eriJan', categoria_id: 'ant', valor: -12375 }];
  const fgts = cs[0]; fgts.data_pagamento = '2026-12-10';
  cs[1].data_pagamento = '2026-12-10';
  const l = lancamentosDre({ contas: cs, rateios: rs, plano, regime: 'caixa', hoje: '2027-02-01' });
  const ant = l.filter(x => x.secao === 'antecipacao');
  assert.deepEqual(ant.map(x => [x.grupo, x.valor]).sort(), [['Erika Macedo Maia Souza', -12375], ['Erika Macedo Maia Souza', 18967], ['Renata Domingos De Lira Chianca', 19452]]);
  assert.deepEqual(l.filter(x => x.secao === 'distribuicao').map(x => [x.grupo, x.valor]), [['Erika Macedo Maia Souza', 12375]]);
});

test('DRE: ajuste com data futura só entra com projeção (previsto); abatimento no mesmo mês de referência da distribuição', () => {
  const cs = [{ id: 'eriJan', favorecido: 'Erika Macedo Maia Souza', status: 'Conciliado', ajuste: true, valor: 0, valor_pago: 0, data_pagamento: '2027-01-20', vencimento: '2027-01-20' }];
  const rs = [{ conta_id: 'eriJan', categoria_id: 'dist', valor: 12375 }, { conta_id: 'eriJan', categoria_id: 'ant', valor: -12375 }];
  assert.equal(lancamentosDre({ contas: cs, rateios: rs, plano, regime: 'competencia', hoje: '2026-12-25' }).length, 0);
  const proj = { hoje: '2026-12-25', ate: '2027-03', receitas: 'nenhuma', despesas: 'futuras' };
  const l = lancamentosDre({ contas: cs, rateios: rs, plano, regime: 'competencia', projecao: proj });
  assert.equal(l.length, 2);
  assert.ok(l.every(x => x.previsto));
  assert.equal(new Set(l.map(x => x.data.slice(0, 7))).size, 1); // distribuição e abatimento no mesmo mês
});
