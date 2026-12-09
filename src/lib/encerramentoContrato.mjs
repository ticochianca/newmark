// Regra de encerramento de contrato (cliente encerrou): quais parcelas saem e como o contrato fica.
// Função pura (sem banco), usada por /api/agente/encerrar-contrato e pelos testes em tests/encerramentoContrato.test.mjs.
//
// Entradas:
//   contrato: { id, status, arquivado, previsao_conclusao }
//   parcelas: todas as parcelas do contrato [{ id, data_vencimento, valor, status, nf_numero, boleto_numero, inter_codigo_solicitacao }]
//   ultimaParcela: vencimento (YYYY-MM-DD) da última parcela que ainda será cobrada, ou 'nenhuma'
//   dataFim: data (YYYY-MM-DD) em que o serviço termina
//   motivo, registro: textos para a observação de término
// Saída: { conflitos, remover: [parcela], manter: [parcela em aberto], arquivar: bool, alteracoesContrato }
//
// Nunca remove parcela paga, com NF, com boleto ou congelada: se uma delas estiver depois da última parcela
// informada, devolve conflito e nada é alterado.

const FECHADAS = ['Paga', 'Cancelada', 'Congelada'];
const REMOVIVEIS = ['Pendente', 'Reprogramada'];
const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
const br = (iso) => iso.split('-').reverse().join('/');

export function temDocumento(p) {
  return !!(p.nf_numero || p.boleto_numero || p.inter_codigo_solicitacao);
}

export function avaliarEncerramento({ contrato, parcelas = [], ultimaParcela, dataFim, motivo, registro }) {
  if (!contrato) return { conflitos: ['contrato não encontrado'] };
  const conflitos = [];
  if (contrato.status === 'Aguardando aprovação') conflitos.push('o contrato ainda está aguardando aprovação (para desistir, recuse no painel)');
  if (contrato.arquivado) conflitos.push('o contrato já está arquivado');
  if (!dataValida(dataFim)) conflitos.push('informe data_fim (YYYY-MM-DD): quando o serviço termina');
  const nenhuma = ultimaParcela === 'nenhuma';
  if (!nenhuma && !dataValida(ultimaParcela)) conflitos.push('informe ultima_parcela (YYYY-MM-DD, vencimento da última parcela a cobrar) ou "nenhuma"');
  if (conflitos.length) return { conflitos };

  const ordenadas = [...parcelas].sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento));
  if (!nenhuma && !ordenadas.some(p => p.data_vencimento === ultimaParcela)) {
    conflitos.push(`não existe parcela com vencimento em ${br(ultimaParcela)} nesse contrato`);
    return { conflitos };
  }

  const depois = ordenadas.filter(p => nenhuma || p.data_vencimento > ultimaParcela);
  const remover = [];
  for (const p of depois) {
    if (p.status === 'Paga') {
      if (!nenhuma) conflitos.push(`a parcela de ${br(p.data_vencimento)} já está paga`); // com "nenhuma", as pagas ficam como estão
    }
    else if (p.status === 'Cancelada' || p.status === 'Congelada') continue; // já fechadas, ficam como estão
    else if (temDocumento(p)) conflitos.push(`a parcela de ${br(p.data_vencimento)} já tem NF ou boleto (${p.nf_numero ? 'NF nº ' + p.nf_numero : 'boleto'})`);
    else if (!REMOVIVEIS.includes(p.status)) conflitos.push(`a parcela de ${br(p.data_vencimento)} está como "${p.status}"`);
    else remover.push(p);
  }
  if (conflitos.length) return { conflitos };

  const idsRemover = new Set(remover.map(p => p.id));
  const manter = ordenadas.filter(p => !idsRemover.has(p.id) && !FECHADAS.includes(p.status));
  const arquivar = manter.length === 0;
  const obs = [motivo && String(motivo).trim(), registro].filter(Boolean).join(' — ') || null;

  // Sem nada a receber: contrato finalizado e arquivado. Com parcelas ainda a receber: fica ativo com a
  // previsão de conclusão (mesmo campo do painel) até essas parcelas serem pagas; depois arquiva no painel.
  const ultimaMantida = manter.length ? manter[manter.length - 1].data_vencimento : null;
  const alteracoesContrato = arquivar
    ? { status: 'Finalizado', data_fim: dataFim, obs_termino: obs, arquivado: true }
    : { previsao_conclusao: ultimaMantida > dataFim ? ultimaMantida : dataFim, obs_termino: obs };

  return { conflitos: [], remover, manter, arquivar, alteracoesContrato };
}
