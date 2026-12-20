// Metadados do recurso protegido (RFC 9728): diz ao cliente MCP onde fazer login. Ver MCP_NEWMARK.md.
import { baseUrl, metadadosRecurso, json, opcoes, httpsObrigatorio } from '@/lib/mcpOauth';

export function GET(request) {
  const { base, inseguro } = baseUrl(request);
  return inseguro ? httpsObrigatorio() : json(metadadosRecurso(base));
}
export const OPTIONS = opcoes;
