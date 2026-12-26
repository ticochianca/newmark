// GET /api/agente/saldo[?dias=7]   (dias: 1–90)
// Saldo da conta corrente no Inter agora (disponível, bloqueado, limite), o saldo no fim de cada dia com movimento
// nos últimos `dias` (com entradas e saídas do dia) e as aplicações/resgates de investimento no período.
// A posição dos investimentos o Inter não informa: vem da estimativa do painel (saldo informado + CDI; lib/investimentosDados).
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { verificarChave, supabaseAdmin } from '@/lib/agenteApi';
import { carregarInvestimentos } from '@/lib/investimentosDados';
import { listarExtrato, consultarSaldo } from '@/lib/inter';
import { saldosDiarios, movimentosInvestimento, hojeBrasil } from '@/lib/saldo.mjs';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'admin');
  if (fora) return fora;

  const dias = Math.min(90, Math.max(1, Number(new URL(request.url).searchParams.get('dias')) || 7));
  const hoje = hojeBrasil();
  const de = new Date(Date.parse(hoje + 'T12:00:00Z') - (dias - 1) * 86400000).toISOString().slice(0, 10);

  let saldo, transacoes;
  try {
    [saldo, transacoes] = await Promise.all([consultarSaldo(), listarExtrato({ dataInicio: de, dataFim: hoje })]);
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }

  const itens = transacoes.map(t => ({
    data: String(t.dataTransacao || t.dataInclusao).slice(0, 10),
    tipo: t.tipoOperacao === 'C' ? 'entrada' : 'saida',
    tipo_transacao: t.tipoTransacao,
    valor: Number(t.valor),
    titulo: t.titulo,
    descricao: t.descricao,
  }));
  let posicao = null;
  try {
    const inv = await carregarInvestimentos(supabaseAdmin);
    if (inv?.investimentos?.length) {
      posicao = {
        liquido: inv.total.liquido, bruto: inv.total.bruto, taxa_cdi_dia: inv.taxa_cdi,
        itens: inv.investimentos.map(i => ({ nome: i.nome, percentual_cdi: i.percentual_cdi, ir: i.ir, bruto: i.hoje.bruto, liquido: i.hoje.liquido, saldo_informado: i.saldo_informado, data_saldo: i.data_saldo })),
      };
    }
  } catch { /* sem as tabelas de investimentos: segue sem posição */ }
  const s = saldosDiarios(itens, saldo.disponivel);
  const bloqueado = (saldo.bloqueadoCheque || 0) + (saldo.bloqueadoJudicialmente || 0) + (saldo.bloqueadoAdministrativo || 0);

  return Response.json({
    hoje,
    saldo_atual: { disponivel: saldo.disponivel, bloqueado, limite: saldo.limite || 0 },
    periodo: { de, ate: hoje },
    saldo_total_com_investimentos: posicao ? Math.round((saldo.disponivel + posicao.liquido) * 100) / 100 : null,
    saldo_inicio_periodo: s.inicial,
    saldos_diarios: s.dias,
    investimentos: {
      ...movimentosInvestimento(itens),
      posicao_disponivel: !!posicao,
      posicao,
      aviso: posicao
        ? 'Posição ESTIMADA pelo painel: último saldo informado pelo Thiago + rendimento do CDI + aplicações/resgates do extrato. Líquido = descontado o IR que seria pago no resgate.'
        : 'Sem posição: cadastre o investimento no painel (menu Investimentos).',
    },
  });
}
