// GET /api/investimentos[?projetar_ate=YYYY-MM-DD] — posição estimada dos investimentos (CDB), dia a dia, e a
// projeção pela última taxa do CDI. Quem vê Investimentos, DRE ou Fluxo de caixa. Cálculo em src/lib/investimentosDados.js.
import { supabaseAdmin } from '@/lib/agenteApi';
import { exigirLogin } from '@/lib/authApi';
import { carregarInvestimentos } from '@/lib/investimentosDados';

export const maxDuration = 60;

export async function GET(request) {
  const negado = await exigirLogin(request, { areas: ['investimentos', 'dre', 'fluxo'], nivel: 'ver_tudo' });
  if (negado) return negado;
  const ate = new URL(request.url).searchParams.get('projetar_ate');
  try {
    const r = await carregarInvestimentos(supabaseAdmin, { projetarAte: /^\d{4}-\d{2}-\d{2}$/.test(ate || '') ? ate : null });
    if (!r) return Response.json({ error: 'Investimentos ainda não estão ativos: rode migration_investimentos.sql no Supabase.', falta_migracao: true }, { status: 503 });
    return Response.json(r);
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
