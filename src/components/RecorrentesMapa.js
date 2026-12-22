'use client';

// Contas recorrentes no formato da DRE: categoria > subcategoria > recorrente, um mês por coluna. Cada célula diz se
// o mês foi pago, está a vencer, venceu sem pagar ou nem foi lançado — para achar o que ficou para trás.
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { IconeLapis } from '@/components/Icones';
import { montarMapa, listarMeses, somaMes, mesDe } from '@/lib/recorrentesMapa.mjs';

const N_MESES = 6;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotuloMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
const dm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Celula({ c }) {
  switch (c.estado) {
    case 'pago':
      return <td className="rmap-cel rmap-pago" title={`Pago em ${dm(c.data)}`}><span className="rmap-v">✓ {brl(c.valor)}</span><span className="rmap-s">pago {dm(c.data)}</span></td>;
    case 'a_vencer':
      return <td className="rmap-cel rmap-avencer" title={c.estimado ? 'Valor estimado — atualiza quando a guia/boleto chegar' : 'Programada'}><span className="rmap-v">{brl(c.valor)}</span><span className="rmap-s">vence {dm(c.vencimento)}{c.estimado ? ' · estim.' : ''}</span></td>;
    case 'vencida':
      return <td className="rmap-cel rmap-alerta" title="Programada e não paga"><span className="rmap-v">⚠ {brl(c.valor)}</span><span className="rmap-s">venceu {dm(c.vencimento)}</span></td>;
    case 'sem_conta':
      return <td className="rmap-cel rmap-alerta" title={`Nenhum pagamento lançado — devia vencer em ${dm(c.vencimento)}`}><span className="rmap-v">⚠ sem lançamento</span><span className="rmap-s">≈ {brl(c.valor)} · dia {c.vencimento.slice(8, 10)}</span></td>;
    case 'previsto':
      return <td className="rmap-cel rmap-previsto" title="Ainda sem conta lançada"><span className="rmap-v">{brl(c.valor)}</span><span className="rmap-s">previsto {dm(c.vencimento)}</span></td>;
    case 'cancelada':
      return <td className="rmap-cel rmap-previsto" title="Conta cancelada"><span className="rmap-v rmap-riscado">{brl(c.valor)}</span><span className="rmap-s">cancelada</span></td>;
    default:
      return <td className="rmap-cel rmap-fora">—</td>;
  }
}

export default function RecorrentesMapa({ recorrentes, contas, rateios, plano, hoje, onEditar }) {
  const mesHoje = mesDe(hoje);
  const [inicio, setInicio] = useState(() => somaMes(mesHoje, -2));
  const [ordemGrupos, setOrdemGrupos] = useState([]);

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
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="rmap-aviso rmap-aviso-ok">✓ Nada atrasado nos meses mostrados.</div>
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
                        <button type="button" className="icon-btn" aria-label={`Editar recorrente ${r.favorecido}`} onClick={() => onEditar(r)}><IconeLapis /></button>
                      </div>
                    </td>
                    {meses.map(m => <Celula key={m} c={celulas[m]} />)}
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
                <button type="button" className="icon-btn" aria-label={`Editar recorrente ${r.favorecido}`} onClick={() => onEditar(r)}><IconeLapis /></button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
