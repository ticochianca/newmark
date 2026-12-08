// Geração das parcelas de um contrato — mesmas regras do formulário de novo contrato
// (handleSaveContrato em ContratosModule). Função pura: usada pela aprovação de contratos lançados
// pelo Teco (servidor) e pela prévia na tela de aprovação (navegador).
//
// cobranca (data_inicio = quando o serviço começou / vai começar):
//   { modalidade: 'partido_fixo', valor_mensal, data_inicio, primeiro_vencimento, dia_vencimento }
//   { modalidade: 'projeto_fechado', tipo_cobranca: 'mensal', valor_total, num_parcelas, data_inicio, primeiro_vencimento, dia_vencimento }
//   Com primeiro_vencimento, a 1ª parcela vence nessa data e as seguintes no dia_vencimento dos meses
//   seguintes; "cobra no mesmo mês" é deduzido (1º boleto no mesmo mês do início). Sem primeiro_vencimento,
//   vale a regra antiga do formulário (cobranca_mesmo_mes + dia_vencimento a partir do início).
//   { modalidade: 'projeto_fechado', tipo_cobranca: 'etapas', valor_total, etapas: [{ valor, data_vencimento }] }
//   Atalho "1 + X" (entrada + X parcelas mensais iguais), convertido em etapas:
//   { modalidade: 'projeto_fechado', tipo_cobranca: 'entrada_mais_parcelas', valor_total,
//     entrada: { valor, data_vencimento }, num_parcelas, primeiro_vencimento, dia_vencimento }

const isoData = (ano, mesZeroBased, dia) => {
  // Mesmo comportamento do formulário: dia inexistente no mês cai no último dia do mês
  const ultimo = new Date(Date.UTC(ano, mesZeroBased + 1, 0)).getUTCDate();
  const d = new Date(Date.UTC(ano, mesZeroBased, Math.min(dia, ultimo)));
  return d.toISOString().slice(0, 10);
};

const somaMeses = (anoMes, n) => {
  const total = anoMes.ano * 12 + (anoMes.mes0 + n);
  return { ano: Math.floor(total / 12), mes0: ((total % 12) + 12) % 12 };
};

// Converte "1 + X" em etapas explícitas
export function normalizarCobranca(cobranca) {
  if (cobranca?.modalidade !== 'projeto_fechado' || cobranca.tipo_cobranca !== 'entrada_mais_parcelas') return cobranca;
  const total = Number(cobranca.valor_total);
  const entrada = Number(cobranca.entrada?.valor) || 0;
  const qtd = parseInt(cobranca.num_parcelas, 10) || 0;
  const valorParcela = qtd > 0 ? Math.round(((total - entrada) / qtd) * 100) / 100 : 0;
  const etapas = [];
  if (entrada > 0) etapas.push({ valor: entrada, data_vencimento: cobranca.entrada.data_vencimento, descricao: 'Entrada' });
  const [a, m] = cobranca.primeiro_vencimento.split('-').map(Number);
  const dia = parseInt(cobranca.dia_vencimento, 10) || Number(cobranca.primeiro_vencimento.slice(8, 10));
  for (let i = 0; i < qtd; i++) {
    const { ano, mes0 } = somaMeses({ ano: a, mes0: m - 1 }, i);
    // Última parcela absorve o arredondamento para a soma bater com o total
    const valor = i === qtd - 1 ? Math.round((total - entrada - valorParcela * (qtd - 1)) * 100) / 100 : valorParcela;
    etapas.push({ valor, data_vencimento: isoData(ano, mes0, dia), descricao: `Parcela ${i + 1}/${qtd}` });
  }
  return { modalidade: 'projeto_fechado', tipo_cobranca: 'etapas', valor_total: total, etapas };
}

// Valida e devolve uma lista de erros (vazia = ok)
export function validarCobranca(cobrancaOriginal) {
  const c = normalizarCobranca(cobrancaOriginal);
  const erros = [];
  const data = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  if (!c?.modalidade) return ['informe a modalidade (partido_fixo ou projeto_fechado)'];
  if (c.modalidade === 'partido_fixo') {
    if (!(Number(c.valor_mensal) > 0)) erros.push('valor_mensal inválido');
    if (!data(c.data_inicio)) erros.push('data_inicio (YYYY-MM-DD) obrigatória');
    if (c.primeiro_vencimento && !data(c.primeiro_vencimento)) erros.push('primeiro_vencimento deve ser YYYY-MM-DD');
    if (c.primeiro_vencimento && c.primeiro_vencimento < c.data_inicio) erros.push('o primeiro boleto não pode vencer antes do início do serviço');
    if (!(parseInt(c.dia_vencimento, 10) >= 1 && parseInt(c.dia_vencimento, 10) <= 31)) erros.push('dia_vencimento (1–31) obrigatório');
  } else if (c.modalidade === 'projeto_fechado') {
    if (!(Number(c.valor_total) > 0)) erros.push('valor_total inválido');
    if (c.tipo_cobranca === 'mensal') {
      if (!(parseInt(c.num_parcelas, 10) >= 1)) erros.push('num_parcelas obrigatório');
      if (!data(c.data_inicio)) erros.push('data_inicio (YYYY-MM-DD) obrigatória');
      if (c.primeiro_vencimento && !data(c.primeiro_vencimento)) erros.push('primeiro_vencimento deve ser YYYY-MM-DD');
      if (!(parseInt(c.dia_vencimento, 10) >= 1 && parseInt(c.dia_vencimento, 10) <= 31)) erros.push('dia_vencimento (1–31) obrigatório');
    } else if (c.tipo_cobranca === 'etapas') {
      if (!c.etapas?.length) erros.push('informe as etapas');
      (c.etapas || []).forEach((e, i) => {
        if (!(Number(e.valor) > 0) || !data(e.data_vencimento)) erros.push(`etapa ${i + 1}: valor e data_vencimento obrigatórios`);
      });
      const soma = (c.etapas || []).reduce((s, e) => s + (Number(e.valor) || 0), 0);
      if (Math.abs(soma - Number(c.valor_total)) >= 0.05) erros.push(`a soma das etapas (${soma.toFixed(2)}) deve ser igual ao valor_total`);
    } else erros.push('tipo_cobranca deve ser mensal, etapas ou entrada_mais_parcelas');
  } else erros.push('modalidade deve ser partido_fixo ou projeto_fechado');
  return erros;
}

// "Cobra no mesmo mês": 1º boleto no mesmo mês em que o serviço começou (senão, mês seguinte)
export function cobraNoMesmoMes(c) {
  if (c?.primeiro_vencimento && c?.data_inicio) return c.primeiro_vencimento.slice(0, 7) === c.data_inicio.slice(0, 7);
  return c?.modalidade === 'partido_fixo' ? !!c.cobranca_mesmo_mes : false;
}

// Campos do contrato que dependem da cobrança
export function camposContrato(cobrancaOriginal) {
  const c = normalizarCobranca(cobrancaOriginal);
  const fixo = c.modalidade === 'partido_fixo';
  return {
    valor_total: Number(fixo ? c.valor_mensal : c.valor_total),
    tipo_cobranca: fixo ? 'partido_fixo' : c.tipo_cobranca,
    cobranca_mesmo_mes: cobraNoMesmoMes(c),
  };
}

// Lista de parcelas (sem contrato_id) na mesma lógica do formulário
export function gerarParcelas(cobrancaOriginal, hoje = new Date()) {
  const c = normalizarCobranca(cobrancaOriginal);
  const parcelas = [];

  if (c.modalidade === 'projeto_fechado' && c.tipo_cobranca === 'etapas') {
    c.etapas.forEach((e, idx) => parcelas.push({ numero: idx + 1, tipo: 'Etapa', valor: Number(e.valor), data_vencimento: e.data_vencimento }));
    return parcelas;
  }

  const fixo = c.modalidade === 'partido_fixo';
  let qtd;
  if (fixo) {
    const [ai, mi] = c.data_inicio.split('-').map(Number);
    const mesesAteHoje = (hoje.getUTCFullYear() - ai) * 12 + (hoje.getUTCMonth() - (mi - 1));
    qtd = mesesAteHoje > 0 ? mesesAteHoje + 24 : 24;
  } else qtd = parseInt(c.num_parcelas, 10) || 1;

  const valor = fixo ? Number(c.valor_mensal) : Number(c.valor_total) / qtd;

  if (c.primeiro_vencimento) {
    // 1ª parcela na data informada; as seguintes no dia_vencimento dos meses seguintes
    const [a1, m1] = c.primeiro_vencimento.split('-').map(Number);
    const diaSeg = parseInt(c.dia_vencimento, 10) || Number(c.primeiro_vencimento.slice(8, 10));
    if (fixo) {
      const mesesAteHoje = (hoje.getUTCFullYear() - a1) * 12 + (hoje.getUTCMonth() - (m1 - 1));
      qtd = mesesAteHoje > 0 ? mesesAteHoje + 24 : 24;
    }
    for (let i = 0; i < qtd; i++) {
      const alvo = somaMeses({ ano: a1, mes0: m1 - 1 }, i);
      parcelas.push({ numero: i + 1, tipo: 'Mensal', valor, data_vencimento: i === 0 ? c.primeiro_vencimento : isoData(alvo.ano, alvo.mes0, diaSeg) });
    }
    return parcelas;
  }

  const [ano, mes] = c.data_inicio.split('-').map(Number);
  const dia = parseInt(c.dia_vencimento, 10);
  const offset = fixo && c.cobranca_mesmo_mes ? -1 : 0;
  for (let i = 1; i <= qtd; i++) {
    const alvo = somaMeses({ ano, mes0: mes - 1 }, i + offset);
    parcelas.push({ numero: i, tipo: 'Mensal', valor, data_vencimento: isoData(alvo.ano, alvo.mes0, dia) });
  }
  return parcelas;
}
