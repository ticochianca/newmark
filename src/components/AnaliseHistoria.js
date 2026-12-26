'use client';

// "O que aconteceu": frase com a resposta, balança (o que tirou × o que somou no fixo mensal, cliente a cliente) e uma
// trilha por pessoa, mês a mês, com o nome do cliente no mês em que entrou, saiu ou trocou de atendente.
// Regras em src/lib/analiseRecebimentos.mjs (historia).
import { useMemo, useState } from 'react';
import { historia, serie, extrasDoPeriodo, pesoDe, periodoAnterior, mesesEntre, SEM_ATENDENTE } from '@/lib/analiseRecebimentos.mjs';
import { rotuloPeriodo, periodoDe } from '@/lib/dre.mjs';
import { getPersonColor } from '@/lib/personColors';

const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const reaisS = (v) => `${v > 0 ? '+ ' : '− '}${reais(Math.abs(v))}`;
const mil = (v) => (Math.abs(v) / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const milS = (v) => `${v > 0 ? '+' : '−'}${mil(v)}`;
const nomeCurto = (n) => (n === SEM_ATENDENTE ? 'Sem atendente' : String(n).split(' ')[0]);
const cor = (n) => (n === SEM_ATENDENTE ? 'var(--border-strong)' : getPersonColor(n).border);
const soma = (l) => l.reduce((t, x) => t + x.valor, 0);
const lista = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

// mês de previsão num intervalo que já começou: a barra fica mais clara
const previsto = (h, m) => m > h.mesHoje && h.meses[0] <= h.mesHoje;

// Como cada mudança aparece: classe (cor), ícone e texto
function descrever(e) {
  // `com` vem do maior para o menor: se o grosso era sem atendente, não é troca entre pessoas
  const com = e.com?.[0] === SEM_ATENDENTE ? [] : (e.com || []).filter(p => p !== SEM_ATENDENTE).map(nomeCurto);
  if (e.tipo === 'entrou') return { cls: 'ent', icone: '▲', texto: 'cliente novo' };
  if (e.tipo === 'saiu') return { cls: 'sai', icone: '▼', texto: e.futuro ? 'contrato termina' : 'saiu do escritório' };
  if (e.tipo === 'recebeu') return { cls: 'tro', icone: '⇄', texto: com.length ? `veio de ${lista(com)}` : 'passou a ter atendente' };
  if (e.tipo === 'passou') return { cls: 'tro', icone: '⇄', texto: com.length ? `foi para ${lista(com)}` : 'ficou sem atendente' };
  return { cls: 'val', icone: '$', texto: e.valor > 0 ? 'valor aumentou' : 'valor diminuiu' };
}

// Mudanças líquidas juntas por motivo: "foi para Jadde", "saiu do escritório"…
function porMotivo(saldo) {
  const g = {};
  for (const s of saldo) {
    const d = descrever(s);
    const x = (g[d.texto] ||= { ...d, valor: 0, clientes: [] });
    x.valor += s.valor; x.clientes.push(s.cliente);
  }
  return Object.values(g).sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));
}

function Balanca({ t }) {
  const maior = Math.max(1, ...t.saldo.map(s => Math.abs(s.valor)));
  const lado = (id, titulo, itens) => (
    <div className={`arh-lado ${id}`}>
      <div className="arh-lado-tit"><span>{titulo}</span><b>{itens.length ? reaisS(soma(itens)) : '—'}</b></div>
      {!itens.length && <p className="ar-mudo">Nada.</p>}
      {itens.map((s, i) => {
        const d = descrever(s);
        const quando = s.meses.length ? (s.meses.length > 2 ? `${rotuloPeriodo(s.meses[0])} a ${rotuloPeriodo(s.meses[s.meses.length - 1])}` : s.meses.map(rotuloPeriodo).join(' e ')) : '';
        return (
          <div key={i} className="arh-item">
            <div className="arh-item-txt"><b>{s.cliente}</b><span className={`arh-porque ${d.cls}`}>{d.icone} {d.texto}</span><small>{quando}</small></div>
            <div className="arh-item-barra"><i className={d.cls} style={{ width: `${Math.max(2, (Math.abs(s.valor) / maior) * 100)}%` }} /><span>{reaisS(s.valor)}</span></div>
          </div>
        );
      })}
    </div>
  );
  return <div className="arh-balanca">{lado('menos', 'O que tirou, por mês', t.saldo.filter(s => s.valor < 0))}{lado('mais', 'O que somou, por mês', t.saldo.filter(s => s.valor > 0))}</div>;
}

function Resposta({ h, t, regime, aberto, ano }) {
  const d = t.depois - t.antes;
  const igual = Math.abs(d) < 1;
  const pc = t.antes > 1 ? Math.abs(d / t.antes) * 100 : null;
  return (
    <div className="ar-cartao">
      <div className="arh-topo">
      <div>
      <div className="ar-hero-rot">{t.pessoa ? `Carteira de ${nomeCurto(t.pessoa)}` : 'Escritório todo'} · fixo {regime === 'caixa' ? 'contratado ' : ''}por mês, {rotuloPeriodo(h.base)} → {rotuloPeriodo(h.fim)}</div>
      <div className="arh-frase">
        <span className="arh-num">{reais(t.antes)}</span><span className="arh-seta" aria-label="para">→</span><span className="arh-num">{reais(t.depois)}</span>
        <span className={`arh-dif ${igual ? '' : d > 0 ? 'pos' : 'neg'}`}>{igual ? 'ficou igual' : `${d > 0 ? 'subiu' : 'caiu'} ${reais(Math.abs(d))} por mês${pc ? ` (${pc.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%)` : ''}`}</span>
      </div>
      </div>
      </div>
      <Balanca t={t} />
      {(regime === 'caixa' || t.passagem.length > 0) && <div className="arh-rodape">
        {regime === 'caixa' && <span>Venceu em {ano} e ainda está em aberto: <b className="neg">{reais(aberto.fixo + aberto.extra)}</b> (fixo {reais(aberto.fixo)}, extras {reais(aberto.extra)})</span>}
        {t.passagem.length > 0 && <span>Entrou e saiu no caminho: <b>{t.passagem.map(p => `${p.cliente} (${rotuloPeriodo(p.meses[0])} a ${rotuloPeriodo(p.meses[p.meses.length - 1])})`).join(', ')}</b></span>}
      </div>}
    </div>
  );
}

function Trilha({ h, t, dados, dadosPessoas, regime, teto, grupos, onPessoa, onMes }) {
  const total = !t.pessoa;
  const d = t.depois - t.antes;
  const caixa = regime === 'caixa';
  const ms = porMotivo(t.saldo).slice(0, 4);
  const temExtras = dados.some(x => x.extra > 0.5), temAtraso = caixa && dados.some(x => x.inadimplente > 0.5);
  const partes = (m, i) => {
    if (caixa) return total ? dadosPessoas.map(x => ({ p: x.t.pessoa, v: x.dados[i].fixo })) : [{ p: t.pessoa, v: dados[i].fixo }];
    return total ? h.pessoas.map(p => ({ p, v: t.porPessoa[p][m] })) : [{ p: t.pessoa, v: t.meses[m] }];
  };
  return (
    <section className={`arh-trilha ${total ? 'total' : ''}`} style={{ '--cor': total ? 'var(--secondary)' : cor(t.pessoa) }} aria-label={total ? 'Escritório todo' : nomeCurto(t.pessoa)}>
      <div className="arh-lateral" style={{ gridRow: `1 / span 4` }}>
        {total ? <span className="arh-nome">Escritório</span> : <button type="button" className="arh-nome" onClick={() => onPessoa(t.pessoa)} title="Ver só esta carteira">{nomeCurto(t.pessoa)}</button>}
        <div className="arh-depara">{mil(t.antes)} → {mil(t.depois)} <small>mil/mês</small></div>
        <div className={`arh-delta ${Math.abs(d) < 1 ? '' : d > 0 ? 'pos' : 'neg'}`}>{Math.abs(d) < 1 ? 'igual' : `${d > 0 ? '▲' : '▼'} ${mil(d)} mil`}</div>
        {!total && <ul>{ms.map(m => <li key={m.texto} title={m.clientes.join(', ')}><b className={m.valor > 0 ? 'pos' : 'neg'}>{milS(m.valor)}</b> {m.texto}</li>)}</ul>}
      </div>
      {h.meses.map((m, i) => {
        const ps = partes(m, i).filter(x => x.v > 0.5);
        const v = ps.reduce((s, x) => s + x.v, 0);
        const atraso = caixa ? dados[i].inadimplente : 0;
        const dica = `${rotuloPeriodo(m)}\n${caixa ? 'Fixo recebido' : 'Fixo'}: ${reais(v)}${total ? ps.map(x => `\n  ${nomeCurto(x.p)}: ${reais(x.v)}`).join('') : ''}\nExtras: ${reais(dados[i].extra)}${atraso > 0.5 ? `\nVenceu e não entrou no mês: ${reais(atraso)}` : ''}\nClique para ver os clientes do mês`;
        return (
          <button key={m} type="button" className={`arh-col ${previsto(h, m) ? 'prev' : ''}`} style={{ gridColumn: i + 2 }} title={dica} aria-label={dica} onClick={() => onMes(m)}>
            <span className="arh-rotv">{v > 0.5 ? mil(v) : ''}</span>
            {atraso > 0.5 && <i className="arh-atraso" style={{ height: `${(atraso / teto) * 100}%` }} />}
            {ps.slice().reverse().map(x => <i key={x.p || 't'} style={{ height: `${(x.v / teto) * 100}%`, background: x.p ? cor(x.p) : 'var(--secondary)' }} />)}
          </button>
        );
      })}
      {grupos.map(g => {
        const junto = {};
        for (const e of t.eventos) if (g.meses.includes(e.mes)) { const k = `${e.chave}|${e.tipo === 'recebeu' || e.tipo === 'passou' ? 'troca' : e.tipo}`; const x = (junto[k] ||= { ...e, valor: 0, ms: [] }); x.valor += e.valor; x.ms.push(e.mes); if (x.tipo === 'recebeu' || x.tipo === 'passou') x.tipo = x.valor > 0 ? 'recebeu' : 'passou'; }
        // trocas com a mesma pessoa viram uma etiqueta só, com os nomes dos clientes
        const et = {};
        for (const e of Object.values(junto)) {
          if (Math.abs(e.valor) < 300) continue;
          const d2 = descrever(e), k = d2.cls === 'tro' ? d2.texto : `${e.chave}${e.tipo}`;
          const x = (et[k] ||= { ...d2, valor: 0, clientes: [], dica: [] });
          x.valor += e.valor; x.clientes.push(e); x.dica.push(`${e.cliente}: ${d2.texto}, ${reaisS(e.valor)} por mês (${[...new Set(e.ms)].map(rotuloPeriodo).join(', ')})`);
        }
        const es = Object.values(et).sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));
        return (
          <div key={g.id} className="arh-evs" style={{ gridColumn: `${g.ini + 2} / span ${g.meses.length}` }}>
            {es.map((x, k) => (
              <span key={k} className={`arh-ev ${x.cls}`} title={x.dica.join('\n')}>
                <b>{x.icone} {milS(x.valor)}</b>{x.cls === 'tro' && <small>{x.texto}</small>}
                <span>{x.clientes.sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor)).map(e => e.cliente).join(', ')}</span>
              </span>
            ))}
          </div>
        );
      })}
      {temExtras && dados.map((x, i) => <div key={`e${i}`} className="arh-mini" style={{ gridColumn: i + 2, gridRow: 3 }} title={`Extras em ${rotuloPeriodo(h.meses[i])}: ${reais(x.extra)}`}>{i === 0 && <em>extras</em>}{x.extra > 0.5 ? `+${mil(x.extra)}` : '·'}</div>)}
      {temAtraso && dados.map((x, i) => <div key={`a${i}`} className="arh-mini neg" style={{ gridColumn: i + 2, gridRow: 4 }} title={`Venceu em ${rotuloPeriodo(h.meses[i])} e não entrou no mês: ${reais(x.inadimplente)}`}>{i === 0 && <em>não entrou</em>}{x.inadimplente > 0.5 ? mil(x.inadimplente) : '·'}</div>)}
    </section>
  );
}

// Diferença contra o mesmo intervalo do ano anterior
function Contra({ v, antes, ant }) {
  if (antes == null) return null;
  const d = v - antes;
  if (Math.abs(d) < 1) return <span className="arh-contra">igual a {ant}</span>;
  return <span className={`arh-contra ${d > 0 ? 'pos' : 'neg'}`}>{d > 0 ? '▲' : '▼'} {reais(Math.abs(d))} vs {ant}{antes > 1 ? ` (${Math.abs((d / antes) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%)` : ''}</span>;
}

// O movimento todo do intervalo: total = fixo + extras
function Movimento({ ano, ant, regime, pessoa, fixo, fixoAntes, ex }) {
  const partes = [
    [`${regime === 'caixa' ? 'Recebido' : 'Faturado'} em ${ano}${pessoa ? ` · ${nomeCurto(pessoa)}` : ''}`, fixo + ex.total, ex.antes == null ? null : fixoAntes + ex.antes, ''],
    ['Fixo', fixo, fixoAntes, '='], ['Extras', ex.total, ex.antes, '+'],
  ];
  return (
    <div className="ar-cartao arh-mov">
      {partes.map(([r, v, antes, op]) => (
        <div key={op} className="arh-mov-item">
          {op && <span className="arh-op" aria-hidden="true">{op}</span>}
          <div><div className="ar-hero-rot">{r}</div><div className={`arh-num ${op ? 'menor' : ''}`}>{reais(v)}</div><Contra v={v} antes={antes} ant={ant} /></div>
        </div>
      ))}
    </div>
  );
}

const MAX_CLIENTES = 7;
function BalancaExtras({ ex, ano, ant }) {
  const [todos, setTodos] = useState(false);
  const compara = ex.antes != null;
  const linhas = ex.clientes.map(c => ({ ...c, dif: compara ? c.valor - c.antes : c.valor })).filter(c => Math.abs(c.dif) >= 1);
  const maior = Math.max(1, ...linhas.map(c => Math.abs(c.dif)));
  const texto = (c) => {
    const vezes = `${c.meses.length} ${c.meses.length === 1 ? 'mês' : 'meses'}`;
    if (c.dobro > 0.5 && c.valor - c.dobro < 1) return ['pago em dobro, não é venda', 'dob'];
    const inclui = c.dobro > 0.5 ? `, ${reais(c.dobro)} em dobro` : '';
    if (!compara) return [vezes + inclui, 'val'];
    if (c.valor < 1) return [`não teve em ${ano}`, 'sai'];
    if (c.antes < 1) return [`não tinha em ${ant}${inclui}`, 'ent'];
    return [`${reais(c.antes)} → ${reais(c.valor)}${inclui}`, 'val'];
  };
  const lado = (id, titulo, l) => (
    <div className={`arh-lado ${id}`}>
      <div className="arh-lado-tit"><span>{titulo}</span><b>{l.length ? reaisS(l.reduce((t, c) => t + c.dif, 0)) : '—'}</b></div>
      {!l.length && <p className="ar-mudo">Nada.</p>}
      {(todos ? l : l.slice(0, MAX_CLIENTES)).map(c => {
        const [t, cls] = texto(c);
        return (
          <div key={c.chave} className="arh-item" title={c.servicos.join('\n')}>
            <div className="arh-item-txt"><b>{c.cliente}</b><span className={`arh-porque ${cls}`}>{t}</span></div>
            <div className="arh-item-barra"><i className={cls} style={{ width: `${Math.max(2, (Math.abs(c.dif) / maior) * 100)}%` }} /><span>{compara ? reaisS(c.dif) : reais(c.dif)}</span></div>
          </div>
        );
      })}
    </div>
  );
  const menos = linhas.filter(c => c.dif < 0).sort((a, b) => a.dif - b.dif), mais = linhas.filter(c => c.dif > 0).sort((a, b) => b.dif - a.dif);
  const sobra = Math.max(0, menos.length - MAX_CLIENTES) + Math.max(0, mais.length - MAX_CLIENTES);
  return (
    <>
      <div className={`arh-balanca ${compara ? '' : 'um'}`}>
        {compara && lado('menos', `O que tirou, contra ${ant}`, menos)}
        {lado('mais', compara ? `O que somou, contra ${ant}` : 'Quem trouxe', mais)}
      </div>
      {sobra > 0 && <button type="button" className="ar-link" onClick={() => setTodos(!todos)}>{todos ? 'ver menos' : `ver mais ${sobra} cliente${sobra === 1 ? '' : 's'}`}</button>}
    </>
  );
}

function Extras({ ex, h, regime, ano, ant, grupos, umAno, pessoa, hoje, onPessoa, onMes }) {
  const caixa = regime === 'caixa';
  const teto = Math.max(1, ...ex.meses.map(m => m.total + (caixa ? m.inad : 0))) * 1.02;
  const corridos = ex.meses.filter(m => !previsto(h, m.mes));
  const semAtendente = ex.pessoas.find(p => p.pessoa === SEM_ATENDENTE)?.valor || 0;
  if (!ex.total && !ex.antes) return <div className="ar-cartao"><div className="ar-cartao-tit">Extras</div><p className="ar-mudo">Nenhum extra em {ano}{pessoa ? ` na carteira de ${nomeCurto(pessoa)}` : ''}.</p></div>;
  return (
    <div className="ar-cartao">
      <div className="ar-hero-rot">Extras{pessoa ? ` de ${nomeCurto(pessoa)}` : ''} · projetos, serviços avulsos e clientes sem contrato fixo</div>
      <div className="arh-frase">
        {ex.antes != null && <><span className="arh-num">{reais(ex.antes)}</span><span className="arh-seta" aria-label="para">→</span></>}
        <span className="arh-num">{reais(ex.total)}</span>
        {ex.antes != null ? <span className={`arh-dif ${Math.abs(ex.total - ex.antes) < 1 ? '' : ex.total > ex.antes ? 'pos' : 'neg'}`}>{Math.abs(ex.total - ex.antes) < 1 ? 'ficou igual' : `${ex.total > ex.antes ? 'subiu' : 'caiu'} ${reais(Math.abs(ex.total - ex.antes))} contra ${ant}`}</span> : <span className="ar-mudo">em {ano}</span>}
      </div>
      <BalancaExtras ex={ex} ano={ano} ant={ant} />
      {!pessoa && (
        <div className="arh-ex-pessoas">
          {ex.pessoas.filter(p => p.valor > 0.5 || p.antes > 0.5).map(p => {
            const cont = <><b>{nomeCurto(p.pessoa)}</b><span>{ex.antes != null ? `${mil(p.antes)} → ` : ''}{mil(p.valor)} <small>mil</small></span></>;
            return p.pessoa === SEM_ATENDENTE ? <div key={p.pessoa} className="arh-ex-pessoa" style={{ '--cor': cor(p.pessoa) }}>{cont}</div>
              : <button key={p.pessoa} type="button" className="arh-ex-pessoa" style={{ '--cor': cor(p.pessoa) }} onClick={() => onPessoa(p.pessoa)} title="Ver só esta carteira">{cont}</button>;
          })}
        </div>
      )}
      <div className="arh-rolagem">
        <div className={`arh-trilhas ${umAno ? '' : 'dois'}`} style={{ '--n': h.meses.length }}>
          <div className="arh-meses"><span />{h.meses.map(m => <span key={m} className={m === hoje.slice(0, 7) ? 'hoje' : ''}>{rotuloPeriodo(m)}</span>)}</div>
          <section className="arh-trilha" style={{ '--cor': 'var(--signal)' }} aria-label="Extras por mês">
            <div className="arh-lateral" style={{ gridRow: '1 / span 2' }}>
              <span className="arh-nome">Extras</span>
              <div className="arh-depara">{mil(corridos.reduce((t, m) => t + m.total, 0) / Math.max(1, corridos.length))} <small>mil/mês em média</small></div>
              {caixa && ex.meses.some(m => m.inad > 0.5) && <div className="ar-mudo"><i className="ar-sw inad" /> venceu e não entrou</div>}
            </div>
            {ex.meses.map((m, i) => {
              const ps = ex.pessoas.map(p => ({ p: p.pessoa, v: m.porPessoa[p.pessoa] || 0 })).filter(x => x.v > 0.5);
              const dica = `Extras em ${rotuloPeriodo(m.mes)}: ${reais(m.total)}${m.itens.map(x => `\n  ${x.cliente}: ${reais(x.valor)}`).join('')}${caixa && m.inad > 0.5 ? `\nVenceu e não entrou no mês: ${reais(m.inad)}` : ''}\nClique para ver os clientes do mês`;
              return (
                <button key={m.mes} type="button" className={`arh-col ${previsto(h, m.mes) ? 'prev' : ''}`} style={{ gridColumn: i + 2 }} title={dica} aria-label={dica} onClick={() => onMes(m.mes)}>
                  <span className="arh-rotv">{m.total > 0.5 ? mil(m.total) : ''}</span>
                  {caixa && m.inad > 0.5 && <i className="arh-atraso" style={{ height: `${(m.inad / teto) * 100}%` }} />}
                  {ps.slice().reverse().map(x => <i key={x.p} style={{ height: `${(x.v / teto) * 100}%`, background: cor(x.p) }} />)}
                </button>
              );
            })}
            {grupos.map(g => {
              const junto = {};
              for (const m of ex.meses) if (g.meses.includes(m.mes)) for (const x of m.itens) {
                const j = (junto[`${x.chave}|${x.dobro}`] ||= { ...x, valor: 0, dica: [], donos: x.aloc.length ? x.aloc.map(a => a.pessoa) : [SEM_ATENDENTE] });
                j.valor += x.valor; j.dica.push(`${rotuloPeriodo(m.mes)}: ${reais(x.valor)}, ${x.servico}`);
              }
              return (
                <div key={g.id} className="arh-evs" style={{ gridColumn: `${g.ini + 2} / span ${g.meses.length}` }}>
                  {Object.values(junto).sort((a, b) => b.valor - a.valor).map((x, k) => (
                    <span key={k} className={`arh-ev arh-ev-ex ${x.dobro ? 'dobro' : ''}`} style={{ '--cor': cor(pessoa || x.donos[0]), '--cor2': cor(pessoa || x.donos[1] || x.donos[0]) }} title={`${x.cliente}\n${x.dica.join('\n')}`}>
                      <b>{mil(x.valor)}</b><span>{x.cliente}</span>{x.dobro && <small>pago em dobro</small>}
                    </span>
                  ))}
                </div>
              );
            })}
          </section>
        </div>
      </div>
      {(ex.dobro > 0.5 || semAtendente > 0.5) && (
        <p className="ar-nota">
          {ex.dobro > 0.5 && <>{reais(ex.dobro)} são pagamentos em dobro de clientes, não venda: sem eles, os extras seriam {reais(ex.total - ex.dobro)}. </>}
          {semAtendente > 0.5 && !pessoa && <>{reais(semAtendente)} ainda estão sem atendente (em cinza), então não aparecem em nenhuma carteira.</>}
        </p>
      )}
    </div>
  );
}

export default function AnaliseHistoria({ itens, regime, de, ate, hoje, pessoa, onPessoa, onMes }) {
  const h = useMemo(() => historia(itens, { de, ate, hoje }), [itens, de, ate, hoje]);
  const umAno = h.meses.length <= 12;
  // nome do intervalo: anos inteiros ("2025 e 2026"), um mês ("mar/26") ou de um mês a outro ("mar/26 a jun/26")
  const nomeIntervalo = (a, b) => (a.endsWith('-01') && b.endsWith('-12') ? lista(mesesEntre(a, b).filter(m => m.endsWith('-01')).map(m => m.slice(0, 4)))
    : a === b ? rotuloPeriodo(a) : `${rotuloPeriodo(a)} a ${rotuloPeriodo(b)}`);
  const ano = nomeIntervalo(de, ate), ant = nomeIntervalo(periodoAnterior(de, 'ano'), periodoAnterior(ate, 'ano'));
  const trilhas = useMemo(() => h.trilhas.map(t => ({ t, dados: serie(itens, { periodos: h.meses, regime, agrupar: 'mes', hoje, pessoa: t.pessoa }) }))
    .filter(({ t, dados }) => !t.pessoa || dados.some(x => x.fixo > 0.5 || (t.pessoa !== SEM_ATENDENTE && x.extra > 0.5))), [h, itens, regime, hoje]);
  const ex = useMemo(() => extrasDoPeriodo(itens, { de, ate, hoje, regime, pessoa, comparar: umAno }), [itens, de, ate, hoje, regime, pessoa, umAno]);
  const [fixoAno, fixoAntes] = useMemo(() => {
    const ms = h.meses.filter(m => m <= h.fim);
    const total = (periodos) => serie(itens, { periodos, regime, agrupar: 'mes', hoje, pessoa }).reduce((s, x) => s + x.fixo, 0);
    return [total(ms), total(ms.map(m => periodoAnterior(m, 'ano')))];
  }, [itens, h, regime, hoje, pessoa]);
  const aberto = useMemo(() => {
    const o = { fixo: 0, extra: 0 };
    for (const it of itens) if (!it.pago && it.aberto && it.venc && it.venc <= hoje && it.venc.slice(0, 7) >= de && it.venc.slice(0, 7) <= ate) o[it.tipo] += it.valor * pesoDe(it, pessoa);
    return o;
  }, [itens, hoje, de, ate, pessoa]);
  // um ano: mudanças mês a mês; mais de um: juntas por trimestre (para os nomes caberem)
  const grupos = useMemo(() => {
    const out = [];
    h.meses.forEach((m, i) => { const id = umAno ? m : periodoDe(`${m}-01`, 'trimestre'); const u = out[out.length - 1]; if (u?.id === id) u.meses.push(m); else out.push({ id, ini: i, meses: [m] }); });
    return out;
  }, [h, umAno]);
  const foco = trilhas.find(x => x.t.pessoa === pessoa) || trilhas[0];
  const visiveis = pessoa ? trilhas.filter(x => x.t.pessoa === pessoa) : trilhas;
  const topo = (x) => Math.max(1, ...h.meses.map((m, i) => (regime === 'caixa' ? x.dados[i].fixo + x.dados[i].inadimplente : x.t.meses[m])));
  const tetoPessoas = Math.max(1, ...trilhas.filter(x => x.t.pessoa).map(topo));
  return (
    <>
      {h.fim > hoje.slice(0, 7) && <div className="ar-aviso">Previsão: só entra o que já está lançado. Contrato que ainda vai ser renovado aparece como “contrato termina”, e os extras ainda não fechados não aparecem.</div>}
      <Movimento ano={ano} ant={ant} regime={regime} pessoa={pessoa} fixo={fixoAno} fixoAntes={ex.antes == null ? null : fixoAntes} ex={ex} />
      <Resposta h={h} t={foco.t} regime={regime} aberto={aberto} ano={ano} />
      <div className="ar-cartao">
        <div className="ar-cartao-tit">{regime === 'caixa' ? 'Fixo recebido por mês e quem mexeu nele' : 'Fixo por mês e quem mexeu nele'}
          <span className="arh-legenda"><span className="arh-ev ent">▲ cliente novo</span><span className="arh-ev sai">▼ saiu do escritório</span><span className="arh-ev tro">⇄ trocou de atendente</span><span className="arh-ev val">$ mudou o valor</span>{regime === 'caixa' && <span><i className="ar-sw inad" /> venceu e não entrou</span>}</span>
          <span className="ar-dica">em R$ mil · clique num mês para abrir o detalhe</span></div>
        <div className="arh-rolagem">
          <div className={`arh-trilhas ${umAno ? '' : 'dois'}`} style={{ '--n': h.meses.length }}>
            <div className="arh-meses"><span />{h.meses.map(m => <span key={m} className={m === hoje.slice(0, 7) ? 'hoje' : ''}>{rotuloPeriodo(m)}</span>)}</div>
            {visiveis.map(x => <Trilha key={x.t.pessoa || 'total'} h={h} t={x.t} dados={x.dados} dadosPessoas={trilhas.filter(y => y.t.pessoa)} regime={regime} teto={(x.t.pessoa ? tetoPessoas : topo(x)) * 1.02} grupos={grupos} onPessoa={onPessoa} onMes={onMes} />)}
          </div>
        </div>
        <p className="ar-nota">
          {regime === 'caixa' ? 'As barras são o que entrou no mês; os nomes e o "de → para" seguem o contrato (mês do serviço), porque o dinheiro costuma entrar no mês seguinte. ' : ''}
          {!pessoa && 'As trilhas das pessoas usam a mesma escala, então dá para comparar a altura entre elas; cliente dividido entra pelo % de cada uma. '}
          {de < '2026-01' && 'Em 2025, os recebimentos sem parcela no painel (tirados do extrato) entram no mês do serviço, em geral o mês anterior ao pagamento.'}
        </p>
      </div>
      <Extras ex={ex} h={h} regime={regime} ano={ano} ant={ant} grupos={grupos} umAno={umAno} pessoa={pessoa} hoje={hoje} onPessoa={onPessoa} onMes={onMes} />
    </>
  );
}
