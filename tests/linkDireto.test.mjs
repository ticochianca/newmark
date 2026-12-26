import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkRegistro, registroDoLink, rotaLogin, destinoAposLogin } from '../src/lib/linkDireto.mjs';

const ID = '0a1b2c3d-1111-4222-8333-444455556666';
test('link direto: passa pelo login e volta para o registro', () => {
  const link = new URL(linkRegistro('https://painel.exemplo', 'ata', ID));
  assert.deepEqual(registroDoLink(link.search), { aba: 'atas', id: ID });
  assert.deepEqual(registroDoLink(`?politica=${ID}`), { aba: 'politicas', id: ID });
  const next = new URL(rotaLogin(link.search), 'https://painel.exemplo').searchParams.get('next');
  assert.equal(destinoAposLogin(next), `/?ata=${ID}`);
});
test('depois do login só aceita destinos do painel', () => {
  for (const ruim of [null, '', 'https://mal.exemplo', '//mal.exemplo', `//mal.exemplo/?ata=${ID}`, '/?ata=abc', `/?ata=${ID}&x=1`, 'javascript:alert(1)', '/\\mal.exemplo']) assert.equal(destinoAposLogin(ruim), '/');
  assert.equal(destinoAposLogin('/oauth/authorize?x=1'), '/oauth/authorize?x=1');
  assert.equal(destinoAposLogin('/?aba=dre'), '/?aba=dre');
  assert.equal(rotaLogin(''), '/login');
  assert.equal(registroDoLink('?ata=xyz'), null);
});
