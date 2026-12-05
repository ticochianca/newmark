-- Contratos lançados pelo Teco a partir de propostas fechadas: ficam com status
-- 'Aguardando aprovação' e SEM parcelas até o Thiago aprovar no painel (tela de Contratos).
-- Os parâmetros (cobrança, alocação, prospecção, retenção) ficam em "rascunho" e só são
-- aplicados na aprovação.

alter table public.contratos
  add column origem text not null default 'painel',
  add column rascunho jsonb,
  add column aprovado_em timestamptz,
  add column aprovado_por text;

comment on column public.contratos.rascunho is
  'Parâmetros propostos pelo Teco (cobranca, alocacao, prospeccao, retencao, dados da proposta). Aplicados na aprovação.';

-- Pendência "Aprovar contrato" ligada ao contrato
alter table public.pendencias
  add column contrato_id uuid references public.contratos(id) on delete cascade;

alter table public.pendencias drop constraint if exists pendencias_tipo_check;
alter table public.pendencias add constraint pendencias_tipo_check
  check (tipo in ('emitir_nf', 'cadastrar_cliente', 'cobranca', 'aprovar_contrato', 'outro'));
