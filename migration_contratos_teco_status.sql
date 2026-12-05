-- Complemento de migration_contratos_teco.sql: permite o status 'Aguardando aprovação' nos contratos
-- (mantendo todos os status já usados pelo painel).

alter table public.contratos drop constraint if exists contratos_status_check;
alter table public.contratos add constraint contratos_status_check
  check (status in ('Em andamento', 'Concluído', 'Finalizado', 'Cancelado', 'Pausado', 'Aguardando aprovação'));
