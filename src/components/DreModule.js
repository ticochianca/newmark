'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { carregarDadosDre } from '@/lib/dreDados';
import { IconeRecarregar, IconeLapis } from '@/components/Icones';
import { ModalCategorias } from '@/components/PlanoContasUI';
import { NOMES_SECAO, ORDEM_SECOES, lancamentosDre, montarDre, listarPeriodos, rotuloPeriodo, lancamentosDaCelula, csvDre, fimPeriodo, saldosPorPeriodo, periodoDe, separarDesconsiderados, categoriasDosLancamentos } from '@/lib/dre.mjs';
import { apiFetch } from '@/lib/apiFetch';
import { hojeBrasil } from '@/lib/saldo.mjs';
import { investidoNasDatas } from '@/lib/investimentos.mjs';

// DRE: linhas = receitas (contratos por cliente, avulsos, ISS retido) e despesas (categoria > subcategoria do plano
// de contas, com rateio); colunas = meses, trimestres, semestres ou anos. Só Administrador.
// Regime de caixa (padrão): pelo dia em que o dinheiro entrou/saiu. Competência: mês de referência da parcela e
// vencimento da conta (inclui contas programadas). Clique numa célula para ver os lançamentos; clique num lançamento
// de conta a pagar para editar categoria (ou rateio), descrição e observação.
// Projeção (opcional): soma o que ainda vai entrar e sair (parcelas a receber, contas programadas, recorrentes ainda
// sem conta), destacado como previsto. Linha de saldo bancário: real nos períodos fechados, projetado nos demais.

const fmt = (v) => (v == null ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtCel = (v) => (!v ? '–' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }));
const fmtData = (d) => (d ? new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '-');
const anoAtual = new Date().getFullYear();

// Anos que dá para marcar (liga/desliga, sempre em sequência). 2025 é o primeiro com dados; o último é o ano que vem.
const ANOS = Array.from({ length: anoAtual + 1 - 2025 + 1 }, (_, i) => 2025 + i);
// Meses para as datas exatas (select em vez de <input type="month">, que o Safari não tem)
const MESES = ANOS.flatMap(a => Array.from({ length: 12 }, (_, i) => `${a}-${String(i + 1).padStart(2, '0')}`));

// carregar: só para prévia/testes; por padrão lê do Supabase com a sessão do usuário (RLS de admin)
export default function DreModule({ carregar = () => carregarDadosDre(supabase), podeEditar = false }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [regime, setRegime] = useState('caixa');
  const [agrupar, setAgrupar] = useState('mes');
  const [[anoDe, anoAte], setAnos] = useState([anoAtual, anoAtual]); // primeiro e último ano marcados
  const [faixa, setFaixa] = useState(null); // datas exatas: { de, ate } em meses
  const [de, ate] = faixa ? [faixa.de, faixa.ate] : [`${anoDe}-01`, `${anoAte}-12`];
  const [abertos, setAbertos] = useState(() => new Set(['receita', 'despesa']));
  const [celula, setCelula] = useState(null);   // { linha, periodo } — os lançamentos são recalculados a cada carga
  const [editando, setEditando] = useState(null); // conta a pagar aberta para edição
  const [projetar, setProjetar] = useState(false);
  const [projReceitas, setProjReceitas] = useState('futuras');   // nenhuma | futuras | com_atrasadas
  const [projDespesas, setProjDespesas] = useState('futuras');   // nenhuma | futuras | com_vencidas
  const [projRecorrentes, setProjRecorrentes] = useState(true);
  const [projDistribuicao, setProjDistribuicao] = useState(true);
  const [saldo, setSaldo] = useState(null);     // { saldo_hoje, saldos: { data: valor } }
  const [erroSaldo, setErroSaldo] = useState('');
  const [fora, setFora] = useState(() => new Set());   // categorias desconsideradas do resultado ('secao|Grupo' ou 'secao|Grupo|Sub')
  const [filtroAberto, setFiltroAberto] = useState(false);
  const [foraAbertos, setForaAbertos] = useState(() => new Set()); // categorias com as subcategorias à mostra no filtro
  const filtroRef = useRef(null);
  const hoje = hojeBrasil();

  const recarregar = () => {
    setCarregando(true);
    setErro('');
    return carregar()
      .then(d => { setDados(d); })
      .catch(e => { setErro(e.message || String(e)); })
      .finally(() => setCarregando(false));
  };
  useEffect(() => {
    let vivo = true;
    carregar()
      .then(d => { if (vivo) setDados(d); })
      .catch(e => { if (vivo) setErro(e.message || String(e)); })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Marca/desmarca um ano (mesma regra da tela de Recebimentos): sempre em sequência e sobra pelo menos um. Com as datas
  // exatas abertas, clicar num ano volta para os anos, só com ele marcado.
  const alternarAno = (x) => {
    let novo;
    if (faixa) novo = [x, x];
    else if (x < anoDe || x > anoAte) novo = [Math.min(x, anoDe), Math.max(x, anoAte)];
    else if (anoDe === anoAte) novo = [anoDe, anoAte];
    else novo = x === anoDe ? [anoDe + 1, anoAte] : [anoDe, x - 1];
    setFaixa(null);
    setAnos(novo);
    if (novo[1] > anoAtual) setProjetar(true); // ano que ainda não começou só faz sentido com projeção
  };
  const abrirFaixa = () => setFaixa(faixa ? null : { de, ate });
  // "de" depois de "até": o outro acompanha
  const mudarFaixa = (campo, v) => setFaixa(f => {
    const n = { ...f, [campo]: v };
    if (n.de > n.ate) { if (campo === 'de') n.ate = v; else n.de = v; }
    return n;
  });

  const projecao = useMemo(
    () => (projetar ? { hoje, ate, receitas: projReceitas, despesas: projDespesas, recorrentes: projRecorrentes, distribuicao: projDistribuicao } : null),
    [projetar, hoje, ate, projReceitas, projDespesas, projRecorrentes, projDistribuicao],
  );
  const lancamentosTodos = useMemo(() => (dados ? lancamentosDre({ ...dados, regime, projecao }) : []), [dados, regime, projecao]);
  const periodos = useMemo(() => (de && ate && de <= ate ? listarPeriodos(de, ate, agrupar) : []), [de, ate, agrupar]);
  // Categorias desconsideradas saem das linhas e do resultado (o saldo bancário continua com tudo)
  const { mantidos: lancamentos, fora: lancFora } = useMemo(() => separarDesconsiderados(lancamentosTodos, fora), [lancamentosTodos, fora]);
  const noPeriodo = useMemo(() => { const ps = new Set(periodos); return (l) => ps.has(periodoDe(l.data, agrupar)); }, [periodos, agrupar]);
  const categorias = useMemo(() => categoriasDosLancamentos(lancamentosTodos.filter(noPeriodo), { ordemGrupos: dados?.ordemGrupos }), [lancamentosTodos, noPeriodo, dados]);
  const resumoFora = useMemo(() => [...fora].map(k => {
    const [sec, g, sub] = k.split('|');
    const total = lancFora.filter(l => noPeriodo(l) && l.secao === sec && l.grupo === g && (!sub || l.sub === sub)).reduce((t, l) => t + l.valor, 0);
    return { chave: k, secao: sec, nome: sub ? `${g} › ${sub}` : g, total: Math.round(total * 100) / 100 };
  }), [fora, lancFora, noPeriodo]);
  const alternarFora = (k) => setFora(f => {
    const n = new Set(f);
    if (n.has(k)) n.delete(k);
    else {
      n.add(k);
      if (k.split('|').length === 2) for (const x of [...n]) if (x.startsWith(k + '|')) n.delete(x); // a categoria inteira cobre as subs
    }
    return n;
  });
  useEffect(() => {
    if (!filtroAberto) return;
    const fechar = (e) => { if (filtroRef.current && !filtroRef.current.contains(e.target)) setFiltroAberto(false); };
    const esc = (e) => { if (e.key === 'Escape') setFiltroAberto(false); };
    document.addEventListener('mousedown', fechar);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fechar); document.removeEventListener('keydown', esc); };
  }, [filtroAberto]);

  // Saldo do banco no fim de cada período já fechado (+ o de hoje)
  const datasSaldo = useMemo(() => periodos.map(fimPeriodo).filter(d => d < hoje).join(','), [periodos, hoje]);
  useEffect(() => {
    let vivo = true;
    // o Inter limita a emissão de token: se a primeira tentativa falhar, tenta de novo uma vez
    const buscar = () => apiFetch(`/api/inter/saldos?datas=${datasSaldo}`)
      .then(async r => {
        const j = await r.json().catch(() => ({ error: r.status === 504 ? 'o banco demorou a responder' : `erro ${r.status}` }));
        if (!r.ok) throw new Error(j.error || r.statusText);
        return j;
      });
    buscar()
      .catch(() => new Promise(ok => setTimeout(ok, 8000)).then(() => (vivo ? buscar() : null)))
      .then(j => { if (vivo && j) { setSaldo(j); setErroSaldo(''); } })
      .catch(e => { if (vivo) setErroSaldo(e.message || String(e)); });
    return () => { vivo = false; };
  }, [datasSaldo]);
  const saldos = useMemo(() => {
    if (!saldo || !dados) return null;
    // a projeção do saldo é sempre pela data de caixa, qualquer que seja o regime da tabela
    const previstosCaixa = projecao ? (regime === 'caixa' ? lancamentosTodos : lancamentosDre({ ...dados, regime: 'caixa', projecao })) : null;
    return saldosPorPeriodo({ periodos, hoje, saldoHoje: saldo.saldo_hoje, saldosReais: saldo.saldos, previstosCaixa });
  }, [saldo, dados, projecao, regime, lancamentosTodos, periodos, hoje]);
  // Investimentos (posição estimada, líquida de IR) na mesma data do saldo de cada período
  const fimMax = periodos.length ? fimPeriodo(periodos[periodos.length - 1]) : hoje;
  const [invest, setInvest] = useState(null);
  useEffect(() => {
    let vivo = true;
    apiFetch(`/api/investimentos?projetar_ate=${fimMax > hoje ? fimMax : hoje}`).then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(j => { if (vivo) setInvest(j?.investimentos?.length ? j : null); });
    return () => { vivo = false; };
  }, [fimMax, hoje]);
  const investidos = useMemo(() => {
    if (!invest) return null;
    const dataDe = p => (!saldos?.[p] || saldos[p].tipo === 'hoje' || fimPeriodo(p) > hoje && !projecao ? hoje : fimPeriodo(p));
    const v = investidoNasDatas(invest.porDia, periodos.map(dataDe));
    return Object.fromEntries(periodos.map(p => [p, v[dataDe(p)]]));
  }, [invest, saldos, periodos, hoje, projecao]);
  const dre = useMemo(
    () => (dados && periodos.length ? montarDre(lancamentos, { periodos, agrupar, ordemGrupos: dados.ordemGrupos, ordemSubs: dados.ordemSubs }) : null),
    [dados, lancamentos, periodos, agrupar],
  );

  const visivel = (l) => {
    if (!l.pai) return true;
    if (!abertos.has(l.pai)) return false;
    const avo = l.pai.split('|')[0];
    return l.pai === avo || abertos.has(avo);
  };
  const temFilhos = (l) => l.tipo === 'secao' || (l.tipo === 'grupo' && !l.folha);
  const alternar = (id) => setAbertos(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const expandirTudo = () => setAbertos(new Set(dre.linhas.filter(temFilhos).map(l => l.id)));
  const recolherTudo = () => setAbertos(new Set());

  const exportar = () => {
    const linhaSaldo = saldos && { nivel: 0, tipo: 'saldo', nome: 'Saldo bancário (fim do período)', valores: Object.fromEntries(dre.periodos.map(p => [p, saldos[p]?.valor ?? null])), total: null };
    const extras = linhaSaldo ? [linhaSaldo] : [];
    if (investidos) {
      extras.push({ nivel: 0, tipo: 'saldo', nome: 'Investimentos (líquido de IR, estimado)', valores: Object.fromEntries(dre.periodos.map(p => [p, investidos[p] ?? null])), total: null });
      if (linhaSaldo) extras.push({ nivel: 0, tipo: 'saldo', nome: 'Saldo total (conta + investimentos)', valores: Object.fromEntries(dre.periodos.map(p => [p, saldos[p] ? Math.round((saldos[p].valor + (investidos[p] || 0)) * 100) / 100 : null])), total: null });
    }
    const blob = new Blob(['﻿' + csvDre({ ...dre, linhas: [...dre.linhas, ...extras] })], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `DRE_${regime}${projetar ? '_projetada' : ''}${fora.size ? '_com_exclusoes' : ''}_${de}_a_${ate}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const abrirCelula = (l, periodo) => {
    if (l.tipo === 'resultado' || l.tipo === 'margem') return;
    const itens = lancamentosDaCelula(lancamentos, l, periodo, agrupar, periodos);
    if (itens.length) setCelula({ linha: l, periodo });
  };

  const itensCelula = celula ? lancamentosDaCelula(lancamentos, celula.linha, celula.periodo, agrupar, periodos) : [];
  const abrirConta = (id) => {
    const conta = dados?.contas.find(c => c.id === id);
    if (conta) setEditando(conta);
  };
  const semCategoria = dre?.linhas.find(l => l.id === 'despesa|Sem categoria');

  return (
    <div className="dre">
      <div className="dre-barra">
        <div className="dre-linha">
          <div className="dre-campo">
            <span className="dre-rot">Regime</span>
            <div className="dre-segmento" role="group" aria-label="Regime">
              {[['caixa', 'Caixa'], ['competencia', 'Competência'], ['variavel', 'Variável']].map(([v, r]) => (
                <button key={v} type="button" className={regime === v ? 'ativo' : ''} aria-pressed={regime === v} onClick={() => setRegime(v)}>{r}</button>
              ))}
            </div>
          </div>
          <div className="dre-campo">
            <span className="dre-rot">Colunas</span>
            <div className="dre-segmento" role="group" aria-label="Agrupar por">
              {[['mes', 'Mês'], ['trimestre', 'Trimestre'], ['semestre', 'Semestre'], ['ano', 'Ano']].map(([v, r]) => (
                <button key={v} type="button" className={agrupar === v ? 'ativo' : ''} aria-pressed={agrupar === v} onClick={() => setAgrupar(v)}>{r}</button>
              ))}
            </div>
          </div>
          <div className="dre-campo">
            <span className="dre-rot">Mostrar</span>
            <div className="dre-segmento" role="group" aria-label="Projeção">
              {[[false, 'Realizado'], [true, 'Com projeção']].map(([v, r]) => (
                <button key={r} type="button" className={projetar === v ? 'ativo' : ''} aria-pressed={projetar === v} onClick={() => setProjetar(v)}>{r}</button>
              ))}
            </div>
          </div>
          <div className="dre-acoes">
            <button type="button" className="btn btn-secondary btn-sm" onClick={expandirTudo} disabled={!dre}>Expandir</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={recolherTudo} disabled={!dre}>Recolher</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={exportar} disabled={!dre}>CSV</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={recarregar} disabled={carregando} aria-label="Recarregar" title="Recarregar"><IconeRecarregar /></button>
          </div>
        </div>
        <div className="dre-linha">
          <div className="dre-campo">
            <span className="dre-rot">Período</span>
            <div className="dre-segmento" role="group" aria-label="Período (clique nos anos para marcar ou desmarcar)">
              {ANOS.map(a => {
                const at = !faixa && a >= anoDe && a <= anoAte;
                return <button key={a} type="button" className={at ? 'ativo' : ''} aria-pressed={at} onClick={() => alternarAno(a)} title={a > anoAtual ? 'Ano que vem: liga a projeção' : undefined}>{a}</button>;
              })}
              <button type="button" className={faixa ? 'ativo' : ''} aria-pressed={!!faixa} onClick={abrirFaixa}>Datas exatas</button>
            </div>
          </div>
          {faixa && (
            <div className="dre-campo">
              <span className="dre-rot">De … até</span>
              <div className="ar-faixa">
                <select className="form-control" aria-label="De" value={faixa.de} onChange={e => mudarFaixa('de', e.target.value)}>
                  {MESES.map(m => <option key={m} value={m}>{rotuloPeriodo(m)}</option>)}
                </select>
                <span>até</span>
                <select className="form-control" aria-label="Até" value={faixa.ate} onChange={e => mudarFaixa('ate', e.target.value)}>
                  {MESES.map(m => <option key={m} value={m}>{rotuloPeriodo(m)}</option>)}
                </select>
              </div>
            </div>
          )}
          <div className="dre-campo dre-fora" ref={filtroRef}>
            <span className="dre-rot">Desconsiderar</span>
            <button type="button" className={`btn btn-secondary btn-sm dre-fora-btn ${fora.size ? 'ativo' : ''}`} aria-expanded={filtroAberto} aria-haspopup="true" onClick={() => setFiltroAberto(a => !a)} disabled={!dados}>
              {fora.size ? `${fora.size} conta${fora.size > 1 ? 's' : ''} fora` : 'Nenhuma'} <span aria-hidden="true">▾</span>
            </button>
            {filtroAberto && (
              <div className="dre-fora-pop" role="dialog" aria-label="Contas desconsideradas do resultado">
                <div className="dre-fora-topo">
                  <span>Marque o que deve ficar fora do resultado</span>
                  {fora.size > 0 && <button type="button" className="dre-fora-limpar" onClick={() => setFora(new Set())}>Limpar</button>}
                </div>
                {categorias.length === 0 && <div className="dre-vazio">Nenhum lançamento no período.</div>}
                {ORDEM_SECOES.map(sec => {
                  const cs = categorias.filter(c => c.secao === sec);
                  if (!cs.length) return null;
                  return (
                    <div key={sec} className="dre-fora-secao">
                      <div className="dre-fora-tit">{NOMES_SECAO[sec].replace('(−) ', '')}</div>
                      {cs.map(c => {
                        const kg = `${sec}|${c.grupo}`;
                        const inteira = fora.has(kg);
                        const temSubs = c.subs.length > 1 || c.subs[0] !== c.grupo;
                        const marcadas = c.subs.filter(sub => fora.has(`${kg}|${sub}`)).length;
                        const aberto = foraAbertos.has(kg);
                        return (
                          <div key={kg} className="dre-fora-grupo">
                            <div className="dre-fora-linha">
                              <label className="check-label"><input type="checkbox" checked={inteira} onChange={() => alternarFora(kg)} /> <b>{c.grupo}</b>{marcadas > 0 && !inteira && <span className="dre-fora-cont"> ({marcadas} de {c.subs.length})</span>}</label>
                              {temSubs && (
                                <button type="button" className="dre-fora-abrir" aria-expanded={aberto} onClick={() => setForaAbertos(a => { const n = new Set(a); if (n.has(kg)) n.delete(kg); else n.add(kg); return n; })}>
                                  {aberto ? 'ocultar' : `${c.subs.length} sub${c.subs.length > 1 ? 's' : ''}`} <span aria-hidden="true">{aberto ? '▴' : '▾'}</span>
                                </button>
                              )}
                            </div>
                            {temSubs && aberto && c.subs.map(sub => {
                              const ks = `${kg}|${sub}`;
                              return <label key={ks} className="check-label dre-fora-sub"><input type="checkbox" checked={inteira || fora.has(ks)} disabled={inteira} onChange={() => alternarFora(ks)} /> {sub}</label>;
                            })}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {regime === 'variavel' && (
        <div className="dre-regime-aviso" role="note">
          <b>Regime Variável:</b> a receita é pelo caixa (data em que o dinheiro entrou) e as despesas pela competência (mês a que se referem).
        </div>
      )}

      {projetar && (
        <div className="dre-proj-criterios">
          <span className="dre-proj-tag">Projeção</span>
          <label className="dre-mes">Receitas
            <select className="form-control" value={projReceitas} onChange={e => setProjReceitas(e.target.value)}>
              <option value="futuras">Parcelas a vencer</option>
              <option value="com_atrasadas">A vencer + atrasadas</option>
              <option value="nenhuma">Nenhuma</option>
            </select>
          </label>
          <label className="dre-mes">Despesas
            <select className="form-control" value={projDespesas} onChange={e => setProjDespesas(e.target.value)}>
              <option value="futuras">Contas a vencer</option>
              <option value="com_vencidas">A vencer + vencidas</option>
              <option value="nenhuma">Nenhuma</option>
            </select>
          </label>
          <label className="check-label"><input type="checkbox" checked={projRecorrentes} disabled={projDespesas === 'nenhuma'} onChange={e => setProjRecorrentes(e.target.checked)} /> Recorrentes ainda sem conta gerada</label>
          <label className="check-label"><input type="checkbox" checked={projDistribuicao} onChange={e => setProjDistribuicao(e.target.checked)} /> Distribuição de lucros (jan e jul, média das 2 últimas)</label>
          <span className="dre-proj-leg"><span className="dre-proj-amostra">1.234</span> = inclui valor previsto</span>
        </div>
      )}

      <p className="dre-nota">
        {regime === 'variavel'
          ? 'Variável: receitas pela data de pagamento das parcelas (e recebimentos avulsos); despesas no mês a que se referem, com as mesmas regras da competência (Remuneração e Equipe (PJ) pagas até o dia 10 no mês anterior; DAS e encargos no mês anterior; Variável no último mês do trimestre anterior; distribuição no último mês do semestre anterior).'
          : regime === 'caixa'
          ? 'Regime de caixa: receitas pela data de pagamento das parcelas (e recebimentos avulsos); despesas pelas contas pagas/conciliadas, na data do pagamento.'
          : 'Competência: receitas no mês de referência do serviço; despesas no mês a que se referem — o mês informado na conta ou, sem ele, o vencimento, com estas regras: Remuneração e Equipe (PJ) pagas até o dia 10 contam no mês anterior; DAS e encargos (FGTS, INSS, IRRF), sempre no mês anterior; Variável (trimestral), no último mês do trimestre anterior; distribuição de lucros (semestral), no último mês do semestre anterior.'}
        {projetar && (regime === 'caixa'
          ? ' Projeção: o que vence daqui em diante entra no vencimento; atrasados (se incluídos) entram hoje.'
          : regime === 'variavel'
            ? ' Projeção: parcelas a receber no vencimento (atrasadas, se incluídas, hoje); contas a pagar no mês de referência.'
            : ' Projeção: o que ainda não foi pago/recebido entra no mês de referência.')}
        {' '}2025 foi montado a partir do extrato do Inter, com classificação automática (parte presumida — veja a observação de cada lançamento); antes de 2025 não há despesas.
      </p>

      {resumoFora.length > 0 && (
        <div className="dre-fora-aviso">
          <b>Fora do resultado:</b>{' '}
          {resumoFora.map((r, i) => (
            <span key={r.chave} className="dre-fora-chip">
              {r.nome}{r.secao === 'receita' ? ' (receita)' : ''} · {fmt(r.total)}
              <button type="button" aria-label={`Voltar ${r.nome} para o resultado`} title="Voltar para o resultado" onClick={() => alternarFora(r.chave)}>×</button>
              {i < resumoFora.length - 1 ? ' ' : ''}
            </span>
          ))}
          <span className="dre-fora-nota">O saldo bancário continua considerando tudo.</span>
        </div>
      )}

      {erro && <div className="dre-erro">Não foi possível carregar: {erro}</div>}
      {carregando && !dados && <div className="dre-vazio">Carregando…</div>}
      {de > ate && <div className="dre-erro">O mês inicial é depois do final.</div>}

      {dre && (
        <div className="table-container dre-tabela-wrap">
          <table className="dre-tabela">
            <thead>
              <tr>
                <th className="dre-col-nome">Linha</th>
                {dre.periodos.map(p => <th key={p} className="dre-num">{rotuloPeriodo(p)}{projetar && fimPeriodo(p) >= hoje && <span className="dre-th-prev">{p === hoje.slice(0, 7) ? 'atual + prev.' : 'previsão'}</span>}</th>)}
                <th className="dre-num dre-col-total">Total</th>
              </tr>
            </thead>
            <tbody>
              {dre.linhas.filter(visivel).map(l => {
                const margem = l.tipo === 'margem';
                const negativo = (v) => (l.tipo === 'resultado' || margem) && v < 0;
                return (
                  <tr key={l.id} className={`dre-${l.tipo} dre-${l.secao || ''}`}>
                    <th scope="row" className="dre-col-nome" style={{ paddingLeft: 12 + l.nivel * 18 }}>
                      {temFilhos(l) ? (
                        <button type="button" className="dre-toggle" aria-expanded={abertos.has(l.id)} onClick={() => alternar(l.id)}>
                          <span aria-hidden="true" className="dre-seta">{abertos.has(l.id) ? '▾' : '▸'}</span>{l.nome}
                        </button>
                      ) : <span className="dre-folha">{l.nome}</span>}
                    </th>
                    {dre.periodos.map(p => {
                      const v = l.valores[p];
                      const prev = !margem && l.previstos?.[p];
                      return (
                        <td key={p} className={`dre-num ${negativo(v) ? 'dre-neg' : ''} ${!margem && l.tipo !== 'resultado' && v ? 'dre-clicavel' : ''} ${prev ? 'dre-proj-cel' : ''}`}
                          title={prev ? `Inclui ${fmt(prev)} previsto` : undefined} onClick={() => abrirCelula(l, p)}>
                          {margem ? (v == null ? '–' : `${String(v).replace('.', ',')}%`) : fmtCel(v)}
                        </td>
                      );
                    })}
                    <td className={`dre-num dre-col-total ${negativo(l.total) ? 'dre-neg' : ''} ${!margem && l.tipo !== 'resultado' && l.total ? 'dre-clicavel' : ''} ${!margem && l.totalPrevisto ? 'dre-proj-cel' : ''}`}
                      title={!margem && l.totalPrevisto ? `Inclui ${fmt(l.totalPrevisto)} previsto` : undefined} onClick={() => abrirCelula(l, null)}>
                      {margem ? (l.total == null ? '–' : `${String(l.total).replace('.', ',')}%`) : fmtCel(l.total)}
                    </td>
                  </tr>
                );
              })}
              <tr className="dre-saldo">
                <th scope="row" className="dre-col-nome" title="Saldo disponível na conta do Inter no último dia do período">Saldo bancário (fim do período)</th>
                {dre.periodos.map(p => {
                  const s = saldos?.[p];
                  const titulo = !s ? (erroSaldo ? `Saldo indisponível: ${erroSaldo}` : 'Sem saldo para este período')
                    : s.tipo === 'real' ? `Saldo do Inter em ${fmtData(fimPeriodo(p))}`
                      : s.tipo === 'hoje' ? `Saldo de hoje (${fmtData(hoje)}) — ligue a projeção para estimar o fim do período`
                        : `Projetado: saldo de hoje (${fmtData(hoje)}) + previsto até ${fmtData(fimPeriodo(p))}`;
                  return <td key={p} className={`dre-num ${s && s.valor < 0 ? 'dre-neg' : ''} ${s?.tipo === 'projetado' ? 'dre-proj-cel' : ''}`} title={titulo}>{s ? fmtCel(s.valor) : (saldo || erroSaldo ? '–' : '…')}</td>;
                })}
                <td className="dre-num dre-col-total">–</td>
              </tr>
              {investidos && <>
                <tr className="dre-saldo dre-saldo-inv">
                  <th scope="row" className="dre-col-nome" title="CDB: posição estimada a partir do saldo informado em Investimentos, rendendo o CDI, líquida do IR que seria pago no resgate">Investimentos (líquido de IR)</th>
                  {dre.periodos.map(p => <td key={p} className={`dre-num ${saldos?.[p]?.tipo === 'projetado' ? 'dre-proj-cel' : ''}`}>{investidos[p] != null ? fmtCel(investidos[p]) : '–'}</td>)}
                  <td className="dre-num dre-col-total">–</td>
                </tr>
                <tr className="dre-saldo dre-saldo-total">
                  <th scope="row" className="dre-col-nome" title="Saldo bancário + investimentos (líquido)">Saldo total (conta + investimentos)</th>
                  {dre.periodos.map(p => {
                    const s = saldos?.[p];
                    const v = s ? s.valor + (investidos[p] || 0) : null;
                    return <td key={p} className={`dre-num ${v != null && v < 0 ? 'dre-neg' : ''} ${s?.tipo === 'projetado' ? 'dre-proj-cel' : ''}`}>{v != null ? fmtCel(v) : '–'}</td>;
                  })}
                  <td className="dre-num dre-col-total">–</td>
                </tr>
              </>}
            </tbody>
          </table>
        </div>
      )}
      {erroSaldo && <p className="dre-nota">Saldo bancário indisponível agora ({erroSaldo}).</p>}
      {semCategoria && <p className="dre-nota">Há {fmt(semCategoria.total)} em contas sem categoria no período — classifique-as em Contas a pagar ou no Extrato.</p>}

      {celula && (
        <div className="modal-overlay active" onClick={() => setCelula(null)}>
          <div className="modal dre-modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{celula.linha.nome} · {celula.periodo ? rotuloPeriodo(celula.periodo) : 'Total'}</h2>
              <button className="close-modal" onClick={() => setCelula(null)} aria-label="Fechar">×</button>
            </div>
            <div className="modal-body">
              <table className="dre-detalhe">
                <thead><tr><th>Data</th><th>Lançamento</th><th className="dre-num">Valor</th></tr></thead>
                <tbody>
                  {itensCelula.length === 0 && <tr><td colSpan={3} className="dre-vazio">Nenhum lançamento aqui agora (a conta pode ter mudado de categoria).</td></tr>}
                  {itensCelula.map((it, i) => {
                    const texto = <>{it.previsto && <span className="tag tag-warn dre-tag-prev">previsto</span>}{it.descricao || it.sub}{celula.linha.tipo !== 'sub' && <span className="dre-sub"> · {it.sub}</span>}</>;
                    const editavel = podeEditar && it.origem === 'conta' && it.id;
                    return (
                      <tr key={i} className={editavel ? 'dre-lanc-editavel' : ''} onClick={editavel ? () => abrirConta(it.id) : undefined}>
                        <td>{fmtData(it.data)}</td>
                        <td>
                          {editavel ? (
                            <button type="button" className="dre-lanc-btn" onClick={e => { e.stopPropagation(); abrirConta(it.id); }} title="Editar categoria, descrição e observação">
                              <span>{texto}</span><span className="dre-lanc-lapis" aria-hidden="true"><IconeLapis /></span>
                            </button>
                          ) : texto}
                        </td>
                        <td className="dre-num">{fmt(it.valor)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot><tr><td colSpan={2}>{itensCelula.length} lançamento(s)</td><td className="dre-num">{fmt(itensCelula.reduce((t, x) => t + x.valor, 0))}</td></tr></tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {editando && (
        <ModalCategorias conta={editando} rateioAtual={dados.rateios.filter(r => r.conta_id === editando.id).map(r => ({ ...r, valor: Number(r.valor) }))}
          plano={dados.plano} onClose={() => setEditando(null)} onSaved={() => { setEditando(null); recarregar(); }} />
      )}
    </div>
  );
}
