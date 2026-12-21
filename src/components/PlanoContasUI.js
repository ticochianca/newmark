"use client";

// Peças do plano de contas usadas no Extrato e em Contas a pagar (só Administrador; RLS garante no banco):
//   SelectCategoria  — select agrupado do plano
//   ModalCategorias  — categoria única ou rateio de uma conta (a soma fecha o total/valor pago) e observações
//   ModalPlanoContas — grupos e categorias: criar, renomear, mover, desativar e apagar (se nunca usada)
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { IconeMais, IconeLapis, IconeSubir, IconeDescer, IconeLixeira } from '@/components/Icones';
import { validarRateio, totalDaConta } from '@/lib/contasPagar.mjs';

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const lerValor = (s) => { const t = String(s ?? '').replace(/[R$\s]/g, ''); return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };
export const nomeCat = (cat) => (cat ? `${cat.grupo} > ${cat.nome}` : '');
const virgula = (v) => Number(v).toFixed(2).replace('.', ',');

// Plano de contas (todas, inclusive desativadas) e rateios por conta; null quando a migration ainda não rodou
export async function carregarPlanoERateios() {
  const [{ data: cats, error: eCats }, { data: rats, error: eRats }] = await Promise.all([
    supabase.from('plano_contas').select('*').order('ordem').order('nome'),
    supabase.from('contas_pagar_rateio').select('conta_id, categoria_id, valor, descricao'),
  ]);
  let rateios = null;
  if (!eRats) {
    rateios = {};
    (rats || []).forEach(r => (rateios[r.conta_id] ||= []).push({ ...r, valor: Number(r.valor) }));
  }
  return { plano: eCats ? null : (cats || []), rateios };
}

// Select do plano agrupado; mostra também a categoria atual mesmo se tiver sido desativada
export function SelectCategoria({ plano, value, onChange, vazio = 'Sem categoria', style, ariaLabel }) {
  const opcoes = plano.filter(c => c.ativo || c.id === value);
  const grupos = [...new Set(opcoes.map(c => c.grupo))];
  return (
    <select className="form-control" style={style} value={value || ''} onChange={e => onChange(e.target.value)} aria-label={ariaLabel}>
      <option value="">{vazio}</option>
      {grupos.map(g => (
        <optgroup key={g} label={g}>
          {opcoes.filter(c => c.grupo === g).map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

// conta: { id, favorecido, status, valor, valor_pago, categoria_id, observacao? }; rateioAtual: [{categoria_id, valor, descricao}]
// podeRatear: false quando migration_rateio_contas.sql ainda não rodou (só categoria única)
export function ModalCategorias({ conta, rateioAtual, plano, podeRatear = true, onClose, onSaved }) {
  const total = totalDaConta(conta);
  const [linhas, setLinhas] = useState(() => (rateioAtual?.length
    ? rateioAtual.map(x => ({ categoria_id: x.categoria_id, valor: virgula(x.valor), descricao: x.descricao || '' }))
    : [{ categoria_id: conta.categoria_id || '', valor: virgula(total), descricao: '' }]));
  const [obs, setObs] = useState(conta.observacao || '');
  const [salvando, setSalvando] = useState(false);
  const linha = (i, campos) => setLinhas(ls => ls.map((l, j) => (j === i ? { ...l, ...campos } : l)));
  const soma = linhas.reduce((t, l) => t + (lerValor(l.valor) || 0), 0);
  const falta = Math.round((total - soma) * 100) / 100;
  const dividida = linhas.length > 1;

  const salvar = async () => {
    const preenchidas = linhas.filter(l => l.categoria_id || lerValor(l.valor) > 0);
    setSalvando(true);
    let erro;
    // só mexe na observação se ela veio com a conta (não apaga a que já existe por engano)
    const observacao = 'observacao' in conta ? { observacao: obs.trim() || null } : {};
    if (preenchidas.length <= 1) {
      erro = (await supabase.from('contas_pagar').update({ categoria_id: preenchidas[0]?.categoria_id || null, ...observacao, updated_at: new Date().toISOString() }).eq('id', conta.id)).error?.message;
      if (!erro && podeRatear) erro = (await supabase.from('contas_pagar_rateio').delete().eq('conta_id', conta.id)).error?.message;
    } else {
      const r = validarRateio(preenchidas, total, plano, lerValor);
      if (r.erros.length) { setSalvando(false); return alert(r.erros.join('\n')); }
      erro = (await supabase.from('contas_pagar_rateio').delete().eq('conta_id', conta.id)).error?.message
        || (await supabase.from('contas_pagar_rateio').insert(r.itens.map(x => ({ ...x, conta_id: conta.id })))).error?.message
        || (await supabase.from('contas_pagar').update({ categoria_id: null, ...observacao, updated_at: new Date().toISOString() }).eq('id', conta.id)).error?.message;
    }
    setSalvando(false);
    if (erro) return alert('Erro: ' + erro);
    onSaved();
  };

  return (
    <div className="modal-overlay active">
      <div className="modal" style={{ width: '720px' }}>
        <div className="modal-header"><h2>Categorias e observações</h2><button type="button" className="close-modal" onClick={onClose}>&times;</button></div>
        <div className="modal-body">
          <p className="sub-text" style={{ marginBottom: '12px' }}>
            <strong style={{ color: 'var(--secondary)' }}>{conta.favorecido}</strong> · total {fmt(total)}<br />
            {podeRatear
              ? 'A conta continua sendo um lançamento só (é o que bate com o extrato). Para fatura de cartão ou reembolso, divida o total em categorias.'
              : 'Para dividir em várias categorias, rode migration_rateio_contas.sql no Supabase.'}
          </p>
          {linhas.map((l, i) => (
            <div className="form-row" key={i} style={{ alignItems: 'flex-end' }}>
              <div className="form-group" style={{ flex: 2 }}>{i === 0 && <label>Categoria</label>}<SelectCategoria plano={plano} value={l.categoria_id} vazio="Escolha…" onChange={v => linha(i, { categoria_id: v })} ariaLabel={`Categoria ${i + 1}`} /></div>
              {dividida && <div className="form-group" style={{ flex: 1 }}>{i === 0 && <label>Valor (R$)</label>}<input className="form-control" inputMode="decimal" value={l.valor} onChange={e => linha(i, { valor: e.target.value })} aria-label={`Valor ${i + 1}`} /></div>}
              {dividida && <div className="form-group" style={{ flex: 2 }}>{i === 0 && <label>Detalhe (opcional)</label>}<input className="form-control" value={l.descricao} placeholder="Ex.: Uber, almoço cliente" onChange={e => linha(i, { descricao: e.target.value })} aria-label={`Detalhe ${i + 1}`} /></div>}
              {dividida && (
                <div className="form-group" style={{ flex: '0 0 auto' }}><button type="button" className="icon-btn danger" aria-label="Remover linha" onClick={() => setLinhas(ls => ls.filter((_, j) => j !== i))}>×</button></div>
              )}
            </div>
          ))}
          {podeRatear && (
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setLinhas(ls => {
                const resto = Math.round((total - ls.reduce((t, l) => t + (lerValor(l.valor) || 0), 0)) * 100) / 100;
                return [...ls, { categoria_id: '', valor: resto > 0 ? virgula(resto) : '', descricao: '' }];
              })}><IconeMais /> Dividir em mais uma categoria</button>
              {dividida && (
                <span className="sub-text" style={{ color: Math.abs(falta) >= 0.01 ? 'var(--danger)' : undefined }}>
                  {Math.abs(falta) < 0.01 ? 'Soma fecha com o total ✓' : falta > 0 ? `Faltam ${fmt(falta)}` : `Passou ${fmt(-falta)} do total`}
                </span>
              )}
            </div>
          )}
          {'observacao' in conta && (
            <div className="form-group" style={{ marginTop: '14px' }}>
              <label>Observações</label>
              <textarea className="form-control" rows="2" value={obs} onChange={e => setObs(e.target.value)} placeholder="Ex.: pago com atraso, reembolso pendente do cliente, nota fiscal a pedir" />
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn btn-primary" disabled={salvando || (dividida && Math.abs(falta) >= 0.01)} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </div>
    </div>
  );
}

// Quantos lançamentos usam cada categoria: contas (não canceladas), partes de rateio e recorrentes.
// "todos" conta também as canceladas — só categoria com zero em tudo pode ser apagada.
async function contarUsos() {
  const [{ data: cs }, { data: rs }, { data: recs }] = await Promise.all([
    supabase.from('contas_pagar').select('categoria_id, status').not('categoria_id', 'is', null),
    supabase.from('contas_pagar_rateio').select('categoria_id'),
    supabase.from('contas_recorrentes').select('categoria_id').not('categoria_id', 'is', null),
  ]);
  const ativos = {}, todos = {};
  const soma = (m, id) => { m[id] = (m[id] || 0) + 1; };
  (cs || []).forEach(x => { soma(todos, x.categoria_id); if (x.status !== 'Cancelado') soma(ativos, x.categoria_id); });
  [...(rs || []), ...(recs || [])].forEach(x => { soma(todos, x.categoria_id); soma(ativos, x.categoria_id); });
  return { ativos, todos };
}

// Grupos na ordem do plano (pelo menor "ordem" de cada grupo) e categorias de cada grupo em ordem
function agrupar(plano) {
  const porGrupo = new Map();
  [...plano].sort((a, b) => (a.ordem || 0) - (b.ordem || 0) || a.nome.localeCompare(b.nome))
    .forEach(c => { if (!porGrupo.has(c.grupo)) porGrupo.set(c.grupo, []); porGrupo.get(c.grupo).push(c); });
  return [...porGrupo.entries()].map(([grupo, itens]) => ({ grupo, itens }));
}

// Plano de contas: grupos em blocos; renomear/mover grupo; criar, editar (nome e grupo), mover, desativar,
// reativar e apagar (só se nunca foi usada) categorias. Cada alteração é salva na hora e confirmada com "Salvo".
export function ModalPlanoContas({ plano, onClose, onChanged }) {
  const [usos, setUsos] = useState(null);
  const [editando, setEditando] = useState(null);      // { id, nome, grupo }
  const [grupoEdit, setGrupoEdit] = useState(null);    // { de, para }
  const [novaEm, setNovaEm] = useState(null);          // { grupo, nome }  (+ categoria dentro de um grupo)
  const [novoGrupo, setNovoGrupo] = useState(null);    // { grupo, nome }
  const [verInativas, setVerInativas] = useState({});  // grupo → true
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState(null);            // { tipo: 'ok'|'erro', texto }

  useEffect(() => { contarUsos().then(setUsos); }, [plano]);

  const grupos = agrupar(plano);
  const avisar = (tipo, texto) => { setAviso({ tipo, texto }); if (tipo === 'ok') setTimeout(() => setAviso(a => (a?.texto === texto ? null : a)), 2500); };
  const erroTexto = (e) => (e.message.includes('duplicate') ? 'já existe uma categoria com esse nome nesse grupo' : e.message);

  // Executa uma ou mais alterações e recarrega o plano
  const executar = async (acoes, ok) => {
    setOcupado(true);
    const rs = await Promise.all(acoes.map(a => a));
    setOcupado(false);
    const err = rs.find(r => r?.error)?.error;
    if (err) { avisar('erro', 'Não salvou: ' + erroTexto(err)); return false; }
    avisar('ok', ok);
    onChanged();
    return true;
  };

  // Regrava "ordem" de tudo a partir de uma lista de grupos já reordenada (100 por grupo)
  const regravarOrdem = (lista, ok) => {
    const acoes = [];
    lista.forEach((g, gi) => g.itens.forEach((c, ci) => {
      const ordem = (gi + 1) * 100 + ci;
      if (c.ordem !== ordem || c.grupo !== g.grupo) acoes.push(supabase.from('plano_contas').update({ ordem, grupo: g.grupo }).eq('id', c.id));
    }));
    return acoes.length ? executar(acoes, ok) : null;
  };
  const moverGrupo = (gi, d) => {
    const lista = grupos.map(g => ({ ...g, itens: [...g.itens] }));
    [lista[gi], lista[gi + d]] = [lista[gi + d], lista[gi]];
    regravarOrdem(lista, 'Ordem dos grupos salva');
  };
  // ci: posição entre as ATIVAS do grupo (as desativadas ficam sempre no fim)
  const moverCategoria = (gi, ci, d) => {
    const lista = grupos.map(g => ({ ...g, itens: [...g.itens] }));
    const ativas = lista[gi].itens.filter(c => c.ativo);
    [ativas[ci], ativas[ci + d]] = [ativas[ci + d], ativas[ci]];
    lista[gi].itens = [...ativas, ...lista[gi].itens.filter(c => !c.ativo)];
    regravarOrdem(lista, 'Ordem salva');
  };

  const salvarEdicao = async (e) => {
    e.preventDefault();
    const nome = editando.nome.trim(), grupo = editando.grupo.trim();
    if (!nome || !grupo) return avisar('erro', 'Informe o nome e o grupo.');
    const atual = plano.find(c => c.id === editando.id);
    const campos = { nome, grupo };
    if (grupo !== atual.grupo) { // entra no fim do grupo de destino
      const doGrupo = plano.filter(c => c.grupo === grupo).map(c => c.ordem || 0);
      campos.ordem = doGrupo.length ? Math.max(...doGrupo) + 1 : Math.max(0, ...plano.map(c => c.ordem || 0)) + 100;
    }
    if (await executar([supabase.from('plano_contas').update(campos).eq('id', editando.id)], 'Categoria salva')) setEditando(null);
  };

  const salvarGrupo = async (e) => {
    e.preventDefault();
    const para = grupoEdit.para.trim();
    if (!para || para === grupoEdit.de) return setGrupoEdit(null);
    const juntar = grupos.some(g => g.grupo === para);
    if (juntar && !confirm(`Já existe o grupo "${para}". Juntar as categorias de "${grupoEdit.de}" nele?`)) return;
    const ids = plano.filter(c => c.grupo === grupoEdit.de).map(c => c.id);
    if (await executar([supabase.from('plano_contas').update({ grupo: para }).in('id', ids)], juntar ? 'Grupos juntados' : 'Grupo renomeado')) setGrupoEdit(null);
  };

  const criar = async (grupo, nome, depois) => {
    grupo = grupo.trim(); nome = nome.trim();
    if (!grupo || !nome) return avisar('erro', 'Informe o grupo e o nome da categoria.');
    const doGrupo = plano.filter(c => c.grupo === grupo).map(c => c.ordem || 0);
    const ordem = doGrupo.length ? Math.max(...doGrupo) + 1 : Math.max(0, ...plano.map(c => c.ordem || 0)) + 100;
    if (await executar([supabase.from('plano_contas').insert({ grupo, nome, ordem })], `"${nome}" criada em ${grupo}`)) depois();
  };

  const alternarAtiva = (c) => executar([supabase.from('plano_contas').update({ ativo: !c.ativo }).eq('id', c.id)], c.ativo ? `"${c.nome}" desativada` : `"${c.nome}" reativada`);
  const apagar = (c) => {
    if (!confirm(`Apagar a categoria "${nomeCat(c)}"? Ela nunca foi usada.`)) return;
    executar([supabase.from('plano_contas').delete().eq('id', c.id)], `"${c.nome}" apagada`);
  };

  const linha = (c, gi, ci, ativas) => {
    const n = usos?.ativos[c.id] || 0;
    const podeApagar = usos && !usos.todos[c.id];
    if (editando?.id === c.id) {
      return (
        <form key={c.id} className="pc-row pc-edit" onSubmit={salvarEdicao}>
          <input className="form-control" autoFocus value={editando.nome} aria-label="Nome da categoria"
            onChange={e => setEditando({ ...editando, nome: e.target.value })} onKeyDown={e => e.key === 'Escape' && setEditando(null)} />
          <input className="form-control pc-grupo-input" list="pc-grupos" value={editando.grupo} aria-label="Grupo"
            onChange={e => setEditando({ ...editando, grupo: e.target.value })} onKeyDown={e => e.key === 'Escape' && setEditando(null)} />
          <div className="pc-acoes">
            <button type="submit" className="btn btn-primary" disabled={ocupado}>Salvar</button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditando(null)}>Cancelar</button>
          </div>
        </form>
      );
    }
    return (
      <div key={c.id} className={`pc-row${c.ativo ? '' : ' pc-inativa'}`}>
        <span className="pc-nome">{c.nome}</span>
        <span className="pc-usos" title="Lançamentos e recorrentes que usam a categoria">{usos ? `${n} ${n === 1 ? 'lançamento' : 'lançamentos'}` : '…'}</span>
        <div className="pc-acoes">
          {c.ativo && <>
            <button type="button" className="icon-btn" aria-label={`Subir ${c.nome}`} title="Subir" disabled={ocupado || ci === 0} onClick={() => moverCategoria(gi, ci, -1)}><IconeSubir /></button>
            <button type="button" className="icon-btn" aria-label={`Descer ${c.nome}`} title="Descer" disabled={ocupado || ci === ativas - 1} onClick={() => moverCategoria(gi, ci, 1)}><IconeDescer /></button>
            <button type="button" className="icon-btn" aria-label={`Editar ${c.nome}`} title="Editar nome ou grupo" onClick={() => { setEditando({ id: c.id, nome: c.nome, grupo: c.grupo }); setNovaEm(null); }}><IconeLapis /></button>
          </>}
          <button type="button" className="btn btn-secondary pc-btn" disabled={ocupado} onClick={() => alternarAtiva(c)}>{c.ativo ? 'Desativar' : 'Reativar'}</button>
          {podeApagar && <button type="button" className="icon-btn danger" aria-label={`Apagar ${c.nome}`} title="Apagar (nunca foi usada)" disabled={ocupado} onClick={() => apagar(c)}><IconeLixeira /></button>}
        </div>
      </div>
    );
  };

  return (
    <div className="modal-overlay active">
      <div className="modal pc-modal">
        <div className="modal-header"><h2>Plano de contas</h2><button type="button" className="close-modal" onClick={onClose}>&times;</button></div>
        <div className="modal-body">
          <p className="sub-text" style={{ marginBottom: '14px' }}>
            Categoria desativada some das listas, mas continua nos lançamentos que já a usam. Só dá para apagar a que nunca foi usada.
          </p>
          <div className="pc-aviso" role="status" aria-live="polite">
            {aviso && <span className={aviso.tipo === 'ok' ? 'tag tag-ok' : 'tag tag-late'}>{aviso.tipo === 'ok' ? '✓ ' : ''}{aviso.texto}</span>}
          </div>
          <datalist id="pc-grupos">{grupos.map(g => <option key={g.grupo} value={g.grupo} />)}</datalist>

          {grupos.map((g, gi) => {
            const ativas = g.itens.filter(c => c.ativo), inativas = g.itens.filter(c => !c.ativo);
            const total = usos ? g.itens.reduce((t, c) => t + (usos.ativos[c.id] || 0), 0) : null;
            return (
              <section key={g.grupo} className="pc-grupo">
                <header className="pc-grupo-head">
                  {grupoEdit?.de === g.grupo ? (
                    <form className="pc-grupo-form" onSubmit={salvarGrupo}>
                      <input className="form-control" autoFocus value={grupoEdit.para} aria-label={`Novo nome do grupo ${g.grupo}`}
                        onChange={e => setGrupoEdit({ ...grupoEdit, para: e.target.value })} onKeyDown={e => e.key === 'Escape' && setGrupoEdit(null)} />
                      <button type="submit" className="btn btn-primary" disabled={ocupado}>Salvar</button>
                      <button type="button" className="btn btn-secondary" onClick={() => setGrupoEdit(null)}>Cancelar</button>
                    </form>
                  ) : (
                    <>
                      <h3>{g.grupo}</h3>
                      <span className="sub-text">{ativas.length} {ativas.length === 1 ? 'categoria' : 'categorias'}{total != null ? ` · ${total} ${total === 1 ? 'lançamento' : 'lançamentos'}` : ''}</span>
                      <div className="pc-acoes">
                        <button type="button" className="icon-btn" aria-label={`Subir grupo ${g.grupo}`} title="Subir grupo" disabled={ocupado || gi === 0} onClick={() => moverGrupo(gi, -1)}><IconeSubir /></button>
                        <button type="button" className="icon-btn" aria-label={`Descer grupo ${g.grupo}`} title="Descer grupo" disabled={ocupado || gi === grupos.length - 1} onClick={() => moverGrupo(gi, 1)}><IconeDescer /></button>
                        <button type="button" className="icon-btn" aria-label={`Renomear grupo ${g.grupo}`} title="Renomear grupo" onClick={() => setGrupoEdit({ de: g.grupo, para: g.grupo })}><IconeLapis /></button>
                      </div>
                    </>
                  )}
                </header>
                {ativas.map((c, ci) => linha(c, gi, ci, ativas.length))}
                {novaEm?.grupo === g.grupo ? (
                  <form className="pc-row pc-edit" onSubmit={e => { e.preventDefault(); criar(g.grupo, novaEm.nome, () => setNovaEm({ grupo: g.grupo, nome: '' })); }}>
                    <input className="form-control" autoFocus placeholder="Nome da nova categoria" value={novaEm.nome} aria-label={`Nova categoria em ${g.grupo}`}
                      onChange={e => setNovaEm({ ...novaEm, nome: e.target.value })} onKeyDown={e => e.key === 'Escape' && setNovaEm(null)} />
                    <div className="pc-acoes">
                      <button type="submit" className="btn btn-primary" disabled={ocupado}>Criar</button>
                      <button type="button" className="btn btn-secondary" onClick={() => setNovaEm(null)}>Fechar</button>
                    </div>
                  </form>
                ) : (
                  <button type="button" className="pc-add" onClick={() => { setNovaEm({ grupo: g.grupo, nome: '' }); setEditando(null); }}><IconeMais /> Categoria em {g.grupo}</button>
                )}
                {inativas.length > 0 && (
                  <>
                    <button type="button" className="pc-add pc-ver" aria-expanded={!!verInativas[g.grupo]} onClick={() => setVerInativas(v => ({ ...v, [g.grupo]: !v[g.grupo] }))}>
                      {verInativas[g.grupo] ? 'Ocultar' : 'Ver'} desativadas ({inativas.length})
                    </button>
                    {verInativas[g.grupo] && inativas.map(c => linha(c, gi, -1, ativas.length))}
                  </>
                )}
              </section>
            );
          })}

          {novoGrupo ? (
            <form className="pc-grupo pc-novo" onSubmit={e => { e.preventDefault(); criar(novoGrupo.grupo, novoGrupo.nome, () => setNovoGrupo(null)); }}>
              <div className="form-group"><label>Nome do grupo</label>
                <input className="form-control" autoFocus value={novoGrupo.grupo} placeholder="Ex.: Marketing" onChange={e => setNovoGrupo({ ...novoGrupo, grupo: e.target.value })} /></div>
              <div className="form-group"><label>Primeira categoria</label>
                <input className="form-control" value={novoGrupo.nome} placeholder="Ex.: Anúncios" onChange={e => setNovoGrupo({ ...novoGrupo, nome: e.target.value })} /></div>
              <div className="pc-acoes">
                <button type="submit" className="btn btn-primary" disabled={ocupado}>Criar grupo</button>
                <button type="button" className="btn btn-secondary" onClick={() => setNovoGrupo(null)}>Cancelar</button>
              </div>
            </form>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={() => setNovoGrupo({ grupo: '', nome: '' })}><IconeMais /> Novo grupo</button>
          )}
        </div>
        <div className="modal-footer"><button type="button" className="btn btn-primary" onClick={onClose}>Concluir</button></div>
      </div>
    </div>
  );
}
