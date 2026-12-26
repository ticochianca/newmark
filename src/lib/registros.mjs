// Registros (atas de reunião e políticas): regras puras usadas pela tela e pelas rotas do Teco.

// minúsculas e sem acento, para a busca
export const normalizarTexto = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const texto = (v) => String(v ?? '').trim();
export const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;

// Lista de textos: aceita array ou texto com um item por linha (tira marcador "- ", "• ", "* ")
export function lerLista(v) {
  const l = Array.isArray(v) ? v : String(v ?? '').split('\n');
  return l.map(x => texto(x).replace(/^[-•*]\s+/, '')).filter(Boolean);
}

// Próximos passos: [{ texto, responsavel, prazo, feito }]; aceita também só o texto
export function lerPassos(v) {
  const l = Array.isArray(v) ? v : lerLista(v);
  return l.map(x => (x && typeof x === 'object' ? x : { texto: x }))
    .map(x => ({ texto: texto(x.texto), responsavel: texto(x.responsavel) || null, prazo: texto(x.prazo) || null, feito: x.feito === true }))
    .filter(x => x.texto);
}

// Campos da ata prontos para gravar. parcial: só os que vieram (correção). → { dados } ou { erro }
export function montarAta(b, { parcial = false } = {}) {
  const veio = (k) => !parcial || b[k] !== undefined;
  const d = {};
  if (veio('titulo')) { d.titulo = texto(b.titulo); if (!d.titulo) return { erro: 'informe o titulo da reunião' }; }
  if (veio('data_reuniao')) { d.data_reuniao = texto(b.data_reuniao); if (!dataValida(d.data_reuniao)) return { erro: 'informe data_reuniao (data da reunião) no formato YYYY-MM-DD' }; }
  if (veio('participantes')) d.participantes = (Array.isArray(b.participantes) ? b.participantes : String(b.participantes ?? '').split(/[,;\n]/)).map(texto).filter(Boolean);
  for (const k of ['resumo', 'observacoes']) if (veio(k)) d[k] = texto(b[k]) || null;
  for (const k of ['decisoes', 'pontos_abertos']) if (veio(k)) d[k] = lerLista(b[k]);
  if (veio('proximos_passos')) {
    d.proximos_passos = lerPassos(b.proximos_passos);
    const ruim = d.proximos_passos.find(p => p.prazo && !dataValida(p.prazo));
    if (ruim) return { erro: `prazo inválido em "${ruim.texto}": use YYYY-MM-DD` };
  }
  if (!parcial && !d.resumo && !d.observacoes && !d.decisoes.length && !d.pontos_abertos.length && !d.proximos_passos.length) {
    return { erro: 'a ata está vazia: informe resumo, decisoes, pontos_abertos, proximos_passos ou observacoes' };
  }
  return { dados: d };
}

const linhas = (t) => String(t ?? '').replace(/\r\n?/g, '\n').split('\n').map(l => l.trimEnd());

// Linha do tempo: reuniões (na data da reunião) e versões de políticas (no dia em que foram salvas, horário de Brasília),
// da mais recente para a mais antiga → [{ mes: 'YYYY-MM', itens: [{ tipo: 'ata'|'politica', data, ata | versao }] }]
export function linhaDoTempo({ atas = [], versoes = [] }) {
  const dia = (t) => new Date(Date.parse(t) - 3 * 3600000).toISOString().slice(0, 10);
  const itens = [
    ...atas.map(ata => ({ tipo: 'ata', data: ata.data_reuniao, ordem: ata.created_at, ata })),
    ...versoes.map(versao => ({ tipo: 'politica', data: dia(versao.created_at), ordem: versao.created_at, versao })),
  ].sort((a, b) => b.data.localeCompare(a.data) || String(b.ordem).localeCompare(String(a.ordem)));
  const meses = [];
  for (const { ordem: _ordem, ...it } of itens) {
    const mes = it.data.slice(0, 7);
    if (meses[meses.length - 1]?.mes !== mes) meses.push({ mes, itens: [] });
    meses[meses.length - 1].itens.push(it);
  }
  return meses;
}

// Diferença linha a linha entre dois textos → [{ tipo: 'igual'|'saiu'|'entrou', texto }]
export function compararTextos(antes, depois) {
  const a = linhas(antes), b = linhas(depois);
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fa = a.length, fb = b.length;
  while (fa > ini && fb > ini && a[fa - 1] === b[fb - 1]) { fa--; fb--; }
  const x = a.slice(ini, fa), y = b.slice(ini, fb);
  // maior subsequência comum do miolo
  const t = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const meio = [];
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { meio.push({ tipo: 'igual', texto: x[i] }); i++; j++; }
    else if (j >= y.length || (i < x.length && t[i + 1][j] >= t[i][j + 1])) meio.push({ tipo: 'saiu', texto: x[i++] });
    else meio.push({ tipo: 'entrou', texto: y[j++] });
  }
  const igual = (l) => l.map(texto => ({ tipo: 'igual', texto }));
  return [...igual(a.slice(0, ini)), ...meio, ...igual(a.slice(fa))];
}

// Resumo da diferença para o Teco: só as linhas com texto que entraram e saíram
export function mudancasDoTexto(antes, depois) {
  const d = compararTextos(antes, depois).filter(l => l.texto.trim());
  return { entrou: d.filter(l => l.tipo === 'entrou').map(l => l.texto), saiu: d.filter(l => l.tipo === 'saiu').map(l => l.texto) };
}

// Texto novo bem menor que o vigente: em geral é um trecho mandado no lugar do texto inteiro
export const pareceTrecho = (antes, depois) => texto(antes).length > 200 && texto(depois).length < texto(antes).length * 0.6;

// Texto simples com marcação leve (# título, - lista, 1. lista, **negrito**) → blocos para a tela
export function blocosDoTexto(t) {
  const out = [];
  for (const l of linhas(t)) {
    const s = l.trim();
    const ult = out[out.length - 1];
    let m;
    if (!s) { out.push({ tipo: 'vazio' }); continue; }
    if ((m = s.match(/^(#{1,4})\s+(.*)$/))) { out.push({ tipo: 'titulo', nivel: m[1].length, texto: m[2] }); continue; }
    if ((m = s.match(/^[-•*]\s+(.*)$/))) { if (ult?.tipo === 'lista') ult.itens.push(m[1]); else out.push({ tipo: 'lista', itens: [m[1]] }); continue; }
    if ((m = s.match(/^(\d+)[.)]\s+(.*)$/))) { if (ult?.tipo === 'numerada') ult.itens.push(m[2]); else out.push({ tipo: 'numerada', inicio: Number(m[1]), itens: [m[2]] }); continue; }
    if (ult?.tipo === 'paragrafo') ult.linhas.push(s); else out.push({ tipo: 'paragrafo', linhas: [s] });
  }
  return out.filter(b => b.tipo !== 'vazio');
}
export const partesNegrito = (s) => s.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map(p => (/^\*\*[^*]+\*\*$/.test(p) ? { forte: true, texto: p.slice(2, -2) } : { texto: p }));
