// Análise dos recebimentos: por que o faturado (competência) ou o recebido (caixa) subiu ou caiu de um período
// para outro. Regras puras, usadas pela tela (src/components/AnaliseRecebimentosModule.js) e pelos testes.
//
// Itens de receita (normalizados por `itensReceita`):
//   fixo  = parcela de contrato de partido fixo (ou recebimento do extrato classificado como Partido Fixo)
//   extra = parcelas dos demais contratos (etapas, mensal), recebimentos avulsos e extras do extrato
// Competência: mês do serviço da parcela (mesma regra da DRE). Caixa: data do pagamento.
//
// Ponte (de um período para o outro), sempre somando exatamente a diferença:
//   Novos clientes  = fixo de quem não tinha fixo no período de comparação
//   Saídas          = fixo de quem tinha e deixou de ter (contrato encerrado, congelado…)
//   Variação        = mudança de valor do fixo de quem continuou (reajuste, desconto)
//   Transferências  = só na visão de uma pessoa: cliente que continuou mas mudou de atendente (ou de %)
//   Extras          = diferença nos extras
//   Atrasos         = só no caixa: o que venceu e não foi pago no período, menos o que entrou de outros períodos
// Cliente que entra ou sai no meio de um período (trimestre, semestre, ano): a mudança de valor dele conta como
// entrada/saída (não como variação), com o impacto no período incompleto e o de um período completo (valor mensal ×
// meses do período). No período seguinte, o restante aparece de novo como entrada (completando) ou saída.
// No caixa a ponte usa o "devido" (vencimento até hoje) para separar o efeito do valor do efeito dos atrasos.

import { competenciaParcela, periodoDe, fimPeriodo, mesesDoPeriodo, rotuloPeriodo, GRUPO_PARTIDO_FIXO } from './dre.mjs';

const arred = (v) => Math.round(v * 100) / 100;
const ZERO = 0.005;
export const SEM_ATENDENTE = 'Sem atendente';
const ABERTAS = ['Pendente', 'NF Emitida'];

export function inicioPeriodo(p) {
  const { ano, de } = mesesDoPeriodo(p);
  return `${ano}-${String(de).padStart(2, '0')}-01`;
}
// Período anterior (ou o mesmo do ano anterior) no mesmo agrupamento
export function periodoAnterior(p, modo = 'anterior') {
  const ano = Number(p.slice(0, 4));
  if (modo === 'ano') return `${ano - 1}${p.slice(4)}`;
  if (/^\d{4}$/.test(p)) return String(ano - 1);
  const n = Number(p.slice(6));
  if (/-S\d$/.test(p)) return n === 1 ? `${ano - 1}-S2` : `${ano}-S1`;
  if (/-T\d$/.test(p)) return n === 1 ? `${ano - 1}-T4` : `${ano}-T${n - 1}`;
  const m = Number(p.slice(5, 7));
  return m === 1 ? `${ano - 1}-12` : `${ano}-${String(m - 1).padStart(2, '0')}`;
}
export function periodoSeguinte(p) {
  const ano = Number(p.slice(0, 4));
  if (/^\d{4}$/.test(p)) return String(ano + 1);
  const n = Number(p.slice(6));
  if (/-S\d$/.test(p)) return n === 2 ? `${ano + 1}-S1` : `${ano}-S2`;
  if (/-T\d$/.test(p)) return n === 4 ? `${ano + 1}-T1` : `${ano}-T${n + 1}`;
  const m = Number(p.slice(5, 7));
  return m === 12 ? `${ano + 1}-01` : `${ano}-${String(m + 1).padStart(2, '0')}`;
}
export function ultimosPeriodos(p, n) {
  const out = [p];
  while (out.length < n) out.unshift(periodoAnterior(out[0]));
  return out;
}

// Alocação (quem atende) de um contrato numa data: [{ pessoa, pct }] — soma limitada a 100%
function alocacaoNaData(atendentes, data) {
  const ativos = (atendentes || []).filter(a => (!a.data_inicio || data >= a.data_inicio) && (!a.data_fim || data <= a.data_fim)
    && (!a.data_inicio || !a.data_fim || a.data_fim >= a.data_inicio) && Number(a.percentual) > 0);
  const soma = ativos.reduce((t, a) => t + Number(a.percentual), 0);
  const f = soma > 100 ? 100 / soma : 1;
  const porPessoa = {};
  for (const a of ativos) {
    const nome = a.profiles?.nome || a.pessoa || 'Sem nome';
    porPessoa[nome] = (porPessoa[nome] || 0) + Number(a.percentual) * f;
  }
  return Object.entries(porPessoa).map(([pessoa, pct]) => ({ pessoa, pct }));
}

// Alocação gravada no próprio recebimento (receitas_extrato / avulsos do Inter): [{ pessoa, pct }]
function alocacaoInformada(a) {
  const l = Array.isArray(a) ? a.filter(x => x?.pessoa && Number(x.pct) > 0).map(x => ({ pessoa: x.pessoa, pct: Number(x.pct) })) : [];
  return l.length ? l : null;
}

// Normaliza as receitas: parcelas (menos as congeladas), avulsos do Inter e recebimentos tirados do extrato (2025).
// parcelas: com contratos(id, titulo, tipo_cobranca, cobranca_mesmo_mes, status, congelado, cliente_id,
//   clientes(id, nome, apelido), contrato_atendentes(usuario_id, percentual, data_inicio, data_fim, profiles(nome)))
// avulsos: { id, data, valor, pagador, observacao, competencia?, alocacao? } · extrato: receitas_extrato (tipo 'receita')
export function itensReceita({ parcelas = [], avulsos = [], extrato = [], clientes = [] }) {
  const out = [];
  const nomeCliente = (c) => c?.apelido || c?.nome || 'Sem cliente';
  const contratosPorCliente = {};
  for (const p of parcelas) {
    const c = p.contratos;
    if (!c?.cliente_id) continue;
    (contratosPorCliente[c.cliente_id] ||= new Map()).set(c.id, c);
  }
  for (const p of parcelas) {
    if (p.status === 'Congelada' || p.status === 'Cancelada') continue;
    const c = p.contratos || {};
    const comp = competenciaParcela(p);
    if (!comp) continue;
    out.push({
      origem: 'parcela', id: p.id, tipo: c.tipo_cobranca === 'partido_fixo' ? 'fixo' : 'extra',
      clienteId: c.cliente_id || null, cliente: nomeCliente(c.clientes), contratoId: c.id || null, contrato: c.titulo || 'Contrato',
      valor: Number(p.valor) || 0, comp, venc: p.data_vencimento || null,
      pago: p.status === 'Paga' ? (p.data_pagamento || p.data_vencimento) : null, aberto: ABERTAS.includes(p.status),
      aloc: alocacaoNaData(c.contrato_atendentes, comp), numero: p.numero,
    });
  }
  const cliPorId = Object.fromEntries(clientes.map(c => [c.id, c]));
  for (const r of extrato) {
    if (!r.data) continue;
    const tipo = r.grupo === GRUPO_PARTIDO_FIXO ? 'fixo' : 'extra';
    // sem contrato: usa quem atendia um contrato do cliente (do mesmo tipo, se houver) naquela data
    const cs = [...(contratosPorCliente[r.cliente_id]?.values() || [])];
    const ct = cs.find(c => (c.tipo_cobranca === 'partido_fixo') === (tipo === 'fixo')) || cs[0];
    out.push({
      origem: 'extrato', id: `x${r.id}`, tipo, clienteId: r.cliente_id || null,
      cliente: r.cliente_id ? nomeCliente(cliPorId[r.cliente_id] || ct?.clientes) : (r.pagador || 'Sem cliente'),
      contratoId: null, contrato: r.sub || r.observacao || 'Recebimento do extrato',
      valor: Number(r.valor) || 0, comp: r.competencia || r.data, venc: r.data, pago: r.data, aberto: false,
      aloc: alocacaoInformada(r.alocacao) || (ct ? alocacaoNaData(ct.contrato_atendentes, r.competencia || r.data) : []),
    });
  }
  for (const a of avulsos) {
    if (!a.data) continue;
    out.push({
      origem: 'avulso', id: `a${a.id}`, tipo: 'extra', clienteId: null, cliente: a.pagador || 'Avulso',
      contratoId: null, contrato: a.observacao ? `Avulso · ${a.observacao}` : 'Recebimento avulso',
      valor: Number(a.valor) || 0, comp: a.competencia || a.data, venc: a.data, pago: a.data, aberto: false, aloc: alocacaoInformada(a.alocacao) || [],
    });
  }
  return out;
}

// Pessoas que aparecem nas alocações (mais "Sem atendente" se sobrar algum %)
export function pessoasDosItens(itens) {
  const s = new Set();
  for (const it of itens) for (const a of it.aloc) s.add(a.pessoa);
  return [...s].sort((a, b) => a.localeCompare(b));
}
// Fração do item que é da pessoa (null = todos)
export function pesoDe(it, pessoa) {
  if (!pessoa) return 1;
  const soma = it.aloc.reduce((t, a) => t + a.pct, 0);
  if (pessoa === SEM_ATENDENTE) return Math.max(0, 100 - soma) / 100;
  return (it.aloc.find(a => a.pessoa === pessoa)?.pct || 0) / 100;
}

// Valores de um período: base (o que a tela mostra no regime) e ref (o devido: no caixa, pelo vencimento até hoje)
function valoresDoPeriodo(itens, p, { regime, agrupar, hoje }) {
  const ini = inicioPeriodo(p), fim = fimPeriodo(p);
  const limite = fim < hoje ? fim : hoje;
  const base = [], ref = [], inad = [], aVencer = [], atrasados = [], adiantados = [], pagosAntes = [];
  for (const it of itens) {
    if (regime === 'competencia') {
      if (periodoDe(it.comp, agrupar) === p) { base.push(it); ref.push(it); }
      continue;
    }
    const pagoNo = it.pago && it.pago >= ini && it.pago <= fim;
    const vencNo = it.venc && it.venc >= ini && it.venc <= limite;
    if (pagoNo) base.push(it);
    if (vencNo) {
      ref.push(it);
      if (!it.pago || it.pago > fim) inad.push(it);
      else if (it.pago < ini) pagosAntes.push(it);
    } else if (pagoNo) {
      if (it.venc && it.venc < ini) atrasados.push(it); else adiantados.push(it);
    }
    if (!it.pago && it.venc && it.venc > hoje && it.venc >= ini && it.venc <= fim) aVencer.push(it);
  }
  return { base, ref, inad, aVencer, atrasados, adiantados, pagosAntes };
}

const somaPeso = (lista, pessoa, filtro = () => true) => arred(lista.filter(filtro).reduce((t, it) => t + it.valor * pesoDe(it, pessoa), 0));
// sem cliente cadastrado (recebimentos do extrato de 2025): pelo nome, sem diferenciar maiúsculas, acentos e pontuação
const normNome = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const chaveCliente = (it) => it.clienteId || `nome:${normNome(it.cliente)}`;

// Resumo por pessoa num conjunto de itens: { pessoa: valor }
function porPessoa(lista) {
  const o = {};
  for (const it of lista) {
    let resto = 100;
    for (const a of it.aloc) { o[a.pessoa] = (o[a.pessoa] || 0) + it.valor * a.pct / 100; resto -= a.pct; }
    if (resto > 0.01) o[SEM_ATENDENTE] = (o[SEM_ATENDENTE] || 0) + it.valor * resto / 100;
  }
  return o;
}

// Análise de um período contra outro.
// → { periodo, comparado, atual: {fixo, extra, total}, anterior: {...}, ponte: [{ id, nome, valor }], clientes: {...},
//     inadimplencia (caixa), aVencer (caixa), foraDoPeriodo (caixa), pessoas: [...] }
export function analisar(itens, { periodo, comparado, regime = 'competencia', agrupar = 'mes', hoje, pessoa = null, comPessoas = true }) {
  const opts = { regime, agrupar, hoje };
  const cur = valoresDoPeriodo(itens, periodo, opts);
  const prev = valoresDoPeriodo(itens, comparado, opts);
  const totais = (v) => {
    const fixo = somaPeso(v.base, pessoa, it => it.tipo === 'fixo'), extra = somaPeso(v.base, pessoa, it => it.tipo === 'extra');
    return { fixo, extra, total: arred(fixo + extra) };
  };
  const atual = totais(cur), anterior = totais(prev);

  // fixo de cada cliente mês a mês (competência), para achar quando entrou e quando saiu
  const meses = {};
  for (const it of itens) if (it.tipo === 'fixo') { const m = (meses[chaveCliente(it)] ||= {}); const k = it.comp.slice(0, 7); m[k] = (m[k] || 0) + it.valor; }
  const mesesCom = (k) => Object.keys(meses[k] || {}).filter(m => meses[k][m] > ZERO).sort();
  const iniPrev = inicioPeriodo(comparado).slice(0, 7), fimPrev = fimPeriodo(comparado).slice(0, 7);
  const iniCur = inicioPeriodo(periodo).slice(0, 7), fimCur = fimPeriodo(periodo).slice(0, 7);
  const nMeses = (() => { const { de, ate } = mesesDoPeriodo(periodo); return ate - de + 1; })();
  // valor mensal médio do cliente nos meses com fixo de um período (para o impacto num período completo)
  const mensalMedio = (k, de, ate) => { const ms = mesesCom(k).filter(m => m >= de && m <= ate); return ms.length ? ms.reduce((t, m) => t + meses[k][m], 0) / ms.length : 0; };
  const fmtMes = (m) => rotuloPeriodo(m);

  // nome exibido: o mais usado para o cliente (o extrato traz o mesmo pagador escrito de jeitos diferentes)
  const contagemNomes = {};
  for (const it of itens) { const k = chaveCliente(it); (contagemNomes[k] ||= {})[it.cliente] = (contagemNomes[k][it.cliente] || 0) + 1; }
  const nomeDe = (k, padrao) => Object.entries(contagemNomes[k] || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || padrao;

  // por cliente (fixo): devido total e parte da pessoa, nos dois períodos
  const clientes = {};
  const cli = (it) => (clientes[chaveCliente(it)] ||= { chave: chaveCliente(it), cliente: nomeDe(chaveCliente(it), it.cliente), contratos: new Set(), refPrev: 0, refCur: 0, pPrev: 0, pCur: 0, extraPrev: 0, extraCur: 0, alocPrev: [], alocCur: [] });
  for (const [lista, lado] of [[prev.ref, 'Prev'], [cur.ref, 'Cur']]) {
    for (const it of lista) {
      const c = cli(it);
      const w = pesoDe(it, pessoa);
      if (it.tipo === 'fixo') { c[`ref${lado}`] += it.valor; c[`p${lado}`] += it.valor * w; c[`aloc${lado}`].push(it); c.contratos.add(it.contrato); }
      else c[`extra${lado}`] += it.valor * w;
    }
  }
  const novos = [], saidas = [], variacoes = [], transferencias = [], extras = [];
  let vNovos = 0, vSaidas = 0, vVar = 0, vTransf = 0, vExtras = 0;
  const resumoAloc = (lista) => Object.entries(porPessoa(lista)).sort((a, b) => b[1] - a[1]).map(([nome, v]) => ({ pessoa: nome, valor: arred(v) }));
  for (const c of Object.values(clientes)) {
    const base = { chave: c.chave, cliente: c.cliente, contratos: [...c.contratos], alocAntes: resumoAloc(c.alocPrev), alocAgora: resumoAloc(c.alocCur) };
    const ms = mesesCom(c.chave);
    const wCur = c.refCur > ZERO ? c.pCur / c.refCur : 0, wPrev = c.refPrev > ZERO ? c.pPrev / c.refPrev : 0;
    if (c.refPrev < ZERO && c.refCur > ZERO) {
      if (c.pCur > ZERO) {
        const mes = ms.find(m => m >= iniCur) || iniCur;
        const cheio = arred(mensalMedio(c.chave, iniCur, fimCur) * nMeses * wCur);
        novos.push({ ...base, valor: arred(c.pCur), voltou: ms[0] < iniPrev, mes, rotuloMes: fmtMes(mes), parcial: mes > iniCur, cheio });
        vNovos += c.pCur;
      }
    } else if (c.refPrev > ZERO && c.refCur < ZERO) {
      if (c.pPrev > ZERO) {
        const mes = [...ms].reverse().find(m => m <= fimPrev) || fimPrev;
        const cheio = arred(-mensalMedio(c.chave, iniPrev, fimPrev) * nMeses * wPrev);
        saidas.push({ ...base, valor: arred(-c.pPrev), mes, rotuloMes: fmtMes(mes), parcialAntes: mes < fimPrev, cheio });
        vSaidas -= c.pPrev;
      }
    } else if (c.refPrev > ZERO && c.refCur > ZERO && ms.length && ms[ms.length - 1] < fimCur && ms[ms.length - 1] >= iniCur) {
      // saiu no meio do período atual: a queda é saída (período incompleto); o resto aparece no próximo período
      const mes = ms[ms.length - 1], d = c.pCur - c.pPrev;
      if (Math.abs(d) > ZERO) {
        saidas.push({ ...base, valor: arred(d), mes, rotuloMes: fmtMes(mes), parcial: true, cheio: arred(-(mensalMedio(c.chave, iniPrev, fimPrev) || mensalMedio(c.chave, iniCur, fimCur)) * nMeses * (wPrev || wCur)) });
        vSaidas += d;
      }
    } else if (c.refPrev > ZERO && c.refCur > ZERO && ms.length && ms[0] > iniPrev && ms[0] <= fimPrev) {
      // entrou no meio do período anterior: o aumento agora é a entrada completando o período
      const mes = ms[0], d = c.pCur - c.pPrev;
      if (Math.abs(d) > ZERO) {
        novos.push({ ...base, valor: arred(d), mes, rotuloMes: fmtMes(mes), completando: true, cheio: arred(mensalMedio(c.chave, iniCur, fimCur) * nMeses * wCur) });
        vNovos += d;
      }
    } else if (c.refPrev > ZERO && c.refCur > ZERO) {
      const variacao = (c.refCur - c.refPrev) * wCur, transf = c.refPrev * (wCur - wPrev);
      if (Math.abs(variacao) > ZERO) { variacoes.push({ ...base, valor: arred(variacao), antes: arred(c.refPrev * wCur), agora: arred(c.pCur) }); vVar += variacao; }
      if (Math.abs(transf) > ZERO) { transferencias.push({ ...base, valor: arred(transf), antes: arred(c.pPrev), agora: arred(c.refPrev * wCur) }); vTransf += transf; }
    }
    const dx = c.extraCur - c.extraPrev;
    if (c.extraCur > ZERO || c.extraPrev > ZERO) { extras.push({ ...base, valor: arred(dx), antes: arred(c.extraPrev), agora: arred(c.extraCur) }); vExtras += dx; }
  }
  const sobra = (v) => arred(somaPeso(v.base, pessoa) - somaPeso(v.ref, pessoa));
  const vAtrasos = arred(sobra(cur) - sobra(prev));
  const ponte = [
    { id: 'novos', nome: 'Novos clientes', valor: arred(vNovos) },
    { id: 'saidas', nome: 'Saídas', valor: arred(vSaidas) },
    { id: 'variacoes', nome: 'Variação de valor', valor: arred(vVar) },
    ...(pessoa ? [{ id: 'transferencias', nome: 'Mudança de atendente', valor: arred(vTransf) }] : []),
    { id: 'extras', nome: 'Extras', valor: arred(vExtras) },
    ...(regime === 'caixa' ? [{ id: 'atrasos', nome: 'Atrasos', valor: vAtrasos }] : []),
  ];
  const ord = (l) => l.sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor) || a.cliente.localeCompare(b.cliente));
  const ordAbs = (l) => l.sort((a, b) => b.agora - a.agora || a.cliente.localeCompare(b.cliente));

  const listaItens = (lista) => lista.map(it => ({ ...it, valorPessoa: arred(it.valor * pesoDe(it, pessoa)) })).filter(it => it.valorPessoa > ZERO)
    .sort((a, b) => (a.venc || '').localeCompare(b.venc || '') || a.cliente.localeCompare(b.cliente));
  const caixa = regime === 'caixa' ? {
    inadimplencia: {
      fixo: somaPeso(cur.inad, pessoa, it => it.tipo === 'fixo'), extra: somaPeso(cur.inad, pessoa, it => it.tipo === 'extra'),
      emAberto: somaPeso(cur.inad, pessoa, it => !it.pago), itens: listaItens(cur.inad),
      anterior: somaPeso(prev.inad, pessoa),
    },
    aVencer: { total: somaPeso(cur.aVencer, pessoa), itens: listaItens(cur.aVencer) },
    foraDoPeriodo: {
      atrasados: somaPeso(cur.atrasados, pessoa), adiantados: somaPeso(cur.adiantados, pessoa), pagosAntes: somaPeso(cur.pagosAntes, pessoa),
      itensAtrasados: listaItens(cur.atrasados),
    },
  } : {};

  // Pessoas: quanto do período é de cada uma e o que mudou (cada uma com a sua própria ponte)
  let pessoas = [];
  if (!pessoa && comPessoas) {
    const nomes = [...new Set([...pessoasDosItens([...cur.base, ...prev.base, ...cur.ref, ...prev.ref]), SEM_ATENDENTE])];
    pessoas = nomes.map(n => {
      const a = analisar(itens, { periodo, comparado, regime, agrupar, hoje, pessoa: n, comPessoas: false });
      const nClientes = new Set(cur.ref.filter(it => it.tipo === 'fixo' && pesoDe(it, n) > 0).map(chaveCliente)).size;
      return { pessoa: n, atual: a.atual, anterior: a.anterior, ponte: a.ponte, nClientes, inadimplencia: a.inadimplencia ? arred(a.inadimplencia.fixo + a.inadimplencia.extra) : null };
    }).filter(p => p.atual.total > ZERO || p.anterior.total > ZERO);
  }

  return {
    periodo, comparado, regime, pessoa, atual, anterior,
    diferenca: arred(atual.total - anterior.total),
    ponte, clientes: { novos: ord(novos), saidas: ord(saidas), variacoes: ord(variacoes), transferencias: ord(transferencias), extras: ordAbs(extras) },
    ...caixa, pessoas,
  };
}

// Série para o gráfico de tendência: [{ periodo, fixo, extra, inadimplente }]
export function serie(itens, { periodos, regime = 'competencia', agrupar = 'mes', hoje, pessoa = null }) {
  return periodos.map(p => {
    const v = valoresDoPeriodo(itens, p, { regime, agrupar, hoje });
    return {
      periodo: p,
      fixo: somaPeso(v.base, pessoa, it => it.tipo === 'fixo'),
      extra: somaPeso(v.base, pessoa, it => it.tipo === 'extra'),
      inadimplente: regime === 'caixa' ? somaPeso(v.inad, pessoa) : 0,
    };
  });
}

// Frases do resumo ("por que mudou"): os maiores motivos, com nomes
export function motivos(a, { max = 4 } = {}) {
  const fatos = [];
  for (const n of a.clientes.novos) fatos.push({ valor: n.valor, texto: n.completando ? `${n.cliente} completando o período (entrou em ${n.rotuloMes})` : `${n.voltou ? 'volta' : 'entrada'} de ${n.cliente}${n.parcial ? ` em ${n.rotuloMes} (período incompleto)` : ''}` });
  for (const s of a.clientes.saidas) fatos.push({ valor: s.valor, texto: `saída de ${s.cliente}${s.parcial ? ` em ${s.rotuloMes} (período incompleto)` : s.parcialAntes ? ` (último mês: ${s.rotuloMes})` : ''}` });
  const p = Object.fromEntries(a.ponte.map(x => [x.id, x.valor]));
  if (Math.abs(p.variacoes || 0) > ZERO) fatos.push({ valor: p.variacoes, texto: p.variacoes > 0 ? 'reajustes / aumento de valor de quem continuou' : 'redução de valor de quem continuou' });
  if (Math.abs(p.transferencias || 0) > ZERO) fatos.push({ valor: p.transferencias, texto: p.transferencias > 0 ? 'clientes que passaram a ser atendidos (ou divididos) com esta pessoa' : 'clientes que passaram para outra pessoa (ou foram divididos)' });
  if (Math.abs(p.extras || 0) > ZERO) fatos.push({ valor: p.extras, texto: p.extras > 0 ? 'mais extras' : 'menos extras' });
  if (Math.abs(p.atrasos || 0) > ZERO) fatos.push({ valor: p.atrasos, texto: p.atrasos > 0 ? 'atrasos: entrou mais parcela atrasada do que ficou em aberto (comparado ao outro período)' : 'atrasos: mais parcelas venceram e não foram pagas no período (comparado ao outro período)' });
  return fatos.sort((x, y) => Math.abs(y.valor) - Math.abs(x.valor)).slice(0, max);
}

// Linha do tempo: cada período contra o anterior, em sequência (tri a tri, semestre a semestre…).
// → [{ periodo, atual, anterior, diferenca, ponte, novos, saidas }] — o primeiro vem só com o total (sem ponte)
export function linhaDoTempo(itens, { periodos, regime = 'competencia', agrupar = 'mes', hoje, pessoa = null }) {
  return periodos.map((p, i) => {
    const comparado = periodoAnterior(p);
    const a = analisar(itens, { periodo: p, comparado, regime, agrupar, hoje, pessoa, comPessoas: false });
    return { periodo: p, comparado, atual: a.atual, anterior: a.anterior, diferenca: a.diferenca, ponte: a.ponte, novos: a.clientes.novos, saidas: a.clientes.saidas, primeiro: i === 0, inadimplente: a.inadimplencia ? arred(a.inadimplencia.fixo + a.inadimplencia.extra) : null };
  });
}

// Matriz para a linha do tempo: linhas = clientes (agrupados em fixo e extra), colunas = períodos.
// Atrasos (informativo, não soma no total): no caixa, o que venceu no período e não entrou nele; na competência, o
// faturado no período que já venceu e segue em aberto hoje.
// Entrada/saída de cliente de fixo (pelos meses de competência): marcada no período em que aconteceu, com `parcial`
// quando foi no meio dele. Cliente que segue com parcelas lançadas para frente não é saída.
// → { periodos, total: {p}, fixo: { total, atrasos, clientes: [...] }, extra: { ... } }
// Antes de jan/2025 o painel não tem os recebimentos completos (2025 foi montado do extrato): cliente que já aparece
// no primeiro mês não é marcado como entrada.
export const INICIO_DADOS = '2025-01';
export function matrizClientes(itens, { periodos, regime = 'competencia', agrupar = 'mes', hoje, pessoa = null }) {
  const vs = Object.fromEntries(periodos.map(p => [p, valoresDoPeriodo(itens, p, { regime, agrupar, hoje })]));
  const contagemNomes = {};
  for (const it of itens) { const k = chaveCliente(it); (contagemNomes[k] ||= {})[it.cliente] = (contagemNomes[k][it.cliente] || 0) + 1; }
  const nomeDe = (k) => Object.entries(contagemNomes[k] || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const ultimoMesDados = itens.reduce((m, it) => (it.comp.slice(0, 7) > m ? it.comp.slice(0, 7) : m), '');
  const meses = {};
  for (const it of itens) if (it.tipo === 'fixo') { const m = (meses[chaveCliente(it)] ||= {}); const k = it.comp.slice(0, 7); m[k] = (m[k] || 0) + it.valor; }
  const proxMes = (m) => { const [a, b] = m.split('-').map(Number); return b === 12 ? `${a + 1}-01` : `${a}-${String(b + 1).padStart(2, '0')}`; };
  const marcas = (k) => {
    const ms = Object.keys(meses[k] || {}).filter(m => meses[k][m] > ZERO).sort();
    const out = {};
    ms.forEach((m, i) => {
      const p = periodoDe(`${m}-01`, agrupar);
      if ((i === 0 && m > INICIO_DADOS) || (i > 0 && ms[i - 1] !== periodoAnteriorMes(m))) (out[p] ||= {}).entrada = { mes: m, rotulo: rotuloPeriodo(m), parcial: m > inicioPeriodo(p).slice(0, 7), voltou: i > 0 };
      if ((i === ms.length - 1 || ms[i + 1] !== proxMes(m)) && m < ultimoMesDados) (out[p] ||= {}).saida = { mes: m, rotulo: rotuloPeriodo(m), parcial: m < fimPeriodo(p).slice(0, 7) };
    });
    return out;
  };
  // Entrada/saída são do contrato (competência). No caixa o dinheiro pode cair noutro período (atraso): a marca vai
  // para o período mais próximo em que o cliente tem valor na tabela (entrada para frente, saída para trás).
  const marcasNaTabela = (todas, valores) => {
    const out = {};
    const por = (p, campo, passo) => {
      let i = periodos.indexOf(p);
      if (regime === 'caixa') while (i >= 0 && i < periodos.length && !(valores[periodos[i]] > ZERO)) i += passo;
      if (i < 0 || i >= periodos.length) return;
      const ev = todas[p][campo];
      (out[periodos[i]] ||= {})[campo] = periodos[i] === p ? ev : { ...ev, parcial: false };
    };
    for (const p of Object.keys(todas)) {
      if (!periodos.includes(p)) continue;
      if (todas[p].entrada) por(p, 'entrada', 1);
      if (todas[p].saida) por(p, 'saida', -1);
    }
    return out;
  };
  const grupo = (tipo) => {
    const cli = {};
    for (const p of periodos) {
      for (const it of vs[p].base) {
        if (it.tipo !== tipo) continue;
        const w = pesoDe(it, pessoa);
        if (w <= 0) continue;
        const k = chaveCliente(it);
        const c = (cli[k] ||= { chave: k, cliente: nomeDe(k) || it.cliente, valores: {}, total: 0, contratos: new Set(), ultimo: null });
        c.valores[p] = arred((c.valores[p] || 0) + it.valor * w);
        c.total += it.valor * w;
        c.contratos.add(it.contrato);
        if (!c.ultimo || it.comp > c.ultimo.comp) c.ultimo = it;
      }
    }
    const clientes = Object.values(cli).filter(c => c.total > ZERO).map(c => ({
      chave: c.chave, cliente: c.cliente, valores: c.valores, total: arred(c.total), contratos: [...c.contratos],
      aloc: c.ultimo ? c.ultimo.aloc.map(a => ({ pessoa: a.pessoa, pct: a.pct })) : [],
      marcas: tipo === 'fixo' ? marcasNaTabela(marcas(c.chave), c.valores) : {},
    })).sort((a, b) => b.total - a.total || a.cliente.localeCompare(b.cliente));
    const total = Object.fromEntries(periodos.map(p => [p, somaPeso(vs[p].base, pessoa, it => it.tipo === tipo)]));
    const atrasos = Object.fromEntries(periodos.map(p => {
      const lista = regime === 'caixa' ? vs[p].inad : vs[p].base.filter(it => !it.pago && it.aberto && it.venc && it.venc <= hoje);
      return [p, somaPeso(lista, pessoa, it => it.tipo === tipo)];
    }));
    return { total, atrasos, clientes };
  };
  const fixo = grupo('fixo'), extra = grupo('extra');
  return { periodos, total: Object.fromEntries(periodos.map(p => [p, arred(fixo.total[p] + extra.total[p])])), fixo, extra };
}
function periodoAnteriorMes(m) { const [a, b] = m.split('-').map(Number); return b === 1 ? `${a - 1}-12` : `${a}-${String(b - 1).padStart(2, '0')}`; }

// ── História: o fixo por mês, quem mexeu nele e a carteira de cada pessoa ───
// Trabalha sempre com o valor MENSAL do fixo pela competência (o que o contrato vale naquele mês), porque é ele que
// muda quando um cliente entra, sai, reajusta ou troca de atendente.
const mesSeguinte = (m) => { const [a, b] = m.split('-').map(Number); return b === 12 ? `${a + 1}-01` : `${a}-${String(b + 1).padStart(2, '0')}`; };
export function mesesEntre(de, ate) { const out = []; for (let m = de; m <= ate; m = mesSeguinte(m)) out.push(m); return out; }

// Até que mês vão os totais: o mês atual, ou o fim do intervalo se ele já acabou, ainda não começou ou inclui um ano
// que ainda vai começar (aí a previsão entra na conta).
const fimDosTotais = (de, ate, mesHoje) => (de > mesHoje || ate < mesHoje || ate.slice(0, 4) > mesHoje.slice(0, 4) ? ate : mesHoje);

function niveisFixo(itens, meses) {
  const cli = {};
  for (const it of itens) {
    if (it.tipo !== 'fixo') continue;
    const c = (cli[chaveCliente(it)] ||= { nomes: {}, bruto: {}, peso: {} });
    const m = it.comp.slice(0, 7);
    c.nomes[it.cliente] = (c.nomes[it.cliente] || 0) + 1;
    c.bruto[m] = (c.bruto[m] || 0) + it.valor;
    const w = (c.peso[m] ||= {});
    let resto = 100;
    for (const a of it.aloc) { w[a.pessoa] = (w[a.pessoa] || 0) + it.valor * a.pct; resto -= a.pct; }
    if (resto > 0.01) w[SEM_ATENDENTE] = (w[SEM_ATENDENTE] || 0) + it.valor * resto;
  }
  return Object.entries(cli).map(([chave, c]) => {
    const b = (m) => c.bruto[m] || 0;
    const valor = {}, parte = {};
    let ultima = null;
    for (const m of meses) {
      valor[m] = arred(b(m));
      const soma = Object.values(c.peso[m] || {}).reduce((t, x) => t + x, 0);
      // mês sem lançamento: vale a divisão do mês anterior
      if (soma > 0) ultima = Object.fromEntries(Object.entries(c.peso[m]).map(([p, x]) => [p, x / soma]));
      parte[m] = ultima || { [SEM_ATENDENTE]: 1 };
    }
    return { chave, cliente: nomeLimpo(Object.entries(c.nomes).sort((x, y) => y[1] - x[1])[0][0]), valor, parte };
  });
}

// O que mudou num cliente entre dois meses, na visão de uma pessoa (null = escritório todo).
// tipos: entrou | saiu | valor (reajuste/desconto) | recebeu | passou (troca de atendente; `com` = as outras pessoas)
function mudancas(c, de, ate, pessoa) {
  const v0 = c.valor[de] || 0, v1 = c.valor[ate] || 0;
  const w = (m) => (pessoa ? c.parte[m]?.[pessoa] || 0 : 1);
  const base = { chave: c.chave, cliente: c.cliente };
  const out = [];
  if (v0 <= ZERO && v1 <= ZERO) return out;
  if (v0 <= ZERO) out.push({ ...base, tipo: 'entrou', valor: v1 * w(ate) });
  else if (v1 <= ZERO) out.push({ ...base, tipo: 'saiu', valor: -v0 * w(de) });
  else {
    out.push({ ...base, tipo: 'valor', valor: (v1 - v0) * w(de) });
    const dif = v1 * (w(ate) - w(de));
    if (pessoa) {
      const com = [...new Set([...Object.keys(c.parte[de]), ...Object.keys(c.parte[ate])])].filter(p => p !== pessoa)
        .map(p => [p, (c.parte[ate][p] || 0) - (c.parte[de][p] || 0)]).filter(([, d]) => d * dif < 0 && Math.abs(d) > 0.005)
        .sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).map(([p]) => p);
      out.push({ ...base, tipo: dif > 0 ? 'recebeu' : 'passou', valor: dif, com });
    }
  }
  return out.map(x => ({ ...x, valor: arred(x.valor) })).filter(x => Math.abs(x.valor) >= 1);
}

// → { base, fim, meses, trilhas: [{ pessoa (null = total), antes, depois, meses: { m: valor }, porPessoa (só no total),
//     eventos: [{ mes, tipo, cliente, valor, com }], saldo: [mudanças líquidas de base a fim], passagem: [clientes que
//     entraram e saíram no caminho] }] } — depois − antes = soma do saldo = soma dos eventos até `fim`.
export function historia(itens, { de, ate, hoje }) {
  const antesDe = periodoAnterior(de);
  const base = de <= INICIO_DADOS ? de : antesDe;
  const mesHoje = hoje.slice(0, 7);
  const fim = fimDosTotais(de, ate, mesHoje);
  const meses = mesesEntre(de, ate);
  const todos = mesesEntre(base, ate);
  const clientes = niveisFixo(itens, todos);
  const pessoas = [...new Set(clientes.flatMap(c => todos.filter(m => c.valor[m] > ZERO).flatMap(m => Object.keys(c.parte[m]))))]
    .sort((a, b) => (a === SEM_ATENDENTE) - (b === SEM_ATENDENTE) || a.localeCompare(b));
  const doMes = (m, pessoa) => arred(clientes.reduce((t, c) => t + c.valor[m] * (pessoa ? c.parte[m][pessoa] || 0 : 1), 0));
  const trilha = (pessoa) => {
    const eventos = todos.slice(1).flatMap((m, i) => clientes.flatMap(c => mudancas(c, todos[i], m, pessoa)).map(e => ({ ...e, mes: m, futuro: m > mesHoje })));
    eventos.sort((a, b) => a.mes.localeCompare(b.mes) || Math.abs(b.valor) - Math.abs(a.valor));
    const saldo = clientes.flatMap(c => mudancas(c, base, fim, pessoa)).map(s => {
      const doCliente = eventos.filter(e => e.chave === s.chave && e.mes <= fim);
      const mesmos = doCliente.filter(e => e.tipo === s.tipo);
      const es = mesmos.length ? mesmos : doCliente;
      return { ...s, meses: [...new Set(es.map(e => e.mes))], futuro: (es.length ? es[es.length - 1].mes : fim) > mesHoje };
    }).sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));
    const passagem = clientes.filter(c => !(c.valor[base] > ZERO) && !(c.valor[fim] > ZERO))
      .map(c => ({ cliente: c.cliente, meses: todos.filter(m => m <= fim && c.valor[m] * (pessoa ? c.parte[m][pessoa] || 0 : 1) > ZERO) })).filter(c => c.meses.length);
    return {
      pessoa, antes: doMes(base, pessoa), depois: doMes(fim, pessoa),
      meses: Object.fromEntries(meses.map(m => [m, doMes(m, pessoa)])), eventos, saldo, passagem,
      ...(pessoa ? {} : { porPessoa: Object.fromEntries(pessoas.map(p => [p, Object.fromEntries(meses.map(m => [m, doMes(m, p)]))])) }),
    };
  };
  return { base, fim, mesHoje, meses, pessoas, trilhas: [null, ...pessoas].map(trilha) };
}

// Nome para mostrar de quem não está cadastrado: sem CAIXA ALTA e sem Ltda/ME/S.A.
const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
export function nomeLimpo(n) {
  const s = String(n || '').replace(/[\s,]+(ltda|me|epp|eireli|s\/?a|s\.a\.?)\.?(?=\s|$)/gi, '').trim();
  if (/[a-zà-ú]/.test(s) || !/[A-ZÀ-Ú]{4}/.test(s)) return s.replace(/ E /g, ' e ');
  return s.toLowerCase().split(/\s+/).map((p, i) => (i && MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1))).join(' ');
}
// sem cadastro, as 3 primeiras palavras juntam variações do pagador ("… Mata Sul Ltda" e "… Mata Sul S/A")
const chaveExtra = (it) => it.clienteId || `nome:${normNome(it.cliente).split(' ').slice(0, 3).join(' ')}`;

const emDobro = (it) => /pago em dobro/i.test(it.contrato);

// ── Extras: quem trouxe, mês a mês, e contra os mesmos meses do ano anterior ─
// → { total, antes (null se não der para comparar), dobro (parte que é pagamento em dobro), meses: [{ mes, total, inad,
//     porPessoa, itens }], clientes: [{ cliente, valor, antes, meses, servicos }], pessoas: [{ pessoa, valor, antes }] }
// Totais até `fim` (ver fimDosTotais).
export function extrasDoPeriodo(itens, { de, ate, hoje, regime = 'competencia', pessoa = null, comparar = true }) {
  const mesHoje = hoje.slice(0, 7);
  const fim = fimDosTotais(de, ate, mesHoje);
  const extras = itens.filter(it => it.tipo === 'extra' && pesoDe(it, pessoa) > 0);
  const clientes = {}, pessoas = {};
  const somar = (lista, campo, mes) => {
    for (const it of lista) {
      const v = it.valor * pesoDe(it, pessoa);
      const c = (clientes[chaveExtra(it)] ||= { chave: chaveExtra(it), cliente: nomeLimpo(it.cliente), valor: 0, antes: 0, dobro: 0, meses: [], servicos: new Set() });
      c[campo] += v;
      if (campo === 'valor') { if (!c.meses.includes(mes)) c.meses.push(mes); c.servicos.add(it.contrato); if (emDobro(it)) c.dobro += v; }
      for (const [p, x] of Object.entries(pessoa ? { [pessoa]: v } : porPessoa([it]))) (pessoas[p] ||= { pessoa: p, valor: 0, antes: 0 })[campo] += x;
    }
  };
  const doMes = (m) => valoresDoPeriodo(extras, m, { regime, agrupar: 'mes', hoje });
  let dobro = 0;
  const meses = mesesEntre(de, ate).map(mes => {
    const v = doMes(mes);
    if (mes <= fim) somar(v.base, 'valor', mes);
    const porItem = v.base.map(it => ({ chave: chaveExtra(it), cliente: nomeLimpo(it.cliente), valor: arred(it.valor * pesoDe(it, pessoa)), servico: it.contrato, dobro: emDobro(it), aloc: it.aloc }))
      .sort((a, b) => b.valor - a.valor);
    if (mes <= fim) dobro += porItem.filter(x => x.dobro).reduce((t, x) => t + x.valor, 0);
    return { mes, total: somaPeso(v.base, pessoa), inad: somaPeso(v.inad, pessoa), porPessoa: pessoa ? { [pessoa]: somaPeso(v.base, pessoa) } : porPessoa(v.base), itens: porItem };
  });
  const compara = comparar && periodoAnterior(de, 'ano') >= INICIO_DADOS && fim <= mesHoje;
  if (compara) for (const m of mesesEntre(de, fim)) somar(doMes(periodoAnterior(m, 'ano')).base, 'antes');
  const total = arred(Object.values(clientes).reduce((t, c) => t + c.valor, 0));
  const antes = compara ? arred(Object.values(clientes).reduce((t, c) => t + c.antes, 0)) : null;
  return {
    total, antes, dobro: arred(dobro), meses, fim,
    clientes: Object.values(clientes).map(c => ({ ...c, valor: arred(c.valor), antes: arred(c.antes), dobro: arred(c.dobro), servicos: [...c.servicos] })).sort((a, b) => b.valor - a.valor || b.antes - a.antes),
    pessoas: Object.values(pessoas).map(p => ({ ...p, valor: arred(p.valor), antes: arred(p.antes) }))
      .sort((a, b) => (a.pessoa === SEM_ATENDENTE) - (b.pessoa === SEM_ATENDENTE) || a.pessoa.localeCompare(b.pessoa)),
  };
}
