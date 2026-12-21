// Ícones de traço simples (substituem os emojis da interface). Decorativos: o nome da ação fica
// no botão (texto ou aria-label).
const base = { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };

export const IconeCopiar = (p) => <svg {...base} {...p}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>;
export const IconeRelogio = (p) => <svg {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
export const IconeSincronizar = (p) => <svg {...base} {...p}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>;
export const IconeBaixar = (p) => <svg {...base} {...p}><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></svg>;
export const IconeEnviar = (p) => <svg {...base} {...p}><path d="M12 15V3" /><path d="m7 8 5-5 5 5" /><path d="M5 21h14" /></svg>;
export const IconeLapis = (p) => <svg {...base} {...p}><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" /></svg>;
export const IconeEmail = (p) => <svg {...base} {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>;
export const IconeFechar = (p) => <svg {...base} {...p}><path d="M6 6l12 12M18 6 6 18" /></svg>;
export const IconeMais = (p) => <svg {...base} {...p}><path d="M12 5v14M5 12h14" /></svg>;
export const IconeImprimir = (p) => <svg {...base} {...p}><path d="M6 9V3h12v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M7 14h10v7H7z" /></svg>;
export const IconeCalendario = (p) => <svg {...base} {...p}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
export const IconeMensagem = (p) => <svg {...base} {...p}><path d="M4 5h16v11H9l-5 4V5Z" /></svg>;
export const IconeRecarregar = IconeSincronizar;
export const IconeSubir = (p) => <svg {...base} {...p}><path d="m6 15 6-6 6 6" /></svg>;
export const IconeDescer = (p) => <svg {...base} {...p}><path d="m6 9 6 6 6-6" /></svg>;
export const IconeLixeira = (p) => <svg {...base} {...p}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>;
