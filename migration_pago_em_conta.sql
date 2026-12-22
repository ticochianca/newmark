-- Mês de recorrente pago junto com outro lançamento (ex.: pró-labore do Thiago que saiu no Pix para o Rogério).
-- A conta da recorrente fica status 'Cancelado' (fora da DRE e das pendências, sem contar em dobro) e aponta para o
-- lançamento onde o valor foi incluído.
-- Rodar uma vez no SQL Editor do Supabase.
alter table public.contas_pagar add column if not exists pago_em_conta_id uuid references public.contas_pagar(id) on delete set null;
