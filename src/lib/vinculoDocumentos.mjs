// Regra de vínculo de NF + boleto do Banco Inter (já existentes) a uma parcela de contrato aprovado.
// Função pura (sem banco): recebe os dados já carregados e devolve conflitos ou as alterações a fazer.
// Usada pela rota /api/agente/vincular-documentos e pelos testes em tests/vinculoDocumentos.test.mjs.
//
// Entradas:
//   contrato: { id, status, arquivado, percentual_retencao, cliente: { cnpj } }
//   parcela:  { id, contrato_id, valor, data_vencimento, status, nf_numero, boleto_numero, inter_codigo_solicitacao, retencao_issqn }
//   boleto:   { id, codigo_solicitacao, seu_numero, nosso_numero, data_emissao, data_vencimento, valor_nominal, pagador_cpf_cnpj, parcela_id }
//   nfNumero: string (número da NF; no sistema a NF é identificada pelo número)
//   outrasComNF:     parcelas (de qualquer contrato) que já têm esse nf_numero      → [{ id }]
//   outrasComBoleto: parcelas que já têm esse inter_codigo_solicitacao              → [{ id }]
// Saída: { conflitos: [...], jaVinculado: bool, alteracoesParcela: {...}, alteracoesBoleto: {...} }

const digitos = (s) => String(s || '').replace(/\D/g, '');
const semZeros = (s) => String(s || '').trim().replace(/^0+/, '');
const mesmoDocumento = (a, b) => {
  const x = digitos(a), y = digitos(b);
  if (!x || !y) return false;
  return x === y || (x.length === 14 && y.length === 14 && x.slice(0, 8) === y.slice(0, 8));
};

// Valor esperado do boleto: valor da parcela menos a retenção (mesma regra da exportação para o Inter)
export function valorLiquidoParcela(parcela, contrato) {
  const ret = Number(parcela.retencao_issqn) || 0;
  return ret > 0 ? Number(parcela.valor) - ret : Number(parcela.valor) * (1 - (Number(contrato?.percentual_retencao) || 0) / 100);
}

export function avaliarVinculo({ contrato, parcela, boleto, nfNumero, outrasComNF = [], outrasComBoleto = [] }) {
  const conflitos = [];
  const nf = String(nfNumero || '').trim();

  // Existência e pertinência
  if (!contrato) return { conflitos: ['contrato não encontrado'], jaVinculado: false };
  if (!parcela) return { conflitos: ['parcela não encontrada'], jaVinculado: false };
  if (!boleto) return { conflitos: ['boleto do Inter não encontrado'], jaVinculado: false };
  if (!nf) return { conflitos: ['informe o número da NF'], jaVinculado: false };
  if (parcela.contrato_id !== contrato.id) conflitos.push('a parcela não pertence a esse contrato');
  if (contrato.status === 'Aguardando aprovação') conflitos.push('o contrato ainda está aguardando aprovação');
  if (contrato.arquivado) conflitos.push('o contrato está arquivado');

  // Mesmo cliente
  if (!mesmoDocumento(contrato.cliente?.cnpj, boleto.pagador_cpf_cnpj)) {
    conflitos.push(`o boleto foi emitido para outro CPF/CNPJ (${boleto.pagador_cpf_cnpj || 'sem documento'}), não para o cliente do contrato`);
  }
  // O "seu número" do boleto, quando numérico, é o número da NF (regra da exportação para o Inter)
  const seu = String(boleto.seu_numero || '').trim();
  if (/^\d+$/.test(seu) && semZeros(seu) !== semZeros(nf)) {
    conflitos.push(`o boleto foi emitido com a NF nº ${seu}, não nº ${nf}`);
  }

  // Valor e vencimento
  const esperado = valorLiquidoParcela(parcela, contrato);
  if (Math.abs(Number(boleto.valor_nominal) - esperado) >= 0.05 && Math.abs(Number(boleto.valor_nominal) - Number(parcela.valor)) >= 0.05) {
    conflitos.push(`valor diverge: boleto R$ ${Number(boleto.valor_nominal).toFixed(2)}, parcela R$ ${Number(parcela.valor).toFixed(2)}${esperado !== Number(parcela.valor) ? ` (líquido R$ ${esperado.toFixed(2)})` : ''}`);
  }
  if (String(boleto.data_vencimento || '').slice(0, 10) !== String(parcela.data_vencimento || '').slice(0, 10)) {
    conflitos.push(`vencimento diverge: boleto ${boleto.data_vencimento}, parcela ${parcela.data_vencimento}`);
  }

  // Documentos já usados em outra parcela
  if (boleto.parcela_id && boleto.parcela_id !== parcela.id) conflitos.push('o boleto já está vinculado a outra parcela');
  if (outrasComBoleto.some(p => p.id !== parcela.id)) conflitos.push('o boleto já está registrado em outra parcela');
  if (outrasComNF.some(p => p.id !== parcela.id)) conflitos.push(`a NF nº ${nf} já está registrada em outra parcela`);

  // Parcela já com outros documentos
  if (parcela.nf_numero && semZeros(parcela.nf_numero) !== semZeros(nf)) conflitos.push(`a parcela já tem outra NF (nº ${parcela.nf_numero})`);
  if (parcela.inter_codigo_solicitacao && parcela.inter_codigo_solicitacao !== boleto.codigo_solicitacao) conflitos.push('a parcela já está ligada a outro boleto do Inter');
  if (parcela.boleto_numero && boleto.nosso_numero && parcela.boleto_numero !== boleto.nosso_numero) conflitos.push(`a parcela já tem outro boleto (nº ${parcela.boleto_numero})`);

  if (conflitos.length) return { conflitos, jaVinculado: false };

  // Repetir o mesmo pedido não duplica nem regrava
  const jaVinculado = semZeros(parcela.nf_numero) === semZeros(nf)
    && parcela.inter_codigo_solicitacao === boleto.codigo_solicitacao
    && boleto.parcela_id === parcela.id;
  if (jaVinculado) return { conflitos: [], jaVinculado: true, alteracoesParcela: {}, alteracoesBoleto: {} };

  // Só documentos: status, data de pagamento e forma de pagamento NÃO são tocados
  const alteracoesParcela = {};
  if (!parcela.nf_numero) alteracoesParcela.nf_numero = nf;
  if (parcela.inter_codigo_solicitacao !== boleto.codigo_solicitacao) alteracoesParcela.inter_codigo_solicitacao = boleto.codigo_solicitacao;
  if (!parcela.boleto_numero && boleto.nosso_numero) {
    alteracoesParcela.boleto_numero = boleto.nosso_numero;
    if (boleto.data_emissao) alteracoesParcela.data_emissao_boleto = String(boleto.data_emissao).slice(0, 10);
  }
  const alteracoesBoleto = boleto.parcela_id === parcela.id ? {} : { parcela_id: parcela.id, metodo_vinculo: 'manual' };

  return { conflitos: [], jaVinculado: false, alteracoesParcela, alteracoesBoleto };
}
