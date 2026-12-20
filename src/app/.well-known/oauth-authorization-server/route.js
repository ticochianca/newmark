// Metadados do servidor de autorização (RFC 8414). Ver MCP_NEWMARK.md.
import { baseUrl, metadadosServidor, json, opcoes, httpsObrigatorio } from '@/lib/mcpOauth';

export function GET(request) {
  const { base, inseguro } = baseUrl(request);
  return inseguro ? httpsObrigatorio() : json(metadadosServidor(base));
}
export const OPTIONS = opcoes;
