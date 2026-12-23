// Ao marcar um reembolso ou comissão de prospecção como pago: procura o pagamento já lançado (conta a pagar paga,
// normalmente o Pix que veio do extrato) para a mesma pessoa, com valor que bate, depois do pedido.
// Usado pela tela de Reembolsos e pelo Teco (/api/agente/reembolsos). Funções puras — testes em tests/reembolsoPagamento.test.mjs.

const PAGAS = ['Pago', 'Conciliado'];
const PARADAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const palavras = (s) => norm(s).split(/[^a-z0-9]+/).filter(p => p.length > 2 && !PARADAS.has(p));
const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);

// Categoria do plano onde o pagamento deve ficar
export const CATEGORIA_DO_TIPO = { reembolso: 'Reembolsos', comissao: 'Prospecção', prospeccao: 'Prospecção' };

// "Renata Chianca" (painel) × "Renata Domingos De Lira Chianca" (banco): mesmo primeiro nome e, se a pessoa tiver
// sobrenome no painel, algum sobrenome em comum
export function mesmaPessoa(nomePessoa, favorecido) {
  const p = palavras(nomePessoa), f = new Set(palavras(favorecido));
  if (!p.length || !f.has(p[0])) return false;
  return p.length === 1 || p.slice(1).some(x => f.has(x));
}

// item: { tipo: 'reembolso'|'comissao'|'prospeccao', pessoa, valor, desde (data do pedido/comissão) }
// vinculos: { conta_id: 'descrição do que já está ligado a ela' }
// categoriasAlvo: ids de Reembolsos/Prospecção — pagamento de valor diferente só entra se estiver sem categoria, numa
// delas ou falar de reembolso/prospecção na descrição (senão salário da mesma pessoa vira candidato)
// → [{ conta, relacao: 'exato'|'bruto'|'maior'|'menor', data, ja_ligada? }] — os mais prováveis primeiro
export function candidatosPagamento(item, contas, { hoje, vinculos = {}, categoriasAlvo = null, folgaDias = 15, limite = 6 } = {}) {
  const pareceDoTipo = (c) => !categoriasAlvo || !c.categoria_id || categoriasAlvo.has(c.categoria_id) || /reembols|prospec|comiss/i.test(norm(`${c.descricao} ${c.observacao}`));
  const v = Number(item.valor) || 0;
  const desde = item.desde ? String(item.desde).slice(0, 10) : null;
  const ordem = { exato: 0, bruto: 1, maior: 2, menor: 3 };
  return contas
    .filter(c => PAGAS.includes(c.status) && mesmaPessoa(item.pessoa, c.favorecido))
    .map(c => ({ c, data: String(c.data_pagamento || c.vencimento || '').slice(0, 10) }))
    .filter(({ data }) => data && (!desde || dias(data, desde) >= -folgaDias) && (!hoje || data <= hoje))
    .map(({ c, data }) => {
      const cv = Number(c.valor_pago ?? c.valor) || 0;
      const relacao = Math.abs(cv - v) < 0.01 ? 'exato'
        : item.tipo !== 'reembolso' && Math.abs(cv * 0.85 - v) < 0.02 ? 'bruto' // comissão paga sem descontar os 15%
          : cv > v ? 'maior' : 'menor';
      return { conta: c, relacao, data, ...(vinculos[c.id] ? { ja_ligada: vinculos[c.id] } : {}) };
    })
    .filter(x => x.relacao !== 'menor' || Number(x.conta.valor_pago ?? x.conta.valor) >= v * 0.5)
    .filter(x => ['exato', 'bruto'].includes(x.relacao) || pareceDoTipo(x.conta))
    .sort((a, b) => (ordem[a.relacao] - ordem[b.relacao]) || (!!a.ja_ligada - !!b.ja_ligada)
      || Math.abs(dias(a.data, desde || a.data)) - Math.abs(dias(b.data, desde || b.data)))
    .slice(0, limite);
}

export const textoRelacao = {
  exato: 'mesmo valor',
  bruto: 'valor sem o desconto de 15%',
  maior: 'valor maior — pode ter pago outras coisas junto',
  menor: 'valor menor — pagamento parcial?',
};
