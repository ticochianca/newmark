// Plano de contas em dois níveis: categorias (plano_grupos) e subcategorias (plano_contas).
// Regras puras usadas pelo editor (src/components/PlanoContasEditor.js) e pelos testes (tests/planoContas.test.mjs).

export const normalizarNome = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Nomes não se repetem: categoria única entre categorias; subcategoria única no plano inteiro e diferente de
// qualquer categoria (evita "Outros > Outros"). Devolve a mensagem de erro ou null.
export function erroDeNome(nome, { tipo, id = null, grupos, subs }) {
  const n = normalizarNome(nome);
  if (!n) return 'Informe um nome.';
  if (n.length > 80) return 'Nome muito longo (máx. 80 caracteres).';
  const igual = (x) => x.id !== id && normalizarNome(x.nome) === n;
  if (tipo === 'grupo') {
    if (grupos.some(igual)) return `Já existe a categoria "${nome.trim()}".`;
    const s = subs.find(igual);
    if (s) return `"${nome.trim()}" já é subcategoria de ${grupoDe(s, grupos)?.nome || 'outra categoria'}.`;
  } else {
    const s = subs.find(igual);
    if (s) return `Já existe a subcategoria "${s.nome}" em ${grupoDe(s, grupos)?.nome || 'outra categoria'}.`;
    if (grupos.some(igual)) return `"${nome.trim()}" já é o nome de uma categoria.`;
  }
  return null;
}
const grupoDe = (s, grupos) => grupos.find(g => g.id === s.grupo_id);

// Árvore ordenada: [{ ...grupo, subs: [...] }]
export function montarArvore(grupos, subs) {
  const porOrdem = (a, b) => (a.ordem || 0) - (b.ordem || 0) || String(a.nome).localeCompare(String(b.nome));
  return [...grupos].sort(porOrdem).map(g => ({ ...g, subs: subs.filter(s => s.grupo_id === g.id).sort(porOrdem) }));
}

// Move a subcategoria para o grupo (antes de "antesDeId", ou no fim). Devolve uma nova árvore.
export function moverSub(arvore, subId, grupoId, antesDeId = null) {
  const sub = arvore.flatMap(g => g.subs).find(s => s.id === subId);
  if (!sub || subId === antesDeId) return arvore;
  return arvore.map(g => {
    let lista = g.subs.filter(s => s.id !== subId);
    if (g.id === grupoId) {
      const i = antesDeId ? lista.findIndex(s => s.id === antesDeId) : -1;
      const nova = { ...sub, grupo_id: grupoId };
      lista = i >= 0 ? [...lista.slice(0, i), nova, ...lista.slice(i)] : [...lista, nova];
    }
    return { ...g, subs: lista };
  });
}
export function moverGrupo(arvore, grupoId, antesDeId = null) {
  const g = arvore.find(x => x.id === grupoId);
  if (!g || grupoId === antesDeId) return arvore;
  const resto = arvore.filter(x => x.id !== grupoId);
  const i = antesDeId ? resto.findIndex(x => x.id === antesDeId) : -1;
  return i >= 0 ? [...resto.slice(0, i), g, ...resto.slice(i)] : [...resto, g];
}
// Passo de ±1 (teclado): vizinho na mesma categoria; na ponta, pula para a categoria vizinha
export function passoSub(arvore, subId, d) {
  const gi = arvore.findIndex(g => g.subs.some(s => s.id === subId));
  if (gi < 0) return arvore;
  const si = arvore[gi].subs.findIndex(s => s.id === subId);
  const alvo = si + d;
  if (alvo >= 0 && alvo < arvore[gi].subs.length) {
    const antes = d < 0 ? arvore[gi].subs[alvo].id : arvore[gi].subs[alvo + 1]?.id ?? null;
    return moverSub(arvore, subId, arvore[gi].id, antes);
  }
  const vizinho = arvore[gi + d];
  if (!vizinho) return arvore;
  return moverSub(arvore, subId, vizinho.id, d < 0 ? null : vizinho.subs[0]?.id ?? null);
}
export function passoGrupo(arvore, grupoId, d) {
  const i = arvore.findIndex(g => g.id === grupoId);
  const alvo = i + d;
  if (i < 0 || alvo < 0 || alvo >= arvore.length) return arvore;
  return moverGrupo(arvore, grupoId, d < 0 ? arvore[alvo].id : arvore[alvo + 1]?.id ?? null);
}

// Alterações de ordem/categoria para gravar, comparando a árvore nova com o que está no banco.
// Categorias: 1, 2, 3…; subcategorias: (posição da categoria × 100) + posição dentro dela.
export function alteracoesDeOrdem(arvore, { grupos = [], subs = [] } = {}) {
  const gOrig = new Map(grupos.map(g => [g.id, g])), sOrig = new Map(subs.map(x => [x.id, x]));
  const out = { grupos: [], subs: [] };
  arvore.forEach((g, gi) => {
    if (gOrig.get(g.id)?.ordem !== gi + 1) out.grupos.push({ id: g.id, ordem: gi + 1 });
    g.subs.forEach((x, si) => {
      const ordem = (gi + 1) * 100 + si, o = sOrig.get(x.id);
      if (!o || o.ordem !== ordem || o.grupo_id !== g.id) out.subs.push({ id: x.id, ordem, grupo_id: g.id });
    });
  });
  return out;
}

// Uso de cada subcategoria: lançamentos (não cancelados), total dos últimos 12 meses, último uso e recentes.
// Conta com rateio entra em cada parte com o valor da parte. "todos" inclui canceladas (para saber se pode apagar).
export function usoPorSubcategoria({ contas = [], rateios = [], recorrentes = [], hoje }) {
  const desde = new Date(Date.parse(hoje + 'T12:00:00Z') - 365 * 86400000).toISOString().slice(0, 10);
  const partes = {};
  rateios.forEach(r => (partes[r.conta_id] ||= []).push(r));
  const uso = {};
  const de = (id) => (uso[id] ||= { n: 0, todos: 0, total12: 0, recorrentes: 0, ultimo: null, recentes: [] });
  for (const c of contas) {
    const data = c.data_pagamento || c.vencimento;
    const itens = partes[c.id]?.length ? partes[c.id].map(p => ({ cat: p.categoria_id, valor: Number(p.valor) }))
      : c.categoria_id ? [{ cat: c.categoria_id, valor: Number(c.valor_pago ?? c.valor) }] : [];
    for (const it of itens) {
      const u = de(it.cat);
      u.todos++;
      if (c.status === 'Cancelado') continue;
      u.n++;
      if (data && data >= desde && data <= hoje) u.total12 += it.valor;
      if (data && (!u.ultimo || data > u.ultimo)) u.ultimo = data;
      u.recentes.push({ id: c.id, favorecido: c.favorecido, descricao: c.descricao, data, valor: it.valor, status: c.status });
    }
  }
  recorrentes.forEach(r => { if (r.categoria_id) { const u = de(r.categoria_id); u.recorrentes++; u.todos++; } });
  Object.values(uso).forEach(u => {
    u.total12 = Math.round(u.total12 * 100) / 100;
    u.recentes = u.recentes.sort((a, b) => String(b.data).localeCompare(String(a.data))).slice(0, 6);
  });
  return uso;
}
