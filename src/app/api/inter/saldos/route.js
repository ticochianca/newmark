// GET /api/inter/saldos?datas=2026-10-31,2026-11-30 — saldo disponível do Inter no fim de cada data, mais o de agora.
// Usado pela DRE (linha "Saldo bancário"). Só Administrador.
import { consultarSaldo } from '@/lib/inter';
import { hojeBrasil } from '@/lib/saldo.mjs';
import { exigirLogin } from '@/lib/authApi';

export const maxDuration = 60;

// Saldo de um dia que já passou não muda: guarda enquanto a instância estiver de pé
const cache = new Map();

export async function GET(request) {
  const negado = await exigirLogin(request, { admin: true });
  if (negado) return negado;
  const hoje = hojeBrasil();
  const datas = [...new Set(String(new URL(request.url).searchParams.get('datas') || '').split(',').filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < hoje))].slice(0, 40);

  let agora;
  try {
    agora = await consultarSaldo();
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
  const saldos = {};
  for (const d of datas) {
    if (!cache.has(d)) {
      try {
        const s = await consultarSaldo(d);
        cache.set(d, Number(s.disponivel));
      } catch {
        saldos[d] = null; // antes da conta existir, ou o Inter recusou: fica sem esse ponto
        continue;
      }
    }
    saldos[d] = cache.get(d);
  }
  return Response.json({ hoje, saldo_hoje: Number(agora.disponivel), saldos });
}
