// Filtros da tela de Extrato: busca inteligente, categorias (com rateio) e atalhos. Só em memória.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerNumero, interpretarBusca, filtrarExtrato, valorNoFiltro, resumoPorCategoria, SEM_CATEGORIA } from '../src/lib/extratoFiltros.mjs';

const ITENS = [
  { id: 'e1', tipo: 'entrada', valor: 5000, contraparte: 'Caribé Engenharia', titulo: 'Pix recebido', tipo_transacao: 'PIX',
    tratamento: { status: 'vinculado', texto: 'Pix conciliado', parcela: { cliente: 'Caribé', servico: 'Consultoria', nf: '123' } }, categorias: [] },
  { id: 'e2', tipo: 'entrada', valor: 850, contraparte: 'Fulano', titulo: 'Pix recebido', tipo_transacao: 'PIX',
    tratamento: { status: 'pendente', texto: 'Pendente' }, categorias: [] },
  { id: 's1', tipo: 'saida', valor: 850, contraparte: 'Mota e Carvalho', titulo: 'Pix enviado', tipo_transacao: 'PIX',
    tratamento: { status: 'conta', texto: 'Mota e Carvalho · Honorários' }, categorias: [{ grupo: 'Administrativo', nome: 'Contabilidade', valor: 850 }] },
  { id: 's2', tipo: 'saida', valor: 1700, contraparte: 'Fatura cartão', titulo: 'Pagamento de título', tipo_transacao: 'PAGAMENTO',
    tratamento: { status: 'conta', texto: 'Cartão Inter' }, categorias: [
      { grupo: 'Administrativo', nome: 'Software e assinaturas', valor: 1240, descricao: 'Google, Adobe' },
      { grupo: 'Operacional', nome: 'Viagens e deslocamento', valor: 460 }] },
  { id: 's3', tipo: 'saida', valor: 352.5, contraparte: 'Prefeitura de Olinda', titulo: 'Pagamento de título', tipo_transacao: 'PAGAMENTO',
    tratamento: { status: 'sem_programacao', texto: 'Sem conta a pagar' }, categorias: [] },
  { id: 's4', tipo: 'saida', valor: 2.5, contraparte: null, titulo: 'Tarifa', tipo_transacao: 'OUTROS',
    tratamento: { status: 'nao_e_conta', texto: 'Não é conta a pagar' }, categorias: [] },
];
const ids = (l) => l.map(i => i.id);

test('lerNumero: formatos brasileiros e simples', () => {
  assert.equal(lerNumero('850'), 850);
  assert.equal(lerNumero('850,5'), 850.5);
  assert.equal(lerNumero('1.234,56'), 1234.56);
  assert.equal(lerNumero('1.234'), 1234);
  assert.equal(lerNumero('R$352,50'), 352.5);
  assert.equal(lerNumero('12.5'), 12.5);
  assert.equal(lerNumero('olinda'), null);
});

test('interpretarBusca: termos, valores e faixas', () => {
  assert.deepEqual(interpretarBusca('Olinda >300'), { termos: ['olinda'], valores: [], min: 300, max: null });
  assert.deepEqual(interpretarBusca('100-500').min, 100);
  assert.equal(interpretarBusca('<1.000').max, 1000);
  assert.equal(interpretarBusca('850,00').valores[0].n, 850);
});

test('busca: texto sem acento em categoria/cliente/NF e valor exato', () => {
  assert.deepEqual(ids(filtrarExtrato(ITENS, { busca: 'caribe' })), ['e1']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { busca: 'adobe' })), ['s2']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { busca: 'contabilidade' })), ['s1']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { busca: '850,00' })), ['e2', 's1']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { busca: 'nf 123' })), ['e1']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { tipo: 'saidas', busca: '>1000' })), ['s2']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { busca: 'pix 800-900' })), ['e2', 's1']);
});

test('categoria: grupo, categoria e sem categoria (rateio conta pela parte)', () => {
  assert.deepEqual(ids(filtrarExtrato(ITENS, { categoria: 'Administrativo' })), ['s1', 's2']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { categoria: 'Operacional › Viagens e deslocamento' })), ['s2']);
  assert.equal(valorNoFiltro(ITENS[3], 'Administrativo'), 1240);
  assert.equal(valorNoFiltro(ITENS[3], 'Operacional'), 460);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { categoria: SEM_CATEGORIA })), ['s3', 's4']);
});

test('atalhos', () => {
  assert.deepEqual(ids(filtrarExtrato(ITENS, { atalho: 'pendencias' })), ['e2', 's3']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { atalho: 'sem_categoria' })), ['s3']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { atalho: 'rateadas' })), ['s2']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { atalho: 'conciliadas' })), ['e1', 's1', 's2']);
  assert.deepEqual(ids(filtrarExtrato(ITENS, { atalho: 'boletos' })), ['s2', 's3']);
});

test('resumoPorCategoria: soma rateio por parte, ignora "não é conta" e entradas', () => {
  const r = resumoPorCategoria(ITENS);
  assert.deepEqual(r.grupos.map(g => [g.grupo, g.total]), [['Administrativo', 2090], ['Operacional', 460]]);
  assert.deepEqual(r.grupos[0].categorias, [{ nome: 'Software e assinaturas', total: 1240 }, { nome: 'Contabilidade', total: 850 }]);
  assert.deepEqual(r.sem_categoria, { total: 352.5, quantidade: 1 });
});

test('busca: acha pelas observações da conta e da saída "não é conta"', () => {
  const itens = [
    { ...ITENS[2], tratamento: { ...ITENS[2].tratamento, conta: { observacao: 'Reembolso a cobrar do cliente' } } },
    { ...ITENS[5], tratamento: { ...ITENS[5].tratamento, observacao: 'Transferência entre contas' } },
  ];
  assert.deepEqual(ids(filtrarExtrato(itens, { busca: 'reembolso' })), ['s1']);
  assert.deepEqual(ids(filtrarExtrato(itens, { busca: 'transferencia' })), ['s4']);
});
