-- Registros: atas de reunião e políticas da Newmark (menu Registros e rotas /api/agente/atas e /api/agente/politicas).
-- Rodar uma vez no SQL Editor do Supabase.
--
--  • Quem vê: usuários ativos, conforme a permissão "Registros" (Usuários → Permissões; padrão: ver tudo).
--    Registro marcado como restrito só aparece para Administrador.
--  • Quem altera: Administrador ou quem tem "Alterar" em Registros. O Teco grava pela API (service role).
--  • Políticas: salvar um texto novo sobrescreve o vigente; o banco soma 1 na versão e guarda no histórico
--    (politicas_versoes) o texto, o que mudou, quem, quando e em que reunião foi decidido (ata_id, opcional). O histórico não pode ser alterado pelo painel.

create or replace function public.registros_nivel()
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce((
    select case when perfil = 'Administrador' then 'admin' else coalesce(permissoes->>'registros', 'ver_tudo') end
    from public.profiles where id = auth.uid() and coalesce(ativo, true)
  ), 'sem_acesso');
$$;
revoke all on function public.registros_nivel() from public, anon;
grant execute on function public.registros_nivel() to authenticated;

-- ── Atas ──────────────────────────────────────────────────────────────────────
create table public.atas (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (btrim(titulo) <> ''),
  data_reuniao date not null,
  participantes text[] not null default '{}',
  resumo text,
  decisoes text[] not null default '{}',
  pontos_abertos text[] not null default '{}',
  proximos_passos jsonb not null default '[]' check (jsonb_typeof(proximos_passos) = 'array'), -- [{ texto, responsavel, prazo, feito }]
  observacoes text,
  restrito boolean not null default false,
  origem text not null default 'painel' check (origem in ('painel', 'teco')),
  registrado_por text,
  atualizado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index atas_data_idx on public.atas (data_reuniao desc);

create or replace function public.atas_autoria()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare quem text;
begin
  if auth.uid() is not null then
    select nome into quem from public.profiles where id = auth.uid();
    new.atualizado_por := quem;
  end if;
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.registrado_por := quem; new.origem := 'painel'; end if;
  else
    new.registrado_por := old.registrado_por;
    new.origem := old.origem;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger atas_autoria before insert or update on public.atas
  for each row execute function public.atas_autoria();

-- ── Políticas ─────────────────────────────────────────────────────────────────
create table public.politicas (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (btrim(titulo) <> ''),
  conteudo text not null check (btrim(conteudo) <> ''),
  versao integer not null default 1,
  vigente_desde date not null,
  alteracao text,                          -- o que mudou na versão vigente
  ata_id uuid references public.atas(id) on delete set null, -- reunião em que a versão vigente foi decidida
  restrito boolean not null default false,
  arquivada boolean not null default false,
  origem text not null default 'painel' check (origem in ('painel', 'teco')),
  atualizado_por text,
  versao_em timestamptz not null default now(), -- quando a versão vigente foi salva
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index politicas_titulo_idx on public.politicas (lower(btrim(titulo))) where not arquivada;

create table public.politicas_versoes (
  id uuid primary key default gen_random_uuid(),
  politica_id uuid not null references public.politicas(id) on delete cascade,
  versao integer not null,
  titulo text not null,
  conteudo text not null,
  vigente_desde date not null,
  alteracao text not null,
  ata_id uuid references public.atas(id) on delete set null,
  origem text not null,
  alterado_por text,
  created_at timestamptz not null default now(),
  unique (politica_id, versao)
);

-- Numera a versão (nunca aceita o número vindo de fora) e exige o que mudou
create or replace function public.politicas_antes()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare muda boolean;
begin
  muda := tg_op = 'INSERT' or (new.titulo, new.conteudo, new.vigente_desde) is distinct from (old.titulo, old.conteudo, old.vigente_desde);
  if muda then
    if tg_op = 'INSERT' then
      new.versao := 1;
      new.alteracao := coalesce(nullif(btrim(new.alteracao), ''), 'Primeira versão');
    else
      if nullif(btrim(new.alteracao), '') is null then raise exception 'Descreva o que mudou nesta versão.'; end if;
      new.versao := old.versao + 1;
    end if;
    if auth.uid() is not null then
      select nome into new.atualizado_por from public.profiles where id = auth.uid();
      new.origem := 'painel';
    end if;
    new.versao_em := now();
  else
    new.versao := old.versao; new.alteracao := old.alteracao; new.atualizado_por := old.atualizado_por;
    new.origem := old.origem; new.versao_em := old.versao_em;
    if new.ata_id is not null then new.ata_id := old.ata_id; end if; -- nulo: a ata foi excluída
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger politicas_antes before insert or update on public.politicas
  for each row execute function public.politicas_antes();

create or replace function public.politicas_historico()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' or new.versao <> old.versao then
    insert into public.politicas_versoes (politica_id, versao, titulo, conteudo, vigente_desde, alteracao, ata_id, origem, alterado_por, created_at)
    values (new.id, new.versao, new.titulo, new.conteudo, new.vigente_desde, new.alteracao, new.ata_id, new.origem, new.atualizado_por, new.versao_em);
  end if;
  return null;
end;
$$;
create trigger politicas_historico after insert or update on public.politicas
  for each row execute function public.politicas_historico();

-- ── Acesso ────────────────────────────────────────────────────────────────────
alter table public.atas enable row level security;
alter table public.politicas enable row level security;
alter table public.politicas_versoes enable row level security;
revoke all on table public.atas, public.politicas, public.politicas_versoes from anon, authenticated;
grant select, insert, update, delete on table public.atas to authenticated;
grant select, insert, update on table public.politicas to authenticated;
grant select on table public.politicas_versoes to authenticated;
grant all on table public.atas, public.politicas, public.politicas_versoes to service_role;

create policy "registros: ver" on public.atas for select to authenticated
  using (public.registros_nivel() = 'admin' or (not restrito and public.registros_nivel() in ('ver_tudo', 'alterar')));
create policy "registros: criar" on public.atas for insert to authenticated
  with check (public.registros_nivel() = 'admin' or (not restrito and public.registros_nivel() = 'alterar'));
create policy "registros: alterar" on public.atas for update to authenticated
  using (public.registros_nivel() = 'admin' or (not restrito and public.registros_nivel() = 'alterar'))
  with check (public.registros_nivel() = 'admin' or (not restrito and public.registros_nivel() = 'alterar'));
create policy "registros: excluir" on public.atas for delete to authenticated
  using (public.registros_nivel() = 'admin');

create policy "registros: ver" on public.politicas for select to authenticated
  using (public.registros_nivel() = 'admin' or (not restrito and public.registros_nivel() in ('ver_tudo', 'alterar')));
create policy "registros: criar" on public.politicas for insert to authenticated
  with check (public.registros_nivel() = 'admin' or (not restrito and public.registros_nivel() = 'alterar'));
create policy "registros: alterar" on public.politicas for update to authenticated
  using (public.registros_nivel() = 'admin' or (not restrito and public.registros_nivel() = 'alterar'))
  with check (public.registros_nivel() = 'admin' or (not restrito and public.registros_nivel() = 'alterar'));

-- o histórico segue a visibilidade da política
create policy "registros: ver" on public.politicas_versoes for select to authenticated
  using (exists (select 1 from public.politicas p where p.id = politica_id));
