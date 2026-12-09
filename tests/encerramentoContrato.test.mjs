// Testes da regra de encerramento de contrato. Rodam só em memória (sem banco).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avaliarEncerramento } from '../src/lib/encerramentoContrato.mjs';

// Caso real: Caribé, Consultoria (partido fixo R$ 4.800,00 dia 30). Out e nov pagas, dez com NF 261 emitida,
// jan em diante pendentes sem documentos.
const contrato = (extra = {}) => ({ id: 'caribe', status: 'Em andamento', arquivado: false, previsao_conclusao: null, ...extra });
const p = (id, venc, status = 'Pendente', extra = {}) => ({ id, data_vencimento: venc, valor: 4800, status, nf_numero: null, boleto_numero: null, inter_codigo_solicitacao: null, ...extra });
const parcelas = () => [
  p('out', '2026-10-30', 'Paga', { nf_numero: '217', inter_codigo_solicitacao: 'x1' }),
  p('nov', '2026-11-30', 'Paga', { nf_numero: '253', inter_codigo_solicitacao: 'x2' }),
  p('dez', '2026-12-30', 'NF Emitida', { nf_numero: '261' }),
  p('jan', '2027-01-30'),
  p('fev', '2027-02-28'),
  p('mar', '2027-03-30', 'Reprogramada'),
];
const base = (over = {}) => ({ contrato: contrato(), parcelas: parcelas(), ultimaParcela: '2026-12-30', dataFim: '2026-12-31', motivo: 'cliente encerrou', registro: 'pelo Teco', ...over });

test('Caribé: última parcela em dezembro remove jan–mar e mantém dezembro a receber', () => {
  const r = avaliarEncerramento(base());
  assert.deepEqual(r.conflitos, []);
  assert.deepEqual(r.remover.map(x => x.id), ['jan', 'fev', 'mar']);
  assert.deepEqual(r.manter.map(x => x.id), ['dez']);
  assert.equal(r.arquivar, false);
  assert.deepEqual(r.alteracoesContrato, { previsao_conclusao: '2026-12-31', obs_termino: 'cliente encerrou — pelo Teco' });
});

test('previsão de conclusão nunca fica antes da última parcela mantida', () => {
  const r = avaliarEncerramento(base({ dataFim: '2026-12-15' }));
  assert.equal(r.alteracoesContrato.previsao_conclusao, '2026-12-30');
});

test('sem nada a receber: finaliza e arquiva', () => {
  const ps = parcelas().map(x => (x.id === 'dez' ? { ...x, status: 'Paga' } : x));
  const r = avaliarEncerramento(base({ parcelas: ps }));
  assert.equal(r.arquivar, true);
  assert.deepEqual(r.alteracoesContrato, { status: 'Finalizado', data_fim: '2026-12-31', obs_termino: 'cliente encerrou — pelo Teco', arquivado: true });
});

test('"nenhuma" com parcela que já tem NF em aberto retorna conflito e não remove nada', () => {
  const r = avaliarEncerramento(base({ ultimaParcela: 'nenhuma' }));
  assert.match(r.conflitos.join(' | '), /30\/12\/2026 já tem NF ou boleto \(NF nº 261\)/);
  assert.equal(r.remover, undefined);
});

test('"nenhuma" sem documentos em aberto: remove todas as em aberto e mantém as pagas', () => {
  const ps = parcelas().filter(x => x.id !== 'dez');
  const r = avaliarEncerramento(base({ parcelas: ps, ultimaParcela: 'nenhuma' }));
  assert.deepEqual(r.conflitos, []);
  assert.deepEqual(r.remover.map(x => x.id), ['jan', 'fev', 'mar']);
  assert.equal(r.arquivar, true);
});

test('parcela paga depois da última informada retorna conflito', () => {
  const r = avaliarEncerramento(base({ ultimaParcela: '2026-10-30' }));
  assert.match(r.conflitos.join(' | '), /30\/11\/2026 já está paga/);
});

test('parcela com boleto do Inter depois da última informada retorna conflito', () => {
  const ps = parcelas().map(x => (x.id === 'jan' ? { ...x, inter_codigo_solicitacao: 'b1' } : x));
  const r = avaliarEncerramento(base({ parcelas: ps }));
  assert.match(r.conflitos.join(' | '), /30\/01\/2027 já tem NF ou boleto/);
});

test('parcelas congeladas e canceladas depois da última ficam como estão', () => {
  const ps = [...parcelas(), p('abr', '2027-04-30', 'Congelada'), p('mai', '2027-05-30', 'Cancelada')];
  const r = avaliarEncerramento(base({ parcelas: ps }));
  assert.deepEqual(r.conflitos, []);
  assert.deepEqual(r.remover.map(x => x.id), ['jan', 'fev', 'mar']);
});

test('vencimento informado que não existe retorna conflito', () => {
  const r = avaliarEncerramento(base({ ultimaParcela: '2026-12-31' }));
  assert.match(r.conflitos.join(' | '), /não existe parcela com vencimento em 31\/12\/2026/);
});

test('datas inválidas e contrato em rascunho ou arquivado retornam conflito', () => {
  assert.match(avaliarEncerramento(base({ dataFim: '31/12/2026' })).conflitos.join(), /data_fim/);
  assert.match(avaliarEncerramento(base({ ultimaParcela: '' })).conflitos.join(), /ultima_parcela/);
  assert.match(avaliarEncerramento(base({ contrato: contrato({ status: 'Aguardando aprovação' }) })).conflitos.join(), /aguardando aprovação/);
  assert.match(avaliarEncerramento(base({ contrato: contrato({ arquivado: true }) })).conflitos.join(), /já está arquivado/);
  assert.deepEqual(avaliarEncerramento({ contrato: null }).conflitos, ['contrato não encontrado']);
});
