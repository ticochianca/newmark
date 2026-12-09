// Aprovação de contratos lançados pelo Teco (status 'Aguardando aprovação').
// Usada pelo botão do painel (/api/contratos/aprovar) e pelo Teco com confirmação do Thiago
// (/api/agente/contratos-aprovacao), para os dois caminhos gerarem exatamente as mesmas parcelas.
import { validarCobranca, camposContrato, gerarParcelas, normalizarCobranca } from '@/lib/contratoParcelas';

// ajustes: { titulo?, cobranca?, alocacao?, prospeccao?, percentual_retencao? } — sobrepõem o rascunho
// Retorna { status, body } para a rota responder.
export async function aprovarContrato(supabaseAdmin, contratoId, ajustes, aprovadoPor) {
  const b = ajustes || {};
  const { data: contrato, error } = await supabaseAdmin.from('contratos').select('*').eq('id', contratoId).single();
  if (error || !contrato) return { status: 404, body: { error: 'contrato não encontrado' } };
  if (contrato.status !== 'Aguardando aprovação') return { status: 409, body: { error: 'este contrato não está aguardando aprovação (talvez já tenha sido aprovado)' } };

  // Proteção contra aprovação dupla (painel e Teco ao mesmo tempo): rascunho não pode ter parcelas
  const { count: jaTemParcelas } = await supabaseAdmin.from('parcelas').select('id', { count: 'exact', head: true }).eq('contrato_id', contrato.id);
  if (jaTemParcelas) return { status: 409, body: { error: 'este contrato já tem parcelas geradas; confira no painel antes de aprovar de novo' } };

  const r = contrato.rascunho || {};
  const cobranca = b.cobranca || r.cobranca;
  const alocacao = b.alocacao || r.alocacao || [];
  const prospeccao = b.prospeccao !== undefined ? b.prospeccao : r.prospeccao;
  const pctRet = b.percentual_retencao !== undefined ? Number(b.percentual_retencao) || 0 : Number(r.percentual_retencao) || 0;

  const erros = validarCobranca(cobranca);
  if (!alocacao.length) erros.push('informe a alocação');
  const soma = alocacao.reduce((s, a) => s + Number(a.percentual), 0);
  if (alocacao.length && Math.abs(soma - 100) > 0.01) erros.push(`a alocação soma ${soma}% (deve somar 100%)`);
  if (r.retem_iss && !(pctRet > 0)) erros.push('o cliente retém ISS: informe o percentual de retenção');
  if (erros.length) return { status: 400, body: { error: erros.join('; '), erros } };

  const norm = normalizarCobranca(cobranca);
  const campos = camposContrato(norm);
  const dataInicio = norm.data_inicio || contrato.data_inicio;
  const parcelas = gerarParcelas(norm).map(p => ({
    ...p,
    contrato_id: contrato.id,
    data_original: p.data_vencimento,
    historico_reprogramacao: [],
    status: 'Pendente',
  }));

  const { error: eP } = await supabaseAdmin.from('parcelas').insert(parcelas);
  if (eP) return { status: 500, body: { error: 'erro ao gerar parcelas: ' + eP.message } };

  const { error: eA } = await supabaseAdmin.from('contrato_atendentes').insert(
    alocacao.map(a => ({ contrato_id: contrato.id, usuario_id: a.usuario_id, percentual: Number(a.percentual), data_inicio: dataInicio })));
  if (eA) {
    await supabaseAdmin.from('parcelas').delete().eq('contrato_id', contrato.id);
    return { status: 500, body: { error: 'erro ao gravar alocação: ' + eA.message } };
  }

  const { error: eC } = await supabaseAdmin.from('contratos').update({
    titulo: (b.titulo || contrato.titulo).trim(),
    data_inicio: dataInicio,
    ...campos,
    percentual_retencao: pctRet,
    tem_prospeccao: !!prospeccao?.usuario_id,
    prospeccao_usuario_id: prospeccao?.usuario_id || null,
    prospeccao_valor: prospeccao?.valor || null,
    prospeccao_data: prospeccao?.usuario_id ? new Date().toISOString().slice(0, 10) : null,
    status: 'Em andamento',
    aprovado_em: new Date().toISOString(),
    aprovado_por: aprovadoPor,
  }).eq('id', contrato.id).eq('status', 'Aguardando aprovação');
  if (eC) return { status: 500, body: { error: 'parcelas geradas, mas houve erro ao ativar o contrato: ' + eC.message } };

  await supabaseAdmin.from('clientes').update({ status: 'Ativo' }).eq('id', contrato.cliente_id);
  await supabaseAdmin.from('pendencias').update({
    status: 'concluida', concluida_em: new Date().toISOString(), concluida_por: aprovadoPor, updated_at: new Date().toISOString(),
  }).eq('contrato_id', contrato.id).eq('status', 'aberta');

  return {
    status: 200,
    body: {
      aprovado: true,
      parcelas_geradas: parcelas.length,
      primeira_parcela: parcelas[0] ? { valor: parcelas[0].valor, vencimento: parcelas[0].data_vencimento } : null,
    },
  };
}
