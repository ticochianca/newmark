// Filtros da tela de Extrato (funções puras, testadas em tests/extratoFiltros.test.mjs).
// Itens vêm de /api/inter/extrato: { tipo: 'entrada'|'saida', valor, contraparte, titulo, descricao, tipo_transacao,
//   tratamento: { status, texto, parcela? }, categorias: [{ grupo, nome, valor, descricao? }] }

export const SEM_CATEGORIA = '__sem__';
const PENDENTES = ['pendente', 'nao_sincronizado', 'sem_programacao'];

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const centavos = (v) => Math.round(Number(v) * 100);

// "1.234,56" / "850" / "R$850,00" / "1234.5" → número; senão null
export function lerNumero(tok) {
  const t = String(tok).replace(/^r\$/i, '');
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(t)) return null;
  return Number(/,/.test(t) ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
}

// Busca: palavras (todas precisam aparecer), valores ("850,00" casa o valor exato ou o texto) e faixas (">5000", "<100", "100-500")
export function interpretarBusca(busca) {
  const termos = [], valores = [];
  let min = null, max = null;
  for (const tok of norm(busca).split(/\s+/).filter(Boolean)) {
    const faixa = tok.match(/^([\d.,]+)-([\d.,]+)$/);
    if (/^[><]=?/.test(tok) && lerNumero(tok.replace(/^[><]=?/, '')) != null) {
      const n = lerNumero(tok.replace(/^[><]=?/, ''));
      if (tok[0] === '>') min = n; else max = n;
    } else if (faixa && lerNumero(faixa[1]) != null && lerNumero(faixa[2]) != null) {
      min = lerNumero(faixa[1]); max = lerNumero(faixa[2]);
    } else if (lerNumero(tok) != null) valores.push({ n: lerNumero(tok), tok });
    else termos.push(tok);
  }
  return { termos, valores, min, max };
}

const textoDo = (i) => norm([
  i.contraparte, i.titulo, i.descricao, i.tipo_transacao, i.tratamento?.texto,
  i.tratamento?.observacao, i.tratamento?.conta?.observacao,
  i.tratamento?.parcela?.cliente, i.tratamento?.parcela?.servico, i.tratamento?.parcela?.nf && `nf ${i.tratamento.parcela.nf}`,
  ...(i.categorias || []).flatMap(c => [c.grupo, c.nome, c.descricao]),
].filter(Boolean).join(' | '));

// filtro de categoria: '' (todas) | SEM_CATEGORIA | 'Grupo' | 'Grupo › Nome'
const casaCategoria = (c, filtro) => {
  const [g, n] = filtro.split(' › ');
  return c.grupo === g && (!n || c.nome === n);
};

// Quanto do item entra no filtro de categoria (rateio: só a parte daquela categoria)
export function valorNoFiltro(item, categoria) {
  if (!categoria) return item.valor;
  if (categoria === SEM_CATEGORIA) return item.tipo === 'saida' && !item.categorias?.length ? item.valor : 0;
  return (item.categorias || []).filter(c => casaCategoria(c, categoria)).reduce((s, c) => s + Number(c.valor), 0);
}

export const ATALHOS = {
  pendencias: { label: 'Pendências', title: 'Entradas sem parcela, saídas sem conta a pagar e conciliações a revisar (estorno)', fn: (i) => PENDENTES.includes(i.tratamento?.status) || !!i.tratamento?.revisao },
  sem_categoria: { label: 'Saídas sem categoria', title: 'Saídas que ainda não têm categoria (com ou sem conta a pagar)', fn: (i) => i.tipo === 'saida' && i.tratamento?.status !== 'nao_e_conta' && !i.categorias?.length },
  rateadas: { label: 'Divididas', title: 'Saídas rateadas em várias categorias', fn: (i) => (i.categorias || []).length > 1 },
  conciliadas: { label: 'Conciliadas', title: 'Entradas ligadas a parcela e saídas ligadas a conta a pagar', fn: (i) => ['vinculado', 'conta'].includes(i.tratamento?.status) },
  pix: { label: 'Pix', fn: (i) => i.tipo_transacao === 'PIX' },
  boletos: { label: 'Boletos', fn: (i) => ['PAGAMENTO', 'BOLETO_COBRANCA'].includes(i.tipo_transacao) },
};

export function filtrarExtrato(itens, { tipo = 'tudo', busca = '', categoria = '', atalho = '' } = {}) {
  const q = interpretarBusca(busca);
  return itens.filter(i => {
    if (tipo === 'entradas' && i.tipo !== 'entrada') return false;
    if (tipo === 'saidas' && i.tipo !== 'saida') return false;
    if (atalho && ATALHOS[atalho] && !ATALHOS[atalho].fn(i)) return false;
    if (categoria && valorNoFiltro(i, categoria) <= 0) return false;
    if (q.min != null && i.valor < q.min) return false;
    if (q.max != null && i.valor > q.max) return false;
    const txt = textoDo(i);
    if (!q.termos.every(t => txt.includes(t))) return false;
    return q.valores.every(v => centavos(i.valor) === centavos(v.n) || txt.includes(v.tok));
  });
}

// Saídas por grupo/categoria (rateio entra pela parte de cada categoria), maiores primeiro
export function resumoPorCategoria(itens) {
  const grupos = new Map();
  let sem = 0, semQtd = 0;
  for (const i of itens) {
    if (i.tipo !== 'saida' || i.tratamento?.status === 'nao_e_conta') continue;
    if (!i.categorias?.length) { sem += i.valor; semQtd++; continue; }
    for (const c of i.categorias) {
      const g = grupos.get(c.grupo) || { grupo: c.grupo, total: 0, categorias: new Map() };
      g.total += Number(c.valor);
      g.categorias.set(c.nome, (g.categorias.get(c.nome) || 0) + Number(c.valor));
      grupos.set(c.grupo, g);
    }
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  return {
    grupos: [...grupos.values()].sort((a, b) => b.total - a.total).map(g => ({
      grupo: g.grupo, total: r2(g.total),
      categorias: [...g.categorias].map(([nome, total]) => ({ nome, total: r2(total) })).sort((a, b) => b.total - a.total),
    })),
    sem_categoria: { total: r2(sem), quantidade: semQtd },
  };
}
