'use client';

// Contas recorrentes no formato da DRE: categoria > subcategoria > recorrente, um mês por coluna. Cada célula diz se
// o mês foi pago, está a vencer, venceu sem pagar ou nem foi lançado — para achar o que ficou para trás.
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { IconeLapis } from '@/components/Icones';
import { lerValor } from '@/components/PlanoContasUI';
import { salvarValorMes, dispensarMes, vincularPagoJunto, desfazerMes, descLancamento as descLanc, ESTADOS_ABERTOS as DISPENSAVEIS, ESTADOS_DESFAZIVEIS as DESFAZIVEIS } from '@/lib/recorrentesAcoes';
import { montarMapa, listarMeses, somaMes, mesDe, candidatosPagoJunto, rotuloMes } from '@/lib/recorrentesMapa.mjs';

const N_MESES = 6;
const dm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });


function visual(c) {
  switch (c.estado) {
    case 'pago': return { cls: 'rmap-pago', title: `Pago em ${dm(c.data)}`, v: `✓ ${brl(c.valor)}`, s: `pago ${dm(c.data)}` };
    case 'a_vencer': return { cls: 'rmap-avencer', title: c.estimado ? 'Valor estimado — atualiza quando a guia/boleto chegar' : 'Programada', v: brl(c.valor), s: `vence ${dm(c.vencimento)}${c.estimado ? ' · estim.' : ''}` };
    case 'vencida': return { cls: 'rmap-alerta', title: 'Programada e não paga', v: `⚠ ${brl(c.valor)}`, s: `venceu ${dm(c.vencimento)}` };
    case 'sem_conta': return { cls: 'rmap-alerta', title: `Nenhum pagamento lançado — devia vencer em ${dm(c.vencimento)}`, v: '⚠ sem lançamento', s: `≈ ${brl(c.valor)} · dia ${c.vencimento.slice(8, 10)}` };
    case 'previsto': return { cls: 'rmap-previsto', title: 'Ainda sem conta lançada', v: brl(c.valor), s: `previsto ${dm(c.vencimento)}` };
    case 'incluido': return { cls: 'rmap-pago rmap-incluido', title: `Pago junto com: ${descLanc(c.em)}`, v: `✓ ${brl(c.valor)}`, s: c.em ? `junto c/ ${c.em.favorecido.split(' ')[0]} ${dm(c.em.data_pagamento || c.em.vencimento)}` : 'pago junto' };
    case 'cancelada': return { cls: 'rmap-dispensada', title: c.conta?.observacao || 'Sem pagamento neste mês', v: 'sem pagamento', s: 'confirmado' };
    default: return null;
  }
}

function Celula({ c, onClick }) {
  const vis = visual(c);
  if (!vis) return <td className="rmap-cel rmap-fora">—</td>;
  const clicavel = onClick && (DISPENSAVEIS.includes(c.estado) || DESFAZIVEIS.includes(c.estado));
  const extra = clicavel ? {
    onClick, role: 'button', tabIndex: 0,
    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } },
  } : {};
  return (
    <td className={`rmap-cel ${vis.cls}${clicavel ? ' rmap-clicavel' : ''}`} title={clicavel ? `${vis.title} — clique para mudar o valor, marcar "sem pagamento" ou "pago junto"` : vis.title} {...extra}>
      <span className="rmap-v">{vis.v}</span><span className="rmap-s">{vis.s}</span>
    </td>
  );
}

export default function RecorrentesMapa({ recorrentes, contas, rateios, plano, hoje, onEditar, onMudou }) {
  const mesHoje = mesDe(hoje);
  const [inicio, setInicio] = useState(() => somaMes(mesHoje, -2));
  const [ordemGrupos, setOrdemGrupos] = useState([]);
  const [acao, setAcao] = useState(null); // { rec, mes, cel, motivo }
  const [gravando, setGravando] = useState(false);

  useEffect(() => {
    let vivo = true;
    supabase.from('plano_grupos').select('nome, ordem').order('ordem').then(({ data }) => {
      if (vivo && data) setOrdemGrupos(data.map(g => g.nome));
    });
    return () => { vivo = false; };
  }, []);

  const meses = useMemo(() => listarMeses(inicio, N_MESES), [inicio]);
  const mapa = useMemo(
    () => montarMapa({ recorrentes, contas, rateios: rateios || {}, plano: plano || [], ordemGrupos, meses, hoje }),
    [recorrentes, contas, rateios, plano, ordemGrupos, meses, hoje],
  );
  const cols = meses.length + 1;
  const abrir = (rec, mes, cel) => setAcao({ rec, mes, cel, motivo: '', valor: brl(cel.valor ?? rec.valor), padrao: false, busca: '', junto: '' });

  // Ações do mês (regras em src/lib/recorrentesAcoes.js, as mesmas do Teco)
  const executar = async (fn) => {
    setGravando(true);
    const erro = await fn();
    setGravando(false);
    if (erro) return alert(/pago_em_conta_id/.test(erro.message) ? 'Falta rodar a migration_pago_em_conta.sql no Supabase.' : 'Erro: ' + erro.message);
    setAcao(null);
    onMudou?.();
  };
  const salvarValor = () => {
    const valor = Math.round(lerValor(acao.valor) * 100) / 100;
    if (!(valor > 0)) return alert('Informe um valor maior que zero.');
    return executar(() => salvarValorMes(supabase, { ...acao, valor }));
  };
  const dispensar = () => executar(() => dispensarMes(supabase, acao));
  const desfazer = () => executar(() => desfazerMes(supabase, acao));
  const vincular = () => {
    const alvo = contas.find(c => c.id === acao.junto);
    if (!alvo) return alert('Escolha o lançamento.');
    return executar(() => vincularPagoJunto(supabase, { ...acao, alvo }));
  };
  const candidatos = acao && DISPENSAVEIS.includes(acao.cel.estado)
    ? candidatosPagoJunto(acao.rec, acao.mes, contas, { rateios: rateios || {}, busca: acao.busca })
    : [];

  const thMes = (m) => `dre-num${m === mesHoje ? ' rmap-hoje' : ''}`;
  const totais = (t, cls) => meses.map(m => <td key={m} className={`${thMes(m)} ${cls || ''}`}>{t[m] ? brl(t[m]) : '—'}</td>);

  return (
    <div className="rmap">
      <div className="rmap-topo">
        <div className="dre-segmento" role="group" aria-label="Meses">
          <button type="button" onClick={() => setInicio(somaMes(inicio, -1))} aria-label="Mês anterior">‹</button>
          <button type="button" className={inicio === somaMes(mesHoje, -2) ? 'ativo' : ''} onClick={() => setInicio(somaMes(mesHoje, -2))}>Hoje</button>
          <button type="button" onClick={() => setInicio(somaMes(inicio, 1))} aria-label="Próximo mês">›</button>
        </div>
        <div className="rmap-legenda">
          <span className="rmap-pago">✓ pago</span><span className="rmap-avencer">a vencer</span><span className="rmap-previsto">previsto</span><span className="rmap-alerta">⚠ atrasada / sem lançamento</span>
        </div>
      </div>

      {mapa.alertas.length > 0 ? (
        <div className="rmap-aviso rmap-aviso-ruim">
          <strong>{mapa.alertas.length === 1 ? '1 pendência' : `${mapa.alertas.length} pendências`} nos meses mostrados:</strong>
          <ul>
            {mapa.alertas.map(a => (
              <li key={`${a.rec.id}|${a.mes}`}>
                {a.rec.favorecido}{a.rec.descricao ? ` (${a.rec.descricao})` : ''} — <b>{rotuloMes(a.mes)}</b>:{' '}
                {a.estado === 'vencida' ? `R$ ${brl(a.valor)} venceu em ${dm(a.vencimento)} e não foi paga` : `nenhum pagamento lançado (≈ R$ ${brl(a.valor)}, dia ${a.vencimento.slice(8, 10)})`}
                {onMudou && <> · <button type="button" className="rmap-link" onClick={() => abrir(a.rec, a.mes, a)}>não vai ter</button></>}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="rmap-aviso rmap-aviso-ok">✓ Nada atrasado nos meses mostrados.</div>
      )}

      {acao && (
        <div className="rmap-acao" role="dialog" aria-label="Pagamento do mês">
          <div className="rmap-acao-tit">{acao.rec.favorecido}{acao.rec.descricao ? ` · ${acao.rec.descricao}` : ''} — <b>{rotuloMes(acao.mes)}</b></div>
          {DESFAZIVEIS.includes(acao.cel.estado) ? (
            <>
              {acao.cel.estado === 'incluido'
                ? <p>Pago junto com <b>{descLanc(acao.cel.em)}</b>.</p>
                : <p>Marcado como <b>sem pagamento</b>{acao.cel.conta?.observacao ? ` (${acao.cel.conta.observacao})` : ''}.</p>}
              <div className="rmap-acao-btns">
                <button type="button" className="btn btn-secondary" onClick={() => setAcao(null)}>Fechar</button>
                <button type="button" className="btn btn-primary" disabled={gravando} onClick={desfazer}>{gravando ? 'Salvando…' : 'Desfazer (volta a ficar a pagar)'}</button>
              </div>
            </>
          ) : (
            <>
              <div className="rmap-acao-bloco">
                <label className="rmap-acao-rot" htmlFor="rmap-valor">Valor de {rotuloMes(acao.mes)}</label>
                <div className="rmap-acao-linha">
                  <span className="rmap-cur">R$</span>
                  <input id="rmap-valor" className="form-control rmap-valor" inputMode="decimal" value={acao.valor} autoFocus
                    onChange={e => setAcao({ ...acao, valor: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') salvarValor(); }} />
                  <label className="check-label"><input type="checkbox" checked={acao.padrao} onChange={e => setAcao({ ...acao, padrao: e.target.checked })} /> Usar como padrão daqui em diante</label>
                  <button type="button" className="btn btn-primary" disabled={gravando} onClick={salvarValor}>{gravando ? 'Salvando…' : 'Salvar valor'}</button>
                </div>
                <p className="rmap-acao-nota">
                  {acao.padrao
                    ? `A recorrente passa a ser R$ ${acao.valor || '…'} a partir de ${rotuloMes(acao.mes)}, inclusive as contas já geradas dos meses seguintes que ainda estão a pagar.`
                    : `Muda só ${rotuloMes(acao.mes)}; os outros meses continuam com R$ ${brl(acao.rec.valor)}.`}
                </p>
              </div>
              <div className="rmap-acao-bloco">
                <span className="rmap-acao-rot">Foi pago junto com outro lançamento?</span>
                <input className="form-control" placeholder="Buscar por favorecido, descrição ou valor" value={acao.busca}
                  onChange={e => setAcao({ ...acao, busca: e.target.value })} />
                <div className="rmap-junto-lista" role="radiogroup" aria-label="Lançamento onde foi pago">
                  {candidatos.length === 0 && <div className="rmap-acao-nota">Nenhum lançamento pago perto dessa data.</div>}
                  {candidatos.map(c => (
                    <label key={c.id} className={`rmap-junto-item${acao.junto === c.id ? ' sel' : ''}`}>
                      <input type="radio" name="rmap-junto" checked={acao.junto === c.id} onChange={() => setAcao({ ...acao, junto: c.id })} />
                      <span className="rmap-junto-data">{dm(c.data_pagamento || c.vencimento)}</span>
                      <span className="rmap-junto-fav">{c.favorecido}{c.descricao ? <span className="rmap-acao-nota"> · {c.descricao}</span> : null}</span>
                      <span className="rmap-junto-v">R$ {brl(c.valor_pago ?? c.valor)}</span>
                    </label>
                  ))}
                </div>
                <div className="rmap-acao-linha" style={{ justifyContent: 'space-between' }}>
                  <span className="rmap-acao-nota">O mês fica como pago, mostrando onde. Não conta em dobro na DRE.</span>
                  <button type="button" className="btn btn-secondary" disabled={gravando || !acao.junto} onClick={vincular}>Vincular</button>
                </div>
              </div>
              <div className="rmap-acao-bloco">
                <span className="rmap-acao-rot">Não vai ter pagamento em {rotuloMes(acao.mes)}?</span>
                <div className="rmap-acao-linha">
                  <input className="form-control" placeholder="Motivo (opcional) — ex.: não emitiu nota, férias" value={acao.motivo}
                    onChange={e => setAcao({ ...acao, motivo: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') dispensar(); }} />
                  <button type="button" className="btn btn-secondary" disabled={gravando} onClick={dispensar}>Marcar sem pagamento</button>
                </div>
                <p className="rmap-acao-nota">Deixa de aparecer como pendência e não entra na DRE.</p>
              </div>
              <div className="rmap-acao-btns">
                <button type="button" className="btn btn-secondary" onClick={() => setAcao(null)}>Fechar</button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="dre-tabela-wrap rmap-wrap">
        <table className="dre-tabela rmap-tabela">
          <thead>
            <tr>
              <th className="dre-col-nome">Recorrente</th>
              {meses.map(m => <th key={m} className={thMes(m)}>{rotuloMes(m)}</th>)}
            </tr>
          </thead>
          <tbody>
            {mapa.blocos.length === 0 && <tr><td colSpan={cols} className="dre-vazio">Nenhuma recorrente ativa.</td></tr>}
            {mapa.blocos.map(b => [
              <tr key={`g-${b.nome}`} className="dre-secao">
                <td className="dre-col-nome">{b.nome}</td>{totais(b.totais)}
              </tr>,
              ...b.subs.flatMap(s => [
                <tr key={`s-${b.nome}-${s.id}`} className="dre-grupo">
                  <td className="dre-col-nome">{s.nome}</td>{totais(s.totais)}
                </tr>,
                ...s.linhas.map(({ rec: r, celulas }) => (
                  <tr key={r.id}>
                    <td className="dre-col-nome rmap-nome">
                      <div className="rmap-nome-in">
                        <div>
                          <div className="rmap-fav" title={r.favorecido}>{r.favorecido}</div>
                          <div className="rmap-meta">
                            {[r.descricao, `R$ ${brl(r.valor)}${r.valor_variavel ? ' (variável)' : ''}`, `dia ${r.dia_vencimento}`].filter(Boolean).join(' · ')}
                          </div>
                        </div>
                        {onEditar && <button type="button" className="icon-btn" aria-label={`Editar recorrente ${r.favorecido}`} onClick={() => onEditar(r)}><IconeLapis /></button>}
                      </div>
                    </td>
                    {meses.map(m => <Celula key={m} c={celulas[m]} onClick={onMudou ? () => abrir(r, m, celulas[m]) : null} />)}
                  </tr>
                )),
              ]),
            ])}
            {mapa.blocos.length > 0 && (
              <tr className="dre-resultado">
                <td className="dre-col-nome">Total do mês</td>{totais(mapa.totais)}
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {mapa.pausadas.length > 0 && (
        <details className="rmap-pausadas">
          <summary>Pausadas ({mapa.pausadas.length})</summary>
          <ul>
            {mapa.pausadas.map(r => (
              <li key={r.id}>
                <span>{r.favorecido}{r.descricao ? ` · ${r.descricao}` : ''} · R$ {brl(r.valor)}</span>
                {onEditar && <button type="button" className="icon-btn" aria-label={`Editar recorrente ${r.favorecido}`} onClick={() => onEditar(r)}><IconeLapis /></button>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
