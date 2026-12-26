// Encerrar contrato pelo Teco (cliente encerrou), sempre com confirmação do Thiago.
//
//   GET  /api/agente/encerrar-contrato?q=<cliente>
//        Contratos ativos do cliente com as parcelas ainda em aberto, indicando quais podem ser removidas.
//
//   POST /api/agente/encerrar-contrato
//        { contrato_id, ultima_parcela: "YYYY-MM-DD" | "nenhuma", data_fim: "YYYY-MM-DD", motivo?,
//          solicitado_por, confirmado_por }
//        - remove as parcelas em aberto depois da última a cobrar (só se não tiverem NF, boleto nem pagamento);
//        - nada mais a receber → contrato "Finalizado" e arquivado;
//        - ainda há parcelas a receber → fica ativo com previsão de conclusão (arquivar depois, no painel).
//        Regra em src/lib/encerramentoContrato.mjs.
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, normalizar, nomeCliente } from '@/lib/agenteApi';
import { avaliarEncerramento, temDocumento } from '@/lib/encerramentoContrato.mjs';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

const FECHADAS = ['Paga', 'Cancelada', 'Congelada'];

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'clientes');
  if (fora) return fora;
  const termo = normalizar(new URL(request.url).searchParams.get('q'));
  if (!termo) return Response.json({ error: 'informe ?q= com o cliente' }, { status: 400 });

  const { data: clientes } = await supabaseAdmin.from('clientes').select('id, apelido, nome');
  const achados = (clientes || []).filter(c => normalizar(c.apelido).includes(termo) || normalizar(c.nome).includes(termo));
  if (achados.length !== 1) {
    return Response.json({ encontrados: achados.length, clientes: achados.map(c => ({ apelido: c.apelido, razao_social: c.nome })), mensagem: achados.length ? 'Mais de um cliente; especifique.' : 'Nenhum cliente encontrado.' });
  }
  const c = achados[0];
  const { data: contratos, error } = await supabaseAdmin.from('contratos')
    .select('id, titulo, status, arquivado, tipo_cobranca, valor_total, previsao_conclusao, parcelas(id, data_vencimento, valor, status, nf_numero, boleto_numero, inter_codigo_solicitacao)')
    .eq('cliente_id', c.id);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  return Response.json({
    cliente: nomeCliente(c),
    contratos: (contratos || []).filter(k => !k.arquivado && k.status !== 'Aguardando aprovação').map(k => {
      const ordenadas = (k.parcelas || []).sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento));
      const pagas = ordenadas.filter(p => p.status === 'Paga');
      return {
        contrato_id: k.id,
        servico: k.titulo,
        tipo: k.tipo_cobranca,
        valor: Number(k.valor_total),
        previsao_conclusao: k.previsao_conclusao,
        ultima_paga: pagas.length ? { vencimento: pagas[pagas.length - 1].data_vencimento, valor: Number(pagas[pagas.length - 1].valor) } : null,
        parcelas_em_aberto: ordenadas.filter(p => !FECHADAS.includes(p.status)).map(p => ({
          vencimento: p.data_vencimento,
          valor: Number(p.valor),
          status: p.status,
          nf_numero: p.nf_numero,
          tem_boleto: !!(p.boleto_numero || p.inter_codigo_solicitacao),
          pode_remover: !temDocumento(p) && ['Pendente', 'Reprogramada'].includes(p.status),
        })),
      };
    }),
  });
}

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  let b;
  try { b = await request.json(); } catch { return Response.json({ error: 'corpo JSON inválido' }, { status: 400 }); }
  for (const campo of ['contrato_id', 'ultima_parcela', 'data_fim', 'solicitado_por', 'confirmado_por']) {
    if (!String(b[campo] || '').trim()) return Response.json({ error: `${campo} é obrigatório` }, { status: 400 });
  }

  const [{ data: contrato }, { data: parcelas, error: eP }] = await Promise.all([
    supabaseAdmin.from('contratos').select('id, titulo, status, arquivado, previsao_conclusao, clientes(apelido, nome)').eq('id', b.contrato_id).maybeSingle(),
    supabaseAdmin.from('parcelas').select('id, data_vencimento, valor, status, nf_numero, boleto_numero, inter_codigo_solicitacao').eq('contrato_id', b.contrato_id),
  ]);
  if (eP) return Response.json({ error: eP.message }, { status: 500 });

  const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Recife' });
  const r = avaliarEncerramento({
    contrato,
    parcelas: parcelas || [],
    ultimaParcela: String(b.ultima_parcela).trim().toLowerCase() === 'nenhuma' ? 'nenhuma' : String(b.ultima_parcela).trim(),
    dataFim: String(b.data_fim).trim(),
    motivo: b.motivo,
    registro: `encerrado pelo Teco em ${hoje}: pedido de ${b.solicitado_por.trim()}, confirmado por ${b.confirmado_por.trim()}`,
  });
  if (r.conflitos.length) return Response.json({ encerrado: false, conflitos: r.conflitos }, { status: 409 });

  if (r.remover.length) {
    // Só apaga se ainda estiverem sem documentos e em aberto (evita corrida com o painel ou a sincronização)
    const { data: apagadas, error } = await supabaseAdmin.from('parcelas').delete()
      .in('id', r.remover.map(p => p.id)).in('status', ['Pendente', 'Reprogramada'])
      .is('nf_numero', null).is('boleto_numero', null).is('inter_codigo_solicitacao', null).select('id');
    if (error) return Response.json({ error: 'erro ao remover parcelas: ' + error.message }, { status: 500 });
    if ((apagadas || []).length !== r.remover.length) {
      return Response.json({ encerrado: false, parcial: true, parcelas_removidas: apagadas.length, conflitos: ['algumas parcelas mudaram durante o pedido (ganharam NF/boleto); confira no painel'] }, { status: 409 });
    }
  }

  const { error: eC } = await supabaseAdmin.from('contratos').update(r.alteracoesContrato).eq('id', contrato.id);
  if (eC) return Response.json({ error: 'parcelas removidas, mas houve erro ao atualizar o contrato: ' + eC.message }, { status: 500 });

  return Response.json({
    encerrado: true,
    cliente: nomeCliente(contrato.clientes),
    servico: contrato.titulo,
    parcelas_removidas: r.remover.map(p => ({ vencimento: p.data_vencimento, valor: Number(p.valor) })),
    parcelas_a_receber: r.manter.map(p => ({ vencimento: p.data_vencimento, valor: Number(p.valor), status: p.status })),
    situacao: r.arquivar
      ? 'Contrato finalizado e arquivado.'
      : `Contrato continua ativo até receber ${r.manter.length === 1 ? 'a última parcela' : `as ${r.manter.length} parcelas restantes`} (previsão de conclusão ${r.alteracoesContrato.previsao_conclusao.split('-').reverse().join('/')}). Depois, arquive no painel.`,
  });
}
