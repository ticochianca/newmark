-- Plano de contas em dois níveis de verdade: CATEGORIAS (plano_grupos) com SUBCATEGORIAS (plano_contas).
-- Nomes não se repetem: categoria única, subcategoria única no plano inteiro e diferente de qualquer categoria.
-- plano_contas.grupo (texto) continua existindo e é mantido por trigger, então o resto do painel, o Teco e o MCP
-- seguem lendo "Categoria > Subcategoria" sem mudança. Rode uma vez no SQL Editor do Supabase.
-- Depende de migration_plano_contas.sql (e de migration_rateio_contas.sql para a mesclagem com rateio).

create table if not exists public.plano_grupos (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  ordem int not null default 0,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists plano_grupos_nome_uq on public.plano_grupos (lower(btrim(nome)));

alter table public.plano_grupos enable row level security;
drop policy if exists "plano grupos: admin" on public.plano_grupos;
create policy "plano grupos: admin" on public.plano_grupos for all to authenticated
  using (public.usuario_admin()) with check (public.usuario_admin());

-- Uma categoria para cada grupo que já existe (na ordem atual)
insert into public.plano_grupos (nome, ordem)
select g.grupo, row_number() over (order by g.ordem)
from (select grupo, min(ordem) as ordem from public.plano_contas group by grupo) g
where not exists (select 1 from public.plano_grupos pg where lower(btrim(pg.nome)) = lower(btrim(g.grupo)));

alter table public.plano_contas add column if not exists grupo_id uuid references public.plano_grupos(id) on delete restrict;
update public.plano_contas c set grupo_id = g.id
from public.plano_grupos g where c.grupo_id is null and lower(btrim(g.nome)) = lower(btrim(c.grupo));
alter table public.plano_contas alter column grupo_id set not null;
create index if not exists plano_contas_grupo_idx on public.plano_contas (grupo_id);

-- Nome repetido: subcategoria com o nome da própria categoria ("Outros > Outros")
update public.plano_contas c set nome = 'Outras despesas'
where lower(btrim(c.nome)) = 'outros' and lower(btrim(c.grupo)) = 'outros';
-- Subcategorias com o mesmo nome em categorias diferentes: a segunda em diante ganha o nome da categoria
update public.plano_contas c set nome = c.nome || ' (' || c.grupo || ')'
from (select id, row_number() over (partition by lower(btrim(nome)) order by ordem) as n from public.plano_contas) d
where d.id = c.id and d.n > 1;
create unique index if not exists plano_contas_nome_uq on public.plano_contas (lower(btrim(nome)));

-- plano_contas.grupo acompanha o nome da categoria. Inserção antiga só com "grupo" (texto) acha ou cria a categoria.
create or replace function public.plano_contas_sinc_grupo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.grupo_id is null and new.grupo is not null then
    select id into new.grupo_id from public.plano_grupos where lower(btrim(nome)) = lower(btrim(new.grupo));
    if new.grupo_id is null then
      insert into public.plano_grupos (nome, ordem)
      values (btrim(new.grupo), coalesce((select max(ordem) from public.plano_grupos), 0) + 1)
      returning id into new.grupo_id;
    end if;
  end if;
  select nome into new.grupo from public.plano_grupos where id = new.grupo_id;
  return new;
end;
$$;
drop trigger if exists plano_contas_sinc_grupo on public.plano_contas;
create trigger plano_contas_sinc_grupo before insert or update of grupo_id, grupo on public.plano_contas
  for each row execute function public.plano_contas_sinc_grupo();

create or replace function public.plano_grupos_propaga_nome() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.plano_contas set grupo = new.nome where grupo_id = new.id and grupo is distinct from new.nome;
  return new;
end;
$$;
drop trigger if exists plano_grupos_propaga_nome on public.plano_grupos;
create trigger plano_grupos_propaga_nome after update of nome on public.plano_grupos
  for each row execute function public.plano_grupos_propaga_nome();

-- Mesclar: passa todos os lançamentos (contas, partes de rateio e recorrentes) de uma subcategoria para outra
-- e apaga a de origem — tudo numa transação. Só Administrador.
create or replace function public.mesclar_subcategoria(p_origem uuid, p_destino uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; k int;
begin
  if not public.usuario_admin() then raise exception 'apenas administradores'; end if;
  if p_origem = p_destino then raise exception 'origem e destino são a mesma subcategoria'; end if;
  if not exists (select 1 from public.plano_contas where id = p_destino) then raise exception 'subcategoria de destino não existe'; end if;
  update public.contas_pagar set categoria_id = p_destino where categoria_id = p_origem;
  get diagnostics k = row_count; n := n + k;
  update public.contas_pagar_rateio set categoria_id = p_destino where categoria_id = p_origem;
  get diagnostics k = row_count; n := n + k;
  update public.contas_recorrentes set categoria_id = p_destino where categoria_id = p_origem;
  get diagnostics k = row_count; n := n + k;
  delete from public.plano_contas where id = p_origem;
  return n;
end;
$$;
revoke all on function public.mesclar_subcategoria(uuid, uuid) from public, anon;
grant execute on function public.mesclar_subcategoria(uuid, uuid) to authenticated;
