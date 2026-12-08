'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { IconeRecarregar } from '@/components/Icones';

// Extrato da conta no Banco Inter (entradas e saídas), do mais novo para o mais antigo.
// Entradas mostram como foram tratadas pela conciliação (cliente / serviço / NF / competência) ou se estão pendentes.

const fmtValor = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtData = (d) => (d ? new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '-');
const fmtCompetencia = (ym) => {
  if (!ym) return '';
  const d = new Date(ym + '-01T12:00:00');
  const mes = d.toLocaleString('pt-BR', { month: 'long', timeZone: 'UTC' });
  return `${mes}/${ym.slice(0, 4)}`;
};

const hojeISO = () => new Date().toISOString().slice(0, 10);
const inicioMes = (deslocamento = 0) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + deslocamento);
  return d.toISOString().slice(0, 10);
};
const fimMes = (deslocamento = 0) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + deslocamento + 1);
  d.setDate(0);
  return d.toISOString().slice(0, 10);
};

const STATUS_VISUAL = {
  vinculado:        { label: 'Conciliado',        bg: 'var(--success-bg)', color: 'var(--success)' },
  pendente:         { label: 'Pendente',          bg: 'var(--warning-bg)', color: 'var(--warning)' },
  nao_sincronizado: { label: 'Não conciliado',    bg: 'var(--warning-bg)', color: 'var(--warning)' },
  nao_cliente:      { label: 'Não é cliente',     bg: 'var(--navy-soft)',  color: 'var(--text-muted)' },
  ignorado:         { label: 'Ignorado',          bg: 'var(--navy-soft)',  color: 'var(--text-muted)' },
  nao_conciliado:   { label: 'Outra entrada',     bg: 'var(--navy-soft)',  color: 'var(--text-muted)' },
};

export default function ExtratoModule() {
  const [filtro, setFiltro] = useState('tudo'); // 'tudo' | 'entradas' | 'saidas'
  const [de, setDe] = useState(inicioMes());
  const [ate, setAte] = useState(hojeISO());
  const [dados, setDados] = useState(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState(null);

  const carregar = async (periodoDe, periodoAte) => {
    setLoading(true);
    setErro(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const qs = new URLSearchParams({ de: periodoDe, ate: periodoAte });
      const res = await fetch(`/api/inter/extrato?${qs}`, { headers: { Authorization: `Bearer ${session?.access_token || ''}` } });
      const json = await res.json();
      if (!res.ok) { setErro(json.error || `Erro ${res.status}`); setDados(null); }
      else setDados(json);
    } catch (e) {
      setErro(e.message);
    }
    setLoading(false);
  };

  useEffect(() => {
    carregar(de, ate);
  }, [de, ate]);

  const aplicarPeriodo = (novoDe, novoAte) => { setDe(novoDe); setAte(novoAte); };

  const itens = (dados?.itens || []).filter(i =>
    filtro === 'tudo' || (filtro === 'entradas' ? i.tipo === 'entrada' : i.tipo === 'saida'));

  const botaoFiltro = (valor, label, raio) => (
    <button
      className={`btn ${filtro === valor ? 'btn-primary' : 'btn-secondary'}`}
      style={{ borderRadius: raio, padding: '6px 14px', fontSize: '14px', borderRight: valor !== 'saidas' ? 'none' : undefined }}
      onClick={() => setFiltro(valor)}
    >
      {label}
    </button>
  );

  return (
    <section className="content-area active">
      <div style={{ display: 'flex', gap: '12px', marginBottom: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
        <h2 style={{ marginRight: '8px', color: 'var(--secondary)', fontSize: '18px' }}>Extrato Inter</h2>
        <div style={{ display: 'flex' }}>
          {botaoFiltro('tudo', 'Tudo', '6px 0 0 6px')}
          {botaoFiltro('entradas', 'Entradas', '0')}
          {botaoFiltro('saidas', 'Saídas', '0 6px 6px 0')}
        </div>

        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginLeft: 'auto', flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={() => aplicarPeriodo(inicioMes(), hojeISO())}>Este mês</button>
          <button className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={() => aplicarPeriodo(inicioMes(-1), fimMes(-1))}>Mês passado</button>
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center', backgroundColor: '#f1f5f9', padding: '4px 8px', borderRadius: '6px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b' }}>De:</span>
            <input type="date" className="form-control" style={{ width: '130px', padding: '2px 4px', fontSize: '12px' }} value={de} max={ate} onChange={e => e.target.value && setDe(e.target.value)} />
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b' }}>Até:</span>
            <input type="date" className="form-control" style={{ width: '130px', padding: '2px 4px', fontSize: '12px' }} value={ate} min={de} onChange={e => e.target.value && setAte(e.target.value)} />
          </div>
          <button className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={() => carregar(de, ate)} title="Recarregar do Inter" aria-label="Recarregar extrato do Inter"><IconeRecarregar /></button>
        </div>
      </div>

      {erro && (
        <div style={{ padding: '12px 16px', marginBottom: '16px', borderRadius: '8px', backgroundColor: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', fontSize: '13px' }}>
          {erro}
        </div>
      )}

      {dados && (
        <>
          <div style={{ display: 'flex', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' }}>
            <div className="table-container" style={{ padding: '10px 16px', flex: 1, minWidth: '180px' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>ENTRADAS</div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#047857' }}>R$ {fmtValor(dados.total_entradas)}</div>
            </div>
            <div className="table-container" style={{ padding: '10px 16px', flex: 1, minWidth: '180px' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>SAÍDAS</div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#b91c1c' }}>R$ {fmtValor(dados.total_saidas)}</div>
            </div>
            <div className="table-container" style={{ padding: '10px 16px', flex: 1, minWidth: '180px' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>RESULTADO DO PERÍODO</div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: dados.total_entradas - dados.total_saidas >= 0 ? '#047857' : '#b91c1c' }}>
                R$ {fmtValor(dados.total_entradas - dados.total_saidas)}
              </div>
            </div>
          </div>

          {dados.pendentes > 0 && (
            <div style={{ padding: '10px 16px', marginBottom: '16px', borderRadius: '8px', backgroundColor: '#fffbeb', color: '#92400e', border: '1px solid #fcd34d', fontSize: '13px', fontWeight: 600 }}>
              {dados.pendentes} {dados.pendentes === 1 ? 'entrada pendente' : 'entradas pendentes'} de tratamento neste período.
              <span style={{ fontWeight: 400 }}> Trate em Emissões → Pendências do Inter (ou rode “Sincronizar com Inter” se estiver como não conciliada).</span>
            </div>
          )}
        </>
      )}

      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th style={{ width: '90px' }}>Data</th>
              <th>Descrição</th>
              <th>Tratamento</th>
              <th style={{ textAlign: 'right', width: '140px' }}>Valor</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan="4" style={{ textAlign: 'center', padding: '40px' }}>Carregando extrato do Inter...</td></tr>
            ) : itens.length === 0 ? (
              <tr><td colSpan="4" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>Nenhuma movimentação no período.</td></tr>
            ) : itens.map(i => {
              const st = i.tratamento ? STATUS_VISUAL[i.tratamento.status] : null;
              const parc = i.tratamento?.parcela;
              const pendente = ['pendente', 'nao_sincronizado'].includes(i.tratamento?.status);
              return (
                <tr key={i.id} style={{ backgroundColor: pendente ? '#fffbeb' : undefined }}>
                  <td style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>{fmtData(i.data)}</td>
                  <td>
                    <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--secondary)' }}>{i.contraparte || i.titulo}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {i.titulo}{i.descricao && i.descricao !== i.titulo ? ` · ${i.descricao}` : ''}
                    </div>
                  </td>
                  <td style={{ fontSize: '12px' }}>
                    {i.tipo === 'saida' ? (
                      <span style={{ color: 'var(--text-muted)' }}>—</span>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        {st && (
                          <span style={{ alignSelf: 'flex-start', fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', backgroundColor: st.bg, color: st.color }}>
                            {st.label}
                          </span>
                        )}
                        {parc ? (
                          <span>
                            <strong>{parc.cliente}</strong> · {parc.servico}
                            {parc.nf ? ` · NF ${parc.nf}` : ' · sem NF'}
                            {` · competência ${fmtCompetencia(parc.competencia)}`}
                          </span>
                        ) : (
                          <span style={{ color: pendente ? '#b45309' : 'var(--text-muted)' }}>{i.tratamento?.texto}</span>
                        )}
                      </div>
                    )}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap', color: i.tipo === 'entrada' ? '#047857' : '#b91c1c' }}>
                    {i.tipo === 'entrada' ? '+' : '−'} R$ {fmtValor(i.valor)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
