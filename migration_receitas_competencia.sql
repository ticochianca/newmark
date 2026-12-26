-- Competência e alocação dos recebimentos que não vêm de parcela (2025, tirados do extrato, e avulsos do Inter).
-- competencia: mês do serviço (a DRE por competência e a Análise de recebimentos usam; vazio = data do recebimento).
-- alocacao: quem atendeu, [{ "pessoa": "Nome do perfil", "pct": 100 }] (vazio = usa o contrato do cliente, se houver).
-- Rodar uma vez no SQL Editor do Supabase.

alter table public.receitas_extrato add column if not exists competencia date;
alter table public.receitas_extrato add column if not exists alocacao jsonb;
alter table public.inter_cobrancas add column if not exists competencia date;
alter table public.inter_cobrancas add column if not exists alocacao jsonb;
alter table public.inter_pix_recebidos add column if not exists competencia date;
alter table public.inter_pix_recebidos add column if not exists alocacao jsonb;
