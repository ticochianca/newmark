// Conciliação de contas a pagar pela API de agente: baixa automática só com correspondência segura.
// Cobre duplicidade, valor igual em contas diferentes, pagamento parcial/juros e estorno.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarSaida } from '../src/lib/contasPagar.mjs';
import {
  avaliarConciliacao, planejarBaixa, correspondencia, estornoDa, paginar, txidDoPixCopiaECola, e2eValido, centavos,
} from '../src/lib/conciliacaoAgente.mjs';

const cod = (n) => String(n).padStart(44, '0');
const e2e = (n) => 'E' + String(n).padStart(31, '0');
const boleto = (id, valor, codigo, data = '2026-12-10', det = {}) => ({
  idTransacao: id, tipoOperacao: 'D', tipoTransacao: 'PAGAMENTO', valor: String(valor), dataTransacao: data,
  titulo: 'Pagamento de título', descricao: 'Fornecedor', detalhes: { codBarras: codigo, juros: '0', multa: '0', nomeDestinatario: 'Fornecedor', ...det },
});
const pix = (id, valor, det = {}, data = '2026-12-10') => ({
  idTransacao: id, tipoOperacao: 'D', tipoTransacao: 'PIX', valor: String(valor), dataTransacao: data, titulo: 'Pix enviado', descricao: 'Mota e Carvalho',
  detalhes: { endToEndId: e2e(999), txId: '', nomeRecebedor: 'Mota e Carvalho', cpfCnpjRecebedor: '12345678000190', chavePixRecebedor: 'fin@mota.com', ...det },
});
const conta = (id, campos = {}) => ({ id, status: 'Programado', favorecido: 'Fornecedor', valor: 100, vencimento: '2026-12-10', extrato_id: null, ...campos });
const item = (r, id) => r.find(x => x.conta_id === id);

test('boleto: código de barras + valor exatos → confirmavel, com data, centavos e meio do extrato', () => {
  const r = avaliarConciliacao({ contas: [conta('a', { codigo_barras: cod(1) })], transacoes: [boleto('t1', '100.00', cod(1), '2026-12-09')] });
  assert.equal(item(r, 'a').situacao, 'confirmavel');
  assert.deepEqual(
    { t: item(r, 'a').transacao_id, d: item(r, 'a').data_liquidacao, v: item(r, 'a').valor_centavos, m: item(r, 'a').meio_pagamento, mot: item(r, 'a').motivo },
    { t: 't1', d: '2026-12-09', v: 10000, m: 'boleto', mot: 'codigo_barras' });
});

test('Pix: endToEndId ou txid gravado na conta + valor exato → confirmavel', () => {
  const r = avaliarConciliacao({
    contas: [conta('a', { favorecido: 'Mota e Carvalho', pix_e2e: e2e(1) }), conta('b', { favorecido: 'Outro', valor: 250, pix_txid: 'COBRANCA123' })],
    transacoes: [pix('t1', '100.00', { endToEndId: e2e(1) }), pix('t2', '250.00', { endToEndId: e2e(2), txId: 'COBRANCA123' })],
  });
  assert.equal(item(r, 'a').situacao, 'confirmavel');
  assert.equal(item(r, 'a').motivo, 'pix_end_to_end');
  assert.equal(item(r, 'b').situacao, 'confirmavel');
  assert.equal(item(r, 'b').motivo, 'pix_txid');
  assert.equal(item(r, 'b').meio_pagamento, 'pix');
});

test('só nome, CNPJ, chave, valor e data coincidem → muito_provavel (sugestão), nunca baixa automática', () => {
  const c = conta('a', { favorecido: 'Mota e Carvalho', favorecido_doc: '12.345.678/0001-90', pix_chave: 'fin@mota.com' });
  const r = avaliarConciliacao({ contas: [c], transacoes: [pix('t1', '100.00')] });
  assert.equal(item(r, 'a').situacao, 'muito_provavel');
  assert.equal(item(r, 'a').motivo, 'sem_identificador');
  assert.equal(item(r, 'a').transacao_id, 't1');
  assert.deepEqual(item(r, 'a').coincidencias, ['valor', 'data', 'cnpj', 'chave_pix', 'nome']);
  assert.deepEqual(planejarBaixa({ conta: c, transacaoId: 't1', avaliacao: item(r, 'a') }), { acao: 'sugerir' });
  // só valor e data (nome diferente, sem CNPJ/chave) → continua ambígua
  const fraco = avaliarConciliacao({ contas: [conta('b', { favorecido: 'Outra Empresa' })], transacoes: [pix('t1', '100.00')] });
  assert.deepEqual([item(fraco, 'b').situacao, item(fraco, 'b').motivo], ['ambigua', 'sem_identificador']);
  assert.equal(planejarBaixa({ conta: conta('b'), transacaoId: 't1', avaliacao: item(fraco, 'b') }).status, 422);
});

test('valor igual em contas diferentes: sem identificador as duas ficam ambíguas; com código cada uma acha a sua', () => {
  const semId = avaliarConciliacao({
    contas: [conta('a', { favorecido: 'Mota e Carvalho' }), conta('b', { favorecido: 'Mota e Carvalho', vencimento: '2026-12-12' })],
    transacoes: [pix('t1', '100.00')],
  });
  assert.deepEqual(semId.map(x => x.situacao), ['ambigua', 'ambigua']);

  const comCodigo = avaliarConciliacao({
    contas: [conta('a', { codigo_barras: cod(1) }), conta('b', { codigo_barras: cod(2) })],
    transacoes: [boleto('t1', '100.00', cod(1)), boleto('t2', '100.00', cod(2))],
  });
  assert.equal(item(comCodigo, 'a').transacao_id, 't1');
  assert.equal(item(comCodigo, 'b').transacao_id, 't2');
  assert.deepEqual(comCodigo.map(x => x.situacao), ['confirmavel', 'confirmavel']);

  const soUma = avaliarConciliacao({
    contas: [conta('a', { codigo_barras: cod(1) }), conta('b', { codigo_barras: cod(2) })],
    transacoes: [boleto('t1', '100.00', cod(1))],
  });
  assert.equal(item(soUma, 'a').situacao, 'confirmavel');
  assert.equal(item(soUma, 'b').situacao, 'sem_correspondencia');
});

test('duplicidade: conta cadastrada duas vezes, boleto pago duas vezes e saída já usada', () => {
  // mesmo boleto em duas contas → a saída é disputada
  const dupConta = avaliarConciliacao({ contas: [conta('a', { codigo_barras: cod(1) }), conta('b', { codigo_barras: cod(1) })], transacoes: [boleto('t1', '100.00', cod(1))] });
  assert.deepEqual(dupConta.map(x => [x.situacao, x.motivo]), [['ambigua', 'saida_disputada'], ['ambigua', 'saida_disputada']]);
  // boleto pago duas vezes → duas saídas para a mesma conta
  const dupSaida = avaliarConciliacao({ contas: [conta('a', { codigo_barras: cod(1) })], transacoes: [boleto('t1', '100.00', cod(1)), boleto('t2', '100.00', cod(1), '2026-12-11')] });
  assert.deepEqual([item(dupSaida, 'a').situacao, item(dupSaida, 'a').motivo], ['ambigua', 'mais_de_uma_saida']);
  // saída já vinculada a outra conta não é candidata para ninguém
  const usada = avaliarConciliacao({
    contas: [conta('x', { status: 'Conciliado', extrato_id: 't1', extrato_data: '2026-12-10', valor_pago: 100, codigo_barras: cod(1) }), conta('a', { codigo_barras: cod(1) })],
    transacoes: [boleto('t1', '100.00', cod(1))],
  });
  assert.equal(item(usada, 'x').situacao, 'ja_conciliada');
  assert.equal(item(usada, 'a').situacao, 'sem_correspondencia');
});

test('gravação: repetir o pedido devolve a conciliação existente; transação de outra conta é conflito', () => {
  const conciliada = conta('a', { status: 'Conciliado', extrato_id: 't1' });
  assert.deepEqual(planejarBaixa({ conta: conciliada, transacaoId: 't1' }), { acao: 'ja_conciliada' });
  assert.equal(planejarBaixa({ conta: conciliada, transacaoId: 't2' }).acao, 'conflito');
  assert.equal(planejarBaixa({ conta: conta('b'), transacaoId: 't1', vinculoDaTransacao: 'a' }).acao, 'conflito');
  assert.equal(planejarBaixa({ conta: conta('b'), transacaoId: 't1', ignorada: true }).acao, 'conflito');
  assert.equal(planejarBaixa({ conta: null, transacaoId: 't1' }).status, 404);
  assert.equal(planejarBaixa({ conta: conta('b', { status: 'Cancelado' }), transacaoId: 't1' }).status, 409);
  const ok = { situacao: 'confirmavel', transacao_id: 't1', motivo: 'codigo_barras' };
  assert.deepEqual(planejarBaixa({ conta: conta('b'), transacaoId: 't1', avaliacao: ok }), { acao: 'conciliar' });
  assert.equal(planejarBaixa({ conta: conta('b'), transacaoId: 't9', avaliacao: ok }).status, 422); // a saída certa é outra
});

test('pagamento parcial → ambigua e recusa; valor maior, juros/multa e estimativa → muito_provavel (sem baixa)', () => {
  const c = conta('a', { codigo_barras: cod(1) });
  const parcial = avaliarConciliacao({ contas: [c], transacoes: [boleto('t1', '60.00', cod(1))] });
  assert.deepEqual([item(parcial, 'a').situacao, item(parcial, 'a').motivo], ['ambigua', 'pagamento_parcial']);
  assert.equal(planejarBaixa({ conta: c, transacaoId: 't1', avaliacao: item(parcial, 'a') }).status, 422);

  const maior = avaliarConciliacao({ contas: [c], transacoes: [boleto('t1', '105.00', cod(1))] });
  assert.deepEqual([item(maior, 'a').situacao, item(maior, 'a').motivo], ['muito_provavel', 'valor_maior']);
  assert.equal(planejarBaixa({ conta: c, transacaoId: 't1', avaliacao: item(maior, 'a') }).acao, 'sugerir');
  // juros embutidos: mesmo que a conta tenha sido cadastrada já com o valor final, vai para revisão
  const juros = avaliarConciliacao({ contas: [conta('a', { codigo_barras: cod(1), valor: 102 })], transacoes: [boleto('t1', '102.00', cod(1), '2026-12-12', { juros: '1.50', multa: '0.50' })] });
  assert.deepEqual([item(juros, 'a').situacao, item(juros, 'a').motivo], ['muito_provavel', 'juros_ou_multa']);
  // valor ainda estimado
  const est = avaliarConciliacao({ contas: [conta('a', { codigo_barras: cod(1), valor_estimado: true })], transacoes: [boleto('t1', '100.00', cod(1))] });
  assert.deepEqual([item(est, 'a').situacao, item(est, 'a').motivo], ['muito_provavel', 'valor_estimado']);
});

test('muito provável: só com candidato único e exclusivo; recusa do Thiago não volta; sugestão repetida é idempotente', () => {
  const mota = { favorecido: 'Mota e Carvalho', favorecido_doc: '12345678000190' };
  // duas contas que poderiam ser a mesma saída → ambígua, nunca sugestão
  const duas = avaliarConciliacao({ contas: [conta('a', mota), conta('b', { ...mota, vencimento: '2026-12-12' })], transacoes: [pix('t1', '100.00')] });
  assert.deepEqual(duas.map(x => x.situacao), ['ambigua', 'ambigua']);
  // duas saídas possíveis para a conta → ambígua
  const duasSaidas = avaliarConciliacao({ contas: [conta('a', mota)], transacoes: [pix('t1', '100.00'), pix('t2', '100.00', { endToEndId: e2e(2) }, '2026-12-11')] });
  assert.deepEqual([item(duasSaidas, 'a').situacao, item(duasSaidas, 'a').motivo], ['ambigua', 'mais_de_um_candidato']);
  // estorno nunca vira sugestão
  const est = avaliarConciliacao({ contas: [conta('a', mota)], transacoes: [pix('t1', '100.00', { devolucoes: [{ valorRetornado: '100.00' }] })] });
  assert.equal(item(est, 'a').situacao, 'ambigua');

  // Thiago recusou t1 para a conta: deixa de ser candidata e a gravação recusa
  const recusada = conta('a', { ...mota, sugestoes_recusadas: ['t1'] });
  const r = avaliarConciliacao({ contas: [recusada], transacoes: [pix('t1', '100.00')] });
  assert.equal(item(r, 'a').situacao, 'sem_correspondencia');
  assert.deepEqual(planejarBaixa({ conta: recusada, transacaoId: 't1', avaliacao: item(r, 'a') }), { acao: 'recusar', status: 422, situacao: 'ambigua', motivo: 'sugestao_recusada' });

  // já sugerida → não grava de novo; a sugestão aparece no item
  const sugerida = conta('a', { ...mota, sugestao_conciliacao: { transacao_id: 't1' } });
  const r2 = avaliarConciliacao({ contas: [sugerida], transacoes: [pix('t1', '100.00')] });
  assert.deepEqual(item(r2, 'a').sugestao, { transacao_id: 't1' });
  assert.deepEqual(planejarBaixa({ conta: sugerida, transacaoId: 't1', avaliacao: item(r2, 'a') }), { acao: 'ja_sugerida' });
  // outra transação que não a sugerida → recusa
  assert.equal(planejarBaixa({ conta: sugerida, transacaoId: 'tX', avaliacao: item(r2, 'a') }).status, 422);
});

test('estorno: Pix devolvido e boleto estornado não dão baixa; conciliada estornada pede revisão', () => {
  const devolvido = pix('t1', '100.00', { endToEndId: e2e(1), devolucoes: [{ id: 'D1', rtrId: 'D' + '0'.repeat(31), valorRetornado: '100.00', data: '2026-12-11' }] });
  assert.equal(normalizarSaida(devolvido).devolvido, 100);
  const r = avaliarConciliacao({ contas: [conta('a', { favorecido: 'Mota e Carvalho', pix_e2e: e2e(1) })], transacoes: [devolvido] });
  assert.deepEqual([item(r, 'a').situacao, item(r, 'a').motivo], ['ambigua', 'estornada']);

  const credEstorno = { idTransacao: 'c1', tipoOperacao: 'C', tipoTransacao: 'ESTORNO', valor: '100.00', dataTransacao: '2026-12-12', titulo: 'Estorno de pagamento', detalhes: { codBarras: cod(1) } };
  const rb = avaliarConciliacao({ contas: [conta('a', { codigo_barras: cod(1) })], transacoes: [boleto('t1', '100.00', cod(1)), credEstorno] });
  assert.equal(item(rb, 'a').motivo, 'estornada');
  assert.equal(estornoDa(normalizarSaida(boleto('t1', '100.00', cod(1))), [credEstorno]).evidencia, 'estorno_codigo_barras');

  const ja = avaliarConciliacao({ contas: [conta('a', { status: 'Conciliado', extrato_id: 't1', valor_pago: 100 })], transacoes: [devolvido] });
  assert.equal(item(ja, 'a').situacao, 'ja_conciliada');
  assert.equal(item(ja, 'a').revisao.motivo, 'estornada');
  assert.equal(item(ja, 'a').revisao.valor_centavos, 10000);

  // Pix recebido de cliente (crédito comum) não é estorno; estorno anterior à saída também não
  const pixCliente = { idTransacao: 'c2', tipoOperacao: 'C', tipoTransacao: 'PIX', valor: '100.00', dataTransacao: '2026-12-12', titulo: 'Pix recebido' };
  const estornoAntes = { ...credEstorno, dataTransacao: '2026-12-01', detalhes: {} };
  assert.equal(estornoDa(normalizarSaida(boleto('t1', '100.00', cod(1))), [pixCliente, estornoAntes]), null);
});

test('saída marcada como "não é conta" não é candidata', () => {
  const r = avaliarConciliacao({ contas: [conta('a', { codigo_barras: cod(1) })], transacoes: [boleto('t1', '100.00', cod(1))], ignoradas: ['t1'] });
  assert.equal(item(r, 'a').situacao, 'sem_correspondencia');
});

test('correspondencia: código diferente descarta mesmo com valor e data iguais', () => {
  assert.equal(correspondencia(normalizarSaida(boleto('t1', '100.00', cod(2))), conta('a', { codigo_barras: cod(1) })), null);
  assert.equal(correspondencia(normalizarSaida(pix('t1', '100.00', { endToEndId: e2e(2) })), conta('a', { pix_e2e: e2e(1) })), null);
});

test('Pix copia e cola: extrai o txid do QR estático; "***" é sem txid', () => {
  const tlv = (id, v) => id + String(v.length).padStart(2, '0') + v;
  const brcode = (txid) => tlv('00', '01') + tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', 'fin@mota.com')) + tlv('52', '0000') + tlv('53', '986')
    + tlv('54', '100.00') + tlv('58', 'BR') + tlv('59', 'MOTA') + tlv('60', 'RECIFE') + tlv('62', tlv('05', txid)) + '6304ABCD';
  assert.equal(txidDoPixCopiaECola(brcode('NM2026DEZ01')), 'NM2026DEZ01');
  assert.equal(txidDoPixCopiaECola(brcode('***')), null);
  assert.equal(txidDoPixCopiaECola('lixo'), null);
  assert.ok(e2eValido(e2e(1)));
  assert.ok(!e2eValido('E123'));
});

test('centavos e paginação (o que pede ação vem primeiro)', () => {
  assert.equal(centavos('1234.565'), 123457);
  assert.equal(centavos(0.1 + 0.2), 30);
  const itens = [
    { situacao: 'ja_conciliada', conta: { vencimento: '2026-12-01' } }, { situacao: 'ambigua', conta: { vencimento: '2026-12-05' } },
    { situacao: 'confirmavel', conta: { vencimento: '2026-12-09' } }, { situacao: 'sem_correspondencia', conta: { vencimento: '2026-12-02' } },
    { situacao: 'confirmavel', conta: { vencimento: '2026-12-03' } }, { situacao: 'muito_provavel', conta: { vencimento: '2026-12-01' } },
  ];
  const p1 = paginar(itens, { pagina: 1, porPagina: 2 });
  assert.deepEqual([p1.total, p1.total_paginas], [6, 3]);
  assert.deepEqual(p1.itens.map(i => i.conta.vencimento), ['2026-12-03', '2026-12-09']);
  assert.deepEqual(paginar(itens, { pagina: 2, porPagina: 2 }).itens.map(i => i.situacao), ['muito_provavel', 'ambigua']);
  assert.deepEqual(paginar(itens, { pagina: 3, porPagina: 2 }).itens.map(i => i.situacao), ['sem_correspondencia', 'ja_conciliada']);
});
