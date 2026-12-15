"use client";

// Contas a pagar: programação de pagamentos, recorrências e conciliação com as saídas do extrato do Inter.
// Status: Programado (a pagar) → Pago (comprovante recebido, aguardando conciliação) → Conciliado (achado no extrato).
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiFetch';
import { IconeMais, IconeLapis, IconeSincronizar, IconeCalendario } from '@/components/Icones';
import { sugerirCategoria, validarRateio, totalDaConta } from '@/lib/contasPagar.mjs';

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtData = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('pt-BR') : '—');
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Recife' });
const emDias = (n) => new Date(Date.parse(hoje() + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const digitos = (s) => String(s || '').replace(/\D/g, '');
const lerValor = (s) => { const t = String(s || '').replace(/[R$\s]/g, ''); return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };
const FORMAS = { boleto: 'Boleto', pix: 'Pix', debito: 'Débito automático', transferencia: 'Transferência', outro: 'Outro' };
const FILTROS = [
  { k: 'abertas', label: 'A pagar' },
  { k: 'pagas', label: 'Pagas, aguardando conciliação' },
  { k: 'conciliadas', label: 'Conciliadas' },
  { k: 'todas', label: 'Todas' },
];
const CONTA_VAZIA = { favorecido: '', favorecido_doc: '', descricao: '', valor: '', vencimento: '', forma: 'boleto', codigo_barras: '', pix_chave: '', observacao: '', categoria_id: '' };
const REC_VAZIA = { favorecido: '', favorecido_doc: '', descricao: '', valor: '', valor_variavel: false, dia_vencimento: '', forma: 'boleto', pix_chave: '', inicio: '', fim: '', ativo: true, categoria_id: '' };

function situacao(c) {
  if (c.status === 'Programado') return c.vencimento < hoje() ? { txt: 'Vencida', cls: 'state-late' } : { txt: 'A pagar', cls: 'state-todo' };
  if (c.status === 'Pago') return { txt: 'Paga, aguardando conciliação', cls: 'state-wait' };
  if (c.status === 'Conciliado') return { txt: 'Conciliada', cls: 'state-ok' };
  return { txt: 'Cancelada', cls: 'state-todo' };
}

const nomeCat = (cat) => (cat ? `${cat.grupo} › ${cat.nome}` : '');

// Select do plano de contas agrupado; mostra também a categoria atual mesmo se tiver sido desativada
function SelectCategoria({ plano, value, onChange, vazio = 'Sem categoria', style }) {
  const opcoes = plano.filter(c => c.ativo || c.id === value);
  const grupos = [...new Set(opcoes.map(c => c.grupo))];
  return (
    <select className="form-control" style={style} value={value || ''} onChange={e => onChange(e.target.value)}>
      <option value="">{vazio}</option>
      {grupos.map(g => (
        <optgroup key={g} label={g}>
          {opcoes.filter(c => c.grupo === g).map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

async function enviarArquivo(contaId, tipo, arquivo) {
  const fd = new FormData();
  fd.append('conta_id', contaId);
  fd.append('tipo', tipo);
  fd.append('arquivo', arquivo);
  const res = await apiFetch('/api/contas-pagar/arquivo', { method: 'POST', body: fd });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'erro ao enviar arquivo');
  return json.url;
}

export default function ContasPagarModule() {
  const [contas, setContas] = useState([]);
  const [recorrentes, setRecorrentes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [faltaMigracao, setFaltaMigracao] = useState(false);
  const [filtro, setFiltro] = useState('abertas');
  const [busca, setBusca] = useState('');

  const [modalConta, setModalConta] = useState(null); // { id?, ...campos }
  const [arquivoDoc, setArquivoDoc] = useState(null);
  const [salvando, setSalvando] = useState(false);

  const [modalPagar, setModalPagar] = useState(null);
  const [pagar, setPagar] = useState({ data: '', valor: '', arquivo: null });

  const [modalRec, setModalRec] = useState(false);
  const [recForm, setRecForm] = useState(null);

  const [conc, setConc] = useState(null); // { carregando, dados, erro }
  const [escolha, setEscolha] = useState({}); // extrato_id → conta_id
  const [nomeNova, setNomeNova] = useState({}); // extrato_id → favorecido
  const [catNova, setCatNova] = useState({}); // extrato_id → categoria_id

  const [plano, setPlano] = useState(null); // null = migration_plano_contas.sql ainda não rodou
  const [filtroCat, setFiltroCat] = useState('');
  const [modalPlano, setModalPlano] = useState(false);
  const [novaCat, setNovaCat] = useState({ grupo: '', nome: '' });

  const [rateios, setRateios] = useState(null); // conta_id → [{categoria_id, valor, descricao}]; null = sem migration
  const [modalCat, setModalCat] = useState(null); // { conta, linhas: [{categoria_id, valor, descricao}] }

  const carregar = useCallback(async () => {
    const [{ data, error }, { data: recs }, { data: cats, error: eCats }] = await Promise.all([
      supabase.from('contas_pagar').select('*').order('vencimento', { ascending: true }),
      supabase.from('contas_recorrentes').select('*').order('favorecido'),
      supabase.from('plano_contas').select('*').order('ordem').order('nome'),
    ]);
    setPlano(eCats ? null : (cats || []));
    const { data: rats, error: eRats } = await supabase.from('contas_pagar_rateio').select('conta_id, categoria_id, valor, descricao');
    if (eRats) setRateios(null);
    else {
      const m = {};
      (rats || []).forEach(r => (m[r.conta_id] ||= []).push({ ...r, valor: Number(r.valor) }));
      setRateios(m);
    }
    if (error) setFaltaMigracao(/does not exist|relation|schema cache/i.test(error.message));
    setContas(data || []);
    setRecorrentes(recs || []);
    setLoading(false);
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const catPorId = (id) => plano?.find(c => c.id === id);
  const sugerir = (favorecido, doc) => {
    const id = sugerirCategoria(contas, { favorecido, favorecido_doc: doc });
    return catPorId(id)?.ativo ? id : '';
  };
  const comCategoria = (id) => (plano ? { categoria_id: id || null } : {}); // só manda a coluna se ela existir

  // ── Conta ───────────────────────────────────────────────────────────────
  const abrirNova = () => { setModalConta({ ...CONTA_VAZIA }); setArquivoDoc(null); };
  const abrirEditar = (c) => {
    setModalConta({ ...CONTA_VAZIA, ...c, valor: String(c.valor).replace('.', ','), favorecido_doc: c.favorecido_doc || '', codigo_barras: c.codigo_barras || '', pix_chave: c.pix_chave || '', descricao: c.descricao || '', observacao: c.observacao || '', categoria_id: c.categoria_id || '' });
    setArquivoDoc(null);
  };

  const salvarConta = async (e) => {
    e.preventDefault();
    const valor = lerValor(modalConta.valor);
    if (!modalConta.favorecido.trim()) return alert('Informe o favorecido.');
    if (!(valor > 0)) return alert('Informe um valor válido.');
    if (!modalConta.vencimento) return alert('Informe o vencimento.');
    const cod = digitos(modalConta.codigo_barras);
    if (cod && ![44, 47, 48].includes(cod.length)) return alert('Código de barras / linha digitável deve ter 44, 47 ou 48 dígitos.');
    setSalvando(true);
    const campos = {
      favorecido: modalConta.favorecido.trim(), favorecido_doc: digitos(modalConta.favorecido_doc) || null,
      descricao: modalConta.descricao.trim() || null, valor, vencimento: modalConta.vencimento, forma: modalConta.forma,
      codigo_barras: cod || null, pix_chave: modalConta.pix_chave.trim() || null, observacao: modalConta.observacao.trim() || null,
      updated_at: new Date().toISOString(), ...comCategoria(modalConta.categoria_id),
    };
    const original = contas.find(c => c.id === modalConta.id);
    if (original?.valor_estimado && Math.abs(valor - Number(original.valor)) >= 0.01) campos.valor_estimado = false; // chegou a guia com o valor real
    const r = modalConta.id
      ? await supabase.from('contas_pagar').update(campos).eq('id', modalConta.id).select('id').single()
      : await supabase.from('contas_pagar').insert({ ...campos, origem: 'painel' }).select('id').single();
    if (r.error) { setSalvando(false); return alert('Erro ao salvar: ' + r.error.message); }
    if (arquivoDoc) {
      try { await enviarArquivo(r.data.id, 'documento', arquivoDoc); } catch (err) { alert('Conta salva, mas o boleto não foi enviado: ' + err.message); }
    }
    setSalvando(false);
    setModalConta(null);
    carregar();
  };

  const cancelarConta = async (c) => {
    if (!confirm(`Cancelar a conta de ${c.favorecido} (${fmt(c.valor)}, venc. ${fmtData(c.vencimento)})?`)) return;
    const { error } = await supabase.from('contas_pagar').update({ status: 'Cancelado', updated_at: new Date().toISOString() }).eq('id', c.id);
    if (error) return alert('Erro: ' + error.message);
    carregar();
  };

  // ── Pagar ───────────────────────────────────────────────────────────────
  const abrirPagar = (c) => { setModalPagar(c); setPagar({ data: '', valor: String(c.valor).replace('.', ','), arquivo: null }); };
  const confirmarPagar = async () => {
    if (!pagar.data) return alert('Informe a data do pagamento.');
    const valor = lerValor(pagar.valor);
    if (!(valor > 0)) return alert('Informe o valor pago.');
    setSalvando(true);
    const campos = { status: 'Pago', data_pagamento: pagar.data, valor_pago: valor, updated_at: new Date().toISOString() };
    if (modalPagar.valor_estimado) Object.assign(campos, { valor, valor_estimado: false });
    const { error } = await supabase.from('contas_pagar').update(campos).eq('id', modalPagar.id);
    if (error) { setSalvando(false); return alert('Erro: ' + error.message); }
    if (pagar.arquivo) {
      try { await enviarArquivo(modalPagar.id, 'comprovante', pagar.arquivo); } catch (err) { alert('Pagamento registrado, mas o comprovante não foi enviado: ' + err.message); }
    }
    setSalvando(false);
    setModalPagar(null);
    carregar();
  };

  // ── Recorrentes ─────────────────────────────────────────────────────────
  const salvarRec = async (e) => {
    e.preventDefault();
    const valor = lerValor(recForm.valor);
    const dia = Number(recForm.dia_vencimento);
    if (!recForm.favorecido.trim() || !(valor > 0) || !(dia >= 1 && dia <= 31)) return alert('Informe favorecido, valor e dia do vencimento (1 a 31).');
    setSalvando(true);
    const campos = {
      favorecido: recForm.favorecido.trim(), favorecido_doc: digitos(recForm.favorecido_doc) || null, descricao: recForm.descricao.trim() || null,
      valor, valor_variavel: !!recForm.valor_variavel, dia_vencimento: dia, forma: recForm.forma, pix_chave: recForm.pix_chave.trim() || null,
      inicio: recForm.inicio || hoje(), fim: recForm.fim || null, ativo: !!recForm.ativo, ...comCategoria(recForm.categoria_id),
    };
    const { error } = recForm.id
      ? await supabase.from('contas_recorrentes').update(campos).eq('id', recForm.id)
      : await supabase.from('contas_recorrentes').insert(campos);
    if (error) { setSalvando(false); return alert('Erro: ' + error.message); }
    const anterior = recorrentes.find(r => r.id === recForm.id);
    if (plano && anterior && (anterior.categoria_id || '') !== (recForm.categoria_id || '')) {
      // a nova categoria vale também para as contas dessa recorrente que ainda estão a pagar
      await supabase.from('contas_pagar').update({ categoria_id: recForm.categoria_id || null }).eq('recorrencia_id', recForm.id).eq('status', 'Programado');
    }
    // Gera as contas dos próximos meses (a sincronização diária também faz isso)
    await apiFetch('/api/contas-pagar/conciliacao').catch(() => {});
    setSalvando(false);
    setRecForm(null);
    carregar();
  };

  // ── Conciliação ─────────────────────────────────────────────────────────
  const conciliar = async () => {
    setConc({ carregando: true });
    try {
      const res = await apiFetch('/api/contas-pagar/conciliacao?dias=60');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'erro ao consultar o Inter');
      setConc({ dados: json });
      setEscolha({});
      setNomeNova(Object.fromEntries((json.sem_programacao || []).map(s => [s.extrato_id, s.favorecido || ''])));
      setCatNova(Object.fromEntries((json.sem_programacao || []).map(s => [s.extrato_id, s.favorecido || s.doc ? sugerir(s.favorecido, s.doc) : ''])));
      carregar();
    } catch (err) {
      setConc({ erro: err.message });
    }
  };
  const acaoSaida = async (corpo) => {
    const res = await apiFetch('/api/contas-pagar/conciliacao', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    const json = await res.json();
    if (!res.ok) return alert(json.error || 'Erro');
    conciliar();
  };

  // ── Categorias / rateio de uma conta ────────────────────────────────────
  const abrirCategorias = (c) => {
    const r = rateios?.[c.id];
    setModalCat({
      conta: c,
      linhas: r?.length
        ? r.map(x => ({ categoria_id: x.categoria_id, valor: x.valor.toFixed(2).replace('.', ','), descricao: x.descricao || '' }))
        : [{ categoria_id: c.categoria_id || '', valor: totalDaConta(c).toFixed(2).replace('.', ','), descricao: '' }],
    });
  };
  const linhaCat = (i, campos) => setModalCat(m => ({ ...m, linhas: m.linhas.map((l, j) => (j === i ? { ...l, ...campos } : l)) }));
  const salvarCategorias = async () => {
    const { conta, linhas } = modalCat;
    const preenchidas = linhas.filter(l => l.categoria_id || lerValor(l.valor) > 0);
    setSalvando(true);
    let erro;
    if (preenchidas.length <= 1) {
      // categoria única: tira o rateio
      const { error } = await supabase.from('contas_pagar').update({ categoria_id: preenchidas[0]?.categoria_id || null, updated_at: new Date().toISOString() }).eq('id', conta.id);
      erro = error?.message;
      if (!erro && rateios) erro = (await supabase.from('contas_pagar_rateio').delete().eq('conta_id', conta.id)).error?.message;
    } else {
      const r = validarRateio(preenchidas, totalDaConta(conta), plano, lerValor);
      if (r.erros.length) { setSalvando(false); return alert(r.erros.join('\n')); }
      erro = (await supabase.from('contas_pagar_rateio').delete().eq('conta_id', conta.id)).error?.message
        || (await supabase.from('contas_pagar_rateio').insert(r.itens.map(x => ({ ...x, conta_id: conta.id })))).error?.message
        || (await supabase.from('contas_pagar').update({ categoria_id: null, updated_at: new Date().toISOString() }).eq('id', conta.id)).error?.message;
    }
    setSalvando(false);
    if (erro) return alert('Erro: ' + erro);
    setModalCat(null);
    carregar();
  };

  // ── Plano de contas ─────────────────────────────────────────────────────
  const salvarCat = async (id, campos) => {
    const { error } = await supabase.from('plano_contas').update(campos).eq('id', id);
    if (error) return alert('Erro: ' + (error.message.includes('duplicate') ? 'já existe uma categoria com esse nome nesse grupo' : error.message));
    carregar();
  };
  const adicionarCat = async (e) => {
    e.preventDefault();
    const grupo = novaCat.grupo.trim(), nome = novaCat.nome.trim();
    if (!grupo || !nome) return alert('Informe o grupo e o nome da categoria.');
    // Grupo existente: entra no fim dele; grupo novo: entra depois de todos
    const doGrupo = plano.filter(c => c.grupo === grupo).map(c => c.ordem || 0);
    const ordem = doGrupo.length ? Math.max(...doGrupo) + 1 : Math.max(0, ...plano.map(c => c.ordem || 0)) + 10;
    const { error } = await supabase.from('plano_contas').insert({ grupo, nome, ordem });
    if (error) return alert('Erro: ' + (error.message.includes('duplicate') ? 'essa categoria já existe' : error.message));
    setNovaCat({ grupo, nome: '' });
    carregar();
  };

  // ── Lista ───────────────────────────────────────────────────────────────
  const termo = busca.trim().toLowerCase();
  const visiveis = contas.filter(c => {
    if (filtro === 'abertas' && c.status !== 'Programado') return false;
    if (filtro === 'pagas' && c.status !== 'Pago') return false;
    if (filtro === 'conciliadas' && c.status !== 'Conciliado') return false;
    const cats = rateios?.[c.id]?.length ? rateios[c.id].map(r => r.categoria_id) : [c.categoria_id].filter(Boolean);
    if (filtroCat === 'sem' ? cats.length : filtroCat && !cats.includes(filtroCat)) return false;
    return !termo || (c.favorecido || '').toLowerCase().includes(termo) || (c.descricao || '').toLowerCase().includes(termo);
  });
  const abertas = contas.filter(c => c.status === 'Programado');
  const vencidas = abertas.filter(c => c.vencimento < hoje());
  const proximas = abertas.filter(c => c.vencimento >= hoje() && c.vencimento <= emDias(7));
  const aguardando = contas.filter(c => c.status === 'Pago');
  const soma = (l) => l.reduce((s, c) => s + Number(c.valor), 0);

  if (faltaMigracao) {
    return (
      <section className="content-area active">
        <div className="attention"><div className="attention-head"><h3>Contas a pagar ainda não está ativo</h3>
          <span className="sub">Rode o arquivo migration_contas_pagar.sql no SQL Editor do Supabase e recarregue a página.</span></div></div>
      </section>
    );
  }

  return (
    <section className="content-area active">
      <div className="metrics-grid">
        <div className="metric-card"><h3>Vencidas</h3><div className="value" style={{ color: vencidas.length ? 'var(--danger)' : undefined }}>{vencidas.length}</div><span className="trend negative">{fmt(soma(vencidas))}</span></div>
        <div className="metric-card"><h3>Vencem em 7 dias</h3><div className="value">{proximas.length}</div><span className="trend warning">{fmt(soma(proximas))}</span></div>
        <div className="metric-card"><h3>Pagas, aguardando conciliação</h3><div className="value">{aguardando.length}</div><span className="trend neutral">{fmt(aguardando.reduce((s, c) => s + Number(c.valor_pago || c.valor), 0))}</span></div>
      </div>

      <div className="toolbar">
        <input className="form-control" style={{ maxWidth: '280px' }} placeholder="Buscar favorecido ou descrição…" value={busca} onChange={e => setBusca(e.target.value)} />
        {plano && (
          <select className="form-control" style={{ maxWidth: '230px' }} value={filtroCat} onChange={e => setFiltroCat(e.target.value)} aria-label="Filtrar por categoria">
            <option value="">Todas as categorias</option>
            <option value="sem">Sem categoria</option>
            {[...new Set(plano.map(c => c.grupo))].map(g => (
              <optgroup key={g} label={g}>{plano.filter(c => c.grupo === g).map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}</optgroup>
            ))}
          </select>
        )}
        <span className="spacer" />
        {plano && <button type="button" className="btn btn-secondary" onClick={() => setModalPlano(true)}>Plano de contas</button>}
        <button type="button" className="btn btn-secondary" onClick={conciliar} disabled={conc?.carregando}><IconeSincronizar /> {conc?.carregando ? 'Consultando o Inter…' : 'Conciliar com extrato'}</button>
        <button type="button" className="btn btn-secondary" onClick={() => setModalRec(true)}><IconeCalendario /> Recorrentes ({recorrentes.filter(r => r.ativo).length})</button>
        <button type="button" className="btn btn-primary" onClick={abrirNova}><IconeMais /> Nova conta</button>
      </div>

      {conc && !conc.carregando && (
        <div className="attention" style={{ marginBottom: '18px' }}>
          <div className="attention-head">
            <h3>Conciliação com o extrato do Inter</h3>
            <span className="sub">
              {conc.erro ? `Não consegui consultar: ${conc.erro}` : `${conc.dados.conciliadas_automaticamente} conciliada(s) agora · últimos 60 dias`}
            </span>
            <button type="button" className="btn btn-secondary" onClick={() => setConc(null)}>Fechar</button>
          </div>
          {conc.dados?.precisa_de_atencao?.map(({ saida, candidatos }) => (
            <div className="att-row" key={saida.extrato_id}>
              <span className="kind kind-bank">Escolher conta</span>
              <div className="att-main">
                <span className="att-title">{fmtData(saida.data)} · {fmt(saida.valor)} · {saida.favorecido || saida.titulo}</span>
                <select className="form-control" style={{ maxWidth: '420px' }} value={escolha[saida.extrato_id] || ''} onChange={e => setEscolha({ ...escolha, [saida.extrato_id]: e.target.value })}>
                  <option value="">Qual conta é esse pagamento?</option>
                  {candidatos.map(c => <option key={c.id} value={c.id}>{c.favorecido} — {fmt(c.valor)} — venc. {fmtData(c.vencimento)}</option>)}
                </select>
              </div>
              <div className="att-actions">
                <button type="button" className="btn btn-primary" disabled={!escolha[saida.extrato_id]} onClick={() => acaoSaida({ acao: 'vincular', conta_id: escolha[saida.extrato_id], extrato_id: saida.extrato_id, data: saida.data })}>Vincular</button>
              </div>
            </div>
          ))}
          {conc.dados?.sem_programacao?.map(s => (
            <div className="att-row" key={s.extrato_id}>
              <span className="kind kind-task">Sem programação</span>
              <div className="att-main">
                <span className="att-title">{fmtData(s.data)} · {fmt(s.valor)} · {s.titulo}</span>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input className="form-control" style={{ maxWidth: '300px' }} placeholder="Favorecido" value={nomeNova[s.extrato_id] ?? ''}
                    onChange={e => setNomeNova({ ...nomeNova, [s.extrato_id]: e.target.value })}
                    onBlur={e => { if (!catNova[s.extrato_id]) setCatNova({ ...catNova, [s.extrato_id]: sugerir(e.target.value, s.doc) }); }} />
                  {plano && <SelectCategoria plano={plano} style={{ maxWidth: '260px' }} vazio="Categoria…" value={catNova[s.extrato_id]} onChange={v => setCatNova({ ...catNova, [s.extrato_id]: v })} />}
                </div>
              </div>
              <div className="att-actions">
                <button type="button" className="btn btn-secondary" onClick={() => acaoSaida({ acao: 'criar', extrato_id: s.extrato_id, data: s.data, favorecido: nomeNova[s.extrato_id], categoria_id: catNova[s.extrato_id] || undefined })}>Cadastrar como paga</button>
                <button type="button" className="btn btn-secondary" title="Tarifa, transferência entre contas, retirada…" onClick={() => acaoSaida({ acao: 'ignorar', extrato_id: s.extrato_id, data: s.data })}>Não é conta</button>
              </div>
            </div>
          ))}
          {conc.dados && !conc.dados.precisa_de_atencao?.length && !conc.dados.sem_programacao?.length && (
            <div className="att-row"><span className="kind kind-contract">Tudo certo</span><div className="att-main"><span className="att-meta">Todas as saídas do período estão conciliadas ou marcadas.</span></div></div>
          )}
        </div>
      )}

      <div className="seg" role="group" aria-label="Filtrar contas">
        {FILTROS.map(f => (
          <button key={f.k} type="button" aria-pressed={filtro === f.k} onClick={() => setFiltro(f.k)}>
            {f.label}{f.k === 'abertas' && vencidas.length > 0 && <span className="n">{vencidas.length}</span>}
          </button>
        ))}
      </div>

      <div className="table-container">
        <table>
          <thead>
            <tr><th>Vencimento</th><th>Favorecido</th><th>Valor</th><th>Forma</th><th>Situação</th><th>Arquivos</th><th><span className="sr-only">Ações</span></th></tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan="7" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>Carregando…</td></tr>
            ) : visiveis.length === 0 ? (
              <tr><td colSpan="7" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>Nenhuma conta aqui. Use “Nova conta” ou cadastre uma recorrente.</td></tr>
            ) : visiveis.map(c => {
              const s = situacao(c);
              return (
                <tr key={c.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtData(c.vencimento)}</td>
                  <td>
                    <div style={{ fontWeight: 700, color: 'var(--secondary)' }}>{c.favorecido}</div>
                    <div className="sub-text">
                      {rateios?.[c.id]?.length ? (
                        <span className={`tag ${Math.abs(rateios[c.id].reduce((t, r) => t + r.valor, 0) - totalDaConta(c)) >= 0.01 ? 'tag-warn' : 'tag-neutral'}`}
                          title={rateios[c.id].map(r => `${nomeCat(catPorId(r.categoria_id))}: ${fmt(r.valor)}`).join('\n')
                            + (Math.abs(rateios[c.id].reduce((t, r) => t + r.valor, 0) - totalDaConta(c)) >= 0.01 ? '\n⚠ a soma não fecha com o valor da conta' : '')}>
                          Dividida em {rateios[c.id].length}
                        </span>
                      ) : catPorId(c.categoria_id) && <span className="tag tag-neutral" title={nomeCat(catPorId(c.categoria_id))}>{catPorId(c.categoria_id).nome}</span>}
                      {(rateios?.[c.id]?.length || catPorId(c.categoria_id)) && (c.descricao || c.recorrencia_id) ? ' · ' : ''}
                      {c.descricao}{c.recorrencia_id ? <>{c.descricao ? ' · ' : ''}<span className="tag tag-neutral">Recorrente</span></> : null}
                      {c.origem === 'teco' && c.solicitado_por ? ` · enviado por ${c.solicitado_por}` : ''}
                    </div>
                  </td>
                  <td className="money">
                    <span className="cur">R$</span>{Number(c.valor_pago || c.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                    {c.valor_estimado && <div><span className="tag tag-warn" title="Valor previsto pela recorrente; é atualizado quando a guia/boleto chegar">Estimativa</span></div>}
                  </td>
                  <td className="sub-text" style={{ color: 'var(--text-main)' }}>{FORMAS[c.forma] || c.forma}</td>
                  <td>
                    <span className={`state ${s.cls}`}>{s.txt}</span>
                    {c.data_pagamento && <div className="sub-text">pago em {fmtData(c.data_pagamento)}{c.metodo_conciliacao === 'automatico' ? ' · conciliado automaticamente' : ''}</div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {c.documento_url && <a className="file-link" href={c.documento_url} target="_blank" rel="noopener noreferrer">Boleto</a>}
                    {c.documento_url && c.comprovante_url && ' · '}
                    {c.comprovante_url && <a className="file-link" href={c.comprovante_url} target="_blank" rel="noopener noreferrer">Comprovante</a>}
                    {!c.documento_url && !c.comprovante_url && <span className="sub-text">—</span>}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {c.status === 'Programado' && <button type="button" className="btn btn-primary" style={{ padding: '4px 10px', fontSize: '13px' }} onClick={() => abrirPagar(c)}>Pagar</button>}
                    {c.status === 'Pago' && <button type="button" className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '13px' }} onClick={() => abrirPagar(c)}>Comprovante</button>}
                    {plano && rateios && c.status !== 'Cancelado' && (
                      <button type="button" className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '13px', marginLeft: '6px' }} title="Categoria ou divisão em várias categorias" onClick={() => abrirCategorias(c)}>Categorias</button>
                    )}
                    {['Programado', 'Pago'].includes(c.status) && (
                      <button type="button" className="icon-btn" aria-label={`Editar conta de ${c.favorecido}`} title="Editar" onClick={() => abrirEditar(c)}><IconeLapis /></button>
                    )}
                    {c.status === 'Programado' && (
                      <button type="button" className="icon-btn danger" aria-label={`Cancelar conta de ${c.favorecido}`} title="Cancelar" onClick={() => cancelarConta(c)}>×</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* ── Nova / editar conta ── */}
      <div className={`modal-overlay ${modalConta ? 'active' : ''}`}>
        {modalConta && (
          <div className="modal">
            <div className="modal-header"><h2>{modalConta.id ? 'Editar conta' : 'Nova conta a pagar'}</h2><button type="button" className="close-modal" onClick={() => setModalConta(null)}>&times;</button></div>
            <form onSubmit={salvarConta}>
              <div className="modal-body">
                <div className="form-row">
                  <div className="form-group"><label>Favorecido *</label><input className="form-control" value={modalConta.favorecido} onChange={e => setModalConta({ ...modalConta, favorecido: e.target.value })} onBlur={e => { if (plano && !modalConta.categoria_id) setModalConta(m => ({ ...m, categoria_id: sugerir(e.target.value, m.favorecido_doc) })); }} placeholder="Quem recebe" required /></div>
                  <div className="form-group"><label>CNPJ/CPF do favorecido</label><input className="form-control" value={modalConta.favorecido_doc} onChange={e => setModalConta({ ...modalConta, favorecido_doc: e.target.value })} placeholder="Ajuda a conciliar Pix" /></div>
                </div>
                {plano && (rateios?.[modalConta.id]?.length
                  ? <div className="form-group"><label>Categoria</label><div className="sub-text">Dividida em {rateios[modalConta.id].length} categorias — ajuste pelo botão “Categorias” na lista.</div></div>
                  : <div className="form-group"><label>Categoria</label><SelectCategoria plano={plano} value={modalConta.categoria_id} onChange={v => setModalConta({ ...modalConta, categoria_id: v })} /></div>)}
                <div className="form-group"><label>Descrição</label><input className="form-control" value={modalConta.descricao} onChange={e => setModalConta({ ...modalConta, descricao: e.target.value })} placeholder="Ex.: Honorários contábeis de dezembro" /></div>
                <div className="form-row">
                  <div className="form-group"><label>Valor (R$) *</label><input className="form-control" inputMode="decimal" value={modalConta.valor} onChange={e => setModalConta({ ...modalConta, valor: e.target.value })} required /></div>
                  <div className="form-group"><label>Vencimento *</label><input type="date" className="form-control" value={modalConta.vencimento} onChange={e => setModalConta({ ...modalConta, vencimento: e.target.value })} required /></div>
                  <div className="form-group"><label>Forma</label>
                    <select className="form-control" value={modalConta.forma} onChange={e => setModalConta({ ...modalConta, forma: e.target.value })}>
                      {Object.entries(FORMAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </div>
                </div>
                {modalConta.forma === 'boleto' && (
                  <div className="form-group"><label>Linha digitável / código de barras</label><input className="form-control" value={modalConta.codigo_barras} onChange={e => setModalConta({ ...modalConta, codigo_barras: e.target.value })} placeholder="Com ele a conciliação é exata" /></div>
                )}
                {modalConta.forma === 'pix' && (
                  <div className="form-group"><label>Chave Pix</label><input className="form-control" value={modalConta.pix_chave} onChange={e => setModalConta({ ...modalConta, pix_chave: e.target.value })} /></div>
                )}
                <div className="form-group">
                  <label>Boleto / cobrança (PDF ou imagem)</label>
                  <input type="file" className="form-control" accept="application/pdf,image/*" onChange={e => setArquivoDoc(e.target.files[0] || null)} />
                  {modalConta.documento_url && <a className="file-link" href={modalConta.documento_url} target="_blank" rel="noopener noreferrer">Ver atual</a>}
                </div>
                <div className="form-group"><label>Observação</label><textarea className="form-control" rows="2" value={modalConta.observacao} onChange={e => setModalConta({ ...modalConta, observacao: e.target.value })} /></div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalConta(null)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* ── Pagar / comprovante ── */}
      <div className={`modal-overlay ${modalPagar ? 'active' : ''}`}>
        {modalPagar && (
          <div className="modal" style={{ maxWidth: '460px' }}>
            <div className="modal-header"><h2>{modalPagar.status === 'Pago' ? 'Comprovante de pagamento' : 'Registrar pagamento'}</h2><button type="button" className="close-modal" onClick={() => setModalPagar(null)}>&times;</button></div>
            <div className="modal-body">
              <p className="sub-text" style={{ marginBottom: '14px' }}>
                <strong style={{ color: 'var(--secondary)' }}>{modalPagar.favorecido}</strong> · {fmt(modalPagar.valor)} · venc. {fmtData(modalPagar.vencimento)}<br />
                Fica como “paga, aguardando conciliação” até o pagamento aparecer no extrato do Inter.
              </p>
              <div className="form-row">
                <div className="form-group"><label>Data do pagamento *</label><input type="date" className="form-control" required value={pagar.data} onChange={e => setPagar({ ...pagar, data: e.target.value })} /></div>
                <div className="form-group"><label>Valor pago (R$) *</label><input className="form-control" inputMode="decimal" value={pagar.valor} onChange={e => setPagar({ ...pagar, valor: e.target.value })} /></div>
              </div>
              <div className="form-group"><label>Comprovante (PDF ou imagem)</label><input type="file" className="form-control" accept="application/pdf,image/*" onChange={e => setPagar({ ...pagar, arquivo: e.target.files[0] || null })} /></div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setModalPagar(null)}>Cancelar</button>
              <button type="button" className="btn btn-primary" disabled={salvando} onClick={confirmarPagar}>{salvando ? 'Salvando…' : 'Registrar pagamento'}</button>
            </div>
          </div>
        )}
      </div>

      {/* ── Recorrentes ── */}
      <div className={`modal-overlay ${modalRec ? 'active' : ''}`}>
        {modalRec && (
          <div className="modal" style={{ width: '760px' }}>
            <div className="modal-header"><h2>{recForm ? (recForm.id ? 'Editar recorrente' : 'Nova conta recorrente') : 'Contas recorrentes'}</h2><button type="button" className="close-modal" onClick={() => { setRecForm(null); setModalRec(false); }}>&times;</button></div>
            {recForm ? (
              <form onSubmit={salvarRec}>
                <div className="modal-body">
                  <div className="form-row">
                    <div className="form-group"><label>Favorecido *</label><input className="form-control" value={recForm.favorecido} onChange={e => setRecForm({ ...recForm, favorecido: e.target.value })} required /></div>
                    <div className="form-group"><label>CNPJ/CPF</label><input className="form-control" value={recForm.favorecido_doc} onChange={e => setRecForm({ ...recForm, favorecido_doc: e.target.value })} /></div>
                  </div>
                  {plano && <div className="form-group"><label>Categoria</label><SelectCategoria plano={plano} value={recForm.categoria_id} onChange={v => setRecForm({ ...recForm, categoria_id: v })} /></div>}
                  <div className="form-group"><label>Descrição</label><input className="form-control" value={recForm.descricao} onChange={e => setRecForm({ ...recForm, descricao: e.target.value })} placeholder="Ex.: Plano de saúde" /></div>
                  <div className="form-row">
                    <div className="form-group"><label>Valor (R$) *</label><input className="form-control" inputMode="decimal" value={recForm.valor} onChange={e => setRecForm({ ...recForm, valor: e.target.value })} required /></div>
                    <div className="form-group"><label>Vence todo dia *</label><input type="number" min="1" max="31" className="form-control" value={recForm.dia_vencimento} onChange={e => setRecForm({ ...recForm, dia_vencimento: e.target.value })} required /></div>
                    <div className="form-group"><label>Forma</label>
                      <select className="form-control" value={recForm.forma} onChange={e => setRecForm({ ...recForm, forma: e.target.value })}>
                        {Object.entries(FORMAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="form-group"><label>Começa em</label><input type="date" className="form-control" value={recForm.inicio} onChange={e => setRecForm({ ...recForm, inicio: e.target.value })} /></div>
                    <div className="form-group"><label>Termina em (opcional)</label><input type="date" className="form-control" value={recForm.fim} onChange={e => setRecForm({ ...recForm, fim: e.target.value })} /></div>
                  </div>
                  <label className="check-label"><input type="checkbox" checked={recForm.valor_variavel} onChange={e => setRecForm({ ...recForm, valor_variavel: e.target.checked })} /> Valor muda todo mês (ex.: DAS) — fica como estimativa até chegar a guia</label>
                  <br />
                  <label className="check-label" style={{ marginTop: '8px' }}><input type="checkbox" checked={recForm.ativo} onChange={e => setRecForm({ ...recForm, ativo: e.target.checked })} /> Ativa</label>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setRecForm(null)}>Voltar</button>
                  <button type="submit" className="btn btn-primary" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</button>
                </div>
              </form>
            ) : (
              <>
                <div className="modal-body">
                  <p className="sub-text" style={{ marginBottom: '12px' }}>As contas dos próximos 3 meses são criadas automaticamente todo dia, na sincronização com o Inter.</p>
                  <div className="table-container" style={{ marginBottom: 0 }}>
                    <table>
                      <thead><tr><th>Favorecido</th><th>Valor</th><th>Dia</th><th>Forma</th><th>Situação</th><th><span className="sr-only">Ações</span></th></tr></thead>
                      <tbody>
                        {recorrentes.length === 0 ? (
                          <tr><td colSpan="6" style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>Nenhuma recorrente ainda.</td></tr>
                        ) : recorrentes.map(r => (
                          <tr key={r.id}>
                            <td><div style={{ fontWeight: 700, color: 'var(--secondary)' }}>{r.favorecido}</div><div className="sub-text">{[catPorId(r.categoria_id)?.nome, r.descricao].filter(Boolean).join(' · ')}</div></td>
                            <td className="money"><span className="cur">R$</span>{Number(r.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}{r.valor_variavel && <div><span className="tag tag-warn">Variável</span></div>}</td>
                            <td>{r.dia_vencimento}</td>
                            <td className="sub-text" style={{ color: 'var(--text-main)' }}>{FORMAS[r.forma]}</td>
                            <td><span className={`state ${r.ativo ? 'state-ok' : 'state-todo'}`}>{r.ativo ? 'Ativa' : 'Pausada'}</span></td>
                            <td style={{ textAlign: 'right' }}>
                              <button type="button" className="icon-btn" aria-label={`Editar recorrente ${r.favorecido}`} onClick={() => setRecForm({ ...REC_VAZIA, ...r, valor: String(r.valor).replace('.', ','), favorecido_doc: r.favorecido_doc || '', descricao: r.descricao || '', pix_chave: r.pix_chave || '', fim: r.fim || '', categoria_id: r.categoria_id || '' })}><IconeLapis /></button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setModalRec(false)}>Fechar</button>
                  <button type="button" className="btn btn-primary" onClick={() => setRecForm({ ...REC_VAZIA, inicio: hoje() })}><IconeMais /> Nova recorrente</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* ── Categorias / rateio ── */}
      <div className={`modal-overlay ${modalCat ? 'active' : ''}`}>
        {modalCat && plano && (() => {
          const total = totalDaConta(modalCat.conta);
          const soma = modalCat.linhas.reduce((t, l) => t + (lerValor(l.valor) || 0), 0);
          const falta = Math.round((total - soma) * 100) / 100;
          return (
            <div className="modal" style={{ width: '720px' }}>
              <div className="modal-header"><h2>Categorias da conta</h2><button type="button" className="close-modal" onClick={() => setModalCat(null)}>&times;</button></div>
              <div className="modal-body">
                <p className="sub-text" style={{ marginBottom: '12px' }}>
                  <strong style={{ color: 'var(--secondary)' }}>{modalCat.conta.favorecido}</strong> · total {fmt(total)}<br />
                  A conta continua sendo um lançamento só (é o que bate com o extrato). Divida o total em categorias — ex.: fatura do cartão, reembolso.
                </p>
                {modalCat.linhas.map((l, i) => (
                  <div className="form-row" key={i} style={{ alignItems: 'flex-end' }}>
                    <div className="form-group" style={{ flex: 2 }}>{i === 0 && <label>Categoria</label>}<SelectCategoria plano={plano} value={l.categoria_id} vazio="Escolha…" onChange={v => linhaCat(i, { categoria_id: v })} /></div>
                    <div className="form-group" style={{ flex: 1 }}>{i === 0 && <label>Valor (R$)</label>}<input className="form-control" inputMode="decimal" value={l.valor} onChange={e => linhaCat(i, { valor: e.target.value })} /></div>
                    <div className="form-group" style={{ flex: 2 }}>{i === 0 && <label>Detalhe (opcional)</label>}<input className="form-control" value={l.descricao} placeholder="Ex.: Uber, almoço cliente" onChange={e => linhaCat(i, { descricao: e.target.value })} /></div>
                    {modalCat.linhas.length > 1 && (
                      <div className="form-group" style={{ flex: '0 0 auto' }}><button type="button" className="icon-btn danger" aria-label="Remover linha" onClick={() => setModalCat(m => ({ ...m, linhas: m.linhas.filter((_, j) => j !== i) }))}>×</button></div>
                    )}
                  </div>
                ))}
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setModalCat(m => ({ ...m, linhas: [...m.linhas, { categoria_id: '', valor: falta > 0 ? falta.toFixed(2).replace('.', ',') : '', descricao: '' }] }))}><IconeMais /> Dividir em mais uma categoria</button>
                  {modalCat.linhas.length > 1 && (
                    <span className="sub-text" style={{ color: Math.abs(falta) >= 0.01 ? 'var(--danger)' : undefined }}>
                      {Math.abs(falta) < 0.01 ? 'Soma fecha com o total ✓' : falta > 0 ? `Faltam ${fmt(falta)}` : `Passou ${fmt(-falta)} do total`}
                    </span>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalCat(null)}>Cancelar</button>
                <button type="button" className="btn btn-primary" disabled={salvando || (modalCat.linhas.length > 1 && Math.abs(falta) >= 0.01)} onClick={salvarCategorias}>{salvando ? 'Salvando…' : 'Salvar'}</button>
              </div>
            </div>
          );
        })()}
      </div>

      {/* ── Plano de contas ── */}
      <div className={`modal-overlay ${modalPlano ? 'active' : ''}`}>
        {modalPlano && plano && (
          <div className="modal" style={{ width: '680px' }}>
            <div className="modal-header"><h2>Plano de contas</h2><button type="button" className="close-modal" onClick={() => setModalPlano(false)}>&times;</button></div>
            <div className="modal-body">
              <p className="sub-text" style={{ marginBottom: '12px' }}>Edite o nome direto na tabela. Categoria desativada some das listas, mas continua nas contas que já a usam.</p>
              <div className="table-container" style={{ marginBottom: '14px' }}>
                <table>
                  <thead><tr><th>Grupo</th><th>Categoria</th><th>Contas</th><th>Ativa</th></tr></thead>
                  <tbody>
                    {plano.map(c => (
                      <tr key={c.id} style={{ opacity: c.ativo ? 1 : 0.55 }}>
                        <td><input className="form-control" defaultValue={c.grupo} onBlur={e => { const v = e.target.value.trim(); if (v && v !== c.grupo) salvarCat(c.id, { grupo: v }); }} /></td>
                        <td><input className="form-control" defaultValue={c.nome} onBlur={e => { const v = e.target.value.trim(); if (v && v !== c.nome) salvarCat(c.id, { nome: v }); }} /></td>
                        <td className="sub-text">{contas.filter(x => x.status !== 'Cancelado' && (x.categoria_id === c.id || rateios?.[x.id]?.some(r => r.categoria_id === c.id))).length}</td>
                        <td><input type="checkbox" aria-label={`Ativa: ${nomeCat(c)}`} checked={c.ativo} onChange={e => salvarCat(c.id, { ativo: e.target.checked })} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <form className="form-row" onSubmit={adicionarCat} style={{ alignItems: 'flex-end' }}>
                <div className="form-group"><label>Grupo</label>
                  <input className="form-control" list="grupos-plano" value={novaCat.grupo} onChange={e => setNovaCat({ ...novaCat, grupo: e.target.value })} placeholder="Ex.: Administrativo" />
                  <datalist id="grupos-plano">{[...new Set(plano.map(c => c.grupo))].map(g => <option key={g} value={g} />)}</datalist>
                </div>
                <div className="form-group"><label>Nova categoria</label><input className="form-control" value={novaCat.nome} onChange={e => setNovaCat({ ...novaCat, nome: e.target.value })} placeholder="Ex.: Aluguel" /></div>
                <div className="form-group" style={{ flex: '0 0 auto' }}><button type="submit" className="btn btn-primary"><IconeMais /> Adicionar</button></div>
              </form>
            </div>
            <div className="modal-footer"><button type="button" className="btn btn-secondary" onClick={() => setModalPlano(false)}>Fechar</button></div>
          </div>
        )}
      </div>
    </section>
  );
}
