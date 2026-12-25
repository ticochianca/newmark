-- Abatimento de antecipação de resultado (Pessoal > Antecipação de Resultado) na distribuição de lucros ou no variável.
-- 1) Rateio aceita linha negativa (só Antecipação de Resultado; o painel e a API conferem o saldo da pessoa).
-- 2) Linha do rateio pode dizer de quem é (pessoa) — ex.: guia de FGTS paga à Caixa com a antecipação da Renata.
-- 3) Conta de ajuste, sem pagamento (valor 0): só a divisão (ex.: Distribuição +12.375 / Antecipação −12.375), não
--    entra na conciliação.
-- Rodar uma vez no SQL Editor do Supabase.

alter table public.contas_pagar_rateio drop constraint if exists contas_pagar_rateio_valor_check;
alter table public.contas_pagar_rateio add constraint contas_pagar_rateio_valor_check check (valor <> 0);
alter table public.contas_pagar_rateio add column if not exists pessoa text;

alter table public.contas_pagar drop constraint if exists contas_pagar_valor_check;
alter table public.contas_pagar add constraint contas_pagar_valor_check check (valor >= 0);
alter table public.contas_pagar add column if not exists ajuste boolean not null default false;
