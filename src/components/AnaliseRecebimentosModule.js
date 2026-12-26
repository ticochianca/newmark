'use client';

// Recebimentos: "O que aconteceu" (AnaliseHistoria) e a tabela clientes × períodos, no faturado (competência) ou no
// recebido (caixa). Regras em src/lib/analiseRecebimentos.mjs.
import { useState, useEffect, useMemo, useRef } from 'react';
import { apiFetch } from '@/lib/apiFetch';
import { serie, matrizClientes, pessoasDosItens, pesoDe, INICIO_DADOS, mesesEntre, SEM_ATENDENTE } from '@/lib/analiseRecebimentos.mjs';
import { rotuloPeriodo, listarPeriodos, mesesDoPeriodo } from '@/lib/dre.mjs';
import { hojeBrasil } from '@/lib/saldo.mjs';
import { getPersonColor } from '@/lib/personColors';
import AnaliseHistoria from '@/components/AnaliseHistoria';
import { IconeRecarregar } from '@/components/Icones';

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const primeiroNome = (n) => (n === SEM_ATENDENTE ? n : String(n).split(' ')[0]);
const corPessoa = (n) => (n === SEM_ATENDENTE ? 'var(--text-muted)' : getPersonColor(n).border);

const AGRUPAR = [['mes', 'Mês'], ['trimestre', 'Trimestre'], ['semestre', 'Semestre']];
const NOME_PERIODO = { mes: 'mês', trimestre: 'trimestre', semestre: 'semestre' };

const numMz = (v) => (Math.abs(v || 0) < 0.005 ? '' : Math.round(v).toLocaleString('pt-BR'));
function GrupoMatriz({ id, titulo, g, mz, pessoa, nome, aberto, onAlternar, rotAtraso, destaque }) {
  return (
    <>
      <tr className="ar-mz-grupo">
        <th scope="row"><button type="button" className="ar-mz-toggle" aria-expanded={aberto} onClick={() => onAlternar(id)}><span aria-hidden="true">{aberto ? '▾' : '▸'}</span> {titulo} <small>({g.clientes.length} cliente{g.clientes.length === 1 ? '' : 's'})</small></button></th>
        {mz.periodos.map(p => <td key={p} className={`dre-num ${p === destaque ? 'destaque' : ''}`}>{numMz(g.total[p]) || '–'}</td>)}
      </tr>
      {aberto && g.clientes.map(c => (
        <tr key={c.chave} className="ar-mz-cli">
          <th scope="row" title={c.contratos.join(', ')}><div className="ar-mz-rot"><span className="ar-mz-nome">{c.cliente}</span>{!pessoa && <Alocacao lista={c.aloc.map(a => ({ pessoa: a.pessoa, valor: a.pct }))} />}</div></th>
          {mz.periodos.map(p => {
            const m = c.marcas[p] || {};
            const cls = [m.entrada ? 'ent' : '', m.saida ? 'sai' : '', p === destaque ? 'destaque' : ''].join(' ');
            const dica = [
              m.entrada && `${m.entrada.voltou ? 'Voltou' : 'Entrou'} em ${m.entrada.rotulo}${m.entrada.parcial ? ` — ${nome} incompleto` : ''}`,
              m.saida && `Saiu: último mês ${m.saida.rotulo}${m.saida.parcial ? ` — ${nome} incompleto` : ''}`,
            ].filter(Boolean).join(' · ');
            return (
              <td key={p} className={`dre-num ${cls}`} title={dica || undefined}>
                {m.entrada && <span className="ar-mz-marca ent" aria-label={dica}>{m.entrada.parcial ? '◐' : '●'}</span>}
                {numMz(c.valores[p]) || <span className="ar-mz-vazio">·</span>}
                {m.saida && <span className="ar-mz-marca sai" aria-label={dica}>{m.saida.parcial ? '◐' : '●'}</span>}
              </td>
            );
          })}
        </tr>
      ))}
      {aberto && (
        <tr className="ar-mz-atraso">
          <th scope="row">Atrasos <small>{rotAtraso} · não soma</small></th>
          {mz.periodos.map(p => <td key={p} className={`dre-num ${p === destaque ? 'destaque' : ''}`}>{numMz(g.atrasos[p]) || ''}</td>)}
        </tr>
      )}
    </>
  );
}

// ── Linha do tempo em tabela: clientes × períodos ───────────────────────────
function Matriz({ mz, regime, agrupar, pessoa, destaque }) {
  const [fechados, setFechados] = useState(() => new Set());
  const alternar = (k) => setFechados(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const caixa = useRef(null);
  // traz a coluna destacada para a área visível, sem ficar atrás da coluna fixa de clientes
  useEffect(() => {
    const el = caixa.current, col = el?.querySelector('th.destaque');
    if (col) el.scrollTo({ left: Math.max(0, col.offsetLeft - el.clientWidth / 2), behavior: 'smooth' });
  }, [destaque]);
  const nome = NOME_PERIODO[agrupar];
  const num = (v) => (Math.abs(v || 0) < 0.005 ? '' : Math.round(v).toLocaleString('pt-BR'));
  const rotAtraso = regime === 'caixa' ? 'Venceu e não entrou no período' : 'Faturado, vencido e ainda em aberto';
  return (
    <div className="ar-cartao">
      <div className="ar-cartao-tit">Clientes por {nome}{pessoa ? ` · carteira de ${primeiroNome(pessoa)}` : ''}
        <span className="ar-legenda"><span className="ar-mz-marca ent">●</span> entrou <span className="ar-mz-marca sai">●</span> saiu <span className="ar-mz-marca ent">◐</span> no meio do {nome} (período incompleto)</span>
        <span className="ar-dica">valores em R$</span></div>
      <div className="ar-mz-wrap" ref={caixa}>
        <table className="ar-mz">
          <thead><tr><th>Cliente</th>{mz.periodos.map(p => <th key={p} className={`dre-num ${p === destaque ? 'destaque' : ''}`}>{rotuloPeriodo(p)}</th>)}</tr></thead>
          <tbody>
            <tr className="ar-mz-total"><th scope="row">{regime === 'caixa' ? 'Total recebido' : 'Total faturado'}</th>{mz.periodos.map(p => <td key={p} className={`dre-num ${p === destaque ? 'destaque' : ''}`}>{num(mz.total[p]) || '–'}</td>)}</tr>
            {[['fixo', 'Total fixo'], ['extra', 'Total extras']].map(([id, titulo]) => (
              <GrupoMatriz key={id} id={id} titulo={titulo} g={mz[id]} mz={mz} pessoa={pessoa} nome={nome} aberto={!fechados.has(id)} onAlternar={alternar} rotAtraso={rotAtraso} destaque={destaque} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Tendência: barras empilhadas fixo + extras (caixa: inadimplente por cima) ─
function Tendencia({ dados, regime, selecionado, onEscolher, titulo, dica }) {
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

function Alocacao({ lista }) {
  if (!lista?.length) return <span className="ar-mudo">sem atendente</span>;
  const tot = lista.reduce((t, x) => t + x.valor, 0) || 1;
  // % arredondados que somam 100 (o maior fica com a sobra)
  const pcts = lista.map(x => Math.round((x.valor / tot) * 100));
  pcts[0] += 100 - pcts.reduce((t, v) => t + v, 0);
  return <span className="ar-aloc">{lista.map((x, i) => <span key={x.pessoa} className="ar-tag" style={{ '--cor': corPessoa(x.pessoa) }}>{primeiroNome(x.pessoa)}{lista.length > 1 ? ` ${pcts[i]}%` : ''}</span>)}</span>;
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
  const [destaque, setDestaque] = useState(inicial.destaque || null); // período destacado na tabela
  const [pessoa, setPessoa] = useState(inicial.pessoa || null);
  const [modo, setModo] = useState(inicial.modo || 'historia'); // 'historia' | 'linha'
  const anoHoje = Number(hoje.slice(0, 4));
  const [[anoDe, anoAte], setAnos] = useState(inicial.anos || [anoHoje, anoHoje]); // primeiro e último ano marcados
  const [faixa, setFaixa] = useState(inicial.de && inicial.ate ? { de: inicial.de, ate: inicial.ate } : null); // datas exatas (meses)

  const buscar = () => {
    setCarregando(true); setErro('');
    return carregar().then(setItens).catch(e => setErro(e.message || String(e))).finally(() => setCarregando(false));
  };
  useEffect(() => {
    let vivo = true;
    carregar().then(d => { if (vivo) setItens(d); }).catch(e => { if (vivo) setErro(e.message || String(e)); }).finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const anos = [];
  for (let x = Number(INICIO_DADOS.slice(0, 4)); x <= anoHoje + 1; x++) anos.push(x);
  // Marca/desmarca um ano. Os anos ficam sempre em sequência (marcar 2027 com 2025 traz 2026; tirar o do meio fica com
  // os anteriores) e sobra pelo menos um.
  // com as datas exatas abertas, clicar num ano volta para os anos, só com ele marcado
  const alternarAno = (x) => (faixa ? (setFaixa(null), setAnos([x, x])) : setAnos(([d, a]) => {
    if (x < d || x > a) return [Math.min(x, d), Math.max(x, a)];
    if (d === a) return [d, a];
    return x === d ? [d + 1, a] : [d, x - 1];
  }));
  const [mesDe, mesAte] = faixa ? [faixa.de, faixa.ate] : [`${anoDe}-01`, `${anoAte}-12`];
  const mesesEscolha = mesesEntre(INICIO_DADOS, `${anoHoje + 1}-12`);
  const abrirFaixa = () => setFaixa(faixa ? null : { de: mesDe, ate: mesAte });
  // "de" depois de "até": o outro acompanha
  const mudarFaixa = (campo, v) => setFaixa(f => {
    const n = { ...f, [campo]: v };
    if (n.de > n.ate) { if (campo === 'de') n.ate = v; else n.de = v; }
    return n;
  });
  // quem tem carteira no intervalo escolhido (a pessoa já selecionada continua na lista)
  const pessoasDisponiveis = useMemo(() => {
    const noIntervalo = (d) => d >= mesDe && d <= `${mesAte}-31`;
    const doPeriodo = (itens || []).filter(it => noIntervalo(it.comp) || (it.pago && noIntervalo(it.pago)));
    const ps = pessoasDosItens(doPeriodo);
    if (!ps.includes(SEM_ATENDENTE) && doPeriodo.some(it => pesoDe(it, SEM_ATENDENTE) > 0.001)) ps.push(SEM_ATENDENTE);
    return pessoa && !ps.includes(pessoa) ? [...ps, pessoa] : ps;
  }, [itens, mesDe, mesAte, pessoa]);
  const periodosLinha = useMemo(() => listarPeriodos(mesDe, mesAte, agrupar), [mesDe, mesAte, agrupar]);
  // trimestre/semestre com datas exatas: os períodos das pontas entram inteiros
  const mesesDe = (p) => { const { ano, de, ate } = mesesDoPeriodo(p); return mesesEntre(`${ano}-${String(de).padStart(2, '0')}`, `${ano}-${String(ate).padStart(2, '0')}`); };
  const sobra = periodosLinha.length ? [...new Set([...mesesDe(periodosLinha[0]), ...mesesDe(periodosLinha[periodosLinha.length - 1])])].filter(m => m < mesDe || m > mesAte) : [];
  const mz = useMemo(() => (itens && modo === 'linha' ? matrizClientes(itens, { periodos: periodosLinha, regime, agrupar, hoje, pessoa }) : null), [itens, modo, periodosLinha, regime, agrupar, hoje, pessoa]);
  const serieLinha = useMemo(() => (itens && modo === 'linha' ? serie(itens, { periodos: periodosLinha, regime, agrupar, hoje, pessoa }) : []), [itens, modo, periodosLinha, regime, agrupar, hoje, pessoa]);
  // clique num mês de "O que aconteceu": abre a tabela por mês com a coluna dele destacada
  const abrirMes = (m) => { setAgrupar('mes'); setDestaque(m); setModo('linha'); window.scrollTo?.({ top: 0, behavior: 'smooth' }); };
  const mudarAgrupar = (g) => { setAgrupar(g); setDestaque(null); };

  return (
    <div className="ar">
      <div className="dre-barra">
        <div className="dre-linha">
          <div className="dre-campo">
            <span className="dre-rot">Modo</span>
            <div className="dre-segmento" role="group" aria-label="Modo">
              {[['historia', 'O que aconteceu'], ['linha', 'Tabela por cliente']].map(([v, r]) => (
                <button key={v} type="button" className={modo === v ? 'ativo' : ''} aria-pressed={modo === v} onClick={() => { setModo(v); setDestaque(null); }}>{r}</button>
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
          {modo !== 'historia' && <div className="dre-campo">
            <span className="dre-rot">Período</span>
            <div className="dre-segmento" role="group" aria-label="Agrupar por">
              {AGRUPAR.map(([v, r]) => (
                <button key={v} type="button" className={agrupar === v ? 'ativo' : ''} aria-pressed={agrupar === v} onClick={() => mudarAgrupar(v)}>{r}</button>
              ))}
            </div>
          </div>}
          <div className="dre-campo">
            <span className="dre-rot">Intervalo</span>
            <div className="dre-segmento" role="group" aria-label="Anos (clique para marcar ou desmarcar)">
              {anos.map(x => {
                const at = !faixa && x >= anoDe && x <= anoAte;
                return <button key={x} type="button" className={at ? 'ativo' : ''} aria-pressed={at} title={x > anoHoje ? 'Previsão: o que já está lançado' : undefined} onClick={() => alternarAno(x)}>{x}</button>;
              })}
              <button type="button" className={faixa ? 'ativo' : ''} aria-pressed={!!faixa} onClick={abrirFaixa}>Datas exatas</button>
            </div>
          </div>
          {faixa && (
            <div className="dre-campo">
              <span className="dre-rot">De … até</span>
              <div className="ar-faixa">
                <select className="form-control" aria-label="De" value={faixa.de} onChange={e => mudarFaixa('de', e.target.value)}>
                  {mesesEscolha.map(m => <option key={m} value={m}>{rotuloPeriodo(m)}</option>)}
                </select>
                <span>até</span>
                <select className="form-control" aria-label="Até" value={faixa.ate} onChange={e => mudarFaixa('ate', e.target.value)}>
                  {mesesEscolha.map(m => <option key={m} value={m}>{rotuloPeriodo(m)}</option>)}
                </select>
              </div>
            </div>
          )}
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

      {modo !== 'historia' && <p className="dre-nota">
        {regime === 'caixa'
          ? 'Recebido (caixa): parcelas pela data em que foram pagas, mais recebimentos avulsos. Atrasos = o que venceu e não entrou no período.'
          : 'Faturado (competência): parcelas no mês do serviço (mesma regra da DRE), pagas ou não. Fixo = contratos de partido fixo; Extras = projetos por etapas, mensais e avulsos.'}
        {sobra.length > 0 && ` Os ${NOME_PERIODO[agrupar]}s das pontas aparecem inteiros: ${sobra.map(rotuloPeriodo).join(', ')} também entra${sobra.length > 1 ? 'm' : ''}.`}
        {pessoa && ` Mostrando só a carteira de ${primeiroNome(pessoa)}: cada cliente entra pelo % de alocação dela no período.`}
      </p>}

      {erro && <div className="dre-erro">Não foi possível carregar: {erro}</div>}
      {!itens && !erro && <div className="dre-vazio">Carregando…</div>}

      {itens && modo === 'historia' && (
        <AnaliseHistoria itens={itens} regime={regime} de={mesDe} ate={mesAte} hoje={hoje} pessoa={pessoa} onPessoa={setPessoa} onMes={abrirMes} />
      )}

      {mz && (
        <>
          <Tendencia dados={serieLinha} regime={regime} selecionado={destaque} onEscolher={(p) => setDestaque(destaque === p ? null : p)} titulo={`${regime === 'caixa' ? 'Recebido' : 'Faturado'} por ${NOME_PERIODO[agrupar]}`} dica={`clique num ${NOME_PERIODO[agrupar]} para destacá-lo na tabela`} />
          <Matriz mz={mz} regime={regime} agrupar={agrupar} pessoa={pessoa} destaque={destaque} />
        </>
      )}
    </div>
  );
}
