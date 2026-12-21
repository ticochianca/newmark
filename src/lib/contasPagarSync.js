// Contas a pagar com o banco: gera as contas das recorrências e concilia com as saídas do extrato do Inter.
// Chamado pela sincronização diária (/api/inter/sync), pela tela de Contas a pagar e pelo Teco.
import { listarExtrato } from '@/lib/inter';
import { normalizarSaida, gerarOcorrencias, conciliar, alteracoesConciliacao } from '@/lib/contasPagar.mjs';
import { estornoDa, centavos } from '@/lib/conciliacaoAgente.mjs';

const MESES_A_FRENTE = 3;
const hojeISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Recife' }); // YYYY-MM-DD
const somaDias = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const fimDoMes = (iso, mesesAFrente) => {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + mesesAFrente + 1, 0));
  return d.toISOString().slice(0, 10);
};

export async function tabelasProntas(sb) {
  const { error } = await sb.from('contas_pagar').select('id').limit(1); // (head: true não devolve o erro de tabela ausente)
  return !error;
}

// Cria as contas dos próximos meses para cada recorrência ativa (sem duplicar)
export async function gerarRecorrencias(sb, { hoje = hojeISO() } = {}) {
  const { data: recs, error } = await sb.from('contas_recorrentes').select('*').eq('ativo', true);
  if (error) throw error;
  if (!recs?.length) return 0;
  const desde = hoje.slice(0, 8) + '01';
  const ate = fimDoMes(hoje, MESES_A_FRENTE);
  const { data: existentes } = await sb.from('contas_pagar').select('recorrencia_id, vencimento')
    .in('recorrencia_id', recs.map(r => r.id)).gte('vencimento', desde);
  const porRec = {};
  (existentes || []).forEach(e => { (porRec[e.recorrencia_id] ||= []).push(e.vencimento); });
  const novas = recs.flatMap(r => gerarOcorrencias(r, { desde, ate, existentes: porRec[r.id] || [] }));
  if (!novas.length) return 0;
  const { error: eI } = await sb.from('contas_pagar').insert(novas);
  if (eI) throw eI;
  return novas.length;
}

// Saídas do extrato ainda sem tratamento (nem ligadas a uma conta, nem ignoradas)
export async function saidasPendentes(sb, { dias = 45, hoje = hojeISO() } = {}) {
  const de = somaDias(hoje, -Math.min(Math.max(dias, 1), 89));
  const transacoes = await listarExtrato({ dataInicio: de, dataFim: hoje, tipoOperacao: 'D' });
  const saidas = transacoes.map(normalizarSaida).filter(s => s.extrato_id && s.valor > 0);
  const ids = saidas.map(s => s.extrato_id);
  if (!ids.length) return [];
  const [{ data: ligadas }, { data: ignoradas }] = await Promise.all([
    sb.from('contas_pagar').select('extrato_id').in('extrato_id', ids),
    sb.from('extrato_saidas_ignoradas').select('extrato_id').in('extrato_id', ids),
  ]);
  const tratadas = new Set([...(ligadas || []), ...(ignoradas || [])].map(x => x.extrato_id));
  return saidas.filter(s => !tratadas.has(s.extrato_id));
}

// Gera recorrências, concilia o que for seguro e devolve o que precisa de decisão.
export async function conciliarContasPagar(sb, { dias = 45, simular = false } = {}) {
  if (!(await tabelasProntas(sb))) return { indisponivel: 'rode migration_contas_pagar.sql' };
  const geradas = simular ? 0 : await gerarRecorrencias(sb);
  const saidas = await saidasPendentes(sb, { dias });
  const { data: contas, error } = await sb.from('contas_pagar').select('*').in('status', ['Programado', 'Pago']).is('extrato_id', null);
  if (error) throw error;

  const r = conciliar({ saidas, contas: contas || [] });
  let conciliadas = 0;
  if (!simular) {
    for (const { conta, saida } of r.automaticos) {
      const { data } = await sb.from('contas_pagar').update(alteracoesConciliacao(conta, saida, 'automatico'))
        .eq('id', conta.id).is('extrato_id', null).select('id');
      if (data?.length) conciliadas++;
    }
  }
  return {
    recorrencias_geradas: geradas,
    conciliadas_automaticamente: simular ? r.automaticos.length : conciliadas,
    conciliadas: r.automaticos.map(({ conta, saida }) => ({ conta_id: conta.id, favorecido: conta.favorecido, valor: saida.valor, data: saida.data })),
    precisa_de_atencao: r.ambiguos.map(({ saida, candidatos }) => ({
      saida,
      candidatos: candidatos.map(c => ({ id: c.id, favorecido: c.favorecido, descricao: c.descricao, valor: Number(c.valor), vencimento: c.vencimento, status: c.status })),
    })),
    sem_programacao: r.sem_programacao,
  };
}

// Busca uma saída no extrato do Inter pelo id e pela data (nunca confia em valores vindos do navegador)
export async function buscarSaida({ extrato_id, data }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) return null;
  const transacoes = await listarExtrato({ dataInicio: data, dataFim: data, tipoOperacao: 'D' });
  const t = transacoes.find(x => x.idTransacao === extrato_id);
  return t ? normalizarSaida(t) : null;
}

// Liga manualmente uma conta a uma saída do extrato
// observacao: undefined mantém a da conta; texto (ou '') substitui. extra: outras colunas gravadas na mesma atualização
export async function vincularManual(sb, { conta_id, extrato_id, data, observacao }, extra = {}) {
  const saida = await buscarSaida({ extrato_id, data });
  if (!saida) return { erro: 'saída não encontrada no extrato do Inter nessa data', status: 404 };
  const { data: conta } = await sb.from('contas_pagar').select('*').eq('id', conta_id).maybeSingle();
  if (!conta) return { erro: 'conta não encontrada', status: 404 };
  if (conta.extrato_id) return { erro: 'essa conta já está conciliada com outra saída', status: 409 };
  const obs = observacao === undefined ? {} : { observacao: String(observacao).trim() || null };
  const { data: up, error } = await sb.from('contas_pagar').update({ ...alteracoesConciliacao(conta, saida, 'manual'), ...obs, ...extra })
    .eq('id', conta.id).is('extrato_id', null).select('id');
  if (error) return { erro: error.message.includes('duplicate') ? 'essa saída já foi usada em outra conta' : error.message, status: 409 };
  if (!up?.length) return { erro: 'a conta mudou durante o pedido; recarregue', status: 409 };
  return { ok: true, saida, conta };
}

export { hojeISO, somaDias };

// Plano de contas ativo, ordenado; null se migration_plano_contas.sql ainda não rodou
export async function carregarPlano(sb) {
  const { data, error } = await sb.from('plano_contas').select('id, grupo, nome, ordem').eq('ativo', true).order('ordem').order('nome');
  return error ? null : data;
}

// Histórico (favorecido → categoria) para sugerir a categoria de uma conta nova
export async function historicoCategorias(sb) {
  const { data, error } = await sb.from('contas_pagar').select('favorecido, favorecido_doc, categoria_id, vencimento')
    .not('categoria_id', 'is', null).neq('status', 'Cancelado').order('vencimento', { ascending: false }).limit(1000);
  return error ? [] : data;
}

// Rateios por conta: { conta_id: [{categoria_id, valor, descricao}] }; null se migration_rateio_contas.sql não rodou
export async function carregarRateios(sb, contaIds) {
  if (!contaIds?.length) {
    const { error } = await sb.from('contas_pagar_rateio').select('id').limit(1);
    return error ? null : {};
  }
  const { data, error } = await sb.from('contas_pagar_rateio').select('conta_id, categoria_id, valor, descricao').in('conta_id', contaIds);
  if (error) return null;
  const mapa = {};
  data.forEach(r => (mapa[r.conta_id] ||= []).push({ ...r, valor: Number(r.valor) }));
  return mapa;
}

// Substitui o rateio da conta (itens já validados). Com rateio, a conta fica sem categoria única.
export async function salvarRateio(sb, contaId, itens) {
  const { error: eD } = await sb.from('contas_pagar_rateio').delete().eq('conta_id', contaId);
  if (eD) throw eD;
  if (!itens.length) return;
  const { error } = await sb.from('contas_pagar_rateio').insert(itens.map(i => ({ ...i, conta_id: contaId })));
  if (error) throw error;
  await sb.from('contas_pagar').update({ categoria_id: null, updated_at: new Date().toISOString() }).eq('id', contaId);
}

// Pagamentos já conciliados que foram estornados/devolvidos depois: marca a conta para revisão e registra na auditoria.
// transacoes: extrato cru (D e C). Devolve quantas contas foram sinalizadas agora. Tolera migration ainda não rodada.
// Grava a devolução nas contas desses Pix (e tira a revisão "estornada: devolucao_pix" que a versão anterior punha).
// Tolera a coluna ainda não criada (migration_pix_devolvido.sql).
export async function aplicarDevolucoes(sb, saidas, executadoPor = 'sincronizacao-diaria') {
  const { data: contas, error } = await sb.from('contas_pagar').select('*').in('extrato_id', saidas.map(s => s.extrato_id));
  if (error || !contas?.length || !('valor_devolvido' in contas[0])) return 0;
  let n = 0;
  for (const c of contas) {
    const s = saidas.find(x => x.extrato_id === c.extrato_id);
    if (Number(c.valor_devolvido) === s.devolvido && c.devolucao_id === s.devolucao_id) continue;
    const campos = { valor_devolvido: s.devolvido, devolvido_em: s.devolvido_em, devolucao_id: s.devolucao_id, updated_at: new Date().toISOString() };
    if (/^estornada: devolucao_pix/.test(c.revisao_conciliacao || '')) Object.assign(campos, { revisao_conciliacao: null, revisao_conciliacao_em: null });
    const { error: e } = await sb.from('contas_pagar').update(campos).eq('id', c.id);
    if (e) continue;
    n++;
    await sb.from('contas_pagar_conciliacao_log').insert({
      conta_id: c.id, extrato_id: c.extrato_id, acao: 'pix_devolvido', motivo: `Pix devolvido: R$ ${s.devolvido.toFixed(2)} em ${s.devolvido_em || '?'}`, executado_por: executadoPor, evidencia: { devolucao_id: s.devolucao_id, valor: s.devolvido }, estado_anterior: c,
    });
  }
  return n;
}

export async function sinalizarEstornos(sb, transacoes, executadoPor = 'sincronizacao-diaria') {
  const saidas = transacoes.filter(t => t.tipoOperacao !== 'C').map(normalizarSaida).filter(s => s.extrato_id);
  const creditos = transacoes.filter(t => t.tipoOperacao === 'C');
  // Pix devolvido: o extrato liga a devolução ao Pix de saída — anula a conta (valor_devolvido), sem pedir revisão
  const devolvidas = saidas.filter(s => s.devolvido > 0);
  if (devolvidas.length) await aplicarDevolucoes(sb, devolvidas, executadoPor);
  const estornos = new Map(saidas.filter(s => !(s.devolvido > 0)).map(s => [s.extrato_id, estornoDa(s, creditos)]).filter(([, e]) => e));
  if (!estornos.size) return 0;
  const { data: contas, error } = await sb.from('contas_pagar').select('*')
    .in('extrato_id', [...estornos.keys()]).eq('status', 'Conciliado').is('revisao_conciliacao', null);
  if (error || !contas?.length) return 0;
  let n = 0;
  for (const c of contas) {
    const est = estornos.get(c.extrato_id);
    const motivo = `estornada: ${est.evidencia} (R$ ${(est.valor_centavos / 100).toFixed(2)} de R$ ${(centavos(c.valor_pago) / 100).toFixed(2)}) — revisar em Extrato`;
    const { data } = await sb.from('contas_pagar').update({ revisao_conciliacao: motivo, revisao_conciliacao_em: new Date().toISOString() })
      .eq('id', c.id).is('revisao_conciliacao', null).select('id');
    if (!data?.length) continue;
    n++;
    await sb.from('contas_pagar_conciliacao_log').insert({
      conta_id: c.id, extrato_id: c.extrato_id, acao: 'estorno_sinalizado', motivo, executado_por: executadoPor, evidencia: est, estado_anterior: c,
    });
  }
  return n;
}
