// Contas a pagar: regras puras (sem banco) de recorrência e de conciliação com as saídas do extrato do Inter.
// Usadas por src/lib/contasPagarSync.js, pelas rotas e pelos testes em tests/contasPagar.test.mjs.

export const digitos = (s) => String(s || '').replace(/\D/g, '');
const isoDia = (d) => (d ? String(d).slice(0, 10) : null);
const diasEntre = (a, b) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000);
const ultimoDia = (ano, mes0) => new Date(Date.UTC(ano, mes0 + 1, 0)).getUTCDate();
const iso = (ano, mes0, dia) => new Date(Date.UTC(ano, mes0, dia)).toISOString().slice(0, 10);

// Linha digitável (47 bancário / 48 convênio) ou código de barras (44) → código de barras de 44 dígitos
export function paraCodigoBarras(s) {
  const d = digitos(s);
  if (d.length === 44) return d;
  if (d.length === 47) return d.slice(0, 4) + d.slice(32, 33) + d.slice(33, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31);
  if (d.length === 48) return d.slice(0, 11) + d.slice(12, 23) + d.slice(24, 35) + d.slice(36, 47);
  return null;
}

// Transação de saída do extrato do Inter → formato usado na conciliação
export function normalizarSaida(t) {
  const d = t.detalhes || {};
  const pix = t.tipoTransacao === 'PIX';
  return {
    extrato_id: t.idTransacao,
    data: isoDia(t.dataTransacao || t.dataEfetivacao || t.dataInclusao),
    valor: Math.round(Number(t.valor) * 100) / 100,
    tipo: t.tipoTransacao,
    titulo: (t.titulo || '').trim(),
    favorecido: (pix ? d.nomeRecebedor : d.nomeDestinatario) || t.descricao || t.titulo || '',
    // No Pix o documento é do recebedor; em boletos/convênios o cpfCnpj é o da própria Newmark, então não serve
    doc: pix ? digitos(d.cpfCnpjRecebedor) || null : null,
    pix_chave: pix ? d.chavePixRecebedor || null : null,
    codigo_barras: paraCodigoBarras(d.codBarras) || paraCodigoBarras(d.linhaDigitavel),
    vencimento: isoDia(d.dataVencimento),
    // Pix: identificadores verificáveis (E2E do comprovante; txid da cobrança/QR) e devoluções já feitas
    e2e: pix ? String(d.endToEndId || '').trim() || null : null,
    txid: pix ? String(d.txId || '').trim() || null : null,
    devolvido: pix && Array.isArray(d.devolucoes) ? Math.round(d.devolucoes.reduce((t, x) => t + (Number(x.valorRetornado) || 0), 0) * 100) / 100 : 0,
    devolvido_em: pix && Array.isArray(d.devolucoes) && d.devolucoes.length ? isoDia(d.devolucoes[d.devolucoes.length - 1].data) : null,
    devolucao_id: pix && Array.isArray(d.devolucoes) && d.devolucoes.length ? d.devolucoes.map(x => x.rtrId || x.id).filter(Boolean).join(',') || null : null,
    // Boleto: juros e multa pagos junto
    juros: Math.round(((Number(d.juros) || 0) + (Number(d.multa) || 0)) * 100) / 100,
  };
}

// Contas de uma recorrência de `desde` (YYYY-MM-DD, normalmente hoje) até `ate`; não gera mês que já tem conta
export function gerarOcorrencias(rec, { desde, ate, existentes = [] }) {
  if (!rec.ativo) return [];
  const ja = new Set(existentes.map(v => String(v).slice(0, 7)));
  const inicio = rec.inicio > desde ? rec.inicio : desde;
  let ano = Number(inicio.slice(0, 4)), mes0 = Number(inicio.slice(5, 7)) - 1;
  const out = [];
  for (let i = 0; i < 36; i++, mes0++) {
    if (mes0 === 12) { mes0 = 0; ano++; }
    const venc = iso(ano, mes0, Math.min(rec.dia_vencimento, ultimoDia(ano, mes0)));
    if (venc > ate || (rec.fim && venc > rec.fim)) break;
    if (venc < inicio || ja.has(venc.slice(0, 7))) continue;
    out.push({
      favorecido: rec.favorecido, favorecido_doc: rec.favorecido_doc || null, descricao: rec.descricao || null,
      valor: Number(rec.valor), valor_estimado: !!rec.valor_variavel, vencimento: venc, forma: rec.forma,
      pix_chave: rec.pix_chave || null, status: 'Programado', recorrencia_id: rec.id, origem: 'recorrencia',
      ...('categoria_id' in rec ? { categoria_id: rec.categoria_id || null } : {}), // só depois de migration_plano_contas.sql
    });
  }
  return out;
}

// A saída pode ser o pagamento dessa conta? Devolve a força do indício (0 = não)
export function indicio(saida, conta) {
  if (!['Programado', 'Pago'].includes(conta.status) || conta.extrato_id) return 0;
  const cod = paraCodigoBarras(conta.codigo_barras);
  if (cod && saida.codigo_barras) return cod === saida.codigo_barras ? 3 : 0; // boleto: o código decide
  const docConta = digitos(conta.favorecido_doc);
  if (docConta && saida.doc && docConta !== saida.doc) return 0;
  const valorConta = Number(conta.status === 'Pago' && conta.valor_pago ? conta.valor_pago : conta.valor);
  if (conta.valor_estimado && conta.status !== 'Pago') return 0; // valor ainda é estimativa: não concilia sozinho
  if (Math.abs(valorConta - saida.valor) >= 0.01) return 0;
  const janelaOk = conta.status === 'Pago' && conta.data_pagamento
    ? Math.abs(diasEntre(saida.data, conta.data_pagamento)) <= 3
    : diasEntre(saida.data, conta.vencimento) >= -15 && diasEntre(saida.data, conta.vencimento) <= 10;
  if (!janelaOk) return 0;
  const mesmaChave = conta.pix_chave && saida.pix_chave && conta.pix_chave.trim().toLowerCase() === saida.pix_chave.trim().toLowerCase();
  return (docConta && docConta === saida.doc) || mesmaChave ? 2 : 1;
}

// Cruza saídas e contas. Só concilia sozinho quando a saída tem um único candidato e esse candidato só serve
// para essa saída (1 para 1); um boleto com o mesmo código de barras vence qualquer outro indício.
export function conciliar({ saidas, contas }) {
  const candidatos = new Map(); // extrato_id → [{ conta, forca }]
  for (const s of saidas) {
    const cs = contas.map(c => ({ conta: c, forca: indicio(s, c) })).filter(x => x.forca > 0);
    const max = Math.max(0, ...cs.map(x => x.forca));
    candidatos.set(s.extrato_id, max === 3 ? cs.filter(x => x.forca === 3) : cs);
  }
  const usosConta = new Map();
  for (const cs of candidatos.values()) for (const { conta } of cs) usosConta.set(conta.id, (usosConta.get(conta.id) || 0) + 1);

  const automaticos = [], ambiguos = [], sem_programacao = [];
  for (const s of saidas) {
    const cs = candidatos.get(s.extrato_id);
    if (!cs.length) sem_programacao.push(s);
    else if (cs.length === 1 && usosConta.get(cs[0].conta.id) === 1) automaticos.push({ saida: s, conta: cs[0].conta });
    else ambiguos.push({ saida: s, candidatos: cs.map(x => x.conta) });
  }
  return { automaticos, ambiguos, sem_programacao };
}

// Alterações na conta ao conciliar com a saída
export function alteracoesConciliacao(conta, saida, metodo) {
  return {
    status: 'Conciliado',
    extrato_id: saida.extrato_id,
    extrato_data: saida.data,
    extrato_descricao: [saida.titulo, saida.favorecido].filter(Boolean).join(' — ').slice(0, 300),
    data_pagamento: conta.data_pagamento || saida.data,
    valor_pago: conta.valor_pago || saida.valor,
    conciliado_em: new Date().toISOString(),
    metodo_conciliacao: metodo,
    updated_at: new Date().toISOString(),
  };
}

const normalizarNome = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\b(ltda|me|eireli|s\/?a|epp)\b/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// Nomes do mesmo favorecido: todas as palavras do nome mais curto aparecem no mais longo (ordem não importa)
export function mesmoNome(a, b) {
  const pa = normalizarNome(a).split(' ').filter(Boolean), pb = normalizarNome(b).split(' ').filter(Boolean);
  if (!pa.length || !pb.length) return false;
  const [curto, longo] = pa.length <= pb.length ? [pa, new Set(pb)] : [pb, new Set(pa)];
  return curto.every(w => longo.has(w));
}

// Guia/boleto com o valor real de uma conta cujo valor ainda é estimativa (ex.: DAS da recorrente)?
// Procura conta a pagar estimada do mesmo favorecido (CNPJ igual ou nome parecido) com vencimento até 20 dias
// de distância. Devolve a conta só se houver uma única mais próxima; senão null.
export function acharEstimativa(contas, { favorecido, favorecido_doc, vencimento }) {
  const doc = digitos(favorecido_doc);
  const cands = contas
    .filter(c => c.status === 'Programado' && c.valor_estimado && !c.extrato_id)
    .filter(c => {
      const docC = digitos(c.favorecido_doc);
      if (doc && docC) return doc === docC;
      return mesmoNome(c.favorecido, favorecido);
    })
    .map(c => ({ c, dist: Math.abs(diasEntre(c.vencimento, vencimento)) }))
    .filter(x => x.dist <= 20)
    .sort((a, b) => a.dist - b.dist);
  if (!cands.length || (cands[1] && cands[1].dist === cands[0].dist)) return null;
  return cands[0].c;
}

// Observação da conta: substitui (texto vazio apaga) ou, com acrescentar, junta ao fim do que já existe (sem repetir)
// Data (YYYY-MM-DD, UTC) embutida no endToEndId do Pix: E + ISPB(8) + yyyyMMddHHmm + sequencial
export function dataDoE2e(e2e) {
  const m = /^[ED]\d{8}(\d{4})(\d{2})(\d{2})/.exec(String(e2e || '').trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

// Pagamento que já parece lançado: conta paga ou conciliada, com o mesmo valor (centavo a centavo) e data de
// pagamento/extrato/vencimento a até 10 dias de "data". Pega o caso de a mesma saída ter sido cadastrada com outro
// nome (ex.: "Cef Matriz" no Extrato e "Caixa Econômica Federal" pelo Teco).
export function possiveisDuplicadas(contas, { valor, data, ignorarId = null }) {
  const perto = (d) => d && Math.abs(Date.parse(String(d).slice(0, 10)) - Date.parse(data)) <= 10 * 86400000;
  return contas.filter(c => c.id !== ignorarId && ['Pago', 'Conciliado'].includes(c.status)
    && Math.abs(Number(c.valor_pago ?? c.valor) - Number(valor)) < 0.005
    && [c.extrato_data, c.data_pagamento, c.vencimento].some(perto));
}

export const OBS_MAX = 2000;
export function novaObservacao(atual, texto, { acrescentar = false } = {}) {
  const t = String(texto ?? '').trim();
  if (!acrescentar) return t ? t.slice(0, OBS_MAX) : null;
  if (!t) return atual || null;
  if (atual && atual.includes(t)) return atual; // pedido repetido não duplica
  return [atual, t].filter(Boolean).join(' — ').slice(0, OBS_MAX);
}

// ---- Plano de contas ----

// Categoria pelo id ou pelo nome ("Contabilidade", "Administrativo > Contabilidade"); null se não achar ou se for ambígua
export function resolverCategoria(plano, valor) {
  const v = String(valor ?? '').trim();
  if (!v) return null;
  const porId = plano.find(c => c.id === v);
  if (porId) return porId;
  const n = normalizarNome(v.replace(/[>/›]/g, ' '));
  const exatas = plano.filter(c => normalizarNome(c.nome) === n || normalizarNome(`${c.grupo} ${c.nome}`) === n);
  if (exatas.length === 1) return exatas[0];
  const parciais = plano.filter(c => normalizarNome(`${c.grupo} ${c.nome}`).includes(n));
  return parciais.length === 1 ? parciais[0] : null;
}

// Sugere a categoria pelo histórico do favorecido: a mais usada nas contas dele (empate → a mais recente)
export function sugerirCategoria(historico, { favorecido, favorecido_doc }) {
  const doc = digitos(favorecido_doc);
  const cont = new Map();
  for (const c of historico) {
    if (!c.categoria_id) continue;
    const docC = digitos(c.favorecido_doc);
    const mesmo = doc && docC ? doc === docC : mesmoNome(c.favorecido, favorecido);
    if (!mesmo) continue;
    const atual = cont.get(c.categoria_id) || { n: 0, ultima: '' };
    const quando = String(c.vencimento || c.created_at || '');
    cont.set(c.categoria_id, { n: atual.n + 1, ultima: quando > atual.ultima ? quando : atual.ultima });
  }
  let melhor = null;
  for (const [id, x] of cont) if (!melhor || x.n > melhor.n || (x.n === melhor.n && x.ultima > melhor.ultima)) melhor = { id, ...x };
  return melhor ? melhor.id : null;
}

// ---- Rateio (uma conta dividida em várias categorias) ----

// Total que o rateio precisa fechar: o valor pago, se já foi paga; senão o valor da conta
export const totalDaConta = (c) => Number(['Pago', 'Conciliado'].includes(c.status) && c.valor_pago ? c.valor_pago : c.valor);

// itens: [{ categoria (nome ou id) | categoria_id, valor ("1.234,56" ou número), descricao? }]
// Cada linha fica separada, mesmo com a categoria repetida (ex.: duas despesas na mesma categoria com observações
// diferentes). Devolve { itens: [{categoria_id, valor, descricao}], erros }
export function validarRateio(itens, total, plano, lerValor = Number) {
  const erros = [];
  if (!Array.isArray(itens) || itens.length < 2) return { itens: [], erros: ['rateio precisa de pelo menos 2 linhas'] };
  const out = [];
  itens.forEach((it, i) => {
    const cat = resolverCategoria(plano, it.categoria_id || it.categoria);
    const valor = Math.round(lerValor(it.valor) * 100) / 100;
    // negativo só para abater antecipação de resultado (o saldo da pessoa é conferido em validarAbatimento)
    const valido = valor > 0 || (valor < 0 && ehAntecipacao(cat));
    if (!cat) erros.push(`item ${i + 1}: categoria "${it.categoria ?? it.categoria_id ?? ''}" não existe no plano de contas`);
    else if (valor < 0 && !valido) erros.push(`item ${i + 1}: valor negativo só em Antecipação de Resultado (abatimento)`);
    else if (!valido) erros.push(`item ${i + 1}: valor inválido`);
    if (!cat || !valido) return;
    const pessoa = String(it.pessoa || '').trim();
    out.push({ categoria_id: cat.id, valor, descricao: String(it.descricao || '').trim() || null, ...(pessoa ? { pessoa } : {}) });
  });
  if (!erros.length) {
    const soma = Math.round(out.reduce((s, x) => s + x.valor, 0) * 100) / 100;
    if (Math.abs(soma - Number(total)) >= 0.01) erros.push(`a soma do rateio (${soma.toFixed(2)}) precisa fechar o total da conta (${Number(total).toFixed(2)})`);
  }
  return { itens: erros.length ? [] : out, erros };
}

// ---- Antecipação de resultado: saldo por pessoa e abatimento ----
// A antecipação (Pessoal > Antecipação de Resultado) é devolvida abatendo da distribuição de lucros ou do variável:
// uma linha negativa no rateio da conta da pessoa. O abatimento não pode passar do saldo dela (antecipado − já abatido).
export const ehAntecipacao = (cat) => !!cat && cat.grupo === 'Pessoal' && /^antecipa[cç][aã]o de resultado$/i.test(cat.nome || '');
// Mesma pessoa = mesmo primeiro nome (os favorecidos variam: "Renata Domingos De Lira" / "Renata Domingos De Lira Chianca")
export const chavePessoa = (nome) => String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().split(/\s+/)[0].toLowerCase();

// contas: [{ id, favorecido, status, valor, valor_pago, categoria_id }]; rateios: [{ conta_id, categoria_id, valor, pessoa? }]
// → saldo (antecipado − abatido) da pessoa, sem contar a conta `exceto` (a que está sendo editada)
export function saldoAntecipacao({ contas = [], rateios = [], plano = [], pessoa, exceto = null }) {
  const ids = new Set(plano.filter(ehAntecipacao).map(c => c.id));
  const chave = chavePessoa(pessoa);
  const porId = Object.fromEntries(contas.map(c => [c.id, c]));
  const comRateio = new Set(rateios.map(r => r.conta_id));
  let saldo = 0;
  for (const r of rateios) {
    const c = porId[r.conta_id];
    if (!ids.has(r.categoria_id) || !c || c.status === 'Cancelado' || c.id === exceto) continue;
    if (chavePessoa(r.pessoa || c.favorecido) === chave) saldo += Number(r.valor);
  }
  for (const c of contas) {
    if (!ids.has(c.categoria_id) || comRateio.has(c.id) || c.status === 'Cancelado' || c.id === exceto) continue;
    if (chavePessoa(c.favorecido) === chave) saldo += Number(c.valor_pago ?? c.valor);
  }
  return Math.round(saldo * 100) / 100;
}

// itens: rateio já validado ({ categoria_id, valor, pessoa? }); conta: { id, favorecido } → erros (lista vazia = ok)
export function validarAbatimento({ itens, conta, contas, rateios, plano, fmt = (v) => v.toFixed(2) }) {
  const ids = new Set(plano.filter(ehAntecipacao).map(c => c.id));
  const abatido = {};
  for (const it of itens) {
    if (!ids.has(it.categoria_id) || !(it.valor < 0)) continue;
    const quem = it.pessoa || conta.favorecido;
    const k = chavePessoa(quem);
    abatido[k] = { quem, valor: (abatido[k]?.valor || 0) - it.valor };
  }
  const erros = [];
  for (const { quem, valor } of Object.values(abatido)) {
    // o que a própria conta antecipa para a pessoa (linha positiva) também conta no saldo
    const daConta = itens.filter(it => ids.has(it.categoria_id) && it.valor > 0 && chavePessoa(it.pessoa || conta.favorecido) === chavePessoa(quem)).reduce((t, it) => t + it.valor, 0);
    const saldo = Math.round((saldoAntecipacao({ contas, rateios, plano, pessoa: quem, exceto: conta.id }) + daConta) * 100) / 100;
    if (valor > saldo + 0.005) erros.push(`abatimento de ${fmt(valor)} maior que o saldo de antecipação de ${quem.split(' ')[0]} (${fmt(Math.max(0, saldo))})`);
  }
  return erros;
}

// Busca o que precisa para o saldo de antecipação (cliente Supabase do navegador ou de serviço)
export async function carregarAntecipacoes(sb, plano) {
  const ids = plano.filter(ehAntecipacao).map(c => c.id);
  if (!ids.length) return { contas: [], rateios: [] };
  const [{ data: rats }, { data: diretas }] = await Promise.all([
    sb.from('contas_pagar_rateio').select('*').in('categoria_id', ids),
    sb.from('contas_pagar').select('id, favorecido, status, valor, valor_pago, categoria_id').in('categoria_id', ids),
  ]);
  const idsContas = [...new Set((rats || []).map(r => r.conta_id))];
  const { data: dasLinhas } = idsContas.length ? await sb.from('contas_pagar').select('id, favorecido, status, valor, valor_pago, categoria_id').in('id', idsContas) : { data: [] };
  const contas = [...(diretas || []), ...(dasLinhas || []).filter(c => !(diretas || []).some(d => d.id === c.id))];
  return { contas, rateios: rats || [] };
}
