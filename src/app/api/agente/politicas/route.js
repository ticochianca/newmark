// Políticas da Newmark (menu Registros). A versão nova sobrescreve a vigente; o banco guarda o histórico
// (texto, o que mudou, quem e quando) em politicas_versoes.
//   GET   /api/agente/politicas?para=<nome>[&q=texto][&arquivadas=1][&restritas=1]   → lista, sem o texto
//   GET   /api/agente/politicas?para=<nome>&id=<uuid>[&versao=N]   → texto completo (vigente ou da versão N) + histórico
//         As restritas (só administradores) ficam de fora, a não ser com restritas=1 (só administrador, no privado).
//         para = quem está perguntando: só pessoas da Newmark ativas no painel. confirmado_por = um administrador.
//         Cada política vem com `link`, que abre no painel (pede login).
//   POST  /api/agente/politicas   { titulo, conteudo, visibilidade: 'todos'|'administradores', vigente_desde?, ata_id?, confirmado_por }
//   PATCH /api/agente/politicas?id=<uuid>   { conteudo (texto INTEIRO já alterado), alteracao (o que mudou), versao_atual,
//                                            titulo?, vigente_desde?, ata_id?, confirmado_por, previa?: true, texto_menor?: true }
//         ata_id: reunião em que a mudança foi decidida (id de /api/agente/atas).
//         previa: true só devolve o que entra e o que sai, sem gravar (não precisa de confirmado_por).
import { supabaseAdmin, verificarChave, normalizar } from '@/lib/agenteApi';
import { hojeBrasil } from '@/lib/saldo.mjs';
import { pessoaDosRegistros } from '@/lib/registrosAcesso';
import { linkRegistro } from '@/lib/linkDireto.mjs';
import { dataValida, mudancasDoTexto, pareceTrecho } from '@/lib/registros.mjs';

const erro = (msg, status = 400, extra = {}) => Response.json({ error: msg, ...extra }, { status });
const resumo = (p, request) => ({
  id: p.id, link: linkRegistro(new URL(request.url).origin, 'politica', p.id), titulo: p.titulo, versao: p.versao, vigente_desde: p.vigente_desde, ultima_alteracao: p.alteracao,
  atualizada_em: p.versao_em, atualizada_por: p.atualizado_por, visibilidade: p.restrito ? 'administradores' : 'todos',
  ...(p.arquivada ? { arquivada: true } : {}),
});
const lerCorpo = async (request) => { try { const b = await request.json(); return b && typeof b === 'object' ? b : null; } catch { return null; } };
const txt = (v) => String(v ?? '').trim();
// ata_id opcional → { ata_id } ou { invalida }
async function lerAta(v) {
  if (!txt(v)) return { ata_id: null };
  const { data } = await supabaseAdmin.from('atas').select('id').eq('id', txt(v)).maybeSingle();
  return data ? { ata_id: data.id } : { invalida: 'ata_id não encontrada; pegue o id em GET atas' };
}

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const sp = new URL(request.url).searchParams;
  const id = sp.get('id'), termo = normalizar(sp.get('q')), restritas = sp.get('restritas') === '1';
  const { negado: fora, admin } = await pessoaDosRegistros(sp.get('para'), 'para', sp.get('grupo'));
  if (fora) return fora;
  if (restritas && !admin) return erro('registros restritos são só para administradores', 403);

  if (id) {
    const { data: p, error } = await supabaseAdmin.from('politicas').select('*').eq('id', id).maybeSingle();
    if (error) return erro(error.message, 500);
    if (!p) return erro('política não encontrada', 404);
    if (p.restrito && !restritas) return erro('essa política é restrita aos administradores', 403);
    const { data: vs, error: e2 } = await supabaseAdmin.from('politicas_versoes').select('*').eq('politica_id', id).order('versao', { ascending: false });
    if (e2) return erro(e2.message, 500);
    const n = sp.get('versao');
    const v = n ? vs.find(x => x.versao === Number(n)) : null;
    if (n && !v) return erro(`versão ${n} não encontrada`, 404);
    return Response.json({
      politica: { ...resumo(p, request), conteudo: p.conteudo },
      ...(v ? { versao_pedida: { versao: v.versao, titulo: v.titulo, vigente_desde: v.vigente_desde, conteudo: v.conteudo } } : {}),
      historico: vs.map(x => ({ versao: x.versao, salva_em: x.created_at, vigente_desde: x.vigente_desde, alteracao: x.alteracao, alterado_por: x.alterado_por, origem: x.origem, ata_id: x.ata_id })),
    });
  }

  let query = supabaseAdmin.from('politicas').select('*').order('titulo');
  if (sp.get('arquivadas') !== '1') query = query.eq('arquivada', false);
  if (!restritas) query = query.eq('restrito', false);
  const { data, error } = await query;
  if (error) return erro(error.message, 500);
  const lista = data.filter(p => !termo || normalizar(`${p.titulo} ${p.conteudo}`).includes(termo));
  return Response.json({ quantidade: lista.length, politicas: lista.map(p => resumo(p, request)) });
}

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const b = await lerCorpo(request);
  if (!b) return erro('corpo JSON inválido');
  const titulo = txt(b.titulo), conteudo = txt(b.conteudo), vigente = txt(b.vigente_desde) || hojeBrasil();
  if (!titulo) return erro('informe o titulo da política');
  if (!conteudo) return erro('informe o conteudo (texto completo da política)');
  if (!dataValida(vigente)) return erro('vigente_desde deve ser YYYY-MM-DD');
  if (!['todos', 'administradores'].includes(b.visibilidade)) return erro("informe visibilidade: 'todos' ou 'administradores'");
  const { negado: fora, pessoa: quem, admin } = await pessoaDosRegistros(b.confirmado_por, 'confirmado_por');
  if (fora) return fora;
  if (!admin) return erro('só um administrador confirma a criação ou a alteração de políticas', 403);

  const { ata_id, invalida } = await lerAta(b.ata_id);
  if (invalida) return erro(invalida);
  const { data: todas, error: e1 } = await supabaseAdmin.from('politicas').select('id, titulo, versao').eq('arquivada', false);
  if (e1) return erro(e1.message, 500);
  const igual = todas.find(p => normalizar(p.titulo) === normalizar(titulo));
  if (igual) return Response.json({ criada: false, duplicada: true, id: igual.id, versao: igual.versao, mensagem: 'Já existe uma política com esse título. Para atualizar, use PATCH.' });

  const { data, error } = await supabaseAdmin.from('politicas').insert({
    titulo, conteudo, vigente_desde: vigente, ata_id, restrito: b.visibilidade === 'administradores', origem: 'teco', atualizado_por: quem,
  }).select('*').single();
  if (error) return erro(error.message, 500);
  return Response.json({ criada: true, politica: resumo(data, request) });
}

export async function PATCH(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return erro('informe ?id= da política');
  const b = await lerCorpo(request);
  if (!b) return erro('corpo JSON inválido');

  const { data: p, error: e1 } = await supabaseAdmin.from('politicas').select('*').eq('id', id).maybeSingle();
  if (e1) return erro(e1.message, 500);
  if (!p) return erro('política não encontrada', 404);
  if (p.arquivada) return erro('essa política está arquivada; reative no painel antes de alterar', 409);
  if (Number(b.versao_atual) !== p.versao) return erro(`informe versao_atual com a versão que você leu; a vigente é a ${p.versao}. Consulte o texto de novo antes de alterar.`, 409, { versao_vigente: p.versao });

  const titulo = b.titulo === undefined ? p.titulo : txt(b.titulo);
  const conteudo = b.conteudo === undefined ? p.conteudo : txt(b.conteudo);
  const vigente = txt(b.vigente_desde) || hojeBrasil();
  if (!titulo || !conteudo) return erro('titulo e conteudo não podem ficar vazios');
  if (!dataValida(vigente)) return erro('vigente_desde deve ser YYYY-MM-DD');
  const mudancas = mudancasDoTexto(p.conteudo, conteudo);
  if (titulo === p.titulo && conteudo === p.conteudo && (!b.vigente_desde || vigente === p.vigente_desde)) return erro('nada mudou em relação à versão vigente');
  if (pareceTrecho(p.conteudo, conteudo) && b.texto_menor !== true) {
    return erro('o texto novo é bem menor que o vigente: mande a política INTEIRA, já com a alteração. Se é para encurtar mesmo, mande texto_menor: true.', 422, { mudancas });
  }
  if (b.previa === true) return Response.json({ previa: true, versao_vigente: p.versao, proxima_versao: p.versao + 1, vigente_desde: vigente, mudancas });

  const alteracao = txt(b.alteracao);
  if (!alteracao) return erro('informe alteracao (o que mudou nesta versão)');
  const { negado: fora, pessoa: quem, admin } = await pessoaDosRegistros(b.confirmado_por, 'confirmado_por');
  if (fora) return fora;
  if (!admin) return erro('só um administrador confirma a criação ou a alteração de políticas', 403);
  const { ata_id, invalida } = await lerAta(b.ata_id);
  if (invalida) return erro(invalida);
  const { data, error } = await supabaseAdmin.from('politicas').update({
    titulo, conteudo, vigente_desde: vigente, alteracao, ata_id, origem: 'teco', atualizado_por: quem,
  }).eq('id', id).eq('versao', p.versao).select('*');
  if (error) return erro(error.message, 500);
  if (!data.length) return erro('a política mudou enquanto você editava; consulte de novo', 409);
  return Response.json({ atualizada: true, politica: resumo(data[0], request), mudancas });
}
