// Ações sobre um mês de uma conta recorrente — usadas pelo mapa (navegador, sessão do admin) e pelo Teco
// (servidor, service role). Recebem o cliente Supabase e a célula do mês (de montarMapa em recorrentesMapa.mjs):
// { estado, conta?, vencimento?, valor }. Devolvem o erro do Supabase ou null.

import { rotuloMes } from '@/lib/recorrentesMapa.mjs';

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
export const descLancamento = (c) => (c
  ? `${c.favorecido}${c.descricao ? ` · ${c.descricao}` : ''} — ${dm(c.data_pagamento || c.vencimento)}, R$ ${brl(c.valor_pago ?? c.valor)}`
  : 'lançamento apagado');

// Estados em que dá para mudar o valor, dizer "não vai ter pagamento" ou "foi pago junto"; e os que dá para desfazer
export const ESTADOS_ABERTOS = ['sem_conta', 'vencida', 'a_vencer', 'previsto'];
export const ESTADOS_DESFAZIVEIS = ['cancelada', 'incluido'];

const proximoMes = (data) => {
  const [a, m] = String(data).slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 10); // 1º dia do mês seguinte
};
const agora = () => new Date().toISOString();
const juntarObs = (...t) => t.filter(Boolean).join(' · ') || null;

// Conta nova da recorrente para o mês (quando ainda não existe)
const contaNova = (rec, cel, campos) => ({
  favorecido: rec.favorecido, favorecido_doc: rec.favorecido_doc || null, descricao: rec.descricao || null,
  valor: Number(rec.valor), valor_estimado: !!rec.valor_variavel, vencimento: cel.vencimento, forma: rec.forma,
  pix_chave: rec.pix_chave || null, recorrencia_id: rec.id, origem: 'recorrencia', categoria_id: rec.categoria_id || null,
  ...campos,
});

// Novo valor padrão da recorrente, valendo do mês de `data` em diante: muda a recorrente e as contas dela ainda a
// pagar (Programado) dos meses seguintes. A conta do próprio mês é salva por quem chama.
export async function aplicarValorPadrao(supabase, recorrenciaId, valor, data) {
  const r1 = await supabase.from('contas_recorrentes').update({ valor }).eq('id', recorrenciaId);
  if (r1.error) return r1.error;
  const r2 = await supabase.from('contas_pagar').update({ valor, updated_at: agora() })
    .eq('recorrencia_id', recorrenciaId).eq('status', 'Programado').gte('vencimento', proximoMes(data));
  return r2.error || null;
}

// Valor do mês (a conta Programada, ou cria a conta se ainda não existe) — deixa de ser estimativa. padrao: vale
// também para a recorrente e as contas dela ainda a pagar dos meses seguintes.
export async function salvarValorMes(supabase, { rec, mes, cel, valor, padrao = false, nota = null }) {
  const r = cel.conta
    ? await supabase.from('contas_pagar').update({ valor, valor_estimado: false, updated_at: agora(), ...(nota ? { observacao: juntarObs(cel.conta.observacao, nota) } : {}) }).eq('id', cel.conta.id)
    : await supabase.from('contas_pagar').insert(contaNova(rec, cel, { valor, valor_estimado: false, status: 'Programado', ...(nota ? { observacao: nota } : {}) }));
  if (r.error) return r.error;
  return padrao ? aplicarValorPadrao(supabase, rec.id, valor, `${mes}-01`) : null;
}

// "Não vai ter pagamento": a conta do mês fica Cancelada (se não existe, cria já cancelada). Sai das pendências,
// não entra na DRE e a sincronização não gera esse mês de novo.
export async function dispensarMes(supabase, { rec, mes, cel, motivo = '', nota = null }) {
  const obs = juntarObs(`Sem pagamento em ${rotuloMes(mes)}${String(motivo).trim() ? `: ${String(motivo).trim()}` : ''}`, nota);
  const { error } = cel.conta
    ? await supabase.from('contas_pagar').update({ status: 'Cancelado', observacao: juntarObs(cel.conta.observacao, obs), updated_at: agora() }).eq('id', cel.conta.id)
    : await supabase.from('contas_pagar').insert(contaNova(rec, cel, { status: 'Cancelado', observacao: obs }));
  return error || null;
}

// "Pago junto com outro lançamento": a conta do mês fica Cancelada apontando para o lançamento (pago_em_conta_id) —
// não conta em dobro na DRE e o mapa mostra como pago, dizendo onde.
export async function vincularPagoJunto(supabase, { rec, cel, alvo, nota = null }) {
  const obs = juntarObs(`Pago junto com ${descLancamento(alvo)}`, nota);
  const { error } = cel.conta
    ? await supabase.from('contas_pagar').update({ status: 'Cancelado', pago_em_conta_id: alvo.id, observacao: juntarObs(cel.conta.observacao, obs), updated_at: agora() }).eq('id', cel.conta.id)
    : await supabase.from('contas_pagar').insert(contaNova(rec, cel, { valor_estimado: false, status: 'Cancelado', pago_em_conta_id: alvo.id, observacao: obs }));
  return error || null;
}

// Desfaz "sem pagamento" / "pago junto": a conta volta a Programada (se o mês já passou, volta a ser pendência)
export async function desfazerMes(supabase, { cel }) {
  const obs = String(cel.conta.observacao || '').split(' · ')
    .filter(t => !t.startsWith('Sem pagamento em ') && !t.startsWith('Pago junto com ') && !t.startsWith('pelo Teco')).join(' · ') || null;
  const campos = { status: 'Programado', observacao: obs, updated_at: agora() };
  if (cel.conta.pago_em_conta_id) campos.pago_em_conta_id = null;
  const { error } = await supabase.from('contas_pagar').update(campos).eq('id', cel.conta.id);
  return error || null;
}
