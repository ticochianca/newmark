-- Contas a pagar: programação de pagamentos, recorrências e conciliação com as saídas do extrato do Inter.
-- Rodar uma vez no SQL Editor do Supabase. Acesso pelo painel só para Administradores.

-- Contas recorrentes (contador, escritório, plano de saúde, DAS…): geram as contas dos próximos meses
create table if not exists public.contas_recorrentes (
  id uuid primary key default gen_random_uuid(),
  favorecido text not null,
  favorecido_doc text,                 -- CNPJ/CPF só com dígitos (ajuda a conciliar Pix)
  descricao text,
  valor numeric(12,2) not null check (valor > 0),
  valor_variavel boolean not null default false,  -- ex.: DAS: o valor é estimativa até chegar a guia
  dia_vencimento int not null check (dia_vencimento between 1 and 31),
  forma text not null default 'boleto' check (forma in ('boleto','pix','debito','transferencia','outro')),
  pix_chave text,
  inicio date not null default current_date,
  fim date,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.contas_pagar (
  id uuid primary key default gen_random_uuid(),
  favorecido text not null,
  favorecido_doc text,
  descricao text,
  valor numeric(12,2) not null check (valor > 0),
  valor_estimado boolean not null default false,
  vencimento date not null,
  forma text not null default 'boleto' check (forma in ('boleto','pix','debito','transferencia','outro')),
  codigo_barras text,                  -- só dígitos (linha digitável ou código de barras)
  pix_chave text,
  documento_url text,                  -- boleto / cobrança
  -- Programado → Pago (comprovante recebido, aguardando conciliação) → Conciliado (achado no extrato)
  status text not null default 'Programado' check (status in ('Programado','Pago','Conciliado','Cancelado')),
  data_pagamento date,
  valor_pago numeric(12,2),
  comprovante_url text,
  extrato_id text unique,              -- idTransacao do extrato do Inter
  extrato_data date,
  extrato_descricao text,
  conciliado_em timestamptz,
  metodo_conciliacao text check (metodo_conciliacao in ('automatico','manual')),
  recorrencia_id uuid references public.contas_recorrentes(id) on delete set null,
  origem text not null default 'painel' check (origem in ('painel','teco','extrato','recorrencia')),
  solicitado_por text,
  confirmado_por text,
  observacao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists contas_pagar_vencimento_idx on public.contas_pagar (vencimento);
create index if not exists contas_pagar_status_idx on public.contas_pagar (status);
create unique index if not exists contas_pagar_recorrencia_mes_idx on public.contas_pagar (recorrencia_id, vencimento) where recorrencia_id is not null;

-- Saídas do extrato marcadas como "não é conta a pagar" (tarifa, transferência entre contas…)
create table if not exists public.extrato_saidas_ignoradas (
  extrato_id text primary key,
  data date,
  valor numeric(12,2),
  descricao text,
  motivo text,
  created_at timestamptz not null default now()
);

alter table public.contas_recorrentes enable row level security;
alter table public.contas_pagar enable row level security;
alter table public.extrato_saidas_ignoradas enable row level security;

drop policy if exists "contas: admin" on public.contas_recorrentes;
drop policy if exists "contas: admin" on public.contas_pagar;
drop policy if exists "contas: admin" on public.extrato_saidas_ignoradas;
create policy "contas: admin" on public.contas_recorrentes for all to authenticated using (public.usuario_admin()) with check (public.usuario_admin());
create policy "contas: admin" on public.contas_pagar for all to authenticated using (public.usuario_admin()) with check (public.usuario_admin());
create policy "contas: admin" on public.extrato_saidas_ignoradas for all to authenticated using (public.usuario_admin()) with check (public.usuario_admin());
