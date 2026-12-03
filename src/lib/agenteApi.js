// Utilitários das rotas /api/agente/* consultadas pelo assistente (OpenClaw).
// Todas as rotas são somente leitura e exigem o header Authorization: Bearer <OPENCLAW_API_KEY>.
import { createClient } from '@supabase/supabase-js';
import { timingSafeEqual } from 'crypto';

export const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Retorna uma Response de erro quando a chave não confere; null quando autorizado.
export function verificarChave(request) {
  const esperada = process.env.OPENCLAW_API_KEY;
  if (!esperada) return Response.json({ error: 'OPENCLAW_API_KEY não configurada no servidor' }, { status: 500 });
  const recebida = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(recebida);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: 'não autorizado' }, { status: 401 });
  }
  return null;
}

export const hojeISO = () => new Date().toISOString().split('T')[0];

// Minúsculas e sem acento, para casar "caribe" com "Caribé"
export const normalizar = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Mesmo cálculo de competência usado no painel (getMesPrestacao): mês anterior ao vencimento,
// exceto contratos com cobrança no mesmo mês. Retorna "YYYY-MM".
export function competencia(parcela, contrato) {
  const base = parcela.data_original || parcela.data_vencimento;
  const d = new Date(base + 'T12:00:00Z');
  if (!contrato?.cobranca_mesmo_mes) d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

// Status "em aberto" no painel: tudo que não é Paga nem Congelada (Reprogramada segue em aberto)
export const STATUS_FECHADOS = '(Paga,Congelada)';
