// GET /api/agente/cnpj?cnpj=<cnpj>
// Diz se o CNPJ já é cliente (e quais contratos tem) ou traz os dados da Receita — para o Teco
// perguntar só o que falta antes de lançar uma proposta fechada.
// Todo GET leva ?para=<quem perguntou>; o que cada pessoa recebe é definido na tela Usuários (src/lib/tecoAcesso.js).
import { supabaseAdmin, verificarChave, nomeCliente } from '@/lib/agenteApi';
import { consultarCnpj, soDigitos } from '@/lib/cnpj';
import { acessoDaConsulta } from '@/lib/tecoAcesso';

export async function GET(request) {
  const negado = verificarChave(request);
  if (negado) return negado;
  const { negado: fora } = await acessoDaConsulta(request, 'clientes');
  if (fora) return fora;

  const cnpj = soDigitos(new URL(request.url).searchParams.get('cnpj'));
  if (cnpj.length !== 14) return Response.json({ error: 'informe ?cnpj= com 14 dígitos' }, { status: 400 });

  const { data: clientes, error } = await supabaseAdmin.from('clientes').select('id, apelido, nome, cnpj, email_cobranca, status, contratos(titulo, status, arquivado)');
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const cliente = (clientes || []).find(c => soDigitos(c.cnpj) === cnpj);
  if (cliente) {
    return Response.json({
      cadastrado: true,
      cliente: {
        apelido: nomeCliente(cliente),
        razao_social: cliente.nome,
        emails_cobranca: cliente.email_cobranca,
        status: cliente.status,
        contratos: (cliente.contratos || []).filter(k => !k.arquivado).map(k => ({ servico: k.titulo, status: k.status })),
      },
    });
  }

  const receita = await consultarCnpj(cnpj);
  return Response.json({ cadastrado: false, receita: receita.ok ? receita.dados : null, aviso: receita.ok ? undefined : receita.erro });
}
