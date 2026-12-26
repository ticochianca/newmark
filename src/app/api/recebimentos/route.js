// GET /api/recebimentos — receitas normalizadas para a Análise de recebimentos (parcelas, avulsos e recebimentos
// tirados do extrato), com quem atende cada contrato. Qualquer usuário logado e ativo. Regras em src/lib/analiseRecebimentos.mjs.
import { supabaseAdmin } from '@/lib/agenteApi';
import { exigirLogin } from '@/lib/authApi';
import { carregarItensReceita } from '@/lib/analiseRecebimentosDados';

export const maxDuration = 60;

export async function GET(request) {
  const negado = await exigirLogin(request, { areas: ['recebimentos'] });
  if (negado) return negado;
  try {
    return Response.json(await carregarItensReceita(supabaseAdmin));
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
