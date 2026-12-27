// Conciliação das contas a pagar com as saídas do extrato do Inter (tela Extrato; quem altera Extrato ou Contas a pagar).
//   GET  ?dias=45  — gera recorrências, concilia o que for seguro e devolve "precisa de atenção" e "sem programação"
//   POST { acao: 'vincular', conta_id, extrato_id, data, observacao? }
//        { acao: 'ignorar', extrato_id, data, motivo? }                         — não é conta a pagar (motivo = observações)
//        { acao: 'criar', extrato_id, data, favorecido, descricao?, categoria_id?, observacao? } — cadastra já conciliada
//        { acao: 'confirmar_sugestao', conta_id }  — "Muito provável" do Teco: concilia com a saída sugerida (relida no Inter)
//        { acao: 'recusar_sugestao', conta_id }    — não é essa saída: descarta e não sugere de novo para essa conta
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';
import { conciliarContasPagar, vincularManual, buscarSaida } from '@/lib/contasPagarSync';
import { alteracoesConciliacao } from '@/lib/contasPagar.mjs';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const FORMA = { PIX: 'pix', PAGAMENTO: 'boleto', DEBITO_EM_CONTA: 'debito', TRANSFERENCIA: 'transferencia' };

export async function GET(request) {
  const negado = await exigirLogin(request, { areas: ['extrato', 'contas_pagar'], nivel: 'alterar' });
  if (negado) return negado;
  const dias = Number(new URL(request.url).searchParams.get('dias')) || 45;
  try {
    return Response.json(await conciliarContasPagar(supabaseAdmin, { dias }));
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}

export async function POST(request) {
  const negado = await exigirLogin(request, { areas: ['extrato', 'contas_pagar'], nivel: 'alterar' });
  if (negado) return negado;
  const b = await request.json().catch(() => ({}));
  try {
    if (b.acao === 'confirmar_sugestao' || b.acao === 'recusar_sugestao') return await tratarSugestao(request, b);
    if (b.acao === 'vincular') {
      const r = await vincularManual(supabaseAdmin, b);
      return r.ok ? Response.json({ ok: true }) : Response.json({ error: r.erro }, { status: r.status });
    }
    const saida = await buscarSaida(b);
    if (!saida) return Response.json({ error: 'saída não encontrada no extrato do Inter nessa data' }, { status: 404 });

    if (b.acao === 'ignorar') {
      const { error } = await supabaseAdmin.from('extrato_saidas_ignoradas').upsert({
        extrato_id: saida.extrato_id, data: saida.data, valor: saida.valor,
        descricao: [saida.titulo, saida.favorecido].filter(Boolean).join(' — '), motivo: (b.motivo || '').trim() || null,
      });
      return error ? Response.json({ error: error.message }, { status: 500 }) : Response.json({ ok: true });
    }
    if (b.acao === 'criar') {
      const favorecido = String(b.favorecido || saida.favorecido || '').trim();
      if (!favorecido) return Response.json({ error: 'informe o favorecido' }, { status: 400 });
      const base = {
        favorecido, favorecido_doc: saida.doc, descricao: (b.descricao || '').trim() || null, valor: saida.valor,
        vencimento: saida.vencimento || saida.data, forma: FORMA[saida.tipo] || 'outro', codigo_barras: saida.codigo_barras,
        pix_chave: saida.pix_chave, origem: 'extrato', observacao: String(b.observacao || '').trim() || null, ...(b.categoria_id ? { categoria_id: b.categoria_id } : {}),
      };
      const { data: nova, error } = await supabaseAdmin.from('contas_pagar').insert({ ...base, ...alteracoesConciliacao(base, saida, 'manual') }).select('id, favorecido, status, valor, valor_pago, categoria_id, observacao').single();
      if (error) return Response.json({ error: error.message.includes('duplicate') ? 'essa saída já foi usada em outra conta' : error.message }, { status: 409 });
      return Response.json({ ok: true, conta: nova });
    }
    return Response.json({ error: 'ação inválida' }, { status: 400 });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}

// Quem decidiu (para a auditoria)
async function emailDe(request) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data } = await supabaseAdmin.auth.getUser(token).catch(() => ({ data: null }));
  return `painel:${data?.user?.email || 'administrador'}`;
}

async function tratarSugestao(request, b) {
  const { data: conta, error } = await supabaseAdmin.from('contas_pagar').select('*').eq('id', String(b.conta_id || '')).maybeSingle();
  if (error) return Response.json({ error: /sugestao/.test(error.message) ? 'rode migration_sugestao_conciliacao.sql' : error.message }, { status: 500 });
  if (!conta) return Response.json({ error: 'conta não encontrada' }, { status: 404 });
  const sug = conta.sugestao_conciliacao;
  if (!sug?.transacao_id) return Response.json({ error: 'essa conta não tem sugestão pendente' }, { status: 409 });
  const executadoPor = await emailDe(request);
  const log = (acao, motivo) => supabaseAdmin.from('contas_pagar_conciliacao_log')
    .insert({ conta_id: conta.id, extrato_id: sug.transacao_id, acao, motivo, executado_por: executadoPor, evidencia: sug, estado_anterior: conta })
    .then(() => {}, () => {});

  if (b.acao === 'recusar_sugestao') {
    const recusadas = [...new Set([...(conta.sugestoes_recusadas || []), sug.transacao_id])];
    const { error: e } = await supabaseAdmin.from('contas_pagar')
      .update({ sugestao_conciliacao: null, sugestoes_recusadas: recusadas, updated_at: new Date().toISOString() }).eq('id', conta.id);
    if (e) return Response.json({ error: e.message }, { status: 500 });
    await log('sugestao_recusada', 'o Thiago disse que não é essa saída');
    return Response.json({ ok: true });
  }

  // Confirmar: a saída é relida no extrato do Inter (data e valor vêm de lá, não da sugestão)
  const r = await vincularManual(supabaseAdmin, { conta_id: conta.id, extrato_id: sug.transacao_id, data: sug.data_liquidacao }, { sugestao_conciliacao: null });
  if (!r.ok) return Response.json({ error: r.erro }, { status: r.status });
  await log('sugestao_confirmada', sug.motivo_texto || sug.motivo);
  return Response.json({ ok: true });
}
