import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarAta, lerLista, lerPassos, compararTextos, mudancasDoTexto, pareceTrecho, blocosDoTexto, partesNegrito, dataValida, linhaDoTempo } from '../src/lib/registros.mjs';

test('ata: título e data são obrigatórios e a ata não pode ser vazia', () => {
  assert.match(montarAta({ data_reuniao: '2026-12-01', resumo: 'x' }).erro, /titulo/);
  assert.match(montarAta({ titulo: 'T', data_reuniao: '01/12/2026', resumo: 'x' }).erro, /data_reuniao/);
  assert.match(montarAta({ titulo: 'T', data_reuniao: '2026-12-01' }).erro, /vazia/);
  assert.equal(dataValida('2026-02-30'), false);
  const { dados } = montarAta({ titulo: ' Reunião ', data_reuniao: '2026-12-01', participantes: 'Ana, Beto', decisoes: '- Um\n\n• Dois', proximos_passos: [{ texto: 'Fazer', responsavel: 'Ana', prazo: '2026-12-10' }, 'Outro', { texto: ' ' }] });
  assert.deepEqual(dados.participantes, ['Ana', 'Beto']);
  assert.deepEqual(dados.decisoes, ['Um', 'Dois']);
  assert.deepEqual(dados.proximos_passos, [{ texto: 'Fazer', responsavel: 'Ana', prazo: '2026-12-10', feito: false }, { texto: 'Outro', responsavel: null, prazo: null, feito: false }]);
  assert.match(montarAta({ titulo: 'T', data_reuniao: '2026-12-01', proximos_passos: [{ texto: 'a', prazo: 'amanhã' }] }).erro, /prazo/);
});

test('ata: correção parcial só mexe no que veio', () => {
  assert.deepEqual(montarAta({ decisoes: ['Nova'] }, { parcial: true }), { dados: { decisoes: ['Nova'] } });
  assert.match(montarAta({ titulo: '' }, { parcial: true }).erro, /titulo/);
  assert.deepEqual(lerLista(null), []);
  assert.deepEqual(lerPassos(null), []);
});

test('política: diferença entre versões linha a linha', () => {
  const a = 'Título\n\nPrazo de 10 dias\nFim', b = 'Título\n\nPrazo de 15 dias\nNovo item\nFim';
  assert.deepEqual(mudancasDoTexto(a, b), { entrou: ['Prazo de 15 dias', 'Novo item'], saiu: ['Prazo de 10 dias'] });
  const d = compararTextos(a, b);
  assert.equal(d.filter(l => l.tipo !== 'entrou').map(l => l.texto).join('\n'), a);
  assert.equal(d.filter(l => l.tipo !== 'saiu').map(l => l.texto).join('\n'), b);
  assert.deepEqual(mudancasDoTexto(a, a), { entrou: [], saiu: [] });
  assert.equal(pareceTrecho('x'.repeat(1000), 'x'.repeat(300)), true);
  assert.equal(pareceTrecho('x'.repeat(1000), 'x'.repeat(900)), false);
});

test('texto da política vira blocos', () => {
  assert.deepEqual(blocosDoTexto('# T\n\nUm\ndois\n\n- a\n- b\n\n1. x\n\n2. y'), [
    { tipo: 'titulo', nivel: 1, texto: 'T' }, { tipo: 'paragrafo', linhas: ['Um', 'dois'] }, { tipo: 'lista', itens: ['a', 'b'] },
    { tipo: 'numerada', inicio: 1, itens: ['x'] }, { tipo: 'numerada', inicio: 2, itens: ['y'] },
  ]);
  assert.deepEqual(partesNegrito('a **b** c'), [{ texto: 'a ' }, { forte: true, texto: 'b' }, { texto: ' c' }]);
});

test('linha do tempo: reuniões e versões de políticas juntas, por mês, da mais recente para a mais antiga', () => {
  const atas = [{ id: 'a1', data_reuniao: '2026-11-20', created_at: '2026-12-05T12:00:00Z' }, { id: 'a2', data_reuniao: '2026-12-03', created_at: '2026-12-03T12:00:00Z' }];
  const versoes = [{ id: 'v1', created_at: '2026-12-01T01:00:00Z' }, { id: 'v2', created_at: '2026-12-03T20:00:00Z' }]; // v1: 22h de 30/11 em Brasília
  assert.deepEqual(linhaDoTempo({ atas, versoes }).map(m => [m.mes, m.itens.map(i => (i.ata || i.versao).id)]), [['2026-12', ['v2', 'a2']], ['2026-11', ['v1', 'a1']]]);
});
