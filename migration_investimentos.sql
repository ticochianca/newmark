-- Investimentos (CDB do Inter): posição estimada dia a dia. A API PJ do Inter não informa o saldo aplicado; o painel
-- parte do saldo informado pelo Administrador (numa data), das aplicações/resgates do extrato e do CDI diário do
-- Banco Central (série SGS 12) × % do CDI, e reconstrói o saldo para trás (e projeta para frente).
-- Rodar uma vez no SQL Editor do Supabase. Só Administrador.

create table if not exists public.investimentos (
  id uuid primary key default gen_random_uuid(),
  nome text not null default 'CDB Inter',
  percentual_cdi numeric(7,2) not null default 100 check (percentual_cdi > 0),
  ir boolean not null default true,            -- tem IR (tabela regressiva) no resgate
  saldo_informado numeric(14,2) not null,      -- saldo bruto informado (app do banco)
  data_saldo date not null,                    -- dia desse saldo
  inicio date,                                 -- primeiro dia considerado (vazio = primeira aplicação do extrato)
  observacao text,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Aplicações e resgates que passam pela conta (tipoTransacao INVESTIMENTO no extrato do Inter)
create table if not exists public.investimentos_movimentos (
  extrato_id text primary key,
  investimento_id uuid references public.investimentos(id) on delete set null,
  data date not null,
  tipo text not null check (tipo in ('aplicacao','resgate')),
  valor numeric(14,2) not null check (valor > 0),
  descricao text,
  created_at timestamptz not null default now()
);
create index if not exists investimentos_movimentos_data_idx on public.investimentos_movimentos (data);

-- CDI diário (% ao dia, só dias úteis), copiado do Banco Central
create table if not exists public.cdi_diario (
  data date primary key,
  taxa numeric(10,6) not null
);

alter table public.investimentos enable row level security;
alter table public.investimentos_movimentos enable row level security;
alter table public.cdi_diario enable row level security;
drop policy if exists "investimentos: admin" on public.investimentos;
create policy "investimentos: admin" on public.investimentos for all to authenticated using (public.usuario_admin()) with check (public.usuario_admin());
drop policy if exists "investimentos_movimentos: admin" on public.investimentos_movimentos;
create policy "investimentos_movimentos: admin" on public.investimentos_movimentos for all to authenticated using (public.usuario_admin()) with check (public.usuario_admin());
drop policy if exists "cdi_diario: admin" on public.cdi_diario;
create policy "cdi_diario: admin" on public.cdi_diario for all to authenticated using (public.usuario_admin()) with check (public.usuario_admin());

-- O investimento (nome, % do CDI, IR, saldo informado e data) é cadastrado pelo painel: menu Investimentos.
