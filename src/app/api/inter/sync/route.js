// Sincroniza boletos do Banco Inter com as parcelas.
//   GET  — chamado pelo Vercel Cron (Authorization: Bearer CRON_SECRET)
//   POST — botão "Sincronizar com Inter" na tela de Emissões (Authorization: Bearer <token da sessão Supabase>)
// Parâmetro opcional ?dias=N (padrão 45, máx. 365): janela de emissão/pagamento consultada.
// ?simular=1: só lê e devolve o que seria feito, sem gravar nada.
//
// Emissão: quando o boleto é ligado a uma parcela sem boleto registrado, grava nosso número e data de emissão.
// Recebimento: NÃO marca a parcela como paga — deixa o boleto com status_confirmacao = 'pendente'
// para alguém confirmar na tela de Emissões.
import { createClient } from '@supabase/supabase-js';
import { listarCobrancas, codigoParcela } from '@/lib/inter';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const SITUACOES_RECEBIDAS = ['RECEBIDO', 'MARCADO_RECEBIDO'];
// Boletos que não valem mais: não são registrados como o boleto da parcela
const SITUACOES_INVALIDAS = ['CANCELADO', 'EXPIRADO', 'FALHA_EMISSAO'];
const soDigitos = (s) => (s || '').replace(/\D/g, '');
const semZerosEsquerda = (s) => (s || '').trim().replace(/^0+/, '');
const isoDia = (d) => (d ? String(d).slice(0, 10) : null);
const num = (v) => (v == null || v === '' ? null : Number(v));


async function autorizado(request) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  if (process.env.CRON_SECRET && token === process.env.CRON_SECRET) return true;
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  return !error && !!data?.user;
}

// Valor esperado do boleto: valor da parcela menos a retenção (mesma regra da planilha do Inter)
function valorLiquido(p) {
  const retReal = Number(p.retencao_issqn) || 0;
  return retReal > 0 ? Number(p.valor) - retReal : Number(p.valor) * (1 - (Number(p.contratos?.percentual_retencao) || 0) / 100);
}

function vincular(cob, parcelas) {
  const c = cob.cobranca || {};
  const cnpjPagador = soDigitos(c.pagador?.cpfCnpj);
  const mesmoPagador = (p) => {
    const cnpj = soDigitos(p.contratos?.clientes?.cnpj);
    return !cnpjPagador || !cnpj || cnpj.slice(0, 8) === cnpjPagador.slice(0, 8);
  };

  const porCodigo = parcelas.find(p => p.inter_codigo_solicitacao === c.codigoSolicitacao);
  if (porCodigo) return { parcela: porCodigo, metodo: 'codigo_inter' };

  const seu = (c.seuNumero || '').trim();
  if (seu) {
    const porParcela = parcelas.find(p => codigoParcela(p.id) === seu.toUpperCase());
    if (porParcela) return { parcela: porParcela, metodo: 'seu_numero_parcela' };
    const porNF = parcelas.filter(p => p.nf_numero && semZerosEsquerda(p.nf_numero) === semZerosEsquerda(seu) && mesmoPagador(p));
    if (porNF.length === 1) return { parcela: porNF[0], metodo: 'seu_numero_nf' };
  }

  if (cnpjPagador) {
    const venc = isoDia(c.dataVencimento);
    const valor = num(c.valorNominal);
    const candidatas = parcelas.filter(p =>
      soDigitos(p.contratos?.clientes?.cnpj) === cnpjPagador &&
      p.data_vencimento === venc &&
      valor != null && Math.abs(valorLiquido(p) - valor) < 0.05);
    if (candidatas.length === 1) return { parcela: candidatas[0], metodo: 'cnpj_valor_vencimento' };
  }
  return { parcela: null, metodo: null };
}

async function sincronizar(request) {
  if (!(await autorizado(request))) return Response.json({ error: 'não autorizado' }, { status: 401 });

  const sp = new URL(request.url).searchParams;
  const dias = Math.min(Math.max(Number(sp.get('dias')) || 45, 1), 365);
  const simular = sp.get('simular') === '1';
  const hoje = new Date();
  const dataFinal = hoje.toISOString().slice(0, 10);
  const dataInicial = new Date(hoje.getTime() - dias * 86400000).toISOString().slice(0, 10);

  let cobrancas;
  try {
    const [emitidas, pagas] = await Promise.all([
      listarCobrancas({ dataInicial, dataFinal, filtrarDataPor: 'EMISSAO' }),
      listarCobrancas({ dataInicial, dataFinal, filtrarDataPor: 'PAGAMENTO' }),
    ]);
    const porCodigo = new Map();
    [...emitidas, ...pagas].forEach(x => { if (x?.cobranca?.codigoSolicitacao) porCodigo.set(x.cobranca.codigoSolicitacao, x); });
    cobrancas = [...porCodigo.values()];
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }

  // Parcelas candidatas: vencimentos de 1 ano antes a 6 meses depois da janela
  const iniParc = new Date(hoje.getTime() - (dias + 365) * 86400000).toISOString().slice(0, 10);
  const fimParc = new Date(hoje.getTime() + 180 * 86400000).toISOString().slice(0, 10);
  const [{ data: parcelas, error: e1 }, { data: existentes, error: e2 }] = await Promise.all([
    supabaseAdmin.from('parcelas')
      .select('id, valor, status, data_vencimento, nf_numero, boleto_numero, data_emissao_boleto, retencao_issqn, inter_codigo_solicitacao, contratos(percentual_retencao, clientes(cnpj))')
      .gte('data_vencimento', iniParc).lte('data_vencimento', fimParc),
    supabaseAdmin.from('inter_cobrancas').select('codigo_solicitacao, parcela_id, metodo_vinculo, status_confirmacao, confirmado_em')
      .in('codigo_solicitacao', cobrancas.map(x => x.cobranca.codigoSolicitacao)),
  ]);
  if (e1 || e2) return Response.json({ error: (e1 || e2).message }, { status: 500 });

  const anteriores = Object.fromEntries((existentes || []).map(x => [x.codigo_solicitacao, x]));
  const resumo = { boletos_lidos: cobrancas.length, vinculados: 0, sem_vinculo: 0, emissoes_registradas: 0, recebimentos_pendentes: 0 };
  const linhas = [];

  for (const cob of cobrancas) {
    const c = cob.cobranca;
    const anterior = anteriores[c.codigoSolicitacao];
    // Vínculo feito manualmente no painel prevalece
    let { parcela, metodo } = anterior?.metodo_vinculo === 'manual'
      ? { parcela: parcelas.find(p => p.id === anterior.parcela_id) || null, metodo: 'manual' }
      : vincular(cob, parcelas || []);

    const recebido = SITUACOES_RECEBIDAS.includes(c.situacao);
    let status = 'nao_aplicavel';
    if (['confirmado', 'ignorado'].includes(anterior?.status_confirmacao)) status = anterior.status_confirmacao;
    else if (recebido) status = parcela?.status === 'Paga' ? 'confirmado' : 'pendente';

    if (parcela) {
      resumo.vinculados++;
      const update = {};
      const valido = !SITUACOES_INVALIDAS.includes(c.situacao);
      if (valido && parcela.inter_codigo_solicitacao !== c.codigoSolicitacao) update.inter_codigo_solicitacao = c.codigoSolicitacao;
      if (valido && !parcela.boleto_numero && cob.boleto?.nossoNumero) {
        update.boleto_numero = cob.boleto.nossoNumero;
        update.data_emissao_boleto = isoDia(c.dataEmissao);
        resumo.emissoes_registradas++;
        if (simular) (resumo.emissoes_detalhe ||= []).push({ pagador: c.pagador?.nome, seu_numero: c.seuNumero, vencimento: isoDia(c.dataVencimento), situacao: c.situacao });
      }
      if (Object.keys(update).length && !simular) {
        const { error } = await supabaseAdmin.from('parcelas').update(update).eq('id', parcela.id);
        if (error) return Response.json({ error: error.message }, { status: 500 });
      }
    } else resumo.sem_vinculo++;
    if (status === 'pendente') resumo.recebimentos_pendentes++;

    linhas.push({
      codigo_solicitacao: c.codigoSolicitacao,
      seu_numero: c.seuNumero || null,
      nosso_numero: cob.boleto?.nossoNumero || null,
      situacao: c.situacao,
      data_situacao: isoDia(c.dataSituacao),
      data_emissao: isoDia(c.dataEmissao),
      data_vencimento: isoDia(c.dataVencimento),
      valor_nominal: num(c.valorNominal),
      valor_recebido: num(c.valorTotalRecebido),
      origem_recebimento: c.origemRecebimento || null,
      pagador_nome: c.pagador?.nome || null,
      pagador_cpf_cnpj: c.pagador?.cpfCnpj || null,
      parcela_id: parcela?.id || null,
      metodo_vinculo: metodo,
      status_confirmacao: status,
      confirmado_em: anterior?.confirmado_em || null,
      sincronizado_em: new Date().toISOString(),
    });
  }

  if (simular) return Response.json({ simulacao: true, periodo: { dataInicial, dataFinal }, ...resumo, boletos: linhas });

  if (linhas.length) {
    const { error } = await supabaseAdmin.from('inter_cobrancas').upsert(linhas, { onConflict: 'codigo_solicitacao' });
    if (error) return Response.json({ error: error.message }, { status: 500 });
  }

  return Response.json({ periodo: { dataInicial, dataFinal }, ...resumo });
}

export const GET = sincronizar;
export const POST = sincronizar;
