// Quem está pedindo algo ao Teco e se essa informação pode ser compartilhada com a pessoa (tela Usuários → Pelo Teco).
import { supabaseAdmin, resolverPessoa } from '@/lib/agenteApi';
import { AREAS_TECO, ehAdmin, nivelTeco, liberadoNoGrupo, atende } from '@/lib/permissoes.mjs';

const negar = (msg, status) => ({ negado: Response.json({ error: msg, acesso_negado: status === 403 }, { status }) });

// nome → { pessoa, id, admin, nivel, grupo } ou { negado: Response }. area 'admin' = só administrador.
// grupo: pergunta feita num grupo do WhatsApp; só vai o que toda a equipe pode receber, e ninguém é administrador ali.
export async function acessoTeco(nome, area, { campo = 'para', minimo = 'ver_proprio', grupo = null } = {}) {
  if (!String(nome || '').trim()) {
    return negar(`informe ${campo}=<nome de quem pediu a informação>. Use o nome de quem realmente mandou a mensagem; numa tarefa automática cujo resultado vai para o Thiago, use Thiago.`, 400);
  }
  const { data, error } = await supabaseAdmin.from('profiles').select('id, nome, perfil, ativo, permissoes');
  if (error) return negar(error.message, 500);
  const p = resolverPessoa(data, nome);
  if (!p) return negar(`"${nome}" não foi reconhecido como uma única pessoa ativa da Newmark. As informações do painel são só para a Newmark; se for alguém da equipe, mande o nome completo.`, 403);
  if (grupo) {
    if (!liberadoNoGrupo(data, area)) return negar(`"${AREAS_TECO.find(a => a.key === area)?.nome || 'essa informação'}" não está liberado para toda a equipe, então não pode ser respondido no grupo; ofereça responder no privado`, 403);
    return { pessoa: p.nome, id: p.id, admin: false, nivel: 'ver_tudo', grupo: true };
  }
  const admin = ehAdmin(p);
  if (area === 'admin') return admin ? { pessoa: p.nome, id: p.id, admin, nivel: 'alterar' } : negar(`essa informação é só para o administrador; não compartilhe com ${p.nome}`, 403);
  const nivel = nivelTeco(p, area);
  if (!atende(nivel, minimo)) {
    const nomeArea = AREAS_TECO.find(a => a.key === area)?.nome || area;
    return negar(nivel === 'sem_acesso' ? `${p.nome} não está liberado(a) para receber "${nomeArea}" pelo Teco` : `${p.nome} pode consultar "${nomeArea}", mas não registrar`, 403);
  }
  return { pessoa: p.nome, id: p.id, admin, nivel };
}

// Atalho das rotas de consulta: lê ?para= e ?grupo= da URL
export const acessoDaConsulta = (request, area) => {
  const sp = new URL(request.url).searchParams;
  return acessoTeco(sp.get('para'), area, { grupo: sp.get('grupo') });
};
