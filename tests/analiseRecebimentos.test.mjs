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

test('saída no meio do trimestre: impacto no período incompleto e no completo; o resto no trimestre seguinte', async () => {
  const { linhaDoTempo } = await import('../src/lib/analiseRecebimentos.mjs');
  const F = contrato('f', 'Fox', 'partido_fixo', [at('Renata', 100)]);
  const G = contrato('g', 'Golf', 'partido_fixo', [at('Jadde', 100)]);
  const ps = [];
  // Fox: 1.000/mês de out/26 a fev/27 (sai no meio do 1º tri/27); Golf: entra em nov/26 (meio do 4º tri/26), 600/mês
  ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02'].forEach((m, i) => ps.push(parc(100 + i, F, `${m}-10`, 1000, 'Pendente')));
  ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06'].forEach((m, i) => ps.push(parc(200 + i, G, `${m}-10`, 600, 'Pendente')));
  const its = itensReceita({ parcelas: ps });
  const t1 = analisar(its, { periodo: '2027-T1', comparado: '2026-T4', agrupar: 'trimestre', hoje: '2026-12-26' });
  const fox = t1.clientes.saidas.find(x => x.cliente === 'Fox');
  assert.equal(fox.valor, -1000);       // 3.000 no 4º tri → 2.000 no 1º tri
  assert.equal(fox.cheio, -3000);       // um trimestre completo sem ele
  assert.ok(fox.parcial);
  const golf = t1.clientes.novos.find(x => x.cliente === 'Golf');
  assert.equal(golf.valor, 600);        // 1.200 no 4º tri (nov+dez) → 1.800 no 1º tri: completando
  assert.ok(golf.completando);
  assert.equal(t1.clientes.variacoes.length, 0);
  const t2 = analisar(its, { periodo: '2027-T2', comparado: '2027-T1', agrupar: 'trimestre', hoje: '2026-12-26' });
  assert.equal(t2.clientes.saidas.find(x => x.cliente === 'Fox').valor, -2000); // o resto da saída
  const t4 = analisar(its, { periodo: '2026-T4', comparado: '2026-T3', agrupar: 'trimestre', hoje: '2026-12-26' });
  const g4 = t4.clientes.novos.find(x => x.cliente === 'Golf');
  assert.deepEqual([g4.valor, g4.cheio, g4.parcial], [1200, 1800, true]);
  const linha = linhaDoTempo(its, { periodos: ['2026-T3', '2026-T4', '2027-T1', '2027-T2'], agrupar: 'trimestre', hoje: '2026-12-26' });
  assert.deepEqual(linha.map(l => l.atual.total), [3000, 4200, 3800, 1800]);
  for (const l of linha.slice(1)) assert.equal(Math.round((l.anterior.total + l.ponte.reduce((t, x) => t + x.valor, 0)) * 100) / 100, l.atual.total);
});

test('matriz: clientes × períodos, totais, atrasos e marcas de entrada/saída', async () => {
  const { matrizClientes } = await import('../src/lib/analiseRecebimentos.mjs');
  const F = contrato('f', 'Fox', 'partido_fixo', [at('Renata', 100)]);
  const H = contrato('h', 'Hotel', 'partido_fixo', [at('Erika', 100)]);
  const ps = [];
  ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].forEach((m, i) => ps.push(parc(300 + i, F, `${m}-10`, 1000)));
  ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'].forEach((m, i) => ps.push(parc(400 + i, H, `${m}-10`, 500, m >= '2026-11' ? 'Pendente' : 'Paga')));
  const its = itensReceita({ parcelas: ps });
  const mz = matrizClientes(its, { periodos: ['2026-T3', '2026-T4'], agrupar: 'trimestre', hoje: '2026-12-26' });
  assert.deepEqual(mz.total, { '2026-T3': 4000, '2026-T4': 3500 });
  const fox = mz.fixo.clientes.find(c => c.cliente === 'Fox'), hotel = mz.fixo.clientes.find(c => c.cliente === 'Hotel');
  assert.deepEqual(fox.valores, { '2026-T3': 3000, '2026-T4': 2000 });
  assert.equal(fox.marcas['2026-T4'].saida.parcial, true);          // último mês nov/26
  assert.equal(hotel.marcas['2026-T3'].entrada.parcial, true);      // entrou em ago/26
  assert.equal(mz.fixo.atrasos['2026-T4'], 1000);                   // nov e dez de Hotel vencidos e em aberto
});

test('história: o saldo e os eventos fecham com a diferença; troca de atendente não é saída', async () => {
  const { historia } = await import('../src/lib/analiseRecebimentos.mjs');
  const F = contrato('f', 'Fox', 'partido_fixo', [at('Erika', 100, null, '2026-03-31'), at('Jadde', 100, '2026-04-01')]);
  const G = contrato('g', 'Golf', 'partido_fixo', [at('Erika', 100)]);
  const H = contrato('h', 'Hotel', 'partido_fixo', [at('Jadde', 100)]);
  const mesesDe = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `2026-${String(a + i).padStart(2, '0')}`);
  let id = 900;
  const ps = [
    parc(id++, F, '2025-11-10', 1000), parc(id++, F, '2025-12-10', 1000), ...mesesDe(1, 12).map(m => parc(id++, F, `${m}-10`, 1000)),
    parc(id++, G, '2025-11-10', 400), parc(id++, G, '2025-12-10', 400), ...mesesDe(1, 5).map(m => parc(id++, G, `${m}-10`, 400)),
    ...mesesDe(9, 12).map(m => parc(id++, H, `${m}-10`, 700)),
  ];
  const h = historia(itensReceita({ parcelas: ps }), { de: '2026-01', ate: '2026-12', hoje: '2026-12-26' });
  assert.deepEqual([h.base, h.fim], ['2025-12', '2026-12']);
  for (const t of h.trilhas) {
    const soma = (l) => Math.round(l.reduce((s, x) => s + x.valor, 0) * 100) / 100;
    assert.equal(soma(t.saldo), Math.round((t.depois - t.antes) * 100) / 100, `saldo ${t.pessoa}`);
    assert.equal(soma(t.eventos), Math.round((t.depois - t.antes) * 100) / 100, `eventos ${t.pessoa}`);
  }
  const de = (p) => h.trilhas.find(t => t.pessoa === p);
  assert.deepEqual(de(null).saldo.map(x => [x.cliente, x.tipo, x.valor]), [['Hotel', 'entrou', 700], ['Golf', 'saiu', -400]]);
  assert.deepEqual(de('Erika').saldo.map(x => [x.cliente, x.tipo, x.valor, x.com?.[0]]), [['Fox', 'passou', -1000, 'Jadde'], ['Golf', 'saiu', -400, undefined]]);
  assert.deepEqual(de('Jadde').saldo.map(x => [x.cliente, x.tipo, x.meses[0]]), [['Fox', 'recebeu', '2026-04'], ['Hotel', 'entrou', '2026-09']]);
});

test('recebimento do extrato com competência e alocação informadas', () => {
  const its = itensReceita({ extrato: [{ id: 1, data: '2025-02-18', competencia: '2025-01-18', valor: 1000, grupo: 'Partido Fixo', sub: 'Cliente X', pagador: 'Cliente X', alocacao: [{ pessoa: 'Ana', pct: 25 }, { pessoa: 'Bia', pct: 75 }] }],
    avulsos: [{ id: 2, data: '2025-12-29', competencia: '2025-11-29', valor: 500, pagador: 'Cliente Y', alocacao: [{ pessoa: 'Bia', pct: 100 }] }] });
  assert.deepEqual(its.map(i => [i.comp, i.pago, i.aloc.map(a => `${a.pessoa} ${a.pct}`).join('/')]), [['2025-01-18', '2025-02-18', 'Ana 25/Bia 75'], ['2025-11-29', '2025-12-29', 'Bia 100']]);
});

test('extras: contra os mesmos meses do ano anterior, por cliente e pessoa, com pagamento em dobro separado', async () => {
  const { extrasDoPeriodo, nomeLimpo } = await import('../src/lib/analiseRecebimentos.mjs');
  const ana = [{ pessoa: 'Ana', pct: 100 }];
  const av = (id, data, valor, pagador, observacao, alocacao) => ({ id, data, valor, pagador, observacao, alocacao });
  const its = itensReceita({ avulsos: [
    av(1, '2025-03-10', 1000, 'CLIENTE XIS DO NORTE LTDA', 'Projeto', ana), av(2, '2025-04-10', 500, 'Cliente Xis Do Norte S/A', 'Projeto', ana),
    av(3, '2026-02-10', 700, 'Cliente Ypsilon', 'Palestra', ana), av(4, '2026-03-10', 300, 'Cliente Ze', 'Pago em dobro: boleto 1'),
  ] });
  const ex = extrasDoPeriodo(its, { de: '2026-01', ate: '2026-12', hoje: '2026-12-26' });
  assert.deepEqual([ex.total, ex.antes, ex.dobro], [1000, 1500, 300]);
  assert.deepEqual(ex.clientes.map(c => [c.cliente, c.valor, c.antes]), [['Cliente Ypsilon', 700, 0], ['Cliente Ze', 300, 0], ['Cliente Xis do Norte', 0, 1500]]);
  assert.deepEqual(ex.pessoas.map(p => [p.pessoa, p.valor, p.antes]), [['Ana', 700, 1500], [SEM_ATENDENTE, 300, 0]]);
  // ano em andamento: compara só até o mês atual; 2025 não tem com o que comparar
  assert.equal(extrasDoPeriodo(its, { de: '2026-01', ate: '2026-12', hoje: '2026-03-15' }).antes, 1000);
  assert.equal(extrasDoPeriodo(its, { de: '2025-01', ate: '2025-12', hoje: '2026-12-26' }).antes, null);
  assert.equal(extrasDoPeriodo(its, { de: '2026-01', ate: '2026-12', hoje: '2026-12-26', pessoa: 'Ana' }).total, 700);
  assert.equal(nomeLimpo('BORBA MELO DE SÁ ADVOGADOS'), 'Borba Melo de Sá Advogados');
});

test('intervalo com ano que ainda vai começar: totais vão até o fim dele; quem já saiu não é previsão', async () => {
  const { historia, extrasDoPeriodo } = await import('../src/lib/analiseRecebimentos.mjs');
  const F = contrato('f', 'Fox', 'partido_fixo', [at('Erika', 100)]), G = contrato('g', 'Golf', 'partido_fixo', [at('Erika', 100)]);
  const X = contrato('x', 'Xis', 'etapas', [at('Erika', 100)]);
  const its = itensReceita({ parcelas: [
    parc(1, F, '2025-12-10', 1000), parc(2, F, '2026-01-10', 1000), parc(3, F, '2026-12-10', 1000), parc(4, F, '2027-01-10', 1000, 'Pendente'),
    parc(5, G, '2025-12-10', 400), parc(6, G, '2026-01-10', 400),
    parc(7, X, '2026-03-10', 300), parc(8, X, '2027-02-10', 200, 'Pendente'),
  ] });
  const p = { de: '2026-01', ate: '2027-12', hoje: '2026-12-26' };
  const h = historia(its, p);
  assert.equal(h.fim, '2027-12');
  const s = Object.fromEntries(h.trilhas[0].saldo.map(x => [x.cliente, x.futuro]));
  assert.deepEqual(s, { Fox: true, Golf: false });
  assert.equal(extrasDoPeriodo(its, { ...p, comparar: false }).total, 500);
  // só o ano corrente, no meio dele: continua parando no mês atual
  assert.equal(historia(its, { de: '2026-01', ate: '2026-12', hoje: '2026-08-10' }).fim, '2026-08');
});
