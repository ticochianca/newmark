// GET /api/inter/saldos?datas=2026-10-31,2026-11-30 — saldo disponível do Inter no fim de cada data, mais o de agora.
// Usado pela DRE (linha "Saldo bancário"). Só Administrador.
// Uma consulta de saldo (hoje) + o extrato do período, voltando pelas movimentações: o endpoint de saldo por data do
// Inter tem limite por minuto e não aguenta uma consulta por mês.
import { consultarSaldo, listarExtrato } from '@/lib/inter';
import { hojeBrasil, saldoNasDatas } from '@/lib/saldo.mjs';
import { exigirLogin } from '@/lib/authApi';

export const maxDuration = 60;

const somaDia = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export async function GET(request) {
  const negado = await exigirLogin(request, { admin: true });
  if (negado) return negado;
  const hoje = hojeBrasil();
  const limite = somaDia(hoje, -3 * 366); // até 3 anos para trás
  const datas = [...new Set(String(new URL(request.url).searchParams.get('datas') || '').split(','))]
    .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < hoje && d >= limite).sort();

  try {
    const [agora, transacoes] = await Promise.all([
      consultarSaldo(),
      datas.length ? listarExtrato({ dataInicio: somaDia(datas[0], 1), dataFim: hoje }) : [],
    ]);
    const itens = transacoes.map(t => ({ data: String(t.dataTransacao || t.dataInclusao).slice(0, 10), tipo: t.tipoOperacao === 'C' ? 'entrada' : 'saida', valor: Number(t.valor) }));
    return Response.json({ hoje, saldo_hoje: Number(agora.disponivel), saldos: saldoNasDatas(itens, agora.disponivel, datas) });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
