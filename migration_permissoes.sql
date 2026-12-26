-- Permissões por pessoa valendo no banco (menu Usuários → "No painel").
-- Antes, os níveis só escondiam o menu em várias telas: qualquer usuário ativo gravava em qualquer tabela.
-- Depois, só grava quem tem "Altera" na área, e reembolsos/agenda "só os próprios" valem também na leitura.
--
-- Os padrões abaixo são os de src/lib/permissoes.mjs. Quem não tem nada salvo continua podendo o que já podia.
-- Pode rodar mais de uma vez. Rotas do servidor e do Teco (service role) não passam por aqui: têm a própria checagem.
-- Para desfazer: apague as policies "permissao: ..." (o acesso volta a ser igual para todo usuário ativo).

create or replace function public.permissao_nivel(p_area text)
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce((
    select case
      when p.perfil = 'Administrador' then 'alterar'
      else coalesce(p.permissoes ->> p_area, '{
        "clientes": "alterar", "contratos": "alterar", "alocacoes": "alterar", "parcelas": "alterar",
        "emissoes": "sem_acesso", "agenda": "alterar", "reembolsos": "ver_proprio", "site": "ver_tudo"
      }'::jsonb ->> p_area, 'sem_acesso')
    end
    from public.profiles p
    where p.id = auth.uid() and coalesce(p.ativo, true)
  ), 'sem_acesso');
$$;
revoke all on function public.permissao_nivel(text) from public, anon;
grant execute on function public.permissao_nivel(text) to authenticated;

-- Tira as versões anteriores destas policies
do $$
declare pol record;
begin
  for pol in select tablename, policyname from pg_policies where schemaname = 'public' and policyname like 'permissao: %' loop
    execute format('drop policy %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

-- ── Gravar exige "Altera" em uma das telas que mexem na tabela ────────────────
-- São policies restritivas: somam-se às que já existem (usuário logado e ativo). A leitura não muda, porque as
-- telas dividem as mesmas tabelas (Parcelas precisa do nome do cliente, por exemplo).
do $$
declare r record; cond text;
begin
  for r in select * from (values
    ('clientes',             array['clientes', 'contratos', 'emissoes']),
    ('contratos',            array['contratos', 'reembolsos']),
    ('parcelas',             array['parcelas', 'contratos', 'emissoes']),
    ('contrato_atendentes',  array['contratos', 'alocacoes']),
    ('inter_cobrancas',      array['emissoes']),
    ('inter_pix_recebidos',  array['emissoes']),
    ('pendencias',           array['emissoes']),
    ('prospeccao_regras',    array['reembolsos']),
    ('prospeccao_comissoes', array['reembolsos']),
    ('site_artigos',         array['site']),
    ('site_cases',           array['site']),
    ('site_clientes',        array['site'])
  ) as t(tabela, areas) loop
    select string_agg(format('(select public.permissao_nivel(%L)) = ''alterar''', a), ' or ') into cond from unnest(r.areas) a;
    execute format('create policy "permissao: criar" on public.%I as restrictive for insert to authenticated with check (%s)', r.tabela, cond);
    execute format('create policy "permissao: alterar" on public.%I as restrictive for update to authenticated using (%s) with check (%s)', r.tabela, cond, cond);
    execute format('create policy "permissao: excluir" on public.%I as restrictive for delete to authenticated using (%s)', r.tabela, cond);
  end loop;
end $$;

-- ── Contatos do site: têm nome, e-mail e telefone de quem escreveu ────────────
create policy "permissao: ver" on public.site_contatos as restrictive for select to authenticated
  using ((select public.permissao_nivel('site')) in ('ver_tudo', 'alterar'));
create policy "permissao: excluir" on public.site_contatos as restrictive for delete to authenticated
  using ((select public.permissao_nivel('site')) = 'alterar');

-- ── Agenda: "Só a própria" vê a própria; "Vê todas" vê tudo e grava a própria ─
create policy "permissao: ver" on public.agenda as restrictive for select to authenticated
  using ((select public.permissao_nivel('agenda')) in ('ver_tudo', 'alterar')
    or ((select public.permissao_nivel('agenda')) = 'ver_proprio' and usuario_id = (select auth.uid())));
create policy "permissao: criar" on public.agenda as restrictive for insert to authenticated
  with check ((select public.permissao_nivel('agenda')) = 'alterar'
    or ((select public.permissao_nivel('agenda')) <> 'sem_acesso' and usuario_id = (select auth.uid())));
create policy "permissao: alterar" on public.agenda as restrictive for update to authenticated
  using ((select public.permissao_nivel('agenda')) = 'alterar'
    or ((select public.permissao_nivel('agenda')) <> 'sem_acesso' and usuario_id = (select auth.uid())))
  with check ((select public.permissao_nivel('agenda')) = 'alterar'
    or ((select public.permissao_nivel('agenda')) <> 'sem_acesso' and usuario_id = (select auth.uid())));
create policy "permissao: excluir" on public.agenda as restrictive for delete to authenticated
  using ((select public.permissao_nivel('agenda')) = 'alterar'
    or ((select public.permissao_nivel('agenda')) <> 'sem_acesso' and usuario_id = (select auth.uid())));

-- ── Reembolsos: cada um os seus; só "Avalia e paga" mexe nos dos outros ───────
create policy "permissao: ver" on public.reembolsos as restrictive for select to authenticated
  using ((select public.permissao_nivel('reembolsos')) in ('ver_tudo', 'alterar')
    or ((select public.permissao_nivel('reembolsos')) = 'ver_proprio' and usuario_id = (select auth.uid())));
create policy "permissao: criar" on public.reembolsos as restrictive for insert to authenticated
  with check ((select public.permissao_nivel('reembolsos')) = 'alterar'
    or ((select public.permissao_nivel('reembolsos')) <> 'sem_acesso' and usuario_id = (select auth.uid()) and status = 'Pendente'));
-- quem pediu corrige, reenvia ou cancela o que ainda não foi pago; nunca marca como pago
create policy "permissao: alterar" on public.reembolsos as restrictive for update to authenticated
  using ((select public.permissao_nivel('reembolsos')) = 'alterar'
    or ((select public.permissao_nivel('reembolsos')) <> 'sem_acesso' and usuario_id = (select auth.uid()) and status in ('Pendente', 'Devolvido')))
  with check ((select public.permissao_nivel('reembolsos')) = 'alterar'
    or ((select public.permissao_nivel('reembolsos')) <> 'sem_acesso' and usuario_id = (select auth.uid()) and status in ('Pendente', 'Cancelado')));
create policy "permissao: excluir" on public.reembolsos as restrictive for delete to authenticated
  using ((select public.permissao_nivel('reembolsos')) = 'alterar');

create policy "permissao: ver" on public.prospeccao_comissoes as restrictive for select to authenticated
  using ((select public.permissao_nivel('reembolsos')) in ('ver_tudo', 'alterar')
    or ((select public.permissao_nivel('reembolsos')) = 'ver_proprio' and usuario_id = (select auth.uid())));
