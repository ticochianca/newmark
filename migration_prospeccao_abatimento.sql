-- Regra de prospecção com imposto abatido: comissão = parcela × (1 − abatimento%) × percentual%.
-- Ex.: Campos e Pedrosa, parcela R$ 5.500, abatimento 15%, percentual 30% → R$ 1.402,50.
-- Rode uma vez no SQL Editor do Supabase, depois de migration_prospeccao_regras.sql.

alter table public.prospeccao_regras add column if not exists abatimento numeric(5,2) not null default 0
  check (abatimento >= 0 and abatimento < 100);

-- Texto do percentual: 42.500 → "42,5"
create or replace function public.pct_texto(p numeric) returns text language sql immutable as $$
  select replace(rtrim(rtrim(p::text, '0'), '.'), '.', ',')
$$;

create or replace function public.prospeccao_comissao_da_parcela() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Paga' and (tg_op = 'INSERT' or old.status is distinct from 'Paga') then
    insert into public.prospeccao_comissoes (contrato_id, usuario_id, regra_id, parcela_id, valor, data, descricao)
    select r.contrato_id, r.usuario_id, r.id, new.id,
           round(new.valor * (1 - r.abatimento / 100) * r.percentual / 100, 2),
           coalesce(new.data_pagamento, (now() at time zone 'America/Recife')::date),
           'Parcela ' || coalesce(new.numero::text, '?') || ' — ' || public.pct_texto(r.percentual) || '%'
             || case when r.abatimento > 0 then ' do líquido (−' || public.pct_texto(r.abatimento) || '% imposto)' else '' end
    from public.prospeccao_regras r
    where r.contrato_id = new.contrato_id and r.ativo and r.gatilho = 'parcela_paga'
      and round(new.valor * (1 - r.abatimento / 100) * r.percentual / 100, 2) > 0
    on conflict (regra_id, parcela_id) do nothing;
  elsif tg_op = 'UPDATE' and old.status = 'Paga' and new.status is distinct from 'Paga' then
    delete from public.prospeccao_comissoes where parcela_id = new.id and regra_id is not null and status = 'Pendente';
  end if;
  return new;
end;
$$;
