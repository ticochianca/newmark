// GET /api/agente/documentos?q=<cliente>&mes=YYYY-MM   (mes = mês de VENCIMENTO, padrão: mês atual)
// GET /api/agente/documentos?q=<cliente>&competencia=YYYY-MM   (filtra pelo mês do serviço prestado)
// Situação de NF, boleto e envio do e-mail de cobrança de cada parcela.
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, hojeISO, competencia, nomeCliente, casaCliente, normalizar } from '@/lib/agenteApi';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

const fimDoMes = (ym) => {
  const [a, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().split('T')[0];
};
const somaMes = (ym, n) => {
  const d = new Date(ym + '-01T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'cobrancas');
  if (fora) return fora;

  const sp = new URL(request.url).searchParams;
  const termo = normalizar(sp.get('q'));
  const comp = sp.get('competencia');
  const mes = sp.get('mes') || (comp ? null : hojeISO().slice(0, 7));
  const ref = comp || mes;
  if (!/^\d{4}-\d{2}$/.test(ref)) return Response.json({ error: 'mes/competencia devem estar no formato YYYY-MM' }, { status: 400 });

  // Competência fica no mês do vencimento ou no anterior: busca uma janela e filtra depois
  const inicio = `${ref}-01`;
  const fim = comp ? fimDoMes(somaMes(ref, 1)) : fimDoMes(ref);

  const { data, error } = await supabaseAdmin
    .from('parcelas')
    .select('valor, status, data_vencimento, data_original, data_pagamento, forma_pagamento, nf_numero, data_emissao_nf, nf_arquivo_url, boleto_numero, boleto_arquivo_url, data_emissao_boleto, email_enviado, email_enviado_em, aguardando_confirmacao_emissao, contratos(titulo, cobranca_mesmo_mes, congelado, clientes(apelido, nome, email_cobranca))')
    .gte('data_vencimento', inicio)
    .lte('data_vencimento', fim)
    .order('data_vencimento', { ascending: true });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const parcelas = (data || [])
    .filter(p => casaCliente(p.contratos?.clientes, termo))
    .map(p => ({ p, comp: competencia(p, p.contratos) }))
    .filter(({ comp: c }) => !comp || c === comp)
    .map(({ p, comp: c }) => ({
      cliente: nomeCliente(p.contratos?.clientes),
      servico: p.contratos?.titulo,
      valor: Number(p.valor),
      competencia: c,
      vencimento: p.data_vencimento,
      status: p.status,
      pago_em: p.data_pagamento,
      forma_pagamento: p.forma_pagamento,
      nf: {
        numero: p.nf_numero,
        emitida: !!p.nf_numero,
        arquivo_anexado: !!p.nf_arquivo_url,
        data_emissao: p.data_emissao_nf,
        aguardando_confirmacao_emissao: !!p.aguardando_confirmacao_emissao,
      },
      boleto: {
        numero: p.boleto_numero,
        arquivo_anexado: !!p.boleto_arquivo_url,
        data_emissao: p.data_emissao_boleto,
      },
      email_cobranca: {
        enviado: !!p.email_enviado,
        enviado_em: p.email_enviado_em,
        destinatario_cadastrado: !!p.contratos?.clientes?.email_cobranca,
      },
    }));

  return Response.json({
    filtro: comp ? { competencia: comp } : { mes_vencimento: mes },
    cliente_buscado: termo || null,
    encontrados: parcelas.length,
    mensagem: parcelas.length === 0 ? 'Nenhuma parcela encontrada com esse filtro (cliente/mês).' : undefined,
    parcelas,
  });
}
