"use client";

// Editor do plano de contas (só Administrador; RLS garante no banco). Dois níveis: CATEGORIAS (plano_grupos) e
// SUBCATEGORIAS (plano_contas), com nomes que não se repetem. Árvore à esquerda (busca, arrastar e soltar,
// Alt+↑/↓), painel à direita (renomear, mover, uso e gasto em 12 meses, mesclar, desativar, apagar).
// Regras puras em src/lib/planoContas.mjs; estrutura em migration_plano_hierarquia.sql.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { IconeMais, IconeLapis } from '@/components/Icones';
import {
  normalizarNome, erroDeNome, montarArvore, moverSub, moverGrupo, passoSub, passoGrupo, alteracoesDeOrdem, usoPorSubcategoria,
} from '@/lib/planoContas.mjs';

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtCurto = (v) => (v >= 1000 ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : fmt(v));
const fmtData = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('pt-BR') : '—');
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Recife' });
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Campo de nome que salva com Enter (ou ao sair) e cancela com Esc
function NomeEditavel({ valor, onSalvar, rotulo, grande = false }) {
  const [texto, setTexto] = useState(valor);
  const [erro, setErro] = useState(null);
  const salvando = useRef(false);
  const salvar = async () => {
    if (texto.trim() === valor || salvando.current) { if (texto.trim() === valor) setErro(null); return; }
    salvando.current = true;
    const e = await onSalvar(texto.trim());
    salvando.current = false;
    setErro(e || null);
  };
  return (
    <div className="pcx-nome-edit">
      <input className={`pcx-titulo-input${grande ? ' grande' : ''}`} value={texto} aria-label={rotulo} aria-invalid={!!erro}
        onChange={e => { setTexto(e.target.value); setErro(null); }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); salvar(); } if (e.key === 'Escape') { setTexto(valor); setErro(null); e.currentTarget.blur(); } }}
        onBlur={salvar} />
      <IconeLapis aria-hidden="true" className="pcx-lapis" />
      {erro && <div className="pcx-erro" role="alert">{erro}</div>}
    </div>
  );
}

// Lê o plano e o uso de cada subcategoria; { falta } quando a migração ainda não rodou
async function buscar() {
  const [g, s, c, r, rec] = await Promise.all([
    supabase.from('plano_grupos').select('*').order('ordem'),
    supabase.from('plano_contas').select('*').order('ordem'),
    supabase.from('contas_pagar').select('id, categoria_id, valor, valor_pago, status, favorecido, descricao, vencimento, data_pagamento'),
    supabase.from('contas_pagar_rateio').select('conta_id, categoria_id, valor'),
    supabase.from('contas_recorrentes').select('id, categoria_id'),
  ]);
  if (g.error || s.error || (s.data || []).some(x => !('grupo_id' in x))) {
    return { falta: 'Para editar o plano em categorias e subcategorias, rode migration_plano_hierarquia.sql no SQL Editor do Supabase e abra de novo.' };
  }
  return { dados: { grupos: g.data || [], subs: s.data || [], uso: usoPorSubcategoria({ contas: c.data || [], rateios: r.data || [], recorrentes: rec.data || [], hoje: hoje() }) } };
}

export function ModalPlanoContas({ onClose, onChanged }) {
  const [dados, setDados] = useState(null);       // { grupos, subs, uso }
  const [falta, setFalta] = useState(null);       // mensagem quando a migração não rodou
  const [sel, setSel] = useState(null);           // { tipo: 'grupo'|'sub', id }
  const [busca, setBusca] = useState('');
  const [verInativas, setVerInativas] = useState(false);
  const [fechados, setFechados] = useState({});   // grupo_id → recolhido
  const [arraste, setArraste] = useState(null);   // { tipo, id }
  const [alvo, setAlvo] = useState(null);         // id sobre o qual está soltando
  const [novaSubEm, setNovaSubEm] = useState(null); // grupo_id com campo de nova subcategoria aberto na árvore
  const [novaCat, setNovaCat] = useState(null);   // texto da nova categoria (null = fechado)
  const [aviso, setAviso] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const mudou = useRef(false);

  const aplicar = (r) => { if (r.falta) setFalta(r.falta); else setDados(r.dados); };
  const carregar = useCallback(async () => aplicar(await buscar()), []);
  useEffect(() => { buscar().then(aplicar); }, []);

  const fechar = () => { if (mudou.current) onChanged?.(); onClose(); };
  const avisar = (tipo, texto) => {
    setAviso({ tipo, texto });
    if (tipo === 'ok') setTimeout(() => setAviso(a => (a?.texto === texto ? null : a)), 2600);
  };
  // Roda gravações e recarrega; devolve a mensagem de erro (ou null)
  const gravar = async (fn, ok) => {
    setOcupado(true);
    let erro = null;
    try {
      const rs = await fn();
      erro = [rs].flat().find(x => x?.error)?.error?.message || null;
    } catch (e) { erro = e.message; }
    if (erro && /duplicate|unique/i.test(erro)) erro = 'Esse nome já existe no plano.';
    await carregar();
    setOcupado(false);
    if (erro) { avisar('erro', 'Não salvou: ' + erro); return erro; }
    mudou.current = true;
    if (ok) avisar('ok', ok);
    return null;
  };

  const arvore = useMemo(() => (dados ? montarArvore(dados.grupos, dados.subs) : []), [dados]);
  const usoSub = (id) => dados?.uso[id] || { n: 0, todos: 0, total12: 0, recorrentes: 0, ultimo: null, recentes: [] };
  const usoGrupo = (g) => g.subs.reduce((t, s) => { const u = usoSub(s.id); return { n: t.n + u.n, total12: t.total12 + u.total12 }; }, { n: 0, total12: 0 });

  // ── Ações ────────────────────────────────────────────────────────────────
  const salvarOrdem = (nova, ok) => {
    const { grupos, subs } = alteracoesDeOrdem(nova, dados);
    if (!grupos.length && !subs.length) return;
    // aplica já na tela (sem esperar o banco) e grava
    setDados(d => ({ ...d, grupos: d.grupos.map(g => ({ ...g, ...grupos.find(x => x.id === g.id) })), subs: d.subs.map(s => ({ ...s, ...subs.find(x => x.id === s.id) })) }));
    return gravar(() => Promise.all([
      ...grupos.map(x => supabase.from('plano_grupos').update({ ordem: x.ordem }).eq('id', x.id)),
      ...subs.map(x => supabase.from('plano_contas').update({ ordem: x.ordem, grupo_id: x.grupo_id }).eq('id', x.id)),
    ]), ok);
  };
  const nomeValido = (nome, tipo, id) => erroDeNome(nome, { tipo, id, grupos: dados.grupos, subs: dados.subs });

  const renomear = async (tipo, id, nome) => {
    const e = nomeValido(nome, tipo, id);
    if (e) return e;
    return gravar(() => supabase.from(tipo === 'grupo' ? 'plano_grupos' : 'plano_contas').update({ nome }).eq('id', id), 'Nome salvo');
  };
  const criarSub = async (grupoId, nome) => {
    const e = nomeValido(nome, 'sub');
    if (e) { avisar('erro', e); return e; }
    const gi = arvore.findIndex(g => g.id === grupoId);
    const ordem = (gi + 1) * 100 + arvore[gi].subs.length;
    return gravar(() => supabase.from('plano_contas').insert({ grupo_id: grupoId, grupo: arvore[gi].nome, nome: nome.trim(), ordem }), `"${nome.trim()}" criada em ${arvore[gi].nome}`);
  };
  const criarGrupo = async (nome) => {
    const e = nomeValido(nome, 'grupo');
    if (e) { avisar('erro', e); return; }
    let novoId = null;
    const erro = await gravar(async () => {
      const r = await supabase.from('plano_grupos').insert({ nome: nome.trim(), ordem: arvore.length + 1 }).select('id').single();
      novoId = r.data?.id;
      return r;
    }, `Categoria "${nome.trim()}" criada — agora inclua as subcategorias`);
    if (!erro) { setNovaCat(null); setSel({ tipo: 'grupo', id: novoId }); }
  };
  const alternarSub = (s) => gravar(() => supabase.from('plano_contas').update({ ativo: !s.ativo }).eq('id', s.id), s.ativo ? `"${s.nome}" desativada` : `"${s.nome}" reativada`);
  const alternarGrupo = (g) => gravar(() => Promise.all([
    supabase.from('plano_grupos').update({ ativo: !g.ativo }).eq('id', g.id),
    supabase.from('plano_contas').update({ ativo: !g.ativo }).eq('grupo_id', g.id),
  ]), g.ativo ? `"${g.nome}" e suas subcategorias desativadas` : `"${g.nome}" e suas subcategorias reativadas`);
  const apagarSub = async (s) => {
    if (!confirm(`Apagar a subcategoria "${s.nome}"? Ela nunca foi usada.`)) return;
    if (!(await gravar(() => supabase.from('plano_contas').delete().eq('id', s.id), `"${s.nome}" apagada`))) setSel(null);
  };
  const apagarGrupo = async (g) => {
    if (!confirm(`Apagar a categoria "${g.nome}"?`)) return;
    if (!(await gravar(() => supabase.from('plano_grupos').delete().eq('id', g.id), `"${g.nome}" apagada`))) setSel(null);
  };
  const mesclar = async (origem, destinoId) => {
    const destino = dados.subs.find(s => s.id === destinoId);
    const u = usoSub(origem.id);
    const n = u.todos;
    if (!confirm(`Mesclar "${origem.nome}" em "${destino.nome}"?\n\n${plural(n, 'lançamento passa', 'lançamentos passam')} para "${destino.nome}" e "${origem.nome}" é apagada.`)) return;
    const erro = await gravar(async () => {
      const r = await supabase.rpc('mesclar_subcategoria', { p_origem: origem.id, p_destino: destinoId });
      return r;
    }, `"${origem.nome}" mesclada em "${destino.nome}"`);
    if (!erro) setSel({ tipo: 'sub', id: destinoId });
  };

  // ── Arrastar e soltar ────────────────────────────────────────────────────
  const soltar = (destino) => {
    const a = arraste;
    setArraste(null); setAlvo(null);
    if (!a) return;
    if (a.tipo === 'sub') {
      if (destino.tipo === 'sub') salvarOrdem(moverSub(arvore, a.id, destino.grupo_id, destino.id), 'Subcategoria movida');
      else salvarOrdem(moverSub(arvore, a.id, destino.id, null), 'Subcategoria movida');
    } else if (destino.tipo === 'grupo') salvarOrdem(moverGrupo(arvore, a.id, destino.id), 'Ordem das categorias salva');
  };
  const arrastavel = (tipo, item) => ({
    draggable: !busca,
    onDragStart: (e) => { setArraste({ tipo, id: item.id }); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', item.id); },
    onDragEnd: () => { setArraste(null); setAlvo(null); },
    onDragOver: (e) => {
      if (!arraste || arraste.id === item.id) return;
      if (arraste.tipo === 'grupo' && tipo !== 'grupo') return;
      e.preventDefault(); if (alvo !== item.id) setAlvo(item.id);
    },
    onDragLeave: () => { if (alvo === item.id) setAlvo(null); },
    onDrop: (e) => { e.preventDefault(); soltar({ tipo, id: item.id, grupo_id: item.grupo_id }); },
  });
  const teclas = (tipo, id) => (e) => {
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const d = e.key === 'ArrowUp' ? -1 : 1;
      salvarOrdem(tipo === 'sub' ? passoSub(arvore, id, d) : passoGrupo(arvore, id, d), 'Ordem salva');
    }
  };

  // ── Busca ────────────────────────────────────────────────────────────────
  const termo = normalizarNome(busca);
  const casa = (nome) => !termo || normalizarNome(nome).includes(termo);
  const visivel = arvore
    .map(g => {
      const subs = g.subs.filter(s => (verInativas || s.ativo) && (casa(g.nome) || casa(s.nome)));
      return { ...g, subsVisiveis: subs };
    })
    .filter(g => (verInativas || g.ativo) && (casa(g.nome) || g.subsVisiveis.length));
  const totalInativas = dados ? dados.subs.filter(s => !s.ativo).length + dados.grupos.filter(g => !g.ativo).length : 0;

  const selecionado = sel && dados && (sel.tipo === 'grupo' ? arvore.find(g => g.id === sel.id) : dados.subs.find(s => s.id === sel.id));

  // ── Painel de detalhes ───────────────────────────────────────────────────
  const renderDetalhe = () => {
    if (!selecionado) {
      return (
        <div className="pcx-vazio">
          <h3>Selecione uma categoria ou subcategoria</h3>
          <p>Aqui você renomeia, muda de categoria, vê quanto foi gasto, mescla repetidas e desativa.</p>
          <ul>
            <li><strong>Arraste</strong> para reordenar ou levar uma subcategoria para outra categoria.</li>
            <li>Com o item focado, <kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> também move.</li>
            <li>Os nomes não se repetem no plano.</li>
          </ul>
        </div>
      );
    }
    if (sel.tipo === 'grupo') {
      const g = selecionado, u = usoGrupo(g);
      return (
        <div className="pcx-det" key={g.id}>
          <span className="pcx-tipo">Categoria</span>
          <NomeEditavel valor={g.nome} rotulo="Nome da categoria" grande onSalvar={(n) => renomear('grupo', g.id, n)} />
          <div className="pcx-kpis">
            <div><span>Subcategorias</span><strong>{g.subs.filter(s => s.ativo).length}</strong></div>
            <div><span>Lançamentos</span><strong>{u.n}</strong></div>
            <div><span>Últimos 12 meses</span><strong>{fmt(u.total12)}</strong></div>
          </div>
          <h4>Subcategorias</h4>
          <ul className="pcx-lista">
            {g.subs.map(s => (
              <li key={s.id} className={s.ativo ? '' : 'inativa'}>
                <button type="button" className="pcx-link" onClick={() => setSel({ tipo: 'sub', id: s.id })}>{s.nome}</button>
                <span>{plural(usoSub(s.id).n, 'lançamento', 'lançamentos')} · {fmtCurto(usoSub(s.id).total12)}</span>
              </li>
            ))}
            {!g.subs.length && <li className="pcx-nada">Nenhuma subcategoria ainda.</li>}
          </ul>
          <form className="pcx-add-form" onSubmit={async (e) => { e.preventDefault(); const inp = e.currentTarget.elements.nova; if (!(await criarSub(g.id, inp.value))) { inp.value = ''; inp.focus(); } }}>
            <input name="nova" className="form-control" placeholder={`Nova subcategoria em ${g.nome} (Enter para incluir)`} aria-label={`Nova subcategoria em ${g.nome}`} />
            <button type="submit" className="btn btn-primary" disabled={ocupado}><IconeMais /> Incluir</button>
          </form>
          <div className="pcx-acoes-det">
            <button type="button" className="btn btn-secondary" disabled={ocupado} onClick={() => alternarGrupo(g)}>{g.ativo ? 'Desativar categoria' : 'Reativar categoria'}</button>
            {!g.subs.length && <button type="button" className="btn btn-secondary pcx-perigo" disabled={ocupado} onClick={() => apagarGrupo(g)}>Apagar categoria</button>}
          </div>
          {g.subs.length > 0 && <p className="pcx-nota">Para apagar a categoria, mova ou mescle as subcategorias dela antes.</p>}
        </div>
      );
    }
    const s = selecionado, u = usoSub(s.id), grupo = arvore.find(g => g.id === s.grupo_id);
    const destinos = arvore.map(g => ({ g, subs: g.subs.filter(x => x.id !== s.id && x.ativo) })).filter(x => x.subs.length);
    return (
      <div className="pcx-det" key={s.id}>
        <span className="pcx-tipo">Subcategoria de <button type="button" className="pcx-link" onClick={() => setSel({ tipo: 'grupo', id: grupo.id })}>{grupo?.nome}</button>{!s.ativo && <span className="tag tag-neutral" style={{ marginLeft: 8 }}>Desativada</span>}</span>
        <NomeEditavel valor={s.nome} rotulo="Nome da subcategoria" grande onSalvar={(n) => renomear('sub', s.id, n)} />
        <div className="pcx-kpis">
          <div><span>Lançamentos</span><strong>{u.n}</strong></div>
          <div><span>Últimos 12 meses</span><strong>{fmt(u.total12)}</strong></div>
          <div><span>Último uso</span><strong>{fmtData(u.ultimo)}</strong></div>
        </div>
        {u.recorrentes > 0 && <p className="pcx-nota">Usada também em {plural(u.recorrentes, 'conta recorrente', 'contas recorrentes')}.</p>}

        <div className="pcx-campo">
          <label htmlFor="pcx-mover">Categoria</label>
          <select id="pcx-mover" className="form-control" value={s.grupo_id} disabled={ocupado}
            onChange={e => salvarOrdem(moverSub(arvore, s.id, e.target.value, null), `Movida para ${arvore.find(g => g.id === e.target.value)?.nome}`)}>
            {arvore.map(g => <option key={g.id} value={g.id}>{g.nome}</option>)}
          </select>
        </div>

        {u.recentes.length > 0 && (
          <>
            <h4>Últimos lançamentos</h4>
            <ul className="pcx-lista">
              {u.recentes.map(r => (
                <li key={r.id + r.valor}><span className="pcx-fav">{r.favorecido}{r.descricao ? ` · ${r.descricao}` : ''}</span><span>{fmtData(r.data)} · {fmt(r.valor)}</span></li>
              ))}
            </ul>
          </>
        )}

        {destinos.length > 0 && (
          <form className="pcx-campo pcx-mesclar" onSubmit={e => { e.preventDefault(); const v = e.currentTarget.elements.destino.value; if (v) mesclar(s, v); }}>
            <label htmlFor="pcx-destino">Mesclar em outra subcategoria</label>
            <div className="pcx-linha">
              <select id="pcx-destino" name="destino" className="form-control" defaultValue="">
                <option value="" disabled>Escolha o destino…</option>
                {destinos.map(({ g, subs }) => <optgroup key={g.id} label={g.nome}>{subs.map(x => <option key={x.id} value={x.id}>{x.nome}</option>)}</optgroup>)}
              </select>
              <button type="submit" className="btn btn-secondary" disabled={ocupado}>Mesclar</button>
            </div>
            <small>Passa {plural(u.todos, 'lançamento', 'lançamentos')} para o destino e apaga “{s.nome}”. Use para juntar repetidas.</small>
          </form>
        )}

        <div className="pcx-acoes-det">
          <button type="button" className="btn btn-secondary" disabled={ocupado} onClick={() => alternarSub(s)}>{s.ativo ? 'Desativar' : 'Reativar'}</button>
          {u.todos === 0 && <button type="button" className="btn btn-secondary pcx-perigo" disabled={ocupado} onClick={() => apagarSub(s)}>Apagar</button>}
        </div>
        <p className="pcx-nota">{s.ativo ? 'Desativada, some das listas de escolha, mas continua nos lançamentos que já a usam.' : 'Reative para voltar a aparecer nas listas.'}</p>
      </div>
    );
  };

  return (
    <div className="modal-overlay active" onKeyDown={e => { if (e.key === "Escape" && !["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) fechar(); }}>
      <div className="modal pcx-modal" role="dialog" aria-modal="true" aria-labelledby="pcx-titulo">
        <div className="modal-header">
          <h2 id="pcx-titulo">Plano de contas</h2>
          <div className="pcx-aviso" role="status" aria-live="polite">
            {aviso && <span className={aviso.tipo === 'ok' ? 'tag tag-ok' : 'tag tag-late'}>{aviso.tipo === 'ok' ? '✓ ' : ''}{aviso.texto}</span>}
          </div>
          <button type="button" className="close-modal" aria-label="Fechar" onClick={fechar}>&times;</button>
        </div>
        {falta ? <div className="modal-body"><div className="attention"><div className="attention-head"><span className="sub">{falta}</span></div></div></div> : !dados ? (
          <div className="modal-body"><p className="sub-text">Carregando…</p></div>
        ) : (
          <div className={`pcx-corpo${sel ? ' com-sel' : ''}`}>
            <aside className="pcx-arvore">
              <div className="pcx-ferramentas">
                <input className="form-control" type="search" placeholder="Buscar no plano…" value={busca} onChange={e => setBusca(e.target.value)} aria-label="Buscar no plano de contas" />
                {totalInativas > 0 && (
                  <label className="pcx-check"><input type="checkbox" checked={verInativas} onChange={e => setVerInativas(e.target.checked)} /> Desativadas ({totalInativas})</label>
                )}
              </div>
              <div className="pcx-lista-arvore" role="tree" aria-label="Categorias e subcategorias">
                {visivel.map(g => {
                  const aberto = !!termo || !fechados[g.id];
                  const ug = usoGrupo(g);
                  return (
                    <div key={g.id} role="treeitem" aria-selected={sel?.id === g.id} aria-expanded={aberto} className={`pcx-g${g.ativo ? '' : ' inativa'}`}>
                      <div className={`pcx-g-head${sel?.id === g.id ? ' sel' : ''}${alvo === g.id ? ' alvo' : ''}${arraste?.id === g.id ? ' arrastando' : ''}`} {...arrastavel('grupo', g)}>
                        <button type="button" className="pcx-chev" aria-label={aberto ? `Recolher ${g.nome}` : `Expandir ${g.nome}`} onClick={() => setFechados(f => ({ ...f, [g.id]: !f[g.id] }))}>{aberto ? '▾' : '▸'}</button>
                        <button type="button" className="pcx-g-nome" onClick={() => setSel({ tipo: 'grupo', id: g.id })} onKeyDown={teclas('grupo', g.id)}>{g.nome}</button>
                        <span className="pcx-meta">{fmtCurto(ug.total12)}</span>
                        <button type="button" className="icon-btn" title={`Nova subcategoria em ${g.nome}`} aria-label={`Nova subcategoria em ${g.nome}`} onClick={() => { setNovaSubEm(g.id); setFechados(f => ({ ...f, [g.id]: false })); }}><IconeMais /></button>
                      </div>
                      {aberto && (
                        <div role="group">
                          {g.subsVisiveis.map(s => {
                            const u = usoSub(s.id);
                            return (
                              <div key={s.id} role="treeitem" aria-selected={sel?.id === s.id} className={`pcx-s${sel?.id === s.id ? ' sel' : ''}${s.ativo ? '' : ' inativa'}${alvo === s.id ? ' alvo' : ''}${arraste?.id === s.id ? ' arrastando' : ''}`} {...arrastavel('sub', s)}>
                                <span className="pcx-alca" aria-hidden="true">⋮⋮</span>
                                <button type="button" className="pcx-s-nome" onClick={() => setSel({ tipo: 'sub', id: s.id })} onKeyDown={teclas('sub', s.id)}>{s.nome}</button>
                                <span className="pcx-meta" title={`${plural(u.n, 'lançamento', 'lançamentos')} · ${fmt(u.total12)} em 12 meses`}>{u.n || ''}</span>
                              </div>
                            );
                          })}
                          {novaSubEm === g.id && (
                            <form className="pcx-s pcx-s-nova" onSubmit={async (e) => { e.preventDefault(); const inp = e.currentTarget.elements.nome; if (!(await criarSub(g.id, inp.value))) { inp.value = ''; inp.focus(); } }}>
                              <input name="nome" autoFocus className="form-control" placeholder="Nome da subcategoria" aria-label={`Nova subcategoria em ${g.nome}`}
                                onKeyDown={e => e.key === 'Escape' && setNovaSubEm(null)} onBlur={e => { if (!e.target.value) setNovaSubEm(null); }} />
                            </form>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {!visivel.length && <p className="pcx-nada">Nada encontrado para “{busca}”.</p>}
              </div>
              <div className="pcx-rodape-arvore">
                {novaCat === null ? (
                  <button type="button" className="btn btn-secondary" onClick={() => setNovaCat('')}><IconeMais /> Nova categoria</button>
                ) : (
                  <form className="pcx-add-form" onSubmit={e => { e.preventDefault(); criarGrupo(novaCat); }}>
                    <input autoFocus className="form-control" value={novaCat} placeholder="Nome da categoria" aria-label="Nome da nova categoria"
                      onChange={e => setNovaCat(e.target.value)} onKeyDown={e => e.key === 'Escape' && setNovaCat(null)} />
                    <button type="submit" className="btn btn-primary" disabled={ocupado}>Criar</button>
                  </form>
                )}
              </div>
            </aside>
            <section className="pcx-painel">
              {sel && <button type="button" className="pcx-voltar" onClick={() => setSel(null)}>‹ Voltar ao plano</button>}
              {renderDetalhe()}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
