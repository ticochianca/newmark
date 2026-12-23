// DRE para o Teco (só o Thiago, no privado) — a mesma conta da tela DRE.
//
//   GET /api/agente/dre[?de=YYYY-MM&ate=YYYY-MM][&regime=caixa|competencia][&agrupar=mes|trimestre|semestre|ano]
//     [&desconsiderar=Grupo|Grupo>Sub,…] (tira categorias do resultado; o saldo bancário continua com tudo)
//        [&projecao=1&receitas=futuras|com_atrasadas|nenhuma&despesas=futuras|com_vencidas|nenhuma&recorrentes=1|0]
//        [&detalhe=grupos|subs]
//       padrão: últimos 12 meses, caixa, por mês, sem projeção, com os grupos (categorias) de cada seção.
//       → { periodos: [{ periodo, nome, receitas, despesas, resultado, margem_pct, distribuicao, resultado_apos_distribuicao,
//             saldo_fim: { valor, tipo: real|hoje|projetado } | null, previsto?: { receitas, despesas } }], total, linhas }
//   GET /api/agente/dre?abrir=<Grupo>[|<Sub>]&secao=receita|despesa|distribuicao&periodo=YYYY-MM (+ os mesmos filtros)
//       → lançamentos de uma célula (ex.: abrir=Pessoal|Remuneração&secao=despesa&periodo=2026-12)
import { supabaseAdmin, verificarChave } from '@/lib/agenteApi';
import { carregarDadosDre } from '@/lib/dreDados';
import { lancamentosDre, montarDre, listarPeriodos, rotuloPeriodo, lancamentosDaCelula, fimPeriodo, saldosPorPeriodo, separarDesconsiderados, periodoDe } from '@/lib/dre.mjs';
import { saldosNoFimDe } from '@/lib/saldoBanco';
import { hojeBrasil } from '@/lib/saldo.mjs';

export const maxDuration = 60;

const somaMes = (mes, n) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };
const um = (v, ok, padrao) => (ok.includes(v) ? v : padrao);

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const sp = new URL(request.url).searchParams;
  const hoje = hojeBrasil();
  const mesHoje = hoje.slice(0, 7);
  const de = /^\d{4}-\d{2}$/.test(sp.get('de') || '') ? sp.get('de') : somaMes(mesHoje, -11);
  const ate = /^\d{4}-\d{2}$/.test(sp.get('ate') || '') ? sp.get('ate') : mesHoje;
  if (de > ate) return Response.json({ error: '"de" é depois de "ate".' }, { status: 400 });
  const regime = um(sp.get('regime'), ['caixa', 'competencia'], 'caixa');
  const agrupar = um(sp.get('agrupar'), ['mes', 'trimestre', 'semestre', 'ano'], 'mes');
  const projecao = ['1', 'true', 'sim'].includes(sp.get('projecao')) ? {
    hoje, ate,
    receitas: um(sp.get('receitas'), ['futuras', 'com_atrasadas', 'nenhuma'], 'futuras'),
    despesas: um(sp.get('despesas'), ['futuras', 'com_vencidas', 'nenhuma'], 'futuras'),
    recorrentes: sp.get('recorrentes') !== '0',
    distribuicao: sp.get('distribuicao') !== '0',
  } : null;

  let dados;
  try { dados = await carregarDadosDre(supabaseAdmin); } catch (e) { return Response.json({ error: e.message }, { status: 500 }); }
  const lancamentosTodos = lancamentosDre({ ...dados, regime, projecao });
  const periodos = listarPeriodos(de, ate, agrupar);
  // desconsiderar: "Pessoal" (categoria inteira) ou "Pessoal > Rescisão" / "Pessoal|Rescisão" (só a subcategoria)
  const pedidos = (sp.get('desconsiderar') || '').split(',').map(x => x.split(/\s*[>|]\s*/).map(t => t.trim()).filter(Boolean)).filter(x => x.length);
  const chaves = new Set();
  const semIgual = [];
  const norm = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  for (const [g, sub] of pedidos) {
    const achados = [...new Set(lancamentosTodos.filter(l => norm(l.grupo) === norm(g) && (!sub || norm(l.sub) === norm(sub))).map(l => `${l.secao}|${l.grupo}${sub ? `|${l.sub}` : ''}`))];
    if (!achados.length) semIgual.push(sub ? `${g} > ${sub}` : g);
    achados.forEach(k => chaves.add(k));
  }
  const { mantidos: lancamentos, fora: lancFora } = separarDesconsiderados(lancamentosTodos, chaves);
  const dentro = new Set(periodos);
  const desconsiderado = chaves.size || semIgual.length ? {
    categorias: [...chaves].map(k => k.split('|').slice(1).join(' > ')),
    total: Math.round(lancFora.filter(l => dentro.has(periodoDe(l.data, agrupar))).reduce((t, l) => t + (l.secao === 'receita' ? -l.valor : l.valor), 0) * 100) / 100,
    ...(semIgual.length ? { nao_encontradas: semIgual } : {}),
  } : undefined;
  if (periodos.length > 60) return Response.json({ error: 'Período longo demais (máx. 60 colunas).' }, { status: 400 });
  const dre = montarDre(lancamentos, { periodos, agrupar, ordemGrupos: dados.ordemGrupos, ordemSubs: dados.ordemSubs });
  const filtros = { de, ate, regime, agrupar, projecao: projecao && { receitas: projecao.receitas, despesas: projecao.despesas, recorrentes: projecao.recorrentes, distribuicao: projecao.distribuicao }, ...(desconsiderado ? { desconsiderado } : {}) };

  // Lançamentos de uma célula
  if (sp.get('abrir')) {
    const secao = um(sp.get('secao'), ['receita', 'despesa', 'distribuicao'], 'despesa');
    const id = `${secao}|${sp.get('abrir')}`;
    const linha = dre.linhas.find(l => l.id === id);
    if (!linha) return Response.json({ error: `Linha "${sp.get('abrir')}" não encontrada em ${secao}.`, linhas_existentes: dre.linhas.filter(l => l.secao === secao && l.tipo !== 'secao').map(l => l.id.split('|').slice(1).join('|')) }, { status: 404 });
    const periodo = sp.get('periodo') && periodos.includes(sp.get('periodo')) ? sp.get('periodo') : null;
    const itens = lancamentosDaCelula(lancamentos, linha, periodo, agrupar, periodos);
    return Response.json({
      ...filtros, linha: sp.get('abrir'), secao, periodo: periodo ? rotuloPeriodo(periodo) : 'total',
      total: Math.round(itens.reduce((t, x) => t + x.valor, 0) * 100) / 100,
      lancamentos: itens.map(it => ({ data: it.data, descricao: it.descricao, categoria: `${it.grupo} > ${it.sub}`, valor: it.valor, ...(it.previsto ? { previsto: true } : {}) })),
    });
  }

  // Saldo do banco no fim de cada período
  let saldos = null, aviso_saldo;
  try {
    const s = await saldosNoFimDe(periodos.map(fimPeriodo));
    const previstosCaixa = projecao ? (regime === 'caixa' ? lancamentosTodos : lancamentosDre({ ...dados, regime: 'caixa', projecao })) : null;
    saldos = saldosPorPeriodo({ periodos, hoje, saldoHoje: s.saldo_hoje, saldosReais: s.saldos, previstosCaixa });
  } catch (e) { aviso_saldo = `Saldo bancário indisponível agora: ${e.message}`; }

  const L = Object.fromEntries(dre.linhas.map(l => [l.id, l]));
  const val = (id, p) => (L[id] ? (p ? L[id].valores[p] : L[id].total) : 0);
  const prev = (id, p) => (L[id] ? (p ? L[id].previstos?.[p] : L[id].totalPrevisto) : 0) || 0;
  const resumo = (p) => {
    const temDist = !!L.distribuicao;
    const r = {
      receitas: val('receita', p), despesas: val('despesa', p), resultado: val('resultado', p),
      margem_pct: p ? L.margem.valores[p] : L.margem.total,
      ...(temDist ? { distribuicao: val('distribuicao', p), resultado_apos_distribuicao: val('resultado_final', p) } : {}),
    };
    if (projecao && (prev('receita', p) || prev('despesa', p))) r.previsto = { receitas: prev('receita', p), despesas: prev('despesa', p) };
    return r;
  };
  const detalhe = um(sp.get('detalhe'), ['grupos', 'subs'], 'grupos');
  const linhas = dre.linhas.filter(l => l.tipo === 'grupo' || (detalhe === 'subs' && l.tipo === 'sub')).map(l => ({
    secao: l.secao, categoria: l.tipo === 'grupo' ? l.nome : `${l.grupo} > ${l.nome}`,
    valores: Object.fromEntries(periodos.map(p => [rotuloPeriodo(p), l.valores[p]])), total: l.total,
  }));

  return Response.json({
    hoje, ...filtros,
    aviso: projecao ? 'Projeção: entram parcelas a receber, contas programadas, recorrentes e a distribuição de lucros de jan/jul (média das 2 últimas); gastos avulsos ainda não lançados (comissões, reembolsos) não entram.' : undefined,
    ...(aviso_saldo ? { aviso_saldo } : {}),
    periodos: periodos.map(p => ({ periodo: p, nome: rotuloPeriodo(p), ...resumo(p), saldo_fim: saldos?.[p] || null })),
    total: resumo(null),
    linhas,
  });
}
