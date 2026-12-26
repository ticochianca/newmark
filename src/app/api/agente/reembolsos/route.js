// Reembolsos de despesas e comissões de captação (mesmas fontes da tela de Reembolsos).
//
//   GET   /api/agente/reembolsos[?pessoa=nome][&status=Pendente|Pago|Devolvido|Cancelado|todos]
//
//   POST  /api/agente/reembolsos  — lança um reembolso pedido pela própria pessoa no privado do Teco
//         JSON: { pessoa, valor, descricao?, data_despesa?, comprovante_base64?, comprovante_nome? }
//         (sem descrição, fica "Reembolso de despesas"; o comprovante costuma ser a foto de uma tabela de gastos)
//         ou multipart/form-data com os mesmos campos e o arquivo em "comprovante".
//
//   GET   /api/agente/reembolsos?pagamentos=1&id=… | &comissao_id=… | &contrato_id=…
//         → pagamentos já lançados (contas a pagar pagas, normalmente o Pix do extrato) que podem ser deste item:
//           [{ conta_id, data, valor, favorecido, descricao, relacao: exato|bruto|maior|menor, ja_ligada? }]
//
//   PATCH /api/agente/reembolsos  — marca como pago (só com confirmação do Thiago)
//         { id (reembolso) | comissao_id (comissão de captação por parcela) | contrato_id (comissão única do contrato),
//           data_pagamento: "YYYY-MM-DD", confirmado_por, observacao?,
//           conta_id? (o pagamento já lançado — liga e põe a conta em Reembolsos/Captação), ajustar_categoria?: false }
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, nomeCliente, normalizar, resolverPessoa, lerValor } from '@/lib/agenteApi';
import { lerPedido, validarArquivo, salvarArquivo } from '@/lib/pedidoArquivo';
import { carregarComissoes } from '@/lib/prospeccaoDados';
import { candidatosPagamento, textoRelacao } from '@/lib/reembolsoPagamento.mjs';
import { carregarVinculos, ligarPagamento } from '@/lib/reembolsoAcoes';
import { hojeBrasil } from '@/lib/saldo.mjs';
import { acessoDaConsulta, acessoTeco } from '@/lib/tecoAcesso';

// Item (reembolso / comissão por parcela / comissão do contrato) no formato da busca de pagamentos
async function itemPorIds(b) {
  const { data: profs } = await supabaseAdmin.from('profiles').select('id, nome');
  const nome = (id) => profs?.find(p => p.id === id)?.nome || '';
  if (b.comissao_id) {
    const { data: c } = await supabaseAdmin.from('prospeccao_comissoes').select('id, usuario_id, valor, data, descricao, contratos(titulo, clientes(apelido, nome))').eq('id', b.comissao_id).maybeSingle();
    return c && { tipo: 'comissao', id: c.id, pessoa: nome(c.usuario_id), valor: Number(c.valor), desde: c.data, descricao: `Comissão de captação ${nome(c.usuario_id)} — ${nomeCliente(c.contratos?.clientes)}${c.descricao ? ` — ${c.descricao}` : ''}` };
  }
  if (b.contrato_id) {
    const { data: k } = await supabaseAdmin.from('contratos').select('id, titulo, prospeccao_usuario_id, prospeccao_valor, prospeccao_data, clientes(apelido, nome)').eq('id', b.contrato_id).maybeSingle();
    return k?.prospeccao_usuario_id && { tipo: 'prospeccao', id: k.id, pessoa: nome(k.prospeccao_usuario_id), valor: Number(k.prospeccao_valor) || 0, desde: k.prospeccao_data, descricao: `Comissão de captação ${nome(k.prospeccao_usuario_id)} — ${nomeCliente(k.clientes)} (${k.titulo})` };
  }
  const { data: r } = await supabaseAdmin.from('reembolsos').select('id, usuario_nome, valor, created_at, descricao').eq('id', b.id).maybeSingle();
  return r && { tipo: 'reembolso', id: r.id, pessoa: r.usuario_nome, valor: Number(r.valor), desde: r.created_at, descricao: `Reembolso ${r.usuario_nome} — ${r.descricao}` };
}

// PATCH com conta_id: liga ao pagamento já lançado e põe a conta em Reembolsos/Captação
async function ligarSePedido(b) {
  if (!b.conta_id) return {};
  const [item, { data: conta }, { data: plano }] = await Promise.all([
    itemPorIds(b),
    supabaseAdmin.from('contas_pagar').select('*').eq('id', b.conta_id).maybeSingle(),
    supabaseAdmin.from('plano_contas').select('id, nome, ativo'),
  ]);
  if (!conta) return { ligado: false, aviso: 'conta_id não encontrada — marcado como pago, mas sem ligar ao pagamento' };
  const erro = await ligarPagamento(supabaseAdmin, { item, conta, ajustarCategoria: b.ajustar_categoria !== false, plano: plano || [] });
  return erro ? { ligado: false, aviso: `marcado como pago, mas não liguei ao pagamento: ${erro.message}` } : { ligado: true, conta_id: conta.id };
}

async function buscarPagamentos(item) {
  const desde = item.desde ? String(item.desde).slice(0, 10) : '2000-01-01';
  const de = new Date(Date.parse(desde + 'T12:00:00Z') - 15 * 864e5).toISOString().slice(0, 10);
  const [{ data: contas }, vinculos, { data: plano }] = await Promise.all([
    supabaseAdmin.from('contas_pagar').select('*').in('status', ['Pago', 'Conciliado']).gte('vencimento', de),
    carregarVinculos(supabaseAdmin),
    supabaseAdmin.from('plano_contas').select('id, nome'),
  ]);
  const categoriasAlvo = new Set((plano || []).filter(c => ['Reembolsos', 'Captação', 'Prospecção'].includes(c.nome)).map(c => c.id));
  return candidatosPagamento(item, contas || [], { hoje: hojeBrasil(), vinculos, categoriasAlvo });
}

const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
const br = (iso) => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : null;

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora, pessoa: quem, admin, nivel } = await acessoDaConsulta(request, 'reembolsos');
  if (fora) return fora;

  const sp = new URL(request.url).searchParams;
  if (sp.get('pagamentos')) {
    if (!admin) return Response.json({ error: 'ver os pagamentos da conta é só para o administrador', acesso_negado: true }, { status: 403 });
    const item = await itemPorIds({ id: sp.get('id'), comissao_id: sp.get('comissao_id'), contrato_id: sp.get('contrato_id') });
    if (!item) return Response.json({ error: 'item não encontrado (informe id, comissao_id ou contrato_id)' }, { status: 404 });
    const cands = await buscarPagamentos(item);
    return Response.json({
      item: { tipo: item.tipo, pessoa: item.pessoa, valor: item.valor, descricao: item.descricao },
      pagamentos: cands.map(x => ({ conta_id: x.conta.id, data: x.data, valor: Number(x.conta.valor_pago ?? x.conta.valor), favorecido: x.conta.favorecido, descricao: x.conta.descricao, relacao: x.relacao, relacao_texto: textoRelacao[x.relacao], ...(x.ja_ligada ? { ja_ligada: x.ja_ligada } : {}) })),
    });
  }
  const soProprio = nivel === 'ver_proprio';
  const pessoa = normalizar(soProprio ? quem : sp.get('pessoa'));
  const status = sp.get('status') || 'Pendente';

  const rem = await supabaseAdmin.from('reembolsos').select('id, descricao, valor, status, usuario_nome, created_at, data_pagamento, observacao, documento_url');
  if (rem.error) return Response.json({ error: rem.error.message }, { status: 500 });
  let comissoes;
  try { comissoes = await carregarComissoes(supabaseAdmin); } catch (e) { return Response.json({ error: e.message }, { status: 500 }); }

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
    ...comissoes.map(c => ({
      tipo: 'comissao_prospeccao',
      ...(c.origem === 'parcela' ? { comissao_id: c.id } : {}),
      contrato_id: c.contrato_id,
      pessoa: c.pessoa,
      descricao: `Captação ${c.cliente}${c.titulo ? ` (${c.titulo})` : ''}${c.detalhe ? ` — ${c.detalhe}` : ''}`,
      valor: c.valor,
      status: c.status,
      solicitado_em: c.data,
      pago_em: c.data_pagamento || undefined,
      observacao: c.observacao,
    })),
  ]
    .filter(i => !pessoa || (soProprio ? i.pessoa === quem : normalizar(i.pessoa).includes(pessoa)))
    .filter(i => status === 'todos' || i.status === status)
    .sort((a, b) => String(a.solicitado_em || '').localeCompare(String(b.solicitado_em || '')));

  const porPessoa = {};
  itens.forEach(i => { porPessoa[i.pessoa] = (porPessoa[i.pessoa] || 0) + i.valor; });

  return Response.json({
    filtro_status: status,
    ...(soProprio ? { aviso: `${quem} vê só os próprios reembolsos` } : {}),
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
  const { negado: fora } = await acessoTeco(pessoa.nome, 'reembolsos');
  if (fora) return fora;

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
  if (!b.id && !b.contrato_id && !b.comissao_id) return Response.json({ error: 'informe id (reembolso), comissao_id ou contrato_id (comissão de captação)' }, { status: 400 });
  if (!dataValida(b.data_pagamento)) return Response.json({ error: 'data_pagamento (YYYY-MM-DD) é obrigatória' }, { status: 400 });
  if (!String(b.confirmado_por || '').trim()) return Response.json({ error: 'confirmado_por é obrigatório (só o Thiago confirma pagamentos)' }, { status: 400 });

  const registro = `pago em ${br(b.data_pagamento)} (registrado pelo Teco, confirmado por ${b.confirmado_por.trim()})`;
  const obs = [String(b.observacao || '').trim(), registro].filter(Boolean).join(' — ');

  if (b.comissao_id) {
    const { data: c } = await supabaseAdmin.from('prospeccao_comissoes').select('id, usuario_id, valor, status, descricao, observacao, contratos(titulo, clientes(apelido, nome))').eq('id', b.comissao_id).maybeSingle();
    if (!c) return Response.json({ error: 'comissão de captação não encontrada' }, { status: 404 });
    if (c.status === 'Pago') return Response.json({ pago: true, ja_pago: true, mensagem: 'Essa comissão já estava marcada como paga.' });
    if (c.status !== 'Pendente') return Response.json({ error: `a comissão está "${c.status}"; só comissões pendentes podem ser pagas` }, { status: 409 });
    const { data: up, error } = await supabaseAdmin.from('prospeccao_comissoes')
      .update({ status: 'Pago', data_pagamento: b.data_pagamento, observacao: [c.observacao, obs].filter(Boolean).join(' — ') })
      .eq('id', c.id).eq('status', 'Pendente').select('id');
    if (error) return Response.json({ error: error.message }, { status: 500 });
    const { data: pessoa } = await supabaseAdmin.from('profiles').select('nome').eq('id', c.usuario_id).maybeSingle();
    return Response.json({ ...(up?.length ? await ligarSePedido(b) : {}), pago: !!up?.length, tipo: 'comissao_prospeccao', pessoa: pessoa?.nome, descricao: `Captação ${nomeCliente(c.contratos?.clientes)} (${c.contratos?.titulo})${c.descricao ? ` — ${c.descricao}` : ''}`, valor: Number(c.valor), data_pagamento: b.data_pagamento });
  }

  if (b.contrato_id) {
    const { data: k } = await supabaseAdmin.from('contratos').select('id, titulo, prospeccao_usuario_id, prospeccao_valor, prospeccao_status, prospeccao_obs, clientes(apelido, nome)').eq('id', b.contrato_id).maybeSingle();
    if (!k?.prospeccao_usuario_id) return Response.json({ error: 'esse contrato não tem comissão de captação' }, { status: 404 });
    if (k.prospeccao_status === 'Pago') return Response.json({ pago: true, ja_pago: true, mensagem: 'Essa comissão já estava marcada como paga.' });
    const { data: up, error } = await supabaseAdmin.from('contratos')
      .update({ prospeccao_status: 'Pago', prospeccao_obs: [k.prospeccao_obs, obs].filter(Boolean).join(' — ') })
      .eq('id', k.id).neq('prospeccao_status', 'Pago').select('id');
    if (error) return Response.json({ error: error.message }, { status: 500 });
    const { data: pessoa } = await supabaseAdmin.from('profiles').select('nome').eq('id', k.prospeccao_usuario_id).maybeSingle();
    return Response.json({ ...(up?.length ? await ligarSePedido(b) : {}), pago: !!up?.length, tipo: 'comissao_prospeccao', pessoa: pessoa?.nome, descricao: `Captação ${nomeCliente(k.clientes)} (${k.titulo})`, valor: Number(k.prospeccao_valor) || 0, data_pagamento: b.data_pagamento });
  }

  const { data: r } = await supabaseAdmin.from('reembolsos').select('id, descricao, valor, status, usuario_nome').eq('id', b.id).maybeSingle();
  if (!r) return Response.json({ error: 'reembolso não encontrado' }, { status: 404 });
  if (r.status === 'Pago') return Response.json({ pago: true, ja_pago: true, mensagem: 'Esse reembolso já estava marcado como pago.' });
  if (r.status !== 'Pendente') return Response.json({ error: `o reembolso está "${r.status}"; só reembolsos pendentes podem ser pagos` }, { status: 409 });
  const { data: up, error } = await supabaseAdmin.from('reembolsos')
    .update({ status: 'Pago', data_pagamento: b.data_pagamento, observacao: obs })
    .eq('id', r.id).eq('status', 'Pendente').select('id');
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ...(up?.length ? await ligarSePedido(b) : {}), pago: !!up?.length, tipo: 'reembolso', pessoa: r.usuario_nome, descricao: r.descricao, valor: Number(r.valor), data_pagamento: b.data_pagamento });
}
