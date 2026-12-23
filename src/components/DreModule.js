'use client';

import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { carregarDadosDre } from '@/lib/dreDados';
import { IconeRecarregar, IconeLapis } from '@/components/Icones';
import { ModalCategorias } from '@/components/PlanoContasUI';
import { lancamentosDre, montarDre, listarPeriodos, rotuloPeriodo, lancamentosDaCelula, csvDre, fimPeriodo, saldosPorPeriodo } from '@/lib/dre.mjs';
import { apiFetch } from '@/lib/apiFetch';
import { hojeBrasil } from '@/lib/saldo.mjs';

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
const mesAtual = (desloc = 0) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + desloc); return d.toISOString().slice(0, 7); };
const anoAtual = new Date().getFullYear();

const PRESETS = {
  '12m': { label: 'Últimos 12 meses', de: () => mesAtual(-11), ate: () => mesAtual(0) },
  ano: { label: String(anoAtual), de: () => `${anoAtual}-01`, ate: () => `${anoAtual}-12` },
  anoAnt: { label: String(anoAtual - 1), de: () => `${anoAtual - 1}-01`, ate: () => `${anoAtual - 1}-12` },
  frente: { label: 'Próximos 12 meses', de: () => mesAtual(0), ate: () => mesAtual(11), projetar: true },
};

// carregar: só para prévia/testes; por padrão lê do Supabase com a sessão do usuário (RLS de admin)
export default function DreModule({ carregar = () => carregarDadosDre(supabase) }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [regime, setRegime] = useState('caixa');
  const [agrupar, setAgrupar] = useState('mes');
  const [preset, setPreset] = useState('12m');
  const [de, setDe] = useState(PRESETS['12m'].de());
  const [ate, setAte] = useState(PRESETS['12m'].ate());
  const [abertos, setAbertos] = useState(() => new Set(['receita', 'despesa']));
  const [celula, setCelula] = useState(null);   // { linha, periodo } — os lançamentos são recalculados a cada carga
  const [editando, setEditando] = useState(null); // conta a pagar aberta para edição
  const [projetar, setProjetar] = useState(false);
  const [projReceitas, setProjReceitas] = useState('futuras');   // nenhuma | futuras | com_atrasadas
  const [projDespesas, setProjDespesas] = useState('futuras');   // nenhuma | futuras | com_vencidas
  const [projRecorrentes, setProjRecorrentes] = useState(true);
  const [saldo, setSaldo] = useState(null);     // { saldo_hoje, saldos: { data: valor } }
  const [erroSaldo, setErroSaldo] = useState('');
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

  const escolherPreset = (p) => {
    setPreset(p);
    if (PRESETS[p]) { setDe(PRESETS[p].de()); setAte(PRESETS[p].ate()); if (PRESETS[p].projetar) setProjetar(true); }
  };

  const projecao = useMemo(
    () => (projetar ? { hoje, ate, receitas: projReceitas, despesas: projDespesas, recorrentes: projRecorrentes } : null),
    [projetar, hoje, ate, projReceitas, projDespesas, projRecorrentes],
  );
  const lancamentos = useMemo(() => (dados ? lancamentosDre({ ...dados, regime, projecao }) : []), [dados, regime, projecao]);
  const periodos = useMemo(() => (de && ate && de <= ate ? listarPeriodos(de, ate, agrupar) : []), [de, ate, agrupar]);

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
    const previstosCaixa = projecao ? (regime === 'caixa' ? lancamentos : lancamentosDre({ ...dados, regime: 'caixa', projecao })) : null;
    return saldosPorPeriodo({ periodos, hoje, saldoHoje: saldo.saldo_hoje, saldosReais: saldo.saldos, previstosCaixa });
  }, [saldo, dados, projecao, regime, lancamentos, periodos, hoje]);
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
  const temFilhos = (l) => l.tipo === 'secao' || l.tipo === 'grupo';
  const alternar = (id) => setAbertos(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const expandirTudo = () => setAbertos(new Set(dre.linhas.filter(temFilhos).map(l => l.id)));
  const recolherTudo = () => setAbertos(new Set());

  const exportar = () => {
    const linhaSaldo = saldos && { nivel: 0, tipo: 'saldo', nome: 'Saldo bancário (fim do período)', valores: Object.fromEntries(dre.periodos.map(p => [p, saldos[p]?.valor ?? null])), total: null };
    const blob = new Blob(['﻿' + csvDre({ ...dre, linhas: linhaSaldo ? [...dre.linhas, linhaSaldo] : dre.linhas })], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `DRE_${regime}${projetar ? '_projetada' : ''}_${de}_a_${ate}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const abrirCelula = (l, periodo) => {
    if (l.tipo === 'resultado' || l.tipo === 'margem') return;
    const itens = lancamentosDaCelula(lancamentos, l, periodo, agrupar);
    if (itens.length) setCelula({ linha: l, periodo });
  };

  const itensCelula = celula ? lancamentosDaCelula(lancamentos, celula.linha, celula.periodo, agrupar) : [];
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
              {[['caixa', 'Caixa'], ['competencia', 'Competência']].map(([v, r]) => (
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
            <div className="dre-segmento" role="group" aria-label="Período">
              {Object.entries(PRESETS).map(([k, p]) => (
                <button key={k} type="button" className={preset === k ? 'ativo' : ''} aria-pressed={preset === k} onClick={() => escolherPreset(k)}>{p.label}</button>
              ))}
            </div>
          </div>
          <div className="dre-campo dre-datas">
            <label className="dre-mes"><span className="sr-only">De</span><input type="month" className="form-control" aria-label="De" value={de} onChange={e => { setDe(e.target.value); setPreset(''); }} /></label>
            <span className="dre-ate">até</span>
            <label className="dre-mes"><span className="sr-only">Até</span><input type="month" className="form-control" aria-label="Até" value={ate} onChange={e => { setAte(e.target.value); setPreset(''); }} /></label>
          </div>
        </div>
      </div>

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
          <span className="dre-proj-leg"><span className="dre-proj-amostra">1.234</span> = inclui valor previsto</span>
        </div>
      )}

      <p className="dre-nota">
        {regime === 'caixa'
          ? 'Regime de caixa: receitas pela data de pagamento das parcelas (e recebimentos avulsos); despesas pelas contas pagas/conciliadas, na data do pagamento.'
          : 'Competência: receitas no mês de referência do serviço; despesas pelo vencimento.'}
        {projetar && (regime === 'caixa'
          ? ' Projeção: o que vence daqui em diante entra no vencimento; atrasados (se incluídos) entram hoje.'
          : ' Projeção: o que ainda não foi pago/recebido entra no mês de referência.')}
        {' '}As despesas estão lançadas a partir de dez/2025 (antes disso o extrato não foi classificado).
      </p>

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
                    const editavel = it.origem === 'conta' && it.id;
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
