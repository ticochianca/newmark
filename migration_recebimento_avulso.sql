-- Recebimento avulso: boleto ou Pix recebido que não corresponde a parcela de contrato (ex.: serviço avulso),
-- com uma observação explicando. Sai da lista de pendências sem ser "ignorado" e a sincronização mantém o status.
--   inter_cobrancas.status_confirmacao = 'avulso'   |   inter_pix_recebidos.status = 'avulso'
-- Rode uma vez no SQL Editor do Supabase.

alter table public.inter_cobrancas add column if not exists observacao text;
alter table public.inter_pix_recebidos add column if not exists observacao text;
