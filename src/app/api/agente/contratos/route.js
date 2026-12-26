// GET /api/agente/contratos[?filtro=todos|reajuste|congelados|etapas|sem_alocacao][&q=cliente][&pessoa=nome]
// Lista de contratos (serviços) ativos com valor, desde quando, meses sem reajuste, alocação e situação.
//  - reajuste: partido fixo com 10+ meses desde o último reajuste (mesmo alerta de IPCA do Dashboard)
//  - congelados: contratos congelados, desde quando e previsão de retorno
//  - etapas: contratos por etapas (projeto), com previsão de conclusão
//  - sem_alocacao: contratos sem ninguém alocado hoje
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, hojeISO, alocacoesAtivas, nomeCliente, casaCliente, normalizar } from '@/lib/agenteApi';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

const mesesEntre = (desdeISO, ateISO) => {
  const a = new Date(desdeISO + 'T12:00:00Z');
  const b = new Date(ateISO + 'T12:00:00Z');
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
};

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'clientes');
  if (fora) return fora;

  const sp = new URL(request.url).searchParams;
  const filtro = sp.get('filtro') || 'todos';
  const termo = normalizar(sp.get('q'));
  const pessoa = normalizar(sp.get('pessoa'));
  const hoje = hojeISO();

  const { data, error } = await supabaseAdmin
    .from('contratos')
    .select('titulo, tipo_cobranca, valor_total, data_inicio, data_termino, previsao_conclusao, historico_valores, status, congelado, congelado_desde, congelado_previsao_retorno, percentual_retencao, observacoes, clientes(apelido, nome), contrato_atendentes(percentual, data_inicio, data_fim, profiles(nome))')
    .eq('arquivado', false)
    .neq('status', 'Aguardando aprovação'); // rascunhos do Teco só contam depois de aprovados
  if (error) return Response.json({ error: error.message }, { status: 500 });

  let contratos = (data || []).filter(k => casaCliente(k.clientes, termo)).map(k => {
    const hist = k.historico_valores || [];
    const ult = hist.length ? hist[hist.length - 1] : null;
    const valorDesde = ult?.data_aplicacao || k.data_inicio;
    const aloc = alocacoesAtivas(k.contrato_atendentes, hoje)
      .sort((a, b) => Number(b.percentual) - Number(a.percentual))
      .map(a => ({ pessoa: a.profiles?.nome, percentual: Number(a.percentual) }));
    return {
      cliente: nomeCliente(k.clientes),
      servico: k.titulo,
      tipo_cobranca: k.tipo_cobranca,
      valor_atual: Number(k.valor_total),
      valor_desde: valorDesde,
      meses_desde_ultimo_reajuste: valorDesde ? mesesEntre(valorDesde, hoje) : null,
      quantidade_reajustes: hist.length,
      inicio_contrato: k.data_inicio,
      termino: k.data_termino,
      previsao_conclusao: k.previsao_conclusao,
      status: k.status,
      congelado: !!k.congelado,
      congelado_desde: k.congelado ? k.congelado_desde : null,
      congelado_previsao_retorno: k.congelado ? k.congelado_previsao_retorno : null,
      retem_iss: Number(k.percentual_retencao) > 0,
      alocacao_atual: aloc,
      observacoes: k.observacoes,
    };
  });

  if (pessoa) contratos = contratos.filter(c => c.alocacao_atual.some(a => normalizar(a.pessoa).includes(pessoa)));
  if (filtro === 'reajuste') contratos = contratos.filter(c => c.tipo_cobranca === 'partido_fixo' && !c.congelado && c.meses_desde_ultimo_reajuste >= 10)
    .sort((a, b) => b.meses_desde_ultimo_reajuste - a.meses_desde_ultimo_reajuste);
  else if (filtro === 'congelados') contratos = contratos.filter(c => c.congelado);
  else if (filtro === 'etapas') contratos = contratos.filter(c => c.tipo_cobranca === 'etapas');
  else if (filtro === 'sem_alocacao') contratos = contratos.filter(c => c.alocacao_atual.length === 0);
  else if (filtro !== 'todos') return Response.json({ error: 'filtro inválido' }, { status: 400 });

  contratos.sort((a, b) => a.cliente.localeCompare(b.cliente) || a.servico.localeCompare(b.servico));

  const ativos = contratos.filter(c => !c.congelado);
  return Response.json({
    hoje,
    filtro,
    quantidade: contratos.length,
    // Soma mensal só faz sentido para partido fixo/mensal (etapas = valor total do projeto)
    soma_mensal_ativos: ativos.filter(c => c.tipo_cobranca !== 'etapas').reduce((s, c) => s + c.valor_atual, 0),
    contratos,
  });
}
