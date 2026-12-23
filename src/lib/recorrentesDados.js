// Carrega o mapa das recorrentes no servidor (Teco, lembrete diário). Mesmas regras da tela (recorrentesMapa.mjs).
import { montarMapa, listarMeses, somaMes } from '@/lib/recorrentesMapa.mjs';
import { hojeBrasil } from '@/lib/saldo.mjs';

async function tudo(consulta) {
  const out = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await consulta().range(de, de + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

// de: 'YYYY-MM' (padrão: 2 meses atrás), meses: quantos (padrão 6, máx. 24)
export async function carregarMapa(sb, { de, meses: n = 6, hoje = hojeBrasil() } = {}) {
  const inicio = /^\d{4}-\d{2}$/.test(de || '') ? de : somaMes(hoje.slice(0, 7), -2);
  const meses = listarMeses(inicio, Math.min(24, Math.max(1, Number(n) || 6)));
  const [recorrentes, contas, rats, plano, grupos] = await Promise.all([
    tudo(() => sb.from('contas_recorrentes').select('*').order('id')),
    // pagas perto da janela (para achar pagamentos de meses antigos) + todas as da recorrência (inclusive canceladas)
    tudo(() => sb.from('contas_pagar').select('*').gte('vencimento', `${somaMes(meses[0], -2)}-01`).lt('vencimento', `${somaMes(meses[meses.length - 1], 3)}-01`).order('id')),
    tudo(() => sb.from('contas_pagar_rateio').select('conta_id, categoria_id, valor').order('conta_id')),
    tudo(() => sb.from('plano_contas').select('*').order('ordem')),
    tudo(() => sb.from('plano_grupos').select('nome, ordem').order('ordem')),
  ]);
  const rateios = {};
  rats.forEach(r => (rateios[r.conta_id] ||= []).push(r));
  const mapa = montarMapa({ recorrentes, contas, rateios, plano, ordemGrupos: grupos.map(g => g.nome), meses, hoje });
  return { mapa, recorrentes, contas, rateios, plano, hoje };
}

export const linhasDoMapa = (mapa) => mapa.blocos.flatMap(b => b.subs.flatMap(s => s.linhas.map(l => ({ ...l, grupo: b.nome, sub: s.nome }))));
