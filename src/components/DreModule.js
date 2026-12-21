'use client';

import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { carregarDadosDre } from '@/lib/dreDados';
import { IconeRecarregar, IconeLapis } from '@/components/Icones';
import { ModalCategorias } from '@/components/PlanoContasUI';
import { lancamentosDre, montarDre, listarPeriodos, rotuloPeriodo, lancamentosDaCelula, csvDre } from '@/lib/dre.mjs';

// DRE: linhas = receitas (contratos por cliente, avulsos, ISS retido) e despesas (categoria > subcategoria do plano
// de contas, com rateio); colunas = meses, trimestres ou anos. Só Administrador.
// Regime de caixa (padrão): pelo dia em que o dinheiro entrou/saiu. Competência: mês de referência da parcela e
// vencimento da conta (inclui contas programadas). Clique numa célula para ver os lançamentos; clique num lançamento
// de conta a pagar para editar categoria (ou rateio), descrição e observação.

const fmt = (v) => (v == null ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtCel = (v) => (!v ? '–' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }));
const fmtData = (d) => (d ? new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '-');
const mesAtual = (desloc = 0) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + desloc); return d.toISOString().slice(0, 7); };
const anoAtual = new Date().getFullYear();

const PRESETS = {
  '12m': { label: 'Últimos 12 meses', de: () => mesAtual(-11), ate: () => mesAtual(0) },
  ano: { label: String(anoAtual), de: () => `${anoAtual}-01`, ate: () => `${anoAtual}-12` },
  anoAnt: { label: String(anoAtual - 1), de: () => `${anoAtual - 1}-01`, ate: () => `${anoAtual - 1}-12` },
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
    if (PRESETS[p]) { setDe(PRESETS[p].de()); setAte(PRESETS[p].ate()); }
  };

  const lancamentos = useMemo(() => (dados ? lancamentosDre({ ...dados, regime }) : []), [dados, regime]);
  const periodos = useMemo(() => (de && ate && de <= ate ? listarPeriodos(de, ate, agrupar) : []), [de, ate, agrupar]);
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
    const blob = new Blob(['﻿' + csvDre(dre)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `DRE_${regime}_${de}_a_${ate}.csv`;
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
      <div className="dre-controles">
        <div className="dre-segmento" role="group" aria-label="Regime">
          {[['caixa', 'Caixa'], ['competencia', 'Competência']].map(([v, r]) => (
            <button key={v} type="button" className={regime === v ? 'ativo' : ''} aria-pressed={regime === v} onClick={() => setRegime(v)}>{r}</button>
          ))}
        </div>
        <div className="dre-segmento" role="group" aria-label="Agrupar por">
          {[['mes', 'Mês'], ['trimestre', 'Trimestre'], ['ano', 'Ano']].map(([v, r]) => (
            <button key={v} type="button" className={agrupar === v ? 'ativo' : ''} aria-pressed={agrupar === v} onClick={() => setAgrupar(v)}>{r}</button>
          ))}
        </div>
        <div className="dre-segmento" role="group" aria-label="Período">
          {Object.entries(PRESETS).map(([k, p]) => (
            <button key={k} type="button" className={preset === k ? 'ativo' : ''} aria-pressed={preset === k} onClick={() => escolherPreset(k)}>{p.label}</button>
          ))}
        </div>
        <label className="dre-mes">De <input type="month" className="form-control" value={de} onChange={e => { setDe(e.target.value); setPreset(''); }} /></label>
        <label className="dre-mes">Até <input type="month" className="form-control" value={ate} onChange={e => { setAte(e.target.value); setPreset(''); }} /></label>
        <div className="dre-acoes">
          <button type="button" className="btn btn-secondary" onClick={expandirTudo} disabled={!dre}>Expandir</button>
          <button type="button" className="btn btn-secondary" onClick={recolherTudo} disabled={!dre}>Recolher</button>
          <button type="button" className="btn btn-secondary" onClick={exportar} disabled={!dre}>Exportar CSV</button>
          <button type="button" className="btn btn-secondary" onClick={recarregar} disabled={carregando} aria-label="Recarregar" title="Recarregar"><IconeRecarregar /></button>
        </div>
      </div>

      <p className="dre-nota">
        {regime === 'caixa'
          ? 'Regime de caixa: receitas pela data de pagamento das parcelas (e recebimentos avulsos); despesas pelas contas pagas/conciliadas, na data do pagamento.'
          : 'Competência: receitas no mês de referência do serviço; despesas pelo vencimento (inclui contas ainda programadas).'}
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
                {dre.periodos.map(p => <th key={p} className="dre-num">{rotuloPeriodo(p)}</th>)}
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
                      return (
                        <td key={p} className={`dre-num ${negativo(v) ? 'dre-neg' : ''} ${!margem && l.tipo !== 'resultado' && v ? 'dre-clicavel' : ''}`} onClick={() => abrirCelula(l, p)}>
                          {margem ? (v == null ? '–' : `${String(v).replace('.', ',')}%`) : fmtCel(v)}
                        </td>
                      );
                    })}
                    <td className={`dre-num dre-col-total ${negativo(l.total) ? 'dre-neg' : ''} ${!margem && l.tipo !== 'resultado' && l.total ? 'dre-clicavel' : ''}`} onClick={() => abrirCelula(l, null)}>
                      {margem ? (l.total == null ? '–' : `${String(l.total).replace('.', ',')}%`) : fmtCel(l.total)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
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
                    const texto = <>{it.descricao || it.sub}{celula.linha.tipo !== 'sub' && <span className="dre-sub"> · {it.sub}</span>}</>;
                    const editavel = it.origem === 'conta';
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
