// Aprovação de contratos pelo Teco, sempre com confirmação do Thiago.
//
//   GET  /api/agente/contratos-aprovacao
//        Contratos aguardando aprovação com TODOS os pontos para o Thiago conferir: cliente, CNPJ, e-mails,
//        serviço, cobrança, prévia das parcelas, alocação, captação, retenção de ISS e avisos.
//
//   POST /api/agente/contratos-aprovacao
//        { contrato_id, confirmado_por: "Thiago", percentual_retencao?, ajustes? }
//        Aprova com a mesma lógica do botão do painel (src/lib/aprovacaoContrato.js).
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, nomeCliente } from '@/lib/agenteApi';
import { aprovarContrato } from '@/lib/aprovacaoContrato';
import { gerarParcelas, validarCobranca, camposContrato, normalizarCobranca } from '@/lib/contratoParcelas';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'clientes');
  if (fora) return fora;

  const { data, error } = await supabaseAdmin.from('contratos')
    .select('id, titulo, rascunho, created_at, clientes(apelido, nome, cnpj, email_cobranca, cidade, estado)')
    .eq('status', 'Aguardando aprovação').order('created_at', { ascending: true });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const contratos = (data || []).map(k => {
    const r = k.rascunho || {};
    const errosCobranca = validarCobranca(r.cobranca);
    const norm = errosCobranca.length ? null : normalizarCobranca(r.cobranca);
    const parcelas = norm ? gerarParcelas(norm) : [];
    const campos = norm ? camposContrato(norm) : {};
    const pendente = [];
    if (errosCobranca.length) pendente.push(...errosCobranca);
    if (r.retem_iss && !(Number(r.percentual_retencao) > 0)) pendente.push('o cliente retém ISS: falta o percentual (pergunte ao Thiago e mande em percentual_retencao)');
    return {
      contrato_id: k.id,
      servico: k.titulo,
      lancado_em: k.created_at,
      solicitado_por: r.solicitado_por,
      grupo: r.grupo,
      cliente: {
        apelido: nomeCliente(k.clientes), razao_social: k.clientes?.nome, cnpj: k.clientes?.cnpj,
        emails_cobranca: k.clientes?.email_cobranca, cidade: k.clientes?.cidade ? `${k.clientes.cidade}/${k.clientes.estado}` : null,
        cliente_novo: !!r.cliente_criado,
      },
      cobranca: {
        tipo: campos.tipo_cobranca || r.cobranca?.tipo_cobranca || r.cobranca?.modalidade,
        valor: campos.valor_total ?? null,
        valor_e_mensal: campos.tipo_cobranca === 'partido_fixo',
        inicio_servico: r.cobranca?.data_inicio || null,
        cobra_no_mesmo_mes: campos.cobranca_mesmo_mes ?? null,
      },
      previa_parcelas: {
        quantidade: parcelas.length,
        primeiras: parcelas.slice(0, 3).map(p => ({ valor: p.valor, vencimento: p.data_vencimento })),
        ultima: parcelas.length ? { valor: parcelas[parcelas.length - 1].valor, vencimento: parcelas[parcelas.length - 1].data_vencimento } : null,
        total: campos.tipo_cobranca === 'partido_fixo' ? null : parcelas.reduce((s, p) => s + p.valor, 0),
      },
      alocacao: (r.alocacao || []).map(a => ({ pessoa: a.pessoa, percentual: a.percentual })),
      prospeccao: r.prospeccao ? { pessoa: r.prospeccao.pessoa, valor: r.prospeccao.valor } : null,
      retem_iss: !!r.retem_iss,
      percentual_retencao: r.retem_iss ? (Number(r.percentual_retencao) || null) : 0,
      condicoes: r.condicoes || null,
      avisos: r.avisos || [],
      falta_para_aprovar: pendente,
    };
  });
  return Response.json({ quantidade: contratos.length, contratos });
}

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  let b;
  try { b = await request.json(); } catch { return Response.json({ error: 'corpo JSON inválido' }, { status: 400 }); }
  if (!b.contrato_id) return Response.json({ error: 'contrato_id é obrigatório' }, { status: 400 });
  if (!(b.confirmado_por || '').trim()) return Response.json({ error: 'confirmado_por é obrigatório (aprovação só com confirmação do Thiago)' }, { status: 400 });

  const ajustes = { ...(b.ajustes || {}) };
  if (b.percentual_retencao !== undefined) ajustes.percentual_retencao = b.percentual_retencao;
  const r = await aprovarContrato(supabaseAdmin, b.contrato_id, ajustes, `${b.confirmado_por.trim()} (pelo Teco)`);
  return Response.json(r.body, { status: r.status });
}
