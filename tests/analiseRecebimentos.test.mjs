import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itensReceita, analisar, serie, motivos, periodoAnterior, periodoSeguinte, ultimosPeriodos, SEM_ATENDENTE } from '../src/lib/analiseRecebimentos.mjs';

const at = (nome, pct, de = null, ate = null) => ({ percentual: pct, data_inicio: de, data_fim: ate, profiles: { nome } });
const contrato = (id, cli, tipo, atendentes, extra = {}) => ({ id, titulo: `Contrato ${id}`, tipo_cobranca: tipo, cobranca_mesmo_mes: true, cliente_id: cli, clientes: { id: cli, apelido: cli }, contrato_atendentes: atendentes, ...extra });
const parc = (id, c, venc, valor, status = 'Paga', pago = venc) => ({ id, contratos: c, data_vencimento: venc, valor, status, data_pagamento: status === 'Paga' ? pago : null });

const A = contrato('a', 'Alfa', 'partido_fixo', [at('Renata', 100)]);
const B = contrato('b', 'Beta', 'partido_fixo', [at('Erika', 100, null, '2026-10-31'), at('Jadde', 100, '2026-11-01')]);
const C = contrato('c', 'Gama', 'partido_fixo', [at('Jadde', 100)]);
const D = contrato('d', 'Delta', 'partido_fixo', [at('Renata', 50), at('Erika', 50)]);
const E = contrato('e', 'Alfa', 'etapas', [at('Renata', 100)]);
const parcelas = [
  parc(1, A, '2026-10-10', 1000), parc(2, A, '2026-11-10', 1100),           // reajuste +100
  parc(3, B, '2026-10-10', 2000), parc(4, B, '2026-11-10', 2000),           // continua, troca Erika → Jadde
  parc(5, C, '2026-10-10', 500),                                            // saiu
  parc(6, D, '2026-11-10', 800, 'Pendente'),                                 // novo, não pagou (caixa: atraso)
  parc(7, E, '2026-11-20', 300),                                            // extra
  parc(8, A, '2026-09-10', 1000, 'Paga', '2026-11-05'),                      // atrasado de setembro pago em novembro
];
const itens = itensReceita({ parcelas, avulsos: [{ id: 1, data: '2026-10-15', valor: 50, pagador: 'Fulano' }] });
const opt = { periodo: '2026-11', comparado: '2026-10', hoje: '2026-12-25' };
const somaPonte = (a) => Math.round((a.anterior.total + a.ponte.reduce((t, x) => t + x.valor, 0)) * 100) / 100;

test('períodos: anterior, seguinte, mesmo do ano anterior', () => {
  assert.equal(periodoAnterior('2026-01'), '2025-12');
  assert.equal(periodoAnterior('2026-T1'), '2025-T4');
  assert.equal(periodoAnterior('2026-S2'), '2026-S1');
  assert.equal(periodoAnterior('2026-11', 'ano'), '2025-11');
  assert.equal(periodoSeguinte('2026-12'), '2027-01');
  assert.deepEqual(ultimosPeriodos('2026-02', 3), ['2025-12', '2026-01', '2026-02']);
});

test('competência: ponte soma a diferença; novos, saídas, variação e extras', () => {
  const a = analisar(itens, { ...opt, regime: 'competencia' });
  assert.equal(somaPonte(a), a.atual.total);
  assert.deepEqual(a.anterior, { fixo: 3500, extra: 50, total: 3550 }); // set (A atrasado) é de setembro na competência
  assert.deepEqual(a.atual, { fixo: 3900, extra: 300, total: 4200 });
  const p = Object.fromEntries(a.ponte.map(x => [x.id, x.valor]));
  assert.deepEqual(p, { novos: 800, saidas: -500, variacoes: 100, extras: 250 });
  assert.deepEqual(a.clientes.novos.map(n => n.cliente), ['Delta']);
  assert.deepEqual(a.clientes.saidas.map(n => n.cliente), ['Gama']);
  assert.equal(motivos(a)[0].texto, 'entrada de Delta');
});

test('caixa: atrasos e inadimplência separados de fixo/extra', () => {
  const a = analisar(itens, { ...opt, regime: 'caixa' });
  assert.equal(somaPonte(a), a.atual.total);
  assert.equal(a.atual.total, 1100 + 2000 + 300 + 1000); // Delta não pagou; setembro entrou agora
  assert.equal(a.inadimplencia.fixo, 800);
  assert.equal(a.inadimplencia.extra, 0);
  assert.equal(a.foraDoPeriodo.atrasados, 1000);
  const p = Object.fromEntries(a.ponte.map(x => [x.id, x.valor]));
  assert.equal(p.atrasos, 1000 - 800);
});

test('visão por pessoa: mudança de atendente aparece como transferência e cada ponte fecha', () => {
  const a = analisar(itens, { ...opt, regime: 'competencia' });
  const porNome = Object.fromEntries(a.pessoas.map(p => [p.pessoa, p]));
  assert.equal(Object.fromEntries(porNome.Erika.ponte.map(x => [x.id, x.valor])).transferencias, -2000);
  assert.equal(Object.fromEntries(porNome.Jadde.ponte.map(x => [x.id, x.valor])).transferencias, 2000);
  assert.equal(porNome.Erika.atual.total, 400); // metade do novo Delta
  for (const p of a.pessoas) {
    const soma = Math.round((p.anterior.total + p.ponte.reduce((t, x) => t + x.valor, 0)) * 100) / 100;
    assert.equal(soma, p.atual.total, p.pessoa);
  }
  // a soma das pessoas (com "sem atendente") é o total
  assert.equal(Math.round(a.pessoas.reduce((t, p) => t + p.atual.total, 0) * 100) / 100, a.atual.total);
  assert.ok(porNome[SEM_ATENDENTE]); // avulso de outubro
});

test('série por período', () => {
  const s = serie(itens, { periodos: ['2026-10', '2026-11'], regime: 'caixa', hoje: '2026-12-25' });
  assert.deepEqual(s.map(x => x.inadimplente), [0, 800]);
});
