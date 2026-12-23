// Saldo do Inter no fim de várias datas (servidor): o saldo de agora + o extrato do período, voltando pelas
// movimentações. O endpoint de saldo por data do Inter tem limite por minuto e não aguenta uma consulta por mês.
// Usado pela DRE do painel (/api/inter/saldos) e do Teco (/api/agente/dre).
import { consultarSaldo, listarExtrato } from '@/lib/inter';
import { hojeBrasil, saldoNasDatas } from '@/lib/saldo.mjs';

const somaDia = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// → { hoje, saldo_hoje, saldos: { data: valor } } (só datas passadas, até 3 anos)
export async function saldosNoFimDe(datasPedidas) {
  const hoje = hojeBrasil();
  const limite = somaDia(hoje, -3 * 366);
  const datas = [...new Set(datasPedidas)].filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < hoje && d >= limite).sort();
  const [agora, transacoes] = await Promise.all([
    consultarSaldo(),
    datas.length ? listarExtrato({ dataInicio: somaDia(datas[0], 1), dataFim: hoje }) : [],
  ]);
  const itens = transacoes.map(t => ({ data: String(t.dataTransacao || t.dataInclusao).slice(0, 10), tipo: t.tipoOperacao === 'C' ? 'entrada' : 'saida', valor: Number(t.valor) }));
  return { hoje, saldo_hoje: Number(agora.disponivel), saldos: saldoNasDatas(itens, agora.disponivel, datas) };
}
