// Testes de contas a pagar: código de barras, recorrência e conciliação com o extrato. Só em memória.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paraCodigoBarras, normalizarSaida, gerarOcorrencias, conciliar, indicio, alteracoesConciliacao } from '../src/lib/contasPagar.mjs';

// Código de barras bancário (44) e a linha digitável correspondente (47), com dígitos verificadores fictícios
const BARRAS = '0779' + '1' + '1234' + '0000240000' + '12345' + '6789012345' + '6789012345';
const LINHA = BARRAS.slice(0, 4) + BARRAS.slice(19, 24) + '0' + BARRAS.slice(24, 34) + '0' + BARRAS.slice(34, 44) + '0' + BARRAS.slice(4, 5) + BARRAS.slice(5, 19);
// Convênio: 44 dígitos em 4 blocos de 11, cada bloco seguido de um dígito verificador na linha (48)
const CONV = '85810000023' + '99350179000' + '12345678901' + '20261211000';
const CONV_LINHA = CONV.slice(0, 11) + '0' + CONV.slice(11, 22) + '0' + CONV.slice(22, 33) + '0' + CONV.slice(33, 44) + '0';

test('linha digitável bancária e de convênio viram o mesmo código de barras', () => {
  assert.equal(LINHA.length, 47);
  assert.equal(paraCodigoBarras(LINHA), BARRAS);
  assert.equal(paraCodigoBarras('0779.1 ' + LINHA.slice(5)), BARRAS); // com pontuação
  assert.equal(paraCodigoBarras(CONV_LINHA), CONV);
  assert.equal(paraCodigoBarras(BARRAS), BARRAS);
  assert.equal(paraCodigoBarras('123'), null);
});

test('saída Pix usa o documento do recebedor; boleto usa o código de barras', () => {
  const pix = normalizarSaida({ idTransacao: 'p1', dataTransacao: '2026-12-10', tipoTransacao: 'PIX', valor: '850.00', titulo: 'Pix enviado ',
    detalhes: { nomeRecebedor: 'Mota e Carvalho', cpfCnpjRecebedor: '12.345.678/0001-90', chavePixRecebedor: 'contato@mc.com' } });
  assert.deepEqual([pix.valor, pix.doc, pix.favorecido, pix.pix_chave, pix.codigo_barras], [850, '12345678000190', 'Mota e Carvalho', 'contato@mc.com', null]);
  const bol = normalizarSaida({ idTransacao: 'b1', dataTransacao: '2026-12-08', tipoTransacao: 'PAGAMENTO', valor: '2399.35', titulo: 'Pagamento de Convênio',
    detalhes: { nomeDestinatario: 'FGTS GRF', cpfCnpj: '00000000000125', codBarras: CONV, dataVencimento: '2026-12-11' } });
  assert.deepEqual([bol.doc, bol.codigo_barras, bol.vencimento], [null, CONV, '2026-12-11']);
});

test('recorrência gera os meses à frente, ajusta o dia 31 e não repete', () => {
  const rec = { id: 'r1', ativo: true, favorecido: 'Escritório Virtual', valor: 300, valor_variavel: false, dia_vencimento: 31, forma: 'boleto', inicio: '2026-01-01', fim: null };
  const ocs = gerarOcorrencias(rec, { desde: '2026-12-14', ate: '2027-03-31', existentes: ['2027-01-31'] });
  assert.deepEqual(ocs.map(o => o.vencimento), ['2026-12-31', '2027-02-28', '2027-03-31']);
  assert.equal(ocs[0].recorrencia_id, 'r1');
  assert.equal(ocs[0].origem, 'recorrencia');
  // mês que já tem conta (mesmo em outro dia) não ganha outra
  assert.deepEqual(gerarOcorrencias(rec, { desde: '2026-12-01', ate: '2026-12-31', existentes: ['2026-12-22'] }), []);
});

test('recorrência respeita início, fim, inativa e valor variável', () => {
  const rec = { id: 'r2', ativo: true, favorecido: 'Simples Nacional', valor: 10000, valor_variavel: true, dia_vencimento: 20, forma: 'boleto', inicio: '2027-02-01', fim: '2027-03-31' };
  const ocs = gerarOcorrencias(rec, { desde: '2026-12-14', ate: '2027-06-30' });
  assert.deepEqual(ocs.map(o => o.vencimento), ['2027-02-20', '2027-03-20']);
  assert.equal(ocs[0].valor_estimado, true);
  assert.deepEqual(gerarOcorrencias({ ...rec, ativo: false }, { desde: '2026-12-14', ate: '2027-06-30' }), []);
});

const conta = (extra = {}) => ({ id: 'c1', status: 'Programado', valor: 850, vencimento: '2026-12-10', favorecido_doc: null, codigo_barras: null, pix_chave: null, extrato_id: null, valor_estimado: false, ...extra });
const saida = (extra = {}) => ({ extrato_id: 's1', data: '2026-12-10', valor: 850, doc: '12345678000190', pix_chave: null, codigo_barras: null, titulo: 'Pix enviado', favorecido: 'Mota e Carvalho', ...extra });

test('Pix de mesmo valor perto do vencimento concilia sozinho (1 para 1)', () => {
  const r = conciliar({ saidas: [saida()], contas: [conta()] });
  assert.equal(r.automaticos.length, 1);
  assert.deepEqual(r.ambiguos, []);
});

test('boleto concilia pelo código de barras mesmo com valor diferente (juros)', () => {
  const r = conciliar({ saidas: [saida({ doc: null, valor: 870.5, codigo_barras: BARRAS, data: '2026-12-20' })], contas: [conta({ codigo_barras: LINHA })] });
  assert.equal(r.automaticos.length, 1);
});

test('boleto com outro código de barras não concilia, mesmo com valor igual', () => {
  const r = conciliar({ saidas: [saida({ doc: null, codigo_barras: CONV })], contas: [conta({ codigo_barras: LINHA })] });
  assert.equal(r.sem_programacao.length, 1);
});

test('documento do favorecido diferente impede a conciliação', () => {
  assert.equal(indicio(saida(), conta({ favorecido_doc: '99.999.999/0001-99' })), 0);
  assert.equal(indicio(saida(), conta({ favorecido_doc: '12.345.678/0001-90' })), 2);
});

test('duas contas de mesmo valor e data viram "precisa de atenção"', () => {
  const r = conciliar({ saidas: [saida()], contas: [conta(), conta({ id: 'c2' })] });
  assert.equal(r.automaticos.length, 0);
  assert.equal(r.ambiguos[0].candidatos.length, 2);
});

test('duas saídas iguais para uma conta também viram "precisa de atenção"', () => {
  const r = conciliar({ saidas: [saida(), saida({ extrato_id: 's2' })], contas: [conta()] });
  assert.equal(r.automaticos.length, 0);
  assert.equal(r.ambiguos.length, 2);
});

test('conta paga com comprovante concilia pela data do pagamento', () => {
  const c = conta({ status: 'Pago', data_pagamento: '2026-12-02', valor_pago: 850 });
  assert.equal(indicio(saida({ data: '2026-12-03' }), c), 1);
  assert.equal(indicio(saida({ data: '2026-12-09' }), c), 0);
});

test('fora da janela do vencimento, já conciliada, cancelada ou valor estimado: não concilia', () => {
  assert.equal(indicio(saida({ data: '2026-11-01' }), conta()), 0);
  assert.equal(indicio(saida(), conta({ extrato_id: 'x' })), 0);
  assert.equal(indicio(saida(), conta({ status: 'Cancelado' })), 0);
  assert.equal(indicio(saida(), conta({ valor_estimado: true })), 0);
});

test('sem conta compatível a saída fica "sem programação"; conciliar preenche pagamento', () => {
  const r = conciliar({ saidas: [saida({ valor: 1 })], contas: [conta()] });
  assert.equal(r.sem_programacao.length, 1);
  const alt = alteracoesConciliacao(conta(), saida(), 'automatico');
  assert.equal(alt.status, 'Conciliado');
  assert.equal(alt.data_pagamento, '2026-12-10');
  assert.equal(alt.valor_pago, 850);
  assert.equal(alt.extrato_descricao, 'Pix enviado — Mota e Carvalho');
});

import { acharEstimativa } from '../src/lib/contasPagar.mjs';

test('guia do DAS atualiza a estimativa da recorrente do mesmo mês', () => {
  const contas = [
    { id: 'nov', status: 'Conciliado', valor_estimado: false, favorecido: 'Simples Nacional', vencimento: '2026-11-20' },
    { id: 'dez', status: 'Programado', valor_estimado: true, favorecido: 'Simples Nacional', vencimento: '2026-12-20' },
    { id: 'jan', status: 'Programado', valor_estimado: true, favorecido: 'Simples Nacional', vencimento: '2027-01-20' },
  ];
  assert.equal(acharEstimativa(contas, { favorecido: 'SIMPLES NACIONAL', vencimento: '2026-12-22' })?.id, 'dez');
  assert.equal(acharEstimativa(contas, { favorecido: 'Simples Nacional', vencimento: '2027-01-19' })?.id, 'jan');
});

test('estimativa não é trocada por conta de outro favorecido, longe da data ou já com valor real', () => {
  const contas = [{ id: 'das', status: 'Programado', valor_estimado: true, favorecido: 'Simples Nacional', favorecido_doc: null, vencimento: '2026-12-20' }];
  assert.equal(acharEstimativa(contas, { favorecido: 'Sul América Saúde', vencimento: '2026-12-20' }), null);
  assert.equal(acharEstimativa(contas, { favorecido: 'Simples Nacional', vencimento: '2027-02-20' }), null);
  assert.equal(acharEstimativa([{ ...contas[0], valor_estimado: false }], { favorecido: 'Simples Nacional', vencimento: '2026-12-20' }), null);
  const comDoc = [{ ...contas[0], favorecido: 'Receita', favorecido_doc: '00.394.460/0058-87' }];
  assert.equal(acharEstimativa(comDoc, { favorecido: 'Outro nome', favorecido_doc: '00394460005887', vencimento: '2026-12-20' })?.id, 'das');
  assert.equal(acharEstimativa(comDoc, { favorecido: 'Receita', favorecido_doc: '11111111000111', vencimento: '2026-12-20' }), null);
});

import { mesmoNome } from '../src/lib/contasPagar.mjs';

test('mesmo favorecido com palavras em outra ordem, acentos ou sufixo LTDA', () => {
  assert.equal(mesmoNome('SIMPLES NACIONAL', 'Simples Nacional'), true);
  assert.equal(mesmoNome('Mota e Carvalho Contabilidade LTDA', 'MOTA E CARVALHO'), true);
  assert.equal(mesmoNome('Contabilidade Mota', 'Mota Contabilidade'), true);
  assert.equal(mesmoNome('Sul América Saúde', 'Sul America'), true);
  assert.equal(mesmoNome('Sul América', 'Simples Nacional'), false);
});

// ---- Plano de contas ----
import { resolverCategoria, sugerirCategoria } from '../src/lib/contasPagar.mjs';

const PLANO = [
  { id: 'c1', grupo: 'Administrativo', nome: 'Contabilidade' },
  { id: 'c2', grupo: 'Impostos', nome: 'Simples Nacional (DAS)' },
  { id: 'c3', grupo: 'Pessoal', nome: 'Plano de saúde' },
  { id: 'c4', grupo: 'Impostos', nome: 'DARF / federais' },
];

test('resolverCategoria: por id, nome, grupo > nome, sem acento e parcial única', () => {
  assert.equal(resolverCategoria(PLANO, 'c3').id, 'c3');
  assert.equal(resolverCategoria(PLANO, 'contabilidade').id, 'c1');
  assert.equal(resolverCategoria(PLANO, 'Pessoal > Plano de saude').id, 'c3');
  assert.equal(resolverCategoria(PLANO, 'das').id, 'c2');
  assert.equal(resolverCategoria(PLANO, 'impostos'), null); // ambígua
  assert.equal(resolverCategoria(PLANO, 'aluguel'), null);
  assert.equal(resolverCategoria(PLANO, ''), null);
});

test('sugerirCategoria: a mais usada do favorecido, por CNPJ ou nome', () => {
  const hist = [
    { favorecido: 'Mota e Carvalho Contabilidade', favorecido_doc: '11222333000144', categoria_id: 'c1', vencimento: '2026-10-05' },
    { favorecido: 'MOTA E CARVALHO', favorecido_doc: null, categoria_id: 'c1', vencimento: '2026-11-05' },
    { favorecido: 'Mota e Carvalho', categoria_id: 'c4', vencimento: '2026-12-05' },
    { favorecido: 'Sul America', categoria_id: 'c3', vencimento: '2026-12-01' },
    { favorecido: 'Mota e Carvalho', categoria_id: null, vencimento: '2026-12-06' },
  ];
  assert.equal(sugerirCategoria(hist, { favorecido: 'Mota e Carvalho LTDA' }), 'c1');
  assert.equal(sugerirCategoria(hist, { favorecido: 'Outro nome', favorecido_doc: '11.222.333/0001-44' }), 'c1');
  assert.equal(sugerirCategoria(hist, { favorecido: 'Fornecedor novo' }), null);
});

test('gerarOcorrencias herda a categoria da recorrente (só se a coluna existir)', () => {
  const base = { id: 'r1', favorecido: 'X', valor: 10, dia_vencimento: 5, forma: 'pix', inicio: '2026-01-01', ativo: true };
  const com = gerarOcorrencias({ ...base, categoria_id: 'c1' }, { desde: '2026-01-01', ate: '2026-01-31' });
  assert.equal(com[0].categoria_id, 'c1');
  const sem = gerarOcorrencias(base, { desde: '2026-01-01', ate: '2026-01-31' });
  assert.equal('categoria_id' in sem[0], false);
});

import { validarRateio, totalDaConta } from '../src/lib/contasPagar.mjs';

test('validarRateio: fecha o total, mantém categorias repetidas separadas e aceita nome ou id', () => {
  const r = validarRateio([
    { categoria: 'Contabilidade', valor: 100 }, { categoria: 'c3', valor: 50.5, descricao: 'consulta' },
    { categoria: 'contabilidade', valor: 20, descricao: 'taxa' },
  ], 170.5, PLANO);
  assert.deepEqual(r.erros, []);
  assert.deepEqual(r.itens, [{ categoria_id: 'c1', valor: 100, descricao: null }, { categoria_id: 'c3', valor: 50.5, descricao: 'consulta' }, { categoria_id: 'c1', valor: 20, descricao: 'taxa' }]);
});

test('validarRateio: erros de soma, categoria inexistente e item único', () => {
  assert.match(validarRateio([{ categoria: 'c1', valor: 10 }, { categoria: 'c3', valor: 10 }], 25, PLANO).erros[0], /soma do rateio/);
  assert.match(validarRateio([{ categoria: 'aluguel', valor: 10 }, { categoria: 'c3', valor: 10 }], 20, PLANO).erros[0], /não existe/);
  assert.match(validarRateio([{ categoria: 'c1', valor: 10 }], 10, PLANO).erros[0], /pelo menos 2/);
  // mesma categoria em duas linhas (observações diferentes) é permitido e não junta
  const r = validarRateio([{ categoria: 'c1', valor: 10, descricao: 'A' }, { categoria: 'c1', valor: 10, descricao: 'B' }], 20, PLANO);
  assert.deepEqual([r.erros, r.itens.map(x => x.descricao)], [[], ['A', 'B']]);
});

test('totalDaConta: valor pago quando paga, senão o valor', () => {
  assert.equal(totalDaConta({ status: 'Programado', valor: '10', valor_pago: null }), 10);
  assert.equal(totalDaConta({ status: 'Conciliado', valor: '10', valor_pago: '12.5' }), 12.5);
});

test('novaObservacao: substitui, apaga, acrescenta sem duplicar e corta no limite', async () => {
  const { novaObservacao, OBS_MAX } = await import('../src/lib/contasPagar.mjs');
  assert.equal(novaObservacao('antiga', ' nova '), 'nova');
  assert.equal(novaObservacao('antiga', ''), null);
  assert.equal(novaObservacao(null, 'pago com juros', { acrescentar: true }), 'pago com juros');
  assert.equal(novaObservacao('NF pedida', 'pago com juros', { acrescentar: true }), 'NF pedida — pago com juros');
  assert.equal(novaObservacao('NF pedida — pago com juros', 'pago com juros', { acrescentar: true }), 'NF pedida — pago com juros');
  assert.equal(novaObservacao('NF pedida', '  ', { acrescentar: true }), 'NF pedida');
  assert.equal(novaObservacao(null, 'x'.repeat(OBS_MAX + 50)).length, OBS_MAX);
});

test('duplicidade: data do endToEndId e conta paga/conciliada com mesmo valor perto da data', async () => {
  const { dataDoE2e, possiveisDuplicadas } = await import('../src/lib/contasPagar.mjs');
  assert.equal(dataDoE2e('E004169682026121008164agHm3eA6D4'), '2026-12-10');
  assert.equal(dataDoE2e('xyz'), null);
  const contas = [
    { id: 'cef', status: 'Conciliado', valor: 24316.2, valor_pago: 24316.2, extrato_data: '2026-12-10', vencimento: '2026-12-10', favorecido: 'Cef Matriz' },
    { id: 'aberta', status: 'Programado', valor: 24316.2, vencimento: '2026-12-14' },
    { id: 'longe', status: 'Conciliado', valor: 24316.2, valor_pago: 24316.2, extrato_data: '2026-11-10', vencimento: '2026-11-10' },
    { id: 'outro', status: 'Pago', valor: 100, valor_pago: 100, data_pagamento: '2026-12-10', vencimento: '2026-12-10' },
  ];
  assert.deepEqual(possiveisDuplicadas(contas, { valor: 24316.2, data: '2026-12-14' }).map(c => c.id), ['cef']);
  assert.deepEqual(possiveisDuplicadas(contas, { valor: 24316.2, data: '2026-12-14', ignorarId: 'cef' }), []);
});
