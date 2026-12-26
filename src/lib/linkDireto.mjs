// Links diretos do painel: /?ata=<id>, /?politica=<id> e /?aba=<tela>. Exigem login; depois dele a pessoa volta para o link.
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const DESTINO = new RegExp(`^/\\?(?:(?:ata|politica)=${ID}|aba=[a-z_]+)$`, 'i');

export const linkRegistro = (origem, tipo, id) => `${origem}/?${tipo}=${id}`;

// ?ata= / ?politica= → { aba, id } da tela de Registros, ou null
export function registroDoLink(search) {
  const sp = new URLSearchParams(search);
  for (const [k, aba] of [['ata', 'atas'], ['politica', 'politicas']]) {
    const id = sp.get(k);
    if (id && new RegExp(`^${ID}$`, 'i').test(id)) return { aba, id: id.toLowerCase() };
  }
  return null;
}

// Endereço do login guardando para onde voltar (só links diretos do próprio painel)
export const rotaLogin = (search) => (DESTINO.test(`/${search}`) ? `/login?next=${encodeURIComponent(`/${search}`)}` : '/login');

// Para onde ir depois do login: só a autorização do conector MCP ou um link direto do painel; o resto vai para o início
export const destinoAposLogin = (next) => (String(next || '').startsWith('/oauth/authorize?') || DESTINO.test(String(next || '')) ? next : '/');
