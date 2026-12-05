// GET /api/inter/extrato?de=YYYY-MM-DD&ate=YYYY-MM-DD   (padrão: mês atual; máx. 89 dias — limite do Inter)
// Extrato da conta no Inter (entradas e saídas), do mais novo para o mais antigo. Cada entrada vem com o
// tratamento dado pela conciliação: parcela (cliente / serviço / NF / competência), pendência, não cliente etc.
// Acesso: usuário logado que seja Administrador ou tenha a permissão "extrato" liberada.
import { createClient } from '@supabase/supabase-js';
import { listarExtrato } from '@/lib/inter';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const isoDia = (d) => (d ? String(d).slice(0, 10) : null);

async function podeVer(request) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) return false;
  const { data: perfil } = await supabaseAdmin.from('profiles').select('perfil, ativo, permissoes').eq('id', data.user.id).single();
  if (!perfil || perfil.ativo === false) return false;
  return perfil.perfil === 'Administrador' || ['ver_tudo', 'alterar'].includes(perfil.permissoes?.extrato);
}

function competencia(p) {
  const base = p.data_original || p.data_vencimento;
  const d = new Date(base + 'T12:00:00Z');
  if (!p.contratos?.cobranca_mesmo_mes) d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

export async function GET(request) {
  if (!(await podeVer(request))) return Response.json({ error: 'não autorizado' }, { status: 401 });

  const sp = new URL(request.url).searchParams;
  const hoje = new Date();
  const mesAtual = hoje.toISOString().slice(0, 7);
  const de = sp.get('de') || `${mesAtual}-01`;
  const ate = sp.get('ate') || hoje.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || de > ate) {
    return Response.json({ error: 'Período inválido.' }, { status: 400 });
  }
  if ((new Date(ate) - new Date(de)) / 86400000 > 89) {
    return Response.json({ error: 'O Inter permite consultar no máximo 89 dias por vez.' }, { status: 400 });
  }

  let transacoes;
  try {
    transacoes = await listarExtrato({ dataInicio: de, dataFim: ate });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }

  // Tratamentos já registrados pela conciliação (boletos e Pix)
  const pixIds = transacoes.filter(t => t.tipoTransacao === 'PIX').map(t => t.detalhes?.endToEndId || t.idTransacao);
  const nossos = transacoes.filter(t => t.tipoTransacao === 'BOLETO_COBRANCA').map(t => t.detalhes?.nossoNumero).filter(Boolean);
  const selParcela = 'id, valor, status, nf_numero, data_vencimento, data_original, forma_pagamento, contratos(titulo, cobranca_mesmo_mes, clientes(apelido, nome))';
  const [{ data: pix }, { data: bols }] = await Promise.all([
    pixIds.length ? supabaseAdmin.from('inter_pix_recebidos').select(`identificador, status, metodo_vinculo, parcelas(${selParcela})`).in('identificador', pixIds) : { data: [] },
    nossos.length ? supabaseAdmin.from('inter_cobrancas').select(`nosso_numero, seu_numero, status_confirmacao, situacao, parcelas(${selParcela})`).in('nosso_numero', nossos) : { data: [] },
  ]);
  const pixPorId = Object.fromEntries((pix || []).map(x => [x.identificador, x]));
  const bolPorNosso = Object.fromEntries((bols || []).map(x => [x.nosso_numero, x]));

  const descParcela = (p) => p && ({
    cliente: p.contratos?.clientes?.apelido || p.contratos?.clientes?.nome,
    servico: p.contratos?.titulo,
    nf: p.nf_numero,
    competencia: competencia(p),
    valor_parcela: Number(p.valor),
    parcela_paga: p.status === 'Paga',
  });

  const itens = transacoes.map(t => {
    const entrada = t.tipoOperacao === 'C';
    const d = t.detalhes || {};
    const item = {
      id: t.idTransacao,
      data: isoDia(t.dataTransacao || t.dataInclusao),
      data_hora: t.dataInclusao || t.dataTransacao,
      tipo: entrada ? 'entrada' : 'saida',
      tipo_transacao: t.tipoTransacao,
      valor: Number(t.valor),
      titulo: t.titulo,
      descricao: t.descricao,
      contraparte: entrada
        ? (d.nomePagador || d.nomeEmpresaPagador || d.nome || null)
        : (d.nomeRecebedor || d.nomeEmpresaRecebedor || d.nomeDestinatario || d.empresaEmissora || d.estabelecimento || null),
      tratamento: null,
    };
    if (!entrada) return item;

    if (t.tipoTransacao === 'PIX') {
      const reg = pixPorId[d.endToEndId || t.idTransacao];
      if (!reg) item.tratamento = { status: 'nao_sincronizado', texto: 'Ainda não conciliado — rode a sincronização com o Inter' };
      else if (reg.status === 'vinculado') item.tratamento = { status: 'vinculado', texto: 'Pix conciliado', parcela: descParcela(reg.parcelas) };
      else if (reg.status === 'pendente') item.tratamento = { status: 'pendente', texto: 'Pendente: Pix de cliente sem parcela em aberto nesse valor' };
      else if (reg.status === 'nao_cliente') item.tratamento = { status: 'nao_cliente', texto: 'Não é pagamento de cliente' };
      else item.tratamento = { status: 'ignorado', texto: 'Ignorado na conciliação' };
    } else if (t.tipoTransacao === 'BOLETO_COBRANCA') {
      const reg = bolPorNosso[d.nossoNumero];
      if (!reg) item.tratamento = { status: 'nao_sincronizado', texto: 'Ainda não conciliado — rode a sincronização com o Inter' };
      else if (reg.parcelas) item.tratamento = { status: 'vinculado', texto: `Boleto nº ${reg.seu_numero || '-'}`, parcela: descParcela(reg.parcelas) };
      else if (reg.status_confirmacao === 'ignorado') item.tratamento = { status: 'ignorado', texto: 'Ignorado na conciliação' };
      else item.tratamento = { status: 'pendente', texto: `Pendente: boleto nº ${reg.seu_numero || '-'} sem NF/parcela no painel` };
    } else {
      item.tratamento = { status: 'nao_conciliado', texto: 'Entrada não conciliada automaticamente (não é boleto nem Pix)' };
    }
    return item;
  }).sort((a, b) => String(b.data_hora || b.data).localeCompare(String(a.data_hora || a.data)));

  const entradas = itens.filter(i => i.tipo === 'entrada');
  const saidas = itens.filter(i => i.tipo === 'saida');
  return Response.json({
    periodo: { de, ate },
    total_entradas: entradas.reduce((s, i) => s + i.valor, 0),
    total_saidas: saidas.reduce((s, i) => s + i.valor, 0),
    pendentes: entradas.filter(i => ['pendente', 'nao_sincronizado'].includes(i.tratamento?.status)).length,
    itens,
  });
}
