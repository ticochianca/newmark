'use client';

import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiFetch';
import { IconeRecarregar, IconeLapis } from '@/components/Icones';

// Investimentos (só Administrador): posição estimada do CDB dia a dia. A API do Inter não dá o saldo aplicado; o
// painel parte do saldo informado aqui, das aplicações/resgates do extrato e do CDI diário do Banco Central × % do CDI.
// Cálculo em src/lib/investimentos.mjs e src/lib/investimentosDados.js.

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtK = (v) => { const a = Math.abs(v); return (v < 0 ? '−' : '') + (a >= 1000 ? `${(a / 1000).toLocaleString('pt-BR', { maximumFractionDigits: a >= 100000 ? 0 : 1 })} mil` : a.toLocaleString('pt-BR', { maximumFractionDigits: 0 })); };
const fmtData = (d) => (d ? d.split('-').reverse().join('/') : '—');
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const lerValor = (s) => { const t = String(s ?? '').replace(/[R$\s]/g, ''); return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };
const anual = (taxaDia) => (taxaDia ? (Math.pow(1 + taxaDia / 100, 252) - 1) * 100 : null);

function GraficoSaldo({ serie, movimentos }) {
  const caixa = useRef(null);
  const [largura, setLargura] = useState(800);
  const [foco, setFoco] = useState(null);
  const dias = Object.keys(serie).sort();
  const temGrafico = dias.length >= 2;
  useEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setLargura(Math.max(320, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [temGrafico]);
  if (!temGrafico) return null;
  const esq = 64, dir = 16, alt = 240, topo = 16, base = 26;
  const larg = largura - esq - dir;
  const x = (i) => esq + (larg * i) / (dias.length - 1);
  const max = Math.max(...dias.map(d => serie[d].bruto)) * 1.08 || 1;
  const y = (v) => topo + (alt - topo - base) * (1 - v / max);
  const linha = dias.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(serie[d].bruto).toFixed(1)}`).join('');
  const area = `${linha}L${x(dias.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const passo = max > 200000 ? 50000 : max > 80000 ? 25000 : max > 30000 ? 10000 : 5000;
  const marcasY = []; for (let v = 0; v <= max; v += passo) marcasY.push(v);
  const meses = dias.map((d, i) => ({ d, i })).filter(({ d }) => d.slice(8) === '01');
  const pulo = Math.ceil(meses.length / Math.max(1, Math.floor(larg / 60)));
  const idx = Object.fromEntries(dias.map((d, i) => [d, i]));
  const movDia = {};
  movimentos.forEach(m => { (movDia[m.data] ||= []).push(m); });
  const iFoco = foco;
  const dF = iFoco != null ? dias[iFoco] : null;
  return (
    <div className="fc-graficos" ref={caixa}>
      <div className="fc-graf-tit">Saldo aplicado (bruto) dia a dia
        <span className="fc-legenda"><i className="fc-sw ent" /> aplicação <i className="fc-sw sai" /> resgate</span>
      </div>
      <svg width={largura} height={alt} role="img" aria-label="Saldo aplicado dia a dia">
        {marcasY.map(v => (
          <g key={v}><line x1={esq} x2={largura - dir} y1={y(v)} y2={y(v)} className={v === 0 ? 'fc-zero' : 'fc-grade'} />
            <text x={esq - 10} y={y(v) + 4} className="fc-eixo" textAnchor="end">{fmtK(v)}</text></g>
        ))}
        {meses.filter((_, k) => k % pulo === 0).map(({ d, i }) => <text key={d} x={x(i)} y={alt - 8} className="fc-eixo" textAnchor="middle">{MESES[Number(d.slice(5, 7)) - 1]}/{d.slice(2, 4)}</text>)}
        <path d={area} className="fc-area pos" />
        <path d={linha} className="fc-linha pos" />
        {Object.entries(movDia).filter(([d]) => idx[d] != null).map(([d, ms]) => {
          const liq = ms.reduce((t, m) => t + (m.tipo === 'aplicacao' ? m.valor : -m.valor), 0);
          return <circle key={d} cx={x(idx[d])} cy={y(serie[d].bruto)} r={4.5} className={`inv-mov ${liq >= 0 ? 'ap' : 'rs'}`} />;
        })}
        {iFoco != null && <><line x1={x(iFoco)} x2={x(iFoco)} y1={topo} y2={alt - base} className="fc-guia" /><circle cx={x(iFoco)} cy={y(serie[dF].bruto)} r={4.5} className="fc-ponto" /></>}
        <rect x={esq} y={0} width={larg} height={alt} fill="transparent"
          onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.round(((e.clientX - r.left) / larg) * (dias.length - 1)); setFoco(i >= 0 && i < dias.length ? i : null); }}
          onMouseLeave={() => setFoco(null)} />
      </svg>
      {dF && (
        <div className="fc-tooltip" style={{ left: x(iFoco) + 250 > largura ? x(iFoco) - 252 : x(iFoco) + 14 }} role="status">
          <b>{fmtData(dF)}</b>
          <div><span>Bruto</span><span>{fmt(serie[dF].bruto)}</span></div>
          <div><span>Líquido (se resgatar)</span><span>{fmt(serie[dF].liquido)}</span></div>
          {(movDia[dF] || []).map((m, k) => <div key={k}><span>{m.tipo === 'aplicacao' ? 'Aplicação' : 'Resgate'}</span><span className={m.tipo === 'aplicacao' ? 'fc-ent' : 'fc-sai'}>{fmt(m.valor)}</span></div>)}
        </div>
      )}
    </div>
  );
}

export default function InvestimentosModule({ url = '/api/investimentos', permissao = 'ver_tudo' }) {
  const podeAlterar = permissao === 'alterar';
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [editando, setEditando] = useState(null);
  const [salvando, setSalvando] = useState(false);

  const buscar = () => apiFetch(url).then(async r => {
    const j = await r.json().catch(() => ({ error: `erro ${r.status}` }));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  });
  const recarregar = () => { setCarregando(true); setErro(''); buscar().then(setDados).catch(e => setErro(e.message)).finally(() => setCarregando(false)); };
  useEffect(() => {
    let vivo = true;
    buscar().then(d => { if (vivo) setDados(d); }).catch(e => { if (vivo) setErro(e.message); }).finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, []);

  const salvar = async (e) => {
    e.preventDefault();
    const m = editando;
    const campos = { nome: m.nome.trim() || 'CDB Inter', percentual_cdi: lerValor(m.percentual_cdi), ir: !!m.ir, saldo_informado: lerValor(m.saldo_informado), data_saldo: m.data_saldo, updated_at: new Date().toISOString() };
    if (!(campos.percentual_cdi > 0)) return alert('Informe a taxa (% do CDI).');
    if (!(campos.saldo_informado >= 0) || !campos.data_saldo) return alert('Informe o saldo e a data dele.');
    setSalvando(true);
    const r = m.id ? await supabase.from('investimentos').update(campos).eq('id', m.id) : await supabase.from('investimentos').insert(campos);
    setSalvando(false);
    if (r.error) return alert('Erro ao salvar: ' + r.error.message);
    setEditando(null);
    recarregar();
  };

  return (
    <div className="fc">
      <div className="dre-barra">
        <div className="dre-linha">
          <span className="sub-text">Posição estimada: saldo informado + aplicações e resgates do extrato + CDI diário do Banco Central × taxa. Com IR, o líquido desconta a tabela regressiva pela idade de cada aplicação.</span>
          <div className="dre-acoes">
            {podeAlterar && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditando({ nome: 'CDB', percentual_cdi: '100', ir: true, saldo_informado: '', data_saldo: dados?.hoje || '' })}>+ Investimento</button>}
            <button type="button" className="btn btn-secondary btn-sm" onClick={recarregar} disabled={carregando} aria-label="Recarregar" title="Recarregar"><IconeRecarregar /></button>
          </div>
        </div>
      </div>

      {erro && <div className="dre-erro">{erro}</div>}
      {carregando && !dados && <div className="dre-vazio">Carregando… (busca o CDI no Banco Central)</div>}

      {dados && (
        <>
          <div className="fc-resumo">
            <div><span>Saldo bruto hoje</span><b>{fmt(dados.total.bruto)}</b></div>
            <div><span>Líquido (se resgatar hoje)</span><b>{fmt(dados.total.liquido)}</b><small>IR estimado {fmt(dados.total.bruto - dados.total.liquido)}</small></div>
            <div><span>Rendimento desde o início</span><b className="fc-ent">+ {fmt(dados.investimentos.reduce((t, i) => t + i.rendimento_total, 0))}</b></div>
            <div><span>CDI hoje</span><b>{dados.taxa_cdi ? `${anual(dados.taxa_cdi).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% a.a.` : '—'}</b><small>{dados.taxa_cdi ? `${String(dados.taxa_cdi).replace('.', ',')}% ao dia útil` : ''}</small></div>
          </div>

          {dados.investimentos.map(inv => (
            <div key={inv.id} className="inv-bloco">
              <div className="inv-cab">
                <div>
                  <b className="inv-nome">{inv.nome}</b>
                  <span className="sub-text"> · {String(inv.percentual_cdi).replace('.', ',')}% do CDI · {inv.ir ? 'com IR' : 'sem IR'} · saldo informado {fmt(inv.saldo_informado)} em {fmtData(inv.data_saldo)} · desde {fmtData(inv.inicio)}</span>
                </div>
                {podeAlterar && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditando({ ...inv, percentual_cdi: String(inv.percentual_cdi).replace('.', ','), saldo_informado: fmt(inv.saldo_informado) })}><IconeLapis /> Taxa e saldo</button>}
              </div>
              {inv.diferenca > 0 && <div className="dre-erro">A simulação passa do saldo informado em {fmt(inv.diferenca)} mesmo começando do zero: pode faltar algum resgate no extrato, a taxa ser menor ou o saldo informado ser o líquido.</div>}
              {inv.saldo_inicial_estimado > 1 && <p className="dre-nota">Antes de {fmtData(inv.inicio)} já havia ≈ {fmt(inv.saldo_inicial_estimado)} aplicados (estimado para fechar com o saldo informado).</p>}
              <GraficoSaldo serie={inv.serie} movimentos={inv.movimentos} />
              <div className="table-container">
                <table className="dre-tabela fc-tabela">
                  <thead><tr><th>Data</th><th>Movimento</th><th className="dre-num">Valor</th><th className="dre-num">Saldo bruto no fim do dia</th></tr></thead>
                  <tbody>
                    {[...inv.movimentos].reverse().map((m, k) => (
                      <tr key={k}>
                        <td>{fmtData(m.data)}</td>
                        <td>{m.tipo === 'aplicacao' ? 'Aplicação' : 'Resgate'}</td>
                        <td className={`dre-num ${m.tipo === 'aplicacao' ? 'fc-ent' : 'fc-sai'}`}>{m.tipo === 'aplicacao' ? '+' : '−'} {fmt(m.valor)}</td>
                        <td className="dre-num">{inv.serie[m.data] ? fmt(inv.serie[m.data].bruto) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><td colSpan={2}>Aplicado {fmt(inv.aplicado)} · resgatado {fmt(inv.resgatado)}</td><td /><td className="dre-num">Rendimento {fmt(inv.rendimento_total)}</td></tr></tfoot>
                </table>
              </div>
            </div>
          ))}
          <p className="dre-nota">Resgates caem na conta já sem o IR; o cálculo tira do investimento o bruto correspondente (aplicações mais antigas primeiro). IOF (resgate com menos de 30 dias) não entra. Os movimentos vêm do extrato do Inter na sincronização diária.</p>
        </>
      )}

      {editando && (
        <div className="modal-overlay active">
          <div className="modal" style={{ width: '520px' }}>
            <div className="modal-header"><h2>{editando.id ? 'Taxa e saldo do investimento' : 'Novo investimento'}</h2><button type="button" className="close-modal" onClick={() => setEditando(null)}>&times;</button></div>
            <form onSubmit={salvar}>
              <div className="modal-body">
                <div className="form-group"><label>Nome</label><input className="form-control" value={editando.nome} onChange={e => setEditando({ ...editando, nome: e.target.value })} /></div>
                <div className="form-row">
                  <div className="form-group"><label>Taxa (% do CDI)</label><input className="form-control" inputMode="decimal" value={editando.percentual_cdi} onChange={e => setEditando({ ...editando, percentual_cdi: e.target.value })} /></div>
                  <div className="form-group" style={{ alignSelf: 'flex-end' }}><label className="check-label"><input type="checkbox" checked={!!editando.ir} onChange={e => setEditando({ ...editando, ir: e.target.checked })} /> Tem IR (tabela regressiva)</label></div>
                </div>
                <div className="form-row">
                  <div className="form-group"><label>Saldo bruto (do app do banco)</label><input className="form-control" inputMode="decimal" value={editando.saldo_informado} onChange={e => setEditando({ ...editando, saldo_informado: e.target.value })} /></div>
                  <div className="form-group"><label>Data desse saldo</label><input type="date" className="form-control" value={editando.data_saldo} onChange={e => setEditando({ ...editando, data_saldo: e.target.value })} /></div>
                </div>
                <p className="sub-text">O saldo para trás é reconstruído a partir deste; para frente, segue com os movimentos do extrato e o CDI.</p>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setEditando(null)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
