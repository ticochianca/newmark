-- Boletos lidos da API de Cobrança do Banco Inter (sincronização diária / botão na tela de Emissões).
-- Cada boleto é ligado a uma parcela quando a correspondência é segura. Recebimentos
-- ficam pendentes de confirmação (status_confirmacao = 'pendente') até alguém aprovar no painel;
-- só então a parcela é marcada como paga.

create table public.inter_cobrancas (
  id uuid primary key default gen_random_uuid(),
  codigo_solicitacao text not null unique,
  seu_numero text,
  nosso_numero text,
  situacao text not null,               -- RECEBIDO, A_RECEBER, ATRASADO, CANCELADO, EXPIRADO, ...
  data_situacao date,
  data_emissao date,
  data_vencimento date,
  valor_nominal numeric(12,2),
  valor_recebido numeric(12,2),
  origem_recebimento text,              -- BOLETO ou PIX
  pagador_nome text,
  pagador_cpf_cnpj text,
  parcela_id uuid references public.parcelas(id) on delete set null,
  metodo_vinculo text,                  -- seu_numero_nf, seu_numero_parcela, cnpj_valor_vencimento, manual
  status_confirmacao text not null default 'nao_aplicavel', -- nao_aplicavel, pendente, confirmado, ignorado
  confirmado_em timestamptz,
  sincronizado_em timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index inter_cobrancas_parcela_idx on public.inter_cobrancas (parcela_id);
create index inter_cobrancas_status_idx on public.inter_cobrancas (status_confirmacao);

-- Só usuários logados no painel acessam; a sincronização usa a service role (ignora RLS).
alter table public.inter_cobrancas enable row level security;

create policy "usuarios logados leem" on public.inter_cobrancas
  for select to authenticated using (true);

create policy "usuarios logados atualizam" on public.inter_cobrancas
  for update to authenticated using (true) with check (true);

alter table public.parcelas
  add column inter_codigo_solicitacao text;

comment on column public.parcelas.inter_codigo_solicitacao is
  'codigoSolicitacao do boleto no Banco Inter vinculado a esta parcela (preenchido pela sincronização).';
