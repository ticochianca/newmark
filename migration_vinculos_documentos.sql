-- Registro dos vínculos de NF + boleto do Banco Inter a parcelas feitos fora da conciliação automática
-- (ex.: pelo Teco, com confirmação do Thiago). Guarda quem pediu e quem confirmou.

create table public.vinculos_documentos (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references public.contratos(id) on delete cascade,
  parcela_id uuid not null references public.parcelas(id) on delete cascade,
  inter_cobranca_id uuid references public.inter_cobrancas(id) on delete set null,
  nf_numero text,
  origem text not null default 'teco',
  solicitado_por text,
  confirmado_por text,
  created_at timestamptz not null default now(),
  unique (parcela_id, inter_cobranca_id, nf_numero)
);

alter table public.vinculos_documentos enable row level security;
revoke all on table public.vinculos_documentos from anon;
create policy "painel: usuarios ativos leem" on public.vinculos_documentos
  for select to authenticated using (public.usuario_ativo());
