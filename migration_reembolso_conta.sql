-- Reembolso / comissão de prospecção ligada ao pagamento (conta a pagar, normalmente o Pix do extrato).
-- Ao marcar como pago, o painel procura o pagamento já lançado e liga os dois — assim não se lança em dobro e a conta
-- fica na categoria certa (Reembolsos / Prospecção).
-- Rodar uma vez no SQL Editor do Supabase.
alter table public.reembolsos add column if not exists conta_pagar_id uuid references public.contas_pagar(id) on delete set null;
alter table public.prospeccao_comissoes add column if not exists conta_pagar_id uuid references public.contas_pagar(id) on delete set null;
alter table public.contratos add column if not exists prospeccao_conta_id uuid references public.contas_pagar(id) on delete set null;
