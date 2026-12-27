import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AREAS_PAINEL, AREAS_TECO, liberadoNoGrupo, nivelPainel, nivelTeco, ajustarNivel, juntarPermissoes, atende } from '../src/lib/permissoes.mjs';

const colab = (permissoes) => ({ perfil: 'Colaborador', ativo: true, permissoes });

test('padrão existe entre as opções de cada área', () => {
  for (const a of [...AREAS_PAINEL, ...AREAS_TECO]) assert.ok(a.opcoes[a.padrao], a.key);
});
test('administrador pode tudo; bloqueado, desconhecido e área inexistente não podem nada', () => {
  const salvos = { clientes: 'sem_acesso', teco: { registros: 'sem_acesso' } };
  assert.equal(nivelPainel({ perfil: 'Administrador', permissoes: salvos }, 'clientes'), 'alterar');
  assert.equal(nivelTeco({ perfil: 'Administrador', permissoes: salvos }, 'registros'), 'alterar');
  assert.equal(nivelPainel({ perfil: 'Administrador', ativo: false }, 'clientes'), 'sem_acesso');
  assert.equal(nivelTeco(null, 'clientes'), 'sem_acesso');
  assert.equal(nivelPainel(colab({ usuarios: 'alterar' }), 'usuarios'), 'sem_acesso');
});
test('quem já usa o painel hoje continua podendo o mesmo', () => {
  const p = colab({ emissoes: 'sem_acesso', usuarios: 'sem_acesso', reembolsos: 'ver_proprio' });
  for (const k of ['clientes', 'contratos', 'alocacoes', 'parcelas', 'agenda']) assert.equal(nivelPainel(p, k), 'alterar', k);
  assert.equal(nivelPainel(p, 'emissoes'), 'sem_acesso');
  assert.equal(nivelPainel(p, 'reembolsos'), 'ver_proprio');
  assert.equal(nivelTeco(p, 'reembolsos'), 'ver_proprio');
  assert.equal(nivelTeco(p, 'registros'), 'alterar');
});
test('nível que a área não oferece cai para baixo, nunca para cima', () => {
  const area = (k) => AREAS_PAINEL.find(a => a.key === k);
  assert.equal(ajustarNivel(area('dashboard'), 'alterar'), 'ver_tudo');
  assert.equal(ajustarNivel(area('clientes'), 'ver_proprio'), 'sem_acesso');
  assert.equal(ajustarNivel(area('emissoes'), 'ver_tudo'), 'sem_acesso');
  assert.equal(ajustarNivel(area('clientes'), 'qualquer'), 'sem_acesso');
});
test('finanças da empresa começam fechadas e abrir no painel não abre no Teco', () => {
  for (const k of ['extrato', 'contas_pagar', 'dre', 'fluxo', 'investimentos']) {
    assert.equal(nivelPainel(colab({}), k), 'sem_acesso', k);
    assert.equal(nivelPainel(colab({ [k]: 'ver_tudo' }), k), 'ver_tudo', k);
    assert.equal(nivelTeco(colab({ [k]: 'alterar' }), k), 'sem_acesso', k);
  }
});
test('painel e Teco são independentes e juntar não apaga o resto', () => {
  const r = juntarPermissoes({ emissoes: 'sem_acesso', teco: { clientes: 'sem_acesso' } }, { teco: { cobrancas: 'sem_acesso' }, painel: { clientes: 'ver_tudo' } });
  assert.deepEqual(r, { emissoes: 'sem_acesso', clientes: 'ver_tudo', teco: { clientes: 'sem_acesso', cobrancas: 'sem_acesso' } });
  assert.equal(nivelPainel(colab(r), 'clientes'), 'ver_tudo');
  assert.equal(nivelTeco(colab(r), 'clientes'), 'sem_acesso');
  assert.ok(atende('alterar', 'ver_tudo') && !atende('ver_proprio', 'ver_tudo'));
});
test('padrões do banco iguais aos do painel', () => {
  const sql = fs.readFileSync(new URL('../migration_permissoes.sql', import.meta.url), 'utf8');
  const doBanco = JSON.parse(sql.match(/'(\{[^']+\})'::jsonb/)[1]);
  for (const [k, v] of Object.entries(doBanco)) assert.equal(AREAS_PAINEL.find(a => a.key === k)?.padrao, v, k);
  for (const [, k] of sql.matchAll(/permissao_nivel\('(\w+)'\)/g)) assert.ok(doBanco[k], k);
});
test('grupo: só o que toda a equipe ativa recebe por inteiro', () => {
  const admin = { perfil: 'Administrador', ativo: true };
  const semCobranca = colab({ teco: { cobrancas: 'sem_acesso', alocacao: 'ver_proprio' } });
  assert.ok(liberadoNoGrupo([admin, colab({}), colab({})], 'cobrancas'));
  assert.ok(!liberadoNoGrupo([admin, colab({}), semCobranca], 'cobrancas'));
  assert.ok(!liberadoNoGrupo([admin, semCobranca], 'alocacao'));
  assert.ok(liberadoNoGrupo([admin, colab({}), { ...semCobranca, ativo: false }], 'cobrancas'), 'bloqueado não conta');
  assert.ok(!liberadoNoGrupo([admin, colab({})], 'reembolsos'));
  for (const k of ['admin', 'saldo']) assert.ok(!liberadoNoGrupo([admin, colab({})], k), k);
  assert.ok(!liberadoNoGrupo([], 'clientes'));
});
