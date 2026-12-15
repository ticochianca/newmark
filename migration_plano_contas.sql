-- Plano de contas (categorias de despesa) para Contas a pagar.
-- Rodar uma vez no SQL Editor do Supabase, depois de migration_contas_pagar.sql.

create table if not exists public.plano_contas (
  id uuid primary key default gen_random_uuid(),
  grupo text not null,
  nome text not null,
  ordem int not null default 0,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (grupo, nome)
);

alter table public.contas_pagar add column if not exists categoria_id uuid references public.plano_contas(id) on delete set null;
alter table public.contas_recorrentes add column if not exists categoria_id uuid references public.plano_contas(id) on delete set null;
create index if not exists contas_pagar_categoria_idx on public.contas_pagar (categoria_id);

alter table public.plano_contas enable row level security;
drop policy if exists "plano: admin" on public.plano_contas;
create policy "plano: admin" on public.plano_contas for all to authenticated using (public.usuario_admin()) with check (public.usuario_admin());

-- Sugestão inicial (editável no painel: Contas a pagar → Plano de contas)
insert into public.plano_contas (grupo, nome, ordem) values
  ('Pessoal', 'Pró-labore / sócios', 10),
  ('Pessoal', 'Equipe (PJ)', 11),
  ('Pessoal', 'Salários e encargos (FGTS, INSS)', 12),
  ('Pessoal', 'Plano de saúde', 13),
  ('Pessoal', 'Medicina do trabalho', 14),
  ('Impostos', 'Simples Nacional (DAS)', 20),
  ('Impostos', 'DARF / federais', 21),
  ('Impostos', 'Taxas municipais (Prefeitura)', 22),
  ('Administrativo', 'Contabilidade', 30),
  ('Administrativo', 'Escritório / endereço virtual', 31),
  ('Administrativo', 'Software e assinaturas', 32),
  ('Administrativo', 'Tarifas bancárias / meios de pagamento', 33),
  ('Operacional', 'Fornecedores de projeto', 40),
  ('Operacional', 'Viagens e deslocamento', 41),
  ('Operacional', 'Reembolsos', 42),
  ('Financeiro', 'Fatura de cartão', 50),
  ('Financeiro', 'Empréstimos / juros', 51),
  ('Outros', 'Outros', 90)
on conflict (grupo, nome) do nothing;
