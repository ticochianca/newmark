// Cliente mínimo da API de Cobrança v3 do Banco Inter (somente leitura).
// Autenticação: OAuth2 client_credentials + certificado mTLS (.crt/.key emitidos pelo Inter).
// Variáveis de ambiente:
//   INTER_CLIENT_ID, INTER_CLIENT_SECRET
//   INTER_CERT_BASE64, INTER_KEY_BASE64   (conteúdo dos arquivos .crt e .key em base64)
//   INTER_CONTA_CORRENTE                  (opcional; só se a aplicação tiver mais de uma conta)
import https from 'https';

// "Seu número" usado na planilha de emissão quando a parcela ainda não tem NF: identifica a parcela
// de forma única (até 15 caracteres, limite do Inter) para a sincronização achar o boleto depois
export const codigoParcela = (id) => 'P' + id.replace(/-/g, '').slice(0, 14).toUpperCase();

const BASE = 'https://cdpj.partners.bancointer.com.br';

const decode = (v) => (v ? Buffer.from(v, 'base64').toString('utf8') : null);

function agente() {
  const cert = decode(process.env.INTER_CERT_BASE64);
  const key = decode(process.env.INTER_KEY_BASE64);
  if (!cert || !key || !process.env.INTER_CLIENT_ID || !process.env.INTER_CLIENT_SECRET) {
    throw new Error('Credenciais do Inter não configuradas (INTER_CLIENT_ID, INTER_CLIENT_SECRET, INTER_CERT_BASE64, INTER_KEY_BASE64).');
  }
  return new https.Agent({ cert, key });
}

function requisicao(agent, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(BASE + path, { method, agent, headers }, res => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = data ? JSON.parse(data) : null; } catch { /* resposta não-JSON */ }
        if (res.statusCode >= 400) {
          const detalhe = json?.detail || json?.title || json?.message || data.slice(0, 300);
          reject(new Error(`Inter ${method} ${path.split('?')[0]} → ${res.statusCode}: ${detalhe}`));
        } else resolve(json);
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

// Token dura 1h e o Inter limita a emissão a poucas por minuto: guarda em memória (por escopo) enquanto a função estiver quente
const tokenCache = {};

async function obterToken(agent, scope) {
  const cache = tokenCache[scope];
  if (cache && cache.expiraEm > Date.now() + 60_000) return cache.token;
  const body = new URLSearchParams({
    client_id: process.env.INTER_CLIENT_ID,
    client_secret: process.env.INTER_CLIENT_SECRET,
    grant_type: 'client_credentials',
    scope,
  }).toString();
  const json = await requisicao(agent, 'POST', '/oauth/v2/token', {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
    body,
  });
  tokenCache[scope] = { token: json.access_token, expiraEm: Date.now() + (Number(json.expires_in) || 3600) * 1000 };
  return tokenCache[scope].token;
}

function cabecalhos(token) {
  const headers = { Authorization: `Bearer ${token}` };
  if (process.env.INTER_CONTA_CORRENTE) headers['x-conta-corrente'] = process.env.INTER_CONTA_CORRENTE;
  return headers;
}

// Lista todas as cobranças do período (todas as páginas).
// filtrarDataPor: EMISSAO | VENCIMENTO | PAGAMENTO
export async function listarCobrancas({ dataInicial, dataFinal, filtrarDataPor }) {
  const agent = agente();
  const headers = cabecalhos(await obterToken(agent, 'boleto-cobranca.read'));

  const itens = [];
  for (let pagina = 0; pagina < 50; pagina++) {
    const qs = new URLSearchParams({
      dataInicial,
      dataFinal,
      filtrarDataPor,
      'paginacao.itensPorPagina': '1000',
      'paginacao.paginaAtual': String(pagina),
    });
    const json = await requisicao(agent, 'GET', `/cobranca/v3/cobrancas?${qs}`, { headers });
    itens.push(...(json?.cobrancas || []));
    if (!json || json.ultimaPagina || (json.cobrancas || []).length === 0) break;
  }
  return itens;
}

// Transações do extrato no período (máx. 89 dias), com detalhes (pagador do Pix etc.). Requer o escopo extrato.read.
// tipoOperacao: 'C' (entradas), 'D' (saídas) ou omitido (todas).
// O Inter aceita no máximo 89 dias por consulta (o histórico em si vai bem mais longe): períodos maiores são
// divididos em janelas de até 89 dias e juntados, do mais antigo para o mais novo.
export const JANELA_EXTRATO = 89;
export function janelasDeDatas(dataInicio, dataFim, dias = JANELA_EXTRATO) {
  const out = [];
  let ini = new Date(dataInicio + 'T12:00:00Z');
  const fim = new Date(dataFim + 'T12:00:00Z');
  while (ini <= fim) {
    const ate = new Date(Math.min(ini.getTime() + dias * 86400000, fim.getTime()));
    out.push([ini.toISOString().slice(0, 10), ate.toISOString().slice(0, 10)]);
    ini = new Date(ate.getTime() + 86400000);
  }
  return out;
}

// O Inter limita consultas por minuto (429): espera e tenta de novo, até 3 vezes
const pausa = (ms) => new Promise(r => setTimeout(r, ms));
async function comEspera(fn) {
  for (let tentativa = 0; ; tentativa++) {
    try { return await fn(); } catch (e) {
      if (tentativa >= 3 || !/→ 429/.test(e.message)) throw e;
      await pausa([5000, 15000, 30000][tentativa]);
    }
  }
}

export async function listarExtrato({ dataInicio, dataFim, tipoOperacao }) {
  const janelas = janelasDeDatas(dataInicio, dataFim);
  if (janelas.length > 1) {
    const itens = [];
    for (const [a, b] of janelas) itens.push(...await comEspera(() => listarExtratoJanela({ dataInicio: a, dataFim: b, tipoOperacao })));
    return itens;
  }
  return comEspera(() => listarExtratoJanela({ dataInicio, dataFim, tipoOperacao }));
}

async function listarExtratoJanela({ dataInicio, dataFim, tipoOperacao }) {
  const agent = agente();
  const headers = cabecalhos(await obterToken(agent, 'extrato.read'));
  const itens = [];
  for (let pagina = 0; pagina < 50; pagina++) {
    const qs = new URLSearchParams({ dataInicio, dataFim, pagina: String(pagina), tamanhoPagina: '1000' });
    if (tipoOperacao) qs.set('tipoOperacao', tipoOperacao);
    const json = await requisicao(agent, 'GET', `/banking/v2/extrato/completo?${qs}`, { headers });
    itens.push(...(json?.transacoes || []));
    if (!json || json.ultimaPagina || (json.transacoes || []).length === 0) break;
  }
  return itens;
}

export const listarCreditosExtrato = ({ dataInicio, dataFim }) => listarExtrato({ dataInicio, dataFim, tipoOperacao: 'C' });

// Saldo da conta corrente. dataSaldo (YYYY-MM-DD) opcional: sem ela, o saldo de agora. Escopo extrato.read.
// Devolve { disponivel, bloqueadoCheque, bloqueadoJudicialmente, bloqueadoAdministrativo, limite }.
export async function consultarSaldo(dataSaldo) {
  const agent = agente();
  const headers = cabecalhos(await obterToken(agent, 'extrato.read'));
  const qs = dataSaldo ? `?dataSaldo=${dataSaldo}` : '';
  return comEspera(() => requisicao(agent, 'GET', `/banking/v2/saldo${qs}`, { headers }));
}


// ── Webhooks ────────────────────────────────────────────────────────────────
// Cobrança (boleto/bolePix pago, cancelado, expirado…): PUT/GET /cobranca/v3/cobrancas/webhook (boleto-cobranca.write/read)
// Pix recebido numa chave (pelo padrão do Bacen, só Pix com txid): PUT/GET /pix/v2/webhook/{chave} (webhook.write/read)
async function chamarWebhook(method, path, scope, corpo) {
  const agent = agente();
  const headers = cabecalhos(await obterToken(agent, scope));
  const body = corpo ? JSON.stringify(corpo) : undefined;
  if (body) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  return comEspera(() => requisicao(agent, method, path, { headers, body }));
}
export const configurarWebhookCobranca = (webhookUrl) => chamarWebhook('PUT', '/cobranca/v3/cobrancas/webhook', 'boleto-cobranca.write', { webhookUrl });
export const consultarWebhookCobranca = () => chamarWebhook('GET', '/cobranca/v3/cobrancas/webhook', 'boleto-cobranca.read');
export const configurarWebhookPix = (chave, webhookUrl) => chamarWebhook('PUT', `/pix/v2/webhook/${encodeURIComponent(chave)}`, 'webhook.write', { webhookUrl });
export const consultarWebhookPix = (chave) => chamarWebhook('GET', `/pix/v2/webhook/${encodeURIComponent(chave)}`, 'webhook.read');
