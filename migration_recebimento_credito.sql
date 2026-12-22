-- Entradas que não são receita de contrato:
--   status 'credito'       → devolução/reembolso que reduz uma despesa (ex.: restituição de imposto, devolução de
--                            curso, cliente reembolsando uma despesa). categoria_id = subcategoria do plano creditada;
--                            na DRE entra negativo nessa categoria (só depois de recebido).
--   status 'pago_em_dobro' → cliente pagou duas vezes; fica fora da receita, com observação.
-- (status_confirmacao em inter_cobrancas, status em inter_pix_recebidos; a sincronização preserva esses status.)
-- Rodar uma vez no SQL Editor do Supabase.
alter table public.inter_cobrancas add column if not exists categoria_id uuid references public.plano_contas(id) on delete set null;
alter table public.inter_pix_recebidos add column if not exists categoria_id uuid references public.plano_contas(id) on delete set null;
