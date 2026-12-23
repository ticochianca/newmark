-- Saldo do Inter no fim de cada dia já fechado (usado pela linha "Saldo bancário" da DRE). O saldo de um dia que
-- passou não muda: guardando, a DRE não precisa puxar o extrato de 12 meses a cada abertura (o Inter limita as
-- consultas por minuto). Só o servidor (service role) lê e grava — RLS ligado e sem políticas.
-- Rodar uma vez no SQL Editor do Supabase.
create table if not exists public.saldos_bancarios (
  data date primary key,
  saldo numeric(14,2) not null,
  atualizado_em timestamptz not null default now()
);
alter table public.saldos_bancarios enable row level security;
