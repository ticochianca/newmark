"use client";

// Autorização do conector MCP "Newmark" (claude.ai e outros clientes MCP). O Administrador entra no painel e
// permite (ou nega) acesso SOMENTE LEITURA a contas a pagar, NFs a emitir e reembolsos. Ver MCP_NEWMARK.md.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

const CAMPOS = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];

export default function AutorizarConector() {
  const [estado, setEstado] = useState({ fase: 'carregando' }); // carregando | erro | decidir | enviando
  const [params, setParams] = useState(null);

  useEffect(() => {
    (async () => {
      const sp = new URLSearchParams(window.location.search);
      const p = Object.fromEntries(CAMPOS.filter(k => sp.get(k)).map(k => [k, sp.get(k)]));
      setParams(p);
      const res = await fetch('/api/oauth/authorize?' + new URLSearchParams(p));
      const j = await res.json().catch(() => ({}));
      if (j.redirect) { window.location.replace(j.redirect); return; }
      if (!j.ok) { setEstado({ fase: 'erro', msg: j.erro || 'pedido de autorização inválido' }); return; }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.replace('/login?next=' + encodeURIComponent('/oauth/authorize?' + sp.toString())); return; }
      setEstado({ fase: 'decidir', cliente: j.client_name, email: session.user.email, token: session.access_token });
    })();
  }, []);

  const decidir = async (decisao) => {
    const token = estado.token;
    setEstado(e => ({ ...e, fase: 'enviando' }));
    const res = await fetch('/api/oauth/authorize', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...params, decisao }),
    });
    const j = await res.json().catch(() => ({}));
    if (j.redirect) { window.location.replace(j.redirect); return; }
    setEstado({ fase: 'erro', msg: j.erro || 'não foi possível concluir' });
  };

  const trocarConta = async () => {
    await supabase.auth.signOut();
    window.location.replace('/login?next=' + encodeURIComponent('/oauth/authorize?' + new URLSearchParams(params)));
  };

  return (
    <div id="login-screen">
      <div className="login-box" style={{ textAlign: 'left' }}>
        <img src="/logo.png" alt="Newmark" className="brand-logo" />
        {estado.fase === 'carregando' && <p>Conferindo o pedido…</p>}
        {estado.fase === 'erro' && (
          <>
            <h2 style={{ fontSize: '18px', marginBottom: '8px' }}>Não foi possível autorizar</h2>
            <p style={{ color: 'var(--danger)' }}>{estado.msg}</p>
          </>
        )}
        {(estado.fase === 'decidir' || estado.fase === 'enviando') && (
          <>
            <h2 style={{ fontSize: '18px', marginBottom: '8px' }}>Conectar “{estado.cliente}” à Newmark</h2>
            <p style={{ marginBottom: '12px' }}>Esse aplicativo poderá <strong>somente ler</strong>, em seu nome:</p>
            <ul style={{ margin: '0 0 12px 18px', lineHeight: 1.6 }}>
              <li>contas a pagar em aberto;</li>
              <li>NFs ainda não emitidas;</li>
              <li>reembolsos pendentes.</li>
            </ul>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '16px' }}>
              Ele não pode criar, alterar, aprovar nem pagar nada. Você está entrando como <strong>{estado.email}</strong>{' '}
              (<button type="button" onClick={trocarConta} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--primary)', cursor: 'pointer', textDecoration: 'underline', font: 'inherit' }}>trocar</button>).
            </p>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" className="btn btn-primary" style={{ flex: 1 }} disabled={estado.fase === 'enviando'} onClick={() => decidir('permitir')}>Permitir</button>
              <button type="button" className="btn btn-secondary" style={{ flex: 1 }} disabled={estado.fase === 'enviando'} onClick={() => decidir('negar')}>Negar</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
