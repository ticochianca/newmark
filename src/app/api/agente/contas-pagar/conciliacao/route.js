// Conciliação de contas a pagar com saídas JÁ LIQUIDADAS no extrato do Banco Inter, pela API de agente (Teco).
// Só registra um pagamento que já aconteceu: nunca inicia, autoriza ou agenda pagamento.
// Acesso: Authorization: Bearer <OPENCLAW_API_KEY> (a chave do Teco). Com OPENCLAW_CONCILIACAO_API_KEY configurada,
// só ela vale aqui e a chave geral recebe 403.
// Não expõe o extrato: só devolve as transações que correspondem a alguma conta a pagar da Newmark.
// Regras em src/lib/conciliacaoAgente.mjs; documentação em docs/api-agente-conciliacao.md.
//
//   GET  /api/agente/contas-pagar/conciliacao[?conta_id=][&de=YYYY-MM-DD&ate=YYYY-MM-DD][&situacao=][&pagina=1&por_pagina=50]
//   POST /api/agente/contas-pagar/conciliacao  { conta_id, transacao_id, observacao? }   (header opcional X-Executado-Por)
//        observacao é acrescentada às observações da conta (também num pedido repetido); não muda a regra da baixa
//        confirmavel → baixa (201). muito_provavel → NÃO dá baixa: grava a sugestão na conta para o Thiago confirmar ou
//        recusar em Contas a pagar (202 "sugerida"; repetido → 200 "ja_sugerida")
import { supabaseAdmin, verificarChaveConciliacao } from '@/lib/agenteApi';
import { listarExtrato } from '@/lib/inter';
import { normalizarSaida, novaObservacao } from '@/lib/contasPagar.mjs';
import { avaliarConciliacao, planejarBaixa, paginar, centavos, meioPagamento, MOTIVOS, SITUACOES } from '@/lib/conciliacaoAgente.mjs';

const JANELA_MAX = 89; // limite do extrato do Inter por consulta
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Recife' });
const somaDias = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const diasEntre = (a, b) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000);
const quem = (request) => {
  const h = String(request.headers.get('x-executado-por') || '').replace(/[^\p{L}\p{N} .@:_-]/gu, '').trim().slice(0, 80);
  return `agente:conciliacao${h ? ` (${h})` : ''}`;
};
const comTexto = (item) => ({ ...item, motivo_texto: MOTIVOS[item.motivo] || item.motivo });
const indisponivel = (msg) => Response.json({ error: msg }, { status: 503 });

// Consulta o extrato e marca a hora da consulta (é ao vivo no Inter; não há cópia local)
async function extrato(de, ate) {
  const transacoes = await listarExtrato({ dataInicio: de, dataFim: ate });
  const ultima = transacoes.map(t => t.dataInclusao || t.dataTransacao).filter(Boolean).sort().pop() || null;
  return { transacoes, meta: { extrato_atualizado_em: new Date().toISOString(), fonte: 'Banco Inter (consulta ao vivo)', ultima_movimentacao_em: ultima } };
}

// Contas necessárias para avaliar: TODAS as em aberto (a unicidade é contra todas) + as já ligadas às saídas do período
async function carregarContas(transacoes, extras = []) {
  const idsSaida = transacoes.filter(t => t.tipoOperacao !== 'C').map(t => t.idTransacao);
  const [abertas, ligadas, ignoradas] = await Promise.all([
    supabaseAdmin.from('contas_pagar').select('*').in('status', ['Programado', 'Pago']).is('extrato_id', null),
    idsSaida.length ? supabaseAdmin.from('contas_pagar').select('*').in('extrato_id', idsSaida) : { data: [] },
    idsSaida.length ? supabaseAdmin.from('extrato_saidas_ignoradas').select('extrato_id').in('extrato_id', idsSaida) : { data: [] },
  ]);
  if (abertas.error) throw new Error(abertas.error.message);
  const porId = new Map([...(abertas.data || []), ...(ligadas.data || []), ...extras].map(c => [c.id, c]));
  return { contas: [...porId.values()], ignoradas: (ignoradas.data || []).map(x => x.extrato_id) };
}

export async function GET(request) {
  const negado = verificarChaveConciliacao(request);
  if (negado) return negado;
  const sp = new URL(request.url).searchParams;
  const ate = sp.get('ate') || hoje();
  const de = sp.get('de') || somaDias(ate, -30);
  const contaId = sp.get('conta_id');
  const situacao = sp.get('situacao');
  const pagina = Math.max(1, Number.parseInt(sp.get('pagina') || '1', 10) || 1);
  const porPagina = Math.min(200, Math.max(1, Number.parseInt(sp.get('por_pagina') || '50', 10) || 50));
  if (!dataValida(de) || !dataValida(ate) || de > ate) return Response.json({ error: 'de/ate devem ser YYYY-MM-DD, com de ≤ ate' }, { status: 400 });
  if (diasEntre(ate, de) > JANELA_MAX - 1) return Response.json({ error: `período máximo de ${JANELA_MAX} dias (limite do extrato do Inter)` }, { status: 400 });
  if (contaId && !UUID.test(contaId)) return Response.json({ error: 'conta_id inválido' }, { status: 400 });
  if (situacao && !SITUACOES.includes(situacao)) return Response.json({ error: `situacao deve ser uma de: ${SITUACOES.join(', ')}` }, { status: 400 });

  try {
    // Busca até hoje (se couber na janela) para enxergar estornos posteriores às saídas do período
    const fimBusca = diasEntre(hoje(), de) <= JANELA_MAX - 1 && hoje() > ate ? hoje() : ate;
    const { transacoes, meta } = await extrato(de, fimBusca);
    const doPeriodo = new Set(transacoes.filter(t => {
      const d = normalizarSaida(t).data;
      return t.tipoOperacao !== 'C' && d >= de && d <= ate;
    }).map(t => t.idTransacao));
    // Fora do período só entram os créditos (para detectar estorno); saídas fora dele não são avaliadas
    const usadas = transacoes.filter(t => t.tipoOperacao === 'C' || doPeriodo.has(t.idTransacao));
    const { contas, ignoradas } = await carregarContas(usadas);

    // Contas do período: em aberto com vencimento/pagamento perto do período, ou conciliadas com saída do período
    const relevante = (c) => (contaId ? c.id === contaId
      : c.extrato_id ? doPeriodo.has(c.extrato_id)
        : (c.vencimento >= somaDias(de, -10) && c.vencimento <= somaDias(ate, 15))
          || (c.status === 'Pago' && c.data_pagamento && c.data_pagamento >= somaDias(de, -3) && c.data_pagamento <= somaDias(ate, 3)));
    let extras = [];
    if (contaId && !contas.some(c => c.id === contaId)) {
      const { data } = await supabaseAdmin.from('contas_pagar').select('*').eq('id', contaId).maybeSingle();
      if (!data) return Response.json({ error: 'conta não encontrada' }, { status: 404 });
      extras = [data];
    }
    const avaliadas = avaliarConciliacao({ contas: [...contas, ...extras], transacoes: usadas, ignoradas })
      .filter(i => relevante([...contas, ...extras].find(c => c.id === i.conta_id)))
      .filter(i => !situacao || i.situacao === situacao)
      .map(comTexto);
    const resumo = Object.fromEntries(SITUACOES.map(s => [s, avaliadas.filter(i => i.situacao === s).length]));
    return Response.json({ ...meta, periodo: { de, ate }, resumo, ...paginar(avaliadas, { pagina, porPagina }) });
  } catch (e) {
    if (/contas_pagar/.test(e.message)) return indisponivel('contas a pagar ainda não está ativo (falta rodar migration_contas_pagar.sql)');
    return Response.json({ error: 'não consegui consultar o extrato do Inter: ' + e.message }, { status: 502 });
  }
}

// Resposta com a conciliação gravada na conta
const conciliacaoDa = (c) => ({
  conta_id: c.id, transacao_id: c.extrato_id, data_liquidacao: c.extrato_data, valor_centavos: centavos(c.valor_pago),
  status: c.status, metodo: c.metodo_conciliacao, conciliado_em: c.conciliado_em, revisao: c.revisao_conciliacao || null,
  observacao: c.observacao || null,
});

// Acrescenta a observação (se veio) e devolve a conta atualizada
async function anotar(conta, obs) {
  if (!obs || !conta) return conta;
  const observacao = novaObservacao(conta.observacao, obs, { acrescentar: true });
  if (observacao === conta.observacao) return conta;
  const { data } = await supabaseAdmin.from('contas_pagar').update({ observacao, updated_at: new Date().toISOString() }).eq('id', conta.id).select('*').single();
  return data || conta;
}

async function registrar(linha) {
  try { await supabaseAdmin.from('contas_pagar_conciliacao_log').insert(linha); } catch { /* auditoria de recusa é melhor-esforço */ }
}

export async function POST(request) {
  const negado = verificarChaveConciliacao(request);
  if (negado) return negado;
  const b = await request.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) return Response.json({ error: 'corpo JSON inválido' }, { status: 400 });
  const extras = Object.keys(b).filter(k => !['conta_id', 'transacao_id', 'observacao'].includes(k));
  if (extras.length) return Response.json({ error: `envie apenas conta_id, transacao_id e (opcional) observacao (recebi também: ${extras.join(', ')}); data e valor vêm do extrato` }, { status: 400 });
  const obs = String(b.observacao ?? '').trim();
  if (b.observacao != null && typeof b.observacao !== 'string') return Response.json({ error: 'observacao deve ser texto' }, { status: 400 });
  const contaId = String(b.conta_id || ''), transacaoId = String(b.transacao_id || '').trim();
  if (!UUID.test(contaId) || !transacaoId || transacaoId.length > 120) return Response.json({ error: 'conta_id (uuid) e transacao_id são obrigatórios' }, { status: 400 });
  const executadoPor = quem(request);

  const { data: conta, error: eC } = await supabaseAdmin.from('contas_pagar').select('*').eq('id', contaId).maybeSingle();
  if (eC) return indisponivel('contas a pagar ainda não está ativo (falta rodar migration_contas_pagar.sql)');

  // Antes de consultar o banco: pedido repetido ou conflito óbvio (idempotência)
  const { data: dono } = await supabaseAdmin.from('contas_pagar').select('id').eq('extrato_id', transacaoId).maybeSingle();
  const previo = planejarBaixa({ conta, transacaoId, vinculoDaTransacao: dono?.id || null, avaliacao: { situacao: 'confirmavel', transacao_id: transacaoId } });
  if (previo.acao === 'ja_conciliada') return Response.json({ resultado: 'ja_conciliada', conciliacao: conciliacaoDa(await anotar(conta, obs)) });
  if (previo.acao === 'conflito') {
    await registrar({ conta_id: conta.id, extrato_id: transacaoId, acao: 'conflito', motivo: previo.motivo, executado_por: executadoPor, estado_anterior: conta });
    return Response.json({ resultado: 'conflito', error: previo.motivo }, { status: 409 });
  }
  if (previo.acao === 'recusar') {
    const texto = MOTIVOS[previo.motivo] || previo.motivo;
    return Response.json({ resultado: 'recusada', ...(previo.situacao ? { situacao: previo.situacao, motivo: previo.motivo, motivo_texto: texto } : {}), error: texto }, { status: previo.status });
  }

  // Revalida com o extrato inteiro da janela máxima até hoje: acha a saída (mesmo paga adiantada), confere que ela
  // não serve para outra conta e enxerga estornos posteriores
  const fim = hoje();
  const inicio = somaDias(fim, -(JANELA_MAX - 1));

  try {
    const { transacoes, meta } = await extrato(inicio, fim);
    const t = transacoes.find(x => x.idTransacao === transacaoId);
    if (!t || t.tipoOperacao === 'C') {
      return Response.json({ resultado: 'recusada', error: `transação não encontrada entre as saídas do extrato de ${inicio} a ${fim}`, ...meta }, { status: 404 });
    }
    const { contas, ignoradas } = await carregarContas(transacoes, [conta]);
    const avaliacao = avaliarConciliacao({ contas, transacoes, ignoradas }).find(i => i.conta_id === conta.id);
    const plano = planejarBaixa({ conta, transacaoId, ignorada: ignoradas.includes(transacaoId), avaliacao });
    const saida = normalizarSaida(t);
    const evidencia = {
      regra: avaliacao?.motivo, transacao_id: transacaoId, data_liquidacao: saida.data, valor_centavos: centavos(saida.valor),
      meio_pagamento: meioPagamento(saida.tipo), codigo_barras: saida.codigo_barras || null, pix_e2e: saida.e2e || null, pix_txid: saida.txid || null,
      extrato_consultado_em: meta.extrato_atualizado_em, ...(obs ? { observacao: obs } : {}),
    };

    if (plano.acao === 'sugerir' || plano.acao === 'ja_sugerida') {
      const sugestao = plano.acao === 'ja_sugerida' ? conta.sugestao_conciliacao : {
        transacao_id: transacaoId, data_liquidacao: saida.data, valor_centavos: centavos(saida.valor), meio_pagamento: meioPagamento(saida.tipo),
        descricao: [saida.titulo, saida.favorecido].filter(Boolean).join(' — ').slice(0, 300), motivo: avaliacao.motivo,
        motivo_texto: MOTIVOS[avaliacao.motivo] || avaliacao.motivo, ...(avaliacao.coincidencias ? { coincidencias: avaliacao.coincidencias } : {}),
        sugerida_por: executadoPor, sugerida_em: new Date().toISOString(), ...(obs ? { observacao: obs } : {}),
      };
      if (plano.acao === 'sugerir') {
        const { data: up, error } = await supabaseAdmin.from('contas_pagar').update({ sugestao_conciliacao: sugestao, updated_at: new Date().toISOString() })
          .eq('id', conta.id).is('extrato_id', null).select('id');
        if (error) {
          if (/sugestao_conciliacao/.test(error.message)) return indisponivel('sugestões de conciliação ainda não estão ativas (falta rodar migration_sugestao_conciliacao.sql)');
          return Response.json({ error: error.message }, { status: 500 });
        }
        if (!up?.length) return Response.json({ resultado: 'conflito', error: 'a conta mudou durante o pedido; consulte de novo' }, { status: 409 });
        await registrar({ conta_id: conta.id, extrato_id: transacaoId, acao: 'sugerida', motivo: avaliacao.motivo, executado_por: executadoPor, evidencia, estado_anterior: conta });
      }
      return Response.json({
        resultado: plano.acao === 'sugerir' ? 'sugerida' : 'ja_sugerida', situacao: 'muito_provavel', sugestao,
        aviso: 'não houve baixa: ficou destacado como "Muito provável" em Contas a pagar para o Thiago confirmar ou recusar', ...meta,
      }, { status: plano.acao === 'sugerir' ? 202 : 200 });
    }

    if (plano.acao === 'conflito') {
      await registrar({ conta_id: conta.id, extrato_id: transacaoId, acao: 'conflito', motivo: plano.motivo, executado_por: executadoPor, evidencia, estado_anterior: conta });
      return Response.json({ resultado: 'conflito', error: plano.motivo }, { status: 409 });
    }
    if (plano.acao === 'recusar') {
      await registrar({ conta_id: conta.id, extrato_id: transacaoId, acao: 'recusada', motivo: plano.motivo, executado_por: executadoPor, evidencia, estado_anterior: conta });
      return Response.json({
        resultado: 'recusada', situacao: plano.situacao || null, motivo: plano.motivo, motivo_texto: MOTIVOS[plano.motivo] || plano.motivo,
        error: 'não é uma correspondência segura para baixa automática; deixe para revisão em Extrato → Tratar', ...meta,
      }, { status: plano.status });
    }

    // Grava: trava a conta, revalida, vincula e marca como paga com data e valor do extrato — numa transação só
    const { data: r, error } = await supabaseAdmin.rpc('conciliar_conta_agente', {
      p_conta_id: conta.id, p_extrato_id: transacaoId, p_data: saida.data, p_valor: saida.valor,
      p_descricao: [saida.titulo, saida.favorecido].filter(Boolean).join(' — '), p_evidencia: evidencia, p_executado_por: executadoPor,
    });
    if (error) {
      if (/conciliar_conta_agente|function/i.test(error.message)) return indisponivel('conciliação pelo agente ainda não está ativa (falta rodar migration_conciliacao_agente.sql)');
      return Response.json({ error: error.message }, { status: 500 });
    }
    const { data: gravada } = await supabaseAdmin.from('contas_pagar').select('*').eq('id', conta.id).single();
    let depois = ['conciliada', 'ja_conciliada'].includes(r?.resultado) ? await anotar(gravada, obs) : gravada;
    if (r?.resultado === 'conciliada' && depois?.sugestao_conciliacao) { // sugestão antiga perde o sentido
      const { data: limpa } = await supabaseAdmin.from('contas_pagar').update({ sugestao_conciliacao: null }).eq('id', conta.id).select('*').single();
      depois = limpa || depois;
    }
    if (r?.resultado === 'conciliada') return Response.json({ resultado: 'conciliada', conciliacao: conciliacaoDa(depois), evidencia, ...meta }, { status: 201 });
    if (r?.resultado === 'ja_conciliada') return Response.json({ resultado: 'ja_conciliada', conciliacao: conciliacaoDa(depois) });
    if (r?.resultado === 'conflito') return Response.json({ resultado: 'conflito', error: r.motivo }, { status: 409 });
    return Response.json({ resultado: r?.resultado || 'recusada', error: r?.motivo || 'não foi possível conciliar' }, { status: 409 });
  } catch (e) {
    return Response.json({ error: 'não consegui consultar o extrato do Inter: ' + e.message }, { status: 502 });
  }
}
