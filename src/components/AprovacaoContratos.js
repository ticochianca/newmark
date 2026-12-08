"use client";

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiFetch';
import { gerarParcelas, validarCobranca, cobraNoMesmoMes } from '@/lib/contratoParcelas';

// Contratos lançados pelo Teco (status 'Aguardando aprovação'): revisão, ajustes e aprovação.
// Na aprovação o servidor gera as parcelas e aplica alocação, prospecção e retenção.

const fmtValor = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtData = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('pt-BR') : '-');
const MODALIDADES = {
  partido_fixo: 'Partido fixo (mensal recorrente)',
  mensal: 'Projeto — parcelas mensais',
  etapas: 'Projeto — por etapas',
  entrada_mais_parcelas: 'Projeto — entrada + parcelas',
};

export default function AprovacaoContratos({ onMudou }) {
  const [rascunhos, setRascunhos] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [edicao, setEdicao] = useState({}); // { [contrato_id]: { titulo, cobranca, alocacao, prospeccao, percentual_retencao } }
  const [salvando, setSalvando] = useState(null);

  const carregar = async () => {
    const [{ data: cs }, { data: ps }] = await Promise.all([
      supabase.from('contratos').select('*, clientes(*)').eq('status', 'Aguardando aprovação').order('created_at', { ascending: true }),
      supabase.from('profiles').select('id, nome, ativo').order('nome'),
    ]);
    setRascunhos(cs || []);
    setProfiles((ps || []).filter(p => p.ativo !== false));
    const inicial = {};
    (cs || []).forEach(c => {
      const r = c.rascunho || {};
      inicial[c.id] = {
        titulo: c.titulo,
        cobranca: r.cobranca || {},
        alocacao: (r.alocacao || []).map(a => ({ usuario_id: a.usuario_id, percentual: a.percentual })),
        prospeccao: r.prospeccao ? { usuario_id: r.prospeccao.usuario_id, valor: r.prospeccao.valor ?? '' } : null,
        percentual_retencao: r.percentual_retencao ?? '',
      };
    });
    setEdicao(inicial);
  };

  useEffect(() => {
    carregar();
  }, []);

  if (!rascunhos.length) return null;

  const set = (id, campo, valor) => setEdicao(prev => ({ ...prev, [id]: { ...prev[id], [campo]: valor } }));
  const setCob = (id, campo, valor) => setEdicao(prev => ({ ...prev, [id]: { ...prev[id], cobranca: { ...prev[id].cobranca, [campo]: valor } } }));

  const aprovar = async (c) => {
    const e = edicao[c.id];
    if (!confirm(`Aprovar o contrato "${e.titulo}" de ${c.clientes?.apelido || c.clientes?.nome}? As parcelas serão geradas agora.`)) return;
    setSalvando(c.id);
    const res = await apiFetch('/api/contratos/aprovar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contrato_id: c.id,
        titulo: e.titulo,
        cobranca: e.cobranca,
        alocacao: e.alocacao.map(a => ({ ...a, percentual: Number(a.percentual) })),
        prospeccao: e.prospeccao?.usuario_id ? { usuario_id: e.prospeccao.usuario_id, valor: Number(e.prospeccao.valor) || null } : null,
        percentual_retencao: Number(e.percentual_retencao) || 0,
      }),
    });
    const json = await res.json();
    setSalvando(null);
    if (!res.ok) { alert('Não foi possível aprovar: ' + json.error); return; }
    alert(`Contrato aprovado. ${json.parcelas_geradas} parcela(s) gerada(s).`);
    await carregar();
    onMudou?.();
  };

  const recusar = async (c) => {
    if (!confirm(`Descartar o contrato "${c.titulo}"? O cliente continua cadastrado.`)) return;
    setSalvando(c.id);
    const res = await apiFetch('/api/contratos/recusar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contrato_id: c.id }) });
    const json = await res.json();
    setSalvando(null);
    if (!res.ok) { alert('Erro: ' + json.error); return; }
    await carregar();
    onMudou?.();
  };

  const campo = (label, input) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
      {label}{input}
    </label>
  );
  const inp = { fontSize: '12px', padding: '4px 6px' };

  return (
    <div style={{ marginBottom: '20px' }}>
      <h3 style={{ fontWeight: 800, color: 'var(--secondary)', fontSize: '15px', marginBottom: '8px' }}>
        Contratos lançados pelo Teco para aprovar <span className="grp-count">({rascunhos.length})</span>
      </h3>
      {rascunhos.map(c => {
        const e = edicao[c.id];
        if (!e) return null;
        const r = c.rascunho || {};
        const cli = c.clientes || {};
        const cob = e.cobranca || {};
        const tipo = cob.modalidade === 'partido_fixo' ? 'partido_fixo' : cob.tipo_cobranca;
        const errosCob = validarCobranca(cob);
        const previa = errosCob.length ? [] : gerarParcelas(cob);
        const somaAloc = e.alocacao.reduce((s, a) => s + (Number(a.percentual) || 0), 0);
        return (
          <div key={c.id} className="table-container" style={{ padding: '14px 16px', marginBottom: '12px' }}>
            {/* Cliente */}
            <div style={{ display: 'flex', gap: '8px', alignItems: 'baseline', flexWrap: 'wrap', marginBottom: '6px' }}>
              <strong style={{ fontSize: '14px', color: 'var(--secondary)' }}>{cli.apelido || cli.nome}</strong>
              <span className={`tag ${r.cliente_criado ? 'tag-ok' : 'tag-neutral'}`}>
                {r.cliente_criado ? 'Cliente novo' : 'Cliente existente'}
              </span>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {cli.nome}, CNPJ {cli.cnpj}, {cli.cidade ? `${cli.cidade}/${cli.estado}` : 'sem endereço'}. Cobrança: {cli.email_cobranca || 'sem e-mail'}
              </span>
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '8px' }}>
              Pedido de {r.solicitado_por || '-'}{r.grupo ? ` em ${r.grupo}` : ''}, lançado em {new Date(c.created_at).toLocaleDateString('pt-BR')}
              {r.condicoes && <div style={{ marginTop: '2px', color: 'var(--text-main)' }}><strong>Condições:</strong> {r.condicoes}</div>}
              {r.emails_novos?.length > 0 && <div style={{ color: 'var(--warning)', fontWeight: 600 }}>E-mails informados que não estão no cadastro: {r.emails_novos.join(', ')}</div>}
              {(r.avisos || []).map((a, i) => <div key={i} style={{ color: 'var(--warning)', fontWeight: 600 }}>{a}</div>)}
            </div>

            {/* Contrato e cobrança */}
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '8px' }}>
              {campo('Serviço', <input className="form-control" style={{ ...inp, width: '180px' }} value={e.titulo} onChange={ev => set(c.id, 'titulo', ev.target.value)} />)}
              <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--secondary)', paddingBottom: '6px' }}>{MODALIDADES[tipo] || tipo}</div>
              {tipo === 'partido_fixo' && <>
                {campo('Valor mensal', <input type="number" className="form-control" style={{ ...inp, width: '110px' }} value={cob.valor_mensal ?? ''} onChange={ev => setCob(c.id, 'valor_mensal', ev.target.value)} />)}
                {campo('Serviço começou', <input type="date" className="form-control" style={inp} value={cob.data_inicio || ''} onChange={ev => setCob(c.id, 'data_inicio', ev.target.value)} />)}
                {campo('1º boleto vence', <input type="date" className="form-control" style={inp} value={cob.primeiro_vencimento || ''} onChange={ev => { setCob(c.id, 'primeiro_vencimento', ev.target.value); }} />)}
                {campo('Próximos todo dia', <input type="number" min="1" max="31" className="form-control" style={{ ...inp, width: '70px' }} value={cob.dia_vencimento ?? ''} onChange={ev => setCob(c.id, 'dia_vencimento', ev.target.value)} />)}
                {cob.primeiro_vencimento && cob.data_inicio && <div className="sub-text" style={{ paddingBottom: '6px' }}>cobrança {cobraNoMesmoMes(cob) ? 'no mesmo mês' : 'no mês seguinte'}</div>}
              </>}
              {tipo === 'mensal' && <>
                {campo('Valor total', <input type="number" className="form-control" style={{ ...inp, width: '110px' }} value={cob.valor_total ?? ''} onChange={ev => setCob(c.id, 'valor_total', ev.target.value)} />)}
                {campo('Nº parcelas', <input type="number" min="1" className="form-control" style={{ ...inp, width: '70px' }} value={cob.num_parcelas ?? ''} onChange={ev => setCob(c.id, 'num_parcelas', ev.target.value)} />)}
                {campo('Serviço começou', <input type="date" className="form-control" style={inp} value={cob.data_inicio || ''} onChange={ev => setCob(c.id, 'data_inicio', ev.target.value)} />)}
                {campo('1º boleto vence', <input type="date" className="form-control" style={inp} value={cob.primeiro_vencimento || ''} onChange={ev => { setCob(c.id, 'primeiro_vencimento', ev.target.value); }} />)}
                {campo('Próximos todo dia', <input type="number" min="1" max="31" className="form-control" style={{ ...inp, width: '70px' }} value={cob.dia_vencimento ?? ''} onChange={ev => setCob(c.id, 'dia_vencimento', ev.target.value)} />)}
                {cob.primeiro_vencimento && cob.data_inicio && <div className="sub-text" style={{ paddingBottom: '6px' }}>cobrança {cobraNoMesmoMes(cob) ? 'no mesmo mês' : 'no mês seguinte'}</div>}
              </>}
              {tipo === 'entrada_mais_parcelas' && <>
                {campo('Valor total', <input type="number" className="form-control" style={{ ...inp, width: '110px' }} value={cob.valor_total ?? ''} onChange={ev => setCob(c.id, 'valor_total', ev.target.value)} />)}
                {campo('Entrada', <input type="number" className="form-control" style={{ ...inp, width: '100px' }} value={cob.entrada?.valor ?? ''} onChange={ev => setCob(c.id, 'entrada', { ...cob.entrada, valor: ev.target.value })} />)}
                {campo('Venc. entrada', <input type="date" className="form-control" style={inp} value={cob.entrada?.data_vencimento || ''} onChange={ev => setCob(c.id, 'entrada', { ...cob.entrada, data_vencimento: ev.target.value })} />)}
                {campo('Nº parcelas', <input type="number" min="1" className="form-control" style={{ ...inp, width: '70px' }} value={cob.num_parcelas ?? ''} onChange={ev => setCob(c.id, 'num_parcelas', ev.target.value)} />)}
                {campo('1ª parcela', <input type="date" className="form-control" style={inp} value={cob.primeiro_vencimento || ''} onChange={ev => setCob(c.id, 'primeiro_vencimento', ev.target.value)} />)}
              </>}
              {tipo === 'etapas' && (cob.etapas || []).map((et, i) => (
                <div key={i} style={{ display: 'flex', gap: '4px' }}>
                  {campo(`Etapa ${i + 1}`, <input type="number" className="form-control" style={{ ...inp, width: '100px' }} value={et.valor ?? ''} onChange={ev => setCob(c.id, 'etapas', cob.etapas.map((x, j) => j === i ? { ...x, valor: ev.target.value } : x))} />)}
                  {campo('Venc.', <input type="date" className="form-control" style={inp} value={et.data_vencimento || ''} onChange={ev => setCob(c.id, 'etapas', cob.etapas.map((x, j) => j === i ? { ...x, data_vencimento: ev.target.value } : x))} />)}
                </div>
              ))}
              {r.retem_iss && campo('Retenção ISS (%)', <input type="number" step="0.01" className="form-control" style={{ ...inp, width: '90px', borderColor: Number(e.percentual_retencao) > 0 ? undefined : '#f59e0b' }} value={e.percentual_retencao} onChange={ev => set(c.id, 'percentual_retencao', ev.target.value)} />)}
              {!r.retem_iss && <div style={{ fontSize: '11px', color: 'var(--text-muted)', paddingBottom: '6px' }}>Não retém ISS</div>}
            </div>

            {/* Alocação e prospecção */}
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '8px', fontSize: '12px' }}>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
                  Alocação {Math.abs(somaAloc - 100) > 0.01 && <span style={{ color: '#b91c1c' }}>(soma {somaAloc}% — deve ser 100%)</span>}
                </div>
                {e.alocacao.map((a, i) => (
                  <div key={i} style={{ display: 'flex', gap: '4px', marginTop: '2px' }}>
                    <select className="form-control" style={{ ...inp, width: '170px' }} value={a.usuario_id} onChange={ev => set(c.id, 'alocacao', e.alocacao.map((x, j) => j === i ? { ...x, usuario_id: ev.target.value } : x))}>
                      {profiles.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
                    </select>
                    <input type="number" className="form-control" style={{ ...inp, width: '60px' }} value={a.percentual} onChange={ev => set(c.id, 'alocacao', e.alocacao.map((x, j) => j === i ? { ...x, percentual: ev.target.value } : x))} />%
                    <button className="btn btn-secondary" style={{ fontSize: '10px', padding: '0 6px' }} onClick={() => set(c.id, 'alocacao', e.alocacao.filter((_, j) => j !== i))}>×</button>
                  </div>
                ))}
                <button className="btn btn-secondary" style={{ fontSize: '10px', padding: '1px 6px', marginTop: '2px' }} onClick={() => set(c.id, 'alocacao', [...e.alocacao, { usuario_id: profiles[0]?.id, percentual: 0 }])}>+ pessoa</button>
              </div>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Prospecção</div>
                <div style={{ display: 'flex', gap: '4px', marginTop: '2px' }}>
                  <select className="form-control" style={{ ...inp, width: '170px' }} value={e.prospeccao?.usuario_id || ''} onChange={ev => set(c.id, 'prospeccao', ev.target.value ? { ...e.prospeccao, usuario_id: ev.target.value } : null)}>
                    <option value="">Sem prospecção</option>
                    {profiles.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
                  </select>
                  {e.prospeccao?.usuario_id && <input type="number" placeholder="Comissão R$" className="form-control" style={{ ...inp, width: '100px' }} value={e.prospeccao.valor ?? ''} onChange={ev => set(c.id, 'prospeccao', { ...e.prospeccao, valor: ev.target.value })} />}
                </div>
              </div>
            </div>

            {/* Prévia das parcelas */}
            <div style={{ fontSize: '11px', backgroundColor: '#fff', border: '1px solid var(--border)', borderRadius: '6px', padding: '6px 10px', marginBottom: '8px' }}>
              {errosCob.length ? (
                <span style={{ color: '#b91c1c' }}>Cobrança incompleta: {errosCob.join('; ')}</span>
              ) : (
                <>
                  <strong>Prévia:</strong> {previa.length} parcela(s)
                  {tipo !== 'partido_fixo' && ` · total R$ ${fmtValor(previa.reduce((s, p) => s + p.valor, 0))}`} ·{' '}
                  {previa.slice(0, 4).map(p => `${fmtData(p.data_vencimento)} R$ ${fmtValor(p.valor)}`).join(' · ')}
                  {previa.length > 4 && ` · … · ${fmtData(previa[previa.length - 1].data_vencimento)}`}
                </>
              )}
            </div>

            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" style={{ fontSize: '12px' }} disabled={salvando === c.id} onClick={() => recusar(c)}>Recusar</button>
              <button className="btn btn-primary" style={{ fontSize: '12px' }} disabled={salvando === c.id || errosCob.length > 0} onClick={() => aprovar(c)}>
                {salvando === c.id ? 'Salvando...' : 'Aprovar e gerar parcelas'}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
