-- Extrato, Contas a pagar, DRE, Fluxo de caixa e Investimentos podem ser liberados por pessoa (menu Usuários).
-- Antes, só Administrador lia e gravava estas tabelas. As policies de administrador continuam; estas só acrescentam quem foi
-- liberado. Quem não tem nada salvo continua sem acesso. Rode depois de migration_permissoes.sql. Pode rodar mais de uma vez.
-- Para desfazer: apague as policies "financas: ..." (volta a ser só do administrador).
-- O plano de contas só o administrador edita; os outros apenas leem.
do $$
declare
  r record; pol record; ver text; alterar text;
begin
  for pol in select tablename, policyname from pg_policies where schemaname = 'public' and policyname like 'financas: %' loop
    execute format('drop policy %I on public.%I', pol.policyname, pol.tablename);
  end loop;

  for r in select * from (values
    -- tabela, telas que leem, telas que gravam
    ('contas_pagar',             array['contas_pagar', 'extrato', 'dre', 'fluxo'], array['contas_pagar', 'extrato']),
    ('contas_pagar_rateio',      array['contas_pagar', 'extrato', 'dre', 'fluxo'], array['contas_pagar', 'extrato']),
    ('contas_recorrentes',       array['contas_pagar', 'dre', 'fluxo'],            array['contas_pagar']),
    ('contas_pagar_lotes',       array['contas_pagar'],                            array['contas_pagar']),
    ('extrato_saidas_ignoradas', array['extrato'],                                 array['extrato']),
    ('plano_contas',             array['contas_pagar', 'extrato', 'dre', 'fluxo'], array[]::text[]),
    ('plano_grupos',             array['contas_pagar', 'extrato', 'dre', 'fluxo'], array[]::text[]),
    ('receitas_extrato',         array['dre', 'fluxo'],                            array[]::text[]),
    ('investimentos',            array['investimentos'],                           array['investimentos'])
  ) as t(tabela, leem, gravam) loop
    select string_agg(format('(select public.permissao_nivel(%L)) in (''ver_tudo'', ''alterar'')', a), ' or ') into ver from unnest(r.leem) a;
    execute format('create policy "financas: ver" on public.%I for select to authenticated using (%s)', r.tabela, ver);
    select string_agg(format('(select public.permissao_nivel(%L)) = ''alterar''', a), ' or ') into alterar from unnest(r.gravam) a;
    if alterar is not null then
      execute format('create policy "financas: criar" on public.%I for insert to authenticated with check (%s)', r.tabela, alterar);
      execute format('create policy "financas: alterar" on public.%I for update to authenticated using (%s) with check (%s)', r.tabela, alterar, alterar);
    end if;
    -- só as partes de uma divisão são apagadas pela tela; conta se cancela
    if r.tabela = 'contas_pagar_rateio' then
      execute format('create policy "financas: excluir" on public.%I for delete to authenticated using (%s)', r.tabela, alterar);
    end if;
  end loop;
end $$;
