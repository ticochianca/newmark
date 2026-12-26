// Contas recorrentes mês a mês para o Teco — o mesmo mapa da tela "Contas recorrentes" (só o Thiago, no privado).
//
//   GET  /api/agente/recorrentes[?de=YYYY-MM&meses=6]
//        → { hoje, meses, pendencias: [...], recorrentes: [{ id, favorecido, descricao, categoria, valor, dia_vencimento,
//            valor_variavel, meses: { 'YYYY-MM': { estado, valor, data?, vencimento?, conta_id?, pago_junto_com? } } }], pausadas }
//        estado: pago | incluido (pago junto com outro lançamento) | a_vencer | vencida | sem_conta | previsto |
//                cancelada (sem pagamento confirmado) | fora (antes de começar / depois de terminar)
//        pendencias = vencida (programada e não paga) e sem_conta (já devia ter vencido e nada lançado)
//   GET  /api/agente/recorrentes?candidatos=1&recorrencia_id=…&mes=YYYY-MM[&q=texto]
//        → lançamentos pagos onde esse mês pode ter sido incluído ("pago junto")
//
//   POST /api/agente/recorrentes — só com o "ok" do Thiago (confirmado_por obrigatório)
//        { acao: "sem_pagamento", recorrencia_id, mes, motivo?, confirmado_por }
//        { acao: "pago_junto", recorrencia_id, mes, conta_id, confirmado_por }   ← conta_id: o lançamento onde foi pago
//        { acao: "valor", recorrencia_id, mes, valor, padrao?: true, confirmado_por } ← padrao: vale daqui em diante
//        { acao: "desfazer", recorrencia_id, mes, confirmado_por }               ← desfaz sem_pagamento / pago_junto
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, lerValor } from '@/lib/agenteApi';
import { carregarMapa, linhasDoMapa } from '@/lib/recorrentesDados';
import { candidatosPagoJunto, rotuloMes } from '@/lib/recorrentesMapa.mjs';
import { salvarValorMes, dispensarMes, vincularPagoJunto, desfazerMes, descLancamento, ESTADOS_ABERTOS, ESTADOS_DESFAZIVEIS } from '@/lib/recorrentesAcoes';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

const celulaJson = (c) => {
  if (c.estado === 'fora') return { estado: 'fora' };
  return {
    estado: c.estado, valor: c.valor,
    ...(c.data ? { data: c.data } : {}), ...(c.vencimento ? { vencimento: c.vencimento } : {}),
    ...(c.estimado ? { estimado: true } : {}), ...(c.conta ? { conta_id: c.conta.id } : {}),
    ...(c.estado === 'incluido' ? { pago_junto_com: descLancamento(c.em) } : {}),
    ...(c.estado === 'cancelada' && c.conta?.observacao ? { observacao: c.conta.observacao } : {}),
  };
};
const lancJson = (c) => ({ conta_id: c.id, favorecido: c.favorecido, descricao: c.descricao, valor: Number(c.valor_pago ?? c.valor), data: c.data_pagamento || c.vencimento });

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'admin');
  if (fora) return fora;
  const sp = new URL(request.url).searchParams;
  try {
    if (sp.get('candidatos')) {
      const mes = sp.get('mes');
      if (!/^\d{4}-\d{2}$/.test(mes || '') || !sp.get('recorrencia_id')) return Response.json({ error: 'Informe recorrencia_id e mes (YYYY-MM).' }, { status: 400 });
      const { recorrentes, contas, rateios } = await carregarMapa(supabaseAdmin, { de: mes, meses: 1 });
      const rec = recorrentes.find(r => r.id === sp.get('recorrencia_id'));
      if (!rec) return Response.json({ error: 'Recorrente não encontrada.' }, { status: 404 });
      return Response.json({ recorrencia_id: rec.id, favorecido: rec.favorecido, mes, candidatos: candidatosPagoJunto(rec, mes, contas, { rateios, busca: sp.get('q') || '' }).map(lancJson) });
    }
    const { mapa, hoje } = await carregarMapa(supabaseAdmin, { de: sp.get('de'), meses: sp.get('meses') });
    return Response.json({
      hoje,
      meses: mapa.meses,
      pendencias: mapa.alertas.map(a => ({ recorrencia_id: a.rec.id, favorecido: a.rec.favorecido, descricao: a.rec.descricao, mes: a.mes, mes_nome: rotuloMes(a.mes), ...celulaJson(a) })),
      recorrentes: linhasDoMapa(mapa).map(l => ({
        id: l.rec.id, favorecido: l.rec.favorecido, descricao: l.rec.descricao, categoria: `${l.grupo} > ${l.sub}`,
        valor: Number(l.rec.valor), dia_vencimento: l.rec.dia_vencimento, valor_variavel: !!l.rec.valor_variavel,
        meses: Object.fromEntries(Object.entries(l.celulas).map(([m, c]) => [m, celulaJson(c)])),
      })),
      totais_por_mes: mapa.totais,
      pausadas: mapa.pausadas.map(r => ({ id: r.id, favorecido: r.favorecido, descricao: r.descricao, valor: Number(r.valor) })),
    });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  let b;
  try { b = await request.json(); } catch { return Response.json({ error: 'JSON inválido' }, { status: 400 }); }
  const confirmado = String(b.confirmado_por || '').trim();
  if (!confirmado) return Response.json({ error: 'confirmado_por é obrigatório (só o Thiago confirma)' }, { status: 400 });
  if (!['sem_pagamento', 'pago_junto', 'valor', 'desfazer'].includes(b.acao)) return Response.json({ error: 'acao deve ser sem_pagamento, pago_junto, valor ou desfazer' }, { status: 400 });
  if (!b.recorrencia_id || !/^\d{4}-\d{2}$/.test(b.mes || '')) return Response.json({ error: 'Informe recorrencia_id e mes (YYYY-MM).' }, { status: 400 });

  try {
    const { mapa, contas } = await carregarMapa(supabaseAdmin, { de: b.mes, meses: 1 });
    const linha = linhasDoMapa(mapa).find(l => l.rec.id === b.recorrencia_id);
    if (!linha) return Response.json({ error: 'Recorrente não encontrada (ou pausada).' }, { status: 404 });
    const rec = linha.rec, cel = linha.celulas[b.mes], mes = b.mes;
    const nota = `pelo Teco (confirmado por ${confirmado})`;
    const situacao = () => ({ recorrencia_id: rec.id, favorecido: rec.favorecido, mes, mes_nome: rotuloMes(mes) });

    let erro;
    if (b.acao === 'desfazer') {
      if (!ESTADOS_DESFAZIVEIS.includes(cel.estado)) return Response.json({ error: `Nada para desfazer: o mês está "${cel.estado}".` }, { status: 409 });
      erro = await desfazerMes(supabaseAdmin, { cel });
    } else {
      if (!ESTADOS_ABERTOS.includes(cel.estado)) {
        return Response.json({ error: `O mês está "${cel.estado}" — só dá para mudar um mês em aberto (a vencer, previsto, vencido ou sem lançamento).`, ...celulaJson(cel) }, { status: 409 });
      }
      if (b.acao === 'sem_pagamento') erro = await dispensarMes(supabaseAdmin, { rec, mes, cel, motivo: b.motivo || '', nota });
      if (b.acao === 'pago_junto') {
        const alvo = contas.find(c => c.id === b.conta_id);
        if (!alvo || !['Pago', 'Conciliado'].includes(alvo.status)) return Response.json({ error: 'conta_id precisa ser um lançamento pago (veja GET ?candidatos=1).' }, { status: 400 });
        erro = await vincularPagoJunto(supabaseAdmin, { rec, cel, alvo, nota });
      }
      if (b.acao === 'valor') {
        const valor = lerValor(b.valor);
        if (!(valor > 0)) return Response.json({ error: 'valor inválido' }, { status: 400 });
        erro = await salvarValorMes(supabaseAdmin, { rec, mes, cel, valor, padrao: !!b.padrao, nota });
        if (!erro) return Response.json({ ok: true, ...situacao(), valor, padrao: !!b.padrao, valor_anterior: cel.valor });
      }
    }
    if (erro) return Response.json({ error: erro.message }, { status: 500 });
    return Response.json({ ok: true, acao: b.acao, ...situacao() });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
