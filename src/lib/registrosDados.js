// Leitura e gravação de Registros pelo painel (sessão do usuário; quem vê e altera é decidido pelo RLS do banco).
import { supabase } from '@/lib/supabase';

const ok = ({ data, error }) => {
  if (!error) return data;
  if (error.code === '23505') throw new Error('Já existe uma política ativa com esse título.');
  if (error.code === '42501') throw new Error('Você não tem permissão para fazer essa alteração.');
  if (['42P01', 'PGRST205'].includes(error.code)) throw new Error('As tabelas de Registros ainda não foram criadas no banco (migration_registros.sql).');
  throw new Error(error.message);
};
const um = (r, msg) => { const d = ok(r); if (!d.length) throw new Error(msg); return d[0]; };
const MUDOU = 'Não foi salvo: outra pessoa alterou este registro (ou você não tem permissão). Recarregue e tente de novo.';

export const registrosApi = {
  atas: async () => ok(await supabase.from('atas').select('*').order('data_reuniao', { ascending: false }).order('created_at', { ascending: false })),
  politicas: async () => ok(await supabase.from('politicas').select('*').order('titulo')),
  versoes: async () => ok(await supabase.from('politicas_versoes').select('*').order('created_at', { ascending: false })),
  // atual: o registro como estava na tela; se mudou no banco nesse meio-tempo, não sobrescreve
  salvarAta: async (dados, atual) => (atual
    ? um(await supabase.from('atas').update(dados).eq('id', atual.id).eq('updated_at', atual.updated_at).select('*'), MUDOU)
    : um(await supabase.from('atas').insert(dados).select('*'), MUDOU)),
  excluirAta: async (id) => um(await supabase.from('atas').delete().eq('id', id).select('id'), 'Só administradores podem excluir atas.'),
  salvarPolitica: async (dados, atual) => (atual
    ? um(await supabase.from('politicas').update(dados).eq('id', atual.id).eq('updated_at', atual.updated_at).select('*'), MUDOU)
    : um(await supabase.from('politicas').insert(dados).select('*'), MUDOU)),
};
