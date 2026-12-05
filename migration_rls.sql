-- Segurança: Row Level Security em todas as tabelas expostas pela API do Supabase.
--
-- Antes: com a chave pública (anon), que fica no código do site, qualquer pessoa lia (e
-- provavelmente alterava) clientes, contratos, parcelas, usuários etc. sem login.
--
-- Depois:
--  • Tabelas do painel: só usuários logados E ativos (profiles.ativo) leem e alteram.
--  • profiles: usuários ativos leem; cada um altera o próprio cadastro, mas só
--    Administrador muda perfil, permissões ou ativo (trigger); só Administrador cria/apaga.
--  • Site público (SiteNewmark): artigos, cases e logos de clientes com leitura aberta;
--    formulário de contato só pode inserir. Edição continua pelo painel (usuários ativos).
--  • Rotas de API que usam a service role continuam funcionando (ela ignora RLS).
--
-- Para desfazer: migration_rls_desfazer.sql

-- ── Funções auxiliares ────────────────────────────────────────────────────────
create or replace function public.usuario_ativo()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and coalesce(ativo, true));
$$;

create or replace function public.usuario_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and coalesce(ativo, true) and perfil = 'Administrador');
$$;

revoke all on function public.usuario_ativo() from public, anon;
revoke all on function public.usuario_admin() from public, anon;
grant execute on function public.usuario_ativo() to authenticated;
grant execute on function public.usuario_admin() to authenticated;

-- ── Remove políticas antigas (recria todas abaixo) ────────────────────────────
do $$
declare pol record;
begin
  for pol in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'clientes','contratos','parcelas','contrato_atendentes','agenda','reembolsos',
      'inter_cobrancas','inter_pix_recebidos','profiles',
      'site_artigos','site_cases','site_clientes','site_contatos')
  loop
    execute format('drop policy %I on %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  end loop;
end $$;

-- ── Tabelas do painel: só usuários logados e ativos ───────────────────────────
do $$
declare t text;
begin
  foreach t in array array['clientes','contratos','parcelas','contrato_atendentes','agenda','reembolsos','inter_cobrancas','inter_pix_recebidos']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('create policy "painel: usuarios ativos" on public.%I for all to authenticated using (public.usuario_ativo()) with check (public.usuario_ativo())', t);
  end loop;
end $$;

-- ── profiles ──────────────────────────────────────────────────────────────────
alter table public.profiles enable row level security;
revoke all on table public.profiles from anon;

create policy "profiles: ativos leem" on public.profiles
  for select to authenticated using (public.usuario_ativo() or id = auth.uid());

create policy "profiles: proprio cadastro ou admin altera" on public.profiles
  for update to authenticated
  using (public.usuario_admin() or id = auth.uid())
  with check (public.usuario_admin() or id = auth.uid());

create policy "profiles: admin cria" on public.profiles
  for insert to authenticated with check (public.usuario_admin());

create policy "profiles: admin apaga" on public.profiles
  for delete to authenticated using (public.usuario_admin());

-- Quem não é Administrador não pode mudar perfil, permissões nem o próprio "ativo"
-- (a service role e o SQL Editor não têm auth.uid() e passam livremente)
create or replace function public.proteger_campos_profile()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and not public.usuario_admin() and (
       new.perfil is distinct from old.perfil
    or new.permissoes is distinct from old.permissoes
    or new.ativo is distinct from old.ativo
  ) then
    raise exception 'Apenas administradores podem alterar perfil, permissões ou status de usuários.';
  end if;
  return new;
end;
$$;

drop trigger if exists proteger_campos_profile on public.profiles;
create trigger proteger_campos_profile
  before update on public.profiles
  for each row execute function public.proteger_campos_profile();

-- ── Site público ──────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['site_artigos','site_cases','site_clientes']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('grant select on table public.%I to anon', t);
    execute format('create policy "site: leitura publica" on public.%I for select to anon, authenticated using (true)', t);
    execute format('create policy "site: painel edita" on public.%I for insert to authenticated with check (public.usuario_ativo())', t);
    execute format('create policy "site: painel atualiza" on public.%I for update to authenticated using (public.usuario_ativo()) with check (public.usuario_ativo())', t);
    execute format('create policy "site: painel apaga" on public.%I for delete to authenticated using (public.usuario_ativo())', t);
  end loop;
end $$;

alter table public.site_contatos enable row level security;
revoke all on table public.site_contatos from anon;
grant insert on table public.site_contatos to anon;

create policy "contatos: formulario do site insere" on public.site_contatos
  for insert to anon, authenticated with check (true);

create policy "contatos: painel le" on public.site_contatos
  for select to authenticated using (public.usuario_ativo());

create policy "contatos: painel atualiza" on public.site_contatos
  for update to authenticated using (public.usuario_ativo()) with check (public.usuario_ativo());

create policy "contatos: painel apaga" on public.site_contatos
  for delete to authenticated using (public.usuario_ativo());
