// Leitura de pedidos com arquivo (JSON com base64 ou multipart/form-data) e gravação no Storage "documentos".
// Usado pelas rotas do Teco (reembolsos, contas a pagar) e do painel.

export const TIPOS_ARQUIVO = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', webp: 'image/webp' };
export const MAX_ARQUIVO = 10 * 1024 * 1024;

// Devolve { campos, arquivos: { nome_do_campo: { buffer, ext, tipo } } }.
// No JSON, um arquivo vai como "<campo>_base64" + "<campo>_nome" (ex.: comprovante_base64 + comprovante_nome).
export async function lerPedido(request, camposArquivo = []) {
  const ct = request.headers.get('content-type') || '';
  const arquivos = {};
  if (ct.includes('multipart/form-data')) {
    const fd = await request.formData();
    const campos = Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string'));
    for (const nome of camposArquivo) {
      const f = fd.get(nome);
      if (f && typeof f !== 'string' && f.size) {
        arquivos[nome] = { buffer: Buffer.from(await f.arrayBuffer()), ext: (f.name.split('.').pop() || '').toLowerCase(), tipo: f.type };
      }
    }
    return { campos, arquivos };
  }
  const campos = await request.json();
  for (const nome of camposArquivo) {
    if (campos[`${nome}_base64`]) {
      const ext = String(campos[`${nome}_nome`] || '').split('.').pop().toLowerCase();
      arquivos[nome] = { buffer: Buffer.from(String(campos[`${nome}_base64`]).replace(/^data:[^,]+,/, ''), 'base64'), ext, tipo: TIPOS_ARQUIVO[ext] };
    }
  }
  return { campos, arquivos };
}

export function validarArquivo(arq, rotulo = 'arquivo') {
  if (!arq) return null;
  if (!TIPOS_ARQUIVO[arq.ext]) return `${rotulo} deve ser PDF, JPG, PNG, HEIC ou WEBP`;
  if (arq.buffer.length > MAX_ARQUIVO) return `${rotulo} maior que 10 MB`;
  return null;
}

// Grava no bucket "documentos" e devolve a URL pública (ou lança erro)
export async function salvarArquivo(supabaseAdmin, caminhoSemExt, arq) {
  const path = `${caminhoSemExt}.${arq.ext}`;
  const { error } = await supabaseAdmin.storage.from('documentos')
    .upload(path, arq.buffer, { contentType: arq.tipo || TIPOS_ARQUIVO[arq.ext] || 'application/octet-stream', upsert: true });
  if (error) throw error;
  return supabaseAdmin.storage.from('documentos').getPublicUrl(path).data.publicUrl;
}
