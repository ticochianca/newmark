// Reembolsos de despesas e comissões de prospecção (mesmas fontes da tela de Reembolsos).
//
//   GET   /api/agente/reembolsos[?pessoa=nome][&status=Pendente|Pago|Devolvido|Cancelado|todos]
//
//   POST  /api/agente/reembolsos  — lança um reembolso pedido pela própria pessoa no privado do Teco
//         JSON: { pessoa, valor, descricao?, data_despesa?, comprovante_base64?, comprovante_nome? }
//         (sem descrição, fica "Reembolso de despesas"; o comprovante costuma ser a foto de uma tabela de gastos)
//         ou multipart/form-data com os mesmos campos e o arquivo em "comprovante".
//
//   PATCH /api/agente/reembolsos  — marca como pago (só com confirmação do Thiago)
//         { id | contrato_id (comissão de prospecção), data_pagamento: "YYYY-MM-DD", confirmado_por, observacao? }
import { supabaseAdmin, verificarChave, nomeCliente, normalizar, resolverPessoa, lerValor } from '@/lib/agenteApi';
import { lerPedido, validarArquivo, salvarArquivo } from '@/lib/pedidoArquivo';

const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
const br = (iso) => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : null;

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;

  const sp = new URL(request.url).searchParams;
  const pessoa = normalizar(sp.get('pessoa'));
  const status = sp.get('status') || 'Pendente';

  const [rem, pros, profs] = await Promise.all([
    supabaseAdmin.from('reembolsos').select('id, descricao, valor, status, usuario_nome, created_at, data_pagamento, observacao, documento_url'),
    supabaseAdmin.from('contratos').select('id, titulo, prospeccao_usuario_id, prospeccao_valor, prospeccao_data, prospeccao_status, prospeccao_obs, clientes(apelido, nome)').not('prospeccao_usuario_id', 'is', null),
    supabaseAdmin.from('profiles').select('id, nome'),
  ]);
  const erro = rem.error || pros.error || profs.error;
  if (erro) return Response.json({ error: erro.message }, { status: 500 });

  const nomePorId = Object.fromEntries((profs.data || []).map(p => [p.id, p.nome]));

  const itens = [
    ...(rem.data || []).map(r => ({
      tipo: 'reembolso',
      id: r.id,
      pessoa: r.usuario_nome,
      descricao: r.descricao,
      valor: Number(r.valor),
      status: r.status,
      solicitado_em: r.created_at?.slice(0, 10),
      pago_em: r.data_pagamento,
      observacao: r.observacao,
      tem_comprovante: !!r.documento_url,
    })),
    ...(pros.data || []).map(c => ({
      tipo: 'comissao_prospeccao',
      contrato_id: c.id,
      pessoa: nomePorId[c.prospeccao_usuario_id] || 'Desconhecido',
      descricao: `Prospecção ${nomeCliente(c.clientes)} (${c.titulo})`,
      valor: Number(c.prospeccao_valor) || 0,
      status: c.prospeccao_status || 'Pendente',
      solicitado_em: c.prospeccao_data,
      observacao: c.prospeccao_obs,
    })),
  ]
    .filter(i => !pessoa || normalizar(i.pessoa).includes(pessoa))
    .filter(i => status === 'todos' || i.status === status)
    .sort((a, b) => String(a.solicitado_em || '').localeCompare(String(b.solicitado_em || '')));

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

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  let pedido;
  try { pedido = await lerPedido(request, ['comprovante']); } catch { return Response.json({ error: 'corpo inválido (JSON ou multipart)' }, { status: 400 }); }
  const b = pedido.campos;

  const erros = [];
  const valor = lerValor(b.valor);
  if (!(valor > 0)) erros.push('valor inválido');
  if (b.data_despesa && !dataValida(b.data_despesa)) erros.push('data_despesa deve ser YYYY-MM-DD');
  const comprovanteArq = pedido.arquivos.comprovante;
  const erroArq = validarArquivo(comprovanteArq, 'comprovante');
  if (erroArq) erros.push(erroArq);
  const { data: profiles } = await supabaseAdmin.from('profiles').select('id, nome, ativo');
  const pessoa = resolverPessoa(profiles || [], b.pessoa);
  if (!pessoa) erros.push(`pessoa não encontrada ou ambígua: "${b.pessoa || ''}" (use o nome como está no painel)`);
  if (erros.length) return Response.json({ error: 'dados incompletos', erros }, { status: 400 });

  const descricao = (String(b.descricao || '').trim() || 'Reembolso de despesas') + (b.data_despesa ? ` (despesa de ${br(b.data_despesa)})` : '');

  // Não duplica: mesmo pedido (pessoa, valor, descrição) ainda pendente
  const { data: iguais } = await supabaseAdmin.from('reembolsos').select('id')
    .eq('usuario_id', pessoa.id).eq('valor', valor).eq('descricao', descricao).eq('status', 'Pendente');
  if (iguais?.length) return Response.json({ criado: false, duplicado: true, id: iguais[0].id, mensagem: 'Esse reembolso já foi lançado e está pendente.' });

  const { data: novo, error } = await supabaseAdmin.from('reembolsos').insert({
    descricao, valor, status: 'Pendente', usuario_id: pessoa.id, usuario_nome: pessoa.nome,
  }).select('id').single();
  if (error) return Response.json({ error: error.message }, { status: 500 });

  let comprovante = false;
  let aviso;
  if (comprovanteArq) {
    try {
      const url = await salvarArquivo(supabaseAdmin, `reembolsos/${novo.id}/comprovante`, comprovanteArq);
      await supabaseAdmin.from('reembolsos').update({ documento_url: url }).eq('id', novo.id);
      comprovante = true;
    } catch (e) { aviso = 'reembolso lançado, mas o comprovante não foi salvo: ' + e.message; }
  }

  return Response.json({ criado: true, id: novo.id, pessoa: pessoa.nome, descricao, valor, comprovante, aviso });
}

export async function PATCH(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  let b;
  try { b = await request.json(); } catch { return Response.json({ error: 'corpo JSON inválido' }, { status: 400 }); }
  if (!b.id && !b.contrato_id) return Response.json({ error: 'informe id (reembolso) ou contrato_id (comissão de prospecção)' }, { status: 400 });
  if (!dataValida(b.data_pagamento)) return Response.json({ error: 'data_pagamento (YYYY-MM-DD) é obrigatória' }, { status: 400 });
  if (!String(b.confirmado_por || '').trim()) return Response.json({ error: 'confirmado_por é obrigatório (só o Thiago confirma pagamentos)' }, { status: 400 });

  const registro = `pago em ${br(b.data_pagamento)} (registrado pelo Teco, confirmado por ${b.confirmado_por.trim()})`;
  const obs = [String(b.observacao || '').trim(), registro].filter(Boolean).join(' — ');

  if (b.contrato_id) {
    const { data: k } = await supabaseAdmin.from('contratos').select('id, titulo, prospeccao_usuario_id, prospeccao_valor, prospeccao_status, prospeccao_obs, clientes(apelido, nome)').eq('id', b.contrato_id).maybeSingle();
    if (!k?.prospeccao_usuario_id) return Response.json({ error: 'esse contrato não tem comissão de prospecção' }, { status: 404 });
    if (k.prospeccao_status === 'Pago') return Response.json({ pago: true, ja_pago: true, mensagem: 'Essa comissão já estava marcada como paga.' });
    const { data: up, error } = await supabaseAdmin.from('contratos')
      .update({ prospeccao_status: 'Pago', prospeccao_obs: [k.prospeccao_obs, obs].filter(Boolean).join(' — ') })
      .eq('id', k.id).neq('prospeccao_status', 'Pago').select('id');
    if (error) return Response.json({ error: error.message }, { status: 500 });
    const { data: pessoa } = await supabaseAdmin.from('profiles').select('nome').eq('id', k.prospeccao_usuario_id).maybeSingle();
    return Response.json({ pago: !!up?.length, tipo: 'comissao_prospeccao', pessoa: pessoa?.nome, descricao: `Prospecção ${nomeCliente(k.clientes)} (${k.titulo})`, valor: Number(k.prospeccao_valor) || 0, data_pagamento: b.data_pagamento });
  }

  const { data: r } = await supabaseAdmin.from('reembolsos').select('id, descricao, valor, status, usuario_nome').eq('id', b.id).maybeSingle();
  if (!r) return Response.json({ error: 'reembolso não encontrado' }, { status: 404 });
  if (r.status === 'Pago') return Response.json({ pago: true, ja_pago: true, mensagem: 'Esse reembolso já estava marcado como pago.' });
  if (r.status !== 'Pendente') return Response.json({ error: `o reembolso está "${r.status}"; só reembolsos pendentes podem ser pagos` }, { status: 409 });
  const { data: up, error } = await supabaseAdmin.from('reembolsos')
    .update({ status: 'Pago', data_pagamento: b.data_pagamento, observacao: obs })
    .eq('id', r.id).eq('status', 'Pendente').select('id');
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ pago: !!up?.length, tipo: 'reembolso', pessoa: r.usuario_nome, descricao: r.descricao, valor: Number(r.valor), data_pagamento: b.data_pagamento });
}
