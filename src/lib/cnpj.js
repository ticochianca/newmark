// Consulta de CNPJ na base pública da Receita (via BrasilAPI) e utilitários de formatação.
export const soDigitos = (s) => String(s || '').replace(/\D/g, '');

export const formatarCnpj = (doc) => {
  const d = soDigitos(doc);
  return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : doc;
};

const titulo = (s) => (s || '').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

// Retorna { ok: true, dados } ou { ok: false, erro }
export async function consultarCnpj(cnpj) {
  const d = soDigitos(cnpj);
  if (d.length !== 14) return { ok: false, erro: 'CNPJ deve ter 14 dígitos' };
  try {
    // A BrasilAPI recusa (403) requisições sem User-Agent
    const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${d}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': 'newmark-painel/1.0', Accept: 'application/json' },
    });
    if (res.status === 404) return { ok: false, erro: 'CNPJ não encontrado na Receita' };
    if (!res.ok) return { ok: false, erro: `consulta à Receita falhou (${res.status})` };
    const r = await res.json();
    const logradouro = [r.descricao_tipo_de_logradouro, r.logradouro].filter(Boolean).join(' ');
    return {
      ok: true,
      dados: {
        razao_social: r.razao_social,
        nome_fantasia: r.nome_fantasia || null,
        situacao: r.descricao_situacao_cadastral,
        endereco: logradouro ? titulo(logradouro) : null,
        numero_endereco: r.numero || null,
        complemento_endereco: r.complemento || null,
        bairro: r.bairro ? titulo(r.bairro) : null,
        cidade: r.municipio ? titulo(r.municipio) : null,
        estado: r.uf || null,
        cep: r.cep ? soDigitos(r.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2') : null,
        telefone: r.ddd_telefone_1 || null,
        email: r.email || null,
      },
    };
  } catch (e) {
    return { ok: false, erro: 'consulta à Receita indisponível: ' + e.message };
  }
}
