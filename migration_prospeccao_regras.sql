-- Regras de comissão de prospecção por contrato e comissões geradas a cada parcela paga.
-- Ex.: Cambridge → Renata recebe 42,5% de cada parcela, lançado como comissão pendente quando a parcela fica "Paga".
-- A comissão única antiga (contratos.prospeccao_*) continua existindo para os contratos que já a usam.
-- Rode uma vez no SQL Editor do Supabase. Depende de migration_rls.sql e migration_mcp.sql (tocar_updated_at).

create table if not exists public.prospeccao_regras (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references public.contratos(id) on delete cascade,
  usuario_id uuid not null references public.profiles(id),
  percentual numeric(6,3) not null check (percentual > 0 and percentual <= 100),
  gatilho text not null default 'parcela_paga' check (gatilho in ('parcela_paga')),
  ativo boolean not null default true,
  observacao text,
  created_at timestamptz not null default now()
);
create index if not exists prospeccao_regras_contrato_idx on public.prospeccao_regras (contrato_id);

create table if not exists public.prospeccao_comissoes (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references public.contratos(id) on delete cascade,
  usuario_id uuid not null references public.profiles(id),
  regra_id uuid references public.prospeccao_regras(id) on delete set null,
  parcela_id uuid references public.parcelas(id) on delete set null,
  valor numeric(12,2) not null check (valor > 0),
  status text not null default 'Pendente' check (status in ('Pendente', 'Pago', 'Cancelado')),
  data date not null default ((now() at time zone 'America/Recife')::date),
  data_pagamento date,
  descricao text,
  observacao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (regra_id, parcela_id)
);
create index if not exists prospeccao_comissoes_contrato_idx on public.prospeccao_comissoes (contrato_id);
create index if not exists prospeccao_comissoes_status_idx on public.prospeccao_comissoes (status);

drop trigger if exists prospeccao_comissoes_tocar_updated_at on public.prospeccao_comissoes;
create trigger prospeccao_comissoes_tocar_updated_at before update on public.prospeccao_comissoes
  for each row execute function public.tocar_updated_at();

-- Mesmo acesso das outras tabelas do painel (usuários logados e ativos); a tela limita quem altera
do $$
declare t text;
begin
  foreach t in array array['prospeccao_regras', 'prospeccao_comissoes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('drop policy if exists "painel: usuarios ativos" on public.%I', t);
    execute format('create policy "painel: usuarios ativos" on public.%I for all to authenticated using (public.usuario_ativo()) with check (public.usuario_ativo())', t);
  end loop;
end $$;

-- Parcela ficou "Paga": lança a comissão de cada regra ativa do contrato (uma vez por regra e parcela).
-- Parcela deixou de estar paga: apaga a comissão que ainda estava pendente.
create or replace function public.prospeccao_comissao_da_parcela() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Paga' and (tg_op = 'INSERT' or old.status is distinct from 'Paga') then
    insert into public.prospeccao_comissoes (contrato_id, usuario_id, regra_id, parcela_id, valor, data, descricao)
    select r.contrato_id, r.usuario_id, r.id, new.id, round(new.valor * r.percentual / 100, 2),
           coalesce(new.data_pagamento, (now() at time zone 'America/Recife')::date),
           'Parcela ' || coalesce(new.numero::text, '?') || ' — ' || replace(rtrim(rtrim(r.percentual::text, '0'), '.'), '.', ',') || '%'
    from public.prospeccao_regras r
    where r.contrato_id = new.contrato_id and r.ativo and r.gatilho = 'parcela_paga' and round(new.valor * r.percentual / 100, 2) > 0
    on conflict (regra_id, parcela_id) do nothing;
  elsif tg_op = 'UPDATE' and old.status = 'Paga' and new.status is distinct from 'Paga' then
    delete from public.prospeccao_comissoes where parcela_id = new.id and regra_id is not null and status = 'Pendente';
  end if;
  return new;
end;
$$;
drop trigger if exists parcelas_prospeccao_comissao on public.parcelas;
create trigger parcelas_prospeccao_comissao after insert or update of status on public.parcelas
  for each row execute function public.prospeccao_comissao_da_parcela();
