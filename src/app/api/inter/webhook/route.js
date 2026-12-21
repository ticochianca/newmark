// POST /api/inter/webhook?t=<token>   — avisos do Banco Inter (boleto pago/cancelado e Pix recebido com txid)
// Responde 200 na hora e, depois da resposta, roda a sincronização dos últimos dias (a mesma do cron diário),
// que lê tudo de novo na API do Inter: o corpo do aviso só vai para o log. Token: ver src/lib/interWebhook.mjs.
// Avisos seguidos (o Inter manda um por pagamento) disparam uma sincronização só por instância.
import { after } from 'next/server';
import { tokenValido, resumoAviso } from '@/lib/interWebhook.mjs';
import { GET as sincronizar } from '@/app/api/inter/sync/route';

export const maxDuration = 60;

let rodando = null;   // sincronização em andamento nesta instância
let pendente = false; // chegou aviso durante ela: roda mais uma vez no fim

async function rodarSincronizacao() {
  if (rodando) { pendente = true; return rodando; }
  rodando = (async () => {
    do {
      pendente = false;
      const req = new Request('https://interno/api/inter/sync?dias=5', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
      try {
        const res = await sincronizar(req);
        const r = await res.json();
        console.log('[webhook inter] sincronização', res.status, JSON.stringify({ boletos: r.pagamentos_boleto_registrados, pix: r.pagamentos_pix_registrados, pendencias: r.pendencias, erro: r.error }));
      } catch (e) { console.error('[webhook inter] falhou', e.message); }
    } while (pendente);
  })().finally(() => { rodando = null; });
  return rodando;
}

export async function POST(request) {
  if (!tokenValido(new URL(request.url).searchParams.get('t'))) return Response.json({ error: 'não autorizado' }, { status: 401 });
  let corpo = null;
  try { corpo = await request.json(); } catch { /* aviso sem JSON: sincroniza do mesmo jeito */ }
  console.log('[webhook inter] aviso', JSON.stringify(resumoAviso(corpo)));
  after(rodarSincronizacao);
  return Response.json({ ok: true });
}
