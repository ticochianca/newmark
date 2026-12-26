// Pendências (tarefas) — única parte do painel que o Teco pode alterar.
//   GET   /api/agente/pendencias[?status=aberta|concluida|cancelada|todas][&q=cliente][&mes=YYYY-MM]   (padrão: abertas)
//   POST  /api/agente/pendencias   { titulo, tipo?, cliente?, mes_referencia?, prazo?, valor?, detalhes?,
//                                    solicitado_por, grupo?, mensagem_origem? }
//         Não duplica: se já existir pendência aberta igual (mesmo título + cliente + mês), devolve a existente.
//   PATCH /api/agente/pendencias?id=<uuid>   { acao: 'concluir'|'cancelar', confirmado_por }
//         Só deve ser chamado depois que o Thiago confirmar (regra do SKILL.md).
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, normalizar, nomeCliente } from '@/lib/agenteApi';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

const TIPOS = ['emitir_nf', 'cadastrar_cliente', 'cobranca', 'outro'];
const SEL = 'id, titulo, tipo, cliente_id, cliente_nome, mes_referencia, prazo, valor, detalhes, status, origem, solicitado_por, grupo, concluida_em, concluida_por, created_at, clientes(apelido, nome)';

const formatar = (p) => ({
  id: p.id,
  titulo: p.titulo,
  tipo: p.tipo,
  cliente: p.clientes ? nomeCliente(p.clientes) : p.cliente_nome,
  cliente_cadastrado: !!p.clientes,
  mes_referencia: p.mes_referencia,
  prazo: p.prazo,
  valor: p.valor != null ? Number(p.valor) : null,
  detalhes: p.detalhes,
  status: p.status,
  origem: p.origem,
  solicitado_por: p.solicitado_por,
  criada_em: p.created_at,
  concluida_em: p.concluida_em,
  concluida_por: p.concluida_por,
});

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'pendencias');
  if (fora) return fora;

  const sp = new URL(request.url).searchParams;
  const status = sp.get('status') || 'aberta';
  const termo = normalizar(sp.get('q'));
  const mes = sp.get('mes');

  let query = supabaseAdmin.from('pendencias').select(SEL).order('created_at', { ascending: false });
  if (status !== 'todas') query = query.eq('status', status);
  if (mes) query = query.eq('mes_referencia', mes);
  const { data, error } = await query;
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const lista = (data || []).map(formatar).filter(p => !termo || normalizar(p.cliente).includes(termo) || normalizar(p.titulo).includes(termo));
  return Response.json({ filtro_status: status, quantidade: lista.length, pendencias: lista });
}

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;

  let body;
  try { body = await request.json(); } catch { return Response.json({ error: 'corpo JSON inválido' }, { status: 400 }); }
  const titulo = (body.titulo || '').trim();
  if (!titulo) return Response.json({ error: 'informe o titulo da pendência' }, { status: 400 });
  if (!(body.solicitado_por || '').trim()) return Response.json({ error: 'informe solicitado_por (quem pediu)' }, { status: 400 });
  const tipo = TIPOS.includes(body.tipo) ? body.tipo : 'outro';
  if (body.mes_referencia && !/^\d{4}-\d{2}$/.test(body.mes_referencia)) return Response.json({ error: 'mes_referencia deve ser YYYY-MM' }, { status: 400 });
  if (body.prazo && !/^\d{4}-\d{2}-\d{2}$/.test(body.prazo)) return Response.json({ error: 'prazo deve ser YYYY-MM-DD' }, { status: 400 });

  // Liga ao cliente cadastrado quando o nome bate com um único cliente
  const nomeFalado = (body.cliente || '').trim() || null;
  let clienteId = null;
  if (nomeFalado) {
    const termo = normalizar(nomeFalado);
    const { data: clientes } = await supabaseAdmin.from('clientes').select('id, apelido, nome');
    const achados = (clientes || []).filter(c => normalizar(c.apelido) === termo || normalizar(c.nome) === termo || normalizar(c.apelido).includes(termo) || normalizar(c.nome).includes(termo));
    if (achados.length === 1) clienteId = achados[0].id;
  }

  // Evita duplicar: mesma pendência aberta (título + cliente + mês)
  const { data: abertas } = await supabaseAdmin.from('pendencias').select(SEL).eq('status', 'aberta');
  const chaveCliente = (id, nome) => (id ? `id:${id}` : `nome:${normalizar(nome)}`);
  const chaveNova = chaveCliente(clienteId, nomeFalado);
  const igual = (abertas || []).find(p =>
    normalizar(p.titulo) === normalizar(titulo) &&
    (p.mes_referencia || null) === (body.mes_referencia || null) &&
    chaveCliente(p.cliente_id, p.cliente_nome) === chaveNova);
  if (igual) return Response.json({ criada: false, duplicada: true, mensagem: 'Já existe uma pendência aberta igual.', pendencia: formatar(igual) });

  const { data, error } = await supabaseAdmin.from('pendencias').insert({
    titulo,
    tipo,
    cliente_id: clienteId,
    cliente_nome: nomeFalado,
    mes_referencia: body.mes_referencia || null,
    prazo: body.prazo || null,
    valor: body.valor != null && body.valor !== '' ? Number(body.valor) : null,
    detalhes: body.detalhes || null,
    origem: 'teco',
    solicitado_por: body.solicitado_por.trim(),
    grupo: body.grupo || null,
    mensagem_origem: body.mensagem_origem ? String(body.mensagem_origem).slice(0, 1000) : null,
  }).select(SEL).single();
  if (error) return Response.json({ error: error.message }, { status: 500 });

  return Response.json({ criada: true, pendencia: formatar(data) });
}

export async function PATCH(request) {
  const negado = verificarChave(request);
  if (negado) return negado;

  const id = new URL(request.url).searchParams.get('id');
  if (!id) return Response.json({ error: 'informe ?id= da pendência' }, { status: 400 });
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: 'corpo JSON inválido' }, { status: 400 }); }
  const acao = body.acao;
  if (!['concluir', 'cancelar'].includes(acao)) return Response.json({ error: "acao deve ser 'concluir' ou 'cancelar'" }, { status: 400 });
  if (!(body.confirmado_por || '').trim()) return Response.json({ error: 'informe confirmado_por (quem confirmou)' }, { status: 400 });

  const { data, error } = await supabaseAdmin.from('pendencias').update({
    status: acao === 'concluir' ? 'concluida' : 'cancelada',
    concluida_em: new Date().toISOString(),
    concluida_por: body.confirmado_por.trim(),
    updated_at: new Date().toISOString(),
  }).eq('id', id).eq('status', 'aberta').select(SEL);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!data?.length) return Response.json({ error: 'pendência não encontrada ou já fechada' }, { status: 404 });

  return Response.json({ atualizada: true, pendencia: formatar(data[0]) });
}
