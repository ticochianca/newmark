// Servidor MCP "Newmark": formato das respostas e filtros das 3 ferramentas (contrato em MCP_NEWMARK.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { comissoesUnificadas } from '../src/lib/prospeccao.mjs';
import {
  isoRecife, dataRecife, hojeRecife, janela, resposta, filtrarContas, itemConta, filtrarParcelasSemNF, itemNF, itensReembolso, MAX_ITENS,
} from '../src/lib/mcpDados.mjs';

const HOJE = '2026-12-20';
const BASE = 'https://newmark-app.vercel.app';

test('datas em America/Recife e envelope', () => {
  assert.equal(isoRecife('2026-12-20T13:15:00Z'), '2026-12-20T10:15:00-03:00');
  assert.equal(isoRecife('2026-12-21T01:30:00Z'), '2026-12-20T22:30:00-03:00');
  assert.equal(dataRecife('2026-12-21T01:30:00Z'), '2026-12-20');
  assert.equal(dataRecife('2026-12-12'), '2026-12-12');
  assert.equal(hojeRecife(new Date('2026-12-21T02:00:00Z')), '2026-12-20');
  assert.deepEqual(janela({ padrao: 3, hoje: HOJE }), { de: HOJE, ate: '2026-12-23', incluiu_vencidas: true });
  assert.deepEqual(janela({ dias: 10, incluirVencidas: false, padrao: 3, hoje: HOJE }), { de: HOJE, ate: '2026-12-30', incluiu_vencidas: false });
  const vazio = resposta([], null, new Date('2026-12-20T15:00:00Z'));
  assert.deepEqual(vazio, { gerado_em: '2026-12-20T12:00:00-03:00', janela: null, total: 0, itens: [] });
  assert.equal(resposta(Array.from({ length: 250 }, (_, i) => ({ i })), null).total, MAX_ITENS);
});

test('contas_a_pagar_proximas: só em aberto, janela, vencidas, ordem e campos', () => {
  const contas = [
    { id: 'a', status: 'Programado', favorecido: 'Imobiliária X', descricao: 'Aluguel sala Boa Viagem', valor: '3200', vencimento: '2026-12-22', updated_at: '2026-12-19T19:40:00Z' },
    { id: 'b', status: 'Programado', favorecido: 'Provedor Z', valor: 199.9, vencimento: '2026-12-18', created_at: '2026-12-15T12:00:00Z', codigo_barras: '123', valor_estimado: true },
    { id: 'c', status: 'Pago', favorecido: 'Paga', valor: 10, vencimento: '2026-12-21' },
    { id: 'd', status: 'Cancelado', favorecido: 'Cancelada', valor: 10, vencimento: '2026-12-21' },
    { id: 'e', status: 'Programado', favorecido: 'Longe', valor: 10, vencimento: '2026-12-24' },
  ];
  const jan = janela({ padrao: 3, hoje: HOJE });
  assert.deepEqual(filtrarContas(contas, jan).map(c => c.id), ['b', 'a']);
  assert.deepEqual(filtrarContas(contas, { ...jan, incluiu_vencidas: false }).map(c => c.id), ['a']);
  const [b, a] = filtrarContas(contas, jan).map(c => itemConta(c, { hoje: HOJE, base: BASE, categoria: c.id === 'a' ? 'Administrativo > Aluguel' : null }));
  assert.deepEqual(a, {
    id: 'cp-a', descricao: 'Aluguel sala Boa Viagem', fornecedor: 'Imobiliária X', valor: 3200, vencimento: '2026-12-22', status: 'aberta',
    categoria: 'Administrativo > Aluguel', link: `${BASE}/?aba=contas_pagar`, atualizado_em: '2026-12-19T16:40:00-03:00',
  });
  assert.equal(b.status, 'vencida');
  assert.equal(b.descricao, 'Provedor Z');
  assert.equal(b.valor, 199.9);
  assert.match(b.obs, /valor estimado.*código de barras\/linha digitável: 123/);
  assert.ok(!('categoria' in b));
});

test('nfs_nao_inseridas: sem NF, não paga/congelada, contrato ativo, fora do congelamento', () => {
  const ct = (extra = {}) => ({ titulo: 'Consultoria', cobranca_mesmo_mes: false, clientes: { apelido: 'Cliente Y', nome: 'Cliente Y Ltda' }, ...extra });
  const parcelas = [
    { id: 1, valor: 8500, data_vencimento: '2026-12-28', nf_numero: null, status: 'Pendente', contratos: ct(), created_at: '2026-11-01T12:00:00Z' },
    { id: 2, valor: 100, data_vencimento: '2026-12-10', nf_numero: null, status: 'Pendente', contratos: ct(), aguardando_confirmacao_emissao: true, created_at: '2026-11-01T12:00:00Z' },
    { id: 3, valor: 100, data_vencimento: '2026-12-25', nf_numero: '258', status: 'NF Emitida', contratos: ct() },
    { id: 4, valor: 100, data_vencimento: '2026-12-25', nf_numero: null, status: 'Paga', contratos: ct() },
    { id: 5, valor: 100, data_vencimento: '2026-12-25', nf_numero: null, status: 'Pendente', contratos: ct({ arquivado: true }) },
    { id: 6, valor: 100, data_vencimento: '2026-12-25', nf_numero: null, status: 'Pendente', contratos: ct({ congelado: true, congelado_desde: '2026-10-01' }) },
    { id: 7, valor: 100, data_vencimento: '2026-12-25', nf_numero: null, status: 'Pendente', contratos: ct({ congelado: true, congelado_desde: '2027-01-01' }) },
    { id: 8, valor: 100, data_vencimento: '2027-01-15', nf_numero: null, status: 'Pendente', contratos: ct() },
  ];
  const jan = janela({ padrao: 10, hoje: HOJE });
  assert.deepEqual(filtrarParcelasSemNF(parcelas, jan).map(p => p.id), [2, 7, 1]);
  const item = itemNF(parcelas[0], { hoje: HOJE, base: BASE });
  assert.deepEqual(item, {
    id: 'nf-1', descricao: 'NF Consultoria — competência 11/2026', sentido: 'emitir', cliente_ou_fornecedor: 'Cliente Y', valor: 8500,
    vencimento: '2026-12-28', status: 'aberta', link: `${BASE}/?aba=emissoes`, atualizado_em: '2026-11-01T09:00:00-03:00',
  });
  const venc = itemNF(parcelas[1], { hoje: HOJE, base: BASE });
  assert.equal(venc.status, 'vencida');
  assert.equal(venc.obs, 'aguardando confirmação para emitir');
});

test('reembolsos_pendentes: só pendentes, comissões de prospecção, filtro por solicitante, ordem', () => {
  const r = itensReembolso({
    reembolsos: [
      { id: 55, descricao: 'Uber reunião cliente Z', usuario_nome: 'Érika Souza', valor: '87.4', status: 'Pendente', created_at: '2026-12-12T15:00:00Z' },
      { id: 56, descricao: 'Pago', usuario_nome: 'Erika', valor: 10, status: 'Pago', created_at: '2026-12-01T15:00:00Z' },
      { id: 57, descricao: null, usuario_nome: 'Renata', valor: 20, status: 'Pendente', created_at: '2026-12-02T15:00:00Z' },
    ],
    comissoes: comissoesUnificadas({
      contratos: [
        { id: 'k1', titulo: 'Consultoria', prospeccao_usuario_id: 'u1', prospeccao_valor: 500, prospeccao_data: '2026-12-05', prospeccao_status: null, clientes: { apelido: 'Alfa' }, created_at: '2026-12-05T12:00:00Z' },
        { id: 'k2', titulo: 'X', prospeccao_usuario_id: 'u1', prospeccao_valor: 500, prospeccao_status: 'Pago' },
      ],
      geradas: [
        { id: 'g1', contrato_id: 'k3', usuario_id: 'u1', valor: '1062.50', status: 'Pendente', data: '2026-12-03', descricao: 'Parcela 3 — 42,5%', created_at: '2026-12-03T12:00:00Z', contratos: { titulo: 'Governança', clientes: { apelido: 'Cambrige' } } },
        { id: 'g2', contrato_id: 'k3', usuario_id: 'u1', valor: 10, status: 'Pago', data: '2026-11-03', contratos: { titulo: 'Governança' } },
      ],
      nomePorId: { u1: 'Erika Macedo' },
    }),
    base: BASE,
  });
  assert.deepEqual(r.map(i => i.id), ['rb-57', 'rb-pc-g1', 'rb-pc-k1', 'rb-55']);
  assert.equal(r[1].descricao, 'Comissão de prospecção — Cambrige (Governança) — Parcela 3 — 42,5%');
  assert.deepEqual([r[1].solicitante, r[1].valor, r[1].data_solicitacao], ['Erika Macedo', 1062.5, '2026-12-03']);
  assert.equal(r[2].descricao, 'Comissão de prospecção — Alfa (Consultoria)');
  assert.deepEqual(r[3], { id: 'rb-55', descricao: 'Uber reunião cliente Z', solicitante: 'Érika Souza', valor: 87.4, data_solicitacao: '2026-12-12', status: 'pendente', link: `${BASE}/?aba=reembolsos`, atualizado_em: '2026-12-12T12:00:00-03:00' });
  assert.equal(r[0].descricao, 'Reembolso de despesas');
  assert.deepEqual(itensReembolso({ reembolsos: [], comissoes: [] }), []);
  const soErika = itensReembolso({ reembolsos: [{ id: 55, usuario_nome: 'Érika Souza', valor: 1, status: 'Pendente', created_at: '2026-12-12T15:00:00Z' }, { id: 57, usuario_nome: 'Renata', valor: 1, status: 'Pendente', created_at: '2026-12-12T15:00:00Z' }], solicitante: 'erika' });
  assert.deepEqual(soErika.map(i => i.id), ['rb-55']);
});

test('PKCE S256: verifier certo passa; errado, curto ou sem desafio falha', async () => {
  const { desafioS256, pkceConfere } = await import('../src/lib/mcpPkce.mjs');
  const verifier = 'a'.repeat(20) + '-._~' + 'Z9'.repeat(12);
  const challenge = desafioS256(verifier);
  assert.equal(challenge, createHash('sha256').update(verifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  assert.equal(pkceConfere(verifier, challenge), true);
  assert.equal(pkceConfere(verifier + 'x', challenge), false);
  assert.equal(pkceConfere('curto', desafioS256('curto')), false);
  assert.equal(pkceConfere(verifier, ''), false);
});
