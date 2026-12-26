'use client';

// Análise dos recebimentos: por que o faturado (competência) ou o recebido (caixa) subiu ou caiu — novos clientes,
// saídas, variação de valor, extras, mudança de atendente e (no caixa) atrasos/inadimplência. Regras em
// src/lib/analiseRecebimentos.mjs.
import { useState, useEffect, useMemo, useRef } from 'react';
import { apiFetch } from '@/lib/apiFetch';
import { analisar, serie, motivos, linhaDoTempo, periodoAnterior, periodoSeguinte, ultimosPeriodos, inicioPeriodo, SEM_ATENDENTE } from '@/lib/analiseRecebimentos.mjs';
import { periodoDe, rotuloPeriodo, fimPeriodo, listarPeriodos } from '@/lib/dre.mjs';
import { hojeBrasil } from '@/lib/saldo.mjs';
import { getPersonColor } from '@/lib/personColors';
import { IconeRecarregar } from '@/components/Icones';

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt0 = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const sinal = (v) => (v > 0.005 ? '+ ' : v < -0.005 ? '− ' : '');
const fmtS = (v) => `${sinal(v)}${fmt(Math.abs(v))}`;
const curto = (v) => {
  const a = Math.abs(v);
  const t = a >= 1000 ? `${(a / 1000).toLocaleString('pt-BR', { maximumFractionDigits: a >= 100000 ? 0 : 1 })} mil` : a.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  return t;
};
const pct = (atual, antes) => (antes > 0.005 ? ((atual - antes) / antes) * 100 : null);
const fmtPct = (p) => (p == null ? '' : `${p > 0 ? '+' : ''}${p.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '');
const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const primeiroNome = (n) => (n === SEM_ATENDENTE ? n : String(n).split(' ')[0]);
const corPessoa = (n) => (n === SEM_ATENDENTE ? 'var(--text-muted)' : getPersonColor(n).border);
const tom = (v) => (v > 0.005 ? 'pos' : v < -0.005 ? 'neg' : 'zero');

const AGRUPAR = [['mes', 'Mês'], ['trimestre', 'Trimestre'], ['semestre', 'Semestre'], ['ano', 'Ano']];
const NOME_PERIODO = { mes: 'mês', trimestre: 'trimestre', semestre: 'semestre', ano: 'ano' };
const COLUNAS_PONTE = { novos: 'Novos', saidas: 'Saídas', variacoes: 'Variação de valor', transferencias: 'Mudança de atendente', extras: 'Extras', atrasos: 'Atrasos' };

// Quando entrou/saiu e o impacto num período completo (só faz sentido em trimestre, semestre, ano)
function Quando({ x, tipo }) {
  if (tipo === 'novos') {
    if (x.completando) return <span className="ar-mudo">entrou em {x.rotuloMes} · completando o período</span>;
    return <span className="ar-mudo">desde {x.rotuloMes}{x.parcial ? ' · período incompleto' : ''}</span>;
  }
  if (x.parcial) return <span className="ar-mudo">último mês {x.rotuloMes} · período incompleto</span>;
  return <span className="ar-mudo">último mês {x.rotuloMes}{x.parcialAntes ? ' (o período anterior já era incompleto)' : ''}</span>;
}

// ── Linha do tempo: cada período contra o anterior ─────────────────────────
function LinhaDoTempo({ linha, regime, agrupar, pessoa, onAbrir }) {
  const ids = [...new Set(linha.flatMap(l => l.ponte.map(x => x.id)))];
  const corpo = linha.filter(l => !l.primeiro);
  const somaCol = (id) => corpo.reduce((t, l) => t + (l.ponte.find(x => x.id === id)?.valor || 0), 0);
  const primeiro = linha[0], ultimo = linha[linha.length - 1];
  const nome = NOME_PERIODO[agrupar];
  const eventos = corpo.flatMap(l => [
    ...l.novos.map(x => ({ l, x, tipo: 'novos' })),
    ...l.saidas.map(x => ({ l, x, tipo: 'saidas' })),
  ]);
  const Cel = ({ v }) => <td className={`dre-num ar-v ${tom(v)}`}>{Math.abs(v || 0) < 0.005 ? '—' : `${v > 0 ? '+' : '−'} ${fmt0(Math.abs(v))}`}</td>;
  return (
    <>
      <div className="ar-cartao">
        <div className="ar-cartao-tit">O que aconteceu em cada {nome}{pessoa ? ` · ${primeiroNome(pessoa)}` : ''}
          <span className="ar-dica">cada linha compara com o {nome} anterior · clique numa linha para abrir a análise dele</span></div>
        <div className="ar-tabela-wrap">
          <table className="ar-tabela ar-linha">
            <thead><tr><th>{nome[0].toUpperCase() + nome.slice(1)}</th><th className="dre-num">{regime === 'caixa' ? 'Recebido' : 'Faturado'}</th><th className="dre-num">Diferença</th>
              {ids.map(id => <th key={id} className="dre-num">{COLUNAS_PONTE[id]}</th>)}
              {regime === 'caixa' && <th className="dre-num">Venceu e não entrou</th>}</tr></thead>
            <tbody>
              {linha.map(l => (
                <tr key={l.periodo} className="ar-linha-clic" onClick={() => onAbrir(l.periodo)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onAbrir(l.periodo); }}>
                  <td><b>{rotuloPeriodo(l.periodo)}</b>{!l.primeiro && <span className="ar-mudo"> vs {rotuloPeriodo(l.comparado)}</span>}</td>
                  <td className="dre-num"><b>{fmt0(l.atual.total)}</b></td>
                  {l.primeiro ? <td className="dre-num ar-mudo">ponto de partida</td> : <td className={`dre-num ar-v ${tom(l.diferenca)}`}>{Math.abs(l.diferenca) < 0.005 ? '—' : `${l.diferenca > 0 ? '▲' : '▼'} ${fmt0(Math.abs(l.diferenca))}`}<small className="ar-mudo"> {fmtPct(pct(l.atual.total, l.anterior.total))}</small></td>}
                  {ids.map(id => (l.primeiro ? <td key={id} /> : <Cel key={id} v={l.ponte.find(x => x.id === id)?.valor || 0} />))}
                  {regime === 'caixa' && <td className="dre-num neg">{l.inadimplente > 0.005 ? fmt0(l.inadimplente) : '—'}</td>}
                </tr>
              ))}
            </tbody>
            {corpo.length > 0 && (
              <tfoot><tr><td>De {rotuloPeriodo(primeiro.periodo)} a {rotuloPeriodo(ultimo.periodo)}</td><td className="dre-num" />
                <td className={`dre-num ar-v ${tom(ultimo.atual.total - primeiro.atual.total)}`}>{fmtS(ultimo.atual.total - primeiro.atual.total)}</td>
                {ids.map(id => <Cel key={id} v={somaCol(id)} />)}
                {regime === 'caixa' && <td />}</tr></tfoot>
            )}
          </table>
        </div>
      </div>

      <div className="ar-cartao">
        <div className="ar-cartao-tit">Entradas e saídas de clientes no intervalo
          <span className="ar-dica">no {nome} em que o cliente entra ou sai no meio, aparece o impacto daquele {nome} e o de um {nome} completo</span></div>
        {eventos.length === 0 ? <div className="ar-vazio">Nenhum cliente de fixo entrou ou saiu no intervalo.</div> : (
          <div className="ar-tabela-wrap">
            <table className="ar-tabela">
              <thead><tr><th>{nome[0].toUpperCase() + nome.slice(1)}</th><th>Cliente</th><th>O que houve</th><th>Quem atende</th><th className="dre-num">Impacto no {nome}</th>{agrupar !== 'mes' && <th className="dre-num">Num {nome} completo</th>}</tr></thead>
              <tbody>
                {eventos.map(({ l, x, tipo }) => (
                  <tr key={`${l.periodo}|${tipo}|${x.chave}`}>
                    <td>{rotuloPeriodo(l.periodo)}</td>
                    <td><b>{x.cliente}</b>{x.voltou && <span className="ar-selo">voltou</span>}</td>
                    <td><span className={`ar-evento ${tipo}`}>{tipo === 'novos' ? (x.completando ? 'Entrada (completando)' : 'Entrada') : 'Saída'}</span> <Quando x={x} tipo={tipo} /></td>
                    <td><Alocacao lista={tipo === 'novos' ? x.alocAgora : x.alocAntes} /></td>
                    <td className={`dre-num ar-v ${tom(x.valor)}`}>{fmtS(x.valor)}</td>
                    {agrupar !== 'mes' && <td className={`dre-num ${tom(x.cheio)}`}>{x.cheio ? fmtS(x.cheio) : '—'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// ── Ponte (cascata): anterior → motivos → atual ─────────────────────────────
function Ponte({ a, onEscolher, escolhido }) {
  const caixa = useRef(null);
  const [largura, setLargura] = useState(900);
  useEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setLargura(Math.max(320, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const barras = [{ id: 'anterior', nome: rotuloPeriodo(a.comparado), valor: a.anterior.total, total: true }, ...a.ponte, { id: 'atual', nome: rotuloPeriodo(a.periodo), valor: a.atual.total, total: true }];
  let acum = 0;
  const geo = barras.map(b => {
    if (b.total) { acum = b.valor; return { ...b, de: 0, ate: b.valor }; }
    const de = acum; acum += b.valor;
    return { ...b, de, ate: acum };
  });
  const max = Math.max(...geo.map(g => Math.max(g.de, g.ate)), 1);
  const min = Math.min(0, ...geo.map(g => Math.min(g.de, g.ate)));
  // as barras de total começam numa base perto do menor valor, para as diferenças aparecerem
  const menorTopo = Math.min(...geo.map(g => Math.min(g.de === 0 && g.total ? g.ate : Math.min(g.de, g.ate))));
  const piso = Math.max(min, Math.floor((menorTopo * 0.82) / 1000) * 1000);
  const alt = 250, topo = 34, base = 46, esq = 12, dir = 12;
  const y = (v) => topo + (alt - topo - base) * (1 - (v - piso) / (max - piso || 1));
  const n = geo.length, passo = (largura - esq - dir) / n, lb = Math.min(86, passo * 0.62);
  const x = (i) => esq + passo * i + (passo - lb) / 2;
  return (
    <div className="ar-cartao" ref={caixa}>
      <div className="ar-cartao-tit">De {rotuloPeriodo(a.comparado)} para {rotuloPeriodo(a.periodo)}: o que explica a diferença
        <span className="ar-dica">{piso > 0 ? `barras de total a partir de ${fmt0(piso)} · ` : ''}clique numa barra para ver os clientes</span></div>
      <svg width={largura} height={alt} role="img" aria-label="Ponte entre os dois períodos">
        {geo.map((g, i) => {
          const y1 = y(Math.max(g.de, g.ate)), y2 = y(Math.max(piso, Math.min(g.de, g.ate)));
          const h = Math.max(2, y2 - y1);
          const cls = g.total ? 'tot' : tom(g.valor);
          const clicavel = !g.total;
          const ativo = escolhido === g.id;
          return (
            <g key={g.id} className={`ar-barra ${clicavel ? 'clic' : ''} ${ativo ? 'ativo' : ''}`} onClick={clicavel ? () => onEscolher(g.id) : undefined}
              role={clicavel ? 'button' : undefined} tabIndex={clicavel ? 0 : undefined} aria-label={`${g.nome}: ${fmtS(g.valor)}`}
              onKeyDown={clicavel ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onEscolher(g.id); } } : undefined}>
              <title>{g.total ? `${g.nome}: ${fmt(g.valor)}` : `${g.nome}: ${fmtS(g.valor)}`}</title>
              <rect x={x(i) - 6} y={topo - 30} width={lb + 12} height={alt - topo + 30} className="ar-alvo" />
              <rect x={x(i)} y={y1} width={lb} height={h} rx={4} className={`ar-r ${cls}`} />
              {i < n - 1 && <line x1={x(i) + lb} x2={x(i + 1)} y1={y(g.ate)} y2={y(g.ate)} className="ar-liga" />}
              <text x={x(i) + lb / 2} y={y1 - 8} textAnchor="middle" className={`ar-val ${cls}`}>
                {g.total ? curto(g.valor) : Math.abs(g.valor) < 0.005 ? '—' : `${g.valor > 0 ? '+' : '−'}${curto(g.valor)}`}
              </text>
              <text x={x(i) + lb / 2} y={alt - base + 18} textAnchor="middle" className="ar-nome">{g.nome}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ── Tendência: barras empilhadas fixo + extras (caixa: inadimplente por cima) ─
function Tendencia({ dados, regime, selecionado, onEscolher, titulo = 'Evolução', dica = 'clique num período para analisá-lo' }) {
  const caixa = useRef(null);
  const [largura, setLargura] = useState(900);
  const [foco, setFoco] = useState(null);
  useEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setLargura(Math.max(320, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const alt = 210, topo = 22, base = 26, esq = 54, dir = 10;
  const max = Math.max(1, ...dados.map(d => d.fixo + d.extra + d.inadimplente)) * 1.08;
  const y = (v) => topo + (alt - topo - base) * (1 - v / max);
  const passo = (largura - esq - dir) / dados.length, lb = Math.min(44, passo * 0.62);
  const x = (i) => esq + passo * i + (passo - lb) / 2;
  const marcas = [];
  const p = max > 200000 ? 50000 : max > 80000 ? 25000 : max > 30000 ? 10000 : 5000;
  for (let v = 0; v <= max; v += p) marcas.push(v);
  const f = foco != null ? dados[foco] : null;
  return (
    <div className="ar-cartao" ref={caixa}>
      <div className="ar-cartao-tit">{titulo}
        <span className="ar-legenda"><i className="ar-sw fixo" /> Fixo <i className="ar-sw extra" /> Extras {regime === 'caixa' && <><i className="ar-sw inad" /> Venceu e não entrou no período</>}</span>
        <span className="ar-dica">{dica}</span></div>
      <svg width={largura} height={alt} role="img" aria-label="Evolução por período" onMouseLeave={() => setFoco(null)}>
        <defs>
          <pattern id="ar-hach" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" className="ar-hach-bg" /><line x1="0" y1="0" x2="0" y2="6" className="ar-hach-ln" /></pattern>
        </defs>
        {marcas.map(v => <g key={v}><line x1={esq} x2={largura - dir} y1={y(v)} y2={y(v)} className="ar-grade" /><text x={esq - 8} y={y(v) + 4} textAnchor="end" className="ar-eixo">{v ? `${v / 1000} mil` : '0'}</text></g>)}
        {dados.map((d, i) => {
          const sel = d.periodo === selecionado;
          const yF = y(d.fixo), yE = y(d.fixo + d.extra), yI = y(d.fixo + d.extra + d.inadimplente);
          return (
            <g key={d.periodo} className={`ar-col ${sel ? 'sel' : ''}`} onClick={() => onEscolher(d.periodo)} onMouseEnter={() => setFoco(i)} role="button" tabIndex={0}
              aria-label={`${rotuloPeriodo(d.periodo)}: ${fmt(d.fixo + d.extra)}`} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onEscolher(d.periodo); } }}>
              <rect x={x(i) - (passo - lb) / 2} y={topo} width={passo} height={alt - topo - base} className="ar-alvo" />
              {d.inadimplente > 0 && <rect x={x(i)} y={yI} width={lb} height={Math.max(0, yE - yI)} className="ar-inad" fill="url(#ar-hach)" />}
              <rect x={x(i)} y={yE} width={lb} height={Math.max(0, yF - yE)} className="ar-extra" />
              <rect x={x(i)} y={yF} width={lb} height={Math.max(0, y(0) - yF)} className="ar-fixo" />
              <text x={x(i) + lb / 2} y={alt - base + 17} textAnchor="middle" className={`ar-eixo ${sel ? 'sel' : ''}`}>{rotuloPeriodo(d.periodo)}</text>
            </g>
          );
        })}
      </svg>
      {f && (
        <div className="ar-tooltip" style={{ left: Math.min(largura - 230, Math.max(0, x(foco) - 80)) }}>
          <b>{rotuloPeriodo(f.periodo)}</b>
          <div><span>Fixo</span><span>{fmt(f.fixo)}</span></div>
          <div><span>Extras</span><span>{fmt(f.extra)}</span></div>
          <div className="t"><span>Total</span><span>{fmt(f.fixo + f.extra)}</span></div>
          {regime === 'caixa' && <div className="i"><span>Venceu e não entrou</span><span>{fmt(f.inadimplente)}</span></div>}
        </div>
      )}
    </div>
  );
}

function Pessoas({ a, total, onEscolher }) {
  if (!a.pessoas.length) return null;
  const nomes = { novos: 'novos', saidas: 'saídas', variacoes: 'variação', transferencias: 'mudança de atendente', extras: 'extras', atrasos: 'atrasos' };
  return (
    <div className="ar-cartao">
      <div className="ar-cartao-tit">Por pessoa que atende <span className="ar-dica">o valor de cada cliente é dividido pelo % de alocação · clique para ver só a carteira dela</span></div>
      <div className="ar-pessoas">
        {a.pessoas.map(p => {
          const d = p.atual.total - p.anterior.total;
          const fatia = total > 0 ? (p.atual.total / total) * 100 : 0;
          const comps = p.ponte.filter(x => Math.abs(x.valor) > 0.005);
          return (
            <button key={p.pessoa} type="button" className="ar-pessoa" style={{ '--cor': corPessoa(p.pessoa) }} onClick={() => onEscolher(p.pessoa)}>
              <div className="ar-pessoa-topo"><span className="ar-pessoa-nome">{primeiroNome(p.pessoa)}</span><span className="ar-pessoa-fatia">{fatia.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}% do total</span></div>
              <div className="ar-pessoa-valor">{fmt0(p.atual.total)}</div>
              <div className={`ar-delta ${tom(d)}`}>{Math.abs(d) < 0.005 ? 'igual' : `${d > 0 ? '▲' : '▼'} ${fmt0(Math.abs(d))}`} <span>vs {rotuloPeriodo(a.comparado)} {fmtPct(pct(p.atual.total, p.anterior.total))}</span></div>
              <div className="ar-fatia"><i style={{ width: `${Math.min(100, fatia)}%` }} /></div>
              <div className="ar-pessoa-info">{p.nClientes} cliente{p.nClientes === 1 ? '' : 's'} de fixo · fixo {fmt0(p.atual.fixo)} · extras {fmt0(p.atual.extra)}</div>
              {p.inadimplencia > 0.005 && <div className="ar-pessoa-info neg">não entrou no período: {fmt0(p.inadimplencia)}</div>}
              {comps.length > 0 && <div className="ar-chips">{comps.map(c => <span key={c.id} className={`ar-chip ${tom(c.valor)}`}>{c.valor > 0 ? '+' : '−'}{curto(c.valor)} {nomes[c.id]}</span>)}</div>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Alocacao({ lista }) {
  if (!lista?.length) return <span className="ar-mudo">sem atendente</span>;
  const tot = lista.reduce((t, x) => t + x.valor, 0) || 1;
  // % arredondados que somam 100 (o maior fica com a sobra)
  const pcts = lista.map(x => Math.round((x.valor / tot) * 100));
  pcts[0] += 100 - pcts.reduce((t, v) => t + v, 0);
  return <span className="ar-aloc">{lista.map((x, i) => <span key={x.pessoa} className="ar-tag" style={{ '--cor': corPessoa(x.pessoa) }}>{primeiroNome(x.pessoa)}{lista.length > 1 ? ` ${pcts[i]}%` : ''}</span>)}</span>;
}

function Tabela({ aba, a, hoje, rotA, rotB, agrupar }) {
  const nome = NOME_PERIODO[agrupar];
  const cheio = agrupar !== 'mes';
  const c = a.clientes;
  const vazio = (msg) => <div className="ar-vazio">{msg}</div>;
  const Valor = ({ v }) => <td className={`dre-num ar-v ${tom(v)}`}>{fmtS(v)}</td>;
  if (aba === 'novos') return c.novos.length ? (
    <table className="ar-tabela"><thead><tr><th>Cliente</th><th>Contrato</th><th>Quando</th><th>Quem atende</th><th className="dre-num">Impacto em {rotA}</th>{cheio && <th className="dre-num">Num {nome} completo</th>}</tr></thead>
      <tbody>{c.novos.map(x => <tr key={x.chave}><td><b>{x.cliente}</b>{x.voltou && <span className="ar-selo">voltou</span>}</td><td>{x.contratos.join(', ')}</td><td><Quando x={x} tipo="novos" /></td><td><Alocacao lista={x.alocAgora} /></td><Valor v={x.valor} />{cheio && <td className={`dre-num ${tom(x.cheio)}`}>{fmtS(x.cheio)}</td>}</tr>)}</tbody></table>
  ) : vazio(`Nenhum cliente novo de fixo em ${rotA}.`);
  if (aba === 'saidas') return c.saidas.length ? (
    <table className="ar-tabela"><thead><tr><th>Cliente</th><th>Contrato</th><th>Quando</th><th>Quem atendia</th><th className="dre-num">Impacto em {rotA}</th>{cheio && <th className="dre-num">Num {nome} completo</th>}</tr></thead>
      <tbody>{c.saidas.map(x => <tr key={x.chave}><td><b>{x.cliente}</b></td><td>{x.contratos.join(', ')}</td><td><Quando x={x} tipo="saidas" /></td><td><Alocacao lista={x.alocAntes} /></td><Valor v={x.valor} />{cheio && <td className={`dre-num ${tom(x.cheio)}`}>{fmtS(x.cheio)}</td>}</tr>)}</tbody></table>
  ) : vazio(`Nenhum cliente de fixo saiu de ${rotB} para ${rotA}.`);
  if (aba === 'variacoes') return c.variacoes.length ? (
    <table className="ar-tabela"><thead><tr><th>Cliente</th><th>Quem atende</th><th className="dre-num">{rotB}</th><th className="dre-num">{rotA}</th><th className="dre-num">Diferença</th></tr></thead>
      <tbody>{c.variacoes.map(x => <tr key={x.chave}><td><b>{x.cliente}</b></td><td><Alocacao lista={x.alocAgora} /></td><td className="dre-num">{fmt(x.antes)}</td><td className="dre-num">{fmt(x.agora)}</td><Valor v={x.valor} /></tr>)}</tbody></table>
  ) : vazio('Nenhum cliente que continuou mudou de valor (sem reajuste nem desconto).');
  if (aba === 'transferencias') return c.transferencias.length ? (
    <table className="ar-tabela"><thead><tr><th>Cliente</th><th>Atendimento em {rotB}</th><th>Atendimento em {rotA}</th><th className="dre-num">Efeito para {primeiroNome(a.pessoa)}</th></tr></thead>
      <tbody>{c.transferencias.map(x => <tr key={x.chave}><td><b>{x.cliente}</b></td><td><Alocacao lista={x.alocAntes} /></td><td><Alocacao lista={x.alocAgora} /></td><Valor v={x.valor} /></tr>)}</tbody></table>
  ) : vazio('Nenhum cliente mudou de atendente entre os dois períodos.');
  if (aba === 'extras') return c.extras.length ? (
    <table className="ar-tabela"><thead><tr><th>Cliente</th><th className="dre-num">Extras em {rotB}</th><th className="dre-num">Extras em {rotA}</th><th className="dre-num">Diferença</th></tr></thead>
      <tbody>{c.extras.map(x => <tr key={x.chave}><td><b>{x.cliente}</b> <span className="ar-mudo">{x.contratos.join(', ')}</span></td><td className="dre-num">{fmt(x.antes)}</td><td className="dre-num">{fmt(x.agora)}</td><Valor v={x.valor} /></tr>)}</tbody></table>
  ) : vazio('Nenhum extra nos dois períodos.');
  if (aba === 'atrasos') {
    const inad = a.inadimplencia.itens, rec = a.foraDoPeriodo.itensAtrasados;
    return (
      <div className="ar-duas">
        <div>
          <div className="ar-sub-tit neg">Venceu em {rotA} e não entrou no período <b>{fmt(a.inadimplencia.fixo + a.inadimplencia.extra)}</b></div>
          {inad.length ? (
            <table className="ar-tabela"><thead><tr><th>Cliente</th><th>Tipo</th><th>Vencimento</th><th>Hoje</th><th className="dre-num">Valor</th></tr></thead>
              <tbody>{inad.map(x => <tr key={x.id}><td><b>{x.cliente}</b> <span className="ar-mudo">{x.contrato}{x.numero ? ` #${x.numero}` : ''}</span></td><td>{x.tipo === 'fixo' ? 'Fixo' : 'Extra'}</td><td>{dataBr(x.venc)}</td>
                <td>{x.pago ? <span className="ar-ok">pago em {dataBr(x.pago)}</span> : <span className="ar-atraso">em aberto há {diasEntre(x.venc, hoje)} dias</span>}</td><td className="dre-num">{fmt(x.valorPessoa)}</td></tr>)}</tbody></table>
          ) : vazio('Tudo o que venceu no período entrou no período.')}
        </div>
        <div>
          <div className="ar-sub-tit pos">Entrou em {rotA}, mas tinha vencido antes <b>{fmt(a.foraDoPeriodo.atrasados)}</b></div>
          {rec.length ? (
            <table className="ar-tabela"><thead><tr><th>Cliente</th><th>Vencimento</th><th>Pago em</th><th className="dre-num">Valor</th></tr></thead>
              <tbody>{rec.map(x => <tr key={x.id}><td><b>{x.cliente}</b> <span className="ar-mudo">{x.contrato}{x.numero ? ` #${x.numero}` : ''}</span></td><td>{dataBr(x.venc)}</td><td>{dataBr(x.pago)}</td><td className="dre-num">{fmt(x.valorPessoa)}</td></tr>)}</tbody></table>
          ) : vazio('Nenhum atrasado de períodos anteriores entrou agora.')}
          {(a.foraDoPeriodo.adiantados > 0.005 || a.foraDoPeriodo.pagosAntes > 0.005) && (
            <p className="ar-nota">{a.foraDoPeriodo.adiantados > 0.005 && <>Pago antes do vencimento (vence depois): {fmt(a.foraDoPeriodo.adiantados)}. </>}
              {a.foraDoPeriodo.pagosAntes > 0.005 && <>Venceu no período mas já tinha sido pago antes: {fmt(a.foraDoPeriodo.pagosAntes)}.</>}</p>
          )}
        </div>
      </div>
    );
  }
  return null;
}

const carregarDaApi = () => apiFetch('/api/recebimentos').then(async r => {
  const j = await r.json().catch(() => ({ error: `erro ${r.status}` }));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
});

export default function AnaliseRecebimentosModule({ carregar = carregarDaApi, hojeFixo = null, inicial = {} }) {
  const hoje = hojeFixo || hojeBrasil();
  const [itens, setItens] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [regime, setRegime] = useState(inicial.regime || 'competencia');
  const [agrupar, setAgrupar] = useState(inicial.agrupar || 'mes');
  const [periodo, setPeriodo] = useState(() => inicial.periodo || periodoAnterior(hoje.slice(0, 7)));
  const [comparar, setComparar] = useState('anterior');
  const [pessoa, setPessoa] = useState(inicial.pessoa || null);
  const [modo, setModo] = useState(inicial.modo || 'comparar'); // 'comparar' | 'linha'
  const anoHoje = Number(hoje.slice(0, 4));
  const [intervalo, setIntervalo] = useState(inicial.intervalo || 'dois'); // 'dois' | 'AAAA'
  const [abaEscolhida, setAbaEscolhida] = useState(null); // { chave, id }; sem escolha = a do maior motivo
  const tabelaRef = useRef(null);

  const buscar = () => {
    setCarregando(true); setErro('');
    return carregar().then(setItens).catch(e => setErro(e.message || String(e))).finally(() => setCarregando(false));
  };
  useEffect(() => {
    let vivo = true;
    carregar().then(d => { if (vivo) setItens(d); }).catch(e => { if (vivo) setErro(e.message || String(e)); }).finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const comparado = periodoAnterior(periodo, agrupar === 'ano' ? 'anterior' : comparar);
  // aba escolhida vale para a combinação atual; ao mudar período/visão/pessoa volta para a do maior motivo
  const chaveAba = [periodo, comparar, regime, pessoa, agrupar].join('|');
  const a = useMemo(() => (itens ? analisar(itens, { periodo, comparado, regime, agrupar, hoje, pessoa }) : null), [itens, periodo, comparado, regime, agrupar, hoje, pessoa]);
  const geral = useMemo(() => (itens && pessoa ? analisar(itens, { periodo, comparado, regime, agrupar, hoje }) : a), [itens, pessoa, a, periodo, comparado, regime, agrupar, hoje]);
  const n = agrupar === 'ano' ? 5 : agrupar === 'trimestre' ? 8 : 13;
  const tendencia = useMemo(() => (itens ? serie(itens, { periodos: ultimosPeriodos(periodo, n), regime, agrupar, hoje, pessoa }) : []), [itens, periodo, n, regime, agrupar, hoje, pessoa]);
  const pessoasDisponiveis = geral?.pessoas.map(p => p.pessoa) || [];
  const agruparLinha = agrupar === 'ano' ? 'trimestre' : agrupar;
  const [anoDe, anoAte] = intervalo === 'dois' ? [anoHoje - 1, anoHoje] : [Number(intervalo), Number(intervalo)];
  const periodosLinha = useMemo(() => listarPeriodos(`${anoDe}-01`, `${anoAte}-12`, agruparLinha), [anoDe, anoAte, agruparLinha]);
  const linha = useMemo(() => (itens && modo === 'linha' ? linhaDoTempo(itens, { periodos: periodosLinha, regime, agrupar: agruparLinha, hoje, pessoa }) : null), [itens, modo, periodosLinha, regime, agruparLinha, hoje, pessoa]);
  const serieLinha = useMemo(() => (itens && modo === 'linha' ? serie(itens, { periodos: periodosLinha, regime, agrupar: agruparLinha, hoje, pessoa }) : []), [itens, modo, periodosLinha, regime, agruparLinha, hoje, pessoa]);
  const abrirPeriodo = (p) => { setAgrupar(agruparLinha); setPeriodo(p); setComparar('anterior'); setModo('comparar'); window.scrollTo?.({ top: 0, behavior: 'smooth' }); };

  const mudarAgrupar = (g) => {
    const mes = (fimPeriodo(periodo) > hoje ? hoje : fimPeriodo(periodo)).slice(0, 7);
    setAgrupar(g);
    setPeriodo(periodoDe(`${mes}-01`, g));
  };
  const escolherBarra = (id) => {
    setAbaEscolhida({ chave: chaveAba, id });
    setTimeout(() => tabelaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  const futuro = inicioPeriodo(periodo) > hoje;
  const emAndamento = !futuro && fimPeriodo(periodo) >= hoje;

  const rotA = rotuloPeriodo(periodo), rotB = rotuloPeriodo(comparado);
  const nomeValor = regime === 'caixa' ? 'Recebido' : 'Faturado';
  const abas = a ? [
    ['novos', 'Novos clientes', a.clientes.novos.length, a.ponte.find(x => x.id === 'novos')?.valor],
    ['saidas', 'Saídas', a.clientes.saidas.length, a.ponte.find(x => x.id === 'saidas')?.valor],
    ['variacoes', 'Variação de valor', a.clientes.variacoes.length, a.ponte.find(x => x.id === 'variacoes')?.valor],
    ...(pessoa ? [['transferencias', 'Mudança de atendente', a.clientes.transferencias.length, a.ponte.find(x => x.id === 'transferencias')?.valor]] : []),
    ['extras', 'Extras', a.clientes.extras.length, a.ponte.find(x => x.id === 'extras')?.valor],
    ...(regime === 'caixa' ? [['atrasos', 'Atrasos e inadimplência', a.inadimplencia.itens.length + a.foraDoPeriodo.itensAtrasados.length, a.ponte.find(x => x.id === 'atrasos')?.valor]] : []),
  ] : [];
  const maior = abas.reduce((m, x) => (Math.abs(x[3] || 0) > Math.abs(m?.[3] || 0) ? x : m), null);
  const aba = abaEscolhida?.chave === chaveAba ? abaEscolhida.id : null;
  const abaAtual = abas.some(x => x[0] === aba) ? aba : (maior && Math.abs(maior[3] || 0) > 0.005 ? maior[0] : 'novos');
  const ms = a ? motivos(a) : [];

  return (
    <div className="ar">
      <div className="dre-barra">
        <div className="dre-linha">
          <div className="dre-campo">
            <span className="dre-rot">Modo</span>
            <div className="dre-segmento" role="group" aria-label="Modo">
              {[['comparar', 'Comparar 2 períodos'], ['linha', 'Linha do tempo']].map(([v, r]) => (
                <button key={v} type="button" className={modo === v ? 'ativo' : ''} aria-pressed={modo === v} onClick={() => setModo(v)}>{r}</button>
              ))}
            </div>
          </div>
          <div className="dre-campo">
            <span className="dre-rot">Visão</span>
            <div className="dre-segmento" role="group" aria-label="Regime">
              {[['competencia', 'Faturado (competência)'], ['caixa', 'Recebido (caixa)']].map(([v, r]) => (
                <button key={v} type="button" className={regime === v ? 'ativo' : ''} aria-pressed={regime === v} onClick={() => setRegime(v)}>{r}</button>
              ))}
            </div>
          </div>
          <div className="dre-campo">
            <span className="dre-rot">Período</span>
            <div className="dre-segmento" role="group" aria-label="Agrupar por">
              {AGRUPAR.filter(([v]) => modo === 'comparar' || v !== 'ano').map(([v, r]) => {
                const at = (modo === 'linha' ? agruparLinha : agrupar) === v;
                return <button key={v} type="button" className={at ? 'ativo' : ''} aria-pressed={at} onClick={() => mudarAgrupar(v)}>{r}</button>;
              })}
            </div>
          </div>
          {modo === 'linha' && (
            <div className="dre-campo">
              <span className="dre-rot">Intervalo</span>
              <div className="dre-segmento" role="group" aria-label="Intervalo">
                {[[String(anoHoje - 1), String(anoHoje - 1)], [String(anoHoje), String(anoHoje)], ['dois', `${anoHoje - 1} e ${anoHoje}`], [String(anoHoje + 1), `${anoHoje + 1} (previsto)`]].map(([v, r]) => (
                  <button key={v} type="button" className={intervalo === v ? 'ativo' : ''} aria-pressed={intervalo === v} onClick={() => setIntervalo(v)}>{r}</button>
                ))}
              </div>
            </div>
          )}
          {modo === 'comparar' && <>
          <div className="dre-campo">
            <span className="dre-rot">&nbsp;</span>
            <div className="dre-segmento ar-nav" role="group" aria-label="Escolher período">
              <button type="button" onClick={() => setPeriodo(periodoAnterior(periodo))} aria-label="Período anterior">‹</button>
              <button type="button" className="ativo ar-per" aria-live="polite">{rotA}</button>
              <button type="button" onClick={() => setPeriodo(periodoSeguinte(periodo))} aria-label="Próximo período">›</button>
            </div>
          </div>
          <div className="dre-campo">
            <span className="dre-rot">Comparar com</span>
            <div className="dre-segmento" role="group" aria-label="Comparar com">
              {[['anterior', `Período anterior (${rotuloPeriodo(periodoAnterior(periodo))})`], ...(agrupar === 'ano' ? [] : [['ano', `Mesmo período do ano anterior (${rotuloPeriodo(periodoAnterior(periodo, 'ano'))})`]])].map(([v, r]) => (
                <button key={v} type="button" className={(agrupar === 'ano' ? 'anterior' : comparar) === v ? 'ativo' : ''} aria-pressed={(agrupar === 'ano' ? 'anterior' : comparar) === v} onClick={() => setComparar(v)}>{r}</button>
              ))}
            </div>
          </div>
          </>}
          <div className="dre-acoes">
            <button type="button" className="btn btn-secondary btn-sm" onClick={buscar} disabled={carregando} aria-label="Recarregar" title="Recarregar"><IconeRecarregar /></button>
          </div>
        </div>
        {pessoasDisponiveis.length > 0 && (
          <div className="dre-linha">
            <div className="dre-campo">
              <span className="dre-rot">Carteira</span>
              <div className="ar-filtro-pessoas" role="group" aria-label="Ver por pessoa">
                <button type="button" className={!pessoa ? 'ativo' : ''} aria-pressed={!pessoa} onClick={() => setPessoa(null)}>Todos</button>
                {pessoasDisponiveis.map(p => (
                  <button key={p} type="button" className={pessoa === p ? 'ativo' : ''} aria-pressed={pessoa === p} style={{ '--cor': corPessoa(p) }} onClick={() => setPessoa(pessoa === p ? null : p)}>
                    <i aria-hidden="true" />{primeiroNome(p)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <p className="dre-nota">
        {regime === 'caixa'
          ? 'Recebido (caixa): parcelas pela data em que foram pagas, mais recebimentos avulsos. A ponte separa o que mudou no valor dos contratos do efeito dos atrasos (o que venceu e não entrou, e o que entrou de vencimentos anteriores).'
          : 'Faturado (competência): parcelas no mês do serviço (mesma regra da DRE), pagas ou não. Fixo = contratos de partido fixo; Extras = projetos por etapas, mensais e avulsos.'}
        {pessoa && ` Mostrando só a carteira de ${primeiroNome(pessoa)}: cada cliente entra pelo % de alocação dela no período.`}
      </p>

      {erro && <div className="dre-erro">Não foi possível carregar: {erro}</div>}
      {!a && !erro && <div className="dre-vazio">Carregando…</div>}

      {a && modo === 'linha' && linha && (
        <>
          <Tendencia dados={serieLinha} regime={regime} selecionado={null} onEscolher={abrirPeriodo} titulo={`${regime === 'caixa' ? 'Recebido' : 'Faturado'} por ${NOME_PERIODO[agruparLinha]}`} dica="clique num período para abrir a análise dele" />
          <LinhaDoTempo linha={linha} regime={regime} agrupar={agruparLinha} pessoa={pessoa} onAbrir={abrirPeriodo} />
        </>
      )}

      {a && modo === 'comparar' && (
        <>
          {futuro && <div className="ar-aviso">{rotA} ainda não começou: {regime === 'caixa' ? 'nada foi recebido ainda.' : 'os valores são das parcelas já lançadas (previsão).'}</div>}
          {emAndamento && <div className="ar-aviso">{rotA} ainda está em andamento (hoje é {dataBr(hoje)}){regime === 'caixa' ? ' — compare com cuidado: o período anterior está completo.' : '.'}</div>}

          <div className="ar-resumo">
            <div className="ar-hero">
              <div className="ar-hero-rot">{nomeValor} em {rotA}{pessoa ? ` · ${primeiroNome(pessoa)}` : ''}</div>
              <div className="ar-hero-valor">{fmt(a.atual.total)}</div>
              <div className={`ar-delta grande ${tom(a.diferenca)}`}>
                {Math.abs(a.diferenca) < 0.005 ? 'igual' : `${a.diferenca > 0 ? '▲' : '▼'} ${fmt(Math.abs(a.diferenca))} ${fmtPct(pct(a.atual.total, a.anterior.total))}`}
                <span> vs {rotB} ({fmt(a.anterior.total)})</span>
              </div>
              <div className="ar-split">
                {[['Fixo', a.atual.fixo, a.anterior.fixo, 'fixo'], ['Extras', a.atual.extra, a.anterior.extra, 'extra']].map(([r, v, ant, k]) => (
                  <div key={r} className="ar-split-item">
                    <span><i className={`ar-sw ${k}`} /> {r}</span><b>{fmt(v)}</b>
                    <small className={tom(v - ant)}>{Math.abs(v - ant) < 0.005 ? 'igual' : fmtS(v - ant)}</small>
                  </div>
                ))}
              </div>
            </div>
            <div className="ar-motivos">
              <div className="ar-hero-rot">Por que {Math.abs(a.diferenca) < 0.005 ? 'ficou igual' : a.diferenca > 0 ? 'subiu' : 'caiu'}</div>
              {ms.length === 0 && <p className="ar-mudo">Nenhuma mudança entre {rotB} e {rotA}.</p>}
              <ul>{ms.map((m, i) => <li key={i}><span className={`ar-v ${tom(m.valor)}`}>{fmtS(m.valor)}</span><span>{m.texto}</span></li>)}</ul>
            </div>
            {regime === 'caixa' && (
              <div className="ar-inad-card">
                <div className="ar-hero-rot">Venceu em {rotA} e não entrou no período</div>
                <div className="ar-inad-valor">{fmt(a.inadimplencia.fixo + a.inadimplencia.extra)}</div>
                <div className="ar-split">
                  <div className="ar-split-item"><span>Fixo</span><b>{fmt(a.inadimplencia.fixo)}</b></div>
                  <div className="ar-split-item"><span>Extras</span><b>{fmt(a.inadimplencia.extra)}</b></div>
                </div>
                <div className="ar-pessoa-info">ainda em aberto hoje: <b>{fmt(a.inadimplencia.emAberto)}</b> · em {rotB}: {fmt(a.inadimplencia.anterior)}</div>
                {a.aVencer.total > 0.005 && <div className="ar-pessoa-info">ainda vai vencer em {rotA}: {fmt(a.aVencer.total)}</div>}
                <button type="button" className="ar-link" onClick={() => escolherBarra('atrasos')}>ver as parcelas</button>
              </div>
            )}
          </div>

          <Ponte a={a} onEscolher={escolherBarra} escolhido={abaAtual} />

          {!pessoa && <Pessoas a={a} total={a.atual.total} onEscolher={setPessoa} />}

          <Tendencia dados={tendencia} regime={regime} selecionado={periodo} onEscolher={setPeriodo} />

          <div className="ar-cartao" ref={tabelaRef}>
            <div className="ar-abas" role="tablist" aria-label="Detalhe por cliente">
              {abas.map(([id, nome, qtd, valor]) => (
                <button key={id} type="button" role="tab" aria-selected={abaAtual === id} className={abaAtual === id ? 'ativo' : ''} onClick={() => setAbaEscolhida({ chave: chaveAba, id })}>
                  <span>{nome} <small>({qtd})</small></span>
                  <b className={tom(valor || 0)}>{Math.abs(valor || 0) < 0.005 ? '—' : fmtS(valor)}</b>
                </button>
              ))}
            </div>
            <div className="ar-tabela-wrap"><Tabela aba={abaAtual} a={a} hoje={hoje} rotA={rotA} rotB={rotB} agrupar={agrupar} /></div>
          </div>
        </>
      )}
    </div>
  );
}
