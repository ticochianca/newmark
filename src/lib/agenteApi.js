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

// Conciliação de contas a pagar (/api/agente/contas-pagar/conciliacao).
// Padrão: a mesma chave do Teco (OPENCLAW_API_KEY). Se OPENCLAW_CONCILIACAO_API_KEY estiver configurada, a rota passa
// a exigir só ela (permissão própria) e a chave geral recebe 403.
export function verificarChaveConciliacao(request) {
  const propria = process.env.OPENCLAW_CONCILIACAO_API_KEY;
  if (!propria) return verificarChave(request);
  const recebida = Buffer.from((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  const igual = (chave) => { const b = Buffer.from(chave || ''); return b.length > 0 && recebida.length === b.length && timingSafeEqual(recebida, b); };
  if (igual(propria)) return null;
  if (igual(process.env.OPENCLAW_API_KEY)) return Response.json({ error: 'essa operação exige a permissão de conciliação (chave própria)' }, { status: 403 });
  return Response.json({ error: 'não autorizado' }, { status: 401 });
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

// Data (YYYY-MM-DD) de referência da competência — usada para saber quem estava alocado
export function dataCompetencia(parcela, contrato) {
  const base = parcela.data_original || parcela.data_vencimento;
  const d = new Date(base + 'T12:00:00Z');
  if (!contrato?.cobranca_mesmo_mes) d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().split('T')[0];
}

// Alocações (contrato_atendentes) ativas numa data
export function alocacoesAtivas(atendentes, dataISO) {
  return (atendentes || []).filter(a => (!a.data_inicio || a.data_inicio <= dataISO) && (!a.data_fim || a.data_fim >= dataISO));
}

// Intervalo [inicio, fim] a partir de ?mes=YYYY-MM ou ?de=YYYY-MM-DD&ate=YYYY-MM-DD (padrão: mês atual)
export function lerPeriodo(searchParams) {
  const de = searchParams.get('de');
  const ate = searchParams.get('ate');
  if (de || ate) {
    if ((de && !/^\d{4}-\d{2}-\d{2}$/.test(de)) || (ate && !/^\d{4}-\d{2}-\d{2}$/.test(ate))) return { erro: 'de/ate devem estar no formato YYYY-MM-DD' };
    return { inicio: de || '2000-01-01', fim: ate || '2100-12-31' };
  }
  const mes = searchParams.get('mes') || hojeISO().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(mes)) return { erro: 'mes deve estar no formato YYYY-MM' };
  const [ano, mm] = mes.split('-').map(Number);
  return { mes, inicio: `${mes}-01`, fim: new Date(Date.UTC(ano, mm, 0)).toISOString().split('T')[0] };
}

export const nomeCliente = (c) => c?.apelido || c?.nome || 'Sem nome';

// Filtra uma lista de clientes pelo termo (apelido ou razão social, sem acento)
export const casaCliente = (cliente, termo) => !termo || normalizar(cliente?.apelido).includes(termo) || normalizar(cliente?.nome).includes(termo);

// Pessoa da Newmark pelo nome (exato, primeiro nome ou trecho). Só devolve se for uma única pessoa ativa.
export const resolverPessoa = (profiles, nome) => {
  const termo = normalizar(nome);
  if (!termo) return null;
  const ativos = profiles.filter(p => p.ativo !== false);
  const exatos = ativos.filter(p => normalizar(p.nome) === termo);
  if (exatos.length === 1) return exatos[0];
  const achados = ativos.filter(p => normalizar(p.nome).startsWith(termo + ' ') || normalizar(p.nome).includes(termo));
  return achados.length === 1 ? achados[0] : null;
};

// Valor em reais vindo de texto: aceita 85, "85.50", "85,50", "R$ 1.234,56". Devolve NaN se inválido.
export function lerValor(v) {
  if (typeof v === 'number') return Math.round(v * 100) / 100;
  const txt = String(v ?? '').replace(/[R$\s]/g, '');
  if (!txt) return NaN;
  return Math.round(Number(txt.includes(',') ? txt.replace(/\./g, '').replace(',', '.') : txt) * 100) / 100;
}
