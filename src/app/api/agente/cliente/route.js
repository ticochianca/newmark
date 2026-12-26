// GET /api/agente/cliente?q=<apelido ou razão social>
// Valor (ticket) e desde quando, alocação atual, próximos vencimentos e parcelas vencidas do cliente.
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, hojeISO, normalizar, competencia, STATUS_FECHADOS } from '@/lib/agenteApi';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora, pessoa: quem, grupo } = await acessoDaConsulta(request, 'clientes');
  if (fora) return fora;
  // Pagamentos e vencimentos só vão para quem recebe "Cobranças e recebimentos"
  const semCobranca = !!(await acessoDaConsulta(request, 'cobrancas')).negado;

  const q = normalizar(new URL(request.url).searchParams.get('q'));
  if (!q) return Response.json({ error: 'informe ?q= com o apelido ou a razão social do cliente' }, { status: 400 });

  const { data: clientes, error } = await supabaseAdmin
    .from('clientes')
    .select('id, nome, apelido, cnpj, status, email_cobranca, telefone, cidade, estado');
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const encontrados = clientes.filter(c => normalizar(c.apelido).includes(q) || normalizar(c.nome).includes(q));
  if (encontrados.length === 0) {
    return Response.json({ encontrados: 0, mensagem: `Nenhum cliente encontrado para "${q}".` });
  }
  // Busca genérica demais: devolve só a lista para o assistente pedir que a pessoa especifique
  if (encontrados.length > 5) {
    return Response.json({
      encontrados: encontrados.length,
      mensagem: 'Busca casou com muitos clientes; peça para especificar.',
      clientes: encontrados.map(c => ({ apelido: c.apelido, razao_social: c.nome })),
    });
  }

  const hoje = hojeISO();
  const ids = encontrados.map(c => c.id);

  const [{ data: contratos, error: e1 }, { data: abertas, error: e2 }, { data: pagas, error: e3 }] = await Promise.all([
    supabaseAdmin
      .from('contratos')
      .select('id, cliente_id, titulo, tipo_cobranca, valor_total, data_inicio, historico_valores, status, congelado, congelado_desde, arquivado, cobranca_mesmo_mes, contrato_atendentes(percentual, data_inicio, data_fim, profiles(nome))')
      .in('cliente_id', ids)
      .eq('arquivado', false)
      .neq('status', 'Aguardando aprovação'),
    supabaseAdmin
      .from('parcelas')
      .select('valor, data_vencimento, data_original, status, nf_numero, contrato_id, contratos!inner(cliente_id, titulo, cobranca_mesmo_mes)')
      .in('contratos.cliente_id', ids)
      .not('status', 'in', STATUS_FECHADOS)
      .order('data_vencimento', { ascending: true }),
    supabaseAdmin
      .from('parcelas')
      .select('valor, data_vencimento, data_original, data_pagamento, forma_pagamento, contratos!inner(cliente_id, titulo, cobranca_mesmo_mes)')
      .in('contratos.cliente_id', ids)
      .eq('status', 'Paga')
      .order('data_pagamento', { ascending: false })
      .limit(30),
  ]);
  if (e1 || e2 || e3) return Response.json({ error: (e1 || e2 || e3).message }, { status: 500 });

  const resultado = encontrados.map(c => {
    const contratosCliente = (contratos || []).filter(k => k.cliente_id === c.id).map(k => {
      const hist = k.historico_valores || [];
      const ultimoReajuste = hist.length ? hist[hist.length - 1] : null;
      const alocacaoAtual = (k.contrato_atendentes || [])
        .filter(a => (!a.data_inicio || a.data_inicio <= hoje) && (!a.data_fim || a.data_fim >= hoje))
        .sort((a, b) => Number(b.percentual) - Number(a.percentual))
        .map(a => ({ pessoa: a.profiles?.nome, percentual: Number(a.percentual), desde: a.data_inicio, ate: a.data_fim }));
      return {
        servico: k.titulo,
        tipo_cobranca: k.tipo_cobranca, // partido_fixo/mensal = valor mensal; etapas = valor total do projeto
        valor_atual: Number(k.valor_total),
        valor_desde: ultimoReajuste?.data_aplicacao || k.data_inicio,
        valor_anterior: ultimoReajuste ? Number(ultimoReajuste.valor_antigo) : null,
        inicio_contrato: k.data_inicio,
        congelado: !!k.congelado,
        congelado_desde: k.congelado ? k.congelado_desde : null,
        responsavel_principal: alocacaoAtual[0]?.pessoa || null,
        alocacao_atual: alocacaoAtual,
      };
    });

    const parcelasCliente = (abertas || []).filter(p => p.contratos?.cliente_id === c.id).map(p => ({
      servico: p.contratos?.titulo,
      valor: Number(p.valor),
      vencimento: p.data_vencimento,
      competencia: competencia(p, p.contratos),
      nf_emitida: !!p.nf_numero,
    }));

    const ultimosPagamentos = (pagas || []).filter(p => p.contratos?.cliente_id === c.id).slice(0, 5).map(p => ({
      servico: p.contratos?.titulo,
      valor: Number(p.valor),
      pago_em: p.data_pagamento,
      forma_pagamento: p.forma_pagamento,
      vencimento: p.data_vencimento,
      competencia: competencia(p, p.contratos),
    }));

    return {
      apelido: c.apelido,
      razao_social: c.nome,
      cnpj: c.cnpj,
      status_cliente: c.status,
      email_cobranca: c.email_cobranca,
      telefone: c.telefone,
      cidade: c.cidade ? `${c.cidade}${c.estado ? '/' + c.estado : ''}` : null,
      ultimos_pagamentos: ultimosPagamentos,
      contratos: contratosCliente,
      parcelas_vencidas: parcelasCliente.filter(p => p.vencimento < hoje),
      proximos_vencimentos: parcelasCliente.filter(p => p.vencimento >= hoje).slice(0, 3),
    };
  });

  if (semCobranca) resultado.forEach(c => { delete c.ultimos_pagamentos; delete c.parcelas_vencidas; delete c.proximos_vencimentos; });
  return Response.json({ hoje, encontrados: resultado.length, ...(semCobranca ? { aviso: `pagamentos e vencimentos não estão liberados para ${grupo ? 'toda a equipe; no grupo não comente' : quem}` } : {}), clientes: resultado });
}
