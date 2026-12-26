// Sincroniza boletos e Pix recebidos do Banco Inter com as parcelas.
//   GET  — chamado pelo Vercel Cron (Authorization: Bearer CRON_SECRET)
//   POST — botão "Sincronizar com Inter" na tela de Emissões (Authorization: Bearer <token da sessão Supabase>)
// Parâmetro opcional ?dias=N (padrão 45, máx. 365): janela consultada.
// ?simular=1: só lê e devolve o que seria feito, sem gravar nada.
//
// Boletos (API de Cobrança):
//  - ligado a uma parcela sem boleto registrado → grava nosso número e data de emissão;
//  - pago e ligado com segurança → marca a parcela como paga na data do pagamento (forma Boleto ou Pix);
//  - sem parcela correspondente (e ainda válido) → vira pendência na tela de Emissões.
// Pix diretos (extrato, créditos do tipo PIX):
//  - pagador é cliente e há parcela em aberto no mesmo valor → marca como paga a mais vencida;
//  - já lançado manualmente (parcela paga, mesmo valor, data próxima) → só registra que foi Pix;
//  - pagador é cliente mas nenhuma parcela compatível → vira pendência; pagador não é cliente → ignorado.
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';
import { listarCobrancas, listarCreditosExtrato, listarExtrato, codigoParcela } from '@/lib/inter';
import { registrarMovimentosInvestimento } from '@/lib/investimentosDados';
import { conciliarContasPagar, sinalizarEstornos } from '@/lib/contasPagarSync';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const SITUACOES_RECEBIDAS = ['RECEBIDO', 'MARCADO_RECEBIDO'];
// Boletos que não valem mais: não são registrados como o boleto da parcela nem viram pendência
const SITUACOES_INVALIDAS = ['CANCELADO', 'EXPIRADO', 'FALHA_EMISSAO'];
const soDigitos = (s) => (s || '').replace(/\D/g, '');
const semZerosEsquerda = (s) => (s || '').trim().replace(/^0+/, '');
const isoDia = (d) => (d ? String(d).slice(0, 10) : null);
const num = (v) => (v == null || v === '' ? null : Number(v));
const diasEntre = (a, b) => Math.abs(new Date(a) - new Date(b)) / 86400000;
const ehDevolucaoRecebida = (t) => /devolvid/i.test(t.titulo || '') || /^D/.test(t.detalhes?.endToEndId || '');
const emAberto = (p) => p.status !== 'Paga' && p.status !== 'Congelada';

async function autorizado(request) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  if (process.env.CRON_SECRET && token === process.env.CRON_SECRET) return true;
  return !(await exigirLogin(request, { areas: ['emissoes'], nivel: 'alterar' }));
}

// Valor esperado do boleto: valor da parcela menos a retenção (mesma regra da planilha do Inter)
function valorLiquido(p) {
  const retReal = Number(p.retencao_issqn) || 0;
  return retReal > 0 ? Number(p.valor) - retReal : Number(p.valor) * (1 - (Number(p.contratos?.percentual_retencao) || 0) / 100);
}
const mesmoValor = (p, valor) => Math.abs(valorLiquido(p) - valor) < 0.05 || Math.abs(Number(p.valor) - valor) < 0.05;

// Mesmo cliente: CNPJ igual, ou mesma raiz (8 dígitos) para filiais
const mesmoDocumento = (docCliente, docPagador) => {
  const a = soDigitos(docCliente);
  const b = soDigitos(docPagador);
  if (!a || !b) return false;
  return a === b || (a.length === 14 && b.length === 14 && a.slice(0, 8) === b.slice(0, 8));
};

function vincularBoleto(cob, parcelas) {
  const c = cob.cobranca || {};
  const cnpjPagador = soDigitos(c.pagador?.cpfCnpj);
  const pagadorCompativel = (p) => !cnpjPagador || !soDigitos(p.contratos?.clientes?.cnpj) || mesmoDocumento(p.contratos?.clientes?.cnpj, cnpjPagador);

  const porCodigo = parcelas.find(p => p.inter_codigo_solicitacao === c.codigoSolicitacao);
  if (porCodigo) return { parcela: porCodigo, metodo: 'codigo_inter' };

  const seu = (c.seuNumero || '').trim();
  if (seu) {
    const porParcela = parcelas.find(p => codigoParcela(p.id) === seu.toUpperCase());
    if (porParcela) return { parcela: porParcela, metodo: 'seu_numero_parcela' };
    const porNF = parcelas.filter(p => p.nf_numero && semZerosEsquerda(p.nf_numero) === semZerosEsquerda(seu) && pagadorCompativel(p));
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
  const agora = new Date().toISOString();

  let cobrancas, creditos;
  try {
    const [emitidas, pagas, extrato] = await Promise.all([
      listarCobrancas({ dataInicial, dataFinal, filtrarDataPor: 'EMISSAO' }),
      listarCobrancas({ dataInicial, dataFinal, filtrarDataPor: 'PAGAMENTO' }),
      // listarExtrato divide em janelas de 89 dias (limite do Inter por consulta)
      listarCreditosExtrato({ dataInicio: dataInicial, dataFim: dataFinal }),
    ]);
    const porCodigo = new Map();
    [...emitidas, ...pagas].forEach(x => { if (x?.cobranca?.codigoSolicitacao) porCodigo.set(x.cobranca.codigoSolicitacao, x); });
    cobrancas = [...porCodigo.values()];
    // Pix pagos pelo QR Code do boleto aparecem no extrato como BOLETO_COBRANCA e já entram pelos boletos
    // Devolução de um Pix que a Newmark enviou ("Pix recebido devolvido", E2E começando com D) não é pagamento de cliente
    // Logo depois do pagamento (sincronização disparada pelo webhook) o extrato pode vir sem os detalhes do Pix
    // (sem E2E e sem pagador): fica para a próxima sincronização, senão viraria um registro "não é cliente" duplicado
    creditos = extrato.filter(t => t.tipoTransacao === 'PIX' && !t.detalhes?.codigoSolicitacao && !ehDevolucaoRecebida(t) && t.detalhes?.endToEndId);
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }

  const iniParc = new Date(hoje.getTime() - (dias + 365) * 86400000).toISOString().slice(0, 10);
  const fimParc = new Date(hoje.getTime() + 365 * 86400000).toISOString().slice(0, 10);
  const idsPix = creditos.map(t => t.detalhes?.endToEndId || t.idTransacao);
  const [{ data: parcelas, error: e1 }, { data: existentes, error: e2 }, { data: pixExistentes, error: e3 }, { data: clientes, error: e4 }] = await Promise.all([
    supabaseAdmin.from('parcelas')
      .select('id, valor, status, data_vencimento, data_pagamento, forma_pagamento, nf_numero, boleto_numero, retencao_issqn, inter_codigo_solicitacao, contratos(percentual_retencao, clientes(id, cnpj))')
      .gte('data_vencimento', iniParc).lte('data_vencimento', fimParc),
    supabaseAdmin.from('inter_cobrancas').select('codigo_solicitacao, parcela_id, metodo_vinculo, status_confirmacao, confirmado_em')
      .in('codigo_solicitacao', cobrancas.map(x => x.cobranca.codigoSolicitacao)),
    supabaseAdmin.from('inter_pix_recebidos').select('identificador, parcela_id, metodo_vinculo, status').in('identificador', idsPix),
    supabaseAdmin.from('clientes').select('id, cnpj'),
  ]);
  const erroDb = e1 || e2 || e3 || e4;
  if (erroDb) return Response.json({ error: erroDb.message }, { status: 500 });

  const resumo = {
    boletos_lidos: cobrancas.length, boletos_vinculados: 0, emissoes_registradas: 0, pagamentos_boleto_registrados: 0,
    pix_lidos: creditos.length, pagamentos_pix_registrados: 0, pix_ja_lancados: 0, pendencias: 0,
  };
  const detalhes = [];
  const updatesParcela = new Map(); // id → campos (acumula para gravar uma vez)
  const atualizar = (p, campos) => {
    updatesParcela.set(p.id, { ...(updatesParcela.get(p.id) || {}), ...campos });
    Object.assign(p, campos); // mantém o estado em memória (ex.: parcela paga não recebe outro Pix)
  };
  const nomeParcela = (p) => p ? `${p.id.slice(0, 8)} venc. ${p.data_vencimento} R$ ${p.valor}` : null;

  // ── Boletos ────────────────────────────────────────────────────────────────
  const anteriores = Object.fromEntries((existentes || []).map(x => [x.codigo_solicitacao, x]));
  const linhasBoleto = [];
  for (const cob of cobrancas) {
    const c = cob.cobranca;
    const anterior = anteriores[c.codigoSolicitacao];
    const { parcela, metodo } = anterior?.metodo_vinculo === 'manual'
      ? { parcela: parcelas.find(p => p.id === anterior.parcela_id) || null, metodo: 'manual' }
      : vincularBoleto(cob, parcelas || []);
    const valido = !SITUACOES_INVALIDAS.includes(c.situacao);
    const recebido = SITUACOES_RECEBIDAS.includes(c.situacao);
    const forma = c.origemRecebimento === 'PIX' ? 'Pix' : 'Boleto';

    let status = 'nao_aplicavel';
    if (['ignorado', 'avulso', 'credito', 'pago_em_dobro'].includes(anterior?.status_confirmacao)) status = anterior.status_confirmacao;
    else if (parcela) {
      resumo.boletos_vinculados++;
      if (valido && parcela.inter_codigo_solicitacao !== c.codigoSolicitacao) atualizar(parcela, { inter_codigo_solicitacao: c.codigoSolicitacao });
      if (valido && !parcela.boleto_numero && cob.boleto?.nossoNumero) {
        atualizar(parcela, { boleto_numero: cob.boleto.nossoNumero, data_emissao_boleto: isoDia(c.dataEmissao) });
        resumo.emissoes_registradas++;
        detalhes.push({ tipo: 'emissao', pagador: c.pagador?.nome, seu_numero: c.seuNumero, parcela: nomeParcela(parcela) });
      }
      if (recebido) {
        status = 'confirmado';
        if (emAberto(parcela)) {
          atualizar(parcela, { status: 'Paga', data_pagamento: isoDia(c.dataSituacao), pagamento_registrado_em: agora, forma_pagamento: forma });
          resumo.pagamentos_boleto_registrados++;
          detalhes.push({ tipo: 'pagamento_boleto', pagador: c.pagador?.nome, valor: num(c.valorTotalRecebido), data: isoDia(c.dataSituacao), forma, parcela: nomeParcela(parcela) });
        } else if (!parcela.forma_pagamento && parcela.status === 'Paga') {
          atualizar(parcela, { forma_pagamento: forma });
        }
      }
    } else if (valido) {
      status = 'pendente'; // boleto sem parcela/NF correspondente no painel
      resumo.pendencias++;
      detalhes.push({ tipo: 'pendencia_boleto', pagador: c.pagador?.nome, seu_numero: c.seuNumero, valor: num(c.valorNominal), situacao: c.situacao });
    }

    linhasBoleto.push({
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
      confirmado_em: anterior?.confirmado_em || (status === 'confirmado' ? agora : null),
      sincronizado_em: agora,
    });
  }

  // ── Pix diretos ────────────────────────────────────────────────────────────
  const pixAnteriores = Object.fromEntries((pixExistentes || []).map(x => [x.identificador, x]));
  const pixUsados = new Set((pixExistentes || []).filter(x => x.parcela_id).map(x => x.parcela_id));
  const linhasPix = [];
  // Mais antigos primeiro: se houver duas parcelas iguais em aberto, o Pix mais antigo quita a mais vencida
  creditos.sort((a, b) => (a.dataTransacao || '').localeCompare(b.dataTransacao || ''));
  for (const t of creditos) {
    const id = t.detalhes?.endToEndId || t.idTransacao;
    const anterior = pixAnteriores[id];
    const data = isoDia(t.dataTransacao || t.dataInclusao);
    const valor = num(t.valor);
    const doc = t.detalhes?.cpfCnpjPagador;
    const base = {
      identificador: id, data_transacao: data, valor,
      pagador_nome: t.detalhes?.nomePagador || t.detalhes?.nomeEmpresaPagador || null,
      pagador_cpf_cnpj: doc || null, descricao: t.detalhes?.descricaoPix || t.descricao || null, sincronizado_em: agora,
    };

    // Já tratado antes (vinculado, ignorado, avulso, crédito, pago em dobro ou vínculo manual): mantém
    if (anterior && ['vinculado', 'ignorado', 'avulso', 'credito', 'pago_em_dobro'].includes(anterior.status)) continue;

    const cliente = (clientes || []).find(c => mesmoDocumento(c.cnpj, doc));
    if (!cliente) {
      if (simular) detalhes.push({ tipo: 'pix_nao_cliente', pagador: base.pagador_nome, valor, data, doc_digitos: soDigitos(doc).length });
      linhasPix.push({ ...base, status: 'nao_cliente', parcela_id: null, metodo_vinculo: null });
      continue;
    }
    const doCliente = (parcelas || []).filter(p => p.contratos?.clientes?.id === cliente.id && mesmoValor(p, valor));

    // Já lançado à mão: parcela paga no mesmo valor, até 5 dias de diferença, ainda não ligada a outro Pix
    const jaPaga = doCliente
      .filter(p => p.status === 'Paga' && p.data_pagamento && diasEntre(p.data_pagamento, data) <= 5 && !pixUsados.has(p.id))
      .sort((a, b) => diasEntre(a.data_pagamento, data) - diasEntre(b.data_pagamento, data))[0];
    if (jaPaga) {
      if (!jaPaga.forma_pagamento) atualizar(jaPaga, { forma_pagamento: 'Pix' });
      pixUsados.add(jaPaga.id);
      resumo.pix_ja_lancados++;
      if (simular) detalhes.push({ tipo: 'pix_ja_lancado', pagador: base.pagador_nome, valor, data, parcela: nomeParcela(jaPaga) });
      linhasPix.push({ ...base, status: 'vinculado', parcela_id: jaPaga.id, metodo_vinculo: 'ja_pago' });
      continue;
    }

    // Em aberto no mesmo valor: a mais vencida (vencimento mais antigo). Só parcelas que vencem até 45 dias depois do
    // Pix — um Pix antigo (carga de histórico) não pode quitar uma parcela de um ano depois.
    const limite = new Date(Date.parse(data + 'T12:00:00Z') + 45 * 86400000).toISOString().slice(0, 10);
    const alvo = doCliente.filter(p => emAberto(p) && p.data_vencimento <= limite).sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento))[0];
    if (alvo) {
      atualizar(alvo, { status: 'Paga', data_pagamento: data, pagamento_registrado_em: agora, forma_pagamento: 'Pix' });
      pixUsados.add(alvo.id);
      resumo.pagamentos_pix_registrados++;
      detalhes.push({ tipo: 'pagamento_pix', pagador: base.pagador_nome, valor, data, parcela: nomeParcela(alvo) });
      linhasPix.push({ ...base, status: 'vinculado', parcela_id: alvo.id, metodo_vinculo: 'cnpj_valor' });
      continue;
    }

    resumo.pendencias++;
    detalhes.push({ tipo: 'pendencia_pix', pagador: base.pagador_nome, valor, data });
    linhasPix.push({ ...base, status: 'pendente', parcela_id: null, metodo_vinculo: null });
  }

  // Contas a pagar: gera recorrências e concilia saídas do extrato (falha aqui não derruba os recebimentos)
  const contasPagar = async () => {
    try {
      const r = await conciliarContasPagar(supabaseAdmin, { simular });
      // Pagamentos conciliados que foram estornados/devolvidos depois → marcados para revisão
      if (!simular && !r.indisponivel) {
        try {
          const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Recife' });
          const de = new Date(Date.parse(hoje + 'T12:00:00Z') - 60 * 86400000).toISOString().slice(0, 10);
          const extrato60 = await listarExtrato({ dataInicio: de, dataFim: hoje });
          r.estornos_sinalizados = await sinalizarEstornos(supabaseAdmin, extrato60);
          // aplicações e resgates do CDB (posição estimada em Investimentos); tolera a migration ainda não rodada
          try { r.movimentos_investimento = await registrarMovimentosInvestimento(supabaseAdmin, extrato60); } catch (e) { r.investimentos_erro = e.message; }
        } catch (e) { r.estornos_erro = e.message; }
      }
      return r;
    }
    catch (e) { return { erro: e.message }; }
  };

  if (simular) return Response.json({ simulacao: true, periodo: { dataInicial, dataFinal }, ...resumo, detalhes, contas_pagar: await contasPagar() });

  for (const [id, campos] of updatesParcela) {
    const { error } = await supabaseAdmin.from('parcelas').update(campos).eq('id', id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
  }
  if (linhasBoleto.length) {
    const { error } = await supabaseAdmin.from('inter_cobrancas').upsert(linhasBoleto, { onConflict: 'codigo_solicitacao' });
    if (error) return Response.json({ error: error.message }, { status: 500 });
  }
  if (linhasPix.length) {
    const { error } = await supabaseAdmin.from('inter_pix_recebidos').upsert(linhasPix, { onConflict: 'identificador' });
    if (error) return Response.json({ error: error.message }, { status: 500 });
  }

  const cp = await contasPagar();
  return Response.json({ periodo: { dataInicial, dataFinal }, ...resumo, detalhes,
    contas_pagar: cp && { recorrencias_geradas: cp.recorrencias_geradas, conciliadas_automaticamente: cp.conciliadas_automaticamente,
      precisa_de_atencao: cp.precisa_de_atencao?.length, sem_programacao: cp.sem_programacao?.length, erro: cp.erro, indisponivel: cp.indisponivel } });
}

export const GET = sincronizar;
export const POST = sincronizar;
