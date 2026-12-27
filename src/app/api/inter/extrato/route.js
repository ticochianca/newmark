// GET /api/inter/extrato?de=YYYY-MM-DD&ate=YYYY-MM-DD   (padrão: mês atual; máx. 366 dias — o Inter é consultado em janelas de 89)
// Extrato da conta no Inter (entradas e saídas), do mais novo para o mais antigo. Cada entrada vem com o
// tratamento dado pela conciliação: parcela (cliente / serviço / NF / competência), pendência, não cliente etc.
// Cada saída vem com a conta a pagar conciliada e suas categorias (ou rateio), ou "não é conta" / "sem programação".
// Saídas sem conta trazem as contas a pagar candidatas e a categoria sugerida, para conciliar direto na tela.
// Saldo: o do fim de cada dia com movimento (saldo.por_dia), o inicial e o final do período e o de agora.
// Acesso: quem vê Extrato (tela Usuários).
import { createClient } from '@supabase/supabase-js';
import { listarExtrato, consultarSaldo } from '@/lib/inter';
import { saldosDiarios, movimentosInvestimento, hojeBrasil } from '@/lib/saldo.mjs';
import { exigirLogin } from '@/lib/authApi';
import { normalizarSaida, indicio, sugerirCategoria } from '@/lib/contasPagar.mjs';
import { historicoCategorias } from '@/lib/contasPagarSync';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const isoDia = (d) => (d ? String(d).slice(0, 10) : null);

function competencia(p) {
  const base = p.data_original || p.data_vencimento;
  const d = new Date(base + 'T12:00:00Z');
  if (!p.contratos?.cobranca_mesmo_mes) d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

export async function GET(request) {
  const negado = await exigirLogin(request, { areas: ['extrato'], nivel: 'ver_tudo' });
  if (negado) return negado;

  const sp = new URL(request.url).searchParams;
  const de = sp.get('de') || `${hojeBrasil().slice(0, 7)}-01`;
  const ate = sp.get('ate') || hojeBrasil();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || de > ate) {
    return Response.json({ error: 'Período inválido.' }, { status: 400 });
  }
  if ((new Date(ate) - new Date(de)) / 86400000 > 366) {
    return Response.json({ error: 'Escolha um período de até 12 meses.' }, { status: 400 });
  }

  let transacoes, saldoAgora = null, saldoFim = null;
  const hoje = hojeBrasil();
  const ateSaldo = ate > hoje ? hoje : ate;
  try {
    transacoes = await listarExtrato({ dataInicio: de, dataFim: ate });
    // Saldo é complemento: se o Inter recusar, o extrato sai mesmo assim
    [saldoAgora, saldoFim] = await Promise.all([
      consultarSaldo().catch(() => null),
      ateSaldo === hoje ? null : consultarSaldo(ateSaldo).catch(() => null),
    ]);
    if (ateSaldo === hoje) saldoFim = saldoAgora;
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }

  // Tratamentos já registrados pela conciliação (boletos e Pix)
  const pixIds = transacoes.filter(t => t.tipoTransacao === 'PIX').map(t => t.detalhes?.endToEndId || t.idTransacao);
  const nossos = transacoes.filter(t => t.tipoTransacao === 'BOLETO_COBRANCA').map(t => t.detalhes?.nossoNumero).filter(Boolean);
  const selParcela = 'id, valor, status, nf_numero, data_vencimento, data_original, forma_pagamento, contratos(titulo, cobranca_mesmo_mes, clientes(apelido, nome))';
  const [{ data: pix }, { data: bols }] = await Promise.all([
    pixIds.length ? supabaseAdmin.from('inter_pix_recebidos').select(`*, parcelas(${selParcela})`).in('identificador', pixIds) : { data: [] },
    nossos.length ? supabaseAdmin.from('inter_cobrancas').select(`*, parcelas(${selParcela})`).in('nosso_numero', nossos) : { data: [] },
  ]);
  const pixPorId = Object.fromEntries((pix || []).map(x => [x.identificador, x]));

  // Saídas: conta a pagar conciliada (+ categoria/rateio) ou marcada como "não é conta". Tolera tabelas ainda não criadas.
  const idsSaida = transacoes.filter(t => t.tipoOperacao !== 'C').map(t => t.idTransacao);
  const [{ data: contas }, { data: ignoradas }, { data: plano }, { data: abertas }, historico] = await Promise.all([
    idsSaida.length ? supabaseAdmin.from('contas_pagar').select('*').in('extrato_id', idsSaida) : { data: [] },
    idsSaida.length ? supabaseAdmin.from('extrato_saidas_ignoradas').select('extrato_id, motivo').in('extrato_id', idsSaida) : { data: [] },
    supabaseAdmin.from('plano_contas').select('id, grupo, nome, ativo'),
    supabaseAdmin.from('contas_pagar').select('*').in('status', ['Programado', 'Pago']).is('extrato_id', null),
    historicoCategorias(supabaseAdmin),
  ]);
  const { data: rateios } = contas?.length
    ? await supabaseAdmin.from('contas_pagar_rateio').select('*').in('conta_id', contas.map(c => c.id))
    : { data: [] };
  // Conciliações marcadas para revisão (ex.: estorno depois de conciliar); coluna de migration_conciliacao_agente.sql
  const { data: revisoes } = contas?.length
    ? await supabaseAdmin.from('contas_pagar').select('id, revisao_conciliacao').in('id', contas.map(c => c.id)).not('revisao_conciliacao', 'is', null)
    : { data: [] };
  const revisaoPorConta = Object.fromEntries((revisoes || []).map(x => [x.id, x.revisao_conciliacao]));
  const contaPorExtrato = Object.fromEntries((contas || []).map(c => [c.extrato_id, c]));
  const ignoradaPorId = Object.fromEntries((ignoradas || []).map(x => [x.extrato_id, x]));
  const catPorId = Object.fromEntries((plano || []).map(c => [c.id, c]));
  const rateioPorConta = {};
  (rateios || []).forEach(r => (rateioPorConta[r.conta_id] ||= []).push(r));
  const categoriasDa = (conta, valor) => {
    const r = rateioPorConta[conta.id];
    if (r?.length) return r.filter(x => catPorId[x.categoria_id]).map(x => ({ categoria_id: x.categoria_id, grupo: catPorId[x.categoria_id].grupo, nome: catPorId[x.categoria_id].nome, valor: Number(x.valor), descricao: x.descricao }));
    const c = catPorId[conta.categoria_id];
    return c ? [{ categoria_id: c.id, grupo: c.grupo, nome: c.nome, valor }] : [];
  };
  // Contas a pagar em aberto que podem ser essa saída (mais fortes primeiro)
  const candidatasPara = (saida) => (abertas || [])
    .map(c => ({ c, forca: indicio(saida, c) }))
    .filter(x => x.forca > 0)
    .sort((a, b) => b.forca - a.forca || Math.abs(Date.parse(a.c.vencimento) - Date.parse(saida.data)) - Math.abs(Date.parse(b.c.vencimento) - Date.parse(saida.data)))
    .slice(0, 5)
    .map(({ c }) => ({ id: c.id, favorecido: c.favorecido, descricao: c.descricao, valor: Number(c.valor), vencimento: c.vencimento, status: c.status, observacao: c.observacao || '' }));
  // Crédito: devolução que reduz uma despesa (categoria do plano)
  const textoCredito = (reg) => {
    const c = catPorId[reg.categoria_id];
    return `Crédito em ${c ? `${c.grupo} > ${c.nome}` : 'despesa'} (reduz a despesa na DRE)${reg.observacao ? `: ${reg.observacao}` : ''}`;
  };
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
      categorias: [],
    };
    if (!entrada) {
      const conta = contaPorExtrato[t.idTransacao];
      const ign = ignoradaPorId[t.idTransacao];
      if (conta) {
        item.categorias = categoriasDa(conta, item.valor);
        item.tratamento = {
          status: 'conta', texto: [conta.favorecido, conta.descricao].filter(Boolean).join(' · '), metodo: conta.metodo_conciliacao,
          conta: { id: conta.id, favorecido: conta.favorecido, descricao: conta.descricao, status: conta.status, valor: Number(conta.valor), valor_pago: conta.valor_pago != null ? Number(conta.valor_pago) : null, categoria_id: conta.categoria_id, observacao: conta.observacao || '' },
          revisao: revisaoPorConta[conta.id] || null,
          devolvido: Number(conta.valor_devolvido) || 0, devolvido_em: conta.devolvido_em || null,
        };
      } else if (ign) item.tratamento = { status: 'nao_e_conta', texto: 'Não é conta a pagar', observacao: ign.motivo || '' };
      else {
        const saida = normalizarSaida(t);
        const sugerida = sugerirCategoria(historico, { favorecido: saida.favorecido, favorecido_doc: saida.doc });
        item.tratamento = {
          status: 'sem_programacao', texto: 'Sem conta a pagar',
          candidatas: candidatasPara(saida),
          favorecido_sugerido: saida.favorecido || null,
          categoria_sugerida: catPorId[sugerida]?.ativo ? sugerida : null,
        };
      }
      return item;
    }

    if (t.tipoTransacao === 'PIX' && (/devolvid/i.test(t.titulo || '') || /^D/.test(d.endToEndId || ''))) {
      item.tratamento = { status: 'devolucao', texto: 'Devolução de um Pix enviado pela Newmark — anula a saída correspondente na DRE' };
    } else if (t.tipoTransacao === 'PIX') {
      const reg = pixPorId[d.endToEndId || t.idTransacao];
      if (!reg) item.tratamento = { status: 'nao_sincronizado', texto: 'Ainda não conciliado — rode a sincronização com o Inter' };
      else if (reg.status === 'vinculado') item.tratamento = { status: 'vinculado', texto: 'Pix conciliado', parcela: descParcela(reg.parcelas) };
      else if (reg.status === 'pendente') item.tratamento = { status: 'pendente', texto: 'Pendente: Pix de cliente sem parcela em aberto nesse valor' };
      else if (reg.status === 'avulso') item.tratamento = { status: 'avulso', texto: `Recebimento avulso${reg.observacao ? `: ${reg.observacao}` : ''}` };
      else if (reg.status === 'credito') item.tratamento = { status: 'credito', texto: textoCredito(reg) };
      else if (reg.status === 'pago_em_dobro') item.tratamento = { status: 'pago_em_dobro', texto: `Pago em dobro${reg.observacao ? `: ${reg.observacao}` : ''}` };
      else if (reg.status === 'nao_cliente') item.tratamento = { status: 'nao_cliente', texto: 'Não é pagamento de cliente' };
      else item.tratamento = { status: 'ignorado', texto: 'Ignorado na conciliação' };
    } else if (t.tipoTransacao === 'BOLETO_COBRANCA') {
      const reg = bolPorNosso[d.nossoNumero];
      if (!reg) item.tratamento = { status: 'nao_sincronizado', texto: 'Ainda não conciliado — rode a sincronização com o Inter' };
      else if (reg.parcelas) item.tratamento = { status: 'vinculado', texto: `Boleto nº ${reg.seu_numero || '-'}`, parcela: descParcela(reg.parcelas) };
      else if (reg.status_confirmacao === 'credito') item.tratamento = { status: 'credito', texto: `Boleto nº ${reg.seu_numero || '-'} — ${textoCredito(reg)}` };
      else if (reg.status_confirmacao === 'pago_em_dobro') item.tratamento = { status: 'pago_em_dobro', texto: `Boleto nº ${reg.seu_numero || '-'} — pago em dobro${reg.observacao ? `: ${reg.observacao}` : ''}` };
      else if (reg.status_confirmacao === 'avulso') item.tratamento = { status: 'avulso', texto: `Boleto nº ${reg.seu_numero || '-'} — recebimento avulso${reg.observacao ? `: ${reg.observacao}` : ''}` };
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
    saldo: saldoFim ? (() => {
      const s = saldosDiarios(itens.filter(i => i.data <= ateSaldo), saldoFim.disponivel);
      return {
        atual: saldoAgora && { disponivel: saldoAgora.disponivel, bloqueado: (saldoAgora.bloqueadoCheque || 0) + (saldoAgora.bloqueadoJudicialmente || 0) + (saldoAgora.bloqueadoAdministrativo || 0), limite: saldoAgora.limite || 0 },
        data_final: ateSaldo, final: s.final, inicial: s.inicial, por_dia: s.porDia,
      };
    })() : null,
    investimentos: movimentosInvestimento(itens),
    itens,
  });
}
