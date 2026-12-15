// GET /api/agente/lembrete-diario
// O que está esperando o Thiago, para o lembrete diário do Teco: contratos aguardando aprovação e
// reembolsos/comissões de prospecção pendentes e contas a pagar (vencidas, vencendo em até 3 dias e pagas há
// mais de 5 dias sem aparecer no extrato). "nada_pendente: true" → o Teco não manda mensagem.
import { supabaseAdmin, verificarChave, nomeCliente } from '@/lib/agenteApi';

const diasDesde = (iso) => iso ? Math.max(0, Math.floor((Date.now() - new Date(String(iso).slice(0, 10) + 'T12:00:00Z').getTime()) / 86400000)) : null;

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;

  const [con, rem, pros, profs] = await Promise.all([
    supabaseAdmin.from('contratos').select('id, titulo, created_at, clientes(apelido, nome)').eq('status', 'Aguardando aprovação').order('created_at'),
    supabaseAdmin.from('reembolsos').select('id, descricao, valor, usuario_nome, created_at, documento_url').eq('status', 'Pendente').order('created_at'),
    supabaseAdmin.from('contratos').select('id, titulo, prospeccao_usuario_id, prospeccao_valor, prospeccao_data, prospeccao_status, clientes(apelido, nome)')
      .not('prospeccao_usuario_id', 'is', null).neq('status', 'Aguardando aprovação'),
    supabaseAdmin.from('profiles').select('id, nome'),
  ]);
  // Contas a pagar (se a tabela ainda não existir, o lembrete segue sem elas)
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Recife' });
  const emDias = (n) => new Date(Date.parse(hoje + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const cp = await supabaseAdmin.from('contas_pagar').select('id, favorecido, descricao, valor, valor_estimado, vencimento, status, data_pagamento, documento_url')
    .or(`and(status.eq.Programado,vencimento.lte.${emDias(3)}),and(status.eq.Pago,data_pagamento.lte.${emDias(-5)})`).order('vencimento');
  const conta = (c) => ({ id: c.id, favorecido: c.favorecido, descricao: c.descricao, valor: Number(c.valor), valor_estimado: c.valor_estimado, vencimento: c.vencimento, tem_boleto: !!c.documento_url });
  const contas = cp.error ? null : {
    vencidas: cp.data.filter(c => c.status === 'Programado' && c.vencimento < hoje).map(conta),
    vencem_ate_3_dias: cp.data.filter(c => c.status === 'Programado' && c.vencimento >= hoje).map(conta),
    pagas_sem_aparecer_no_extrato: cp.data.filter(c => c.status === 'Pago').map(c => ({ ...conta(c), data_pagamento: c.data_pagamento })),
  };
  const erro = con.error || rem.error || pros.error || profs.error;
  if (erro) return Response.json({ error: erro.message }, { status: 500 });
  const nomePorId = Object.fromEntries((profs.data || []).map(p => [p.id, p.nome]));

  const contratos = (con.data || []).map(k => ({
    contrato_id: k.id, cliente: nomeCliente(k.clientes), servico: k.titulo, dias_esperando: diasDesde(k.created_at),
  }));
  const reembolsos = [
    ...(rem.data || []).map(r => ({
      tipo: 'reembolso', id: r.id, pessoa: r.usuario_nome, descricao: r.descricao, valor: Number(r.valor),
      tem_comprovante: !!r.documento_url, dias_esperando: diasDesde(r.created_at),
    })),
    ...(pros.data || []).filter(c => (c.prospeccao_status || 'Pendente') === 'Pendente').map(c => ({
      tipo: 'comissao_prospeccao', contrato_id: c.id, pessoa: nomePorId[c.prospeccao_usuario_id] || 'Desconhecido',
      descricao: `Prospecção ${nomeCliente(c.clientes)} (${c.titulo})`, valor: Number(c.prospeccao_valor) || 0,
      dias_esperando: diasDesde(c.prospeccao_data),
    })),
  ];

  return Response.json({
    nada_pendente: !contratos.length && !reembolsos.length && !(contas && Object.values(contas).some(l => l.length)),
    contratos_aguardando_aprovacao: contratos,
    reembolsos_pendentes: reembolsos,
    total_reembolsos: reembolsos.reduce((s, r) => s + r.valor, 0),
    contas_a_pagar: contas,
  });
}
