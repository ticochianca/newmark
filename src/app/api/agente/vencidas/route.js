// GET /api/agente/vencidas
// Parcelas em aberto com vencimento passado, agrupadas por cliente, e quando os pagamentos
// foram lançados pela última vez no painel (para a resposta deixar claro até quando está atualizado).
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, hojeISO, competencia, STATUS_FECHADOS } from '@/lib/agenteApi';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'cobrancas');
  if (fora) return fora;

  const hoje = hojeISO();

  const [{ data: vencidas, error }, { data: ultimoPag }, ultimoLanc] = await Promise.all([
    supabaseAdmin
      .from('parcelas')
      .select('valor, data_vencimento, data_original, contratos(titulo, cobranca_mesmo_mes, clientes(apelido, nome))')
      .not('status', 'in', STATUS_FECHADOS)
      .lt('data_vencimento', hoje)
      .order('data_vencimento', { ascending: true }),
    supabaseAdmin
      .from('parcelas')
      .select('data_pagamento')
      .eq('status', 'Paga')
      .not('data_pagamento', 'is', null)
      .order('data_pagamento', { ascending: false })
      .limit(1),
    supabaseAdmin
      .from('parcelas')
      .select('pagamento_registrado_em')
      .not('pagamento_registrado_em', 'is', null)
      .order('pagamento_registrado_em', { ascending: false })
      .limit(1),
  ]);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const porCliente = {};
  (vencidas || []).forEach(p => {
    const nome = p.contratos?.clientes?.apelido || p.contratos?.clientes?.nome || 'Sem nome';
    if (!porCliente[nome]) porCliente[nome] = { cliente: nome, razao_social: p.contratos?.clientes?.nome, total: 0, parcelas: [] };
    porCliente[nome].total += Number(p.valor);
    porCliente[nome].parcelas.push({
      servico: p.contratos?.titulo,
      valor: Number(p.valor),
      vencimento_original: p.data_original || p.data_vencimento,
      vencimento_atual: p.data_vencimento, // difere do original quando a parcela foi reprogramada
      competencia: competencia(p, p.contratos),
      dias_em_atraso: Math.floor((new Date(hoje) - new Date(p.data_vencimento)) / 86400000),
    });
  });

  return Response.json({
    hoje,
    // Momento em que alguém registrou um pagamento no painel pela última vez (null até o primeiro registro após esta versão)
    ultimo_lancamento_de_pagamento_em: ultimoLanc.error ? null : (ultimoLanc.data?.[0]?.pagamento_registrado_em || null),
    // Data de pagamento mais recente entre as parcelas pagas
    data_pagamento_mais_recente: ultimoPag?.[0]?.data_pagamento || null,
    total_vencido: Object.values(porCliente).reduce((s, c) => s + c.total, 0),
    clientes: Object.values(porCliente).sort((a, b) => a.cliente.localeCompare(b.cliente)),
  });
}
