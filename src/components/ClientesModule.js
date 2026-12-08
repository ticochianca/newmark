"use client";

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiFetch';
import { IconeLapis, IconeMais } from '@/components/Icones';

export default function ClientesModule() {
  const [clientes, setClientes] = useState([]);
  const [busca, setBusca] = useState('');
  const [filtroStatus, setFiltroStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingClienteId, setEditingClienteId] = useState(null);

  // Full form state
  const [apelido, setApelido] = useState('');
  const [endereco, setEndereco] = useState('');
  const [numeroEndereco, setNumeroEndereco] = useState('');
  const [complementoEndereco, setComplementoEndereco] = useState('');
  const [bairro, setBairro] = useState('');
  const [cidade, setCidade] = useState('');
  const [estado, setEstado] = useState('');
  const [cep, setCep] = useState('');
  const [telefone, setTelefone] = useState('');
  const [nome, setNome] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [emailsCobranca, setEmailsCobranca] = useState(['']);
  const [status, setStatus] = useState('Prospect');
  const [observacoes, setObservacoes] = useState('');
  const [propostaFile, setPropostaFile] = useState(null);
  const [propostaUrlAtual, setPropostaUrlAtual] = useState('');
  const [uploadingProposta, setUploadingProposta] = useState(false);

  // Quick prospect modal state
  const [prospectModal, setProspectModal] = useState(false);
  // Preenchimento automático (Receita / NF / cartão CNPJ)
  const [autoPreenchendo, setAutoPreenchendo] = useState(false);
  const [autoMsg, setAutoMsg] = useState(null); // { tipo: 'ok' | 'erro', texto }
  const [prospectApelido, setProspectApelido] = useState('');
  const [prospectFile, setProspectFile] = useState(null);
  const [prospectSaving, setProspectSaving] = useState(false);

  const fetchClientes = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('clientes')
      .select('*')
      .order('nome', { ascending: true });
    if (error) console.error('Erro ao buscar clientes:', error);
    else setClientes(data);
    setLoading(false);
  };

  useEffect(() => { fetchClientes(); }, []);

  // ─── Prospect rápido ──────────────────────────────────────────────────────

  const openProspectModal = () => {
    setProspectApelido('');
    setProspectFile(null);
    setProspectModal(true);
  };

  const handleSaveProspect = async (e) => {
    e.preventDefault();
    if (!prospectApelido.trim()) return;
    setProspectSaving(true);

    const { data: inserted, error: insertError } = await supabase
      .from('clientes')
      .insert([{ apelido: prospectApelido.trim(), nome: prospectApelido.trim(), status: 'Prospect', cnpj: '' }])
      .select('id')
      .single();

    if (insertError) { alert('Erro ao salvar: ' + insertError.message); setProspectSaving(false); return; }

    if (prospectFile) {
      const fd = new FormData();
      fd.append('file', prospectFile);
      fd.append('clienteId', inserted.id);
      const res = await apiFetch('/api/clientes/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (json.error) { alert('Erro no upload: ' + json.error); setProspectSaving(false); return; }
      await supabase.from('clientes').update({ proposta_url: json.url }).eq('id', inserted.id);
    }

    setProspectSaving(false);
    setProspectModal(false);
    fetchClientes();
  };

  // ─── Cadastro completo ────────────────────────────────────────────────────

  const openNewModal = () => {
    setApelido(''); setNome(''); setCnpj(''); setEmailsCobranca(['']);
    setStatus('Prospect'); setObservacoes('');
    setEndereco(''); setNumeroEndereco(''); setComplementoEndereco('');
    setBairro(''); setCidade(''); setEstado(''); setCep(''); setTelefone('');
    setPropostaFile(null); setPropostaUrlAtual('');
    setEditingClienteId(null);
    setAutoMsg(null);
    setIsModalOpen(true);
  };

  // Preenche o formulário com os dados da Receita; só sobrescreve campos vazios de e-mail
  const aplicarDadosReceita = (dados, emailsDoc = []) => {
    const c = dados?.cliente || {};
    if (c.nome) setNome(c.nome);
    if (c.cnpj) setCnpj(c.cnpj);
    if (!apelido && c.apelido_sugerido) setApelido(c.apelido_sugerido);
    setEndereco(c.endereco || ''); setNumeroEndereco(c.numero_endereco || ''); setComplementoEndereco(c.complemento_endereco || '');
    setBairro(c.bairro || ''); setCidade(c.cidade || ''); setEstado(c.estado || ''); setCep(c.cep || ''); setTelefone(c.telefone || '');
    const atuais = emailsCobranca.filter(e => e.trim());
    const novos = emailsDoc.filter(e => !atuais.includes(e));
    if (novos.length) setEmailsCobranca([...atuais, ...novos]);
  };

  const buscarNaReceita = async () => {
    setAutoPreenchendo(true); setAutoMsg(null);
    try {
      const res = await apiFetch('/api/clientes/receita', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cnpj }) });
      const json = await res.json();
      if (!res.ok) { setAutoMsg({ tipo: 'erro', texto: json.error }); return; }
      aplicarDadosReceita(json);
      setAutoMsg(json.existente
        ? { tipo: 'erro', texto: `Este CNPJ já está cadastrado como ${json.existente.apelido || json.existente.nome}.` }
        : { tipo: 'ok', texto: `Dados da Receita preenchidos${json.situacao && json.situacao !== 'ATIVA' ? ` (situação: ${json.situacao})` : ''}. Confira e complete o e-mail de cobrança.` });
    } finally { setAutoPreenchendo(false); }
  };

  const lerDocumento = async (file) => {
    if (!file) return;
    setAutoPreenchendo(true); setAutoMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch('/api/clientes/documento', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) { setAutoMsg({ tipo: 'erro', texto: json.error }); return; }
      if (json.receita) aplicarDadosReceita(json.receita, json.emails || []);
      else { setCnpj(json.cnpj); if (json.emails?.length) setEmailsCobranca(json.emails); }
      const origem = json.tipo === 'nf' ? 'da NF' : json.tipo === 'cartao_cnpj' ? 'do cartão CNPJ' : 'do documento';
      setAutoMsg(json.existente
        ? { tipo: 'erro', texto: `O CNPJ ${origem} já está cadastrado como ${json.existente.apelido || json.existente.nome}.` }
        : { tipo: json.receita ? 'ok' : 'erro', texto: json.receita
            ? `CNPJ ${origem} lido e dados da Receita preenchidos.${json.emails?.length ? '' : ' Complete o e-mail de cobrança.'}`
            : `Li o CNPJ ${origem}, mas a Receita não respondeu (${json.aviso}). Preencha o restante manualmente.` });
    } finally { setAutoPreenchendo(false); }
  };

  const openEditModal = (cliente) => {
    setApelido(cliente.apelido || '');
    setNome(cliente.nome);
    setCnpj(cliente.cnpj || '');
    setEmailsCobranca(cliente.email_cobranca ? cliente.email_cobranca.split(',').map(e => e.trim()) : ['']);
    setStatus(cliente.status || 'Prospect');
    setObservacoes(cliente.observacoes || '');
    setEndereco(cliente.endereco || '');
    setNumeroEndereco(cliente.numero_endereco || '');
    setComplementoEndereco(cliente.complemento_endereco || '');
    setBairro(cliente.bairro || '');
    setCidade(cliente.cidade || '');
    setEstado(cliente.estado || '');
    setCep(cliente.cep || '');
    setTelefone(cliente.telefone || '');
    setPropostaFile(null);
    setPropostaUrlAtual(cliente.proposta_url || '');
    setEditingClienteId(cliente.id);
    setIsModalOpen(true);
  };

  const handleDeleteCliente = async (id) => {
    if (!confirm('Excluir este prospect? Esta ação não pode ser desfeita.')) return;
    const { error } = await supabase.from('clientes').delete().eq('id', id);
    if (error) alert('Erro ao excluir: ' + error.message);
    else fetchClientes();
  };

  const handleEmailChange = (index, value) => {
    const newEmails = [...emailsCobranca];
    newEmails[index] = value;
    setEmailsCobranca(newEmails);
  };

  const handleSaveCliente = async (e) => {
    e.preventDefault();

    let clienteId = editingClienteId;
    if (!clienteId) {
      const { data: inserted, error: insertError } = await supabase
        .from('clientes')
        .insert([{ apelido, nome, cnpj, email_cobranca: emailsCobranca.filter(e => e.trim() !== '').join(', '), status, observacoes }])
        .select('id')
        .single();
      if (insertError) { alert('Erro ao salvar cliente: ' + insertError.message); return; }
      clienteId = inserted.id;
    }

    let propostaUrl = propostaUrlAtual;
    if (propostaFile) {
      setUploadingProposta(true);
      const fd = new FormData();
      fd.append('file', propostaFile);
      fd.append('clienteId', clienteId);
      const res = await apiFetch('/api/clientes/upload', { method: 'POST', body: fd });
      const json = await res.json();
      setUploadingProposta(false);
      if (json.error) { alert('Erro no upload da proposta: ' + json.error); return; }
      propostaUrl = json.url;
    }

    const { error } = await supabase.from('clientes').update({
      apelido, nome, cnpj,
      email_cobranca: emailsCobranca.filter(e => e.trim() !== '').join(', '),
      status, observacoes,
      proposta_url: propostaUrl || null,
      endereco: endereco || null,
      numero_endereco: numeroEndereco || null,
      complemento_endereco: complementoEndereco || null,
      bairro: bairro || null,
      cidade: cidade || null,
      estado: estado || null,
      cep: cep || null,
      telefone: telefone || null,
    }).eq('id', clienteId);

    if (error) { alert('Erro ao salvar cliente: ' + error.message); return; }
    setIsModalOpen(false);
    fetchClientes();
  };

  // ─── render ───────────────────────────────────────────────────────────────

  // Busca por apelido, razão social ou CNPJ (com ou sem pontuação), sem acento
  const semAcento = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const termo = semAcento(busca.trim());
  const termoDigitos = busca.replace(/\D/g, '');
  const clientesFiltrados = clientes.filter(c => {
    if (filtroStatus && c.status !== filtroStatus) return false;
    if (!termo) return true;
    return semAcento(c.apelido).includes(termo) || semAcento(c.nome).includes(termo) ||
      (termoDigitos.length >= 3 && (c.cnpj || '').replace(/\D/g, '').includes(termoDigitos));
  });

  return (
    <section className="content-area active">
      <div className="toolbar">
        <input type="search" className="form-control" placeholder="Buscar por nome ou CNPJ…" aria-label="Buscar clientes" value={busca} onChange={e => setBusca(e.target.value)} style={{ width: '300px' }} />
        <select className="form-control" aria-label="Filtrar por status" value={filtroStatus} onChange={e => setFiltroStatus(e.target.value)} style={{ width: '170px' }}>
          <option value="">Todos os status</option>
          <option value="Ativo">Ativos</option>
          <option value="Inativo">Inativos</option>
          <option value="Prospect">Prospects</option>
        </select>
        <span className="spacer" />
        <button className="btn btn-secondary" onClick={openProspectModal}><IconeMais />Novo prospect</button>
        <button className="btn btn-primary" onClick={openNewModal}><IconeMais />Novo cliente</button>
      </div>

      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Apelido</th>
              <th>Razão social</th>
              <th>CNPJ</th>
              <th>E-mail de cobrança</th>
              <th>Proposta</th>
              <th>Status</th>
              <th><span className="sr-only">Ações</span></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan="7" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>Carregando clientes…</td></tr>
            ) : clientes.length === 0 ? (
              <tr><td colSpan="7" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>Nenhum cliente cadastrado. Use “Novo cliente” para começar.</td></tr>
            ) : clientesFiltrados.length === 0 ? (
              <tr><td colSpan="7" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>Nenhum cliente encontrado para essa busca.</td></tr>
            ) : clientesFiltrados.map(cliente => (
              <tr key={cliente.id}>
                <td style={{ fontWeight: 800, color: 'var(--secondary)' }}>{cliente.apelido || '—'}</td>
                <td>{cliente.nome}</td>
                <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  {(() => {
                    // Exibe o CNPJ sempre pontuado (alguns cadastros têm só os dígitos)
                    const d = (cliente.cnpj || '').replace(/\D/g, '');
                    return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : (cliente.cnpj || '—');
                  })()}
                </td>
                <td className="sub-text" style={{ color: 'var(--text-main)' }}>
                  {cliente.email_cobranca
                    ? cliente.email_cobranca.split(',').map((email, idx) => <div key={idx}>{email.trim()}</div>)
                    : <span className="tag tag-warn">Sem e-mail</span>}
                </td>
                <td>
                  {cliente.proposta_url
                    ? <a className="file-link" href={cliente.proposta_url} target="_blank" rel="noopener noreferrer">Ver PDF</a>
                    : <span className="sub-text" style={{ whiteSpace: 'nowrap' }}>Sem proposta</span>}
                </td>
                <td>
                  <span className={`state ${cliente.status === 'Ativo' ? 'state-ok' : cliente.status === 'Prospect' ? 'state-wait' : 'state-todo'}`}>
                    {cliente.status}
                  </span>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <button type="button" className="icon-btn" aria-label={`Editar ${cliente.apelido || cliente.nome}`} title="Editar cliente" onClick={() => openEditModal(cliente)}>
                    <IconeLapis />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Modal Novo Prospect ───────────────────────────────────────────────── */}
      <div className={`modal-overlay ${prospectModal ? 'active' : ''}`}>
        <div className="modal" style={{ maxWidth: '420px' }}>
          <div className="modal-header">
            <h2>Novo Prospect</h2>
            <button className="close-modal" onClick={() => setProspectModal(false)}>&times;</button>
          </div>
          <div className="modal-body">
            <form id="form-prospect" onSubmit={handleSaveProspect}>
              <div className="form-group">
                <label>Apelido / Nome do cliente</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Ex: Empresa XYZ"
                  value={prospectApelido}
                  onChange={e => setProspectApelido(e.target.value)}
                  required
                  autoFocus
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  Proposta enviada
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 400 }}>PDF — opcional, pode adicionar depois</span>
                </label>
                <input
                  type="file"
                  accept=".pdf"
                  className="form-control"
                  style={{ padding: '4px', fontSize: '12px', cursor: 'pointer' }}
                  onChange={e => setProspectFile(e.target.files[0] || null)}
                />
              </div>
              <div style={{ marginTop: '14px', padding: '10px 12px', backgroundColor: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '6px', fontSize: '12px', color: '#0369a1' }}>
                O cliente será criado com status <strong>Prospect</strong>. Complete o cadastro (CNPJ, e-mail, etc.) depois em Editar.
              </div>
            </form>
          </div>
          <div className="modal-footer">
            <button className="btn btn-secondary" onClick={() => setProspectModal(false)}>Cancelar</button>
            <button type="submit" form="form-prospect" className="btn btn-primary" disabled={prospectSaving}>
              {prospectSaving ? 'Salvando...' : 'Criar Prospect'}
            </button>
          </div>
        </div>
      </div>

      {/* ── Modal Cadastro Completo ───────────────────────────────────────────── */}
      <div className={`modal-overlay ${isModalOpen ? 'active' : ''}`}>
        <div className="modal">
          <div className="modal-header">
            <h2>{editingClienteId ? 'Editar Cliente' : 'Cadastrar Novo Cliente'}</h2>
            <button className="close-modal" onClick={() => setIsModalOpen(false)}>&times;</button>
          </div>
          <div className="modal-body">
            <form id="form-cliente" onSubmit={handleSaveCliente}>
              {!editingClienteId && (
                <div style={{ border: '1px dashed var(--border-strong)', borderRadius: '8px', padding: '12px 14px', marginBottom: '18px', background: 'var(--bg-subtle)', display: 'grid', gap: '10px' }}>
                  <div style={{ fontWeight: 700, color: 'var(--secondary)' }}>Preencher automaticamente</div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <label className="btn btn-secondary" style={{ marginBottom: 0 }}>
                      Enviar NF ou cartão CNPJ (PDF)
                      <input type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} disabled={autoPreenchendo}
                        onChange={e => { lerDocumento(e.target.files[0]); e.target.value = ''; }} />
                    </label>
                    <span className="sub-text">ou digite o CNPJ abaixo e clique em “Buscar na Receita”.</span>
                  </div>
                  {autoPreenchendo && <div className="sub-text" aria-live="polite">Lendo e consultando a Receita…</div>}
                  {autoMsg && <div aria-live="polite" style={{ fontSize: '13px', fontWeight: 600, color: autoMsg.tipo === 'ok' ? 'var(--success)' : 'var(--warning)' }}>{autoMsg.texto}</div>}
                </div>
              )}
              <div className="form-group">
                <label>Apelido</label>
                <input type="text" className="form-control" placeholder="Nome curto ou fantasia" value={apelido} onChange={e => setApelido(e.target.value)} required />
              </div>
              <div className="form-group">
                <label>Razão Social</label>
                <input type="text" className="form-control" placeholder="Razão social completa" value={nome} onChange={e => setNome(e.target.value)} required />
              </div>
              <div className="form-row">
                <div className="form-group" style={{ flex: 2 }}>
                  <label htmlFor="cliente-cnpj">CNPJ</label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input id="cliente-cnpj" type="text" inputMode="numeric" className="form-control" style={{ minWidth: '170px' }} placeholder="00.000.000/0000-00" value={cnpj} onChange={e => setCnpj(e.target.value)} />
                    {!editingClienteId && (
                      <button type="button" className="btn btn-secondary" disabled={autoPreenchendo || cnpj.replace(/\D/g, '').length !== 14} onClick={buscarNaReceita}>
                        Buscar na Receita
                      </button>
                    )}
                  </div>
                </div>
                <div className="form-group">
                  <label>Status</label>
                  <select className="form-control" value={status} onChange={e => setStatus(e.target.value)} required>
                    <option value="Prospect">Prospect</option>
                    <option value="Ativo">Ativo</option>
                    <option value="Inativo">Inativo</option>
                  </select>
                </div>
              </div>
              <div className="form-group">
                <label>E-mails de Cobrança</label>
                {emailsCobranca.map((email, index) => (
                  <div key={index} style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                    <input
                      type="email"
                      className="form-control"
                      placeholder="financeiro@empresa.com"
                      value={email}
                      onChange={e => handleEmailChange(index, e.target.value)}
                    />
                    {emailsCobranca.length > 1 && (
                      <button type="button" onClick={() => setEmailsCobranca(emailsCobranca.filter((_, i) => i !== index))}
                        style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: '18px', padding: '0 8px' }}>
                        &times;
                      </button>
                    )}
                  </div>
                ))}
                <button type="button" onClick={() => setEmailsCobranca([...emailsCobranca, ''])}
                  className="action-link" style={{ background: 'none', border: 'none', padding: 0, fontSize: '12px' }}>
                  + Adicionar outro e-mail
                </button>
              </div>
              <div className="form-group" style={{ borderTop: '1px solid var(--border)', paddingTop: '16px', marginTop: '4px' }}>
                <label style={{ color: 'var(--secondary)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  Endereço
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 400 }}>preenchido automaticamente ao fazer upload da NF</span>
                </label>
              </div>
              <div className="form-row">
                <div className="form-group" style={{ flex: 3 }}>
                  <label style={{ fontSize: '12px' }}>Logradouro</label>
                  <input type="text" className="form-control" placeholder="Av. Paulista" value={endereco} onChange={e => setEndereco(e.target.value)} />
                </div>
                <div className="form-group" style={{ flex: 1 }}>
                  <label style={{ fontSize: '12px' }}>Número</label>
                  <input type="text" className="form-control" placeholder="1000" value={numeroEndereco} onChange={e => setNumeroEndereco(e.target.value)} />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label style={{ fontSize: '12px' }}>Complemento</label>
                  <input type="text" className="form-control" placeholder="Sala 301" value={complementoEndereco} onChange={e => setComplementoEndereco(e.target.value)} />
                </div>
                <div className="form-group">
                  <label style={{ fontSize: '12px' }}>Bairro</label>
                  <input type="text" className="form-control" placeholder="Bela Vista" value={bairro} onChange={e => setBairro(e.target.value)} />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group" style={{ flex: 2 }}>
                  <label style={{ fontSize: '12px' }}>Cidade</label>
                  <input type="text" className="form-control" placeholder="São Paulo" value={cidade} onChange={e => setCidade(e.target.value)} />
                </div>
                <div className="form-group" style={{ flex: 1 }}>
                  <label style={{ fontSize: '12px' }}>Estado</label>
                  <input type="text" className="form-control" placeholder="SP" maxLength={2} value={estado} onChange={e => setEstado(e.target.value.toUpperCase())} />
                </div>
                <div className="form-group" style={{ flex: 1 }}>
                  <label style={{ fontSize: '12px' }}>CEP</label>
                  <input type="text" className="form-control" placeholder="00000000" value={cep} onChange={e => setCep(e.target.value.replace(/\D/g, ''))} />
                </div>
              </div>
              <div className="form-group">
                <label style={{ fontSize: '12px' }}>Telefone</label>
                <input type="text" className="form-control" placeholder="(11) 99999-9999" value={telefone} onChange={e => setTelefone(e.target.value)} />
              </div>
              <div className="form-group">
                <label>Observações</label>
                <textarea className="form-control" rows="3" value={observacoes} onChange={e => setObservacoes(e.target.value)} />
              </div>
              <div className="form-group" style={{ borderTop: '1px solid var(--border)', paddingTop: '16px', marginTop: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--secondary)', fontWeight: 700 }}>
                  Proposta / Contrato enviado
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 400 }}>PDF</span>
                </label>
                {propostaUrlAtual && (
                  <div style={{ marginBottom: '8px' }}>
                    <a href={propostaUrlAtual} target="_blank" rel="noopener noreferrer"
                      style={{ fontSize: '12px', color: 'var(--secondary)', textDecoration: 'underline' }}>
                      → Ver proposta atual
                    </a>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginLeft: '8px' }}>(novo upload substituirá)</span>
                  </div>
                )}
                <input
                  type="file"
                  accept=".pdf"
                  className="form-control"
                  style={{ padding: '4px', fontSize: '12px', cursor: 'pointer' }}
                  onChange={e => setPropostaFile(e.target.files[0] || null)}
                />
                {uploadingProposta && <span style={{ fontSize: '12px', color: 'var(--secondary)', marginTop: '4px', display: 'block' }}>Enviando PDF...</span>}
              </div>
            </form>
          </div>
          <div className="modal-footer">
            {editingClienteId && status === 'Prospect' && (
              <button type="button" className="btn btn-secondary" style={{ color: '#ef4444', marginRight: 'auto' }}
                onClick={() => { if (confirm('Excluir este prospect? Esta ação não pode ser desfeita.')) { handleDeleteCliente(editingClienteId); setIsModalOpen(false); } }}>
                Excluir Prospect
              </button>
            )}
            <button className="btn btn-secondary" onClick={() => setIsModalOpen(false)}>Cancelar</button>
            <button type="submit" form="form-cliente" className="btn btn-primary">Salvar Cliente</button>
          </div>
        </div>
      </div>
    </section>
  );
}
