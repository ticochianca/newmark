// Investimentos (servidor): CDI do Banco Central (guardado em cdi_diario), aplicações/resgates do extrato
// (investimentos_movimentos) e a posição de cada investimento (src/lib/investimentos.mjs).
// Usado por /api/investimentos (tela), DRE/Fluxo de caixa (saldo com investimentos) e /api/agente/saldo (Teco).
import { posicao, projetar, somaDias } from '@/lib/investimentos.mjs';
export { investidoNasDatas } from '@/lib/investimentos.mjs';
import { hojeBrasil } from '@/lib/saldo.mjs';

const br = (d) => d.split('-').reverse().join('/');

// CDI diário (% ao dia) de `de` até `ate`; busca no Banco Central (série SGS 12) o que ainda não está guardado
export async function carregarCdi(sb, de, ate) {
  const { data: guardados } = await sb.from('cdi_diario').select('data, taxa').gte('data', de).lte('data', ate).order('data');
  const cdi = Object.fromEntries((guardados || []).map(r => [r.data, Number(r.taxa)]));
  const ultimo = guardados?.length ? guardados[guardados.length - 1].data : null;
  const primeiro = guardados?.length ? guardados[0].data : null;
  const faixas = [];
  if (!primeiro) faixas.push([de, ate]);
  else {
    if (primeiro > de) faixas.push([de, somaDias(primeiro, -1)]);
    if (ultimo < ate) faixas.push([somaDias(ultimo, 1), ate]);
  }
  for (const [a, b] of faixas) {
    try {
      const r = await fetch(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json&dataInicial=${br(a)}&dataFinal=${br(b)}`, { cache: 'no-store' });
      if (!r.ok) continue;
      const linhas = (await r.json()).map(x => ({ data: x.data.split('/').reverse().join('-'), taxa: Number(x.valor) })).filter(x => x.taxa > 0);
      linhas.forEach(x => { cdi[x.data] = x.taxa; });
      if (linhas.length) await sb.from('cdi_diario').upsert(linhas);
    } catch { /* sem o BC agora: segue com o que tem */ }
  }
  return cdi;
}

// Guarda as aplicações/resgates (tipoTransacao INVESTIMENTO) de um extrato cru do Inter
export async function registrarMovimentosInvestimento(sb, transacoes) {
  const linhas = (transacoes || []).filter(t => t.tipoTransacao === 'INVESTIMENTO' && t.idTransacao).map(t => ({
    extrato_id: t.idTransacao, data: String(t.dataTransacao || t.dataEntrada || t.dataInclusao).slice(0, 10),
    tipo: t.tipoOperacao === 'C' ? 'resgate' : 'aplicacao', valor: Number(t.valor), descricao: [t.titulo, t.descricao].filter(Boolean).join(' — '),
  })).filter(l => l.valor > 0);
  if (!linhas.length) return 0;
  const { error } = await sb.from('investimentos_movimentos').upsert(linhas, { onConflict: 'extrato_id', ignoreDuplicates: true });
  if (error) throw error;
  return linhas.length;
}

// Posição de todos os investimentos ativos, dia a dia, até hoje; com `projetarAte`, segue para frente pela última taxa.
// Movimentos sem investimento_id são do primeiro investimento ativo (hoje há um só, o CDB).
// → null (tabelas ainda não criadas) ou { hoje, taxa_cdi, investimentos: [...], total: { bruto, liquido }, porDia }
export async function carregarInvestimentos(sb, { projetarAte = null } = {}) {
  const hoje = hojeBrasil();
  const [{ data: invs, error }, { data: movs }] = await Promise.all([
    sb.from('investimentos').select('*').eq('ativo', true).order('created_at'),
    sb.from('investimentos_movimentos').select('*').order('data'),
  ]);
  if (error) return null;
  if (!invs?.length) return { hoje, taxa_cdi: null, investimentos: [], total: { bruto: 0, liquido: 0 }, porDia: {} };
  const primeiraMov = movs?.[0]?.data || hoje;
  const inicioGeral = invs.reduce((m, i) => (i.inicio && i.inicio < m ? i.inicio : m), primeiraMov);
  const cdi = await carregarCdi(sb, inicioGeral, hoje);
  const datasCdi = Object.keys(cdi).sort();
  const taxa = datasCdi.length ? cdi[datasCdi[datasCdi.length - 1]] : null;

  const porDia = {};
  const somar = (d, v) => { const t = (porDia[d] ||= { bruto: 0, liquido: 0 }); t.bruto += v.bruto; t.liquido += v.liquido; };
  const investimentos = invs.map((inv, k) => {
    const meus = (movs || []).filter(m => m.investimento_id === inv.id || (!m.investimento_id && k === 0));
    const inicio = inv.inicio || meus[0]?.data || inv.data_saldo;
    const p = posicao({ inicio, dataSaldo: inv.data_saldo, saldoInformado: Number(inv.saldo_informado), movimentos: meus.filter(m => m.data <= inv.data_saldo), cdi, percentual: Number(inv.percentual_cdi), ir: inv.ir });
    const serie = { ...p.porDia };
    // depois da data do saldo informado: segue com os movimentos que vierem e o CDI até hoje
    let ult = { bruto: p.bruto, liquido: p.liquido };
    if (inv.data_saldo < hoje) {
      const depois = meus.filter(m => m.data > inv.data_saldo);
      for (let d = somaDias(inv.data_saldo, 1); d <= hoje; d = somaDias(d, 1)) {
        const f = cdi[d] ? 1 + (cdi[d] / 100) * (Number(inv.percentual_cdi) / 100) : 1;
        const mov = depois.filter(m => m.data === d).reduce((t, m) => t + (m.tipo === 'aplicacao' ? 1 : -1) * Number(m.valor), 0);
        const prop = ult.bruto ? ult.liquido / ult.bruto : 1;
        const b = (ult.bruto + mov) * f;
        ult = { bruto: Math.round(b * 100) / 100, liquido: Math.round(b * prop * 100) / 100 };
        serie[d] = ult;
      }
    }
    if (projetarAte && projetarAte > hoje && taxa) Object.assign(serie, projetar({ de: hoje, ate: projetarAte, ...ult, taxa, percentual: Number(inv.percentual_cdi) }));
    Object.entries(serie).forEach(([d, v]) => somar(d, v));
    const aplicado = meus.filter(m => m.tipo === 'aplicacao').reduce((t, m) => t + Number(m.valor), 0);
    const resgatado = meus.filter(m => m.tipo === 'resgate').reduce((t, m) => t + Number(m.valor), 0);
    return {
      id: inv.id, nome: inv.nome, percentual_cdi: Number(inv.percentual_cdi), ir: inv.ir, saldo_informado: Number(inv.saldo_informado),
      data_saldo: inv.data_saldo, inicio, saldo_inicial_estimado: p.saldoInicial, diferenca: p.diferenca,
      hoje: ult, ir_estimado: Math.round((ult.bruto - ult.liquido) * 100) / 100,
      rendimento_total: Math.round((ult.bruto - p.saldoInicial - aplicado + resgatado) * 100) / 100,
      aplicado: Math.round(aplicado * 100) / 100, resgatado: Math.round(resgatado * 100) / 100,
      movimentos: meus.map(m => ({ data: m.data, tipo: m.tipo, valor: Number(m.valor), descricao: m.descricao })),
      serie,
    };
  });
  for (const v of Object.values(porDia)) { v.bruto = Math.round(v.bruto * 100) / 100; v.liquido = Math.round(v.liquido * 100) / 100; }
  const total = investimentos.reduce((t, i) => ({ bruto: t.bruto + i.hoje.bruto, liquido: t.liquido + i.hoje.liquido }), { bruto: 0, liquido: 0 });
  return { hoje, taxa_cdi: taxa, investimentos, total: { bruto: Math.round(total.bruto * 100) / 100, liquido: Math.round(total.liquido * 100) / 100 }, porDia };
}

