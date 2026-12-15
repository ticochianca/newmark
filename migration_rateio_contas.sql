-- Rateio de uma conta a pagar em várias categorias (fatura de cartão, reembolso…).
-- A conta continua sendo UM lançamento (bate com a saída do extrato); o rateio diz como o total se divide.
-- Rodar uma vez no SQL Editor do Supabase, depois de migration_plano_contas.sql.

create table if not exists public.contas_pagar_rateio (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null references public.contas_pagar(id) on delete cascade,
  categoria_id uuid not null references public.plano_contas(id),
  valor numeric(12,2) not null check (valor > 0),
  descricao text,
  created_at timestamptz not null default now()
);
create index if not exists contas_pagar_rateio_conta_idx on public.contas_pagar_rateio (conta_id);
create index if not exists contas_pagar_rateio_categoria_idx on public.contas_pagar_rateio (categoria_id);

alter table public.contas_pagar_rateio enable row level security;
drop policy if exists "rateio: admin" on public.contas_pagar_rateio;
create policy "rateio: admin" on public.contas_pagar_rateio for all to authenticated using (public.usuario_admin()) with check (public.usuario_admin());
