'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { carregarDadosDre } from '@/lib/dreDados';
import { IconeRecarregar } from '@/components/Icones';
import { lancamentosDre, NOMES_SECAO } from '@/lib/dre.mjs';
import { fluxoDiario, somaDias } from '@/lib/fluxoCaixa.mjs';
import { apiFetch } from '@/lib/apiFetch';
import { hojeBrasil } from '@/lib/saldo.mjs';

// Fluxo de caixa projetado, dia a dia (só Administrador): saldo de hoje no Inter + parcelas a receber − contas
// programadas, recorrentes ainda sem conta e distribuição de lucros prevista. Dois gráficos com o mesmo eixo de dias
// (saldo em cima; entradas e saídas embaixo) e a tabela dos dias com movimento. Cálculo em src/lib/fluxoCaixa.mjs.

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtK = (v) => {
  const a = Math.abs(v);
  const s = a >= 1000 ? `${(a / 1000).toLocaleString('pt-BR', { maximumFractionDigits: a >= 100000 ? 0 : 1 })} mil` : a.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  return (v < 0 ? '−' : '') + s;
};
const DIAS_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const dataCurta = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const dataLonga = (d) => `${DIAS_SEM[new Date(d + 'T12:00:00Z').getUTCDay()]}, ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

const HORIZONTES = [[30, '30 dias'], [60, '60 dias'], [90, '90 dias'], [180, '6 meses'], [365, '12 meses']];

// Escala "redonda" para o eixo: ~4 marcas
function marcas(min, max) {
  if (min === max) { min -= 1; max += 1; }
  const bruto = (max - min) / 4;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map(m => m * pot).find(p => p >= bruto);
  const ini = Math.floor(min / passo) * passo, fim = Math.ceil(max / passo) * passo;
  const out = [];
  for (let v = ini; v <= fim + passo / 2; v += passo) out.push(Math.round(v * 100) / 100);
  return out;
}

function Graficos({ dias, minimo, selecionado, onSelecionar }) {
  const caixa = useRef(null);
  const [largura, setLargura] = useState(800);
  const [foco, setFoco] = useState(null); // índice do dia sob o mouse
  useEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setLargura(Math.max(320, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const esq = 64, dir = 12, altS = 200, altF = 150, topo = 14, base = 22;
  const larg = largura - esq - dir;
  const n = dias.length;
  const passoX = larg / n;
  const xc = (i) => esq + passoX * (i + 0.5);

  // Saldo
  const saldos = dias.map(d => d.saldo);
  const tS = marcas(Math.min(0, ...saldos), Math.max(...saldos));
  const yS = (v) => topo + (altS - topo - base) * (1 - (v - tS[0]) / (tS[tS.length - 1] - tS[0]));
  const linha = dias.map((d, i) => `${i ? 'L' : 'M'}${xc(i).toFixed(1)},${yS(d.saldo).toFixed(1)}`).join('');
  const area = `${linha}L${xc(n - 1).toFixed(1)},${yS(Math.max(0, tS[0])).toFixed(1)}L${xc(0).toFixed(1)},${yS(Math.max(0, tS[0])).toFixed(1)}Z`;

  // Entradas (para cima) e saídas (para baixo)
  const maxE = Math.max(1, ...dias.map(d => d.entradas)), maxS = Math.max(1, ...dias.map(d => d.saidas));
  const tF = marcas(-maxS, maxE);
  const yF = (v) => topo + (altF - topo - base) * (1 - (v - tF[0]) / (tF[tF.length - 1] - tF[0]));
  const larguraBarra = Math.max(1, Math.min(18, passoX - 2));

  // Rótulos do eixo x: começo de cada mês (ou semana, em horizontes curtos)
  const curto = n <= 62;
  const rotulosX = dias.map((d, i) => ({ d, i })).filter(({ d, i }) => (curto ? new Date(d.data + 'T12:00:00Z').getUTCDay() === 1 : d.data.slice(8) === '01') || i === 0);
  const rotX = (d) => (curto ? dataCurta(d) : `${MESES[Number(d.slice(5, 7)) - 1]}/${d.slice(2, 4)}`);

  const indicePorX = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left - esq) / passoX);
    return i >= 0 && i < n ? i : null;
  };
  const dFoco = foco != null ? dias[foco] : null;
  const iSel = selecionado ? dias.findIndex(d => d.data === selecionado) : -1;
  const iMin = minimo ? dias.findIndex(d => d.data === minimo.data) : -1;
  const eixoX = (alt) => rotulosX.map(({ d, i }) => (
    <text key={d.data} x={xc(i)} y={alt - 6} className="fc-eixo" textAnchor={i === 0 ? 'start' : 'middle'}>{rotX(d.data)}</text>
  ));
  const camadaMouse = (alt) => (
    <rect x={esq} y={0} width={larg} height={alt} fill="transparent" style={{ cursor: 'pointer' }}
      onMouseMove={e => setFoco(indicePorX(e))} onMouseLeave={() => setFoco(null)}
      onClick={e => { const i = indicePorX(e); if (i != null) onSelecionar(dias[i].data === selecionado ? null : dias[i].data); }} />
  );
  const guia = (alt) => (
    <>
      {iSel >= 0 && <line x1={xc(iSel)} x2={xc(iSel)} y1={topo} y2={alt - base} className="fc-sel" />}
      {foco != null && <line x1={xc(foco)} x2={xc(foco)} y1={topo} y2={alt - base} className="fc-guia" />}
    </>
  );

  return (
    <div className="fc-graficos" ref={caixa}>
      <div className="fc-graf-tit">Saldo projetado no fim do dia{minimo && <span className="fc-legenda"><i className={`fc-sw min ${minimo.saldo < 0 ? 'neg' : ''}`} /> menor saldo: {fmt(minimo.saldo)} em {dataCurta(minimo.data)}</span>}</div>
      <svg width={largura} height={altS} role="img" aria-label="Saldo projetado dia a dia">
        {tS.map(v => (
          <g key={v}>
            <line x1={esq} x2={largura - dir} y1={yS(v)} y2={yS(v)} className={v === 0 ? 'fc-zero' : 'fc-grade'} />
            <text x={esq - 8} y={yS(v) + 4} className="fc-eixo" textAnchor="end">{fmtK(v)}</text>
          </g>
        ))}
        <path d={area} className="fc-area" />
        <path d={linha} className="fc-linha" />
        {iMin >= 0 && (
          <g>
            <circle cx={xc(iMin)} cy={yS(minimo.saldo)} r={5} className={`fc-ponto-min ${minimo.saldo < 0 ? 'neg' : ''}`} />
          </g>
        )}
        {guia(altS)}
        {dFoco && <circle cx={xc(foco)} cy={yS(dFoco.saldo)} r={4.5} className="fc-ponto" />}
        {eixoX(altS)}
        {camadaMouse(altS)}
      </svg>

      <div className="fc-graf-tit">
        Entradas e saídas previstas por dia
        <span className="fc-legenda"><i className="fc-sw ent" /> Entradas <i className="fc-sw sai" /> Saídas</span>
      </div>
      <svg width={largura} height={altF} role="img" aria-label="Entradas e saídas previstas por dia">
        {tF.map(v => (
          <g key={v}>
            <line x1={esq} x2={largura - dir} y1={yF(v)} y2={yF(v)} className={v === 0 ? 'fc-zero' : 'fc-grade'} />
            <text x={esq - 8} y={yF(v) + 4} className="fc-eixo" textAnchor="end">{fmtK(v)}</text>
          </g>
        ))}
        {dias.map((d, i) => (
          <g key={d.data}>
            {d.entradas > 0 && <rect x={xc(i) - larguraBarra / 2} y={yF(d.entradas)} width={larguraBarra} height={Math.max(1, yF(0) - yF(d.entradas))} rx={Math.min(2, larguraBarra / 2)} className="fc-bar ent" />}
            {d.saidas > 0 && <rect x={xc(i) - larguraBarra / 2} y={yF(0)} width={larguraBarra} height={Math.max(1, yF(-d.saidas) - yF(0))} rx={Math.min(2, larguraBarra / 2)} className="fc-bar sai" />}
          </g>
        ))}
        {guia(altF)}
        {eixoX(altF)}
        {camadaMouse(altF)}
      </svg>

      {dFoco && (
        <div className="fc-tooltip" style={{ left: Math.min(xc(foco) + 12, largura - 210) }} role="status">
          <b>{dataLonga(dFoco.data)}</b>
          <div><span>Entradas</span><span className="fc-ent">{fmt(dFoco.entradas)}</span></div>
          <div><span>Saídas</span><span className="fc-sai">{fmt(dFoco.saidas)}</span></div>
          <div className="fc-tt-saldo"><span>Saldo</span><span className={dFoco.saldo < 0 ? 'fc-sai' : ''}>{fmt(dFoco.saldo)}</span></div>
          {dFoco.itens.length > 0 && <small>{dFoco.itens.length} lançamento(s) · clique para ver</small>}
        </div>
      )}
    </div>
  );
}

// carregar / carregarSaldo: só para prévia/testes; por padrão Supabase (RLS de admin) e /api/inter/saldos
export default function FluxoCaixaModule({ carregar = () => carregarDadosDre(supabase), carregarSaldo = null }) {
  const hoje = hojeBrasil();
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [saldo, setSaldo] = useState(null);
  const [erroSaldo, setErroSaldo] = useState('');
  const [horizonte, setHorizonte] = useState(90);
  const [receitas, setReceitas] = useState('futuras');
  const [despesas, setDespesas] = useState('com_vencidas');
  const [recorrentes, setRecorrentes] = useState(true);
  const [distribuicao, setDistribuicao] = useState(true);
  const [selecionado, setSelecionado] = useState(null);
  const [soMovimento, setSoMovimento] = useState(true);

  const buscarDados = () => carregar();
  const buscarSaldo = () => carregarSaldo ? carregarSaldo() : apiFetch('/api/inter/saldos?datas=').then(async r => {
    const j = await r.json().catch(() => ({ error: `erro ${r.status}` }));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  });
  const recarregar = () => {
    setCarregando(true); setErro(''); setErroSaldo('');
    Promise.all([
      buscarDados().then(setDados).catch(e => setErro(e.message || String(e))),
      buscarSaldo().then(setSaldo).catch(e => setErroSaldo(e.message || String(e))),
    ]).finally(() => setCarregando(false));
  };
  useEffect(() => {
    let vivo = true;
    buscarDados().then(d => { if (vivo) setDados(d); }).catch(e => { if (vivo) setErro(e.message || String(e)); }).finally(() => { if (vivo) setCarregando(false); });
    // o Inter limita a emissão de token: se falhar, tenta de novo uma vez
    buscarSaldo()
      .catch(() => new Promise(ok => setTimeout(ok, 8000)).then(() => (vivo ? buscarSaldo() : null)))
      .then(j => { if (vivo && j) setSaldo(j); })
      .catch(e => { if (vivo) setErroSaldo(e.message || String(e)); });
    return () => { vivo = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const ate = somaDias(hoje, horizonte - 1);
  const fluxo = useMemo(() => {
    if (!dados || !saldo) return null;
    const projecao = { hoje, ate: ate.slice(0, 7), receitas, despesas, recorrentes, distribuicao };
    const lancamentos = lancamentosDre({ ...dados, regime: 'caixa', projecao });
    return fluxoDiario({ lancamentos, hoje, ate, saldoHoje: saldo.saldo_hoje });
  }, [dados, saldo, hoje, ate, receitas, despesas, recorrentes, distribuicao]);

  const diaSel = fluxo && selecionado ? fluxo.dias.find(d => d.data === selecionado) : null;
  const linhas = fluxo ? fluxo.dias.filter(d => !soMovimento || d.itens.length) : [];

  return (
    <div className="fc">
      <div className="dre-barra">
        <div className="dre-linha">
          <div className="dre-campo">
            <span className="dre-rot">Horizonte</span>
            <div className="dre-segmento" role="group" aria-label="Horizonte">
              {HORIZONTES.map(([v, r]) => (
                <button key={v} type="button" className={horizonte === v ? 'ativo' : ''} aria-pressed={horizonte === v} onClick={() => { setHorizonte(v); setSelecionado(null); }}>{r}</button>
              ))}
            </div>
          </div>
          <label className="dre-mes">Receitas
            <select className="form-control" value={receitas} onChange={e => setReceitas(e.target.value)}>
              <option value="futuras">Parcelas a vencer</option>
              <option value="com_atrasadas">A vencer + atrasadas (hoje)</option>
            </select>
          </label>
          <label className="dre-mes">Despesas
            <select className="form-control" value={despesas} onChange={e => setDespesas(e.target.value)}>
              <option value="com_vencidas">A vencer + vencidas (hoje)</option>
              <option value="futuras">Só contas a vencer</option>
            </select>
          </label>
          <div className="dre-acoes">
            <button type="button" className="btn btn-secondary btn-sm" onClick={recarregar} disabled={carregando} aria-label="Recarregar" title="Recarregar"><IconeRecarregar /></button>
          </div>
        </div>
        <div className="dre-linha">
          <label className="check-label"><input type="checkbox" checked={recorrentes} onChange={e => setRecorrentes(e.target.checked)} /> Recorrentes ainda sem conta gerada</label>
          <label className="check-label"><input type="checkbox" checked={distribuicao} onChange={e => setDistribuicao(e.target.checked)} /> Distribuição de lucros (jan e jul, média das 2 últimas)</label>
        </div>
      </div>

      {erro && <div className="dre-erro">Não foi possível carregar: {erro}</div>}
      {erroSaldo && <div className="dre-erro">Saldo do Inter indisponível agora ({erroSaldo}) — sem ele não dá para projetar. Tente recarregar.</div>}
      {!fluxo && !erro && !erroSaldo && <div className="dre-vazio">Carregando…</div>}

      {fluxo && (
        <>
          <div className="fc-resumo">
            <div><span>Saldo hoje</span><b>{fmt(saldo.saldo_hoje)}</b></div>
            <div><span>Entradas previstas</span><b className="fc-ent">+ {fmt(fluxo.totalEntradas)}</b></div>
            <div><span>Saídas previstas</span><b className="fc-sai">− {fmt(fluxo.totalSaidas)}</b></div>
            <div><span>Saldo em {dataCurta(ate)}</span><b className={fluxo.saldoFinal < 0 ? 'fc-sai' : ''}>{fmt(fluxo.saldoFinal)}</b></div>
            <div className={fluxo.minimo.saldo < 0 ? 'fc-alerta' : ''}><span>Menor saldo</span><b className={fluxo.minimo.saldo < 0 ? 'fc-sai' : ''}>{fmt(fluxo.minimo.saldo)}</b><small>{dataLonga(fluxo.minimo.data)}</small></div>
          </div>

          <Graficos dias={fluxo.dias} minimo={fluxo.minimo} selecionado={selecionado} onSelecionar={setSelecionado} />

          {diaSel && (
            <div className="fc-dia">
              <div className="fc-dia-topo">
                <b>{dataLonga(diaSel.data)}</b>
                <span>saldo no fim do dia: <b className={diaSel.saldo < 0 ? 'fc-sai' : ''}>{fmt(diaSel.saldo)}</b></span>
                <button type="button" className="close-modal" onClick={() => setSelecionado(null)} aria-label="Fechar">×</button>
              </div>
              {diaSel.itens.length === 0 ? <div className="dre-vazio">Nada previsto neste dia.</div> : (
                <table className="dre-detalhe">
                  <tbody>
                    {diaSel.itens.map((l, i) => (
                      <tr key={i}>
                        <td>{l.descricao || l.sub}<span className="dre-sub"> · {['receita', 'despesa'].includes(l.secao) ? <>{l.grupo}{l.sub && l.sub !== l.grupo ? ` › ${l.sub}` : ''}</> : NOMES_SECAO[l.secao].replace('(−) ', '')}</span></td>
                        <td className={`dre-num ${l.secao === 'receita' ? 'fc-ent' : 'fc-sai'}`}>{l.secao === 'receita' ? '+' : '−'} {fmt(Math.abs(l.valor))}{l.valor < 0 ? ' (crédito)' : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          <div className="fc-tabela-topo">
            <b>Dia a dia</b>
            <label className="check-label"><input type="checkbox" checked={soMovimento} onChange={e => setSoMovimento(e.target.checked)} /> Só dias com movimento</label>
          </div>
          <div className="table-container">
            <table className="dre-tabela fc-tabela">
              <thead><tr><th>Dia</th><th className="dre-num">Entradas</th><th className="dre-num">Saídas</th><th className="dre-num">Saldo no fim do dia</th></tr></thead>
              <tbody>
                {linhas.map(d => (
                  <tr key={d.data} className={`${d.data === selecionado ? 'fc-linha-sel' : ''} ${d.itens.length ? 'dre-clicavel' : ''}`} onClick={() => d.itens.length && setSelecionado(d.data === selecionado ? null : d.data)}>
                    <td>{dataLonga(d.data)}{d.data === hoje && <span className="tag tag-warn dre-tag-prev">hoje</span>}</td>
                    <td className="dre-num fc-ent">{d.entradas ? fmt(d.entradas) : '–'}</td>
                    <td className="dre-num fc-sai">{d.saidas ? fmt(d.saidas) : '–'}</td>
                    <td className={`dre-num ${d.saldo < 0 ? 'dre-neg' : ''}`}><b>{fmt(d.saldo)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="dre-nota">
            Parte do saldo disponível de agora no Inter. Entradas: parcelas a receber no vencimento (ISS retido descontado). Saídas: contas
            programadas no vencimento, recorrentes que ainda não têm conta e a distribuição de lucros prevista. Atrasados, se incluídos,
            entram hoje. Gastos avulsos ainda não lançados não aparecem; aplicações e resgates do CDB também não.
          </p>
        </>
      )}
    </div>
  );
}
