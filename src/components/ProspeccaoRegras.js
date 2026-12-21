"use client";

// Regras de comissão de prospecção (tela Reembolsos, quem pode alterar). Uma regra diz: neste contrato, a cada parcela
// paga, lançar para tal pessoa X% da parcela como comissão pendente. O lançamento é feito pelo banco (trigger em
// parcelas; migration_prospeccao_regras.sql). Ao criar, dá para lançar também as parcelas que já estavam pagas.
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { comissaoDaParcela, descricaoDaComissao, fmtPercentual, lerPercentual, lerAbatimento, parcelasPagasSemComissao } from '@/lib/prospeccao.mjs';

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtData = (d) => (d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '—');
const cliente = (k) => k?.clientes?.apelido || k?.clientes?.nome || 'Sem cliente';
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Recife' });

const buscarTudo = () => Promise.all([
  supabase.from('prospeccao_regras').select('*, contratos(titulo, clientes(apelido, nome))').order('created_at'),
  supabase.from('contratos').select('id, titulo, status, tem_prospeccao, prospeccao_usuario_id, prospeccao_valor, prospeccao_status, clientes(apelido, nome)'),
  supabase.from('profiles').select('id, nome, ativo').order('nome'),
]);

export default function ModalRegrasProspeccao({ onClose, onChanged }) {
  const [regras, setRegras] = useState(null);
  const [falta, setFalta] = useState(false);
  const [contratos, setContratos] = useState([]);
  const [pessoas, setPessoas] = useState([]);
  const [form, setForm] = useState({ contrato_id: '', usuario_id: '', percentual: '', abatimento: '15', observacao: '' });
  const [parcelas, setParcelas] = useState([]);
  const [comissoes, setComissoes] = useState([]);
  const [antigas, setAntigas] = useState({});      // parcela_id → 'ignorar' | 'pendente' | 'pago'
  const [removerUnica, setRemoverUnica] = useState(true);
  const [salvando, setSalvando] = useState(false);

  const aplicar = ([r, k, p]) => {
    if (r.error) { setFalta(true); setRegras([]); return; }
    setRegras(r.data || []);
    setContratos((k.data || []).filter(x => x.status !== 'Finalizado').sort((a, b) => cliente(a).localeCompare(cliente(b))));
    setPessoas((p.data || []).filter(x => x.ativo !== false));
  };
  const carregar = async () => aplicar(await buscarTudo());
  useEffect(() => { buscarTudo().then(aplicar); }, []);

  // Parcelas e comissões do contrato escolhido (para a prévia e para lançar as já pagas)
  useEffect(() => {
    if (!form.contrato_id) return;
    let vivo = true;
    Promise.all([
      supabase.from('parcelas').select('id, numero, valor, data_vencimento, status, data_pagamento').eq('contrato_id', form.contrato_id).order('numero'),
      supabase.from('prospeccao_comissoes').select('id, parcela_id, usuario_id, regra_id').eq('contrato_id', form.contrato_id),
    ]).then(([p, c]) => { if (vivo) { setParcelas(p.data || []); setComissoes(c.data || []); setAntigas({}); } });
    return () => { vivo = false; };
  }, [form.contrato_id]);

  const contrato = contratos.find(k => k.id === form.contrato_id);
  const pct = lerPercentual(form.percentual);
  const abat = lerAbatimento(form.abatimento);
  const pagas = useMemo(() => parcelasPagasSemComissao({ parcelas, comissoes, usuarioId: form.usuario_id || null }), [parcelas, comissoes, form.usuario_id]);
  const unicaPendente = contrato?.tem_prospeccao && contrato.prospeccao_usuario_id && (contrato.prospeccao_status || 'Pendente') === 'Pendente';

  const criar = async () => {
    if (!form.contrato_id || !form.usuario_id) return alert('Escolha o contrato e a pessoa.');
    if (!pct) return alert('Informe um percentual entre 0 e 100 (ex.: 30).');
    if (abat === null) return alert('Imposto abatido deve ser de 0 a 99%.');
    if (regras.some(r => r.contrato_id === form.contrato_id && r.usuario_id === form.usuario_id && r.ativo)) return alert('Essa pessoa já tem uma regra ativa nesse contrato.');
    setSalvando(true);
    const { data: regra, error } = await supabase.from('prospeccao_regras')
      .insert({ contrato_id: form.contrato_id, usuario_id: form.usuario_id, percentual: pct, abatimento: abat, observacao: form.observacao.trim() || null })
      .select('id').single();
    let erro = error?.message;
    const lancar = pagas.filter(p => antigas[p.id] && antigas[p.id] !== 'ignorar');
    if (!erro && lancar.length) {
      erro = (await supabase.from('prospeccao_comissoes').insert(lancar.map(p => ({
        contrato_id: form.contrato_id, usuario_id: form.usuario_id, regra_id: regra.id, parcela_id: p.id,
        valor: comissaoDaParcela(p.valor, pct, abat), data: p.data_pagamento || hoje(),
        descricao: descricaoDaComissao(p.numero, pct, abat),
        ...(antigas[p.id] === 'pago' ? { status: 'Pago', data_pagamento: p.data_pagamento || hoje(), observacao: 'já estava paga quando a regra foi criada' } : {}),
      })))).error?.message;
    }
    if (!erro && unicaPendente && removerUnica) {
      erro = (await supabase.from('contratos').update({ tem_prospeccao: false, prospeccao_usuario_id: null, prospeccao_valor: null, prospeccao_data: null, prospeccao_status: null, prospeccao_obs: null }).eq('id', form.contrato_id)).error?.message;
    }
    setSalvando(false);
    if (erro) return alert('Erro: ' + erro);
    setForm({ contrato_id: '', usuario_id: '', percentual: '', abatimento: '15', observacao: '' });
    setParcelas([]);
    await carregar();
    onChanged?.();
  };

  const alternar = async (r) => {
    const { error } = await supabase.from('prospeccao_regras').update({ ativo: !r.ativo }).eq('id', r.id);
    if (error) return alert('Erro: ' + error.message);
    carregar();
  };
  const excluir = async (r) => {
    if (!confirm('Excluir esta regra? As comissões já lançadas continuam na lista; as próximas parcelas não geram mais comissão.')) return;
    const { error } = await supabase.from('prospeccao_regras').delete().eq('id', r.id);
    if (error) return alert('Erro: ' + error.message);
    carregar();
  };

  const nomeDe = (id) => pessoas.find(p => p.id === id)?.nome || '—';

  return (
    <div className="modal-overlay active" onClick={onClose}>
      <div className="modal" style={{ width: '760px' }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><h2>Regras de prospecção</h2><button type="button" className="close-modal" aria-label="Fechar" onClick={onClose}>×</button></div>
        <div className="modal-body">
          {falta ? (
            <p className="sub-text">Para criar regras, rode <strong>migration_prospeccao_regras.sql</strong> no SQL Editor do Supabase e abra de novo.</p>
          ) : regras === null ? <p className="sub-text">Carregando…</p> : (
            <>
              <p className="sub-text" style={{ marginBottom: 12 }}>A cada parcela paga do contrato, a comissão entra aqui em Reembolsos como pendente, com o percentual da regra sobre o líquido da parcela (valor da parcela menos o imposto abatido).</p>
              {regras.length > 0 && (
                <div className="regras-lista">
                  {regras.map(r => (
                    <div key={r.id} className={`regra-item${r.ativo ? '' : ' inativa'}`}>
                      <div className="regra-txt">
                        <strong>{cliente(r.contratos)}</strong> <span className="sub-text">({r.contratos?.titulo})</span><br />
                        <span>{nomeDe(r.usuario_id)} recebe <strong>{fmtPercentual(r.percentual)}</strong> de cada parcela paga{Number(r.abatimento) > 0 ? `, sobre o líquido (−${fmtPercentual(r.abatimento)} imposto)` : ''}</span>
                        {r.observacao && <span className="sub-text"> · {r.observacao}</span>}
                      </div>
                      <div className="regra-acoes">
                        <button type="button" className="btn btn-secondary" onClick={() => alternar(r)}>{r.ativo ? 'Pausar' : 'Reativar'}</button>
                        <button type="button" className="btn btn-secondary pcx-perigo" onClick={() => excluir(r)}>Excluir</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <h3 className="regra-titulo">Nova regra</h3>
              <div className="form-row">
                <div className="form-group" style={{ flex: 2 }}>
                  <label>Contrato *</label>
                  <select className="form-control" value={form.contrato_id} onChange={e => { setForm({ ...form, contrato_id: e.target.value }); setRemoverUnica(true); if (!e.target.value) setParcelas([]); }}>
                    <option value="">Escolha…</option>
                    {contratos.map(k => <option key={k.id} value={k.id}>{cliente(k)} — {k.titulo}{k.status && k.status !== 'Em andamento' ? ` (${k.status})` : ''}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>Pessoa *</label>
                  <select className="form-control" value={form.usuario_id} onChange={e => setForm({ ...form, usuario_id: e.target.value })}>
                    <option value="">Escolha…</option>
                    {pessoas.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
                  </select>
                </div>
                <div className="form-group" style={{ flex: '0 0 130px' }}>
                  <label>Imposto abatido %</label>
                  <input className="form-control" inputMode="decimal" placeholder="15" value={form.abatimento} onChange={e => setForm({ ...form, abatimento: e.target.value })} />
                </div>
                <div className="form-group" style={{ flex: '0 0 120px' }}>
                  <label>% do líquido *</label>
                  <input className="form-control" inputMode="decimal" placeholder="30" value={form.percentual} onChange={e => setForm({ ...form, percentual: e.target.value })} />
                </div>
              </div>
              <div className="form-group">
                <label>Observação (opcional)</label>
                <input className="form-control" value={form.observacao} placeholder="Ex.: combinado na proposta de out/2026" onChange={e => setForm({ ...form, observacao: e.target.value })} />
              </div>

              {contrato && parcelas.length > 0 && (
                <div className="regra-previa">
                  <strong>Prévia{pct ? ` — ${fmtPercentual(pct)}${abat ? ` de cada parcela menos ${fmtPercentual(abat)}` : ' de cada parcela'}` : ''}</strong>
                  <table>
                    <thead><tr><th>Parcela</th><th>Vencimento</th><th>Valor</th><th>Situação</th><th>Comissão</th><th>Já paga: o que fazer</th></tr></thead>
                    <tbody>
                      {parcelas.map(p => {
                        const pendenteDeDecisao = pagas.some(x => x.id === p.id);
                        return (
                          <tr key={p.id}>
                            <td>{p.numero ?? '—'}</td>
                            <td>{fmtData(p.data_vencimento)}</td>
                            <td>{fmt(p.valor)}</td>
                            <td>{p.status === 'Paga' ? `Paga em ${fmtData(p.data_pagamento)}` : p.status}</td>
                            <td><strong>{pct && abat !== null ? fmt(comissaoDaParcela(p.valor, pct, abat)) : '—'}</strong></td>
                            <td>
                              {pendenteDeDecisao ? (
                                <select className="form-control" value={antigas[p.id] || 'ignorar'} onChange={e => setAntigas({ ...antigas, [p.id]: e.target.value })} aria-label={`Parcela ${p.numero} já paga`}>
                                  <option value="ignorar">Não lançar</option>
                                  <option value="pendente">Lançar como pendente</option>
                                  <option value="pago">Lançar como já paga</option>
                                </select>
                              ) : p.status === 'Paga' ? <span className="sub-text">já lançada</span> : <span className="sub-text">lança quando for paga</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {unicaPendente && (
                <label className="check-label" style={{ marginTop: 10 }}>
                  <input type="checkbox" checked={removerUnica} onChange={e => setRemoverUnica(e.target.checked)} />
                  {' '}Remover a comissão única deste contrato ({fmt(contrato.prospeccao_valor)}, pendente, de {nomeDe(contrato.prospeccao_usuario_id)}) — a regra passa a valer no lugar dela
                </label>
              )}
            </>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Fechar</button>
          {!falta && <button type="button" className="btn btn-primary" disabled={salvando || !form.contrato_id || !form.usuario_id || !pct || abat === null} onClick={criar}>{salvando ? 'Salvando…' : 'Criar regra'}</button>}
        </div>
      </div>
    </div>
  );
}
