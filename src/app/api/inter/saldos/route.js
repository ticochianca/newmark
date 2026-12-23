// GET /api/inter/saldos?datas=2026-10-31,2026-11-30 — saldo disponível do Inter no fim de cada data, mais o de agora.
// Usado pela DRE (linha "Saldo bancário"). Só Administrador. Cálculo em src/lib/saldoBanco.js.
import { saldosNoFimDe } from '@/lib/saldoBanco';
import { exigirLogin } from '@/lib/authApi';

export const maxDuration = 60;

export async function GET(request) {
  const negado = await exigirLogin(request, { admin: true });
  if (negado) return negado;
  try {
    return Response.json(await saldosNoFimDe(String(new URL(request.url).searchParams.get('datas') || '').split(',')));
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
