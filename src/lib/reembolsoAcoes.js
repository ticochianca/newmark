// Marcar reembolso / comissão de prospecção como pago, ligando (opcionalmente) ao pagamento já lançado em contas a
// pagar. Usado pela tela de Reembolsos (sessão do admin) e pelo Teco (service role). Devolve o erro ou null.
import { CATEGORIA_DO_TIPO } from '@/lib/reembolsoPagamento.mjs';

const juntar = (...t) => t.map(x => String(x || '').trim()).filter(Boolean).join(' — ') || null;
const falta = (e) => e && /conta_pagar_id|prospeccao_conta_id/.test(e.message); // migration_reembolso_conta.sql ainda não rodou

// Conta ligada a algum reembolso/comissão: { conta_id: 'o que está ligado' } (para avisar se já foi usada)
export async function carregarVinculos(supabase) {
  const out = {};
  const [r, c, k] = await Promise.all([
    supabase.from('reembolsos').select('conta_pagar_id, descricao, usuario_nome').not('conta_pagar_id', 'is', null),
    supabase.from('prospeccao_comissoes').select('conta_pagar_id, descricao').not('conta_pagar_id', 'is', null),
    supabase.from('contratos').select('prospeccao_conta_id, titulo, clientes(apelido, nome)').not('prospeccao_conta_id', 'is', null),
  ]);
  (r.data || []).forEach(x => { out[x.conta_pagar_id] = `Reembolso ${x.usuario_nome || ''}: ${x.descricao}`; });
  (c.data || []).forEach(x => { out[x.conta_pagar_id] = `Comissão de prospecção: ${x.descricao || ''}`; });
  (k.data || []).forEach(x => { out[x.prospeccao_conta_id] = `Prospecção ${x.clientes?.apelido || x.clientes?.nome || ''} (${x.titulo})`; });
  return out;
}

// item: { tipo: 'reembolso'|'comissao'|'prospeccao', id (do reembolso, da comissão ou do contrato), descricao,
//         observacao (atual) }
// conta (opcional): a conta a pagar onde o pagamento já está; ajustarCategoria: põe a conta em Reembolsos/Prospecção
export async function marcarPago(supabase, { item, data, observacao, conta = null, ajustarCategoria = false, plano = [] }) {
  const obs = juntar(item.observacao, observacao);
  const tabela = { reembolso: 'reembolsos', comissao: 'prospeccao_comissoes', prospeccao: 'contratos' }[item.tipo];
  const campos = item.tipo === 'prospeccao'
    ? { prospeccao_status: 'Pago', prospeccao_obs: obs, data_pag_prospeccao: data }
    : { status: 'Pago', data_pagamento: data, observacao: obs };
  const ligacao = conta ? { [item.tipo === 'prospeccao' ? 'prospeccao_conta_id' : 'conta_pagar_id']: conta.id } : {};
  let r = await supabase.from(tabela).update({ ...campos, ...ligacao }).eq('id', item.id);
  if (falta(r.error)) r = await supabase.from(tabela).update(campos).eq('id', item.id); // sem a coluna: marca sem ligar
  if (r.error) return r.error;
  return conta ? ajustarConta(supabase, { item, conta, ajustarCategoria, plano }) : null;
}

// Liga um item já pago ao pagamento (Teco: depois de marcar) e ajusta a conta
export async function ligarPagamento(supabase, { item, conta, ajustarCategoria = true, plano = [] }) {
  const tabela = { reembolso: 'reembolsos', comissao: 'prospeccao_comissoes', prospeccao: 'contratos' }[item.tipo];
  const r = await supabase.from(tabela).update({ [item.tipo === 'prospeccao' ? 'prospeccao_conta_id' : 'conta_pagar_id']: conta.id }).eq('id', item.id);
  if (r.error && !falta(r.error)) return r.error;
  return ajustarConta(supabase, { item, conta, ajustarCategoria, plano });
}

// A conta do pagamento: categoria certa, descrição se não tiver e nota de para que foi
async function ajustarConta(supabase, { item, conta, ajustarCategoria, plano }) {
  const cat = plano.find(c => c.nome === CATEGORIA_DO_TIPO[item.tipo] && c.ativo !== false);
  const nota = `Pagamento de: ${item.descricao}`;
  const up = {
    observacao: String(conta.observacao || '').includes(nota) ? conta.observacao : juntar(conta.observacao, nota),
    ...(conta.descricao ? {} : { descricao: item.descricao }),
    ...(ajustarCategoria && cat ? { categoria_id: cat.id } : {}),
    updated_at: new Date().toISOString(),
  };
  const rc = await supabase.from('contas_pagar').update(up).eq('id', conta.id);
  return rc.error || null;
}
