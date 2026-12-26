'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { carregarDadosDre } from '@/lib/dreDados';
import { IconeRecarregar } from '@/components/Icones';
import { lancamentosDre, NOMES_SECAO } from '@/lib/dre.mjs';
import { fluxoDiario, somarInvestimentos, somaDias } from '@/lib/fluxoCaixa.mjs';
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

const MESES_LONGOS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const rotuloEixo = (v) => (v === 0 ? '0' : `${fmtK(v)}`);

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

  const esq = 70, dir = 86, altS = 260, altF = 170, topo = 30, base = 26;
  const larg = largura - esq - dir;
  const n = dias.length;
  const passoX = larg / n;
  const x0 = (i) => esq + passoX * i;           // começo do dia i
  const xc = (i) => esq + passoX * (i + 0.5);   // meio do dia i

  // Faixas dos meses (fundo alternado, nome no alto)
  const meses = [];
  dias.forEach((d, i) => {
    const m = d.data.slice(0, 7);
    if (!meses.length || meses[meses.length - 1].m !== m) meses.push({ m, ini: i, fim: i });
    else meses[meses.length - 1].fim = i;
  });
  // nome do mês; o ano só no primeiro mês e quando o ano muda
  const nomeMes = (m, k) => `${MESES_LONGOS[Number(m.slice(5)) - 1]}${k === 0 || m.slice(5) === '01' ? ` ${m.slice(0, 4)}` : ''}`;
  const faixas = (alt, comNome) => meses.map((f, k) => (
    <g key={f.m}>
      {k % 2 === 1 && <rect x={x0(f.ini)} y={topo - 6} width={passoX * (f.fim - f.ini + 1)} height={alt - topo - base + 6} className="fc-faixa" />}
      {k > 0 && <line x1={x0(f.ini)} x2={x0(f.ini)} y1={topo - 6} y2={alt - base} className="fc-div-mes" />}
      {comNome && passoX * (f.fim - f.ini + 1) > nomeMes(f.m, k).length * 7 + 14 && (
        <text x={x0(f.ini) + 8} y={topo - 12} className="fc-mes">{nomeMes(f.m, k)}</text>
      )}
    </g>
  ));

  // Saldo em degraus: o valor de cada dia vale do começo ao fim do dia
  const saldos = dias.map(d => d.saldo);
  const tS = marcas(Math.min(0, ...saldos), Math.max(0, ...saldos));
  const yS = (v) => topo + (altS - topo - base) * (1 - (v - tS[0]) / (tS[tS.length - 1] - tS[0]));
  const degraus = dias.map((d, i) => `${i ? 'L' : 'M'}${x0(i).toFixed(1)},${yS(d.saldo).toFixed(1)}L${x0(i + 1).toFixed(1)},${yS(d.saldo).toFixed(1)}`).join('');
  const y0 = yS(0);
  const area = `${degraus}L${x0(n).toFixed(1)},${y0.toFixed(1)}L${x0(0).toFixed(1)},${y0.toFixed(1)}Z`;

  // Entradas (para cima) e saídas (para baixo)
  const maxE = Math.max(1, ...dias.map(d => d.entradas)), maxS = Math.max(1, ...dias.map(d => d.saidas));
  const tF = marcas(-maxS, maxE);
  const yF = (v) => topo + (altF - topo - base) * (1 - (v - tF[0]) / (tF[tF.length - 1] - tF[0]));
  const larguraBarra = Math.max(3, Math.min(22, passoX * 0.7));
  // rótulo só nos maiores dias (até 4 de cada lado), para não poluir
  const maiores = (campo) => new Set([...dias.keys()].filter(i => dias[i][campo] > 0).sort((a, b) => dias[b][campo] - dias[a][campo]).slice(0, 4));
  const rotSaida = maiores('saidas'), rotEntrada = maiores('entradas');

  // Eixo x: segundas-feiras em horizontes curtos; dia 1 e 15 nos longos
  const curto = n <= 62;
  const marcasX = dias.map((d, i) => ({ d, i })).filter(({ d }) => (curto ? new Date(d.data + 'T12:00:00Z').getUTCDay() === 1 : ['01', '15'].includes(d.data.slice(8))));

  const indicePorX = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left - esq) / passoX);
    return i >= 0 && i < n ? i : null;
  };
  const dFoco = foco != null ? dias[foco] : null;
  const iSel = selecionado ? dias.findIndex(d => d.data === selecionado) : -1;
  const iMin = minimo ? dias.findIndex(d => d.data === minimo.data) : -1;
  const eixoX = (alt) => marcasX.map(({ d, i }) => (
    <text key={d.data} x={xc(i)} y={alt - 8} className="fc-eixo" textAnchor="middle">{dataCurta(d.data)}</text>
  ));
  const eixoY = (ts, y) => ts.map(v => (
    <g key={v}>
      <line x1={esq} x2={largura - dir} y1={y(v)} y2={y(v)} className={v === 0 ? 'fc-zero' : 'fc-grade'} />
      <text x={esq - 10} y={y(v) + 4} className="fc-eixo" textAnchor="end">{rotuloEixo(v)}</text>
    </g>
  ));
  const camadaMouse = (alt) => (
    <rect x={esq} y={0} width={larg} height={alt} fill="transparent" style={{ cursor: 'pointer' }}
      onMouseMove={e => setFoco(indicePorX(e))} onMouseLeave={() => setFoco(null)}
      onClick={e => { const i = indicePorX(e); if (i != null) onSelecionar(dias[i].data === selecionado ? null : dias[i].data); }} />
  );
  const guia = (alt) => (
    <>
      {iSel >= 0 && <rect x={x0(iSel)} y={topo - 6} width={Math.max(2, passoX)} height={alt - topo - base + 6} className="fc-sel" />}
      {foco != null && <line x1={xc(foco)} x2={xc(foco)} y1={topo - 6} y2={alt - base} className="fc-guia" />}
    </>
  );
  const ultimo = dias[n - 1];
  const rotValor = (v) => `${v < 0 ? '−' : ''}R$ ${fmtK(Math.abs(v))}`;
  // principais lançamentos do dia para a dica
  const principais = dFoco ? [...dFoco.itens].sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor)).slice(0, 3) : [];

  return (
    <div className="fc-graficos" ref={caixa}>
      <div className="fc-graf-tit">
        Saldo projetado no fim de cada dia
        <span className="fc-legenda"><i className="fc-sw pos" /> positivo <i className="fc-sw neg" /> negativo
          {minimo && <> · <i className={`fc-sw min ${minimo.saldo < 0 ? 'neg' : ''}`} /> menor saldo {fmt(minimo.saldo)} em {dataCurta(minimo.data)}</>}</span>
      </div>
      <svg width={largura} height={altS} role="img" aria-label="Saldo projetado dia a dia">
        <defs>
          <clipPath id="fc-acima"><rect x={0} y={0} width={largura} height={y0} /></clipPath>
          <clipPath id="fc-abaixo"><rect x={0} y={y0} width={largura} height={altS} /></clipPath>
        </defs>
        {faixas(altS, true)}
        {eixoY(tS, yS)}
        <path d={area} className="fc-area pos" clipPath="url(#fc-acima)" />
        <path d={area} className="fc-area neg" clipPath="url(#fc-abaixo)" />
        <path d={degraus} className="fc-linha pos" clipPath="url(#fc-acima)" />
        <path d={degraus} className="fc-linha neg" clipPath="url(#fc-abaixo)" />
        {guia(altS)}
        {iMin >= 0 && <circle cx={xc(iMin)} cy={yS(minimo.saldo)} r={5.5} className={`fc-ponto-min ${minimo.saldo < 0 ? 'neg' : ''}`} />}
        {/* hoje e último dia, escritos */}
        <circle cx={x0(0) + 2} cy={yS(dias[0].saldo)} r={4} className="fc-ponto" />
        <text x={x0(0) + 8} y={yS(dias[0].saldo) - 10} className="fc-rot-ponta">fim de hoje {rotValor(dias[0].saldo)}</text>
        <circle cx={x0(n) - 1} cy={yS(ultimo.saldo)} r={4} className={`fc-ponto ${ultimo.saldo < 0 ? 'neg' : ''}`} />
        <text x={x0(n) + 8} y={yS(ultimo.saldo) + 4} className={`fc-rot-ponta ${ultimo.saldo < 0 ? 'neg' : ''}`}>{rotValor(ultimo.saldo)}</text>
        {dFoco && <circle cx={xc(foco)} cy={yS(dFoco.saldo)} r={5} className={`fc-ponto ${dFoco.saldo < 0 ? 'neg' : ''}`} />}
        {eixoX(altS)}
        {camadaMouse(altS)}
      </svg>

      <div className="fc-graf-tit">
        Entradas e saídas previstas por dia
        <span className="fc-legenda"><i className="fc-sw ent" /> Entradas <i className="fc-sw sai" /> Saídas</span>
      </div>
      <svg width={largura} height={altF} role="img" aria-label="Entradas e saídas previstas por dia">
        {faixas(altF, false)}
        {eixoY(tF, yF)}
        {dias.map((d, i) => (
          <g key={d.data} opacity={foco != null && foco !== i ? 0.45 : 1}>
            {d.entradas > 0 && <rect x={xc(i) - larguraBarra / 2} y={yF(d.entradas)} width={larguraBarra} height={Math.max(2, yF(0) - yF(d.entradas) - 1)} rx={Math.min(3, larguraBarra / 2)} className="fc-bar ent" />}
            {d.saidas > 0 && <rect x={xc(i) - larguraBarra / 2} y={yF(0) + 1} width={larguraBarra} height={Math.max(2, yF(-d.saidas) - yF(0) - 1)} rx={Math.min(3, larguraBarra / 2)} className="fc-bar sai" />}
            {rotEntrada.has(i) && <text x={xc(i)} y={yF(d.entradas) - 5} className="fc-rot-bar" textAnchor="middle">{fmtK(d.entradas)}</text>}
            {rotSaida.has(i) && <text x={xc(i)} y={yF(-d.saidas) + 13} className="fc-rot-bar" textAnchor="middle">{fmtK(d.saidas)}</text>}
          </g>
        ))}
        {guia(altF)}
        {eixoX(altF)}
        {camadaMouse(altF)}
      </svg>

      {dFoco && (
        <div className="fc-tooltip" style={{ left: xc(foco) + 250 > largura ? xc(foco) - 252 : xc(foco) + 14 }} role="status">
          <b>{dataLonga(dFoco.data)}</b>
          <div><span>Entradas</span><span className="fc-ent">{dFoco.entradas ? `+ ${fmt(dFoco.entradas)}` : '–'}</span></div>
          <div><span>Saídas</span><span className="fc-sai">{dFoco.saidas ? `− ${fmt(dFoco.saidas)}` : '–'}</span></div>
          <div className="fc-tt-saldo"><span>Saldo no fim do dia</span><span className={dFoco.saldo < 0 ? 'fc-sai' : ''}>{fmt(dFoco.saldo)}</span></div>
          {principais.length > 0 && (
            <ul className="fc-tt-itens">
              {principais.map((l, k) => <li key={k}><span>{(l.descricao || l.sub).split(' — ')[0]}</span><span className={l.secao === 'receita' ? 'fc-ent' : 'fc-sai'}>{fmtK(l.valor)}</span></li>)}
            </ul>
          )}
          {dFoco.itens.length > 0 && <small>{dFoco.itens.length} lançamento(s) · clique para ver o dia</small>}
        </div>
      )}
    </div>
  );
}

// Lançamentos do dia agrupados por categoria: entradas por grupo (Partido Fixo, Extras…), saídas por categoria
// (Pessoal › Remuneração…; Variável, Rescisões, Antecipação e Distribuição pelo nome da seção)
function categoriaDoItem(l) {
  if (l.secao === 'receita') return l.grupo;
  if (l.secao === 'despesa') return l.sub && l.sub !== l.grupo ? `${l.grupo} › ${l.sub}` : l.grupo;
  return NOMES_SECAO[l.secao].replace('(−) ', '');
}
function agruparPorCategoria(itens) {
  const mapa = new Map();
  for (const l of itens) {
    const k = categoriaDoItem(l);
    if (!mapa.has(k)) mapa.set(k, { nome: k, total: 0, itens: [] });
    const g = mapa.get(k);
    g.total += l.valor; g.itens.push(l);
  }
  return [...mapa.values()].map(g => ({ ...g, itens: g.itens.sort((a, b) => b.valor - a.valor) })).sort((a, b) => b.total - a.total);
}

function DetalheDia({ dia, onFechar }) {
  const entradas = agruparPorCategoria(dia.itens.filter(l => l.secao === 'receita'));
  const saidas = agruparPorCategoria(dia.itens.filter(l => l.secao !== 'receita'));
  const inicio = Math.round((dia.saldo - dia.entradas + dia.saidas) * 100) / 100;
  const bloco = (titulo, grupos, total, cls, sinal) => grupos.length > 0 && (
    <div className="fc-dia-bloco">
      <div className="fc-dia-bloco-tit"><span>{titulo}</span><span className={cls}>{sinal} {fmt(total)}</span></div>
      {grupos.map(g => (
        <div key={g.nome} className="fc-dia-grupo">
          <div className="fc-dia-grupo-tit"><span>{g.nome}{g.itens.length > 1 && <small> · {g.itens.length}</small>}</span><span>{fmt(g.total)}</span></div>
          {g.itens.map((l, i) => (
            <div key={i} className="fc-dia-item">
              <span>{l.descricao || l.sub}</span>
              <span>{l.valor < 0 ? `− ${fmt(-l.valor)}` : fmt(l.valor)}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
  return (
    <div className="fc-dia">
      <div className="fc-dia-topo">
        <b>{dataLonga(dia.data)}</b>
        <span className="fc-dia-saldos">
          começa com <b className={inicio < 0 ? 'fc-sai' : ''}>{fmt(inicio)}</b>
          <span aria-hidden="true"> → </span>
          termina com <b className={dia.saldo < 0 ? 'fc-sai' : ''}>{fmt(dia.saldo)}</b>
        </span>
        <button type="button" className="close-modal" onClick={onFechar} aria-label="Fechar">×</button>
      </div>
      {dia.itens.length === 0 ? <div className="dre-vazio">Nada previsto neste dia.</div> : (
        <div className="fc-dia-colunas">
          {bloco('Entradas', entradas, dia.entradas, 'fc-ent', '+')}
          {bloco('Saídas', saidas, dia.saidas, 'fc-sai', '−')}
        </div>
      )}
    </div>
  );
}

// carregar / carregarSaldo: só para prévia/testes; por padrão Supabase (RLS de admin) e /api/inter/saldos
export default function FluxoCaixaModule({ carregar = () => carregarDadosDre(supabase), carregarSaldo = null, carregarInvest = null, diaInicial = null }) {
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
  const [selecionado, setSelecionado] = useState(diaInicial);
  const [soMovimento, setSoMovimento] = useState(true);
  const [invest, setInvest] = useState(null); // /api/investimentos (posição estimada + projeção)
  const [comInvest, setComInvest] = useState(true);

  const buscarDados = () => carregar();
  const buscarSaldo = () => carregarSaldo ? carregarSaldo() : apiFetch('/api/inter/saldos?datas=').then(async r => {
    const j = await r.json().catch(() => ({ error: `erro ${r.status}` }));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  });
  const ateInv = somaDias(hoje, 365);
  const buscarInvest = () => (carregarInvest ? carregarInvest() : apiFetch(`/api/investimentos?projetar_ate=${ateInv}`).then(r => (r.ok ? r.json() : null)))
    .catch(() => null);
  const recarregar = () => {
    setCarregando(true); setErro(''); setErroSaldo('');
    buscarInvest().then(setInvest);
    Promise.all([
      buscarDados().then(setDados).catch(e => setErro(e.message || String(e))),
      buscarSaldo().then(setSaldo).catch(e => setErroSaldo(e.message || String(e))),
    ]).finally(() => setCarregando(false));
  };
  useEffect(() => {
    let vivo = true;
    buscarInvest().then(j => { if (vivo) setInvest(j); });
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
    const f = fluxoDiario({ lancamentos, hoje, ate, saldoHoje: saldo.saldo_hoje });
    return comInvest && invest?.porDia ? somarInvestimentos(f, invest.porDia) : f;
  }, [dados, saldo, hoje, ate, receitas, despesas, recorrentes, distribuicao, comInvest, invest]);
  const investHoje = invest?.total?.liquido ?? null;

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
          {investHoje != null && <label className="check-label"><input type="checkbox" checked={comInvest} onChange={e => setComInvest(e.target.checked)} /> Somar investimentos ao saldo (líquido de IR, rendendo o CDI)</label>}
        </div>
      </div>

      {erro && <div className="dre-erro">Não foi possível carregar: {erro}</div>}
      {erroSaldo && <div className="dre-erro">Saldo do Inter indisponível agora ({erroSaldo}) — sem ele não dá para projetar. Tente recarregar.</div>}
      {!fluxo && !erro && !erroSaldo && <div className="dre-vazio">Carregando…</div>}

      {fluxo && (
        <>
          <div className="fc-resumo">
            {comInvest && investHoje != null
              ? <div><span>Saldo hoje (conta + investimentos)</span><b>{fmt(saldo.saldo_hoje + investHoje)}</b><small className="fc-det">conta {fmt(saldo.saldo_hoje)} · investido {fmt(investHoje)}</small></div>
              : <div><span>Saldo hoje{investHoje != null ? ' (só conta)' : ''}</span><b>{fmt(saldo.saldo_hoje)}</b></div>}
            <div><span>Entradas previstas</span><b className="fc-ent">+ {fmt(fluxo.totalEntradas)}</b></div>
            <div><span>Saídas previstas</span><b className="fc-sai">− {fmt(fluxo.totalSaidas)}</b></div>
            <div><span>Saldo em {dataCurta(ate)}</span><b className={fluxo.saldoFinal < 0 ? 'fc-sai' : ''}>{fmt(fluxo.saldoFinal)}</b></div>
            <div className={fluxo.minimo.saldo < 0 ? 'fc-alerta' : ''}><span>Menor saldo</span><b className={fluxo.minimo.saldo < 0 ? 'fc-sai' : ''}>{fmt(fluxo.minimo.saldo)}</b><small>{dataLonga(fluxo.minimo.data)}</small></div>
          </div>

          <Graficos dias={fluxo.dias} minimo={fluxo.minimo} selecionado={selecionado} onSelecionar={setSelecionado} />

          {diaSel && <DetalheDia dia={diaSel} onFechar={() => setSelecionado(null)} />}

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
