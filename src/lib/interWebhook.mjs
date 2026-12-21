// Token do endereço do webhook do Inter. Derivado do CRON_SECRET (não precisa de variável nova na Vercel) e
// sem revelá-lo: o endereço fica guardado no Inter. O Inter autentica com mTLS, que a Vercel não confere — por
// isso o webhook só DISPARA a sincronização; os dados sempre vêm da API do Inter, nunca do corpo do aviso.
import { createHmac, timingSafeEqual } from 'crypto';

export function tokenWebhook(segredo = process.env.CRON_SECRET) {
  if (!segredo) throw new Error('CRON_SECRET não configurado');
  return createHmac('sha256', segredo).update('inter-webhook-v1').digest('hex').slice(0, 40);
}

export function tokenValido(recebido, segredo = process.env.CRON_SECRET) {
  if (!segredo || !recebido) return false;
  const a = Buffer.from(String(recebido)), b = Buffer.from(tokenWebhook(segredo));
  return a.length === b.length && timingSafeEqual(a, b);
}

// Resumo do aviso para o log (o Inter manda lista de cobranças ou { pix: [...] })
export function resumoAviso(corpo) {
  if (Array.isArray(corpo)) return { tipo: 'cobranca', itens: corpo.map(c => ({ seuNumero: c.seuNumero, situacao: c.situacao, valor: c.valorTotalRecebido ?? c.valorNominal, origem: c.origemRecebimento })) };
  if (Array.isArray(corpo?.pix)) return { tipo: 'pix', itens: corpo.pix.map(p => ({ valor: p.valor, horario: p.horario, txid: p.txid })) };
  return { tipo: 'desconhecido' };
}
