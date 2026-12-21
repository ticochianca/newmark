// Leitura das comissões de prospecção no servidor (service role), nas duas origens, já no formato único de
// src/lib/prospeccao.mjs. Se migration_prospeccao_regras.sql ainda não rodou, segue só com a comissão do contrato.
import { comissoesUnificadas } from '@/lib/prospeccao.mjs';

export async function carregarComissoes(sb, { nomePorId, somentePendentes = false, ignorarAguardandoAprovacao = false } = {}) {
  let qc = sb.from('contratos').select('id, titulo, status, created_at, prospeccao_usuario_id, prospeccao_valor, prospeccao_data, prospeccao_status, prospeccao_obs, clientes(apelido, nome)')
    .not('prospeccao_usuario_id', 'is', null);
  if (ignorarAguardandoAprovacao) qc = qc.neq('status', 'Aguardando aprovação');
  let qg = sb.from('prospeccao_comissoes').select('*, contratos(titulo, clientes(apelido, nome))');
  if (somentePendentes) qg = qg.eq('status', 'Pendente');
  const [k, g, p] = await Promise.all([qc, qg, nomePorId ? null : sb.from('profiles').select('id, nome')]);
  if (k.error) throw new Error(k.error.message);
  if (p?.error) throw new Error(p.error.message);
  const nomes = nomePorId || Object.fromEntries((p?.data || []).map(x => [x.id, x.nome]));
  const lista = comissoesUnificadas({ contratos: k.data || [], geradas: g.error ? [] : (g.data || []), nomePorId: nomes });
  return somentePendentes ? lista.filter(c => c.status === 'Pendente') : lista;
}
