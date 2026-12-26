import { createClient } from '@supabase/supabase-js';
import { exigirLogin } from '@/lib/authApi';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export async function POST(request) {
  const negado = await exigirLogin(request, { areas: ['emissoes'], nivel: 'alterar' });
  if (negado) return negado;

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const parcelaId = formData.get('parcelaId');
    const tipo = formData.get('tipo'); // 'nf' ou 'boleto'

    if (!file || !parcelaId || !tipo) {
      return Response.json({ error: 'Parâmetros inválidos' }, { status: 400 });
    }

    const ext = file.name.split('.').pop().toLowerCase();
    const path = `parcelas/${parcelaId}/${tipo}.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());

    const { error: uploadError } = await supabaseAdmin.storage
      .from('documentos')
      .upload(path, buffer, {
        contentType: file.type || 'application/octet-stream',
        upsert: true,
      });

    if (uploadError) throw uploadError;

    const { data: urlData } = supabaseAdmin.storage
      .from('documentos')
      .getPublicUrl(path);

    return Response.json({ url: urlData.publicUrl });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
