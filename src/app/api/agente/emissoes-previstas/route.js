// GET /api/agente/emissoes-previstas?mes=YYYY-MM  (padrão: próximo mês)
// Parcelas em aberto com vencimento no mês — mesmo critério da tela de Emissões.
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, competencia, STATUS_FECHADOS } from '@/lib/agenteApi';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'cobrancas');
  if (fora) return fora;

  let mes = new URL(request.url).searchParams.get('mes');
  if (!mes) {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + 1);
    mes = d.toISOString().slice(0, 7);
  }
  if (!/^\d{4}-\d{2}$/.test(mes)) return Response.json({ error: 'mes deve estar no formato YYYY-MM' }, { status: 400 });

  const [ano, mm] = mes.split('-').map(Number);
  const inicio = `${mes}-01`;
  const fim = new Date(Date.UTC(ano, mm, 0)).toISOString().split('T')[0];

  const { data, error } = await supabaseAdmin
    .from('parcelas')
    .select('*, contratos(titulo, cobranca_mesmo_mes, congelado, arquivado, clientes(apelido, nome))')
    .gte('data_vencimento', inicio)
    .lte('data_vencimento', fim)
    .not('status', 'in', STATUS_FECHADOS)
    .order('data_vencimento', { ascending: true });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const parcelas = (data || [])
    .filter(p => !p.contratos?.congelado && !p.contratos?.arquivado)
    .map(p => ({
      cliente: p.contratos?.clientes?.apelido || p.contratos?.clientes?.nome,
      razao_social: p.contratos?.clientes?.nome,
      servico: p.contratos?.titulo,
      valor: Number(p.valor),
      vencimento: p.data_vencimento,
      competencia: competencia(p, p.contratos),
      nf_emitida: !!p.nf_numero,
      aguardando_confirmacao_emissao: !!p.aguardando_confirmacao_emissao,
    }))
    .sort((a, b) => (a.cliente || '').localeCompare(b.cliente || ''));

  // Agrupa por cliente: uma linha por cliente com o valor total previsto no mês
  const porCliente = {};
  parcelas.forEach(p => {
    if (!porCliente[p.cliente]) porCliente[p.cliente] = { cliente: p.cliente, razao_social: p.razao_social, valor: 0, parcelas: [] };
    porCliente[p.cliente].valor += p.valor;
    porCliente[p.cliente].parcelas.push(p);
  });

  return Response.json({
    mes,
    total: parcelas.reduce((s, p) => s + p.valor, 0),
    quantidade_clientes: Object.keys(porCliente).length,
    clientes: Object.values(porCliente),
  });
}
