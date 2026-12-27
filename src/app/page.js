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
import DreModule from '@/components/DreModule';
import RegistrosModule from '@/components/RegistrosModule';
import { registroDoLink, rotaLogin } from '@/lib/linkDireto.mjs';
import FluxoCaixaModule from '@/components/FluxoCaixaModule';
import InvestimentosModule from '@/components/InvestimentosModule';
import AnaliseRecebimentosModule from '@/components/AnaliseRecebimentosModule';
import ContasPagarModule from '@/components/ContasPagarModule';
import { nivelPainel, ABAS_ADMIN } from '@/lib/permissoes.mjs';

// Nome exibido no topo de cada tela (a chave interna da aba não tem acentos)
const TITULOS_ABA = {
  dashboard: 'Dashboard', clientes: 'Clientes', contratos: 'Contratos', parcelas: 'Parcelas',
  alocacoes: 'Alocações', emissoes: 'Emissões', extrato: 'Extrato', contas_pagar: 'Contas a pagar', dre: 'DRE', fluxo: 'Fluxo de caixa', investimentos: 'Investimentos', recebimentos: 'Recebimentos', agenda: 'Agenda', registros: 'Registros',
  site: 'Site', usuarios: 'Usuários', reembolsos: 'Reembolsos',
};

export default function Home() {
  const [session, setSession] = useState(null);
  const [currentProfile, setCurrentProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [registroLink, setRegistroLink] = useState(null); // ata ou política aberta por link direto
  const [menuAberto, setMenuAberto] = useState(false); // menu lateral no celular
  const router = useRouter();

  const [reembolsosBadge, setReembolsosBadge] = useState(0);

  const fetchReembolsosBadge = async () => {
    const [{ count: c1 }, { count: c2 }, { count: c3 }] = await Promise.all([
      supabase.from('reembolsos').select('*', { count: 'exact', head: true }).eq('status', 'Pendente'),
      supabase.from('contratos').select('*', { count: 'exact', head: true }).eq('tem_prospeccao', true).eq('prospeccao_status', 'Pendente'),
      supabase.from('prospeccao_comissoes').select('*', { count: 'exact', head: true }).eq('status', 'Pendente'),
    ]);
    setReembolsosBadge((c1 || 0) + (c2 || 0) + (c3 || 0));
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

  // Outras telas (ex.: pendências do Inter em Emissões) pedem para abrir um novo contrato já com o cliente
  useEffect(() => {
    const abrirNovoContrato = (e) => {
      setActiveTab('contratos');
      setTimeout(() => window.dispatchEvent(new CustomEvent('global:novoContrato', { detail: e.detail })), 150);
    };
    window.addEventListener('global:novoContratoCliente', abrirNovoContrato);
    return () => window.removeEventListener('global:novoContratoCliente', abrirNovoContrato);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session) {
        router.push(rotaLogin(window.location.search));
      } else {
        setSession(session);
        const { data: profile } = await supabase.from('profiles').select('*').eq('id', session.user.id).single();
        setCurrentProfile(profile);
        // Link direto para uma tela (ex.: ?aba=contas_pagar, usado pelos links do conector MCP)
        const aba = new URLSearchParams(window.location.search).get('aba');
        if (['contas_pagar', 'dre', 'fluxo', 'investimentos', 'recebimentos', 'emissoes', 'reembolsos', 'extrato', 'parcelas', 'contratos', 'clientes', 'registros'].includes(aba)) setActiveTab(aba);
        const registro = registroDoLink(window.location.search); // ?ata= ou ?politica= (mandado pelo Teco ou copiado da tela)
        if (registro) { setRegistroLink(registro); setActiveTab('registros'); }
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
        router.push(rotaLogin(window.location.search));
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
  // Níveis e padrões em src/lib/permissoes.mjs (tela Usuários); o banco aplica os mesmos (migration_permissoes.sql)
  const perm = (mod) => nivelPainel(currentProfile, mod);
  const canSee = (mod) => perm(mod) !== 'sem_acesso';
  const abaLiberada = ABAS_ADMIN.includes(activeTab) ? isAdmin : canSee(activeTab);

  if (loading) {
    return <div style={{display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center'}}>Carregando plataforma...</div>;
  }

  return (
    <div className="app-container">
      {/* Sidebar */}
      {menuAberto && <div className="menu-backdrop" onClick={() => setMenuAberto(false)} aria-hidden="true" />}
      <aside className={`sidebar ${menuAberto ? 'open' : ''}`}>
        <img src="/logo.png" alt="Newmark" className="brand-logo" width="124" height="25" />
        
        <nav id="menu-portal" className="nav-links" aria-label="Menu do portal" onClick={e => { if (e.target.closest('.nav-item')) setMenuAberto(false); }}>
          {canSee('dashboard')  && <button type="button" className={`nav-item ${activeTab === 'dashboard'  ? 'active' : ''}`} aria-current={activeTab === 'dashboard' ? 'page' : undefined} onClick={() => setActiveTab('dashboard')}>Dashboard</button>}
          {canSee('clientes')   && <button type="button" className={`nav-item ${activeTab === 'clientes'   ? 'active' : ''}`} aria-current={activeTab === 'clientes' ? 'page' : undefined} onClick={() => setActiveTab('clientes')}>Clientes</button>}
          {canSee('contratos')  && <button type="button" className={`nav-item ${activeTab === 'contratos'  ? 'active' : ''}`} aria-current={activeTab === 'contratos' ? 'page' : undefined} onClick={() => setActiveTab('contratos')}>Contratos</button>}
          {canSee('parcelas')   && <button type="button" className={`nav-item ${activeTab === 'parcelas'   ? 'active' : ''}`} aria-current={activeTab === 'parcelas' ? 'page' : undefined} onClick={() => setActiveTab('parcelas')}>Parcelas</button>}
          {canSee('alocacoes')  && <button type="button" className={`nav-item ${activeTab === 'alocacoes'  ? 'active' : ''}`} aria-current={activeTab === 'alocacoes' ? 'page' : undefined} onClick={() => setActiveTab('alocacoes')}>Alocações</button>}
          {canSee('emissoes')   && <button type="button" className={`nav-item ${activeTab === 'emissoes'   ? 'active' : ''}`} aria-current={activeTab === 'emissoes' ? 'page' : undefined} onClick={() => setActiveTab('emissoes')}>Emissões</button>}
          {canSee('extrato') && <button type="button" className={`nav-item ${activeTab === 'extrato'    ? 'active' : ''}`} aria-current={activeTab === 'extrato' ? 'page' : undefined} onClick={() => setActiveTab('extrato')}>Extrato</button>}
          {canSee('contas_pagar') && <button type="button" className={`nav-item ${activeTab === 'contas_pagar' ? 'active' : ''}`} aria-current={activeTab === 'contas_pagar' ? 'page' : undefined} onClick={() => setActiveTab('contas_pagar')}>Contas a pagar</button>}
          {canSee('dre') && <button type="button" className={`nav-item ${activeTab === 'dre' ? 'active' : ''}`} aria-current={activeTab === 'dre' ? 'page' : undefined} onClick={() => setActiveTab('dre')}>DRE</button>}
          {canSee('recebimentos') && <button type="button" className={`nav-item ${activeTab === 'recebimentos' ? 'active' : ''}`} aria-current={activeTab === 'recebimentos' ? 'page' : undefined} onClick={() => setActiveTab('recebimentos')}>Recebimentos</button>}
          {canSee('fluxo') && <button type="button" className={`nav-item ${activeTab === 'fluxo' ? 'active' : ''}`} aria-current={activeTab === 'fluxo' ? 'page' : undefined} onClick={() => setActiveTab('fluxo')}>Fluxo de caixa</button>}
          {canSee('investimentos') && <button type="button" className={`nav-item ${activeTab === 'investimentos' ? 'active' : ''}`} aria-current={activeTab === 'investimentos' ? 'page' : undefined} onClick={() => setActiveTab('investimentos')}>Investimentos</button>}
          {canSee('agenda')     && <button type="button" className={`nav-item ${activeTab === 'agenda'     ? 'active' : ''}`} aria-current={activeTab === 'agenda' ? 'page' : undefined} onClick={() => setActiveTab('agenda')}>Agenda</button>}
          {canSee('registros') && <button type="button" className={`nav-item ${activeTab === 'registros' ? 'active' : ''}`} aria-current={activeTab === 'registros' ? 'page' : undefined} onClick={() => setActiveTab('registros')}>Registros</button>}
          {canSee('site')       && (
            <button type="button" className={`nav-item ${activeTab === 'site' ? 'active' : ''}`}
              aria-current={activeTab === 'site' ? 'page' : undefined}
              onClick={() => setActiveTab('site')}
              style={{ justifyContent: 'space-between' }}>
              Site
              {siteContatosBadge > 0 && (
                <span aria-label="Novos contatos do site" style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--danger)', display: 'inline-block' }} />
              )}
            </button>
          )}
          {isAdmin              && <button type="button" className={`nav-item ${activeTab === 'usuarios'   ? 'active' : ''}`} aria-current={activeTab === 'usuarios' ? 'page' : undefined} onClick={() => setActiveTab('usuarios')}>Usuários</button>}
          {canSee('reembolsos') && (
            <button type="button" className={`nav-item ${activeTab === 'reembolsos' ? 'active' : ''}`}
              aria-current={activeTab === 'reembolsos' ? 'page' : undefined}
              onClick={() => { setActiveTab('reembolsos'); fetchReembolsosBadge(); }}
              style={{ justifyContent: 'space-between' }}>
              Reembolsos
              {reembolsosBadge > 0 && (
                <span aria-label={`${reembolsosBadge} reembolsos pendentes`} style={{ color: 'var(--danger)', fontSize: '12px', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                  {reembolsosBadge}
                </span>
              )}
            </button>
          )}
        </nav>

        <div className="user-profile" style={{ cursor: 'pointer' }} onClick={openContaModal} title="Minha conta"
          role="button" tabIndex={0} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openContaModal(); } }}>
          <div className="avatar">{(currentProfile?.nome || 'U').charAt(0).toUpperCase()}</div>
          <div className="user-info" style={{flex: 1}}>
            <span className="user-name">{currentProfile?.nome || 'Usuário'}</span>
            <span className="user-role">{session?.user?.email}</span>
          </div>
          <button className="btn btn-secondary" style={{padding: '4px 8px'}} onClick={e => { e.stopPropagation(); handleLogout(); }}>Sair</button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-content">
        <header className="header">
          <button type="button" className="menu-btn" aria-label="Abrir menu" aria-controls="menu-portal" aria-expanded={menuAberto} onClick={() => setMenuAberto(true)}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
          <h1 id="header-title">{TITULOS_ABA[activeTab] || activeTab}</h1>
          <div className="header-actions">
            {['dashboard', 'clientes', 'contratos'].includes(activeTab) && <button 
              className="btn btn-primary" 
              style={{ padding: '6px 12px', fontSize: '13px' }}
              onClick={() => {
                setActiveTab('contratos');
                setTimeout(() => window.dispatchEvent(new CustomEvent('global:novoContrato')), 100);
              }}
            >
              + <span className="lbl-longo">Novo </span>Contrato
            </button>}
            {['dashboard', 'parcelas', 'emissoes'].includes(activeTab) && <button 
              className="btn btn-primary" 
              style={{ padding: '6px 12px', fontSize: '13px' }}
              onClick={() => {
                setActiveTab('emissoes');
                setTimeout(() => window.dispatchEvent(new CustomEvent('global:novaEmissao')), 100);
              }}
            >
              + Emitir<span className="lbl-longo"> Nota/Boleto</span>
            </button>}
          </div>
        </header>

        {activeTab === 'dashboard'  && abaLiberada && <DashboardModule  permissao={perm('dashboard')}  userId={currentProfile?.id} />}
        {activeTab === 'clientes'   && abaLiberada && <ClientesModule   permissao={perm('clientes')}   userId={currentProfile?.id} />}
        {activeTab === 'contratos'  && abaLiberada && <ContratosModule  permissao={perm('contratos')}  userId={currentProfile?.id} />}
        {activeTab === 'parcelas'   && abaLiberada && <ParcelasModule   permissao={perm('parcelas')}   userId={currentProfile?.id} />}
        {activeTab === 'alocacoes'  && abaLiberada && <AlocacoesModule  permissao={perm('alocacoes')}  userId={currentProfile?.id} />}
        {activeTab === 'emissoes'   && abaLiberada && <EmissoesModule   permissao={perm('emissoes')}   userId={currentProfile?.id} />}
        {activeTab === 'extrato'    && abaLiberada && <ExtratoModule permissao={perm('extrato')} admin={isAdmin} />}
        {activeTab === 'contas_pagar' && abaLiberada && <ContasPagarModule permissao={perm('contas_pagar')} admin={isAdmin} />}
        {activeTab === 'dre'        && abaLiberada && <DreModule podeEditar={perm('contas_pagar') === 'alterar'} />}
        {activeTab === 'recebimentos' && abaLiberada && <AnaliseRecebimentosModule />}
        {activeTab === 'fluxo'      && abaLiberada && <FluxoCaixaModule />}
        {activeTab === 'investimentos' && abaLiberada && <InvestimentosModule permissao={perm('investimentos')} />}
        {activeTab === 'agenda'     && abaLiberada && <AgendaModule     permissao={perm('agenda')}     userId={currentProfile?.id} />}
        {activeTab === 'registros'  && abaLiberada && <RegistrosModule permissao={perm('registros')} admin={isAdmin} inicial={registroLink || undefined} />}
        {currentProfile && !abaLiberada && <div className="content-area active"><div className="dre-vazio">Você não tem acesso a {TITULOS_ABA[activeTab]}. Fale com o administrador.</div></div>}
        {activeTab === 'site'       && abaLiberada && <SiteModule       permissao={perm('site')} />}
        {activeTab === 'usuarios'   && abaLiberada && <UsuariosModule   />}
        {activeTab === 'reembolsos' && abaLiberada && <ReembolsosModule permissao={perm('reembolsos')} userId={currentProfile?.id} />}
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
