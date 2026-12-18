"use client";

// Peças do plano de contas usadas no Extrato e em Contas a pagar (só Administrador; RLS garante no banco):
//   SelectCategoria  — select agrupado do plano
//   ModalCategorias  — categoria única ou rateio de uma conta (a soma fecha o total/valor pago) e observações
//   ModalPlanoContas — criar, renomear e desativar categorias
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { IconeMais } from '@/components/Icones';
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

// usos: { categoria_id: quantidade de lançamentos } (opcional, só para mostrar)
export function ModalPlanoContas({ plano, usos = {}, onClose, onChanged }) {
  const [nova, setNova] = useState({ grupo: '', nome: '' });
  const salvar = async (id, campos) => {
    const { error } = await supabase.from('plano_contas').update(campos).eq('id', id);
    if (error) return alert('Erro: ' + (error.message.includes('duplicate') ? 'já existe uma categoria com esse nome nesse grupo' : error.message));
    onChanged();
  };
  const adicionar = async (e) => {
    e.preventDefault();
    const grupo = nova.grupo.trim(), nome = nova.nome.trim();
    if (!grupo || !nome) return alert('Informe o grupo e o nome da categoria.');
    // Grupo existente: entra no fim dele; grupo novo: entra depois de todos
    const doGrupo = plano.filter(c => c.grupo === grupo).map(c => c.ordem || 0);
    const ordem = doGrupo.length ? Math.max(...doGrupo) + 1 : Math.max(0, ...plano.map(c => c.ordem || 0)) + 10;
    const { error } = await supabase.from('plano_contas').insert({ grupo, nome, ordem });
    if (error) return alert('Erro: ' + (error.message.includes('duplicate') ? 'essa categoria já existe' : error.message));
    setNova({ grupo, nome: '' });
    onChanged();
  };
  return (
    <div className="modal-overlay active">
      <div className="modal" style={{ width: '680px' }}>
        <div className="modal-header"><h2>Plano de contas</h2><button type="button" className="close-modal" onClick={onClose}>&times;</button></div>
        <div className="modal-body">
          <p className="sub-text" style={{ marginBottom: '12px' }}>Edite o nome direto na tabela. Categoria desativada some das listas, mas continua nos lançamentos que já a usam.</p>
          <div className="table-container" style={{ marginBottom: '14px' }}>
            <table>
              <thead><tr><th>Grupo</th><th>Categoria</th><th>Lançamentos</th><th>Ativa</th></tr></thead>
              <tbody>
                {plano.map(c => (
                  <tr key={c.id} style={{ opacity: c.ativo ? 1 : 0.55 }}>
                    <td><input className="form-control" defaultValue={c.grupo} aria-label={`Grupo de ${c.nome}`} onBlur={e => { const v = e.target.value.trim(); if (v && v !== c.grupo) salvar(c.id, { grupo: v }); }} /></td>
                    <td><input className="form-control" defaultValue={c.nome} aria-label={`Nome de ${c.nome}`} onBlur={e => { const v = e.target.value.trim(); if (v && v !== c.nome) salvar(c.id, { nome: v }); }} /></td>
                    <td className="sub-text">{usos[c.id] || 0}</td>
                    <td><input type="checkbox" aria-label={`Ativa: ${nomeCat(c)}`} checked={c.ativo} onChange={e => salvar(c.id, { ativo: e.target.checked })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form className="form-row" onSubmit={adicionar} style={{ alignItems: 'flex-end' }}>
            <div className="form-group"><label>Grupo</label>
              <input className="form-control" list="grupos-plano" value={nova.grupo} onChange={e => setNova({ ...nova, grupo: e.target.value })} placeholder="Ex.: Administrativo" />
              <datalist id="grupos-plano">{[...new Set(plano.map(c => c.grupo))].map(g => <option key={g} value={g} />)}</datalist>
            </div>
            <div className="form-group"><label>Nova categoria</label><input className="form-control" value={nova.nome} onChange={e => setNova({ ...nova, nome: e.target.value })} placeholder="Ex.: Aluguel" /></div>
            <div className="form-group" style={{ flex: '0 0 auto' }}><button type="submit" className="btn btn-primary"><IconeMais /> Adicionar</button></div>
          </form>
        </div>
        <div className="modal-footer"><button type="button" className="btn btn-secondary" onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}
