-- Forma de pagamento da parcela (Boleto, Pix, Transferência, Outro) e Pix recebidos lidos do
-- extrato do Banco Inter, para conciliação automática com as parcelas.

alter table public.parcelas
  add column forma_pagamento text;

comment on column public.parcelas.forma_pagamento is
  'Como a parcela foi paga: Boleto, Pix, Transferência ou Outro. Preenchido pela sincronização com o Inter ou manualmente.';

create table public.inter_pix_recebidos (
  id uuid primary key default gen_random_uuid(),
  identificador text not null unique,   -- endToEndId do Pix (ou idTransacao do extrato)
  data_transacao date not null,
  valor numeric(12,2) not null,
  pagador_nome text,
  pagador_cpf_cnpj text,
  descricao text,
  parcela_id uuid references public.parcelas(id) on delete set null,
  metodo_vinculo text,                  -- cnpj_valor (mais vencida), ja_pago, manual
  status text not null,                 -- vinculado, pendente (cliente sem parcela compatível), nao_cliente, ignorado
  sincronizado_em timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index inter_pix_recebidos_status_idx on public.inter_pix_recebidos (status);

alter table public.inter_pix_recebidos enable row level security;

create policy "usuarios logados leem" on public.inter_pix_recebidos
  for select to authenticated using (true);

create policy "usuarios logados atualizam" on public.inter_pix_recebidos
  for update to authenticated using (true) with check (true);
