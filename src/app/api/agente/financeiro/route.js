// GET /api/agente/financeiro?mes=YYYY-MM  |  ?de=YYYY-MM-DD&ate=YYYY-MM-DD  [&q=cliente]
// Quanto foi recebido, quanto estava previsto e quanto falta receber no período.
// Mesmos critérios do Dashboard: recebido por data_pagamento; a receber por data_vencimento
// (em aberto = não Paga/Congelada); previsto = recebido + a receber.
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, lerPeriodo, competencia, nomeCliente, casaCliente, normalizar, hojeISO } from '@/lib/agenteApi';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

const SEL = 'valor, status, data_vencimento, data_original, data_pagamento, data_antecipacao, forma_pagamento, contratos(titulo, cobranca_mesmo_mes, clientes(apelido, nome))';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'cobrancas');
  if (fora) return fora;

  const sp = new URL(request.url).searchParams;
  const periodo = lerPeriodo(sp);
  if (periodo.erro) return Response.json({ error: periodo.erro }, { status: 400 });
  const { inicio, fim } = periodo;
  const termo = normalizar(sp.get('q'));

  const [pagas, abertas, forcadas] = await Promise.all([
    supabaseAdmin.from('parcelas').select(SEL).eq('status', 'Paga').gte('data_pagamento', inicio).lte('data_pagamento', fim),
    supabaseAdmin.from('parcelas').select(SEL).not('status', 'in', '(Paga,Congelada)').gte('data_vencimento', inicio).lte('data_vencimento', fim),
    // Pagas cuja data forçada (data_antecipacao) cai no período — visão "datas forçadas" do módulo de Parcelas
    supabaseAdmin.from('parcelas').select(SEL).eq('status', 'Paga').not('data_antecipacao', 'is', null).gte('data_antecipacao', inicio).lte('data_antecipacao', fim),
  ]);
  const erro = pagas.error || abertas.error || forcadas.error;
  if (erro) return Response.json({ error: erro.message }, { status: 500 });

  const doCliente = (lista) => (lista || []).filter(p => casaCliente(p.contratos?.clientes, termo));
  const item = (p, extra) => ({
    cliente: nomeCliente(p.contratos?.clientes),
    servico: p.contratos?.titulo,
    valor: Number(p.valor),
    competencia: competencia(p, p.contratos),
    ...extra(p),
  });
  const soma = (l) => l.reduce((s, x) => s + x.valor, 0);

  const recebidas = doCliente(pagas.data).map(p => item(p, x => ({ data_pagamento: x.data_pagamento, data_forcada: x.data_antecipacao, forma_pagamento: x.forma_pagamento })))
    .sort((a, b) => a.data_pagamento.localeCompare(b.data_pagamento));
  const hoje = hojeISO();
  const aReceber = doCliente(abertas.data).map(p => item(p, x => ({ vencimento: x.data_vencimento, vencida: x.data_vencimento < hoje })))
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));

  // Datas forçadas: tira do período o que foi forçado para outro período e soma o que foi forçado para este
  const forcadasNoPeriodo = doCliente(forcadas.data);
  const recebidoForcado =
    soma(recebidas.filter(r => !r.data_forcada || (r.data_forcada >= inicio && r.data_forcada <= fim))) +
    forcadasNoPeriodo.filter(p => p.data_pagamento < inicio || p.data_pagamento > fim).reduce((s, p) => s + Number(p.valor), 0);

  const recebido = soma(recebidas);
  const totalAReceber = soma(aReceber);

  return Response.json({
    periodo: { inicio, fim },
    hoje,
    recebido: {
      total: recebido,
      total_considerando_datas_forcadas: recebidoForcado,
      quantidade: recebidas.length,
      pagamentos: recebidas,
    },
    a_receber: {
      total: totalAReceber,
      total_vencido: soma(aReceber.filter(a => a.vencida)),
      quantidade: aReceber.length,
      parcelas: aReceber,
    },
    previsto_total: recebido + totalAReceber,
  });
}
