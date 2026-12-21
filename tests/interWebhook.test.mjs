import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenWebhook, tokenValido, resumoAviso } from '../src/lib/interWebhook.mjs';

test('token do webhook', () => {
  const t = tokenWebhook('segredo');
  assert.equal(t.length, 40);
  assert.ok(!t.includes('segredo'));
  assert.ok(tokenValido(t, 'segredo'));
  assert.ok(!tokenValido(t, 'outro'));
  assert.ok(!tokenValido('', 'segredo'));
  assert.ok(!tokenValido(t.slice(0, 39) + 'x', 'segredo'));
});

test('resumo do aviso', () => {
  assert.deepEqual(resumoAviso([{ seuNumero: '101', situacao: 'RECEBIDO', valorTotalRecebido: '4144.00', origemRecebimento: 'BOLETO' }]).itens[0].situacao, 'RECEBIDO');
  assert.equal(resumoAviso({ pix: [{ valor: '10.00', txid: 'abc' }] }).tipo, 'pix');
  assert.equal(resumoAviso(null).tipo, 'desconhecido');
});
