// GET /api/agente/cliente?q=<apelido ou razão social>
// Valor (ticket) e desde quando, alocação atual, próximos vencimentos e parcelas vencidas do cliente.
import { supabaseAdmin, verificarChave, hojeISO, normalizar, competencia, STATUS_FECHADOS } from '@/lib/agenteApi';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;

  const q = normalizar(new URL(request.url).searchParams.get('q'));
  if (!q) return Response.json({ error: 'informe ?q= com o apelido ou a razão social do cliente' }, { status: 400 });

  const { data: clientes, error } = await supabaseAdmin
    .from('clientes')
    .select('id, nome, apelido, cnpj, status');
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

  const [{ data: contratos, error: e1 }, { data: abertas, error: e2 }] = await Promise.all([
    supabaseAdmin
      .from('contratos')
      .select('id, cliente_id, titulo, tipo_cobranca, valor_total, data_inicio, historico_valores, status, congelado, congelado_desde, arquivado, cobranca_mesmo_mes, contrato_atendentes(percentual, data_inicio, data_fim, profiles(nome))')
      .in('cliente_id', ids)
      .eq('arquivado', false),
    supabaseAdmin
      .from('parcelas')
      .select('valor, data_vencimento, data_original, status, nf_numero, contrato_id, contratos!inner(cliente_id, titulo, cobranca_mesmo_mes)')
      .in('contratos.cliente_id', ids)
      .not('status', 'in', STATUS_FECHADOS)
      .order('data_vencimento', { ascending: true }),
  ]);
  if (e1 || e2) return Response.json({ error: (e1 || e2).message }, { status: 500 });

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

    return {
      apelido: c.apelido,
      razao_social: c.nome,
      cnpj: c.cnpj,
      contratos: contratosCliente,
      parcelas_vencidas: parcelasCliente.filter(p => p.vencimento < hoje),
      proximos_vencimentos: parcelasCliente.filter(p => p.vencimento >= hoje).slice(0, 3),
    };
  });

  return Response.json({ hoje, encontrados: resultado.length, clientes: resultado });
}
