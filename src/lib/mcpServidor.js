// Servidor MCP "Newmark": 3 ferramentas SOMENTE LEITURA sobre o mesmo Supabase do painel.
// Regras e formato em src/lib/mcpDados.mjs; contrato (nomes fixos, usados pelo Teco) em MCP_NEWMARK.md.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/agenteApi';
import {
  MAX_ITENS, hojeRecife, janela, resposta, filtrarContas, itemConta, filtrarParcelasSemNF, itemNF, itensReembolso,
} from '@/lib/mcpDados.mjs';

const LEITURA = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const saida = (obj) => ({ structuredContent: obj, content: [{ type: 'text', text: JSON.stringify(obj) }] });
const falha = (msg) => { throw new Error(msg); };
const consultar = async (q) => {
  const { data, error } = await q;
  if (error) falha('Banco de dados indisponível no momento. Tente de novo em instantes.');
  return data || [];
};

const diasSchema = (padrao) => z.number().optional()
  .describe(`Janela de vencimento: de hoje até hoje + dias (padrão ${padrao}).`);
const vencidasSchema = z.boolean().optional()
  .describe('Inclui itens com vencimento anterior a hoje que continuam em aberto (padrão true).');

// Intervalo conferido aqui (e não no schema) para o erro sair em português
const conferirDias = (dias) => {
  if (dias !== undefined && !(Number.isInteger(dias) && dias >= 0 && dias <= 366)) falha('"dias" deve ser um número inteiro de 0 a 366.');
};

const nomeCategoria = (plano, id) => { const c = plano.find(p => p.id === id); return c ? `${c.grupo} > ${c.nome}` : null; };

export function criarServidor({ base }) {
  const server = new McpServer({ name: 'Newmark', version: '1.0.0' });

  server.registerTool('contas_a_pagar_proximas', {
    title: 'Contas a pagar próximas',
    description: 'Lista as contas a pagar da Newmark em aberto (não pagas) que vencem de hoje até hoje + N dias, e opcionalmente as já vencidas que seguem em aberto.',
    inputSchema: { dias: diasSchema(3), incluir_vencidas: vencidasSchema },
    annotations: LEITURA,
  }, async ({ dias, incluir_vencidas }) => {
    conferirDias(dias);
    const hoje = hojeRecife();
    const jan = janela({ dias, incluirVencidas: incluir_vencidas ?? true, padrao: 3, hoje });
    let q = supabaseAdmin.from('contas_pagar').select('*').eq('status', 'Programado').lte('vencimento', jan.ate)
      .order('vencimento', { ascending: true }).limit(MAX_ITENS * 2);
    if (!jan.incluiu_vencidas) q = q.gte('vencimento', jan.de);
    const contas = filtrarContas(await consultar(q), jan).slice(0, MAX_ITENS);
    const ids = contas.map(c => c.id);
    const [plano, rateios] = await Promise.all([
      supabaseAdmin.from('plano_contas').select('id, grupo, nome').then(r => r.data || []),
      ids.length ? supabaseAdmin.from('contas_pagar_rateio').select('conta_id, categoria_id').in('conta_id', ids).then(r => r.data || []) : [],
    ]);
    const itens = contas.map(c => {
      const rs = rateios.filter(r => r.conta_id === c.id);
      const categoria = rs.length ? `Dividida: ${[...new Set(rs.map(r => nomeCategoria(plano, r.categoria_id)).filter(Boolean))].join('; ')}` : nomeCategoria(plano, c.categoria_id);
      return itemConta(c, { hoje, base, categoria });
    });
    return saida(resposta(itens, jan));
  });

  server.registerTool('nfs_nao_inseridas', {
    title: 'NFs não inseridas',
    description: 'Lista as notas fiscais ainda não inseridas no site com vencimento de hoje até hoje + N dias, e opcionalmente as já vencidas.',
    inputSchema: { dias: diasSchema(10), incluir_vencidas: vencidasSchema },
    annotations: LEITURA,
  }, async ({ dias, incluir_vencidas }) => {
    conferirDias(dias);
    const hoje = hojeRecife();
    const jan = janela({ dias, incluirVencidas: incluir_vencidas ?? true, padrao: 10, hoje });
    let q = supabaseAdmin.from('parcelas')
      .select('id, valor, data_vencimento, data_original, nf_numero, status, aguardando_confirmacao_emissao, created_at, updated_at, contratos(titulo, cobranca_mesmo_mes, congelado, congelado_desde, arquivado, rascunho, clientes(apelido, nome))')
      .is('nf_numero', null).not('status', 'in', '(Paga,Congelada)').lte('data_vencimento', jan.ate)
      .order('data_vencimento', { ascending: true }).limit(2000);
    if (!jan.incluiu_vencidas) q = q.gte('data_vencimento', jan.de);
    const parcelas = filtrarParcelasSemNF(await consultar(q), jan);
    return saida(resposta(parcelas.map(p => itemNF(p, { hoje, base })), jan));
  });

  server.registerTool('reembolsos_pendentes', {
    title: 'Reembolsos pendentes',
    description: 'Lista os reembolsos que a Newmark ainda precisa pagar (solicitados ou aprovados e ainda não pagos).',
    inputSchema: { solicitante: z.string().max(100).optional().describe('Filtra pelo nome de quem pediu o reembolso.') },
    annotations: LEITURA,
  }, async ({ solicitante }) => {
    const [reembolsos, comissoes, perfis] = await Promise.all([
      consultar(supabaseAdmin.from('reembolsos').select('*').eq('status', 'Pendente')),
      consultar(supabaseAdmin.from('contratos').select('id, titulo, created_at, prospeccao_usuario_id, prospeccao_valor, prospeccao_data, prospeccao_status, prospeccao_obs, clientes(apelido, nome)').not('prospeccao_usuario_id', 'is', null)),
      consultar(supabaseAdmin.from('profiles').select('id, nome')),
    ]);
    const nomePorId = Object.fromEntries(perfis.map(p => [p.id, p.nome]));
    return saida(resposta(itensReembolso({ reembolsos, comissoes, nomePorId, solicitante, base }), null));
  });

  return server;
}
