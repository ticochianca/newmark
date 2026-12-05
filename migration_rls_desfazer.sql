-- EMERGÊNCIA: desfaz migration_rls.sql se o painel ou o site pararem de funcionar.
-- Volta ao comportamento antigo (acesso aberto pela chave pública) — use só como
-- medida temporária e avise para corrigirmos.

drop trigger if exists proteger_campos_profile on public.profiles;

do $$
declare t text; pol record;
begin
  for pol in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'clientes','contratos','parcelas','contrato_atendentes','agenda','reembolsos','profiles',
      'site_artigos','site_cases','site_clientes','site_contatos')
  loop
    execute format('drop policy %I on %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  end loop;

  foreach t in array array['clientes','contratos','parcelas','contrato_atendentes','agenda','reembolsos','profiles',
                           'site_artigos','site_cases','site_clientes','site_contatos']
  loop
    execute format('alter table public.%I disable row level security', t);
    execute format('grant all on table public.%I to anon, authenticated', t);
  end loop;
end $$;
