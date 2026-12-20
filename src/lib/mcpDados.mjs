// Servidor MCP "Newmark" (claude.ai, conector personalizado): regras puras das 3 ferramentas, sem banco.
// Usadas por src/lib/mcpServidor.js e pelos testes em tests/mcpDados.test.mjs. Contrato em MCP_NEWMARK.md.
//
// Formato das respostas: datas AAAA-MM-DD e data-hora ISO 8601 em America/Recife (UTC-3, sem horário de verão),
// valores em número (reais), ids fixos com prefixo por tipo, ordem do mais antigo para o mais novo, até 200 itens.

export const MAX_ITENS = 200;
const FUSO = 'America/Recife';
const OFFSET = '-03:00'; // Recife não tem horário de verão

// ---- Datas ----
export const hojeRecife = (agora = new Date()) => agora.toLocaleDateString('sv-SE', { timeZone: FUSO });
export const somaDias = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// Data-hora ISO com fuso de Recife: 2026-12-20T10:15:00-03:00
export function isoRecife(valor) {
  if (!valor) return null;
  const d = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(d.getTime())) return null;
  const local = new Date(d.getTime() - 3 * 3600000).toISOString().slice(0, 19);
  return local + OFFSET;
}
// Data (AAAA-MM-DD) em Recife de um timestamp; datas puras passam direto
export function dataRecife(valor) {
  if (!valor) return null;
  const s = String(valor);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return isoRecife(valor)?.slice(0, 10) || null;
}

const num = (v) => Math.round(Number(v || 0) * 100) / 100;
const texto = (v) => { const t = String(v ?? '').trim(); return t || null; };
// Remove campos opcionais vazios (null/undefined): "omita o campo ou use null"
const limpo = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ''));

// ---- Janela ----
export function janela({ dias, incluirVencidas = true, padrao, hoje = hojeRecife() }) {
  const d = Number.isInteger(dias) && dias >= 0 ? dias : padrao;
  return { de: hoje, ate: somaDias(hoje, d), incluiu_vencidas: !!incluirVencidas };
}
const statusPorData = (vencimento, hoje) => (vencimento < hoje ? 'vencida' : 'aberta');

// Envelope comum das 3 ferramentas
export function resposta(itens, jan, agora = new Date()) {
  const lista = itens.slice(0, MAX_ITENS);
  return { gerado_em: isoRecife(agora), janela: jan, total: lista.length, itens: lista };
}

// ---- 4.1 contas_a_pagar_proximas ----
// Em aberto = status "Programado" (não pago). "Pago" (comprovante recebido), "Conciliado" e "Cancelado" saem.
export function filtrarContas(contas, jan) {
  return contas
    .filter(c => c.status === 'Programado' && c.vencimento && c.vencimento <= jan.ate && (jan.incluiu_vencidas || c.vencimento >= jan.de))
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento) || String(a.favorecido).localeCompare(String(b.favorecido)));
}
export function itemConta(c, { hoje, base, categoria }) {
  const obs = [
    texto(c.observacao),
    c.valor_estimado ? 'valor estimado (a guia/boleto ainda não chegou)' : null,
    c.codigo_barras ? `código de barras/linha digitável: ${c.codigo_barras}` : null,
    c.pix_chave ? `chave Pix: ${c.pix_chave}` : null,
  ].filter(Boolean).join(' — ');
  return limpo({
    id: `cp-${c.id}`,
    descricao: texto(c.descricao) || texto(c.favorecido),
    fornecedor: texto(c.favorecido),
    valor: num(c.valor),
    vencimento: c.vencimento,
    status: statusPorData(c.vencimento, hoje),
    categoria,
    obs: obs || null,
    link: base ? `${base}/?aba=contas_pagar` : null,
    atualizado_em: isoRecife(c.updated_at || c.created_at),
  });
}

// ---- 4.2 nfs_nao_inseridas ----
// Mesma definição da tela Emissões: parcela sem nº de NF, que não está paga nem congelada, de contrato não
// arquivado e fora do congelamento. O site só tem NF a emitir para cliente ("emitir"); não há NF de fornecedor.
export function competencia(p, contrato) {
  const base = p.data_original || p.data_vencimento;
  const d = new Date(base + 'T12:00:00Z');
  if (!contrato?.cobranca_mesmo_mes) d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}
export function parcelaCongelada(p) {
  const c = p.contratos;
  if (!c?.congelado) return false;
  if (!c.congelado_desde) return true;
  return competencia(p, c) >= String(c.congelado_desde).slice(0, 7);
}
export function filtrarParcelasSemNF(parcelas, jan) {
  return parcelas
    .filter(p => !texto(p.nf_numero) && !['Paga', 'Congelada'].includes(p.status))
    .filter(p => !p.contratos?.arquivado && !p.contratos?.rascunho && !parcelaCongelada(p))
    .filter(p => p.data_vencimento && p.data_vencimento <= jan.ate && (jan.incluiu_vencidas || p.data_vencimento >= jan.de))
    .sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento) || nomeCliente(a).localeCompare(nomeCliente(b)));
}
const nomeCliente = (p) => p.contratos?.clientes?.apelido || p.contratos?.clientes?.nome || '';
export function itemNF(p, { hoje, base }) {
  const [ano, mes] = competencia(p, p.contratos).split('-');
  return limpo({
    id: `nf-${p.id}`,
    descricao: `NF ${texto(p.contratos?.titulo) || 'serviço'} — competência ${mes}/${ano}`,
    sentido: 'emitir',
    cliente_ou_fornecedor: nomeCliente(p) || 'Cliente sem nome',
    valor: num(p.valor),
    vencimento: p.data_vencimento,
    status: statusPorData(p.data_vencimento, hoje),
    obs: p.aguardando_confirmacao_emissao ? 'aguardando confirmação para emitir' : null,
    link: base ? `${base}/?aba=emissoes` : null,
    atualizado_em: isoRecife(p.updated_at || p.created_at),
  });
}

// ---- 4.3 reembolsos_pendentes ----
// Mesmas fontes da tela Reembolsos: reembolsos de despesas e comissões de prospecção. O site não tem etapa de
// aprovação: "Pendente" = ainda não pago → status "pendente".
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export function itensReembolso({ reembolsos = [], comissoes = [], nomePorId = {}, solicitante, base }) {
  const link = base ? `${base}/?aba=reembolsos` : null;
  const itens = [
    ...reembolsos.filter(r => r.status === 'Pendente').map(r => limpo({
      id: `rb-${r.id}`,
      descricao: texto(r.descricao) || 'Reembolso de despesas',
      solicitante: texto(r.usuario_nome) || 'Desconhecido',
      valor: num(r.valor),
      data_solicitacao: dataRecife(r.created_at),
      status: 'pendente',
      obs: texto(r.observacao),
      link,
      atualizado_em: isoRecife(r.updated_at || r.created_at),
    })),
    ...comissoes.filter(c => (c.prospeccao_status || 'Pendente') === 'Pendente').map(c => limpo({
      id: `rb-pc-${c.id}`,
      descricao: `Comissão de prospecção — ${c.clientes?.apelido || c.clientes?.nome || 'cliente'} (${texto(c.titulo) || 'contrato'})`,
      solicitante: nomePorId[c.prospeccao_usuario_id] || 'Desconhecido',
      valor: num(c.prospeccao_valor),
      data_solicitacao: dataRecife(c.prospeccao_data || c.created_at),
      status: 'pendente',
      obs: texto(c.prospeccao_obs),
      link,
      atualizado_em: isoRecife(c.created_at),
    })),
  ];
  const filtro = normalizar(solicitante);
  return itens
    .filter(i => !filtro || normalizar(i.solicitante).includes(filtro))
    .sort((a, b) => String(a.data_solicitacao).localeCompare(String(b.data_solicitacao)) || a.id.localeCompare(b.id));
}
