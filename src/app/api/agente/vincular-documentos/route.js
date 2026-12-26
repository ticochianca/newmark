// Vincular NF + boleto do Banco Inter já existentes a uma parcela de contrato aprovado (Teco, com confirmação do Thiago).
//
//   GET  /api/agente/vincular-documentos?q=<cliente>
//        IDs para o vínculo: contratos do cliente (com parcelas em aberto/sem documentos) e boletos do Inter do CNPJ.
//
//   POST /api/agente/vincular-documentos
//        { contrato_id, parcela_id, inter_cobranca_id, nf_numero, solicitado_por, confirmado_por }
//        - valida (src/lib/vinculoDocumentos.mjs): parcela do contrato, contrato aprovado, documentos do mesmo cliente,
//          valor e vencimento iguais, documentos não usados em outra parcela;
//        - conflito → 409 com a lista, sem alterar nada;
//        - mesmo pedido repetido → 200 { ja_vinculado: true }, sem regravar;
//        - grava só os documentos na parcela e o vínculo no boleto; NÃO altera status/data de pagamento,
//          NÃO emite NF nem boleto; registra quem pediu e quem confirmou em vinculos_documentos.
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, normalizar, nomeCliente } from '@/lib/agenteApi';
import { avaliarVinculo } from '@/lib/vinculoDocumentos.mjs';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

const soDigitos = (s) => String(s || '').replace(/\D/g, '');

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'cobrancas');
  if (fora) return fora;
  const termo = normalizar(new URL(request.url).searchParams.get('q'));
  if (!termo) return Response.json({ error: 'informe ?q= com o cliente' }, { status: 400 });

  const { data: clientes } = await supabaseAdmin.from('clientes').select('id, apelido, nome, cnpj');
  const achados = (clientes || []).filter(c => normalizar(c.apelido).includes(termo) || normalizar(c.nome).includes(termo));
  if (achados.length !== 1) {
    return Response.json({ encontrados: achados.length, clientes: achados.map(c => ({ apelido: c.apelido, razao_social: c.nome })), mensagem: achados.length ? 'Mais de um cliente; especifique.' : 'Nenhum cliente encontrado.' });
  }
  const c = achados[0];
  const [{ data: contratos }, { data: boletos }] = await Promise.all([
    supabaseAdmin.from('contratos').select('id, titulo, status, arquivado, parcelas(id, valor, data_vencimento, status, nf_numero, boleto_numero, inter_codigo_solicitacao)').eq('cliente_id', c.id),
    supabaseAdmin.from('inter_cobrancas').select('id, seu_numero, nosso_numero, situacao, data_vencimento, valor_nominal, data_situacao, pagador_cpf_cnpj, parcela_id'),
  ]);
  const doc = soDigitos(c.cnpj);
  return Response.json({
    cliente: { apelido: nomeCliente(c), razao_social: c.nome, cnpj: c.cnpj },
    contratos: (contratos || []).filter(k => !k.arquivado).map(k => ({
      contrato_id: k.id, servico: k.titulo, status: k.status,
      parcelas: (k.parcelas || []).sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento)).map(p => ({
        parcela_id: p.id, valor: Number(p.valor), vencimento: p.data_vencimento, status: p.status,
        nf_numero: p.nf_numero, tem_boleto_inter: !!p.inter_codigo_solicitacao,
      })),
    })),
    boletos_inter: (boletos || []).filter(b => doc && soDigitos(b.pagador_cpf_cnpj).slice(0, 8) === doc.slice(0, 8)).map(b => ({
      inter_cobranca_id: b.id, seu_numero: b.seu_numero, situacao: b.situacao, valor: Number(b.valor_nominal),
      vencimento: b.data_vencimento, recebido_em: ['RECEBIDO', 'MARCADO_RECEBIDO'].includes(b.situacao) ? b.data_situacao : null,
      ja_vinculado: !!b.parcela_id,
    })),
  });
}

export async function POST(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  let b;
  try { b = await request.json(); } catch { return Response.json({ error: 'corpo JSON inválido' }, { status: 400 }); }
  for (const campo of ['contrato_id', 'parcela_id', 'inter_cobranca_id', 'nf_numero', 'solicitado_por', 'confirmado_por']) {
    if (!String(b[campo] || '').trim()) return Response.json({ error: `${campo} é obrigatório` }, { status: 400 });
  }

  // Registro de auditoria precisa existir antes de qualquer alteração
  const tabela = await supabaseAdmin.from('vinculos_documentos').select('id', { head: true, count: 'exact' }).limit(1);
  if (tabela.error) return Response.json({ error: 'registro de vínculos indisponível (rode migration_vinculos_documentos.sql)' }, { status: 500 });

  const nf = String(b.nf_numero).trim();
  const [{ data: contrato }, { data: parcela }, { data: boleto }] = await Promise.all([
    supabaseAdmin.from('contratos').select('id, status, arquivado, percentual_retencao, clientes(cnpj)').eq('id', b.contrato_id).maybeSingle(),
    supabaseAdmin.from('parcelas').select('id, contrato_id, valor, data_vencimento, status, nf_numero, boleto_numero, inter_codigo_solicitacao, retencao_issqn').eq('id', b.parcela_id).maybeSingle(),
    supabaseAdmin.from('inter_cobrancas').select('id, codigo_solicitacao, seu_numero, nosso_numero, data_emissao, data_vencimento, valor_nominal, pagador_cpf_cnpj, parcela_id, situacao').eq('id', b.inter_cobranca_id).maybeSingle(),
  ]);
  const [{ data: outrasComNF }, { data: outrasComBoleto }] = await Promise.all([
    supabaseAdmin.from('parcelas').select('id, nf_numero').not('nf_numero', 'is', null),
    boleto ? supabaseAdmin.from('parcelas').select('id').eq('inter_codigo_solicitacao', boleto.codigo_solicitacao) : { data: [] },
  ]);

  const r = avaliarVinculo({
    contrato: contrato && { ...contrato, cliente: contrato.clientes },
    parcela,
    boleto,
    nfNumero: nf,
    outrasComNF: (outrasComNF || []).filter(p => String(p.nf_numero).trim().replace(/^0+/, '') === nf.replace(/^0+/, '')),
    outrasComBoleto: outrasComBoleto || [],
  });
  if (r.conflitos.length) return Response.json({ vinculado: false, conflitos: r.conflitos }, { status: 409 });
  if (r.jaVinculado) return Response.json({ vinculado: true, ja_vinculado: true, mensagem: 'Esses documentos já estavam vinculados a essa parcela; nada foi alterado.' });

  // Grava só se a parcela ainda estiver como foi avaliada (evita corrida entre dois pedidos)
  let q = supabaseAdmin.from('parcelas').update(r.alteracoesParcela).eq('id', parcela.id);
  q = parcela.nf_numero ? q.eq('nf_numero', parcela.nf_numero) : q.is('nf_numero', null);
  q = parcela.inter_codigo_solicitacao ? q.eq('inter_codigo_solicitacao', parcela.inter_codigo_solicitacao) : q.is('inter_codigo_solicitacao', null);
  const { data: atualizadas, error: e1 } = await q.select('id');
  if (e1) return Response.json({ error: e1.message }, { status: 500 });
  if (!atualizadas?.length) return Response.json({ vinculado: false, conflitos: ['a parcela mudou durante o pedido; consulte de novo'] }, { status: 409 });

  if (Object.keys(r.alteracoesBoleto).length) {
    const { data: bAtual, error: e2 } = await supabaseAdmin.from('inter_cobrancas').update(r.alteracoesBoleto).eq('id', boleto.id).is('parcela_id', null).select('id');
    if (e2 || !bAtual?.length) {
      // Desfaz o que foi gravado na parcela para não deixar vínculo pela metade
      const reverter = Object.fromEntries(Object.keys(r.alteracoesParcela).map(k => [k, parcela[k] ?? null]));
      await supabaseAdmin.from('parcelas').update(reverter).eq('id', parcela.id);
      return Response.json({ vinculado: false, conflitos: [e2 ? e2.message : 'o boleto foi vinculado a outra parcela durante o pedido'] }, { status: 409 });
    }
  }

  await supabaseAdmin.from('vinculos_documentos').upsert({
    contrato_id: contrato.id, parcela_id: parcela.id, inter_cobranca_id: boleto.id, nf_numero: nf,
    origem: 'teco', solicitado_por: b.solicitado_por.trim(), confirmado_por: b.confirmado_por.trim(),
  }, { onConflict: 'parcela_id,inter_cobranca_id,nf_numero', ignoreDuplicates: true });

  const recebido = ['RECEBIDO', 'MARCADO_RECEBIDO'].includes(boleto.situacao);
  return Response.json({
    vinculado: true,
    alteracoes: r.alteracoesParcela,
    status_pagamento: parcela.status,
    observacao: recebido && parcela.status !== 'Paga'
      ? 'O boleto já foi pago no Inter: a sincronização diária registra o pagamento nesta parcela.'
      : undefined,
  });
}
