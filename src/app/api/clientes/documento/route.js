// POST /api/clientes/documento  (multipart: file = PDF da NF ou do cartão CNPJ)
// Lê o CNPJ do cliente (tomador, na NF) e os e-mails do documento e completa com os dados da Receita.
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';
import { extrairDadosDocumento, dadosReceita, clientePorCnpj } from '@/lib/clientesCadastro';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function POST(request) {
  const negado = await exigirLogin(request, { areas: ['clientes'], nivel: 'alterar' });
  if (negado) return negado;
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!file) return Response.json({ error: 'Envie o PDF da NF ou do cartão CNPJ.' }, { status: 400 });
    const { text } = await pdfParse(Buffer.from(await file.arrayBuffer()));
    const lido = extrairDadosDocumento(text);
    if (!lido.cnpj) return Response.json({ error: 'Não encontrei um CNPJ nesse documento. Confira se é a NF ou o cartão CNPJ em PDF (não digitalizado como imagem).', tipo: lido.tipo }, { status: 422 });

    const existente = await clientePorCnpj(supabaseAdmin, lido.cnpj);
    const receita = await dadosReceita(lido.cnpj);
    return Response.json({
      tipo: lido.tipo,
      cnpj: lido.cnpj,
      emails: lido.emails,
      existente,
      receita: receita.ok ? receita : null,
      aviso: receita.ok ? undefined : receita.erro,
    });
  } catch (e) {
    return Response.json({ error: 'Não consegui ler o PDF: ' + e.message }, { status: 500 });
  }
}
