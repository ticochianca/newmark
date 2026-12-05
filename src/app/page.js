"use client";

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import ClientesModule from '@/components/ClientesModule';
import ContratosModule from '@/components/ContratosModule';
import ParcelasModule from '@/components/ParcelasModule';
import AlocacoesModule from '@/components/AlocacoesModule';
import DashboardModule from '@/components/DashboardModule';
import UsuariosModule from '@/components/UsuariosModule';
import EmissoesModule from '@/components/EmissoesModule';
import AgendaModule from '@/components/AgendaModule';
import ReembolsosModule from '@/components/ReembolsosModule';
import SiteModule from '@/components/SiteModule';
import ExtratoModule from '@/components/ExtratoModule';

export default function Home() {
  const [session, setSession] = useState(null);
  const [currentProfile, setCurrentProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const router = useRouter();

  const [reembolsosBadge, setReembolsosBadge] = useState(0);

  const fetchReembolsosBadge = async () => {
    const [{ count: c1 }, { count: c2 }] = await Promise.all([
      supabase.from('reembolsos').select('*', { count: 'exact', head: true }).eq('status', 'Pendente'),
      supabase.from('contratos').select('*', { count: 'exact', head: true }).eq('tem_prospeccao', true).eq('prospeccao_status', 'Pendente'),
    ]);
    setReembolsosBadge((c1 || 0) + (c2 || 0));
  };

  const [siteContatosBadge, setSiteContatosBadge] = useState(0);

  const fetchSiteContatosBadge = async () => {
    const { count } = await supabase.from('site_contatos').select('*', { count: 'exact', head: true }).eq('lida', false);
    setSiteContatosBadge(count || 0);
  };

  // Minha Conta modal
  const [contaModal, setContaModal] = useState(false);
  const [contaTab, setContaTab] = useState('senha'); // 'senha' | 'email'
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [novoEmail, setNovoEmail] = useState('');
  const [contaLoading, setContaLoading] = useState(false);
  const [contaMsg, setContaMsg] = useState(null);

  const openContaModal = () => {
    setContaModal(true);
    setContaTab('senha');
    setNovaSenha('');
    setConfirmarSenha('');
    setNovoEmail(session?.user?.email || '');
    setContaMsg(null);
  };

  const handleAlterarSenha = async (e) => {
    e.preventDefault();
    if (novaSenha !== confirmarSenha) { setContaMsg({ type: 'error', text: 'As senhas não coincidem.' }); return; }
    if (novaSenha.length < 6) { setContaMsg({ type: 'error', text: 'Mínimo de 6 caracteres.' }); return; }
    setContaLoading(true); setContaMsg(null);
    const { error } = await supabase.auth.updateUser({ password: novaSenha });
    if (error) setContaMsg({ type: 'error', text: error.message });
    else { setContaMsg({ type: 'success', text: 'Senha alterada com sucesso!' }); setNovaSenha(''); setConfirmarSenha(''); }
    setContaLoading(false);
  };

  const handleAlterarEmail = async (e) => {
    e.preventDefault();
    setContaLoading(true); setContaMsg(null);
    const { error } = await supabase.auth.updateUser({ email: novoEmail.trim() });
    if (error) setContaMsg({ type: 'error', text: error.message });
    else setContaMsg({ type: 'success', text: 'Verifique o novo e-mail para confirmar a alteração.' });
    setContaLoading(false);
  };

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session) {
        router.push('/login');
      } else {
        setSession(session);
        const { data: profile } = await supabase.from('profiles').select('*').eq('id', session.user.id).single();
        setCurrentProfile(profile);
        setLoading(false);
        fetchReembolsosBadge();
        fetchSiteContatosBadge();
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (!session) {
        router.push('/login');
      }
    });

    return () => subscription.unsubscribe();
  }, [router]);

  useEffect(() => {
    if (activeTab !== 'site') fetchSiteContatosBadge();
  }, [activeTab]);

  const handleLogout = async () => {
    await supabase.auth.signOut();
  };

  const isAdmin = currentProfile?.perfil === 'Administrador';
  const perm = (mod) => {
    if (isAdmin) return 'alterar';
    // Extrato bancário é sensível: sem permissão definida, fica fechado
    return currentProfile?.permissoes?.[mod] ?? (mod === 'extrato' ? 'sem_acesso' : 'ver_tudo');
  };
  const canSee = (mod) => perm(mod) !== 'sem_acesso';

  if (loading) {
    return <div style={{display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center'}}>Carregando plataforma...</div>;
  }

  return (
    <div className="app-container">
      {/* Sidebar */}
      <aside className="sidebar">
        <img src="/logo.png" alt="Newmark" className="brand-logo" />
        
        <div className="nav-links">
          {canSee('dashboard')  && <div className={`nav-item ${activeTab === 'dashboard'  ? 'active' : ''}`} onClick={() => setActiveTab('dashboard')}>Dashboard</div>}
          {canSee('clientes')   && <div className={`nav-item ${activeTab === 'clientes'   ? 'active' : ''}`} onClick={() => setActiveTab('clientes')}>Clientes</div>}
          {canSee('contratos')  && <div className={`nav-item ${activeTab === 'contratos'  ? 'active' : ''}`} onClick={() => setActiveTab('contratos')}>Contratos</div>}
          {canSee('parcelas')   && <div className={`nav-item ${activeTab === 'parcelas'   ? 'active' : ''}`} onClick={() => setActiveTab('parcelas')}>Parcelas</div>}
          {canSee('alocacoes')  && <div className={`nav-item ${activeTab === 'alocacoes'  ? 'active' : ''}`} onClick={() => setActiveTab('alocacoes')}>Alocações</div>}
          {canSee('emissoes')   && <div className={`nav-item ${activeTab === 'emissoes'   ? 'active' : ''}`} onClick={() => setActiveTab('emissoes')}>Emissões</div>}
          {canSee('extrato')    && <div className={`nav-item ${activeTab === 'extrato'    ? 'active' : ''}`} onClick={() => setActiveTab('extrato')}>Extrato</div>}
          {canSee('agenda')     && <div className={`nav-item ${activeTab === 'agenda'     ? 'active' : ''}`} onClick={() => setActiveTab('agenda')}>Agenda</div>}
          {canSee('site')       && (
            <div className={`nav-item ${activeTab === 'site' ? 'active' : ''}`}
              onClick={() => setActiveTab('site')}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              Site
              {siteContatosBadge > 0 && (
                <span style={{ width: '9px', height: '9px', borderRadius: '50%', backgroundColor: '#ef4444', display: 'inline-block' }} />
              )}
            </div>
          )}
          {canSee('usuarios')   && <div className={`nav-item ${activeTab === 'usuarios'   ? 'active' : ''}`} onClick={() => setActiveTab('usuarios')}>Usuários</div>}
          {canSee('reembolsos') && (
            <div className={`nav-item ${activeTab === 'reembolsos' ? 'active' : ''}`}
              onClick={() => { setActiveTab('reembolsos'); fetchReembolsosBadge(); }}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              Reembolsos
              {reembolsosBadge > 0 && (
                <span style={{ background: '#ef4444', color: '#fff', borderRadius: '50%', fontSize: '10px', fontWeight: 700, minWidth: '17px', height: '17px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}>
                  {reembolsosBadge}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="user-profile" style={{ cursor: 'pointer' }} onClick={openContaModal} title="Minha Conta">
          <div className="avatar">{(currentProfile?.nome || 'U').charAt(0).toUpperCase()}</div>
          <div className="user-info" style={{flex: 1}}>
            <span className="user-name">{currentProfile?.nome || 'Usuário'}</span>
            <span className="user-role" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{session?.user?.email}</span>
          </div>
          <button className="btn btn-secondary" style={{padding: '4px 8px'}} onClick={e => { e.stopPropagation(); handleLogout(); }}>Sair</button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-content">
        <header className="header">
          <h1 id="header-title" style={{textTransform: 'capitalize'}}>{activeTab}</h1>
          <div className="header-actions" style={{display: 'flex', gap: '12px', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center'}}>
            <button 
              className="btn btn-primary" 
              style={{ padding: '6px 12px', fontSize: '13px' }}
              onClick={() => {
                setActiveTab('contratos');
                setTimeout(() => window.dispatchEvent(new CustomEvent('global:novoContrato')), 100);
              }}
            >
              + Novo Contrato
            </button>
            <button 
              className="btn btn-primary" 
              style={{ padding: '6px 12px', fontSize: '13px' }}
              onClick={() => {
                setActiveTab('emissoes');
                setTimeout(() => window.dispatchEvent(new CustomEvent('global:novaEmissao')), 100);
              }}
            >
              + Emitir Nota/Boleto
            </button>
            <button className="btn btn-secondary">Notificações <span className="badge badge-danger" style={{marginLeft: '8px'}}>0</span></button>
          </div>
        </header>

        {activeTab === 'dashboard'  && <DashboardModule  permissao={perm('dashboard')}  userId={currentProfile?.id} />}
        {activeTab === 'clientes'   && <ClientesModule   permissao={perm('clientes')}   userId={currentProfile?.id} />}
        {activeTab === 'contratos'  && <ContratosModule  permissao={perm('contratos')}  userId={currentProfile?.id} />}
        {activeTab === 'parcelas'   && <ParcelasModule   permissao={perm('parcelas')}   userId={currentProfile?.id} />}
        {activeTab === 'alocacoes'  && <AlocacoesModule  permissao={perm('alocacoes')}  userId={currentProfile?.id} />}
        {activeTab === 'emissoes'   && <EmissoesModule   permissao={perm('emissoes')}   userId={currentProfile?.id} />}
        {activeTab === 'extrato'    && canSee('extrato') && <ExtratoModule />}
        {activeTab === 'agenda'     && <AgendaModule     permissao={perm('agenda')}     userId={currentProfile?.id} />}
        {activeTab === 'site'       && <SiteModule       permissao={perm('site')} />}
        {activeTab === 'usuarios'   && <UsuariosModule   />}
        {activeTab === 'reembolsos' && <ReembolsosModule permissao={perm('reembolsos')} userId={currentProfile?.id} />}
      </main>

      {/* ── Modal Minha Conta ──────────────────────────────────────────────── */}
      <div className={`modal-overlay ${contaModal ? 'active' : ''}`}>
        <div className="modal" style={{ maxWidth: '420px' }}>
          <div className="modal-header">
            <h2>Minha Conta</h2>
            <button className="close-modal" onClick={() => setContaModal(false)}>&times;</button>
          </div>
          <div className="modal-body">
            {/* Tabs */}
            <div style={{ display: 'flex', gap: '0', border: '1px solid var(--border)', borderRadius: '6px', overflow: 'hidden', marginBottom: '20px' }}>
              {[['senha', 'Alterar Senha'], ['email', 'Alterar E-mail']].map(([val, label]) => (
                <button key={val} onClick={() => { setContaTab(val); setContaMsg(null); }} style={{
                  flex: 1, padding: '8px', fontSize: '13px', border: 'none', cursor: 'pointer',
                  borderRight: val === 'senha' ? '1px solid var(--border)' : 'none',
                  backgroundColor: contaTab === val ? 'var(--secondary)' : 'transparent',
                  color: contaTab === val ? '#fff' : 'var(--text-main)',
                  fontWeight: contaTab === val ? 700 : 400,
                }}>
                  {label}
                </button>
              ))}
            </div>

            {contaMsg && (
              <div style={{ color: contaMsg.type === 'error' ? 'var(--danger)' : '#059669', marginBottom: '16px', fontSize: '13px', lineHeight: 1.5 }}>
                {contaMsg.text}
              </div>
            )}

            {contaTab === 'senha' && (
              <form onSubmit={handleAlterarSenha}>
                <div className="form-group">
                  <label>Nova Senha</label>
                  <input type="password" className="form-control" value={novaSenha} onChange={e => setNovaSenha(e.target.value)} required minLength={6} />
                </div>
                <div className="form-group">
                  <label>Confirmar Nova Senha</label>
                  <input type="password" className="form-control" value={confirmarSenha} onChange={e => setConfirmarSenha(e.target.value)} required minLength={6} />
                </div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={contaLoading}>
                  {contaLoading ? 'Salvando...' : 'Salvar Nova Senha'}
                </button>
              </form>
            )}

            {contaTab === 'email' && (
              <form onSubmit={handleAlterarEmail}>
                <div className="form-group">
                  <label>E-mail Atual</label>
                  <input type="email" className="form-control" value={session?.user?.email || ''} disabled style={{ opacity: 0.6 }} />
                </div>
                <div className="form-group">
                  <label>Novo E-mail</label>
                  <input type="email" className="form-control" value={novoEmail} onChange={e => setNovoEmail(e.target.value)} required />
                </div>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px', lineHeight: 1.5 }}>
                  Um link de confirmação será enviado para o novo e-mail. A alteração só é efetivada após confirmar.
                </p>
                <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={contaLoading}>
                  {contaLoading ? 'Enviando...' : 'Solicitar Alteração de E-mail'}
                </button>
              </form>
            )}
          </div>
          <div className="modal-footer">
            <button className="btn btn-secondary" onClick={() => setContaModal(false)}>Fechar</button>
          </div>
        </div>
      </div>
    </div>
  );
}
