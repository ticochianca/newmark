// POST /api/contratos/aprovar  { contrato_id, titulo?, cobranca?, alocacao?, prospeccao?, percentual_retencao? }
// Aprova um contrato lançado pelo Teco: usa o rascunho (ou os ajustes enviados pela tela), gera as
// parcelas, grava alocação e prospecção, ativa o contrato e o cliente e conclui a pendência.
// Só Administrador.
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';
import { validarCobranca, camposContrato, gerarParcelas, normalizarCobranca } from '@/lib/contratoParcelas';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function POST(request) {
  const negado = await exigirLogin(request, { admin: true });
  if (negado) return negado;

  const b = await request.json().catch(() => ({}));
  const { data: contrato, error } = await supabaseAdmin.from('contratos').select('*').eq('id', b.contrato_id).single();
  if (error || !contrato) return Response.json({ error: 'contrato não encontrado' }, { status: 404 });
  if (contrato.status !== 'Aguardando aprovação') return Response.json({ error: 'este contrato não está aguardando aprovação' }, { status: 400 });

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
  if (erros.length) return Response.json({ error: erros.join('; ') }, { status: 400 });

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
  if (eP) return Response.json({ error: 'erro ao gerar parcelas: ' + eP.message }, { status: 500 });

  const { error: eA } = await supabaseAdmin.from('contrato_atendentes').insert(
    alocacao.map(a => ({ contrato_id: contrato.id, usuario_id: a.usuario_id, percentual: Number(a.percentual), data_inicio: dataInicio })));
  if (eA) {
    await supabaseAdmin.from('parcelas').delete().eq('contrato_id', contrato.id);
    return Response.json({ error: 'erro ao gravar alocação: ' + eA.message }, { status: 500 });
  }

  const { data: { user } } = await supabaseAdmin.auth.getUser((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  const { data: perfil } = await supabaseAdmin.from('profiles').select('nome').eq('id', user.id).single();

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
    aprovado_por: perfil?.nome || 'Administrador',
  }).eq('id', contrato.id);
  if (eC) return Response.json({ error: 'parcelas geradas, mas houve erro ao ativar o contrato: ' + eC.message }, { status: 500 });

  await supabaseAdmin.from('clientes').update({ status: 'Ativo' }).eq('id', contrato.cliente_id);
  await supabaseAdmin.from('pendencias').update({
    status: 'concluida', concluida_em: new Date().toISOString(), concluida_por: perfil?.nome || 'Administrador', updated_at: new Date().toISOString(),
  }).eq('contrato_id', contrato.id).eq('status', 'aberta');

  return Response.json({ aprovado: true, parcelas_geradas: parcelas.length });
}
