// GET /api/agente/reembolsos[?pessoa=nome][&status=Pendente|Pago|Devolvido|Cancelado|todos]
// Reembolsos de despesas e comissões de prospecção (mesmas fontes da tela de Reembolsos).
import { supabaseAdmin, verificarChave, nomeCliente, normalizar } from '@/lib/agenteApi';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;

  const sp = new URL(request.url).searchParams;
  const pessoa = normalizar(sp.get('pessoa'));
  const status = sp.get('status') || 'Pendente';

  const [rem, pros, profs] = await Promise.all([
    supabaseAdmin.from('reembolsos').select('descricao, valor, status, usuario_nome, created_at, data_pagamento, observacao'),
    supabaseAdmin.from('contratos').select('titulo, prospeccao_usuario_id, prospeccao_valor, prospeccao_data, prospeccao_status, prospeccao_obs, clientes(apelido, nome)').not('prospeccao_usuario_id', 'is', null),
    supabaseAdmin.from('profiles').select('id, nome'),
  ]);
  const erro = rem.error || pros.error || profs.error;
  if (erro) return Response.json({ error: erro.message }, { status: 500 });

  const nomePorId = Object.fromEntries((profs.data || []).map(p => [p.id, p.nome]));

  const itens = [
    ...(rem.data || []).map(r => ({
      tipo: 'reembolso',
      pessoa: r.usuario_nome,
      descricao: r.descricao,
      valor: Number(r.valor),
      status: r.status,
      solicitado_em: r.created_at?.slice(0, 10),
      pago_em: r.data_pagamento,
      observacao: r.observacao,
    })),
    ...(pros.data || []).map(c => ({
      tipo: 'comissao_prospeccao',
      pessoa: nomePorId[c.prospeccao_usuario_id] || 'Desconhecido',
      descricao: `Prospecção ${nomeCliente(c.clientes)} (${c.titulo})`,
      valor: Number(c.prospeccao_valor) || 0,
      status: c.prospeccao_status || 'Pendente',
      solicitado_em: c.prospeccao_data,
      observacao: c.prospeccao_obs,
    })),
  ]
    .filter(i => !pessoa || normalizar(i.pessoa).includes(pessoa))
    .filter(i => status === 'todos' || i.status === status);

  const porPessoa = {};
  itens.forEach(i => { porPessoa[i.pessoa] = (porPessoa[i.pessoa] || 0) + i.valor; });

  return Response.json({
    filtro_status: status,
    quantidade: itens.length,
    total: itens.reduce((s, i) => s + i.valor, 0),
    total_por_pessoa: porPessoa,
    itens,
  });
}
