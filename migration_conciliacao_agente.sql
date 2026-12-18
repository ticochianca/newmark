-- Conciliação de contas a pagar pela API de agente (Teco): identificadores Pix, sinal de revisão, auditoria
-- e a função que grava a baixa numa única transação. Rode uma vez no SQL Editor do Supabase.
-- Depende de migration_contas_pagar.sql.

-- Identificadores verificáveis do Pix (o código de barras do boleto já existe em contas_pagar.codigo_barras)
alter table public.contas_pagar add column if not exists pix_e2e text;   -- endToEndId do comprovante (E + 31)
alter table public.contas_pagar add column if not exists pix_txid text;  -- txid da cobrança / QR Code
-- Conciliação que precisa de revisão (ex.: pagamento estornado depois de conciliado)
alter table public.contas_pagar add column if not exists revisao_conciliacao text;
alter table public.contas_pagar add column if not exists revisao_conciliacao_em timestamptz;

-- Novo método de conciliação: 'agente' (baixa pela API do Teco)
alter table public.contas_pagar drop constraint if exists contas_pagar_metodo_conciliacao_check;
alter table public.contas_pagar add constraint contas_pagar_metodo_conciliacao_check
  check (metodo_conciliacao in ('automatico', 'manual', 'agente'));

-- Trilha de auditoria: quem executou, IDs, evidência usada e estado anterior da conta
create table if not exists public.contas_pagar_conciliacao_log (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid references public.contas_pagar(id) on delete set null,
  extrato_id text,
  acao text not null check (acao in ('conciliada', 'repetida', 'conflito', 'recusada', 'estorno_sinalizado')),
  motivo text,
  executado_por text not null,
  evidencia jsonb,
  estado_anterior jsonb,
  created_at timestamptz not null default now()
);
create index if not exists contas_pagar_conciliacao_log_conta_idx on public.contas_pagar_conciliacao_log (conta_id, created_at desc);
create index if not exists contas_pagar_conciliacao_log_extrato_idx on public.contas_pagar_conciliacao_log (extrato_id);

alter table public.contas_pagar_conciliacao_log enable row level security;
drop policy if exists "conciliacao log: admin le" on public.contas_pagar_conciliacao_log;
create policy "conciliacao log: admin le" on public.contas_pagar_conciliacao_log
  for select to authenticated using (public.usuario_admin());
-- (sem policy de escrita: só o servidor, com a service role, grava)

-- Baixa atômica: trava a conta, revalida, vincula a transação, marca como paga (data e valor do extrato)
-- e registra a auditoria — tudo ou nada. Repetir o mesmo pedido devolve 'ja_conciliada' sem nova baixa.
create or replace function public.conciliar_conta_agente(
  p_conta_id uuid,
  p_extrato_id text,
  p_data date,
  p_valor numeric,
  p_descricao text,
  p_evidencia jsonb,
  p_executado_por text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.contas_pagar%rowtype;
  outra uuid;
begin
  select * into c from public.contas_pagar where id = p_conta_id for update;
  if not found then
    return jsonb_build_object('resultado', 'nao_encontrada');
  end if;

  if c.extrato_id = p_extrato_id then
    insert into public.contas_pagar_conciliacao_log (conta_id, extrato_id, acao, motivo, executado_por, evidencia)
    values (p_conta_id, p_extrato_id, 'repetida', 'pedido repetido; nenhuma nova baixa', p_executado_por, p_evidencia);
    return jsonb_build_object('resultado', 'ja_conciliada');
  end if;

  if c.extrato_id is not null then
    insert into public.contas_pagar_conciliacao_log (conta_id, extrato_id, acao, motivo, executado_por, evidencia, estado_anterior)
    values (p_conta_id, p_extrato_id, 'conflito', 'conta já conciliada com outra transação', p_executado_por, p_evidencia, to_jsonb(c));
    return jsonb_build_object('resultado', 'conflito', 'motivo', 'a conta já está conciliada com outra transação');
  end if;

  select id into outra from public.contas_pagar where extrato_id = p_extrato_id and id <> p_conta_id limit 1;
  if outra is not null then
    insert into public.contas_pagar_conciliacao_log (conta_id, extrato_id, acao, motivo, executado_por, evidencia, estado_anterior)
    values (p_conta_id, p_extrato_id, 'conflito', 'transação já vinculada à conta ' || outra, p_executado_por, p_evidencia, to_jsonb(c));
    return jsonb_build_object('resultado', 'conflito', 'motivo', 'a transação já está vinculada a outra conta');
  end if;

  if exists (select 1 from public.extrato_saidas_ignoradas where extrato_id = p_extrato_id) then
    insert into public.contas_pagar_conciliacao_log (conta_id, extrato_id, acao, motivo, executado_por, evidencia, estado_anterior)
    values (p_conta_id, p_extrato_id, 'conflito', 'transação marcada como não é conta a pagar', p_executado_por, p_evidencia, to_jsonb(c));
    return jsonb_build_object('resultado', 'conflito', 'motivo', 'a transação foi marcada como "não é conta a pagar" no Extrato');
  end if;

  if c.status not in ('Programado', 'Pago') then
    insert into public.contas_pagar_conciliacao_log (conta_id, extrato_id, acao, motivo, executado_por, evidencia, estado_anterior)
    values (p_conta_id, p_extrato_id, 'recusada', 'conta ' || c.status, p_executado_por, p_evidencia, to_jsonb(c));
    return jsonb_build_object('resultado', 'recusada', 'motivo', 'a conta está "' || c.status || '"');
  end if;

  update public.contas_pagar set
    status = 'Conciliado',
    extrato_id = p_extrato_id,
    extrato_data = p_data,
    extrato_descricao = left(p_descricao, 300),
    data_pagamento = p_data,
    valor_pago = p_valor,
    conciliado_em = now(),
    metodo_conciliacao = 'agente',
    revisao_conciliacao = null,
    revisao_conciliacao_em = null,
    updated_at = now()
  where id = p_conta_id;

  insert into public.contas_pagar_conciliacao_log (conta_id, extrato_id, acao, executado_por, evidencia, estado_anterior)
  values (p_conta_id, p_extrato_id, 'conciliada', p_executado_por, p_evidencia, to_jsonb(c));

  return jsonb_build_object('resultado', 'conciliada');
exception when unique_violation then
  -- outra requisição vinculou a mesma transação ao mesmo tempo (índice único em extrato_id): nada foi alterado
  return jsonb_build_object('resultado', 'conflito', 'motivo', 'a transação já está vinculada a outra conta');
end;
$$;

revoke all on function public.conciliar_conta_agente(uuid, text, date, numeric, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.conciliar_conta_agente(uuid, text, date, numeric, text, jsonb, text) to service_role;
