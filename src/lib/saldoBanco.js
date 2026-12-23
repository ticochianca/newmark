// Saldo do Inter no fim de várias datas (servidor): o saldo de agora + o extrato do período, voltando pelas
// movimentações. O endpoint de saldo por data do Inter tem limite por minuto e não aguenta uma consulta por mês.
// Datas com mais de 5 dias ficam guardadas em saldos_bancarios (migration_saldos_bancarios.sql): depois da primeira
// vez, só o saldo de hoje vai ao Inter. Usado pela DRE do painel (/api/inter/saldos) e do Teco (/api/agente/dre).
import { createClient } from '@supabase/supabase-js';
import { consultarSaldo, listarExtrato } from '@/lib/inter';
import { hojeBrasil, saldoNasDatas } from '@/lib/saldo.mjs';

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const somaDia = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// → { hoje, saldo_hoje, saldos: { data: valor } } (só datas passadas, até 3 anos)
export async function saldosNoFimDe(datasPedidas) {
  const hoje = hojeBrasil();
  const limite = somaDia(hoje, -3 * 366);
  const fechado = somaDia(hoje, -5); // até aqui o saldo do dia já não muda (lançamentos atrasados entram em poucos dias)
  const datas = [...new Set(datasPedidas)].filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < hoje && d >= limite).sort();

  // guardados (se a tabela ainda não existir, segue sem cache)
  const guardados = {};
  if (datas.length) {
    const { data, error } = await sb.from('saldos_bancarios').select('data, saldo').in('data', datas);
    if (!error) (data || []).forEach(r => { guardados[r.data] = Number(r.saldo); });
  }
  const faltam = datas.filter(d => !(d in guardados));

  const [agora, transacoes] = await Promise.all([
    consultarSaldo(),
    faltam.length ? listarExtrato({ dataInicio: somaDia(faltam[0], 1), dataFim: hoje }) : [],
  ]);
  const itens = transacoes.map(t => ({ data: String(t.dataTransacao || t.dataInclusao).slice(0, 10), tipo: t.tipoOperacao === 'C' ? 'entrada' : 'saida', valor: Number(t.valor) }));
  const calculados = saldoNasDatas(itens, agora.disponivel, faltam);
  const novos = Object.entries(calculados).filter(([d]) => d <= fechado).map(([data, saldo]) => ({ data, saldo }));
  if (novos.length) await sb.from('saldos_bancarios').upsert(novos).then(() => null, () => null);

  return { hoje, saldo_hoje: Number(agora.disponivel), saldos: { ...guardados, ...calculados } };
}
