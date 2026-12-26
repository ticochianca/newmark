// Contas a pagar pelo Teco (identificadas no WhatsApp ou no e-mail). Tudo que grava exige o "ok" do Thiago.
//
//   GET   /api/agente/contas-pagar[?status=abertas|pagas|conciliadas|todas][&q=favorecido][&de=&ate=]
//         ?categorias=1[&favorecido=&favorecido_doc=] → plano de contas + categoria sugerida pelo histórico do favorecido
//         ?valor=850,00&data=2026-12-10 → contas que podem ser as desse comprovante (mais prováveis primeiro)
//
//   POST  /api/agente/contas-pagar — cadastra (JSON ou multipart com o boleto em "documento").
//         Se for a guia de uma conta com valor estimado (ex.: DAS da recorrente) do mesmo favorecido e mês,
//         atualiza essa conta com o valor real — sem precisar de confirmado_por — e devolve { valor_atualizado: true }.
//         { favorecido, valor, vencimento, forma: boleto|pix|debito|transferencia|outro, descricao?, favorecido_doc?,
//           codigo_barras?, pix_chave?, pix_copia_cola? (extrai o txid), pix_txid?, categoria? (nome ou id do plano de contas; sem ela usa a sugerida), solicitado_por, confirmado_por,
//           recorrente?: true, dia_vencimento?, valor_variavel?, fim? }   ← recorrente: gera os próximos meses
//         rateio?: [{ categoria, valor, descricao? }]  ← fatura de cartão/reembolso em várias categorias; a soma fecha o valor
//         (em multipart, mande rateio como texto JSON). Com rateio, não mande "categoria".
//
//   PATCH /api/agente/contas-pagar — comprovante recebido: marca como paga, aguardando conciliação
//         { id, data_pagamento, valor_pago?, pix_e2e?, confirmado_por } (+ comprovante em "comprovante")
//         pix_e2e/pix_txid: identificador do Pix (E2E do comprovante; txid da cobrança) — permite a baixa automática em
//         /api/agente/contas-pagar/conciliacao
//         { id, acao: "cancelar", confirmado_por, motivo? }
//         { id, acao: "observacao", observacao, acrescentar?: true, confirmado_por }  ← qualquer conta, inclusive paga,
//         conciliada ou cancelada; sem acrescentar substitui (texto vazio apaga), com acrescentar junta ao fim
//         { id, acao: "completar", descricao?, favorecido_doc?, pix_e2e?, observacao? (acrescenta), confirmado_por }
//           (+ "documento" e/ou "comprovante") ← completa uma conta que já existe (inclusive conciliada), sem criar outra
//   observacao? também é aceita no POST (cadastro) e no PATCH de pagamento (é acrescentada)
//
//   Duplicidade: o cadastro e o pagamento são recusados (200 { duplicado: true, conta_existente }) quando o
//   endToEndId do Pix aponta para uma saída do extrato já ligada a outra conta; e devolvem
//   { possivel_duplicado: true, contas } quando já existe conta paga/conciliada com o mesmo valor a até 10 dias —
//   reenviar com forcar: true só se o Thiago disser que é outro pagamento.
//         { id, acao: "categorizar", categoria, confirmado_por, recorrencia?: true }  ← recorrencia: vale para os próximos meses
//         { id, acao: "categorizar", rateio: [{ categoria, valor, descricao? }], confirmado_por }  ← divide em várias categorias
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, normalizar, lerValor } from '@/lib/agenteApi';
import { lerPedido, validarArquivo, salvarArquivo } from '@/lib/pedidoArquivo';
import { listarExtrato } from '@/lib/inter';
import { normalizarSaida, dataDoE2e, possiveisDuplicadas, novaObservacao, digitos, paraCodigoBarras, acharEstimativa, mesmoNome, resolverCategoria, sugerirCategoria, validarRateio, totalDaConta, validarAbatimento, carregarAntecipacoes } from '@/lib/contasPagar.mjs';
import { txidDoPixCopiaECola, e2eValido, txidValido } from '@/lib/conciliacaoAgente.mjs';
import { acessoDaConsulta } from '@/lib/tecoAcesso';
import { conciliarContasPagar, gerarRecorrencias, tabelasProntas, carregarPlano, historicoCategorias, carregarRateios, salvarRateio } from '@/lib/contasPagarSync';

const FORMAS = ['boleto', 'pix', 'debito', 'transferencia', 'outro'];
const STATUS = { abertas: ['Programado'], pagas: ['Pago'], conciliadas: ['Conciliado'], todas: ['Programado', 'Pago', 'Conciliado', 'Cancelado'] };
const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Recife' });
const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const verdadeiro = (v) => v === true || v === 'true' || v === '1' || v === 1;

// Identificadores Pix opcionais { pix_e2e?, pix_txid? } (colunas de migration_conciliacao_agente.sql); erros na lista
function lerIdsPix(b, erros) {
  const out = {};
  const e2e = String(b.pix_e2e || '').trim();
  if (e2e) { if (e2eValido(e2e)) out.pix_e2e = e2e; else erros.push('pix_e2e inválido (endToEndId do comprovante: E + 31 letras/números)'); }
  const txid = String(b.pix_txid || '').trim() || (b.pix_copia_cola ? txidDoPixCopiaECola(b.pix_copia_cola) : '');
  if (txid) { if (txidValido(txid)) out.pix_txid = txid; else erros.push('pix_txid inválido (1 a 35 letras/números)'); }
  return out;
}
const erroColunaPix = (msg) => /pix_e2e|pix_txid/.test(msg || '') ? 'identificador Pix ainda não está ativo (falta rodar migration_conciliacao_agente.sql)' : msg;

const somaDias = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// Conta que já está ligada à saída do extrato com esse endToEndId (ou null). Falha do Inter não bloqueia.
async function contaDoPix(e2e) {
  const d = dataDoE2e(e2e);
  if (!d) return null;
  try {
    const ts = await listarExtrato({ dataInicio: somaDias(d, -1), dataFim: somaDias(d, 1), tipoOperacao: 'D' });
    const t = ts.find(x => normalizarSaida(x).e2e === e2e);
    if (!t) return null;
    const { data } = await supabaseAdmin.from('contas_pagar').select('*').eq('extrato_id', t.idTransacao).maybeSingle();
    return data || null;
  } catch { return null; }
}
const existente = (c) => ({ id: c.id, favorecido: c.favorecido, descricao: c.descricao, valor: Number(c.valor_pago ?? c.valor), status: c.status,
  data_pagamento: c.data_pagamento || c.extrato_data, tem_boleto: !!c.documento_url, tem_comprovante: !!c.comprovante_url });
const respDuplicado = (c) => Response.json({
  criado: false, duplicado: true, id: c.id, conta_existente: existente(c),
  mensagem: `Esse pagamento já está lançado como "${c.favorecido}"${c.descricao ? ` (${c.descricao})` : ''}. Para acrescentar descrição, boleto ou comprovante, use acao "completar" nessa conta.`,
});
async function talvezDuplicada({ valor, data, ignorarId }) {
  const de = somaDias(data, -40), ate = somaDias(data, 40);
  const { data: cs } = await supabaseAdmin.from('contas_pagar').select('*').in('status', ['Pago', 'Conciliado']).gte('vencimento', de).lte('vencimento', ate);
  return possiveisDuplicadas(cs || [], { valor, data, ignorarId });
}
const respPossivel = (lista) => Response.json({
  criado: false, possivel_duplicado: true, contas: lista.map(existente),
  mensagem: 'Já existe conta paga com esse valor nessa época. Se for o mesmo pagamento, complete a existente (acao "completar"); se for outro, reenvie com forcar: true.',
});

const nomeCategoria = (cat) => (cat ? `${cat.grupo} > ${cat.nome}` : null);
// rateio chega como array (JSON) ou texto JSON (multipart); undefined se não veio
function lerRateio(v) {
  if (v == null || v === '') return undefined;
  if (Array.isArray(v)) return v;
  try { const r = JSON.parse(v); return Array.isArray(r) ? r : null; } catch { return null; }
}
const resumo = (c, plano = [], rateios = {}) => ({
  id: c.id, favorecido: c.favorecido, descricao: c.descricao, valor: Number(c.valor), valor_estimado: c.valor_estimado,
  categoria: rateios[c.id]?.length ? 'rateada' : nomeCategoria(plano.find(p => p.id === c.categoria_id)),
  rateio: rateios[c.id]?.map(r => ({ categoria: nomeCategoria(plano.find(p => p.id === r.categoria_id)), valor: r.valor, descricao: r.descricao })),
  vencimento: c.vencimento, forma: c.forma, status: c.status,
  situacao: c.status === 'Programado' ? (c.vencimento < hoje() ? 'vencida' : 'a pagar')
    : c.status === 'Pago' ? 'paga, aguardando conciliação' : c.status === 'Conciliado' ? 'paga e conciliada' : 'cancelada',
  data_pagamento: c.data_pagamento, valor_pago: c.valor_pago != null ? Number(c.valor_pago) : null,
  tem_boleto: !!c.documento_url, tem_comprovante: !!c.comprovante_url, recorrente: !!c.recorrencia_id,
  observacao: c.observacao || null,
});

async function semTabelas() {
  return (await tabelasProntas(supabaseAdmin)) ? null
    : Response.json({ error: 'contas a pagar ainda não está ativo no painel (falta rodar migration_contas_pagar.sql)' }, { status: 503 });
}

export async function GET(request) {
  const negado = verificarChave(request) || await semTabelas();
  if (negado) return negado;
  const sp = new URL(request.url).searchParams;
  const plano = await carregarPlano(supabaseAdmin);

  if (sp.get('categorias')) {
    if (!plano) return Response.json({ error: 'plano de contas ainda não está ativo (falta rodar migration_plano_contas.sql)' }, { status: 503 });
    let sugestao = null;
    if (sp.get('favorecido') || sp.get('favorecido_doc')) {
      const id = sugerirCategoria(await historicoCategorias(supabaseAdmin), { favorecido: sp.get('favorecido'), favorecido_doc: sp.get('favorecido_doc') });
      sugestao = nomeCategoria(plano.find(c => c.id === id));
    }
    return Response.json({ sugestao, categorias: plano.map(nomeCategoria) });
  }
  // Tirando o plano de contas, consultar contas a pagar é só para o administrador (?para=)
  const { negado: fora } = await acessoDaConsulta(request, 'admin');
  if (fora) return fora;

  // Comprovante: quais contas em aberto podem ser essa?
  if (sp.get('valor')) {
    const valor = lerValor(sp.get('valor'));
    const data = sp.get('data') || hoje();
    const termo = normalizar(sp.get('q'));
    const { data: abertas } = await supabaseAdmin.from('contas_pagar').select('*').eq('status', 'Programado');
    const candidatas = (abertas || [])
      .map(c => ({ c, mesmoValor: Math.abs(Number(c.valor) - valor) < 0.01, mesmoNome: !!termo && normalizar(c.favorecido).includes(termo), dist: Math.abs(dias(c.vencimento, data)) }))
      .filter(x => (x.mesmoValor || x.mesmoNome || x.c.valor_estimado) && x.dist <= 40)
      .sort((a, b) => (b.mesmoValor - a.mesmoValor) || (b.mesmoNome - a.mesmoNome) || (a.dist - b.dist))
      .slice(0, 5)
      .map(x => ({ ...resumo(x.c, plano || []), mesmo_valor: x.mesmoValor }));
    return Response.json({ valor, data, candidatas });
  }

  const status = STATUS[sp.get('status') || 'abertas'] || STATUS.abertas;
  let q = supabaseAdmin.from('contas_pagar').select('*').in('status', status).order('vencimento');
  if (dataValida(sp.get('de'))) q = q.gte('vencimento', sp.get('de'));
  if (dataValida(sp.get('ate'))) q = q.lte('vencimento', sp.get('ate'));
  const { data, error } = await q;
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const termo = normalizar(sp.get('q'));
  const filtradas = (data || []).filter(c => !termo || normalizar(c.favorecido).includes(termo) || normalizar(c.descricao).includes(termo));
  const rateios = (await carregarRateios(supabaseAdmin, filtradas.map(c => c.id))) || {};
  const itens = filtradas.map(c => resumo(c, plano || [], rateios));
  return Response.json({ quantidade: itens.length, total: itens.reduce((s, c) => s + c.valor, 0), itens });
}

export async function POST(request) {
  const negado = verificarChave(request) || await semTabelas();
  if (negado) return negado;
  let pedido;
  try { pedido = await lerPedido(request, ['documento']); } catch { return Response.json({ error: 'corpo inválido (JSON ou multipart)' }, { status: 400 }); }
  const b = pedido.campos;
  const doc = pedido.arquivos.documento;

  const erros = [];
  const valor = lerValor(b.valor);
  if (!String(b.favorecido || '').trim()) erros.push('favorecido é obrigatório (quem recebe o pagamento)');
  if (!(valor > 0)) erros.push('valor inválido');
  if (!dataValida(b.vencimento)) erros.push('vencimento (YYYY-MM-DD) é obrigatório');
  const forma = String(b.forma || 'boleto').toLowerCase();
  if (!FORMAS.includes(forma)) erros.push(`forma deve ser uma de: ${FORMAS.join(', ')}`);
  const codigo = b.codigo_barras ? digitos(b.codigo_barras) : null;
  if (codigo && !paraCodigoBarras(codigo)) erros.push('codigo_barras inválido (use a linha digitável de 47/48 dígitos ou o código de 44)');
  const recorrente = verdadeiro(b.recorrente);
  const dia = Number(b.dia_vencimento || String(b.vencimento || '').slice(8, 10));
  if (recorrente && !(dia >= 1 && dia <= 31)) erros.push('dia_vencimento (1–31) é obrigatório para conta recorrente');
  if (b.fim && !dataValida(b.fim)) erros.push('fim deve ser YYYY-MM-DD');
  const idsPix = lerIdsPix(b, erros);
  const erroArq = validarArquivo(doc, 'documento');
  if (erroArq) erros.push(erroArq);
  const plano = await carregarPlano(supabaseAdmin);
  let categoria = null;
  if (plano && String(b.categoria || '').trim()) {
    categoria = resolverCategoria(plano, b.categoria);
    if (!categoria) erros.push(`categoria "${b.categoria}" não existe no plano de contas; use uma de: ${plano.map(nomeCategoria).join('; ')}`);
  }
  const rateioBruto = lerRateio(b.rateio);
  let rateio = null;
  if (rateioBruto !== undefined) {
    if (rateioBruto === null) erros.push('rateio deve ser uma lista JSON: [{"categoria":"…","valor":"…"}]');
    else if (recorrente) erros.push('rateio não vale para conta recorrente; cadastre o mês e divida depois');
    else if (!plano || (await carregarRateios(supabaseAdmin, [])) === null) erros.push('rateio ainda não está ativo (falta rodar migration_rateio_contas.sql)');
    else if (valor > 0) {
      const r = validarRateio(rateioBruto, valor, plano, lerValor);
      if (!r.erros.length && r.itens.some(x => x.valor < 0)) r.erros.push(...validarAbatimento({ itens: r.itens, conta: { id: null, favorecido: b.favorecido }, ...(await carregarAntecipacoes(supabaseAdmin, plano)), plano }));
      if (r.erros.length) erros.push(...r.erros); else rateio = r.itens;
    }
  }
  if (erros.length) return Response.json({ error: 'dados incompletos', erros }, { status: 400 });
  if (rateio) categoria = null;
  else if (plano && !categoria) {
    const id = sugerirCategoria(await historicoCategorias(supabaseAdmin), { favorecido: b.favorecido, favorecido_doc: b.favorecido_doc });
    categoria = plano.find(c => c.id === id) || null;
  }
  const comCategoria = (atual) => (plano && categoria && (!atual || b.categoria) ? { categoria_id: categoria.id } : {});
  const resumoRateio = () => rateio?.map(r => ({ categoria: nomeCategoria(plano.find(p => p.id === r.categoria_id)), valor: r.valor, descricao: r.descricao }));

  // Guia com o valor real de uma conta estimada → atualiza a estimativa (o Thiago já aprovou a recorrente)
  if (!recorrente) {
    const { data: estimadas } = await supabaseAdmin.from('contas_pagar').select('*').eq('status', 'Programado').eq('valor_estimado', true);
    const est = acharEstimativa(estimadas || [], { favorecido: b.favorecido, favorecido_doc: b.favorecido_doc, vencimento: b.vencimento });
    if (est) {
      const campos = {
        valor, valor_estimado: false, vencimento: b.vencimento, updated_at: new Date().toISOString(),
        ...(codigo ? { codigo_barras: codigo } : {}), ...comCategoria(est.categoria_id), ...(b.favorecido_doc && !est.favorecido_doc ? { favorecido_doc: digitos(b.favorecido_doc) } : {}),
        observacao: [est.observacao, `valor real ${valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} pela guia (antes estimado em ${Number(est.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}), atualizado pelo Teco${b.solicitado_por ? ' — ' + String(b.solicitado_por).trim() : ''}`, String(b.observacao || '').trim()].filter(Boolean).join(' — ').slice(0, 2000),
      };
      if (doc) { try { campos.documento_url = await salvarArquivo(supabaseAdmin, `contas-pagar/${est.id}/documento`, doc); } catch { /* segue sem o arquivo */ } }
      const { error: eU } = await supabaseAdmin.from('contas_pagar').update(campos).eq('id', est.id).eq('valor_estimado', true);
      if (eU) return Response.json({ error: eU.message }, { status: 500 });
      if (rateio) await salvarRateio(supabaseAdmin, est.id, rateio);
      return Response.json({ criado: false, valor_atualizado: true, rateio: resumoRateio(), id: est.id, favorecido: est.favorecido,
        categoria: nomeCategoria(campos.categoria_id ? categoria : plano?.find(c => c.id === est.categoria_id)), valor_anterior: Number(est.valor), valor, vencimento: b.vencimento, vencimento_anterior: est.vencimento, boleto: !!campos.documento_url });
    }
  }

  const faltando = [];
  if (!String(b.solicitado_por || '').trim()) faltando.push('solicitado_por é obrigatório (quem mandou a conta)');
  if (!String(b.confirmado_por || '').trim()) faltando.push('confirmado_por é obrigatório (só o Thiago confirma)');
  if (faltando.length) return Response.json({ error: 'dados incompletos', erros: faltando }, { status: 400 });

  // Não duplica: mesmo boleto, ou mesmo favorecido + valor + vencimento
  // (linha digitável e código de barras do mesmo boleto são comparados no formato de 44 dígitos)
  const barras = codigo ? paraCodigoBarras(codigo) : null;
  const [{ data: mesmoDia }, { data: comCodigo }] = await Promise.all([
    supabaseAdmin.from('contas_pagar').select('*').neq('status', 'Cancelado').eq('vencimento', b.vencimento),
    barras ? supabaseAdmin.from('contas_pagar').select('*').neq('status', 'Cancelado').not('codigo_barras', 'is', null) : { data: [] },
  ]);
  const dup = (comCodigo || []).find(c => paraCodigoBarras(c.codigo_barras) === barras)
    || (mesmoDia || []).find(c => mesmoNome(c.favorecido, b.favorecido) && Math.abs(Number(c.valor) - valor) < 0.01);
  if (dup) return respDuplicado(dup);
  // Mesmo pagamento já lançado com outro nome (ex.: cadastrado pelo Extrato)
  if (idsPix.pix_e2e) { const c = await contaDoPix(idsPix.pix_e2e); if (c) return respDuplicado(c); }
  if (!verdadeiro(b.forcar)) { const l = await talvezDuplicada({ valor, data: b.vencimento }); if (l.length) return respPossivel(l); }

  let recorrenciaId = null;
  if (recorrente) {
    const { data: rec, error } = await supabaseAdmin.from('contas_recorrentes').insert({
      favorecido: b.favorecido.trim(), favorecido_doc: digitos(b.favorecido_doc) || null, descricao: (b.descricao || '').trim() || null,
      valor, valor_variavel: verdadeiro(b.valor_variavel), dia_vencimento: dia, forma, pix_chave: (b.pix_chave || '').trim() || null,
      inicio: b.vencimento, fim: b.fim || null, ...comCategoria(null),
    }).select('id').single();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    recorrenciaId = rec.id;
  }

  const { data: nova, error } = await supabaseAdmin.from('contas_pagar').insert({
    favorecido: b.favorecido.trim(), favorecido_doc: digitos(b.favorecido_doc) || null, descricao: (b.descricao || '').trim() || null,
    valor, vencimento: b.vencimento, forma, codigo_barras: codigo, pix_chave: (b.pix_chave || '').trim() || null,
    recorrencia_id: recorrenciaId, origem: 'teco', ...comCategoria(null), solicitado_por: b.solicitado_por.trim(), confirmado_por: b.confirmado_por.trim(),
    observacao: novaObservacao(null, b.observacao), ...idsPix,
  }).select('id').single();
  if (error) return Response.json({ error: erroColunaPix(error.message) }, { status: 500 });

  let aviso;
  if (rateio) { try { await salvarRateio(supabaseAdmin, nova.id, rateio); } catch (e) { aviso = 'conta cadastrada, mas o rateio não foi salvo: ' + e.message; } }
  if (doc) {
    try {
      const url = await salvarArquivo(supabaseAdmin, `contas-pagar/${nova.id}/documento`, doc);
      await supabaseAdmin.from('contas_pagar').update({ documento_url: url }).eq('id', nova.id);
    } catch (e) { aviso = 'conta cadastrada, mas o boleto não foi salvo: ' + e.message; }
  }
  let proximas = 0;
  if (recorrenciaId) { try { proximas = await gerarRecorrencias(supabaseAdmin); } catch { /* a sincronização diária gera depois */ } }

  return Response.json({ criado: true, id: nova.id, favorecido: b.favorecido.trim(), valor, vencimento: b.vencimento, categoria: rateio ? 'rateada' : nomeCategoria(categoria), rateio: resumoRateio(), recorrente, proximas_geradas: proximas, aviso });
}

export async function PATCH(request) {
  const negado = verificarChave(request) || await semTabelas();
  if (negado) return negado;
  let pedido;
  try { pedido = await lerPedido(request, ['comprovante', 'documento']); } catch { return Response.json({ error: 'corpo inválido (JSON ou multipart)' }, { status: 400 }); }
  const b = pedido.campos;
  if (!b.id) return Response.json({ error: 'id é obrigatório' }, { status: 400 });
  if (!String(b.confirmado_por || '').trim()) return Response.json({ error: 'confirmado_por é obrigatório (só o Thiago confirma)' }, { status: 400 });
  const { data: conta } = await supabaseAdmin.from('contas_pagar').select('*').eq('id', b.id).maybeSingle();
  if (!conta) return Response.json({ error: 'conta não encontrada' }, { status: 404 });

  if (b.acao === 'observacao') {
    if (b.observacao === undefined) return Response.json({ error: 'mande "observacao" (texto; vazio apaga)' }, { status: 400 });
    const observacao = novaObservacao(conta.observacao, b.observacao, { acrescentar: verdadeiro(b.acrescentar) });
    const { error } = await supabaseAdmin.from('contas_pagar').update({ observacao, updated_at: new Date().toISOString() }).eq('id', conta.id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ ok: true, id: conta.id, favorecido: conta.favorecido, status: conta.status, observacao_anterior: conta.observacao || null, observacao });
  }

  if (b.acao === 'completar') {
    if (conta.status === 'Cancelado') return Response.json({ error: 'essa conta está cancelada' }, { status: 409 });
    const erros = [];
    const ids = lerIdsPix(b, erros);
    for (const k of ['documento', 'comprovante']) { const e = validarArquivo(pedido.arquivos[k], k); if (e) erros.push(e); }
    if (erros.length) return Response.json({ error: erros.join('; ') }, { status: 400 });
    const campos = { updated_at: new Date().toISOString() };
    if (String(b.descricao || '').trim()) campos.descricao = String(b.descricao).trim().slice(0, 300);
    if (digitos(b.favorecido_doc) && !conta.favorecido_doc) campos.favorecido_doc = digitos(b.favorecido_doc);
    if (ids.pix_e2e && !conta.pix_e2e) campos.pix_e2e = ids.pix_e2e;
    if (String(b.observacao || '').trim()) campos.observacao = novaObservacao(conta.observacao, b.observacao, { acrescentar: true });
    for (const k of ['documento', 'comprovante']) {
      if (!pedido.arquivos[k]) continue;
      try { campos[`${k}_url`] = await salvarArquivo(supabaseAdmin, `contas-pagar/${conta.id}/${k}`, pedido.arquivos[k]); }
      catch (e) { return Response.json({ error: `não consegui salvar o ${k}: ` + e.message }, { status: 500 }); }
    }
    if (Object.keys(campos).length === 1) return Response.json({ error: 'nada para completar (mande descricao, observacao, favorecido_doc, pix_e2e, documento ou comprovante)' }, { status: 400 });
    const { error } = await supabaseAdmin.from('contas_pagar').update(campos).eq('id', conta.id);
    if (error) return Response.json({ error: erroColunaPix(error.message) }, { status: 500 });
    return Response.json({ completada: true, id: conta.id, favorecido: conta.favorecido, status: conta.status, alterado: Object.keys(campos).filter(k => k !== 'updated_at') });
  }

  if (b.acao === 'categorizar') {
    const plano = await carregarPlano(supabaseAdmin);
    if (!plano) return Response.json({ error: 'plano de contas ainda não está ativo (falta rodar migration_plano_contas.sql)' }, { status: 503 });
    const rateioBruto = lerRateio(b.rateio);
    if (rateioBruto !== undefined) {
      if (rateioBruto === null) return Response.json({ error: 'rateio deve ser uma lista JSON: [{"categoria":"…","valor":"…"}]' }, { status: 400 });
      if ((await carregarRateios(supabaseAdmin, [])) === null) return Response.json({ error: 'rateio ainda não está ativo (falta rodar migration_rateio_contas.sql)' }, { status: 503 });
      const r = validarRateio(rateioBruto, totalDaConta(conta), plano, lerValor);
      if (!r.erros.length && r.itens.some(x => x.valor < 0)) r.erros.push(...validarAbatimento({ itens: r.itens, conta, ...(await carregarAntecipacoes(supabaseAdmin, plano)), plano }));
      if (r.erros.length) return Response.json({ error: 'rateio inválido', erros: r.erros }, { status: 400 });
      await salvarRateio(supabaseAdmin, conta.id, r.itens);
      return Response.json({ categorizada: true, categoria: 'rateada', rateio: r.itens.map(x => ({ categoria: nomeCategoria(plano.find(p => p.id === x.categoria_id)), valor: x.valor, descricao: x.descricao, ...(x.pessoa ? { pessoa: x.pessoa } : {}) })) });
    }
    const cat = resolverCategoria(plano, b.categoria);
    if (!cat) return Response.json({ error: `categoria "${b.categoria || ''}" não existe; use uma de: ${plano.map(nomeCategoria).join('; ')}` }, { status: 400 });
    await supabaseAdmin.from('contas_pagar').update({ categoria_id: cat.id, updated_at: new Date().toISOString() }).eq('id', conta.id);
    await supabaseAdmin.from('contas_pagar_rateio').delete().eq('conta_id', conta.id); // categoria única substitui o rateio (se houver)
    if (verdadeiro(b.recorrencia) && conta.recorrencia_id) {
      await supabaseAdmin.from('contas_recorrentes').update({ categoria_id: cat.id }).eq('id', conta.recorrencia_id);
      await supabaseAdmin.from('contas_pagar').update({ categoria_id: cat.id }).eq('recorrencia_id', conta.recorrencia_id).eq('status', 'Programado');
    }
    return Response.json({ categorizada: true, categoria: nomeCategoria(cat) });
  }

  if (b.acao === 'cancelar') {
    if (conta.status !== 'Programado') return Response.json({ error: `a conta está "${conta.status}"; só contas a pagar podem ser canceladas` }, { status: 409 });
    const obs = [conta.observacao, `cancelada pelo Teco (confirmado por ${b.confirmado_por.trim()})${b.motivo ? ': ' + String(b.motivo).trim() : ''}`].filter(Boolean).join(' — ');
    await supabaseAdmin.from('contas_pagar').update({ status: 'Cancelado', observacao: obs, updated_at: new Date().toISOString() }).eq('id', conta.id);
    return Response.json({ cancelada: true });
  }

  if (!dataValida(b.data_pagamento)) return Response.json({ error: 'data_pagamento (YYYY-MM-DD) é obrigatória' }, { status: 400 });
  if (conta.status === 'Conciliado') return Response.json({ pago: true, ja_conciliado: true, mensagem: 'Essa conta já foi paga e conciliada com o extrato.' });
  if (conta.status === 'Cancelado') return Response.json({ error: 'essa conta está cancelada' }, { status: 409 });
  const comp = pedido.arquivos.comprovante;
  const erroArq = validarArquivo(comp, 'comprovante');
  if (erroArq) return Response.json({ error: erroArq }, { status: 400 });
  const valorPago = b.valor_pago != null && b.valor_pago !== '' ? lerValor(b.valor_pago) : Number(conta.valor);
  if (!(valorPago > 0)) return Response.json({ error: 'valor_pago inválido' }, { status: 400 });

  const errosPix = [];
  const idsPix = lerIdsPix(b, errosPix);
  if (errosPix.length) return Response.json({ error: errosPix.join('; ') }, { status: 400 });
  if (idsPix.pix_e2e) {
    const c = await contaDoPix(idsPix.pix_e2e);
    if (c && c.id !== conta.id) return respDuplicado(c);
  }
  if (!verdadeiro(b.forcar)) {
    const l = (await talvezDuplicada({ valor: valorPago, data: b.data_pagamento, ignorarId: conta.id })).filter(c => c.status === 'Conciliado');
    if (l.length) return respPossivel(l);
  }
  const campos = { status: 'Pago', data_pagamento: b.data_pagamento, valor_pago: valorPago, confirmado_por: b.confirmado_por.trim(), updated_at: new Date().toISOString(), ...idsPix };
  if (String(b.observacao || '').trim()) campos.observacao = novaObservacao(conta.observacao, b.observacao, { acrescentar: true });
  if (conta.valor_estimado) Object.assign(campos, { valor: valorPago, valor_estimado: false });
  if (comp) {
    try { campos.comprovante_url = await salvarArquivo(supabaseAdmin, `contas-pagar/${conta.id}/comprovante`, comp); }
    catch (e) { return Response.json({ error: 'não consegui salvar o comprovante: ' + e.message }, { status: 500 }); }
  }
  const { error } = await supabaseAdmin.from('contas_pagar').update(campos).eq('id', conta.id).neq('status', 'Conciliado');
  if (error) return Response.json({ error: erroColunaPix(error.message) }, { status: 500 });

  // Tenta conciliar na hora (o pagamento costuma já estar no extrato)
  let conciliada = false;
  try {
    const r = await conciliarContasPagar(supabaseAdmin, { dias: 10 });
    conciliada = (r.conciliadas || []).some(x => x.conta_id === conta.id);
  } catch { /* a sincronização diária tenta de novo */ }

  // Rateio feito sobre outro valor (pagou com juros/desconto)? avisa para refazer
  let aviso;
  const rateio = (await carregarRateios(supabaseAdmin, [conta.id]))?.[conta.id];
  if (rateio?.length && Math.abs(rateio.reduce((t, r) => t + r.valor, 0) - valorPago) >= 0.01) aviso = 'o rateio dessa conta não fecha com o valor pago; refaça com acao "categorizar"';

  return Response.json({ pago: true, conciliada, favorecido: conta.favorecido, valor_pago: valorPago, data_pagamento: b.data_pagamento, comprovante: !!campos.comprovante_url, aviso });
}
