// Ações sobre contas recorrentes usadas no mapa e na edição de conta

const proximoMes = (data) => {
  const [a, m] = String(data).slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 10); // 1º dia do mês seguinte
};

// Novo valor padrão da recorrente, valendo do mês de `data` em diante: muda a recorrente e as contas dela ainda a
// pagar (Programado) dos meses seguintes. A conta do próprio mês é salva por quem chama.
export async function aplicarValorPadrao(supabase, recorrenciaId, valor, data) {
  const r1 = await supabase.from('contas_recorrentes').update({ valor }).eq('id', recorrenciaId);
  if (r1.error) return r1.error;
  const r2 = await supabase.from('contas_pagar').update({ valor, updated_at: new Date().toISOString() })
    .eq('recorrencia_id', recorrenciaId).eq('status', 'Programado').gte('vencimento', proximoMes(data));
  return r2.error || null;
}
