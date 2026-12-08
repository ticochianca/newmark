// Testes da regra de vínculo NF + boleto Inter → parcela. Rodam só em memória (sem banco).
// Executar: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avaliarVinculo } from '../src/lib/vinculoDocumentos.mjs';

// Caso real: Referência Capital (The Big Challenge), contrato de Imersão, parcela única de R$ 6.000,00
// com vencimento em 07/12/2026, boleto Inter nº 258 (recebido) e a NF nº 258.
const contrato = () => ({ id: 'contrato-imersao', status: 'Em andamento', arquivado: false, percentual_retencao: 0, cliente: { cnpj: '51.411.061/0001-82' } });
const parcela = (extra = {}) => ({ id: 'parcela-1', contrato_id: 'contrato-imersao', valor: 6000, data_vencimento: '2026-12-07', status: 'Pendente', nf_numero: null, boleto_numero: null, inter_codigo_solicitacao: null, retencao_issqn: null, ...extra });
const boleto = (extra = {}) => ({ id: 'inter-258', codigo_solicitacao: 'd4de0f57-cb60-40de-bac7-6823480291f5', seu_numero: '258', nosso_numero: '90945713934', data_emissao: '2026-11-20', data_vencimento: '2026-12-07', valor_nominal: 6000, pagador_cpf_cnpj: '51411061000182', parcela_id: null, ...extra });
const base = (over = {}) => ({ contrato: contrato(), parcela: parcela(), boleto: boleto(), nfNumero: '258', outrasComNF: [], outrasComBoleto: [], ...over });

test('Referência Capital: vincula NF 258 e boleto 258 à parcela de R$ 6.000 de 07/12/2026', () => {
  const r = avaliarVinculo(base());
  assert.deepEqual(r.conflitos, []);
  assert.equal(r.jaVinculado, false);
  assert.deepEqual(r.alteracoesParcela, {
    nf_numero: '258',
    inter_codigo_solicitacao: 'd4de0f57-cb60-40de-bac7-6823480291f5',
    boleto_numero: '90945713934',
    data_emissao_boleto: '2026-11-20',
  });
  assert.deepEqual(r.alteracoesBoleto, { parcela_id: 'parcela-1', metodo_vinculo: 'manual' });
});

test('preserva o status de pagamento: nunca altera status, data de pagamento ou forma', () => {
  const r = avaliarVinculo(base({ parcela: parcela({ status: 'Paga' }) }));
  assert.deepEqual(r.conflitos, []);
  for (const campo of ['status', 'data_pagamento', 'forma_pagamento', 'pagamento_registrado_em']) {
    assert.equal(campo in r.alteracoesParcela, false, `não deve alterar ${campo}`);
  }
});

test('repetir o mesmo pedido não duplica nem regrava', () => {
  const vinculada = parcela({ nf_numero: '258', boleto_numero: '90945713934', inter_codigo_solicitacao: 'd4de0f57-cb60-40de-bac7-6823480291f5' });
  const r = avaliarVinculo(base({ parcela: vinculada, boleto: boleto({ parcela_id: 'parcela-1' }), outrasComNF: [{ id: 'parcela-1' }], outrasComBoleto: [{ id: 'parcela-1' }] }));
  assert.deepEqual(r.conflitos, []);
  assert.equal(r.jaVinculado, true);
  assert.deepEqual(r.alteracoesParcela, {});
  assert.deepEqual(r.alteracoesBoleto, {});
});

test('valor divergente retorna conflito', () => {
  const r = avaliarVinculo(base({ boleto: boleto({ valor_nominal: 5500 }) }));
  assert.match(r.conflitos.join(' | '), /valor diverge/);
});

test('valor líquido (com retenção de ISS) é aceito', () => {
  const r = avaliarVinculo(base({ parcela: parcela({ retencao_issqn: 300 }), boleto: boleto({ valor_nominal: 5700 }) }));
  assert.deepEqual(r.conflitos, []);
});

test('vencimento divergente retorna conflito', () => {
  const r = avaliarVinculo(base({ boleto: boleto({ data_vencimento: '2026-12-10' }) }));
  assert.match(r.conflitos.join(' | '), /vencimento diverge/);
});

test('boleto já vinculado a outra parcela retorna conflito', () => {
  const r1 = avaliarVinculo(base({ boleto: boleto({ parcela_id: 'outra' }) }));
  assert.match(r1.conflitos.join(' | '), /já está vinculado a outra parcela/);
  const r2 = avaliarVinculo(base({ outrasComBoleto: [{ id: 'outra' }] }));
  assert.match(r2.conflitos.join(' | '), /já está registrado em outra parcela/);
});

test('NF já registrada em outra parcela retorna conflito', () => {
  const r = avaliarVinculo(base({ outrasComNF: [{ id: 'outra' }] }));
  assert.match(r.conflitos.join(' | '), /NF nº 258 já está registrada em outra parcela/);
});

test('documentos de outro cliente retornam conflito', () => {
  const r = avaliarVinculo(base({ boleto: boleto({ pagador_cpf_cnpj: '00416968000101' }) }));
  assert.match(r.conflitos.join(' | '), /outro CPF\/CNPJ/);
});

test('NF diferente da que o boleto informa retorna conflito', () => {
  const r = avaliarVinculo(base({ nfNumero: '259' }));
  assert.match(r.conflitos.join(' | '), /emitido com a NF nº 258/);
});

test('parcela de outro contrato retorna conflito', () => {
  const r = avaliarVinculo(base({ parcela: parcela({ contrato_id: 'outro-contrato' }) }));
  assert.match(r.conflitos.join(' | '), /não pertence a esse contrato/);
});

test('contrato ainda não aprovado retorna conflito', () => {
  const r = avaliarVinculo(base({ contrato: { ...contrato(), status: 'Aguardando aprovação' } }));
  assert.match(r.conflitos.join(' | '), /aguardando aprovação/);
});

test('parcela que já tem outra NF ou outro boleto retorna conflito', () => {
  const r1 = avaliarVinculo(base({ parcela: parcela({ nf_numero: '200' }) }));
  assert.match(r1.conflitos.join(' | '), /já tem outra NF/);
  const r2 = avaliarVinculo(base({ parcela: parcela({ inter_codigo_solicitacao: 'outro-codigo' }) }));
  assert.match(r2.conflitos.join(' | '), /ligada a outro boleto/);
});

test('conflito não devolve alterações', () => {
  const r = avaliarVinculo(base({ boleto: boleto({ valor_nominal: 1 }) }));
  assert.equal(r.alteracoesParcela, undefined);
  assert.equal(r.alteracoesBoleto, undefined);
});
