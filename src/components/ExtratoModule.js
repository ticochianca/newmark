'use client';

import { useState, useEffect, Fragment } from 'react';
import { supabase } from '@/lib/supabase';
import { IconeRecarregar, IconeSincronizar, IconeLapis } from '@/components/Icones';
import { apiFetch } from '@/lib/apiFetch';
import { SelectCategoria, ModalCategorias, ModalPlanoContas, carregarPlanoERateios, EditorRateio, linhaRateioVazia, faltaNoRateio, lerValor } from '@/components/PlanoContasUI';
import { validarRateio, validarAbatimento, carregarAntecipacoes } from '@/lib/contasPagar.mjs';
import { filtrarExtrato, valorNoFiltro, resumoPorCategoria, ATALHOS, SEM_CATEGORIA } from '@/lib/extratoFiltros.mjs';

// Extrato da conta no Banco Inter (entradas e saídas), do mais novo para o mais antigo.
// Só Administrador. Entradas mostram como foram tratadas pela conciliação (cliente / serviço / NF / competência).
// Saídas: a conta a pagar conciliada e suas categorias; as sem conta são tratadas aqui (vincular a uma conta a pagar,
// cadastrar como paga com categoria, ou "não é conta"), sempre com observações opcionais. O plano de contas também fica aqui.
// Saídas mostram a conta a pagar conciliada e suas categorias (ou o rateio). Filtros: tipo, busca inteligente
// (texto, valor exato, faixas >5000 / <100 / 100-500), categoria/grupo e atalhos.

const fmtValor = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtData = (d) => (d ? new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '-');
const fmtDataLonga = (d) => (d ? new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : '-');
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
  devolucao:        { label: 'Pix devolvido',     bg: 'var(--navy-soft)',  color: 'var(--text-muted)' },
  credito:          { label: 'Crédito',           bg: 'var(--info-bg)',    color: 'var(--info)' },
  pago_em_dobro:    { label: 'Pago em dobro',     bg: 'var(--navy-soft)',  color: 'var(--text-muted)' },
  avulso:           { label: 'Avulso',            bg: 'var(--info-bg)',    color: 'var(--info)' },
  nao_conciliado:   { label: 'Outra entrada',     bg: 'var(--navy-soft)',  color: 'var(--text-muted)' },
  conta:            { label: 'Conta a pagar',     bg: 'var(--success-bg)', color: 'var(--success)' },
  sem_programacao:  { label: 'Sem programação',   bg: 'var(--warning-bg)', color: 'var(--warning)' },
  nao_e_conta:      { label: 'Não é conta',       bg: 'var(--navy-soft)',  color: 'var(--text-muted)' },
};

const chip = (ativo) => ({
  fontSize: '12px', padding: '4px 10px', borderRadius: '999px', cursor: 'pointer', fontWeight: 600,
  border: `1px solid ${ativo ? 'var(--primary)' : 'var(--border-color, #e2e8f0)'}`,
  background: ativo ? 'var(--primary)' : 'transparent', color: ativo ? '#fff' : 'var(--text-main)',
});

const botaoLapis = { padding: '0 4px', minWidth: 0, height: 'auto', verticalAlign: 'middle' };
const estiloObs = { color: 'var(--text-muted)', fontStyle: 'italic', whiteSpace: 'pre-wrap' };

export default function ExtratoModule({ permissao = 'ver_tudo', admin = false }) {
  const podeAlterar = permissao === 'alterar';
  const [filtro, setFiltro] = useState('tudo'); // 'tudo' | 'entradas' | 'saidas'
  const [de, setDe] = useState(inicioMes());
  const [ate, setAte] = useState(hojeISO());
  const [dados, setDados] = useState(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState(null);
  const [busca, setBusca] = useState('');
  const [categoria, setCategoria] = useState(''); // '' | SEM_CATEGORIA | 'Grupo' | 'Grupo › Nome'
  const [atalho, setAtalho] = useState('');
  const [verResumo, setVerResumo] = useState(true);

  const [plano, setPlano] = useState(null);
  const [rateios, setRateios] = useState(null);
  const [modalPlano, setModalPlano] = useState(false);
  const [modalCat, setModalCat] = useState(null); // conta
  const [tratar, setTratar] = useState(null); // { item, modo: 'vincular'|'criar'|'ignorar', conta_id, favorecido, descricao, categoria_id, dividir, obs }
  const [modalObs, setModalObs] = useState(null); // { item, texto } — observação de saída marcada como "não é conta"
  const [salvando, setSalvando] = useState(false);
  const [conciliando, setConciliando] = useState(false);
  const [aviso, setAviso] = useState(null);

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

  const carregarPlano = async () => {
    const pr = await carregarPlanoERateios();
    setPlano(pr.plano);
    setRateios(pr.rateios);
  };
  const recarregarTudo = () => { carregar(de, ate); carregarPlano(); };

  useEffect(() => {
    carregar(de, ate);
  }, [de, ate]);
  useEffect(() => { carregarPlano(); }, []);

  // Concilia agora (gera recorrências e casa o que for seguro), em vez de esperar a sincronização diária
  const conciliarAgora = async () => {
    setConciliando(true);
    setAviso(null);
    try {
      const dias = Math.min(89, Math.max(10, Math.ceil((Date.now() - Date.parse(de)) / 86400000) + 1));
      const res = await apiFetch(`/api/contas-pagar/conciliacao?dias=${dias}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'erro ao conciliar');
      setAviso(json.indisponivel ? 'Contas a pagar ainda não está ativo no banco.' : `${json.conciliadas_automaticamente || 0} saída(s) conciliada(s) automaticamente.`);
      recarregarTudo();
    } catch (e) { setAviso('Não consegui conciliar: ' + e.message); }
    setConciliando(false);
  };

  const abrirPlano = () => setModalPlano(true);

  const abrirTratar = (i) => {
    const t = i.tratamento;
    const unica = t.candidatas?.length === 1 ? t.candidatas[0] : null;
    setTratar({
      item: i, modo: t.candidatas?.length ? 'vincular' : 'criar', conta_id: unica?.id || '',
      favorecido: t.favorecido_sugerido || i.contraparte || '', descricao: '', categoria_id: t.categoria_sugerida || '', dividir: false, linhas: [], obs: unica?.observacao || '',
    });
  };
  const confirmarTratar = async () => {
    const { item, modo } = tratar;
    const base = { extrato_id: item.id, data: item.data };
    let corpo, rateio = null;
    if (modo === 'vincular') {
      if (!tratar.conta_id) return alert('Escolha a conta a pagar.');
      corpo = { ...base, acao: 'vincular', conta_id: tratar.conta_id, observacao: tratar.obs };
    } else if (modo === 'criar') {
      if (!tratar.favorecido.trim()) return alert('Informe o favorecido.');
      // Dividida: confere o rateio antes de cadastrar; uma linha só preenchida vira categoria única
      let categoria = tratar.categoria_id || undefined;
      if (tratar.dividir) {
        const preenchidas = tratar.linhas.filter(l => l.categoria_id || lerValor(l.valor) !== 0);
        if (preenchidas.length <= 1) categoria = preenchidas[0]?.categoria_id || undefined;
        else {
          const r = validarRateio(preenchidas, item.valor, plano, lerValor);
          if (!r.erros.length && r.itens.some(x => x.valor < 0)) {
            r.erros.push(...validarAbatimento({ itens: r.itens, conta: { id: null, favorecido: tratar.favorecido }, ...(await carregarAntecipacoes(supabase, plano)), plano }));
          }
          if (r.erros.length) return alert(r.erros.join('\n'));
          rateio = r.itens;
          categoria = undefined;
        }
      }
      corpo = { ...base, acao: 'criar', favorecido: tratar.favorecido, descricao: tratar.descricao, categoria_id: categoria, observacao: tratar.obs };
    } else corpo = { ...base, acao: 'ignorar', motivo: tratar.obs };
    setSalvando(true);
    const res = await apiFetch('/api/contas-pagar/conciliacao', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { setSalvando(false); return alert(json.error || 'Erro'); }
    let falhou = null;
    if (rateio && json.conta) falhou = (await supabase.from('contas_pagar_rateio').insert(rateio.map(x => ({ ...x, conta_id: json.conta.id })))).error?.message;
    setSalvando(false);
    setTratar(null);
    recarregarTudo();
    // se a divisão não gravou, a conta já existe: abre a tela de categorias para tentar de novo
    if (falhou) {
      alert('A conta foi cadastrada, mas a divisão não salvou: ' + falhou);
      setModalCat({ ...json.conta, valor: Number(json.conta.valor), valor_pago: json.conta.valor_pago != null ? Number(json.conta.valor_pago) : null });
    }
  };

  const salvarObsIgnorada = async () => {
    setSalvando(true);
    const { error } = await supabase.from('extrato_saidas_ignoradas').update({ motivo: modalObs.texto.trim() || null }).eq('extrato_id', modalObs.item.id);
    setSalvando(false);
    if (error) return alert('Erro: ' + error.message);
    setModalObs(null);
    carregar(de, ate);
  };

  const aplicarPeriodo = (novoDe, novoAte) => { setDe(novoDe); setAte(novoAte); };

  const todos = dados?.itens || [];
  const itens = filtrarExtrato(todos, { tipo: filtro, busca, categoria, atalho });
  const filtrando = !!(busca.trim() || categoria || atalho);
  const totEntradas = itens.filter(i => i.tipo === 'entrada').reduce((s, i) => s + i.valor, 0);
  const totSaidas = itens.filter(i => i.tipo === 'saida').reduce((s, i) => s + valorNoFiltro(i, categoria), 0);
  const resumo = resumoPorCategoria(filtrarExtrato(todos, { tipo: 'saidas', busca, atalho }));
  const maiorGrupo = Math.max(1, ...resumo.grupos.map(g => g.total), resumo.sem_categoria.total);
  // Opções do filtro de categoria: as que aparecem no período
  const opcoesCat = resumoPorCategoria(todos).grupos;
  const limpar = () => { setBusca(''); setCategoria(''); setAtalho(''); };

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
          <button className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={() => aplicarPeriodo(inicioMes(-2), hojeISO())}>3 meses</button>
          <button className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={() => aplicarPeriodo(inicioMes(-5), hojeISO())}>6 meses</button>
          <button className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={() => aplicarPeriodo(inicioMes(-11), hojeISO())}>12 meses</button>
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center', backgroundColor: '#f1f5f9', padding: '4px 8px', borderRadius: '6px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b' }}>De:</span>
            <input type="date" className="form-control" style={{ width: '130px', padding: '2px 4px', fontSize: '12px' }} value={de} max={ate} onChange={e => e.target.value && setDe(e.target.value)} />
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#64748b' }}>Até:</span>
            <input type="date" className="form-control" style={{ width: '130px', padding: '2px 4px', fontSize: '12px' }} value={ate} min={de} onChange={e => e.target.value && setAte(e.target.value)} />
          </div>
          <button className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={() => carregar(de, ate)} title="Recarregar do Inter" aria-label="Recarregar extrato do Inter"><IconeRecarregar /></button>
          {podeAlterar && <button className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={conciliarAgora} disabled={conciliando} title="Casa as saídas com as contas a pagar agora (também roda todo dia)"><IconeSincronizar /> {conciliando ? 'Conciliando…' : 'Conciliar agora'}</button>}
          {admin && plano && <button className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={abrirPlano}>Plano de contas</button>}
        </div>
      </div>

      {aviso && (
        <div style={{ padding: '10px 16px', marginBottom: '16px', borderRadius: '8px', backgroundColor: 'var(--navy-soft)', fontSize: '13px', display: 'flex', alignItems: 'center' }}>
          {aviso}<button type="button" className="btn btn-secondary" style={{ marginLeft: 'auto', fontSize: '11px', padding: '2px 8px' }} onClick={() => setAviso(null)}>Fechar</button>
        </div>
      )}

      {erro && (
        <div style={{ padding: '12px 16px', marginBottom: '16px', borderRadius: '8px', backgroundColor: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', fontSize: '13px' }}>
          {erro}
        </div>
      )}

      {dados && (
        <>
          <div style={{ display: 'flex', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' }}>
            {dados.saldo && (
              <div className="table-container" style={{ padding: '10px 16px', flex: 1, minWidth: '180px' }}>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>SALDO EM {fmtData(dados.saldo.data_final)}</div>
                <div style={{ fontSize: '18px', fontWeight: 700, color: dados.saldo.final < 0 ? '#b91c1c' : 'var(--secondary)' }}>R$ {fmtValor(dados.saldo.final)}</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  Início do período: R$ {fmtValor(dados.saldo.inicial)}
                  {dados.saldo.atual && dados.saldo.data_final !== hojeISO() && <> · Agora: R$ {fmtValor(dados.saldo.atual.disponivel)}</>}
                  {dados.saldo.atual?.bloqueado > 0 && <> · Bloqueado: R$ {fmtValor(dados.saldo.atual.bloqueado)}</>}
                </div>
              </div>
            )}
            <div className="table-container" style={{ padding: '10px 16px', flex: 1, minWidth: '180px' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>ENTRADAS{filtrando || filtro !== 'tudo' ? ' (FILTRO)' : ''}</div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#047857' }}>R$ {fmtValor(totEntradas)}</div>
            </div>
            <div className="table-container" style={{ padding: '10px 16px', flex: 1, minWidth: '180px' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>SAÍDAS{filtrando || filtro !== 'tudo' ? ' (FILTRO)' : ''}</div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#b91c1c' }}>R$ {fmtValor(totSaidas)}</div>
            </div>
            <div className="table-container" style={{ padding: '10px 16px', flex: 1, minWidth: '180px' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>RESULTADO DO PERÍODO</div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: totEntradas - totSaidas >= 0 ? '#047857' : '#b91c1c' }}>
                R$ {fmtValor(totEntradas - totSaidas)}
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

      {dados && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <input className="form-control" style={{ flex: '1 1 280px', maxWidth: '460px' }} value={busca} onChange={e => setBusca(e.target.value)}
              placeholder="Buscar: nome, categoria, cliente, NF, 850,00, >5000, 100-500" aria-label="Buscar no extrato"
              title={'Todas as palavras precisam aparecer.\nValor: 850,00 acha o valor exato.\nFaixas: >5000, <100, 100-500.'} />
            <select className="form-control" style={{ flex: '0 1 260px' }} value={categoria} onChange={e => setCategoria(e.target.value)} aria-label="Filtrar por categoria">
              <option value="">Todas as categorias</option>
              <option value={SEM_CATEGORIA}>Saídas sem categoria</option>
              {opcoesCat.map(g => (
                <optgroup key={g.grupo} label={g.grupo}>
                  <option value={g.grupo}>Todo o grupo {g.grupo}</option>
                  {g.categorias.map(c => <option key={c.nome} value={`${g.grupo} › ${c.nome}`}>{c.nome}</option>)}
                </optgroup>
              ))}
            </select>
            {filtrando && <button type="button" className="btn btn-secondary" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={limpar}>Limpar filtros</button>}
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
            {Object.entries(ATALHOS).map(([k, a]) => {
              const n = todos.filter(a.fn).length;
              if (!n && atalho !== k) return null;
              return (
                <button key={k} type="button" style={chip(atalho === k)} title={a.title} aria-pressed={atalho === k} onClick={() => setAtalho(atalho === k ? '' : k)}>
                  {a.label} · {n}
                </button>
              );
            })}
          </div>

          {(resumo.grupos.length > 0 || resumo.sem_categoria.quantidade > 0) && filtro !== 'entradas' && (
            <div className="table-container" style={{ padding: '12px 16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: verResumo ? '8px' : 0 }}>
                <strong style={{ fontSize: '13px', color: 'var(--secondary)' }}>Saídas por categoria</strong>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginLeft: '8px' }}>clique para filtrar · contas divididas entram pela parte de cada categoria</span>
                <button type="button" className="btn btn-secondary" style={{ marginLeft: 'auto', fontSize: '11px', padding: '2px 8px' }} onClick={() => setVerResumo(!verResumo)}>{verResumo ? 'Ocultar' : 'Mostrar'}</button>
              </div>
              {verResumo && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {[...resumo.grupos.map(g => ({ chave: g.grupo, rotulo: g.grupo, total: g.total, sub: g.categorias })),
                    ...(resumo.sem_categoria.quantidade ? [{ chave: SEM_CATEGORIA, rotulo: `Sem categoria (${resumo.sem_categoria.quantidade})`, total: resumo.sem_categoria.total, sub: [] }] : [])]
                    .map(g => (
                      <div key={g.chave}>
                        <button type="button" onClick={() => setCategoria(categoria === g.chave ? '' : g.chave)} aria-pressed={categoria === g.chave}
                          style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 180px) 1fr auto', gap: '10px', alignItems: 'center', width: '100%', background: 'none', border: 0, padding: '2px 0', cursor: 'pointer', textAlign: 'left' }}>
                          <span style={{ fontSize: '12px', fontWeight: categoria === g.chave ? 800 : 600, color: g.chave === SEM_CATEGORIA ? '#b45309' : 'var(--text-main)' }}>{g.rotulo}</span>
                          <span style={{ height: '8px', borderRadius: '4px', background: 'var(--navy-soft)', overflow: 'hidden' }}>
                            <span style={{ display: 'block', height: '100%', width: `${(g.total / maiorGrupo) * 100}%`, background: g.chave === SEM_CATEGORIA ? 'var(--warning)' : 'var(--primary)' }} />
                          </span>
                          <span style={{ fontSize: '12px', fontWeight: 700, whiteSpace: 'nowrap' }}>R$ {fmtValor(g.total)}</span>
                        </button>
                        {(categoria === g.chave || categoria.startsWith(g.chave + ' › ')) && g.sub.length > 1 && (
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '4px 0 2px' }}>
                            {g.sub.map(c => {
                              const v = `${g.chave} › ${c.nome}`;
                              return <button key={c.nome} type="button" style={chip(categoria === v)} onClick={() => setCategoria(categoria === v ? g.chave : v)}>{c.nome} · R$ {fmtValor(c.total)}</button>;
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>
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
              <tr><td colSpan="4" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>{filtrando ? 'Nada com esses filtros.' : 'Nenhuma movimentação no período.'}</td></tr>
            ) : itens.map((i, idx) => {
              // Cabeçalho do dia com o saldo no fim do dia (vem do Inter; vale para a conta toda, não para o filtro)
              const novoDia = idx === 0 || itens[idx - 1].data !== i.data;
              const saldoDia = dados?.saldo?.por_dia?.[i.data];
              const st = i.tratamento ? STATUS_VISUAL[i.tratamento.status] : null;
              const parc = i.tratamento?.parcela;
              const pendente = ['pendente', 'nao_sincronizado'].includes(i.tratamento?.status);
              return (
                <Fragment key={i.id}>
                {novoDia && (
                  <tr className="extrato-dia">
                    <td colSpan="3">{fmtDataLonga(i.data)}</td>
                    <td style={{ textAlign: 'right' }}>{saldoDia != null && <>Saldo do dia <strong className={saldoDia < 0 ? 'negativo' : ''}>R$ {fmtValor(saldoDia)}</strong></>}</td>
                  </tr>
                )}
                <tr style={{ backgroundColor: pendente ? '#fffbeb' : undefined }}>
                  <td style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>{fmtData(i.data)}</td>
                  <td>
                    <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--secondary)' }}>{i.contraparte || i.titulo}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {i.titulo}{i.descricao && i.descricao !== i.titulo ? ` · ${i.descricao}` : ''}
                    </div>
                  </td>
                  <td style={{ fontSize: '12px' }}>
                    {i.tipo === 'saida' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                        {st && (
                          <span style={{ alignSelf: 'flex-start', fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', backgroundColor: st.bg, color: st.color }}>
                            {st.label}{i.tratamento.metodo === 'automatico' ? ' · automática' : i.tratamento.metodo === 'agente' ? ' · baixa pelo Teco' : ''}
                          </span>
                        )}
                        {i.tratamento?.devolvido > 0 && (
                          <span style={{ alignSelf: 'flex-start', fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', backgroundColor: 'var(--info-bg)', color: 'var(--info)' }}
                            title="A devolução anula esta saída na DRE">
                            {i.tratamento.devolvido >= i.valor ? 'Devolvido' : `Devolvido R$ ${fmtValor(i.tratamento.devolvido)}`}{i.tratamento.devolvido_em ? ` em ${fmtData(i.tratamento.devolvido_em)}` : ''} · fora da DRE
                          </span>
                        )}
                        {i.tratamento?.revisao && (
                          <span style={{ alignSelf: 'flex-start', fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', backgroundColor: '#fef2f2', color: '#b91c1c' }} title={i.tratamento.revisao}>
                            Revisar: {i.tratamento.revisao}
                          </span>
                        )}
                        {i.tratamento?.status === 'nao_e_conta' && (
                          <span style={{ color: 'var(--text-muted)' }}>
                            {i.tratamento.observacao ? <span style={estiloObs}>Obs.: {i.tratamento.observacao}</span> : 'Sem observações'}
                            {' '}{podeAlterar && <button type="button" className="icon-btn" style={botaoLapis} aria-label={`Editar observações de ${i.contraparte || i.titulo}`} title="Editar observações"
                              onClick={() => setModalObs({ item: i, texto: i.tratamento.observacao || '' })}><IconeLapis /></button>}
                          </span>
                        )}
                        {i.tratamento?.status === 'sem_programacao' && (
                          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <span style={{ color: '#b45309' }}>{i.tratamento.candidatas?.length ? `${i.tratamento.candidatas.length} conta(s) a pagar podem ser essa` : 'Sem conta a pagar'}</span>
                            {podeAlterar && <button type="button" className="btn btn-primary" style={{ fontSize: '11px', padding: '2px 10px' }} onClick={() => abrirTratar(i)}>Tratar</button>}
                          </div>
                        )}
                        {i.tratamento?.status === 'conta' && (() => {
                          const conta = i.tratamento.conta || {};
                          const outroNome = conta.favorecido && conta.favorecido.trim().toLowerCase() !== String(i.contraparte || '').trim().toLowerCase();
                          const extra = [outroNome ? conta.favorecido : null, conta.descricao].filter(Boolean).join(' · ');
                          const editar = podeAlterar && plano && (
                            <button type="button" className="icon-btn" style={botaoLapis}
                              aria-label={`Editar categorias e observações de ${i.contraparte || i.titulo}`} title="Editar categoria, dividir em várias ou lançar observação" onClick={() => setModalCat(conta)}><IconeLapis /></button>
                          );
                          const nomeCatLink = (c) => (
                            <button type="button" onClick={() => setCategoria(`${c.grupo} › ${c.nome}`)} title={`Filtrar por ${c.grupo} > ${c.nome}${c.descricao ? ' — ' + c.descricao : ''}`}
                              style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left' }}>
                              <strong>{c.grupo}</strong> &gt; {c.nome}
                            </button>
                          );
                          const obs = conta.observacao ? <span style={estiloObs}>Obs.: {conta.observacao}</span> : null;
                          if (!i.categorias?.length) return (
                            <><span><span style={{ color: '#b45309' }}>Sem categoria</span>{extra ? <span> · {extra}</span> : null} {editar}</span>{obs}</>
                          );
                          if (i.categorias.length === 1) return (
                            <><span>{nomeCatLink(i.categorias[0])}{extra ? <span> · {extra}</span> : null} {editar}</span>{obs}</>
                          );
                          return (
                            <>
                              {extra && <span>{extra}</span>}
                              {i.categorias.map((c, k) => (
                                <span key={k}>
                                  {nomeCatLink(c)} · R$ {fmtValor(c.valor)}{c.descricao ? <span style={{ color: 'var(--text-muted)' }}> · {c.descricao}</span> : null}
                                  {k === i.categorias.length - 1 ? <> {editar}</> : null}
                                </span>
                              ))}
                              {obs}
                            </>
                          );
                        })()}
                      </div>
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
                    {categoria && i.tipo === 'saida' && i.categorias?.length > 1 && valorNoFiltro(i, categoria) !== i.valor && (
                      <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)' }}>nesta categoria: R$ {fmtValor(valorNoFiltro(i, categoria))}</div>
                    )}
                  </td>
                </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {modalCat && plano && (
        <ModalCategorias conta={modalCat} rateioAtual={rateios?.[modalCat.id]} plano={plano} podeRatear={!!rateios}
          onClose={() => setModalCat(null)} onSaved={() => { setModalCat(null); recarregarTudo(); }} />
      )}
      {modalPlano && plano && (
        <ModalPlanoContas plano={plano} onClose={() => setModalPlano(false)} onChanged={recarregarTudo} />
      )}

      {tratar && (
        <div className="modal-overlay active">
          <div className="modal" style={{ width: tratar.dividir && tratar.modo === 'criar' ? '760px' : '620px' }}>
            <div className="modal-header"><h2>Tratar saída</h2><button type="button" className="close-modal" onClick={() => setTratar(null)}>&times;</button></div>
            <div className="modal-body">
              <p className="sub-text" style={{ marginBottom: '12px' }}>
                <strong style={{ color: 'var(--secondary)' }}>{tratar.item.contraparte || tratar.item.titulo}</strong> · R$ {fmtValor(tratar.item.valor)} · {fmtData(tratar.item.data)}<br />
                {tratar.item.titulo}{tratar.item.descricao && tratar.item.descricao !== tratar.item.titulo ? ` · ${tratar.item.descricao}` : ''}
              </p>
              <div className="seg" role="group" aria-label="O que é essa saída" style={{ marginBottom: '14px' }}>
                <button type="button" aria-pressed={tratar.modo === 'vincular'} disabled={!tratar.item.tratamento.candidatas?.length} onClick={() => setTratar({ ...tratar, modo: 'vincular' })}>
                  Pagamento de conta programada{tratar.item.tratamento.candidatas?.length ? <span className="n">{tratar.item.tratamento.candidatas.length}</span> : null}
                </button>
                <button type="button" aria-pressed={tratar.modo === 'criar'} onClick={() => setTratar({ ...tratar, modo: 'criar' })}>Cadastrar como paga</button>
                <button type="button" aria-pressed={tratar.modo === 'ignorar'} onClick={() => setTratar({ ...tratar, modo: 'ignorar' })}>Não é conta</button>
              </div>

              {tratar.modo === 'vincular' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {tratar.item.tratamento.candidatas.map(c => (
                    <label key={c.id} className="check-label" style={{ padding: '8px 10px', border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '6px' }}>
                      <input type="radio" name="conta-candidata" checked={tratar.conta_id === c.id} onChange={() => setTratar({ ...tratar, conta_id: c.id, obs: c.observacao || '' })} />
                      {' '}<strong>{c.favorecido}</strong> — R$ {fmtValor(c.valor)} — venc. {fmtData(c.vencimento)}{c.descricao ? ` · ${c.descricao}` : ''}{c.status === 'Pago' ? ' · já marcada como paga' : ''}
                    </label>
                  ))}
                  <span className="sub-text">A conta fica conciliada com essa saída e mantém a categoria que já tinha.</span>
                </div>
              )}

              {tratar.modo === 'criar' && (
                <>
                  <div className="form-row">
                    <div className="form-group"><label>Favorecido *</label><input className="form-control" value={tratar.favorecido} onChange={e => setTratar({ ...tratar, favorecido: e.target.value })} /></div>
                    <div className="form-group"><label>Descrição</label><input className="form-control" value={tratar.descricao} onChange={e => setTratar({ ...tratar, descricao: e.target.value })} placeholder="Ex.: Fatura cartão de novembro" /></div>
                  </div>
                  {plano && !tratar.dividir && (
                    <div className="form-group"><label>Categoria{tratar.item.tratamento.categoria_sugerida && tratar.categoria_id === tratar.item.tratamento.categoria_sugerida ? ' (sugerida pelo histórico)' : ''}</label>
                      <SelectCategoria plano={plano} value={tratar.categoria_id} onChange={v => setTratar({ ...tratar, categoria_id: v })} />
                    </div>
                  )}
                  {plano && rateios && (
                    <label className="check-label"><input type="checkbox" checked={tratar.dividir} onChange={e => setTratar({ ...tratar, dividir: e.target.checked,
                      linhas: tratar.linhas.length ? tratar.linhas : [{ ...linhaRateioVazia(), categoria_id: tratar.categoria_id || '' }, linhaRateioVazia()] })} /> Dividir em várias categorias (fatura de cartão, reembolso…)</label>
                  )}
                  {plano && rateios && tratar.dividir && (
                    <div className="rateio-inline">
                      <EditorRateio plano={plano} favorecido={tratar.favorecido} total={Number(tratar.item.valor)} linhas={tratar.linhas} setLinhas={fn => setTratar(tr => ({ ...tr, linhas: typeof fn === 'function' ? fn(tr.linhas) : fn }))} />
                    </div>
                  )}
                </>
              )}

              <div className="form-group" style={{ marginTop: '14px' }}>
                <label>{tratar.modo === 'ignorar' ? 'Motivo / observações (opcional)' : 'Observações (opcional)'}</label>
                <textarea className="form-control" rows="2" value={tratar.obs} onChange={e => setTratar({ ...tratar, obs: e.target.value })}
                  placeholder={tratar.modo === 'ignorar' ? 'Ex.: transferência entre contas, tarifa, aplicação' : 'Ex.: pago com juros, reembolso a cobrar do cliente, NF a pedir'} />
                {tratar.modo === 'vincular' && <span className="sub-text">Fica gravada na conta a pagar (substitui a observação que ela já tinha).</span>}
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setTratar(null)}>Cancelar</button>
              <button type="button" className="btn btn-primary" onClick={confirmarTratar}
                disabled={salvando || (tratar.modo === 'criar' && tratar.dividir && tratar.linhas.filter(l => l.categoria_id || lerValor(l.valor) > 0).length > 1 && Math.abs(faltaNoRateio(tratar.linhas, Number(tratar.item.valor))) >= 0.01)}>
                {salvando ? 'Salvando…' : tratar.modo === 'vincular' ? 'Conciliar' : tratar.modo === 'criar' ? 'Cadastrar como paga' : 'Marcar como não é conta'}
              </button>
            </div>
          </div>
        </div>
      )}

      {modalObs && (
        <div className="modal-overlay active">
          <div className="modal" style={{ width: '520px' }}>
            <div className="modal-header"><h2>Observações</h2><button type="button" className="close-modal" onClick={() => setModalObs(null)}>&times;</button></div>
            <div className="modal-body">
              <p className="sub-text" style={{ marginBottom: '12px' }}>
                <strong style={{ color: 'var(--secondary)' }}>{modalObs.item.contraparte || modalObs.item.titulo}</strong> · R$ {fmtValor(modalObs.item.valor)} · {fmtData(modalObs.item.data)} · não é conta a pagar
              </p>
              <div className="form-group"><label>Motivo / observações</label>
                <textarea className="form-control" rows="3" value={modalObs.texto} onChange={e => setModalObs({ ...modalObs, texto: e.target.value })} placeholder="Ex.: transferência entre contas, tarifa, aplicação" />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setModalObs(null)}>Cancelar</button>
              <button type="button" className="btn btn-primary" disabled={salvando} onClick={salvarObsIgnorada}>{salvando ? 'Salvando…' : 'Salvar'}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
