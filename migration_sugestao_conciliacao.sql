-- Conciliação "muito provável": o Teco não dá baixa quando não tem certeza, mas deixa a saída do extrato
-- sugerida na conta para o Thiago confirmar ou recusar em Contas a pagar. Rode uma vez no SQL Editor do Supabase.
-- Depende de migration_conciliacao_agente.sql.

-- Sugestão pendente: { transacao_id, data_liquidacao, valor_centavos, meio_pagamento, descricao, motivo,
--                      motivo_texto, coincidencias?, sugerida_por, sugerida_em, observacao? }
alter table public.contas_pagar add column if not exists sugestao_conciliacao jsonb;
-- Saídas que o Thiago disse que NÃO são essa conta (não voltam a ser sugeridas para ela)
alter table public.contas_pagar add column if not exists sugestoes_recusadas text[] not null default '{}';

-- Novas ações na trilha de auditoria
alter table public.contas_pagar_conciliacao_log drop constraint if exists contas_pagar_conciliacao_log_acao_check;
alter table public.contas_pagar_conciliacao_log add constraint contas_pagar_conciliacao_log_acao_check
  check (acao in ('conciliada', 'repetida', 'conflito', 'recusada', 'estorno_sinalizado',
                  'sugerida', 'sugestao_confirmada', 'sugestao_recusada'));
