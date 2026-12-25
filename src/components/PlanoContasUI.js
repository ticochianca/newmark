"use client";

// Peças do plano de contas usadas no Extrato e em Contas a pagar (só Administrador; RLS garante no banco):
//   SelectCategoria  — select agrupado do plano
//   ModalCategorias  — categoria única ou rateio de uma conta (a soma fecha o total/valor pago) e observações
//   ModalPlanoContas — editor do plano (reexportado de PlanoContasEditor.js)
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { IconeMais } from '@/components/Icones';
import { validarRateio, totalDaConta, ehAntecipacao, chavePessoa, saldoAntecipacao, validarAbatimento, carregarAntecipacoes } from '@/lib/contasPagar.mjs';

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const lerValor = (s) => { const t = String(s ?? '').replace(/[R$\s]/g, ''); return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };
export const nomeCat = (cat) => (cat ? `${cat.grupo} > ${cat.nome}` : '');
const virgula = (v) => Number(v).toFixed(2).replace('.', ',');

// Plano de contas (todas, inclusive desativadas) e rateios por conta; null quando a migration ainda não rodou
export async function carregarPlanoERateios() {
  const [{ data: cats, error: eCats }, { data: rats, error: eRats }] = await Promise.all([
    supabase.from('plano_contas').select('*').order('ordem').order('nome'),
    supabase.from('contas_pagar_rateio').select('*'),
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

// Linhas de rateio (categoria, valor, detalhe) com "Faltam/Passou" — usado aqui e no "Tratar saída" do Extrato.
// linhas: [{ categoria_id, valor (texto), descricao, pessoa? }]. Antecipação de Resultado aceita valor negativo
// (abatimento) e tem o campo Pessoa (de quem é a antecipação, se não for o favorecido da conta).
export const linhaRateioVazia = (valor = '') => ({ categoria_id: '', valor, descricao: '', pessoa: '' });
export const faltaNoRateio = (linhas, total) => Math.round((total - linhas.reduce((t, l) => t + (lerValor(l.valor) || 0), 0)) * 100) / 100;
export function EditorRateio({ plano, total, linhas, setLinhas, favorecido = '' }) {
  const antecipacao = (l) => ehAntecipacao(plano.find(c => c.id === l.categoria_id));
  const linha = (i, campos) => setLinhas(ls => ls.map((l, j) => (j === i ? { ...l, ...campos } : l)));
  const falta = faltaNoRateio(linhas, total);
  const dividida = linhas.length > 1;
  return (
    <>
      {linhas.map((l, i) => (
        <div className="form-row" key={i} style={{ alignItems: 'flex-end' }}>
          <div className="form-group" style={{ flex: 2 }}>{i === 0 && <label>Categoria</label>}<SelectCategoria plano={plano} value={l.categoria_id} vazio="Escolha…" onChange={v => linha(i, { categoria_id: v })} ariaLabel={`Categoria ${i + 1}`} /></div>
          {dividida && <div className="form-group" style={{ flex: 1 }}>{i === 0 && <label>Valor (R$)</label>}<input className="form-control" inputMode="decimal" value={l.valor} placeholder="0,00" onChange={e => linha(i, { valor: e.target.value })}
            onFocus={() => { const resto = faltaNoRateio(linhas, total); if (!l.valor.trim() && resto > 0) linha(i, { valor: virgula(resto) }); }} aria-label={`Valor ${i + 1}`} /></div>}
          {dividida && <div className="form-group" style={{ flex: 2 }}>{i === 0 && <label>Detalhe (opcional)</label>}<input className="form-control" value={l.descricao} placeholder="Ex.: Uber, almoço cliente" onChange={e => linha(i, { descricao: e.target.value })} aria-label={`Detalhe ${i + 1}`} /></div>}
          {dividida && antecipacao(l) && <div className="form-group" style={{ flex: 1.3 }}><label>Pessoa</label><input className="form-control" value={l.pessoa || ''} placeholder={favorecido.split(' ')[0] || 'Quem'} title="De quem é a antecipação (vazio = o favorecido da conta). Valor negativo = abatimento." onChange={e => linha(i, { pessoa: e.target.value })} aria-label={`Pessoa ${i + 1}`} /></div>}
          {dividida && (
            <div className="form-group" style={{ flex: '0 0 auto' }}><button type="button" className="icon-btn danger" aria-label={`Remover linha ${i + 1}`} onClick={() => setLinhas(ls => ls.filter((_, j) => j !== i))}>×</button></div>
          )}
        </div>
      ))}
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-secondary" onClick={() => setLinhas(ls => {
          const resto = faltaNoRateio(ls, total);
          return [...ls, linhaRateioVazia(resto > 0 ? virgula(resto) : '')];
        })}><IconeMais /> Dividir em mais uma categoria</button>
        {dividida && (
          <span className="sub-text" style={{ color: Math.abs(falta) >= 0.01 ? 'var(--danger)' : undefined }}>
            {Math.abs(falta) < 0.01 ? `Soma fecha com o total de ${fmt(total)} ✓` : falta > 0 ? `Faltam ${fmt(falta)} de ${fmt(total)}` : `Passou ${fmt(-falta)} do total de ${fmt(total)}`}
          </span>
        )}
      </div>
    </>
  );
}

// conta: { id, favorecido, status, valor, valor_pago, categoria_id, observacao? }; rateioAtual: [{categoria_id, valor, descricao}]
// podeRatear: false quando migration_rateio_contas.sql ainda não rodou (só categoria única)
export function ModalCategorias({ conta, rateioAtual, plano, podeRatear = true, onClose, onSaved }) {
  const total = totalDaConta(conta);
  const [linhas, setLinhas] = useState(() => (rateioAtual?.length
    ? rateioAtual.map(x => ({ categoria_id: x.categoria_id, valor: virgula(x.valor), descricao: x.descricao || '', pessoa: x.pessoa || '' }))
    : [{ categoria_id: conta.categoria_id || '', valor: virgula(total), descricao: '' }]));
  const [obs, setObs] = useState(conta.observacao || '');
  const [desc, setDesc] = useState(conta.descricao || '');
  const [salvando, setSalvando] = useState(false);
  const falta = faltaNoRateio(linhas, total);
  const dividida = linhas.length > 1;
  // saldo de antecipação de cada pessoa com linha de Antecipação (sem contar esta conta)
  const [antecip, setAntecip] = useState(null);
  const temAntecipacao = linhas.some(l => ehAntecipacao(plano.find(c => c.id === l.categoria_id)));
  useEffect(() => {
    if (!temAntecipacao || antecip) return;
    carregarAntecipacoes(supabase, plano).then(setAntecip).catch(() => {});
  }, [temAntecipacao, antecip, plano]);
  const saldos = antecip && temAntecipacao ? [...new Map(linhas.filter(l => ehAntecipacao(plano.find(c => c.id === l.categoria_id)))
    .map(l => { const quem = l.pessoa?.trim() || conta.favorecido; return [chavePessoa(quem), quem]; })).values()]
    .map(quem => ({ quem: quem.split(' ')[0], saldo: saldoAntecipacao({ ...antecip, plano, pessoa: quem, exceto: conta.id }) })) : [];

  const salvar = async () => {
    const preenchidas = linhas.filter(l => l.categoria_id || lerValor(l.valor) !== 0);
    setSalvando(true);
    let erro;
    // só mexe na observação se ela veio com a conta (não apaga a que já existe por engano)
    const observacao = {
      ...('observacao' in conta ? { observacao: obs.trim() || null } : {}),
      ...('descricao' in conta ? { descricao: desc.trim() || null } : {}),
    };
    if (preenchidas.length <= 1) {
      erro = (await supabase.from('contas_pagar').update({ categoria_id: preenchidas[0]?.categoria_id || null, ...observacao, updated_at: new Date().toISOString() }).eq('id', conta.id)).error?.message;
      if (!erro && podeRatear) erro = (await supabase.from('contas_pagar_rateio').delete().eq('conta_id', conta.id)).error?.message;
    } else {
      const r = validarRateio(preenchidas, total, plano, lerValor);
      if (!r.erros.length && r.itens.some(x => x.valor < 0)) {
        const dados = antecip || await carregarAntecipacoes(supabase, plano);
        r.erros.push(...validarAbatimento({ itens: r.itens, conta, ...dados, plano, fmt }));
      }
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
          {podeRatear ? <EditorRateio plano={plano} total={total} linhas={linhas} setLinhas={setLinhas} favorecido={conta.favorecido} /> : (
            <div className="form-group"><label>Categoria</label><SelectCategoria plano={plano} value={linhas[0].categoria_id} vazio="Escolha…" onChange={v => setLinhas([{ ...linhas[0], categoria_id: v }])} ariaLabel="Categoria" /></div>
          )}
          {saldos.length > 0 && (
            <p className="sub-text" style={{ marginTop: '10px' }}>
              Saldo de antecipação (sem esta conta): {saldos.map(s => `${s.quem} ${fmt(s.saldo)}`).join(' · ')}. Para abater, use valor negativo em Antecipação de Resultado — não pode passar do saldo.
            </p>
          )}
          {'descricao' in conta && (
            <div className="form-group" style={{ marginTop: '14px' }}>
              <label>Descrição</label>
              <input className="form-control" value={desc} onChange={e => setDesc(e.target.value)} placeholder="Ex.: Reembolso cartão — 2 meses de Amália" />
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

// Editor do plano de contas (categorias e subcategorias): ver PlanoContasEditor.js
export { ModalPlanoContas } from '@/components/PlanoContasEditor';
