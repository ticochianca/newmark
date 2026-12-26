// GET /api/agente/pessoas?mes=YYYY-MM[&pessoa=erika]   (mes = COMPETÊNCIA, padrão: mês atual)
// Quanto cada pessoa tem alocado no mês (valor da parcela × % de alocação), por cliente/serviço.
// Mesmo critério da tela de Alocações: parcelas agrupadas pelo mês de competência e alocação
// ativa na data da competência.
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, hojeISO, competencia, dataCompetencia, alocacoesAtivas, nomeCliente, normalizar } from '@/lib/agenteApi';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora, pessoa: quem, nivel } = await acessoDaConsulta(request, 'alocacao');
  if (fora) return fora;

  const sp = new URL(request.url).searchParams;
  const mes = sp.get('mes') || hojeISO().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(mes)) return Response.json({ error: 'mes deve estar no formato YYYY-MM' }, { status: 400 });
  const soProprio = nivel === 'ver_proprio';
  const filtroPessoa = normalizar(soProprio ? quem : sp.get('pessoa'));

  // Competência = mês do vencimento ou o anterior → busca vencimentos de mes até mes+1
  const [a, m] = mes.split('-').map(Number);
  const inicio = `${mes}-01`;
  const fim = new Date(Date.UTC(a, m + 1, 0)).toISOString().split('T')[0];

  const { data, error } = await supabaseAdmin
    .from('parcelas')
    .select('valor, status, data_vencimento, data_original, contratos(titulo, cobranca_mesmo_mes, clientes(apelido, nome), contrato_atendentes(percentual, data_inicio, data_fim, profiles(nome)))')
    .or(`and(data_vencimento.gte.${inicio},data_vencimento.lte.${fim}),and(data_original.gte.${inicio},data_original.lte.${fim})`);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const pessoas = {};
  let totalParcelas = 0;
  let semAlocacao = 0;
  const parcelasSemAlocacao = [];

  (data || []).filter(p => competencia(p, p.contratos) === mes).forEach(p => {
    const valor = Number(p.valor);
    totalParcelas += valor;
    const allocs = alocacoesAtivas(p.contratos?.contrato_atendentes, dataCompetencia(p, p.contratos));
    let alocado = 0;
    allocs.forEach(al => {
      const nome = al.profiles?.nome || 'Sem nome';
      const v = (valor * Number(al.percentual)) / 100;
      alocado += v;
      if (!pessoas[nome]) pessoas[nome] = { pessoa: nome, total: 0, clientes: [] };
      pessoas[nome].total += v;
      pessoas[nome].clientes.push({
        cliente: nomeCliente(p.contratos?.clientes),
        servico: p.contratos?.titulo,
        percentual: Number(al.percentual),
        valor_alocado: v,
        valor_parcela: valor,
        status_parcela: p.status,
      });
    });
    if (valor - alocado > 0.01) {
      semAlocacao += valor - alocado;
      parcelasSemAlocacao.push({ cliente: nomeCliente(p.contratos?.clientes), servico: p.contratos?.titulo, valor_nao_alocado: valor - alocado });
    }
  });

  const lista = Object.values(pessoas)
    .filter(x => !filtroPessoa || (soProprio ? x.pessoa === quem : normalizar(x.pessoa).includes(filtroPessoa)))
    .sort((x, y) => y.total - x.total);

  return Response.json({
    competencia: mes,
    ...(soProprio ? { aviso: `${quem} recebe só o próprio valor alocado` } : { total_parcelas_do_mes: totalParcelas, valor_sem_alocacao: semAlocacao }),
    parcelas_sem_alocacao: filtroPessoa ? undefined : parcelasSemAlocacao,
    pessoas: lista,
  });
}
