// Mapa das contas recorrentes no formato da DRE: linhas = categoria > subcategoria > recorrente (ordem do plano de
// contas), colunas = meses. Cada célula diz como está o pagamento daquele mês, para achar o que ficou para trás.
//
// Qual conta é a do mês: primeiro a gerada pela recorrente (recorrencia_id); senão — meses de antes da recorrente
// existir, pagos à mão ou pelo extrato — uma conta paga no mês, da mesma categoria e do mesmo favorecido (documento
// ou nome), escolhendo a de valor mais próximo quando há duas recorrentes parecidas (ex.: dois boletos da Sul América).

const arred = (v) => Math.round(v * 100) / 100;
const PAGAS = ['Pago', 'Conciliado'];
const PARADAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'ltda', 'me', 'sa', 's/a', 'eireli', 'cia', 'companhia', 'banco', 'pagamento',
  // genéricas de órgão: "Receita Federal" não é "Caixa Econômica Federal"
  'federal', 'nacional', 'brasil', 'estadual', 'municipal']);
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const palavras = (s) => norm(s).split(/[^a-z0-9]+/).filter(p => p.length > 2 && !PARADAS.has(p));
const digitos = (s) => String(s || '').replace(/\D/g, '');

export const mesDe = (data) => (data ? String(data).slice(0, 7) : null);
export function somaMes(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
export const listarMeses = (de, n) => Array.from({ length: n }, (_, i) => somaMes(de, i));
const NOMES_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const rotuloMes = (m) => `${NOMES_MES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;

// Mesmo favorecido? Documento decide quando os dois têm; senão, alguma palavra do nome da recorrente no da conta
export function mesmoFavorecido(rec, conta) {
  const a = digitos(rec.favorecido_doc), b = digitos(conta.favorecido_doc);
  if (a && b) return a === b;
  const nomeConta = new Set(palavras(conta.favorecido));
  return palavras(rec.favorecido).some(p => nomeConta.has(p));
}

const categoriasDa = (conta, rateios) => {
  const partes = rateios?.[conta.id];
  return partes?.length ? partes.map(p => p.categoria_id) : [conta.categoria_id];
};

// Dia em que a recorrente vence num mês (dia_vencimento, limitado ao fim do mês)
export function vencimentoNoMes(rec, mes) {
  const [a, m] = mes.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const dia = Math.min(Number(rec.dia_vencimento) || 10, ultimo);
  return `${mes}-${String(dia).padStart(2, '0')}`;
}
const dias = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

// Situação de uma recorrente num mês
//   pago      → { estado: 'pago', valor, data, conta }
//   a_vencer  → { estado: 'a_vencer', valor, vencimento, estimado, conta }
//   vencida   → { estado: 'vencida', valor, vencimento, conta }          (programada e não paga — esqueceu?)
//   sem_conta → { estado: 'sem_conta', valor, vencimento }               (já devia ter vencido e nada lançado)
//   previsto  → { estado: 'previsto', valor, vencimento }                (ainda não chegou o dia, sem conta gerada)
//   incluido  → { estado: 'incluido', valor, em }                       (pago junto com outro lançamento `em`)
//   fora      → { estado: 'fora' }                                       (antes de começar / depois de terminar)
// inicio: mês a partir do qual a recorrente vale (o "começa em" dela, ou antes, se já foi paga antes disso)
export function situacao(rec, mes, conta, { hoje, inicio = mesDe(rec.inicio), contaPorId = {} }) {
  const iniciou = mes >= inicio;
  const terminou = rec.fim && mes > mesDe(rec.fim);
  if (conta) {
    if (conta.status === 'Cancelado' && conta.pago_em_conta_id) {
      return { estado: 'incluido', valor: Number(conta.valor), conta, em: contaPorId[conta.pago_em_conta_id] || null };
    }
    if (conta.status === 'Cancelado') return { estado: 'cancelada', valor: Number(conta.valor), conta };
    if (PAGAS.includes(conta.status)) return { estado: 'pago', valor: Number(conta.valor_pago ?? conta.valor), data: conta.data_pagamento, conta };
    const venc = conta.vencimento;
    if (venc < hoje) return { estado: 'vencida', valor: Number(conta.valor), vencimento: venc, conta };
    return { estado: 'a_vencer', valor: Number(conta.valor), vencimento: venc, estimado: !!conta.valor_estimado, conta };
  }
  if (!rec.ativo || !iniciou || terminou) return { estado: 'fora' };
  const venc = vencimentoNoMes(rec, mes);
  if (venc < hoje) return { estado: 'sem_conta', valor: Number(rec.valor), vencimento: venc };
  return { estado: 'previsto', valor: Number(rec.valor), vencimento: venc };
}

// Monta o mapa. plano: subcategorias { id, grupo, nome, ordem }; ordemGrupos: nomes das categorias na ordem do plano.
export function montarMapa({ recorrentes = [], contas = [], rateios = {}, plano = [], ordemGrupos = [], meses, hoje }) {
  const catPorId = Object.fromEntries(plano.map(c => [c.id, c]));
  const contaPorId = Object.fromEntries(contas.map(c => [c.id, c]));
  // lançamentos que já cobrem um mês de recorrente (pago junto) não servem para outra
  const cobrem = new Set(contas.map(c => c.pago_em_conta_id).filter(Boolean));
  const escolhida = {};
  // 1) contas geradas pela recorrente ficam no mês do vencimento delas
  for (const c of contas) {
    if (!c.recorrencia_id) continue;
    const k = `${c.recorrencia_id}|${mesDe(c.vencimento)}`;
    if (!escolhida[k] || (escolhida[k].status === 'Cancelado' && c.status !== 'Cancelado')) escolhida[k] = c;
  }
  // 2) meses sem conta da recorrente: procura conta parecida (mesma categoria e favorecido). Cada conta vai para o mês
  // cujo vencimento esperado está mais perto da data dela (salário do dia 30 pago dia 3 é do mês anterior) e, havendo
  // duas recorrentes parecidas, para a de valor mais próximo. Um mês por conta, uma conta por mês.
  // Antes do "começa em", só casa se o valor bate (±15%, ou um múltiplo) ou a recorrente é de valor variável — senão um salário antigo,
  // de outro valor, faria a recorrente nova parecer atrasada.
  const slots = [somaMes(meses[0], -1), ...meses, somaMes(meses[meses.length - 1], 1)];
  const pedidos = [];
  for (const r of recorrentes) {
    for (const mes of slots) {
      const k = `${r.id}|${mes}`;
      if (escolhida[k]) continue;
      const esperado = vencimentoNoMes(r, mes);
      const antes = mes < mesDe(r.inicio);
      for (const c of contas) {
        if (c.recorrencia_id || c.status === 'Cancelado' || cobrem.has(c.id)) continue;
        const data = c.vencimento || c.data_pagamento;
        if (!data) continue;
        const d = dias(data, esperado);
        if (d > 20) continue;
        if (r.categoria_id && !categoriasDa(c, rateios).includes(r.categoria_id)) continue;
        if (!mesmoFavorecido(r, c)) continue;
        const razao = Number(c.valor_pago ?? c.valor) / Math.max(1, Number(r.valor));
        const dif = Math.abs(razao - 1);
        // múltiplo também vale (contabilidade cobra 13º em dezembro: 2 × honorário)
        if (antes && !r.valor_variavel && (Math.round(razao) < 1 || Math.abs(razao - Math.round(razao)) > 0.15)) continue;
        pedidos.push({ k, c, custo: d / 30 + dif });
      }
    }
  }
  pedidos.sort((a, b) => a.custo - b.custo);
  const usadas = new Set();
  for (const p of pedidos) {
    if (escolhida[p.k] || usadas.has(p.c.id)) continue;
    escolhida[p.k] = p.c;
    usadas.add(p.c.id);
  }

  // 3) linhas
  const linhaRec = (r) => {
    // Recorrente cadastrada depois de já existir (início em janeiro, mas paga em outubro e novembro): vale desde o
    // primeiro mês em que foi paga, para um mês sem pagamento no meio aparecer como "sem lançamento"
    const pagoEm = meses.find(m => escolhida[`${r.id}|${m}`]);
    const inicio = pagoEm && pagoEm < mesDe(r.inicio) ? pagoEm : mesDe(r.inicio);
    const celulas = Object.fromEntries(meses.map(m => [m, situacao(r, m, escolhida[`${r.id}|${m}`], { hoje, inicio, contaPorId })]));
    return { tipo: 'recorrente', rec: r, celulas };
  };
  const soma = (linhas) => Object.fromEntries(meses.map(m => [m, arred(linhas.reduce((t, l) => {
    const c = l.celulas[m];
    return t + (c.estado === 'fora' || c.estado === 'cancelada' ? 0 : c.valor || 0);
  }, 0))]));

  const ativas = recorrentes.filter(r => r.ativo);
  const grupoDe = (r) => catPorId[r.categoria_id]?.grupo || 'Sem categoria';
  // ordem das categorias: a do plano (ordemGrupos); sem ela, a menor ordem das subcategorias de cada uma
  const menorOrdem = {};
  for (const c of plano) menorOrdem[c.grupo] = Math.min(menorOrdem[c.grupo] ?? Infinity, c.ordem ?? Infinity);
  const posGrupo = (g) => (ordemGrupos.includes(g) ? ordemGrupos.indexOf(g) : 1e6 + (menorOrdem[g] ?? 1e6));
  const grupos = [...new Set(ativas.map(grupoDe))].sort((a, b) => posGrupo(a) - posGrupo(b) || a.localeCompare(b));
  const blocos = grupos.map(g => {
    const doGrupo = ativas.filter(r => grupoDe(r) === g);
    const subs = [...new Set(doGrupo.map(r => r.categoria_id || ''))].sort((a, b) =>
      (catPorId[a]?.ordem ?? 9999) - (catPorId[b]?.ordem ?? 9999) || String(catPorId[a]?.nome || '').localeCompare(catPorId[b]?.nome || ''));
    const subBlocos = subs.map(id => {
      const linhas = doGrupo.filter(r => (r.categoria_id || '') === id)
        .sort((a, b) => Number(b.valor) - Number(a.valor) || a.favorecido.localeCompare(b.favorecido)).map(linhaRec);
      return { id: id || 'sem', nome: catPorId[id]?.nome || 'Sem subcategoria', linhas, totais: soma(linhas) };
    });
    const todas = subBlocos.flatMap(s => s.linhas);
    return { nome: g, subs: subBlocos, totais: soma(todas) };
  });
  const todas = blocos.flatMap(b => b.subs.flatMap(s => s.linhas));
  const alertas = todas.flatMap(l => meses.filter(m => ['vencida', 'sem_conta'].includes(l.celulas[m].estado))
    .map(m => ({ rec: l.rec, mes: m, ...l.celulas[m] })));
  return { meses, blocos, totais: soma(todas), alertas, pausadas: recorrentes.filter(r => !r.ativo) };
}

// Lançamentos pagos onde um mês da recorrente pode ter sido incluído (ex.: pró-labore do Thiago no Pix do Rogério):
// pagos até 45 dias do vencimento esperado, primeiro os da mesma categoria, depois os de valor que comporta o da
// recorrente, depois os mais perto da data. `busca` filtra por favorecido/descrição/valor.
export function candidatosPagoJunto(rec, mes, contas, { rateios = {}, busca = '', limite = 25 } = {}) {
  const esperado = vencimentoNoMes(rec, mes);
  const q = norm(busca).trim();
  return contas
    .filter(c => PAGAS.includes(c.status) && !c.recorrencia_id)
    .map(c => ({ c, data: c.data_pagamento || c.vencimento }))
    .filter(x => x.data && dias(x.data, esperado) <= 45)
    .filter(({ c }) => !q || norm(`${c.favorecido} ${c.descricao || ''} ${c.observacao || ''} ${c.valor}`).includes(q))
    .map(x => ({
      ...x,
      mesmaCat: !!rec.categoria_id && categoriasDa(x.c, rateios).includes(rec.categoria_id),
      cabe: Number(x.c.valor_pago ?? x.c.valor) >= Number(rec.valor) - 0.01,
      dist: dias(x.data, esperado),
    }))
    .sort((a, b) => (b.mesmaCat - a.mesmaCat) || (b.cabe - a.cabe) || (a.dist - b.dist))
    .slice(0, limite)
    .map(x => x.c);
}
