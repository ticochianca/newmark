-- Recebimentos tirados direto do extrato do Inter, para períodos em que o painel não tinha as parcelas (ex.: 2025:
-- clientes antigos ou contratos cadastrados depois). Entram na DRE como receita (grupo Partido Fixo / Extras, sub =
-- cliente) ou como crédito que reduz uma despesa (ex.: restituição da Receita Federal).
-- Só administradores (mesma regra de contas a pagar). Rodar uma vez no SQL Editor do Supabase.
create table if not exists public.receitas_extrato (
  id uuid primary key default gen_random_uuid(),
  extrato_id text unique,
  data date not null,
  valor numeric(14,2) not null check (valor > 0),
  tipo text not null default 'receita' check (tipo in ('receita', 'credito')),
  grupo text,                                   -- receita: 'Partido Fixo' ou 'Extras'
  sub text,                                     -- receita: cliente
  categoria_id uuid references public.plano_contas(id) on delete set null, -- crédito: despesa que ele reduz
  cliente_id uuid references public.clientes(id) on delete set null,
  pagador text,
  pagador_doc text,
  observacao text,
  presumida boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.receitas_extrato enable row level security;
drop policy if exists "receitas_extrato: admin" on public.receitas_extrato;
create policy "receitas_extrato: admin" on public.receitas_extrato for all to authenticated
  using (public.usuario_admin()) with check (public.usuario_admin());
