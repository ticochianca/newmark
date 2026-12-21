-- Pix enviado e devolvido: a devolução anula (no todo ou em parte) a conta paga.
-- A DRE usa valor_pago − valor_devolvido. Preenchido pela sincronização com o Inter a partir das devoluções que o
-- extrato informa no próprio Pix de saída (detalhes.devolucoes, com o rtrId do Pix que voltou).
-- Rodar uma vez no SQL Editor do Supabase.
alter table public.contas_pagar add column if not exists valor_devolvido numeric(12,2) not null default 0;
alter table public.contas_pagar add column if not exists devolvido_em date;
alter table public.contas_pagar add column if not exists devolucao_id text;
