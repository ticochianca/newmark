// Cadastro de clientes a partir do CNPJ (dados da Receita) e leitura de CNPJ/e-mails em documentos
// (NF de serviço ou cartão CNPJ). Usado pelo Teco, pela tela de Clientes e pelas pendências do Inter.
import { consultarCnpj, formatarCnpj, soDigitos } from '@/lib/cnpj';

// Dados da Receita no formato das colunas de "clientes"
export async function dadosReceita(cnpj) {
  const r = await consultarCnpj(cnpj);
  if (!r.ok) return { ok: false, erro: r.erro };
  const d = r.dados;
  return {
    ok: true,
    situacao: d.situacao,
    email_receita: d.email,
    cliente: {
      nome: d.razao_social,
      apelido_sugerido: d.nome_fantasia || null,
      cnpj: formatarCnpj(cnpj),
      endereco: d.endereco,
      numero_endereco: d.numero_endereco,
      complemento_endereco: d.complemento_endereco,
      bairro: d.bairro,
      cidade: d.cidade,
      estado: d.estado,
      cep: d.cep,
      telefone: d.telefone,
    },
  };
}

// Procura um cliente já cadastrado com o mesmo CNPJ (comparando só os dígitos)
export async function clientePorCnpj(supabaseAdmin, cnpj) {
  const d = soDigitos(cnpj);
  const { data } = await supabaseAdmin.from('clientes').select('id, apelido, nome, cnpj, email_cobranca, status');
  return (data || []).find(c => soDigitos(c.cnpj) === d) || null;
}

// Cria o cliente com os dados da Receita. Não duplica: se o CNPJ já existe, devolve o existente.
// Retorna { criado, existente, cliente, faltando, avisos } ou { erro }.
export async function criarClienteDoCnpj(supabaseAdmin, { cnpj, apelido, emails = [], status = 'Prospect', observacoes }) {
  const d = soDigitos(cnpj);
  if (d.length !== 14) return { erro: 'CNPJ deve ter 14 dígitos' };

  const existente = await clientePorCnpj(supabaseAdmin, d);
  if (existente) return { criado: false, existente: true, cliente: existente, faltando: [], avisos: ['Este CNPJ já está cadastrado.'] };

  const avisos = [];
  const receita = await dadosReceita(d);
  if (!receita.ok) avisos.push(`${receita.erro}: preencha razão social e endereço manualmente.`);
  else if (receita.situacao && receita.situacao !== 'ATIVA') avisos.push(`Situação do CNPJ na Receita: ${receita.situacao}.`);
  const c = receita.ok ? receita.cliente : { cnpj: formatarCnpj(d) };

  const listaEmails = emails.map(e => String(e).trim()).filter(Boolean);
  const registro = {
    nome: c.nome || (apelido || '').trim() || 'Cliente sem razão social',
    apelido: (apelido || '').trim() || c.apelido_sugerido || c.nome || null,
    cnpj: c.cnpj,
    email_cobranca: listaEmails.join(', ') || null,
    status,
    endereco: c.endereco || null,
    numero_endereco: c.numero_endereco || null,
    complemento_endereco: c.complemento_endereco || null,
    bairro: c.bairro || null,
    cidade: c.cidade || null,
    estado: c.estado || null,
    cep: c.cep || null,
    telefone: c.telefone || null,
    observacoes: observacoes || null,
  };
  const { data, error } = await supabaseAdmin.from('clientes').insert(registro).select('id, apelido, nome, cnpj, email_cobranca, status').single();
  if (error) return { erro: 'erro ao cadastrar cliente: ' + error.message };

  const faltando = [];
  if (!registro.email_cobranca) faltando.push('e-mail de cobrança');
  if (!receita.ok) faltando.push('razão social e endereço');
  return { criado: true, existente: false, cliente: data, faltando, avisos, email_receita: receita.ok ? receita.email_receita : null };
}

// Lê CNPJ e e-mails de um documento em texto.
// NF de serviço: o cliente é o TOMADOR (o primeiro CNPJ da nota é o da Newmark, emitente).
// Cartão CNPJ: o CNPJ da empresa é o primeiro do documento.
const RE_CNPJ = /\b\d{2}\.?\d{3}\.?\d{3}\s*\/?\s*\d{4}\s*-?\s*\d{2}\b/g;
const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export function extrairDadosDocumento(texto) {
  const t = (texto || '').normalize('NFC');
  const ehCartao = /COMPROVANTE\s+DE\s+INSCRI[ÇC][ÃA]O/i.test(t) || /CADASTRO\s+NACIONAL\s+DA\s+PESSOA\s+JUR[ÍI]DICA/i.test(t);
  const idxTomador = t.search(/TOMADOR\s*(?:DO\s*SERVI[ÇC]O|[\/\\]\s*ADQUIRENTE)/i);
  const ehNF = !ehCartao && (idxTomador >= 0 || /NFS-?e|NOTA\s+FISCAL/i.test(t));

  // Na NF, procura a partir da seção do tomador; no cartão, no documento todo
  const inicio = ehNF && idxTomador >= 0 ? idxTomador : 0;
  // Fim da seção do tomador: próxima seção conhecida (intermediário / serviço / valores)
  let trecho = t.slice(inicio);
  if (ehNF && idxTomador >= 0) {
    const fim = trecho.slice(10).search(/INTERMEDI[ÁA]RIO|DISCRIMINA[ÇC][ÃA]O|SERVI[ÇC]O\s+PRESTADO|DESCRI[ÇC][ÃA]O\s+DO\s+SERVI|VALOR\s+(?:TOTAL|DO\s+SERVI)/i);
    if (fim > 0) trecho = trecho.slice(0, fim + 10);
  }

  const cnpjs = [...new Set((trecho.match(RE_CNPJ) || []).map(soDigitos).filter(c => c.length === 14))];
  const emails = [...new Set((trecho.match(RE_EMAIL) || []).map(e => e.toLowerCase()))];
  return {
    tipo: ehCartao ? 'cartao_cnpj' : ehNF ? 'nf' : 'desconhecido',
    cnpj: cnpjs[0] || null,
    emails,
  };
}
