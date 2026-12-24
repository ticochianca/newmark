-- Conta dividida em pagamentos (lote): uma conta "mãe" (ex.: Distribuição de lucros — jan/27, Variável — 4º tri/26)
-- paga em vários Pix, um por pessoa. Cada parte é uma conta a pagar normal (concilia com o próprio Pix); o lote só as
-- agrupa na tela de Contas a pagar. O total do lote é a soma das partes que não foram canceladas.
-- Rodar uma vez no SQL Editor do Supabase.

create table if not exists public.contas_pagar_lotes (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  categoria_id uuid references public.plano_contas(id),
  vencimento date,
  observacao text,
  created_at timestamptz not null default now()
);

alter table public.contas_pagar add column if not exists lote_id uuid references public.contas_pagar_lotes(id) on delete set null;
create index if not exists contas_pagar_lote_idx on public.contas_pagar (lote_id);

alter table public.contas_pagar_lotes enable row level security;
drop policy if exists "lotes: admin" on public.contas_pagar_lotes;
create policy "lotes: admin" on public.contas_pagar_lotes for all to authenticated using (public.usuario_admin()) with check (public.usuario_admin());
