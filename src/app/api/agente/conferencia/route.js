// GET /api/agente/conferencia
// Pendências de cadastro: o que está faltando ou inconsistente no painel.
import { supabaseAdmin, verificarChave, hojeISO, alocacoesAtivas, nomeCliente } from '@/lib/agenteApi';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;

  const hoje = hojeISO();
  const [cli, con] = await Promise.all([
    supabaseAdmin.from('clientes').select('id, apelido, nome, cnpj, email_cobranca, telefone, status'),
    supabaseAdmin.from('contratos').select('id, cliente_id, titulo, congelado, arquivado, contrato_atendentes(percentual, data_inicio, data_fim), parcelas(data_vencimento, status)'),
  ]);
  if (cli.error || con.error) return Response.json({ error: (cli.error || con.error).message }, { status: 500 });

  const ativos = (con.data || []).filter(k => !k.arquivado);
  const nomePorId = Object.fromEntries((cli.data || []).map(c => [c.id, nomeCliente(c)]));
  const clientesComContrato = new Set(ativos.map(k => k.cliente_id));

  const pendencias = {
    contratos_sem_alocacao_hoje: ativos.filter(k => !k.congelado && alocacoesAtivas(k.contrato_atendentes, hoje).length === 0)
      .map(k => ({ cliente: nomePorId[k.cliente_id], servico: k.titulo })),
    contratos_com_alocacao_diferente_de_100: ativos.filter(k => !k.congelado).map(k => {
      const soma = alocacoesAtivas(k.contrato_atendentes, hoje).reduce((s, a) => s + Number(a.percentual), 0);
      return { cliente: nomePorId[k.cliente_id], servico: k.titulo, soma_percentual: soma };
    }).filter(x => x.soma_percentual > 0 && Math.abs(x.soma_percentual - 100) > 0.01),
    contratos_ativos_sem_parcelas_futuras: ativos.filter(k => !k.congelado && !(k.parcelas || []).some(p => p.data_vencimento >= hoje))
      .map(k => ({ cliente: nomePorId[k.cliente_id], servico: k.titulo })),
    clientes_sem_email_cobranca: (cli.data || []).filter(c => clientesComContrato.has(c.id) && !c.email_cobranca).map(nomeCliente),
    clientes_sem_cnpj: (cli.data || []).filter(c => clientesComContrato.has(c.id) && !(c.cnpj || '').replace(/\D/g, '')).map(nomeCliente),
  };

  return Response.json({
    hoje,
    total_pendencias: Object.values(pendencias).reduce((s, l) => s + l.length, 0),
    pendencias,
  });
}
