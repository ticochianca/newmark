// Endpoint MCP "Newmark" (Streamable HTTP, sem sessão) para o conector personalizado do claude.ai.
// Exige Bearer emitido pelo OAuth do painel (src/lib/mcpOauth.js); nunca responde sem login. Ver MCP_NEWMARK.md.
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { baseUrl, validarAcesso, opcoes, httpsObrigatorio, CORS } from '@/lib/mcpOauth';
import { criarServidor } from '@/lib/mcpServidor';

export const dynamic = 'force-dynamic';

async function atender(request) {
  const { base, inseguro } = baseUrl(request);
  if (inseguro) return httpsObrigatorio();
  const { resposta } = await validarAcesso(request, base);
  if (resposta) return resposta;

  // Sem estado: um servidor e um transporte por pedido; resposta em JSON (sem stream)
  const server = criarServidor({ base });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    const r = await transport.handleRequest(request);
    const headers = new Headers(r.headers);
    Object.entries(CORS).forEach(([k, v]) => headers.set(k, v));
    return new Response(r.body, { status: r.status, headers });
  } finally {
    server.close().catch(() => {});
  }
}

export const POST = atender;
export const GET = atender;
export const DELETE = atender;
export const OPTIONS = opcoes;
