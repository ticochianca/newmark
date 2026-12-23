"use client";

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiFetch';
import ModalRegrasProspeccao from '@/components/ProspeccaoRegras';
import { IconeLapis } from '@/components/Icones';
import { candidatosPagamento, textoRelacao, CATEGORIA_DO_TIPO } from '@/lib/reembolsoPagamento.mjs';
import { marcarPago, carregarVinculos } from '@/lib/reembolsoAcoes';

const STATUS_COLORS = {
  Pendente:  { bg: 'rgba(245,158,11,0.12)',  color: '#d97706' },
  Devolvido: { bg: 'rgba(239,68,68,0.12)',   color: '#dc2626' },
  Pago:      { bg: 'rgba(16,185,129,0.12)',  color: '#059669' },
  Cancelado: { bg: 'rgba(107,114,128,0.12)', color: '#6b7280' },
};

const fmt = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// Aceita data (YYYY-MM-DD) ou data e hora (created_at, timestamptz) — esta no fuso de Recife
const fmtDate = (d) => {
  if (!d) return '—';
  const s = String(d);
  return s.length > 10
    ? new Date(s).toLocaleDateString('pt-BR', { timeZone: 'America/Recife' })
    : new Date(s + 'T12:00:00').toLocaleDateString('pt-BR');
};

function diasUteisDesde(dataStr) {
  if (!dataStr) return null;
  const start = new Date(dataStr + 'T12:00:00');
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  if (start >= today) return 0;
  let count = 0;
  const d = new Date(start);
  d.setDate(d.getDate() + 1);
  while (d <= today) {
    const day = d.getDay();
    if (day !== 0 && day !== 6) count++;
    d.setDate(d.getDate() + 1);
  }
  return count;
}

export default function ReembolsosModule({ permissao = 'ver_tudo', userId = null }) {
  const podeAlterar = permissao === 'alterar';
  const verProprio  = permissao === 'ver_proprio';

  const [itens, setItens] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filtroStatus, setFiltroStatus] = useState('Todos');
  const [currentUser, setCurrentUser] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ descricao: '', valor: '' });
  const [arquivo, setArquivo] = useState(null);
  const [saving, setSaving] = useState(false);

  const [editModal, setEditModal] = useState(null);
  const [editForm, setEditForm] = useState({ descricao: '', valor: '' });
  const [editArquivo, setEditArquivo] = useState(null);
  const [editSaving, setEditSaving] = useState(false);

  const [avaliarModal, setAvaliarModal] = useState(null);
  const [devolverObs, setDevolverObs] = useState('');
  const [pagarData, setPagarData] = useState('');
  const [pagarObs, setPagarObs] = useState('');
  const [avaliarSaving, setAvaliarSaving] = useState(false);
  const [avaliarModo, setAvaliarModo] = useState('pagar'); // 'pagar' | 'devolver'
  // pagamento já lançado (conta a pagar) para ligar ao marcar como pago
  const [pagBusca, setPagBusca] = useState(null); // null = carregando; { candidatos, plano }
  const [pagConta, setPagConta] = useState('');   // id da conta escolhida ('' = nenhuma)
  const [pagCategoria, setPagCategoria] = useState(true);

  const [pessoas, setPessoas] = useState([]);
  const [editar, setEditar] = useState(null);      // { item, usuario_id, descricao, valor, status, data_pagamento, observacao }
  const [editarSalvando, setEditarSalvando] = useState(false);
  const [regrasAbertas, setRegrasAbertas] = useState(false);

  useEffect(() => {
    if (userId) {
      supabase.from('profiles').select('id, nome').eq('id', userId).single()
        .then(({ data }) => { if (data) setCurrentUser(data); });
    }
    fetchAll();
  }, [userId, permissao]);

  const fetchAll = async () => {
    setLoading(true);

    let rq = supabase.from('reembolsos').select('*').order('created_at', { ascending: false });
    if (verProprio && userId) rq = rq.eq('usuario_id', userId);
    const { data: rem } = await rq;

    let pq = supabase
      .from('contratos')
      .select('*, clientes(apelido, nome)')
      .eq('tem_prospeccao', true);
    if (verProprio && userId) pq = pq.eq('prospeccao_usuario_id', userId);
    const { data: pros, error: prosErr } = await pq;
    if (prosErr) console.error('Erro ao buscar prospecções:', prosErr.message);

    // Comissões lançadas por regra a cada parcela paga (tabela some até rodar migration_prospeccao_regras.sql)
    let gq = supabase.from('prospeccao_comissoes').select('*, contratos(titulo, clientes(apelido, nome))');
    if (verProprio && userId) gq = gq.eq('usuario_id', userId);
    const { data: geradas } = await gq;

    const { data: profs } = await supabase.from('profiles').select('id, nome, ativo').order('nome');
    setPessoas((profs || []).filter(p => p.ativo !== false));
    const nomeMap = Object.fromEntries((profs || []).map(p => [p.id, p.nome]));

    const prosMapped = (pros || []).map(c => ({
      _tipo: 'prospeccao',
      _contratoId: c.id,
      id: `prosp_${c.id}`,
      created_at: c.prospeccao_data,
      usuario_id: c.prospeccao_usuario_id,
      usuario_nome: nomeMap[c.prospeccao_usuario_id] || 'Desconhecido',
      descricao: c.clientes?.apelido || c.clientes?.nome || 'Contrato sem cliente',
      valor: c.prospeccao_valor,
      status: c.prospeccao_status || 'Pendente',
      data_pagamento: c.data_pag_prospeccao || null,
      documento_url: null,
      observacao: c.prospeccao_obs,
    }));

    const geradasMapped = (geradas || []).map(c => ({
      _tipo: 'comissao',
      id: `com_${c.id}`,
      _comissaoId: c.id,
      created_at: c.data,
      usuario_id: c.usuario_id,
      usuario_nome: nomeMap[c.usuario_id] || 'Desconhecido',
      descricao: `${c.contratos?.clientes?.apelido || c.contratos?.clientes?.nome || 'Contrato'}${c.descricao ? ` — ${c.descricao}` : ''}`,
      _detalhe: c.descricao || '',
      valor: c.valor,
      status: c.status,
      data_pagamento: c.data_pagamento,
      documento_url: null,
      observacao: c.observacao,
    }));

    const remMapped = (rem || []).map(r => ({ ...r, _tipo: 'reembolso' }));

    const combined = [...prosMapped, ...geradasMapped, ...remMapped].sort((a, b) => {
      const da = a.created_at ? new Date(a.created_at) : new Date(0);
      const db = b.created_at ? new Date(b.created_at) : new Date(0);
      return db - da;
    });

    setItens(combined);
    setLoading(false);
  };

  const openModal = () => {
    setForm({ descricao: '', valor: '' });
    setArquivo(null);
    setModalOpen(true);
  };

  const handleSubmit = async () => {
    if (!form.descricao.trim()) { alert('Preencha a descrição.'); return; }
    const valor = parseFloat(form.valor.replace(',', '.'));
    if (!valor || valor <= 0) { alert('Informe um valor válido.'); return; }
    setSaving(true);

    const { data: inserted, error } = await supabase
      .from('reembolsos')
      .insert([{
        descricao: form.descricao.trim(),
        valor,
        status: 'Pendente',
        usuario_id: currentUser?.id || userId,
        usuario_nome: currentUser?.nome || 'Desconhecido',
      }])
      .select()
      .single();

    if (error) { alert('Erro ao salvar: ' + error.message); setSaving(false); return; }

    if (arquivo) {
      const fd = new FormData();
      fd.append('file', arquivo);
      fd.append('reembolsoId', inserted.id);
      const res = await apiFetch('/api/reembolsos/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (json.url) {
        await supabase.from('reembolsos').update({ documento_url: json.url }).eq('id', inserted.id);
        inserted.documento_url = json.url;
      }
    }

    setItens(prev => [{ ...inserted, _tipo: 'reembolso' }, ...prev]);
    setModalOpen(false);
    setSaving(false);
  };

  const openEditModal = (r) => {
    setEditModal(r);
    setEditForm({ descricao: r.descricao, valor: String(r.valor).replace('.', ',') });
    setEditArquivo(null);
  };

  const handleReenviar = async () => {
    if (!editForm.descricao.trim()) { alert('Preencha a descrição.'); return; }
    const valor = parseFloat(editForm.valor.replace(',', '.'));
    if (!valor || valor <= 0) { alert('Informe um valor válido.'); return; }
    setEditSaving(true);

    const updates = { descricao: editForm.descricao.trim(), valor, status: 'Pendente', observacao: null };

    if (editArquivo) {
      const fd = new FormData();
      fd.append('file', editArquivo);
      fd.append('reembolsoId', editModal.id);
      const res = await apiFetch('/api/reembolsos/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (json.url) updates.documento_url = json.url;
    }

    const { error } = await supabase.from('reembolsos').update(updates).eq('id', editModal.id);
    if (error) { alert('Erro ao reenviar: ' + error.message); setEditSaving(false); return; }

    setItens(prev => prev.map(r => r.id === editModal.id ? { ...r, ...updates } : r));
    setEditModal(null);
    setEditSaving(false);
  };

  const handleCancelar = async (r) => {
    if (!confirm('Cancelar este reembolso definitivamente?')) return;
    const { error } = await supabase.from('reembolsos').update({ status: 'Cancelado' }).eq('id', r.id);
    if (error) { alert('Erro: ' + error.message); return; }
    setItens(prev => prev.map(x => x.id === r.id ? { ...x, status: 'Cancelado' } : x));
  };

  const openAvaliar = (r, modo = 'pagar') => {
    setAvaliarModal(r);
    setAvaliarModo(modo);
    setDevolverObs('');
    setPagarData('');
    setPagarObs('');
    setPagConta('');
    setPagCategoria(true);
    setPagBusca(null);
    if (modo === 'pagar') buscarPagamentos(r);
  };

  // Procura o pagamento já lançado para a pessoa (Pix do extrato / conta a pagar paga), para ligar e não lançar em dobro
  const buscarPagamentos = async (r) => {
    const desde = r.created_at ? String(r.created_at).slice(0, 10) : null;
    const de = desde ? new Date(Date.parse(desde + 'T12:00:00Z') - 15 * 864e5).toISOString().slice(0, 10) : '2000-01-01';
    const [{ data: contas }, { data: plano }, vinculos] = await Promise.all([
      supabase.from('contas_pagar').select('*').in('status', ['Pago', 'Conciliado']).gte('vencimento', de).order('vencimento'),
      supabase.from('plano_contas').select('id, nome, grupo, ativo'),
      carregarVinculos(supabase),
    ]);
    const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Recife' });
    const categoriasAlvo = new Set((plano || []).filter(c => ['Reembolsos', 'Prospecção'].includes(c.nome)).map(c => c.id));
    const candidatos = candidatosPagamento({ tipo: r._tipo, pessoa: r.usuario_nome, valor: r.valor, desde }, contas || [], { hoje, vinculos, categoriasAlvo });
    setPagBusca({ candidatos, plano: plano || [] });
    const melhor = candidatos.find(x => ['exato', 'bruto'].includes(x.relacao) && !x.ja_ligada);
    if (melhor) { setPagConta(melhor.conta.id); setPagarData(melhor.data); }
  };

  const handleDevolver = async () => {
    if (!devolverObs.trim()) { alert('Descreva o motivo para o colaborador poder corrigir.'); return; }
    setAvaliarSaving(true);
    const { error } = await supabase
      .from('reembolsos')
      .update({ status: 'Devolvido', observacao: devolverObs.trim() })
      .eq('id', avaliarModal.id);
    if (error) { alert('Erro: ' + error.message); setAvaliarSaving(false); return; }
    setItens(prev => prev.map(r => r.id === avaliarModal.id
      ? { ...r, status: 'Devolvido', observacao: devolverObs.trim() }
      : r
    ));
    setAvaliarModal(null);
    setAvaliarSaving(false);
  };

  const handlePagar = async () => {
    if (!pagarData) { alert('Informe a data de pagamento.'); return; }
    setAvaliarSaving(true);
    const obs = pagarObs.trim() || null;
    const escolhido = pagBusca?.candidatos.find(x => x.conta.id === pagConta);
    const r = avaliarModal;
    const item = {
      tipo: r._tipo,
      id: r._tipo === 'comissao' ? r._comissaoId : r._tipo === 'prospeccao' ? r._contratoId : r.id,
      descricao: r._tipo === 'reembolso' ? `Reembolso ${r.usuario_nome} — ${r.descricao}` : `Comissão de prospecção ${r.usuario_nome} — ${r.descricao}`,
      observacao: r.observacao,
    };
    const erro = await marcarPago(supabase, { item, data: pagarData, observacao: obs, conta: escolhido?.conta || null, ajustarCategoria: pagCategoria, plano: pagBusca?.plano || [] });
    if (erro) { alert('Erro: ' + erro.message); setAvaliarSaving(false); return; }
    setItens(prev => prev.map(x => x.id === r.id
      ? { ...x, status: 'Pago', data_pagamento: pagarData, observacao: [r.observacao, obs].filter(Boolean).join(' — ') || null }
      : x
    ));
    setAvaliarModal(null);
    setAvaliarSaving(false);
  };

  // Editar (quem pode alterar): pessoa, descrição, valor, status, data de pagamento e observação. Excluir fica dentro.
  const abrirEditar = (r) => setEditar({
    item: r, usuario_id: r.usuario_id || '', descricao: r._tipo === 'comissao' ? r._detalhe : (r.descricao || ''),
    valor: r.valor != null ? String(r.valor).replace('.', ',') : '', status: r.status || 'Pendente',
    data_pagamento: r.data_pagamento || '', observacao: r.observacao || '',
  });
  const salvarEditar = async () => {
    const { item } = editar;
    const valor = parseFloat(String(editar.valor).replace(/\./g, (m, i, s) => (s.includes(',') ? '' : m)).replace(',', '.'));
    if (!valor || valor <= 0) return alert('Informe um valor válido.');
    if (!editar.usuario_id) return alert('Escolha a pessoa.');
    if (item._tipo === 'reembolso' && !editar.descricao.trim()) return alert('Preencha a descrição.');
    if (editar.status === 'Pago' && item._tipo !== 'prospeccao' && !editar.data_pagamento) return alert('Informe a data de pagamento.');
    const obs = editar.observacao.trim() || null;
    const pago = editar.status === 'Pago' ? editar.data_pagamento || null : null;
    const nome = pessoas.find(p => p.id === editar.usuario_id)?.nome || item.usuario_nome;
    let q;
    if (item._tipo === 'reembolso') q = supabase.from('reembolsos').update({ usuario_id: editar.usuario_id, usuario_nome: nome, descricao: editar.descricao.trim(), valor, status: editar.status, data_pagamento: pago, observacao: obs }).eq('id', item.id);
    else if (item._tipo === 'comissao') q = supabase.from('prospeccao_comissoes').update({ usuario_id: editar.usuario_id, descricao: editar.descricao.trim() || null, valor, status: editar.status, data_pagamento: pago, observacao: obs }).eq('id', item._comissaoId);
    else q = supabase.from('contratos').update({ prospeccao_usuario_id: editar.usuario_id, prospeccao_valor: valor, prospeccao_status: editar.status, prospeccao_obs: obs }).eq('id', item._contratoId);
    setEditarSalvando(true);
    const { error } = await q;
    setEditarSalvando(false);
    if (error) return alert('Erro: ' + error.message);
    setEditar(null);
    fetchAll();
  };
  const excluirEditar = async () => {
    const { item } = editar;
    const oque = item._tipo === 'reembolso' ? 'este reembolso' : 'esta comissão de prospecção';
    if (!confirm(`Excluir ${oque} de ${item.usuario_nome} (${fmt(item.valor)})? Não dá para desfazer.`)) return;
    let q;
    if (item._tipo === 'reembolso') q = supabase.from('reembolsos').delete().eq('id', item.id);
    else if (item._tipo === 'comissao') q = supabase.from('prospeccao_comissoes').delete().eq('id', item._comissaoId);
    else q = supabase.from('contratos').update({ tem_prospeccao: false, prospeccao_usuario_id: null, prospeccao_valor: null, prospeccao_data: null, prospeccao_status: null, prospeccao_obs: null }).eq('id', item._contratoId);
    setEditarSalvando(true);
    const { error } = await q;
    setEditarSalvando(false);
    if (error) return alert('Erro: ' + error.message);
    setEditar(null);
    fetchAll();
  };

  const lista = filtroStatus === 'Todos'
    ? itens
    : itens.filter(r => r.status === filtroStatus);

  return (
    <div className="content-area active">

      <div className="metrics-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {[
          { label: 'Pendentes',  key: 'Pendente'  },
          { label: 'Devolvidos', key: 'Devolvido' },
          { label: 'Pagos',      key: 'Pago'      },
        ].map(({ label, key }) => {
          const items = itens.filter(r => r.status === key);
          const total = items.reduce((acc, r) => acc + Number(r.valor || 0), 0);
          return (
            <div key={key} className="metric-card">
              <h3>{label}</h3>
              <div className="value">{items.length}</div>
              <span className="trend neutral">{fmt(total)}</span>
            </div>
          );
        })}
      </div>

      <div className="table-container">
        <div className="table-header">
          <span className="table-title">Reembolsos e Prospecções</span>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <select
              className="form-control"
              style={{ width: 'auto', padding: '4px 8px', fontSize: '12px' }}
              value={filtroStatus}
              onChange={e => setFiltroStatus(e.target.value)}
            >
              {['Todos', 'Pendente', 'Devolvido', 'Pago', 'Cancelado'].map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            {podeAlterar && <button className="btn btn-secondary" onClick={() => setRegrasAbertas(true)}>Regras de prospecção</button>}
            <button className="btn btn-primary" onClick={openModal}>+ Meu Reembolso</button>
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>Carregando...</div>
        ) : lista.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>Nenhum item encontrado.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Tipo</th>
                <th>Ref.</th>
                <th>Colaborador</th>
                <th>Descrição</th>
                <th>Valor</th>
                <th>Doc.</th>
                <th>Status</th>
                <th>Observação</th>
                <th>Pagamento</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {lista.map(r => {
                const sc = STATUS_COLORS[r.status] || STATUS_COLORS.Pendente;
                const du = r.status === 'Pago' ? diasUteisDesde(r.data_pagamento) : null;
                const ehDono = r.usuario_id === userId;
                const isProsp = r._tipo === 'prospeccao' || r._tipo === 'comissao';
                return (
                  <tr key={r.id} style={isProsp ? { background: 'rgba(59,130,246,0.03)' } : {}}>
                    <td>
                      <span style={{
                        fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '8px',
                        background: isProsp ? 'rgba(59,130,246,0.12)' : 'rgba(107,114,128,0.1)',
                        color: isProsp ? '#2563eb' : '#6b7280',
                      }}>
                        {isProsp ? 'PROSP.' : 'REEMB.'}
                      </span>
                    </td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '12px', color: 'var(--text-muted)' }}>
                      {fmtDate(r.created_at)}
                    </td>
                    <td>{r.usuario_nome || '—'}</td>
                    <td style={{ maxWidth: '200px' }}>{r.descricao}</td>
                    <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{fmt(r.valor)}</td>
                    <td>
                      {r.documento_url
                        ? <a href={r.documento_url} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontSize: '12px' }}>Ver</a>
                        : <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>—</span>
                      }
                    </td>
                    <td>
                      <span className="badge" style={{ background: sc.bg, color: sc.color }}>{r.status}</span>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {r.observacao
                        ? <span title={r.observacao} style={{ cursor: 'default', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '18px', height: '18px', borderRadius: '50%', background: 'rgba(59,130,246,0.12)', color: '#2563eb', fontSize: '11px', fontWeight: 700, fontStyle: 'italic' }}>i</span>
                        : <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>—</span>
                      }
                    </td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '12px' }}>
                      {r.data_pagamento ? (
                        <>
                          {fmtDate(r.data_pagamento)}
                          {du !== null && (
                            <span style={{ color: 'var(--text-muted)', marginLeft: '4px' }}>
                              {du === 0 ? '(hoje)' : `(${du} d.u.)`}
                            </span>
                          )}
                        </>
                      ) : '—'}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                        {r.status === 'Pendente' && podeAlterar && (
                          <>
                            <button className="btn btn-primary" style={{ fontSize: '11px', padding: '3px 8px', whiteSpace: 'nowrap' }} onClick={() => openAvaliar(r)}>
                              Marcar pago
                            </button>
                            {!isProsp && (
                              <button className="btn btn-secondary" style={{ fontSize: '11px', padding: '3px 8px' }} onClick={() => openAvaliar(r, 'devolver')}>
                                Devolver
                              </button>
                            )}
                          </>
                        )}
                        {podeAlterar && (
                          <button className="icon-btn" title="Editar ou excluir" aria-label={`Editar ${r.descricao}`} onClick={() => abrirEditar(r)}><IconeLapis /></button>
                        )}
                        {r.status === 'Devolvido' && !isProsp && ehDono && (
                          <>
                            <button className="btn btn-primary" style={{ fontSize: '11px', padding: '3px 8px' }} onClick={() => openEditModal(r)}>
                              Editar e Reenviar
                            </button>
                            <button
                              className="btn btn-secondary"
                              style={{ fontSize: '11px', padding: '3px 8px', color: '#dc2626', borderColor: 'rgba(239,68,68,0.3)' }}
                              onClick={() => handleCancelar(r)}
                            >
                              Cancelar
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Modal — Novo Reembolso */}
      {modalOpen && (
        <div className="modal-overlay active" onClick={() => setModalOpen(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Novo Reembolso</h2>
              <button className="close-modal" onClick={() => setModalOpen(false)}>×</button>
            </div>
            <div className="modal-body">
              <div className="form-group">
                <label>Descrição *</label>
                <textarea className="form-control" rows={3} placeholder="Descreva a despesa reembolsável..." value={form.descricao} onChange={e => setForm(f => ({ ...f, descricao: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Valor total (R$) *</label>
                <input type="text" className="form-control" placeholder="0,00" value={form.valor} onChange={e => setForm(f => ({ ...f, valor: e.target.value.replace(/[^\d,\.]/g, '') }))} />
              </div>
              <div className="form-group">
                <label>Comprovante / Documento</label>
                <input type="file" className="form-control" accept=".pdf,.jpg,.jpeg,.png" onChange={e => setArquivo(e.target.files[0] || null)} />
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>PDF, JPG ou PNG</div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancelar</button>
              <button className="btn btn-primary" onClick={handleSubmit} disabled={saving}>{saving ? 'Salvando...' : 'Enviar solicitação'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal — Editar e Reenviar */}
      {editModal && (
        <div className="modal-overlay active" onClick={() => setEditModal(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Editar e Reenviar</h2>
              <button className="close-modal" onClick={() => setEditModal(null)}>×</button>
            </div>
            <div className="modal-body">
              {editModal.observacao && (
                <div style={{ background: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: '6px', padding: '12px', marginBottom: '16px', fontSize: '13px', color: '#dc2626' }}>
                  <strong>Motivo da devolução:</strong> {editModal.observacao}
                </div>
              )}
              <div className="form-group">
                <label>Descrição *</label>
                <textarea className="form-control" rows={3} value={editForm.descricao} onChange={e => setEditForm(f => ({ ...f, descricao: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Valor total (R$) *</label>
                <input type="text" className="form-control" value={editForm.valor} onChange={e => setEditForm(f => ({ ...f, valor: e.target.value.replace(/[^\d,\.]/g, '') }))} />
              </div>
              <div className="form-group">
                <label>Substituir comprovante</label>
                <input type="file" className="form-control" accept=".pdf,.jpg,.jpeg,.png" onChange={e => setEditArquivo(e.target.files[0] || null)} />
                {editModal.documento_url && !editArquivo && (
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                    <a href={editModal.documento_url} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)' }}>Ver comprovante atual</a>
                  </div>
                )}
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setEditModal(null)}>Cancelar</button>
              <button className="btn btn-primary" onClick={handleReenviar} disabled={editSaving}>{editSaving ? 'Enviando...' : 'Reenviar solicitação'}</button>
            </div>
          </div>
        </div>
      )}

      {regrasAbertas && <ModalRegrasProspeccao onClose={() => setRegrasAbertas(false)} onChanged={fetchAll} />}

      {/* Modal — Editar (quem pode alterar) */}
      {editar && (
        <div className="modal-overlay active" onClick={() => setEditar(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{editar.item._tipo === 'reembolso' ? 'Editar reembolso' : 'Editar comissão de prospecção'}</h2>
              <button className="close-modal" aria-label="Fechar" onClick={() => setEditar(null)}>×</button>
            </div>
            <div className="modal-body">
              {editar.item._tipo !== 'reembolso' && <p className="sub-text" style={{ marginBottom: 12 }}>{editar.item._tipo === 'comissao' ? 'Lançada pela regra do contrato' : 'Comissão única do contrato'}: <strong>{editar.item.descricao}</strong></p>}
              <div className="form-row">
                <div className="form-group">
                  <label>{editar.item._tipo === 'reembolso' ? 'Colaborador *' : 'Quem recebe *'}</label>
                  <select className="form-control" value={editar.usuario_id} onChange={e => setEditar({ ...editar, usuario_id: e.target.value })}>
                    <option value="">Escolha…</option>
                    {pessoas.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
                    {editar.usuario_id && !pessoas.some(p => p.id === editar.usuario_id) && <option value={editar.usuario_id}>{editar.item.usuario_nome}</option>}
                  </select>
                </div>
                <div className="form-group">
                  <label>Valor (R$) *</label>
                  <input className="form-control" inputMode="decimal" value={editar.valor} onChange={e => setEditar({ ...editar, valor: e.target.value.replace(/[^\d,.]/g, '') })} />
                </div>
              </div>
              {editar.item._tipo !== 'prospeccao' && (
                <div className="form-group">
                  <label>{editar.item._tipo === 'reembolso' ? 'Descrição *' : 'Detalhe'}</label>
                  <input className="form-control" value={editar.descricao} onChange={e => setEditar({ ...editar, descricao: e.target.value })} />
                </div>
              )}
              <div className="form-row">
                <div className="form-group">
                  <label>Status</label>
                  <select className="form-control" value={editar.status} onChange={e => setEditar({ ...editar, status: e.target.value })}>
                    {(editar.item._tipo === 'reembolso' ? ['Pendente', 'Devolvido', 'Pago', 'Cancelado'] : editar.item._tipo === 'comissao' ? ['Pendente', 'Pago', 'Cancelado'] : ['Pendente', 'Pago']).map(s => <option key={s}>{s}</option>)}
                  </select>
                </div>
                {editar.status === 'Pago' && editar.item._tipo !== 'prospeccao' && (
                  <div className="form-group">
                    <label>Data de pagamento *</label>
                    <input type="date" className="form-control" value={editar.data_pagamento} onChange={e => setEditar({ ...editar, data_pagamento: e.target.value })} />
                  </div>
                )}
              </div>
              <div className="form-group">
                <label>Observação</label>
                <textarea className="form-control" rows={2} value={editar.observacao} onChange={e => setEditar({ ...editar, observacao: e.target.value })} />
              </div>
            </div>
            <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
              <button className="btn btn-secondary pcx-perigo" onClick={excluirEditar} disabled={editarSalvando}>Excluir</button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-secondary" onClick={() => setEditar(null)}>Cancelar</button>
                <button className="btn btn-primary" onClick={salvarEditar} disabled={editarSalvando}>{editarSalvando ? 'Salvando…' : 'Salvar'}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal — Avaliar */}
      {avaliarModal && (
        <div className="modal-overlay active" onClick={() => setAvaliarModal(null)}>
          <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <h2>{avaliarModo === 'devolver' ? 'Devolver reembolso' : `Marcar ${avaliarModal._tipo === 'prospeccao' ? 'comissão' : 'reembolso'} como pago`}</h2>
              <button className="close-modal" onClick={() => setAvaliarModal(null)}>×</button>
            </div>
            <div className="modal-body">
              <div style={{ marginBottom: '20px', padding: '12px', background: 'var(--bg-dark)', borderRadius: '6px', fontSize: '13px' }}>
                <div style={{ fontWeight: 600, marginBottom: '4px' }}>{avaliarModal.usuario_nome}</div>
                <div style={{ marginBottom: '4px' }}>{avaliarModal.descricao}</div>
                <div style={{ fontWeight: 700, color: 'var(--secondary)' }}>{fmt(avaliarModal.valor)}</div>
                {avaliarModal.observacao && (
                  <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--text-muted)' }}>Obs: {avaliarModal.observacao}</div>
                )}
                {avaliarModal.documento_url && (
                  <a href={avaliarModal.documento_url} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontSize: '12px', display: 'inline-block', marginTop: '6px' }}>
                    Ver comprovante →
                  </a>
                )}
              </div>

              {avaliarModo === 'devolver' && avaliarModal._tipo !== 'prospeccao' && (
                <>
                  <div style={{ border: '1px solid rgba(239,68,68,0.25)', borderRadius: '8px', padding: '16px', marginBottom: '12px' }}>
                    <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '10px', color: '#dc2626' }}>Devolver para revisão</div>
                    <div className="form-group" style={{ marginBottom: '10px' }}>
                      <textarea
                        className="form-control"
                        rows={2}
                        placeholder="Descreva o que o colaborador precisa corrigir..."
                        value={devolverObs}
                        onChange={e => setDevolverObs(e.target.value)}
                      />
                    </div>
                    <button
                      className="btn"
                      style={{ background: 'rgba(239,68,68,0.1)', color: '#dc2626', border: '1px solid rgba(239,68,68,0.3)', width: '100%' }}
                      onClick={handleDevolver}
                      disabled={avaliarSaving}
                    >
                      Devolver
                    </button>
                  </div>
                </>
              )}

              {avaliarModo === 'pagar' && <div style={{ border: '1px solid rgba(16,185,129,0.25)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '10px', color: '#059669' }}>Marcar como Pago</div>
                <div className="reemb-pag">
                  <div className="reemb-pag-tit">Pagamento já lançado?</div>
                  {!pagBusca && <div className="reemb-pag-nota">Procurando pagamentos para {avaliarModal.usuario_nome}…</div>}
                  {pagBusca && pagBusca.candidatos.length === 0 && (
                    <div className="reemb-pag-nota">Nenhum pagamento para {avaliarModal.usuario_nome} lançado depois do pedido. Quando o Pix aparecer no extrato, classifique em {CATEGORIA_DO_TIPO[avaliarModal._tipo]}.</div>
                  )}
                  {pagBusca && pagBusca.candidatos.length > 0 && (
                    <div className="reemb-pag-lista" role="radiogroup" aria-label="Pagamento já lançado">
                      {pagBusca.candidatos.map(x => (
                        <label key={x.conta.id} className={`reemb-pag-item${pagConta === x.conta.id ? ' sel' : ''}`}>
                          <input type="radio" name="reemb-pag" checked={pagConta === x.conta.id} onChange={() => { setPagConta(x.conta.id); setPagarData(x.data); }} />
                          <span>
                            <b>{fmtDate(x.data)} · {fmt(x.conta.valor_pago ?? x.conta.valor)}</b> — {x.conta.favorecido}{x.conta.descricao ? ` · ${x.conta.descricao}` : ''}
                            <span className="reemb-pag-nota"> {textoRelacao[x.relacao]}{x.ja_ligada ? ` · já ligado a: ${x.ja_ligada}` : ''}</span>
                          </span>
                        </label>
                      ))}
                      <label className={`reemb-pag-item${pagConta === '' ? ' sel' : ''}`}>
                        <input type="radio" name="reemb-pag" checked={pagConta === ''} onChange={() => setPagConta('')} />
                        <span>Nenhum destes — só marcar como pago</span>
                      </label>
                    </div>
                  )}
                  {pagConta && (
                    <label className="check-label reemb-pag-nota" style={{ marginTop: 6 }}>
                      <input type="checkbox" checked={pagCategoria} onChange={e => setPagCategoria(e.target.checked)} /> Pôr esse pagamento na categoria {CATEGORIA_DO_TIPO[avaliarModal._tipo]}
                    </label>
                  )}
                </div>
                <div className="form-group" style={{ marginBottom: '10px' }}>
                  <label style={{ fontSize: '12px' }}>Data de pagamento *</label>
                  <input type="date" className="form-control" required value={pagarData} onChange={e => setPagarData(e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: '10px' }}>
                  <label style={{ fontSize: '12px' }}>Observação (opcional)</label>
                  <textarea
                    className="form-control"
                    rows={2}
                    placeholder="Ex: Pago via TED, número do comprovante..."
                    value={pagarObs}
                    onChange={e => setPagarObs(e.target.value)}
                  />
                </div>
                <button
                  className="btn btn-primary"
                  style={{ background: '#059669', width: '100%' }}
                  onClick={handlePagar}
                  disabled={avaliarSaving}
                >
                  {avaliarSaving ? 'Salvando...' : 'Marcar como Pago'}
                </button>
              </div>}
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setAvaliarModal(null)}>Fechar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
