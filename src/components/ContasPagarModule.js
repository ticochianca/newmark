"use client";

// Contas a pagar: programação de pagamentos e recorrências. A conciliação com as saídas do Inter acontece sozinha
// todo dia; o que ficar sem par é tratado na tela Extrato (onde também fica o plano de contas).
// Status: Programado (a pagar) → Pago (comprovante recebido, aguardando conciliação) → Conciliado (achado no extrato).
// "Muito provável": o Teco achou a saída do extrato mas não tinha certeza para dar baixa (juros, valor estimado,
// só nome/CNPJ + valor + data…). Fica destacado aqui para o Administrador confirmar ou recusar.
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiFetch';
import { IconeMais, IconeLapis, IconeCalendario } from '@/components/Icones';
import { sugerirCategoria, totalDaConta } from '@/lib/contasPagar.mjs';
import { SelectCategoria, ModalCategorias, ModalPlanoContas, carregarPlanoERateios } from '@/components/PlanoContasUI';
import RecorrentesMapa from '@/components/RecorrentesMapa';
import { competenciaDespesa, rotuloPeriodo } from '@/lib/dre.mjs';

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
  { k: 'provaveis', label: 'Muito prováveis' },
  { k: 'conciliadas', label: 'Conciliadas' },
  { k: 'todas', label: 'Todas' },
];
const CONTA_VAZIA = { favorecido: '', favorecido_doc: '', descricao: '', valor: '', vencimento: '', forma: 'boleto', codigo_barras: '', pix_chave: '', observacao: '', categoria_id: '' };
const MEIOS = { boleto: 'boleto', pix: 'Pix', debito: 'débito', transferencia: 'transferência', outro: 'saída' };
const REC_VAZIA = { favorecido: '', favorecido_doc: '', descricao: '', valor: '', valor_variavel: false, dia_vencimento: '', forma: 'boleto', pix_chave: '', inicio: '', fim: '', ativo: true, categoria_id: '' };

function situacao(c) {
  if (c.ajuste) return { txt: 'Ajuste, sem pagamento', cls: 'state-ok' };
  if (c.status === 'Programado') return c.vencimento < hoje() ? { txt: 'Vencida', cls: 'state-late' } : { txt: 'A pagar', cls: 'state-todo' };
  if (c.status === 'Pago') return { txt: 'Paga, aguardando conciliação', cls: 'state-wait' };
  if (c.status === 'Conciliado') return { txt: 'Conciliada', cls: 'state-ok' };
  return { txt: 'Cancelada', cls: 'state-todo' };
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

export default function ContasPagarModule({ permissao = 'ver_tudo', admin = false }) {
  const podeAlterar = permissao === 'alterar';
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

  const [plano, setPlano] = useState(null); // null = migration_plano_contas.sql ainda não rodou
  const [filtroCat, setFiltroCat] = useState('');

  const [rateios, setRateios] = useState(null); // conta_id → [{categoria_id, valor, descricao}]; null = sem migration
  const [modalCat, setModalCat] = useState(null); // conta cujas categorias estão sendo editadas
  const [modalPlano, setModalPlano] = useState(false);
  const [decidindo, setDecidindo] = useState(null); // sugestão "Muito provável" em andamento (conta_id)
  const [lotes, setLotes] = useState(null); // contas divididas em pagamentos; null = migration_contas_lote.sql ainda não rodou
  const [lotesAbertos, setLotesAbertos] = useState(() => new Set());
  const [modalLote, setModalLote] = useState(null); // { id?, titulo, categoria_id, vencimento, estimativa, partes: [{ id?, favorecido, favorecido_doc, valor, status }] }

  const carregar = useCallback(async () => {
    const [{ data, error }, { data: recs }, pr, lts] = await Promise.all([
      supabase.from('contas_pagar').select('*').order('vencimento', { ascending: true }),
      supabase.from('contas_recorrentes').select('*').order('favorecido'),
      carregarPlanoERateios(),
      supabase.from('contas_pagar_lotes').select('*'),
    ]);
    setLotes(lts.error ? null : lts.data || []);
    setPlano(pr.plano);
    setRateios(pr.rateios);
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
    setModalConta({ ...CONTA_VAZIA, ...c, valor: String(c.valor).replace('.', ','), favorecido_doc: c.favorecido_doc || '', codigo_barras: c.codigo_barras || '', pix_chave: c.pix_chave || '', descricao: c.descricao || '', observacao: c.observacao || '', categoria_id: c.categoria_id || '', estimativa: !!c.valor_estimado, competencia: c.competencia || '' });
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
    if (original?.valor_estimado) campos.valor_estimado = !!modalConta.estimativa; // desmarcado = valor confirmado, some a tag
    // mês de competência: só grava se mudou (a coluna pode não existir antes de rodar migration_competencia_contas.sql)
    if ((modalConta.competencia || '') !== (original?.competencia || '')) campos.competencia = modalConta.competencia || null;
    const r = modalConta.id
      ? await supabase.from('contas_pagar').update(campos).eq('id', modalConta.id).select('id').single()
      : await supabase.from('contas_pagar').insert({ ...campos, origem: 'painel' }).select('id').single();
    if (r.error) {
      setSalvando(false);
      if ('competencia' in campos && /competencia/.test(r.error.message)) return alert('Para gravar o mês de competência, rode antes o migration_competencia_contas.sql no Supabase.');
      return alert('Erro ao salvar: ' + r.error.message);
    }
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

  // ── Muito provável (sugestão do Teco) ───────────────────────────────────
  // Só vale para conta em aberto e saída que ainda não foi usada em outra conta
  const usadas = new Set(contas.filter(c => c.extrato_id).map(c => c.extrato_id));
  const sugestaoDe = (c) => {
    const sg = c.sugestao_conciliacao;
    return sg?.transacao_id && ['Programado', 'Pago'].includes(c.status) && !c.extrato_id && !usadas.has(sg.transacao_id) ? sg : null;
  };
  const provaveis = contas.filter(sugestaoDe);
  const decidirSugestao = async (c, confirmar) => {
    const sg = sugestaoDe(c);
    const txt = `${c.favorecido} (${fmt(c.valor)}, venc. ${fmtData(c.vencimento)})\n↔ saída de ${fmt(sg.valor_centavos / 100)} em ${fmtData(sg.data_liquidacao)}`;
    if (!confirm(confirmar ? `Confirmar a conciliação?\n\n${txt}\n\nA conta fica paga com a data e o valor do extrato.` : `Essa saída NÃO é essa conta?\n\n${txt}\n\nA sugestão some e não volta a ser feita para essa conta.`)) return;
    setDecidindo(c.id);
    const res = await apiFetch('/api/contas-pagar/conciliacao', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acao: confirmar ? 'confirmar_sugestao' : 'recusar_sugestao', conta_id: c.id }),
    });
    const json = await res.json().catch(() => ({}));
    setDecidindo(null);
    if (!res.ok) alert('Não deu certo: ' + (json.error || res.status) + (confirmar ? '\n\nSe a saída não é mais válida, use “Não é”.' : ''));
    carregar();
  };
  const linhaSugestao = (sg) => [
    `${MEIOS[sg.meio_pagamento] || 'saída'} de ${fmt(sg.valor_centavos / 100)} em ${fmtData(sg.data_liquidacao)}`,
    sg.descricao, sg.motivo_texto,
  ].filter(Boolean).join(' · ');

  // ── Conta dividida em pagamentos (lote) ─────────────────────────────────
  // Cada parte é uma conta a pagar normal (paga e concilia sozinha); o lote agrupa. Partes já pagas não mudam aqui.
  const partesDoLote = (id) => contas.filter(c => c.lote_id === id && c.status !== 'Cancelado');
  const abrirLote = (lote) => {
    if (!lote) return setModalLote({ titulo: '', categoria_id: '', vencimento: '', estimativa: false, partes: [{ favorecido: '', favorecido_doc: '', valor: '' }, { favorecido: '', favorecido_doc: '', valor: '' }] });
    const ps = partesDoLote(lote.id);
    setModalLote({ id: lote.id, titulo: lote.titulo, categoria_id: lote.categoria_id || '', vencimento: lote.vencimento || ps[0]?.vencimento || '', observacao: lote.observacao || '',
      estimativa: ps.some(c => c.valor_estimado),
      partes: ps.map(c => ({ id: c.id, favorecido: c.favorecido, favorecido_doc: c.favorecido_doc || '', valor: String(c.ajuste ? 0 : c.valor_pago || c.valor).replace('.', ','), status: c.status, ajuste: !!c.ajuste, vencimento: c.vencimento })) });
  };
  const salvarLote = async (e) => {
    e.preventDefault();
    const m = modalLote;
    const partes = m.partes.filter(p => p.id || p.favorecido.trim() || lerValor(p.valor) > 0);
    const valorDe = (p) => (String(p.valor).trim() === '' ? NaN : lerValor(p.valor));
    if (!m.titulo.trim()) return alert('Informe o título (ex.: Distribuição de lucros — jan/27).');
    if (!m.vencimento) return alert('Informe a data do pagamento.');
    if (!partes.length) return alert('Inclua pelo menos uma pessoa.');
    for (const p of partes) if (!p.favorecido.trim() || !(valorDe(p) >= 0)) return alert('Cada parte precisa de favorecido e valor (0 = ajuste sem pagamento).');
    setSalvando(true);
    const agora = new Date().toISOString();
    let loteId = m.id;
    const dadosLote = { titulo: m.titulo.trim(), vencimento: m.vencimento, observacao: (m.observacao || '').trim() || null, ...(m.id ? {} : { categoria_id: m.categoria_id || null }) };
    const r = m.id ? await supabase.from('contas_pagar_lotes').update(dadosLote).eq('id', m.id) : await supabase.from('contas_pagar_lotes').insert(dadosLote).select('id').single();
    if (r.error) { setSalvando(false); return alert('Erro ao salvar: ' + r.error.message); }
    if (!m.id) loteId = r.data.id;
    const categoria = m.id ? lotes.find(l => l.id === m.id)?.categoria_id : m.categoria_id;
    const erros = [];
    for (const p of partes) {
      if (p.id && p.status !== 'Programado' && !p.ajuste) continue; // já paga: fica como está
      // valor 0 = ajuste sem pagamento (só a divisão, ex.: distribuição abatida da antecipação); não espera Pix
      const zero = valorDe(p) === 0;
      const campos = { favorecido: p.favorecido.trim(), favorecido_doc: digitos(p.favorecido_doc) || null, valor: valorDe(p), vencimento: m.vencimento,
        valor_estimado: zero ? false : !!m.estimativa, descricao: m.titulo.trim(), updated_at: agora,
        ...(zero ? { ajuste: true, status: 'Conciliado', data_pagamento: m.vencimento, valor_pago: 0, metodo_conciliacao: 'manual' }
          : p.ajuste ? { ajuste: false, status: 'Programado', data_pagamento: null, valor_pago: null, metodo_conciliacao: null } : {}) };
      const q = p.id
        ? await supabase.from('contas_pagar').update(campos).eq('id', p.id)
        : await supabase.from('contas_pagar').insert({ ...campos, forma: 'pix', origem: 'painel', lote_id: loteId, ...comCategoria(categoria) });
      if (q.error) erros.push(`${p.favorecido}: ${q.error.message}`);
    }
    // partes tiradas da divisão (só as que ainda estavam a pagar) são canceladas
    const ficam = new Set(partes.filter(p => p.id).map(p => p.id));
    for (const c of (m.id ? partesDoLote(m.id) : [])) {
      if (c.status === 'Programado' && !ficam.has(c.id)) {
        const q = await supabase.from('contas_pagar').update({ status: 'Cancelado', updated_at: agora }).eq('id', c.id);
        if (q.error) erros.push(`${c.favorecido}: ${q.error.message}`);
      }
    }
    setSalvando(false);
    if (erros.length) alert('Algumas partes não foram salvas:\n' + erros.join('\n'));
    setModalLote(null);
    carregar();
  };
  const cancelarLote = async (lote) => {
    const abertas = partesDoLote(lote.id).filter(c => c.status === 'Programado');
    if (!abertas.length) return;
    if (!confirm(`Cancelar ${lote.titulo}? ${abertas.length} pagamento(s) a pagar serão cancelados (os já pagos ficam).`)) return;
    const { error } = await supabase.from('contas_pagar').update({ status: 'Cancelado', updated_at: new Date().toISOString() }).in('id', abertas.map(c => c.id));
    if (error) return alert('Erro: ' + error.message);
    carregar();
  };

  // ── Lista ───────────────────────────────────────────────────────────────
  const termo = busca.trim().toLowerCase();
  const visiveis = contas.filter(c => {
    if (filtro === 'provaveis' && !sugestaoDe(c)) return false;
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

  const linhaConta = (c, parte = false) => {
              const s = situacao(c);
              const sg = sugestaoDe(c);
              return (
                <tr key={c.id} className={[sg ? 'row-provavel' : '', parte ? 'row-parte' : ''].filter(Boolean).join(' ') || undefined}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtData(c.vencimento)}</td>
                  <td>
                    <div style={{ fontWeight: 700, color: 'var(--secondary)' }}>{parte && <span className="parte-seta" aria-hidden="true">↳ </span>}{c.favorecido}</div>
                    <div className="sub-text">
                      {rateios?.[c.id]?.length ? (
                        <span className={`tag ${Math.abs(rateios[c.id].reduce((t, r) => t + r.valor, 0) - totalDaConta(c)) >= 0.01 ? 'tag-warn' : 'tag-neutral'}`}
                          title={rateios[c.id].map(r => `${catPorId(r.categoria_id)?.grupo} > ${catPorId(r.categoria_id)?.nome}: ${fmt(r.valor)}`).join('\n')
                            + (Math.abs(rateios[c.id].reduce((t, r) => t + r.valor, 0) - totalDaConta(c)) >= 0.01 ? '\n⚠ a soma não fecha com o valor da conta' : '')}>
                          Dividida em {rateios[c.id].length}
                        </span>
                      ) : catPorId(c.categoria_id) && <span style={{ color: 'var(--text-main)' }}><strong>{catPorId(c.categoria_id).grupo}</strong> &gt; {catPorId(c.categoria_id).nome}</span>}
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
                    {c.data_pagamento && <div className="sub-text">pago em {fmtData(c.data_pagamento)}{c.metodo_conciliacao === 'automatico' ? ' · conciliado automaticamente' : c.metodo_conciliacao === 'agente' ? ' · baixa pelo Teco' : ''}</div>}
                    {sg && <div><span className="tag tag-info" title={linhaSugestao(sg)}>Muito provável</span></div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {c.documento_url && <a className="file-link" href={c.documento_url} target="_blank" rel="noopener noreferrer">Boleto</a>}
                    {c.documento_url && c.comprovante_url && ' · '}
                    {c.comprovante_url && <a className="file-link" href={c.comprovante_url} target="_blank" rel="noopener noreferrer">Comprovante</a>}
                    {!c.documento_url && !c.comprovante_url && <span className="sub-text">—</span>}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {podeAlterar && <>{sg && <>
                      <button type="button" className="btn btn-primary" style={{ padding: '4px 10px', fontSize: '13px' }} disabled={decidindo === c.id} title={linhaSugestao(sg)} onClick={() => decidirSugestao(c, true)}>Confirmar</button>
                      <button type="button" className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '13px', margin: '0 6px' }} disabled={decidindo === c.id} onClick={() => decidirSugestao(c, false)}>Não é</button>
                    </>}
                    {c.status === 'Programado' && !sg && <button type="button" className="btn btn-primary" style={{ padding: '4px 10px', fontSize: '13px' }} onClick={() => abrirPagar(c)}>Pagar</button>}
                    {c.status === 'Pago' && <button type="button" className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '13px' }} onClick={() => abrirPagar(c)}>Comprovante</button>}
                    {plano && rateios && c.status !== 'Cancelado' && (
                      <button type="button" className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '13px', marginLeft: '6px' }} title="Categoria ou divisão em várias categorias" onClick={() => setModalCat(c)}>Categorias</button>
                    )}
                    {['Programado', 'Pago'].includes(c.status) && (
                      <button type="button" className="icon-btn" aria-label={`Editar conta de ${c.favorecido}`} title="Editar" onClick={() => abrirEditar(c)}><IconeLapis /></button>
                    )}
                    {c.status === 'Programado' && (
                      <button type="button" className="icon-btn danger" aria-label={`Cancelar conta de ${c.favorecido}`} title="Cancelar" onClick={() => cancelarConta(c)}>×</button>
                    )}</>}
                  </td>
                </tr>
              );
  };
  // Linhas da tabela: contas de um lote aparecem juntas, abaixo de uma linha-resumo (no lugar da primeira parte visível)
  const linhasTabela = () => {
    const out = [];
    const feitos = new Set();
    for (const c of visiveis) {
      const lote = c.lote_id && lotes?.find(l => l.id === c.lote_id);
      if (!lote) { out.push(linhaConta(c)); continue; }
      if (feitos.has(lote.id)) continue;
      feitos.add(lote.id);
      const ps = partesDoLote(lote.id);
      const mostradas = visiveis.filter(x => x.lote_id === lote.id);
      const total = ps.reduce((t, x) => t + Number(x.valor_pago || x.valor), 0);
      const pagas = ps.filter(x => x.status !== 'Programado').length;
      const aberto = lotesAbertos.has(lote.id);
      const cat = catPorId(lote.categoria_id);
      const venc = lote.vencimento || ps[0]?.vencimento;
      const vencida = ps.some(x => x.status === 'Programado' && x.vencimento < hoje());
      out.push(
        <tr key={`lote-${lote.id}`} className="row-lote">
          <td style={{ whiteSpace: 'nowrap' }}>{fmtData(venc)}</td>
          <td>
            <button type="button" className="lote-toggle" aria-expanded={aberto} onClick={() => setLotesAbertos(s0 => { const n = new Set(s0); if (n.has(lote.id)) n.delete(lote.id); else n.add(lote.id); return n; })}>
              <span aria-hidden="true">{aberto ? '▾' : '▸'}</span> {lote.titulo}
            </button>
            <div className="sub-text">
              {cat && <span style={{ color: 'var(--text-main)' }}><strong>{cat.grupo}</strong> &gt; {cat.nome} · </span>}
              {ps.length} pagamento{ps.length > 1 ? 's' : ''}: {ps.map(x => `${x.favorecido.split(' ')[0]} ${fmt(x.valor_pago || x.valor)}`).join(' · ')}
            </div>
          </td>
          <td className="money">
            <span className="cur">R$</span>{total.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            {ps.some(x => x.valor_estimado) && <div><span className="tag tag-warn" title="Valor previsto; edite a divisão quando souber o valor real">Estimativa</span></div>}
          </td>
          <td className="sub-text" style={{ color: 'var(--text-main)' }}>Dividida</td>
          <td><span className={`state ${pagas === ps.length ? 'state-ok' : vencida ? 'state-late' : 'state-todo'}`}>{pagas === ps.length ? 'Tudo pago' : vencida ? 'Vencida' : 'A pagar'}</span>
            <div className="sub-text">{pagas} de {ps.length} pago{pagas === 1 ? '' : 's'}</div></td>
          <td><span className="sub-text">—</span></td>
          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
            {podeAlterar && <button type="button" className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '13px' }} onClick={() => abrirLote(lote)}>Editar divisão</button>}
            {podeAlterar && ps.some(x => x.status === 'Programado') && <button type="button" className="icon-btn danger" aria-label={`Cancelar ${lote.titulo}`} title="Cancelar o que falta pagar" onClick={() => cancelarLote(lote)}>×</button>}
          </td>
        </tr>
      );
      if (aberto) mostradas.forEach(x => out.push(linhaConta(x, true)));
    }
    return out;
  };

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

      {provaveis.length > 0 && (
        <div className="attention attention-provavel">
          <div className="attention-head">
            <h3>Muito prováveis</h3>
            <span className="sub">O Teco achou o pagamento no extrato, mas não tinha certeza para dar baixa sozinho. Confirme ou recuse.</span>
          </div>
          {provaveis.map(c => {
            const sg = sugestaoDe(c);
            return (
              <div key={c.id} className="att-row">
                <span className="kind kind-contract">Muito provável</span>
                <div className="att-main">
                  <span className="att-title">{c.favorecido} · {fmt(c.valor_pago || c.valor)} · venc. {fmtData(c.vencimento)}{c.valor_estimado ? ' (estimativa)' : ''}</span>
                  <span className="att-meta">↔ {linhaSugestao(sg)}{sg.observacao ? ` · Teco: ${sg.observacao}` : ''}</span>
                </div>
                {podeAlterar && <div className="att-actions">
                  <button type="button" className="btn btn-primary" disabled={decidindo === c.id} onClick={() => decidirSugestao(c, true)}>Confirmar</button>
                  <button type="button" className="btn btn-secondary" disabled={decidindo === c.id} onClick={() => decidirSugestao(c, false)}>Não é</button>
                </div>}
              </div>
            );
          })}
        </div>
      )}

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
        {admin && plano && <button type="button" className="btn btn-secondary" onClick={() => setModalPlano(true)}>Plano de contas</button>}
        <button type="button" className="btn btn-secondary" onClick={() => setModalRec(true)}><IconeCalendario /> Recorrentes ({recorrentes.filter(r => r.ativo).length})</button>
        {podeAlterar && lotes && <button type="button" className="btn btn-secondary" onClick={() => abrirLote(null)} title="Uma conta paga em vários Pix (distribuição de lucros, variável…)"><IconeMais /> Conta dividida</button>}
        {podeAlterar && <button type="button" className="btn btn-primary" onClick={abrirNova}><IconeMais /> Nova conta</button>}
      </div>

      <div className="seg" role="group" aria-label="Filtrar contas">
        {FILTROS.map(f => (
          <button key={f.k} type="button" aria-pressed={filtro === f.k} onClick={() => setFiltro(f.k)}>
            {f.label}{f.k === 'abertas' && vencidas.length > 0 && <span className="n">{vencidas.length}</span>}
            {f.k === 'provaveis' && provaveis.length > 0 && <span className="n" style={{ color: 'var(--info)' }}>{provaveis.length}</span>}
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
            ) : linhasTabela()}
          </tbody>
        </table>
      </div>

      {/* ── Conta dividida em pagamentos (lote) ── */}
      <div className={`modal-overlay ${modalLote ? 'active' : ''}`}>
        {modalLote && (() => {
          const m = modalLote;
          const setParte = (i, campo, v) => setModalLote({ ...m, partes: m.partes.map((p, j) => (j === i ? { ...p, [campo]: v } : p)) });
          const total = m.partes.reduce((t, p) => t + (lerValor(p.valor) || 0), 0);
          return (
            <div className="modal" style={{ width: '680px' }}>
              <div className="modal-header"><h2>{m.id ? 'Editar divisão' : 'Nova conta dividida em pagamentos'}</h2><button type="button" className="close-modal" onClick={() => setModalLote(null)}>&times;</button></div>
              <form onSubmit={salvarLote}>
                <div className="modal-body">
                  <p className="sub-text" style={{ marginBottom: '12px' }}>Uma conta paga em vários Pix, um por pessoa. Cada pagamento concilia com o próprio Pix no extrato. Valor 0 = ajuste sem pagamento (ex.: a parte toda abatida da antecipação) — depois divida em “Categorias”.</p>
                  <div className="form-row">
                    <div className="form-group" style={{ flex: 2 }}><label>Título *</label><input className="form-control" value={m.titulo} onChange={e => setModalLote({ ...m, titulo: e.target.value })} placeholder="Ex.: Distribuição de lucros — jan/27" required /></div>
                    <div className="form-group"><label>Data do pagamento *</label><input type="date" className="form-control" value={m.vencimento} onChange={e => setModalLote({ ...m, vencimento: e.target.value })} required /></div>
                  </div>
                  {!m.id && plano && <div className="form-group"><label>Categoria</label><SelectCategoria plano={plano} value={m.categoria_id} onChange={v => setModalLote({ ...m, categoria_id: v })} /></div>}
                  <table className="lote-partes">
                    <thead><tr><th>Favorecido</th><th>CPF/CNPJ</th><th style={{ textAlign: 'right' }}>Valor (R$)</th><th><span className="sr-only">Ações</span></th></tr></thead>
                    <tbody>
                      {m.partes.map((p, i) => {
                        const travada = p.id && p.status !== 'Programado' && !p.ajuste;
                        return (
                          <tr key={p.id || `n${i}`}>
                            <td><input className="form-control" value={p.favorecido} disabled={travada} onChange={e => setParte(i, 'favorecido', e.target.value)} placeholder="Nome" /></td>
                            <td><input className="form-control" value={p.favorecido_doc} disabled={travada} onChange={e => setParte(i, 'favorecido_doc', e.target.value)} placeholder="Ajuda a conciliar" /></td>
                            <td><input className="form-control" style={{ textAlign: 'right' }} inputMode="decimal" value={p.valor} disabled={travada} onChange={e => setParte(i, 'valor', e.target.value)} /></td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {travada ? <span className="tag tag-neutral" title="Já paga — não muda aqui">paga</span>
                                : <button type="button" className="icon-btn danger" aria-label={`Tirar ${p.favorecido || 'esta parte'}`} title="Tirar da divisão" onClick={() => setModalLote({ ...m, partes: m.partes.filter((_, j) => j !== i) })}>×</button>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot><tr>
                      <td colSpan={2}><button type="button" className="btn btn-secondary btn-sm" onClick={() => setModalLote({ ...m, partes: [...m.partes, { favorecido: '', favorecido_doc: '', valor: '' }] })}><IconeMais /> Pessoa</button></td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmt(total)}</td><td />
                    </tr></tfoot>
                  </table>
                  <label className="check-label" style={{ marginTop: '12px' }}><input type="checkbox" checked={!!m.estimativa} onChange={e => setModalLote({ ...m, estimativa: e.target.checked })} /> Valores ainda são estimativa</label>
                  <div className="form-group" style={{ marginTop: '12px' }}><label>Observação</label><input className="form-control" value={m.observacao || ''} onChange={e => setModalLote({ ...m, observacao: e.target.value })} /></div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setModalLote(null)}>Fechar</button>
                  <button type="submit" className="btn btn-primary" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</button>
                </div>
              </form>
            </div>
          );
        })()}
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
                  <div className="form-group"><label>Valor (R$) *</label><input className="form-control" inputMode="decimal" value={modalConta.valor} onChange={e => setModalConta({ ...modalConta, valor: e.target.value, estimativa: false })} required /></div>
                  <div className="form-group"><label>Vencimento *</label><input type="date" className="form-control" value={modalConta.vencimento} onChange={e => setModalConta({ ...modalConta, vencimento: e.target.value })} required /></div>
                  <div className="form-group"><label>Forma</label>
                    <select className="form-control" value={modalConta.forma} onChange={e => setModalConta({ ...modalConta, forma: e.target.value })}>
                      {Object.entries(FORMAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </div>
                {contas.find(c => c.id === modalConta.id)?.valor_estimado && (
                  <label className="check-label" style={{ marginBottom: '12px' }}><input type="checkbox" checked={!!modalConta.estimativa} onChange={e => setModalConta({ ...modalConta, estimativa: e.target.checked })} /> Valor ainda é estimativa (desmarque quando for o valor certo — some a tag)</label>
                )}
                </div>
                {(() => {
                  const cat = (plano || []).find(p => p.id === modalConta.categoria_id);
                  const auto = modalConta.vencimento ? competenciaDespesa(modalConta.vencimento, cat).slice(0, 7) : null;
                  return (
                    <div className="form-group">
                      <label>Mês de competência (DRE)</label>
                      <div className="cp-comp">
                        <input type="month" className="form-control" value={modalConta.competencia || ''} onChange={e => setModalConta({ ...modalConta, competencia: e.target.value })} />
                        {modalConta.competencia
                          ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModalConta({ ...modalConta, competencia: '' })}>Usar automático{auto ? ` (${rotuloPeriodo(auto)})` : ''}</button>
                          : <span className="sub-text">Automático{auto ? `: ${rotuloPeriodo(auto)}` : ''}{auto && modalConta.vencimento.slice(0, 7) !== auto ? ' (regra da categoria)' : ''}</span>}
                      </div>
                    </div>
                  );
                })()}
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
          <div className={`modal${recForm ? '' : ' rmap-modal'}`} style={recForm ? { width: '760px' } : undefined}>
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
                  <p className="sub-text" style={{ marginBottom: '12px' }}>Organizado como a DRE. Cada mês mostra se o pagamento foi feito, está a vencer ou ficou para trás. As contas dos próximos 3 meses são criadas automaticamente todo dia, na sincronização com o Inter.</p>
                  <RecorrentesMapa
                    recorrentes={recorrentes}
                    contas={contas}
                    rateios={rateios}
                    plano={plano}
                    hoje={hoje()}
                    onMudou={podeAlterar ? carregar : null}
                    onEditar={podeAlterar ? r => setRecForm({ ...REC_VAZIA, ...r, valor: String(r.valor).replace('.', ','), favorecido_doc: r.favorecido_doc || '', descricao: r.descricao || '', pix_chave: r.pix_chave || '', fim: r.fim || '', categoria_id: r.categoria_id || '' }) : null}
                  />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setModalRec(false)}>Fechar</button>
                  {podeAlterar && <button type="button" className="btn btn-primary" onClick={() => setRecForm({ ...REC_VAZIA, inicio: hoje() })}><IconeMais /> Nova recorrente</button>}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {modalPlano && plano && (
        <ModalPlanoContas plano={plano} onClose={() => setModalPlano(false)} onChanged={carregar} />
      )}
      {modalCat && plano && (
        <ModalCategorias conta={modalCat} rateioAtual={rateios?.[modalCat.id]} plano={plano} podeRatear={!!rateios}
          onClose={() => setModalCat(null)} onSaved={() => { setModalCat(null); carregar(); }} />
      )}
    </section>
  );
}
