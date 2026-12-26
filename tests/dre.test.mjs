import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodoDe, rotuloPeriodo, listarPeriodos, competenciaParcela, lancamentosDre, montarDre, lancamentosDaCelula, csvDre, GRUPO_SEM_CATEGORIA, GRUPO_NAO_CLASSIFICADAS } from '../src/lib/dre.mjs';

test('períodos', () => {
  assert.equal(periodoDe('2026-11-30'), '2026-11');
  assert.equal(periodoDe('2026-11-30', 'trimestre'), '2026-T4');
  assert.equal(periodoDe('2026-02-01', 'ano'), '2026');
  assert.deepEqual(listarPeriodos('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.deepEqual(listarPeriodos('2026-01', '2026-12', 'trimestre'), ['2026-T1', '2026-T2', '2026-T3', '2026-T4']);
  assert.deepEqual([rotuloPeriodo('2026-03'), rotuloPeriodo('2026-T2'), rotuloPeriodo('2026')], ['mar/26', '2º tri/26', '2026']);
});

test('competência da parcela', () => {
  assert.equal(competenciaParcela({ data_vencimento: '2026-03-10', contratos: { cobranca_mesmo_mes: false } }), '2026-02-10');
  assert.equal(competenciaParcela({ data_original: '2026-03-10', data_vencimento: '2026-04-01', contratos: { cobranca_mesmo_mes: true } }), '2026-03-10');
});

const plano = [
  { id: 's1', grupo: 'Pessoal', nome: 'Salários', ordem: 100 },
  { id: 's2', grupo: 'Pessoal', nome: 'Captação', ordem: 101 },
  { id: 's3', grupo: 'Impostos', nome: 'DAS', ordem: 200 },
];
const dados = {
  parcelas: [
    { id: 'p1', status: 'Paga', valor: 5000, retencao_issqn: 250, data_pagamento: '2026-10-05', data_vencimento: '2026-10-10', numero: 1, contratos: { titulo: 'Consultoria', cobranca_mesmo_mes: false, clientes: { apelido: 'Alfa' } } },
    { id: 'p2', status: 'Paga', valor: 3000, data_pagamento: '2026-11-03', data_vencimento: '2026-11-10', contratos: { titulo: 'BI', clientes: { apelido: 'Beta' } } },
    { id: 'p3', status: 'Pendente', valor: 9999, data_vencimento: '2026-11-10', contratos: { clientes: { apelido: 'Beta' } } },
  ],
  contas: [
    { id: 'c1', status: 'Conciliado', valor: 2000, valor_pago: 2000, data_pagamento: '2026-10-30', vencimento: '2026-10-30', categoria_id: 's1', favorecido: 'Renata' },
    { id: 'c2', status: 'Pago', valor: 3260.5, data_pagamento: '2026-11-05', vencimento: '2026-11-05', categoria_id: null, favorecido: 'Renata' },
    { id: 'c3', status: 'Programado', valor: 800, vencimento: '2026-11-20', categoria_id: 's3', favorecido: 'Receita' },
    { id: 'c4', status: 'Cancelado', valor: 50, data_pagamento: '2026-11-01', categoria_id: 's1' },
    { id: 'c5', status: 'Conciliado', valor: 100, data_pagamento: '2026-11-08', categoria_id: null, favorecido: 'Loja' },
  ],
  rateios: [{ conta_id: 'c2', categoria_id: 's2', valor: 2465, descricao: 'Cambridge; Campos' }, { conta_id: 'c2', categoria_id: 's1', valor: 795.5 }],
  plano,
  avulsos: [{ data: '2026-11-15', valor: 2685, observacao: 'NPS', pagador: 'Martorelli' }],
  naoClassificadas: [{ data: '2026-11-20', valor: 400, favorecido: 'Fulano' }],
};

test('lançamentos no regime de caixa e de competência', () => {
  const caixa = lancamentosDre(dados);
  assert.equal(caixa.filter(l => l.secao === 'receita').reduce((t, l) => t + l.valor, 0), 5000 - 250 + 3000 + 2685);
  assert.ok(!caixa.some(l => l.id === 'c3' || l.id === 'c4' || l.id === 'p3'), 'programada, cancelada e parcela em aberto ficam fora no caixa');
  assert.deepEqual(caixa.filter(l => l.id === 'c2').map(l => [l.sub, l.valor]), [['Captação', 2465], ['Salários', 795.5]], 'rateio entra por parte');
  assert.deepEqual(caixa.filter(l => l.id === 'c5').map(l => [l.grupo, l.sub]), [[GRUPO_SEM_CATEGORIA, 'Loja']]);
  const comp = lancamentosDre({ ...dados, regime: 'competencia' });
  assert.equal(comp.find(l => l.id === 'p1').data, '2026-09-10', 'competência: mês anterior ao vencimento');
  assert.ok(!comp.some(l => l.id === 'c3'), 'sem projeção, programada fica fora também na competência');
});

test('montarDre: seções, grupos na ordem do plano, resultado e margem', () => {
  const lanc = lancamentosDre(dados);
  const dre = montarDre(lanc, { periodos: ['2026-10', '2026-11'], ordemGrupos: ['Pessoal', 'Impostos'], ordemSubs: { Pessoal: ['Salários', 'Captação'] } });
  const l = Object.fromEntries(dre.linhas.map(x => [x.id, x]));
  assert.deepEqual(l.receita.valores, { '2026-10': 4750, '2026-11': 5685 });
  assert.deepEqual(l.despesa.valores, { '2026-10': 2000, '2026-11': 3760.5 });
  assert.deepEqual(l.resultado.valores, { '2026-10': 2750, '2026-11': 1924.5 });
  assert.equal(l.resultado.total, 4674.5);
  assert.equal(l.margem.valores['2026-10'], 57.9);
  const desp = dre.linhas.filter(x => x.tipo === 'grupo' && x.secao === 'despesa').map(x => x.nome);
  assert.deepEqual(desp, ['Pessoal', GRUPO_SEM_CATEGORIA, GRUPO_NAO_CLASSIFICADAS]);
  assert.deepEqual(dre.linhas.filter(x => x.pai === 'despesa|Pessoal').map(x => x.nome), ['Salários', 'Captação']);
  assert.equal(l['despesa|Pessoal|Salários'].total, 2795.5);
  const cel = lancamentosDaCelula(lanc, l['despesa|Pessoal|Salários'], '2026-11');
  assert.deepEqual(cel.map(x => x.valor), [795.5]);
  const tri = montarDre(lanc, { periodos: ['2026-T4'], agrupar: 'trimestre' });
  assert.equal(tri.linhas.find(x => x.id === 'resultado').total, 4674.5);
});

test('csv', () => {
  const dre = montarDre(lancamentosDre(dados), { periodos: ['2026-10'] });
  const csv = csvDre(dre);
  assert.match(csv.split('\n')[0], /^Linha;out\/26;Total$/);
  assert.match(csv, /\nReceitas;4750;4750\n/);
});

test('estrutura: resultado antes do variável → variável → operacional → rescisões, antecipação, distribuição → líquido', () => {
  const plano2 = [...plano,
    { id: 'd1', grupo: 'Distribuição de lucros', nome: 'Distribuição de lucros' },
    { id: 'v1', grupo: 'Pessoal', nome: 'Variável' },
    { id: 'r1', grupo: 'Pessoal', nome: 'Rescisão' },
    { id: 'a1', grupo: 'Pessoal', nome: 'Antecipação de Resultado' }];
  const contas = [...dados.contas,
    { id: 'c9', status: 'Conciliado', valor: 1000, data_pagamento: '2026-11-10', categoria_id: 'd1', favorecido: 'Sócio' },
    { id: 'c10', status: 'Conciliado', valor: 300, data_pagamento: '2026-11-12', categoria_id: 'v1', favorecido: 'Renata' },
    { id: 'c11', status: 'Conciliado', valor: 500, data_pagamento: '2026-11-13', favorecido: 'Caixa' }];
  const rateios = [...(dados.rateios || []), { conta_id: 'c11', categoria_id: 'r1', valor: 200 }, { conta_id: 'c11', categoria_id: 'a1', valor: 300 }];
  const dre = montarDre(lancamentosDre({ ...dados, contas, rateios, plano: plano2 }), { periodos: ['2026-10', '2026-11'] });
  const l = Object.fromEntries(dre.linhas.map(x => [x.id, x]));
  assert.equal(l.resultado.total, 4674.5, 'variável, rescisão, antecipação e distribuição não entram nas despesas');
  assert.equal(l.resultado.nome, 'Resultado antes do Variável');
  assert.equal(l.variavel.total, 300);
  assert.equal(l['variavel|Renata'].folha, true, 'seção por pessoa, sem subcategoria');
  assert.equal(l.resultado_operacional.total, 4374.5);
  assert.equal(l.rescisao.total, 200);
  assert.equal(l.antecipacao.total, 300);
  assert.equal(l.distribuicao.total, 1000);
  assert.deepEqual(l.resultado_liquido.valores, { '2026-10': 2750, '2026-11': 124.5 });
  assert.deepEqual(dre.linhas.filter(x => x.tipo !== 'grupo' && x.tipo !== 'sub' && !['receita', 'despesa'].includes(x.secao)).map(x => x.id),
    ['resultado', 'margem', 'variavel', 'resultado_operacional', 'rescisao', 'antecipacao', 'distribuicao', 'resultado_liquido', 'margem_liquida']);
  const sem = montarDre(lancamentosDre(dados), { periodos: ['2026-10'] });
  assert.ok(!sem.linhas.some(x => x.id === 'distribuicao' || x.id === 'variavel'), 'seções vazias não aparecem');
  assert.equal(sem.linhas.find(x => x.id === 'resultado_liquido').total, sem.linhas.find(x => x.id === 'resultado').total);
});

test('Pix devolvido anula a saída na DRE', () => {
  const contas = [
    { id: 'x1', status: 'Conciliado', valor: 5285, valor_pago: 5285, valor_devolvido: 5285, data_pagamento: '2026-12-16', categoria_id: 's1', favorecido: 'Rogério' },
    { id: 'x2', status: 'Conciliado', valor: 1000, valor_pago: 1000, valor_devolvido: 400, data_pagamento: '2026-12-16', categoria_id: 's1', favorecido: 'Parcial' },
    { id: 'x3', status: 'Conciliado', valor: 1000, valor_pago: 1000, valor_devolvido: 500, data_pagamento: '2026-12-16', categoria_id: null, favorecido: 'Rateada' },
  ];
  const rateios = [{ conta_id: 'x3', categoria_id: 's1', valor: 600 }, { conta_id: 'x3', categoria_id: 's3', valor: 400 }];
  const l = lancamentosDre({ contas, rateios, plano });
  assert.ok(!l.some(x => x.id === 'x1'), 'devolvido por inteiro não entra');
  assert.equal(l.find(x => x.id === 'x2').valor, 600);
  assert.match(l.find(x => x.id === 'x2').descricao, /R\$ 400,00 devolvido/);
  assert.deepEqual(l.filter(x => x.id === 'x3').map(x => x.valor), [300, 200], 'rateio proporcional ao que ficou');
});

test('crédito (devolução) reduz a despesa da categoria', () => {
  const l = lancamentosDre({ ...dados, creditos: [{ data: '2026-11-25', valor: 300, categoria_id: 's3', observacao: 'Restituição' }] });
  const dre = montarDre(l, { periodos: ['2026-11'], ordemGrupos: ['Pessoal', 'Impostos'] });
  const x = Object.fromEntries(dre.linhas.map(y => [y.id, y]));
  assert.equal(x['despesa|Impostos|DAS'].total, -300);
  assert.equal(x.despesa.total, 3760.5 - 300);
  assert.match(lancamentosDaCelula(l, x['despesa|Impostos|DAS'], '2026-11')[0].descricao, /Crédito — Restituição/);
});

test('projeção: parcelas a receber, contas programadas e recorrentes sem conta, com e sem atrasados', async () => {
  const { saldosPorPeriodo, fimPeriodo } = await import('../src/lib/dre.mjs');
  const hoje = '2026-12-22';
  const base = {
    plano,
    parcelas: [
      { id: 'pa', status: 'Pendente', valor: 1000, data_vencimento: '2026-12-10', contratos: { cobranca_mesmo_mes: true, clientes: { apelido: 'Alfa' } } }, // atrasada
      { id: 'pf', status: 'NF Emitida', valor: 2000, data_vencimento: '2027-01-10', contratos: { cobranca_mesmo_mes: true, clientes: { apelido: 'Beta' } } },
      { id: 'pc', status: 'Congelada', valor: 9000, data_vencimento: '2027-01-10', contratos: { clientes: { apelido: 'Gama' } } },
    ],
    contas: [
      { id: 'cv', status: 'Programado', valor: 300, vencimento: '2026-12-15', categoria_id: 's1', favorecido: 'Vencida' },
      { id: 'cf', status: 'Programado', valor: 500, vencimento: '2027-01-20', categoria_id: 's3', favorecido: 'DAS', valor_estimado: true },
    ],
    recorrentes: [{ id: 'r', ativo: true, favorecido: 'Contador', valor: 100, dia_vencimento: 15, inicio: '2026-01-01', categoria_id: 's1' }],
    recorrenciasExistentes: [{ recorrencia_id: 'r', vencimento: '2026-12-15' }, { recorrencia_id: 'r', vencimento: '2027-01-15' }],
  };
  const sem = lancamentosDre(base);
  assert.equal(sem.length, 0, 'sem projeção só entra o realizado');

  const fut = lancamentosDre({ ...base, projecao: { hoje, ate: '2027-02', receitas: 'futuras', despesas: 'futuras', recorrentes: true } });
  assert.deepEqual(fut.map(l => [l.id, l.data]).sort(), [['cf', '2027-01-20'], ['pf', '2027-01-10'], [null, '2027-02-15']].sort());
  assert.ok(fut.every(l => l.previsto));
  assert.equal(fut.find(l => l.origem === 'recorrente').sub, 'Salários');

  const tudo = lancamentosDre({ ...base, projecao: { hoje, ate: '2027-01', receitas: 'com_atrasadas', despesas: 'com_vencidas', recorrentes: false } });
  assert.equal(tudo.find(l => l.id === 'pa').data, hoje, 'atrasada entra hoje no caixa');
  assert.equal(tudo.find(l => l.id === 'cv').data, hoje);
  const comp = lancamentosDre({ ...base, regime: 'competencia', projecao: { hoje, ate: '2027-01', receitas: 'com_atrasadas', despesas: 'com_vencidas' } });
  assert.equal(comp.find(l => l.id === 'pa').data, '2026-12-10', 'na competência fica no mês de referência');

  const dre = montarDre(tudo, { periodos: ['2026-12', '2027-01'] });
  const res = dre.linhas.find(l => l.id === 'resultado');
  assert.deepEqual(res.valores, { '2026-12': 700, '2027-01': 1500 });
  assert.deepEqual(res.previstos, { '2026-12': 700, '2027-01': 1500 });

  assert.equal(fimPeriodo('2027-02'), '2027-02-28');
  assert.equal(fimPeriodo('2026-T4'), '2026-12-31');
  const s = saldosPorPeriodo({ periodos: ['2026-11', '2026-12', '2027-01'], hoje, saldoHoje: 10000, saldosReais: { '2026-11-30': 8000 }, previstosCaixa: tudo });
  assert.deepEqual(s, { '2026-11': { valor: 8000, tipo: 'real' }, '2026-12': { valor: 10700, tipo: 'projetado' }, '2027-01': { valor: 12200, tipo: 'projetado' } });
  const s2 = saldosPorPeriodo({ periodos: ['2026-12', '2027-01'], hoje, saldoHoje: 10000 });
  assert.deepEqual(s2, { '2026-12': { valor: 10000, tipo: 'hoje' }, '2027-01': null });
});

test('semestre: período, rótulo, fim e saldo', async () => {
  const { periodoDe, listarPeriodos, rotuloPeriodo, fimPeriodo, saldosPorPeriodo } = await import('../src/lib/dre.mjs');
  assert.equal(periodoDe('2026-06-30', 'semestre'), '2026-S1');
  assert.equal(periodoDe('2026-07-01', 'semestre'), '2026-S2');
  assert.deepEqual(listarPeriodos('2026-03', '2027-02', 'semestre'), ['2026-S1', '2026-S2', '2027-S1']);
  assert.equal(rotuloPeriodo('2026-S2'), '2º sem/26');
  assert.equal(fimPeriodo('2026-S1'), '2026-06-30');
  assert.equal(fimPeriodo('2026-S2'), '2026-12-31');
  assert.equal(fimPeriodo('2026-T1'), '2026-03-31');
  assert.equal(fimPeriodo('2026'), '2026-12-31');
  assert.equal(fimPeriodo('2026-02'), '2026-02-28');
  const s = saldosPorPeriodo({ periodos: ['2026-S1', '2026-S2', '2027-S1'], hoje: '2026-12-23', saldoHoje: 100, saldosReais: { '2026-06-30': 50 } });
  assert.deepEqual(s, { '2026-S1': { valor: 50, tipo: 'real' }, '2026-S2': { valor: 100, tipo: 'hoje' }, '2027-S1': null });
});

test('desconsiderar categorias do resultado', async () => {
  const { separarDesconsiderados, categoriasDosLancamentos, montarDre } = await import('../src/lib/dre.mjs');
  const lanc = [
    { secao: 'receita', grupo: 'Contratos', sub: 'Consultoria', valor: 1000, data: '2026-11-05' },
    { secao: 'despesa', grupo: 'Pessoal', sub: 'Rescisão', valor: 600, data: '2026-11-08' },
    { secao: 'despesa', grupo: 'Pessoal', sub: 'Salários', valor: 200, data: '2026-11-30' },
    { secao: 'despesa', grupo: 'Impostos', sub: 'DAS', valor: 100, data: '2026-11-20' },
  ];
  const { mantidos, fora } = separarDesconsiderados(lanc, new Set(['despesa|Pessoal|Rescisão', 'despesa|Impostos']));
  assert.deepEqual(fora.map(l => l.sub), ['Rescisão', 'DAS']);
  const dre = montarDre(mantidos, { periodos: ['2026-11'] });
  assert.equal(dre.linhas.find(l => l.id === 'resultado').total, 800);
  assert.equal(separarDesconsiderados(lanc, new Set()).mantidos, lanc);
  const cats = categoriasDosLancamentos(lanc, { ordemGrupos: ['Pessoal', 'Impostos'] });
  assert.deepEqual(cats.map(c => [c.secao, c.grupo, c.subs.join(',')]), [['receita', 'Contratos', 'Consultoria'], ['despesa', 'Pessoal', 'Rescisão,Salários'], ['despesa', 'Impostos', 'DAS']]);
});

test('competência das despesas: regras por categoria e mês informado', async () => {
  const { competenciaDespesa, lancamentosDre } = await import('../src/lib/dre.mjs');
  const rem = { grupo: 'Pessoal', nome: 'Remuneração' }, das = { grupo: 'Impostos', nome: 'Simples Nacional (DAS)' }, adm = { grupo: 'Administrativo', nome: 'Contabilidade' };
  assert.equal(competenciaDespesa('2026-05-04', rem), '2026-04-04');
  assert.equal(competenciaDespesa('2026-05-29', rem), '2026-05-29');
  assert.equal(competenciaDespesa('2026-01-10', rem), '2025-12-10');
  assert.equal(competenciaDespesa('2026-03-20', das), '2026-02-20');
  assert.equal(competenciaDespesa('2026-03-31', das), '2026-02-28');
  assert.equal(competenciaDespesa('2026-03-05', adm), '2026-03-05');
  assert.equal(competenciaDespesa('2026-03-05', adm, '2026-01'), '2026-01-05');
  assert.equal(competenciaDespesa('2026-05-04', rem, '2026-05'), '2026-05-04');
  const plano = [{ id: 'r', grupo: 'Pessoal', nome: 'Remuneração' }, { id: 'p', grupo: 'Pessoal', nome: 'Plano de saúde' }];
  const contas = [
    { id: 'a', status: 'Conciliado', valor: 100, vencimento: '2026-07-01', data_pagamento: '2026-07-01', categoria_id: 'r' },
    { id: 'b', status: 'Conciliado', valor: 50, vencimento: '2026-07-05', data_pagamento: '2026-07-05', categoria_id: 'p' },
    { id: 'c', status: 'Conciliado', valor: 80, vencimento: '2026-07-03', data_pagamento: '2026-07-03', categoria_id: null },
  ];
  const rateios = [{ conta_id: 'c', categoria_id: 'r', valor: 30 }, { conta_id: 'c', categoria_id: 'p', valor: 50 }];
  const comp = lancamentosDre({ contas, rateios, plano, regime: 'competencia' });
  assert.deepEqual(comp.map(l => [l.id, l.sub, l.data]), [['a', 'Remuneração', '2026-06-01'], ['b', 'Plano de saúde', '2026-07-05'], ['c', 'Remuneração', '2026-06-03'], ['c', 'Plano de saúde', '2026-07-03']]);
  assert.match(comp[0].descricao, /ref\. jun\/26, vence 01\/07\/2026/);
  const cx = lancamentosDre({ contas, rateios, plano, regime: 'caixa' });
  assert.equal(cx[0].data, '2026-07-01');
});

test('competência: projeção de recorrentes vai um mês além do último mês mostrado', async () => {
  const { lancamentosDre } = await import('../src/lib/dre.mjs');
  const plano = [{ id: 'd', grupo: 'Impostos', nome: 'Simples Nacional (DAS)' }];
  const recorrentes = [{ id: 'r1', ativo: true, inicio: '2026-01-01', dia_vencimento: 20, valor: 100, categoria_id: 'd', favorecido: 'Simples Nacional' }];
  const proj = { hoje: '2026-12-23', ate: '2027-03', receitas: 'nenhuma', despesas: 'futuras', recorrentes: true };
  const comp = lancamentosDre({ plano, recorrentes, regime: 'competencia', projecao: proj });
  assert.deepEqual(comp.map(l => l.data), ['2026-12-20', '2027-01-20', '2027-02-20', '2027-03-20']); // vencimentos jan–abr/27
  const cx = lancamentosDre({ plano, recorrentes, regime: 'caixa', projecao: proj });
  assert.deepEqual(cx.map(l => l.data), ['2027-01-20', '2027-02-20', '2027-03-20']);
});

test('competência: variável trimestral vai para o último mês do trimestre anterior', async () => {
  const { competenciaDespesa } = await import('../src/lib/dre.mjs');
  const v = { grupo: 'Pessoal', nome: 'Variável' };
  assert.equal(competenciaDespesa('2026-01-15', v), '2025-12-15');
  assert.equal(competenciaDespesa('2026-04-16', v), '2026-03-16');
  assert.equal(competenciaDespesa('2026-07-10', v), '2026-06-10');
  assert.equal(competenciaDespesa('2026-10-13', v), '2026-09-13');
  assert.equal(competenciaDespesa('2026-05-31', v), '2026-03-31');
});

test('competência: distribuição de lucros semestral vai para o último mês do semestre anterior', async () => {
  const { competenciaDespesa, lancamentosDre } = await import('../src/lib/dre.mjs');
  const d = { grupo: 'Distribuição de lucros', nome: 'Distribuição de lucros' };
  assert.equal(competenciaDespesa('2026-01-26', d), '2025-12-26');
  assert.equal(competenciaDespesa('2026-07-10', d), '2026-06-10');
  assert.equal(competenciaDespesa('2026-12-31', d), '2026-06-30');
  const l = lancamentosDre({ plano: [{ id: 'x', ...d }], contas: [{ id: 'c', status: 'Conciliado', valor: 50, vencimento: '2026-07-11', data_pagamento: '2026-07-11', categoria_id: 'x' }], regime: 'competencia' });
  assert.deepEqual([l[0].secao, l[0].data], ['distribuicao', '2026-06-11']);
});

test('projeção: distribuição de lucros em janeiro e julho pela média das 2 últimas', async () => {
  const { lancamentosDre } = await import('../src/lib/dre.mjs');
  const plano = [{ id: 'd', grupo: 'Distribuição de lucros', nome: 'Distribuição de lucros' }];
  const contas = [
    { id: '1', status: 'Conciliado', valor: 30000, vencimento: '2025-07-10', data_pagamento: '2025-07-10', categoria_id: 'd' },
    { id: '2', status: 'Conciliado', valor: 30000, vencimento: '2026-01-26', data_pagamento: '2026-01-26', categoria_id: 'd' },
    { id: '3', status: 'Conciliado', valor: 20000, vencimento: '2026-01-26', data_pagamento: '2026-01-26', categoria_id: 'd' },
    { id: '4', status: 'Conciliado', valor: 40000, vencimento: '2026-07-10', data_pagamento: '2026-07-10', categoria_id: 'd' },
    { id: '5', status: 'Conciliado', valor: 20000, vencimento: '2026-07-11', data_pagamento: '2026-07-11', categoria_id: 'd' },
  ];
  const proj = { hoje: '2026-12-23', ate: '2027-12', receitas: 'nenhuma', despesas: 'futuras', distribuicao: true };
  const prev = (regime) => lancamentosDre({ plano, contas, regime, projecao: proj }).filter(l => l.previsto);
  assert.deepEqual(prev('caixa').map(l => [l.secao, l.data, l.valor]), [['distribuicao', '2027-01-10', 55000], ['distribuicao', '2027-07-10', 55000], ['distribuicao', '2028-01-10', 55000]]);
  assert.deepEqual(prev('competencia').map(l => l.data), ['2026-12-10', '2027-06-10', '2027-12-10']);
  assert.match(prev('caixa')[0].descricao, /média das 2 últimas \(jan\/26 e jul\/26\)/);
  assert.equal(lancamentosDre({ plano, contas, regime: 'caixa', projecao: { ...proj, distribuicao: false } }).filter(l => l.previsto).length, 0);
  // já programada em janeiro → não projeta de novo
  const comProg = [...contas, { id: '6', status: 'Programado', valor: 10000, vencimento: '2027-01-15', categoria_id: 'd' }];
  assert.deepEqual(lancamentosDre({ plano, contas: comProg, regime: 'caixa', projecao: proj }).filter(l => l.previsto && l.origem === 'projecao').map(l => l.data), ['2027-07-10', '2028-01-10']);
});

test('célula Total só traz os períodos mostrados', async () => {
  const { lancamentosDaCelula } = await import('../src/lib/dre.mjs');
  const l = [{ secao: 'despesa', grupo: 'A', sub: 'x', data: '2026-01-05', valor: 1 }, { secao: 'despesa', grupo: 'A', sub: 'x', data: '2026-03-05', valor: 2 }];
  assert.equal(lancamentosDaCelula(l, { id: 'despesa|A' }, null, 'mes', ['2026-03']).length, 1);
  assert.equal(lancamentosDaCelula(l, { id: 'despesa|A' }, null, 'mes').length, 2);
});

test('receitas: Partido Fixo × Extras (projetos e avulsos)', async () => {
  const { lancamentosDre } = await import('../src/lib/dre.mjs');
  const parcelas = [
    { id: 'p1', status: 'Paga', valor: 100, data_pagamento: '2026-11-10', data_vencimento: '2026-11-10', contratos: { titulo: 'Consultoria', tipo_cobranca: 'partido_fixo', clientes: { apelido: 'Vais' } } },
    { id: 'p2', status: 'Paga', valor: 200, data_pagamento: '2026-11-12', data_vencimento: '2026-11-12', contratos: { titulo: 'BI', tipo_cobranca: 'etapas', clientes: { apelido: 'VL' } } },
    { id: 'p3', status: 'Paga', valor: 300, data_pagamento: '2026-11-15', data_vencimento: '2026-11-15', contratos: { titulo: 'Governança', tipo_cobranca: 'mensal', clientes: { apelido: 'Cambrige' } } },
  ];
  const avulsos = [{ data: '2026-11-20', valor: 50, pagador: 'Fulano', observacao: 'Palestra' }];
  const l = lancamentosDre({ parcelas, avulsos, regime: 'caixa' });
  assert.deepEqual(l.map(x => [x.grupo, x.sub]), [['Partido Fixo', 'Vais'], ['Extras', 'VL'], ['Extras', 'Cambrige'], ['Extras', 'Avulso · Palestra']]);
});

test('receitas do extrato entram com grupo e cliente próprios', async () => {
  const { lancamentosDre } = await import('../src/lib/dre.mjs');
  const l = lancamentosDre({ avulsos: [{ data: '2025-03-10', valor: 5600, pagador: 'Document Car S/a', grupo: 'Partido Fixo', sub: 'Document Car' }], regime: 'caixa' });
  assert.deepEqual([l[0].grupo, l[0].sub, l[0].valor], ['Partido Fixo', 'Document Car', 5600]);
});

test('regime variável: receita pelo caixa, despesa pela competência', async () => {
  const { lancamentosDre } = await import('../src/lib/dre.mjs');
  const plano = [{ id: 'c1', grupo: 'Pessoal', nome: 'Remuneração' }];
  const dados = {
    parcelas: [{ id: 1, valor: 1000, status: 'Paga', data_pagamento: '2026-03-05', data_vencimento: '2026-03-05', contratos: { cobranca_mesmo_mes: false } }],
    contas: [{ id: 'a', status: 'Pago', valor: 500, vencimento: '2026-03-05', data_pagamento: '2026-03-05', categoria_id: 'c1' }],
    plano,
  };
  const v = lancamentosDre({ ...dados, regime: 'variavel' });
  assert.equal(v.find(l => l.secao === 'receita').data, '2026-03-05');            // caixa
  assert.equal(v.find(l => l.secao === 'despesa').data.slice(0, 7), '2026-02');   // remuneração paga até dia 10 → mês anterior
  const c = lancamentosDre({ ...dados, regime: 'competencia' });
  assert.equal(c.find(l => l.secao === 'receita').data.slice(0, 7), '2026-02');
});

test('recebimento do extrato com competência informada: competência usa o mês do serviço, caixa a data', async () => {
  const { lancamentosDre } = await import('../src/lib/dre.mjs');
  const avulsos = [{ data: '2025-01-20', competencia: '2024-12-20', valor: 1000, grupo: 'Partido Fixo', sub: 'Cliente X', pagador: 'Cliente X' }];
  const comp = lancamentosDre({ avulsos, regime: 'competencia', hoje: '2026-12-26' });
  const cx = lancamentosDre({ avulsos, regime: 'caixa', hoje: '2026-12-26' });
  const va = lancamentosDre({ avulsos, regime: 'variavel', hoje: '2026-12-26' });
  assert.deepEqual([comp[0].data, cx[0].data, va[0].data], ['2024-12-20', '2025-01-20', '2025-01-20']);
  assert.match(comp[0].descricao, /recebido em 20\/01\/2025/);
});
