// PKCE S256 (RFC 7636) do OAuth do conector MCP: BASE64URL(SHA256(code_verifier)) === code_challenge
import { createHash, timingSafeEqual } from 'node:crypto';

export const desafioS256 = (verifier) => createHash('sha256').update(String(verifier)).digest('base64url');
export function pkceConfere(verifier, challenge) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(String(verifier || ''))) return false;
  const a = Buffer.from(desafioS256(verifier)), b = Buffer.from(String(challenge || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}
