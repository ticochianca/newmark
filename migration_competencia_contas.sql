-- Mês de competência (referência) de uma conta a pagar, para a DRE no regime de competência.
-- Vazio = automático: mês do vencimento, com as regras por categoria (Remuneração/PJ pagos até o dia 10 → mês anterior;
-- DAS e encargos → mês anterior; Variável → último mês do trimestre anterior). Rodar uma vez no SQL Editor do Supabase.
alter table public.contas_pagar add column if not exists competencia text
  check (competencia is null or competencia ~ '^\d{4}-(0[1-9]|1[0-2])$');
