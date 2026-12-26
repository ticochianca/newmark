// Atas de reunião (menu Registros).
//   GET   /api/agente/atas[?q=texto][&de=YYYY-MM-DD&ate=YYYY-MM-DD][&restritas=1]   → lista, mais recente primeiro
//   GET   /api/agente/atas?id=<uuid>   → uma ata
//         As restritas (só administradores) ficam de fora, a não ser com restritas=1 (só para o Thiago, no privado).
//   POST  /api/agente/atas   { titulo, data_reuniao, visibilidade: 'todos'|'administradores', confirmado_por,
//                              participantes?, resumo?, decisoes?: [], pontos_abertos?: [],
//                              proximos_passos?: [{ texto, responsavel?, prazo? }], observacoes? }
//         Não duplica: mesma data e título devolve a existente.
//   PATCH /api/agente/atas?id=<uuid>   { confirmado_por, ...campos a corrigir }  (cada campo mandado substitui o anterior)
//         ou { confirmado_por, concluir_passo: <posição, a partir de 1> }
import { supabaseAdmin, verificarChave, normalizar } from '@/lib/agenteApi';
import { montarAta, dataValida } from '@/lib/registros.mjs';

const erro = (msg, status = 400, extra = {}) => Response.json({ error: msg, ...extra }, { status });
const formatar = (a) => ({
  id: a.id, titulo: a.titulo, data_reuniao: a.data_reuniao, participantes: a.participantes, resumo: a.resumo,
  decisoes: a.decisoes, pontos_abertos: a.pontos_abertos,
  proximos_passos: (a.proximos_passos || []).map((p, i) => ({ posicao: i + 1, ...p })),
  observacoes: a.observacoes, visibilidade: a.restrito ? 'administradores' : 'todos',
  registrado_por: a.registrado_por, origem: a.origem, atualizado_por: a.atualizado_por, atualizado_em: a.updated_at,
});
const textoTodo = (a) => normalizar([a.titulo, a.resumo, a.observacoes, ...a.participantes, ...a.decisoes, ...a.pontos_abertos, ...(a.proximos_passos || []).flatMap(p => [p.texto, p.responsavel])].filter(Boolean).join(' '));

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const sp = new URL(request.url).searchParams;
  const id = sp.get('id'), de = sp.get('de'), ate = sp.get('ate'), termo = normalizar(sp.get('q')), restritas = sp.get('restritas') === '1';
  if ((de && !dataValida(de)) || (ate && !dataValida(ate))) return erro('de/ate devem estar no formato YYYY-MM-DD');
  let query = supabaseAdmin.from('atas').select('*').order('data_reuniao', { ascending: false }).order('created_at', { ascending: false });
  if (id) query = query.eq('id', id);
  if (de) query = query.gte('data_reuniao', de);
  if (ate) query = query.lte('data_reuniao', ate);
  const { data, error } = await query;
  if (error) return erro(error.message, 500);
  const achadas = data.filter(a => !termo || textoTodo(a).includes(termo));
  const visiveis = achadas.filter(a => restritas || !a.restrito);
  if (id && !visiveis.length) return erro(achadas.length ? 'essa ata é restrita aos administradores' : 'ata não encontrada', achadas.length ? 403 : 404);
  return Response.json({ quantidade: visiveis.length, atas: visiveis.map(formatar) });
}

async function lerCorpo(request) {
  try { const b = await request.json(); return b && typeof b === 'object' ? b : null; } catch { return null; }
}

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const b = await lerCorpo(request);
  if (!b) return erro('corpo JSON inválido');
  const { dados, erro: invalido } = montarAta(b);
  if (invalido) return erro(invalido);
  if (!['todos', 'administradores'].includes(b.visibilidade)) return erro("informe visibilidade: 'todos' ou 'administradores'");
  const quem = String(b.confirmado_por || '').trim();
  if (!quem) return erro('informe confirmado_por (quem conferiu o resumo e confirmou)');

  const { data: doDia, error: e1 } = await supabaseAdmin.from('atas').select('*').eq('data_reuniao', dados.data_reuniao);
  if (e1) return erro(e1.message, 500);
  const igual = doDia.find(a => normalizar(a.titulo) === normalizar(dados.titulo));
  if (igual) return Response.json({ criada: false, duplicada: true, id: igual.id, mensagem: 'Já existe uma ata com esse título nessa data. Para corrigir, use PATCH.' });

  const { data, error } = await supabaseAdmin.from('atas').insert({ ...dados, restrito: b.visibilidade === 'administradores', origem: 'teco', registrado_por: quem, atualizado_por: quem }).select('*').single();
  if (error) return erro(error.message, 500);
  return Response.json({ criada: true, ata: formatar(data) });
}

export async function PATCH(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return erro('informe ?id= da ata');
  const b = await lerCorpo(request);
  if (!b) return erro('corpo JSON inválido');
  const quem = String(b.confirmado_por || '').trim();
  if (!quem) return erro('informe confirmado_por (quem confirmou)');
  if (b.visibilidade !== undefined && !['todos', 'administradores'].includes(b.visibilidade)) return erro("visibilidade deve ser 'todos' ou 'administradores'");

  const { data: atual, error: e1 } = await supabaseAdmin.from('atas').select('*').eq('id', id).maybeSingle();
  if (e1) return erro(e1.message, 500);
  if (!atual) return erro('ata não encontrada', 404);

  const { dados, erro: invalido } = montarAta(b, { parcial: true });
  if (invalido) return erro(invalido);
  if (b.visibilidade) dados.restrito = b.visibilidade === 'administradores';
  if (b.concluir_passo !== undefined) {
    if (dados.proximos_passos) return erro('mande concluir_passo ou proximos_passos, não os dois');
    const n = Number(b.concluir_passo);
    if (!Number.isInteger(n) || n < 1 || n > atual.proximos_passos.length) return erro(`concluir_passo deve ser de 1 a ${atual.proximos_passos.length}`);
    dados.proximos_passos = atual.proximos_passos.map((p, i) => (i === n - 1 ? { ...p, feito: true } : p));
  }
  if (!Object.keys(dados).length) return erro('nada para alterar');
  const { data, error } = await supabaseAdmin.from('atas').update({ ...dados, atualizado_por: quem }).eq('id', id).eq('updated_at', atual.updated_at).select('*');
  if (error) return erro(error.message, 500);
  if (!data.length) return erro('a ata mudou enquanto você editava; consulte de novo', 409);
  return Response.json({ atualizada: true, ata: formatar(data[0]) });
}
