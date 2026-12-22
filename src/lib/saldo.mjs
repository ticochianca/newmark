// Saldo da conta no Inter, dia a dia. O Inter dá o saldo do fim de um dia (GET /banking/v2/saldo?dataSaldo=);
// o dos dias anteriores sai voltando pelas movimentações do extrato — uma consulta só para o período todo.
// Investimentos: a API PJ do Inter não informa a posição aplicada, só as aplicações e os resgates que passam pela conta.

const arred = (v) => Math.round(v * 100) / 100;

// Hoje no fuso de Brasília (o servidor roda em UTC)
export const hojeBrasil = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600000).toISOString().slice(0, 10);

// itens: [{ data: 'YYYY-MM-DD', tipo: 'entrada'|'saida', valor }], saldoFinal: saldo no fim de `ate`.
// Devolve { inicial (antes do 1º dia do período), final, dias: [{ data, entradas, saidas, saldo }] (só dias com
// movimento, do mais novo para o mais antigo), porDia: { data: saldo no fim do dia } }.
export function saldosDiarios(itens, saldoFinal) {
  const mov = {};
  for (const i of itens) {
    const m = (mov[i.data] ||= { entradas: 0, saidas: 0 });
    if (i.tipo === 'entrada') m.entradas += Number(i.valor) || 0; else m.saidas += Number(i.valor) || 0;
  }
  const dias = [];
  let saldo = Number(saldoFinal);
  for (const data of Object.keys(mov).sort().reverse()) {
    const { entradas, saidas } = mov[data];
    dias.push({ data, entradas: arred(entradas), saidas: arred(saidas), saldo: arred(saldo) });
    saldo = saldo - entradas + saidas;
  }
  return { inicial: arred(saldo), final: arred(Number(saldoFinal)), dias, porDia: Object.fromEntries(dias.map(d => [d.data, d.saldo])) };
}

// Aplicações (saída) e resgates (entrada) de investimento que aparecem no extrato
export function movimentosInvestimento(itens) {
  const inv = itens.filter(i => i.tipo_transacao === 'INVESTIMENTO');
  const soma = (t) => arred(inv.filter(i => i.tipo === t).reduce((s, i) => s + Number(i.valor), 0));
  return {
    aplicado: soma('saida'),
    resgatado: soma('entrada'),
    movimentos: inv.map(i => ({ data: i.data, tipo: i.tipo === 'saida' ? 'aplicacao' : 'resgate', valor: Number(i.valor), produto: i.descricao || i.titulo })),
  };
}

// Saldo no fim de cada data, voltando a partir do saldo de hoje: saldo(d) = saldoHoje − movimentos depois de d.
// itens precisam cobrir do dia seguinte à data mais antiga até hoje.
export function saldoNasDatas(itens, saldoHoje, datas) {
  const assinado = itens.map(i => ({ data: i.data, v: (i.tipo === 'entrada' ? 1 : -1) * (Number(i.valor) || 0) }));
  return Object.fromEntries(datas.map(d => [d, arred(Number(saldoHoje) - assinado.filter(i => i.data > d).reduce((t, i) => t + i.v, 0))]));
}
