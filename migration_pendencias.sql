-- Pendências (tarefas) do financeiro: criadas no painel ou pelo Teco (assistente no WhatsApp),
-- ex.: "emitir a NF do cliente novo X em dezembro". O Teco só cria/consulta/conclui pendências;
-- não altera parcelas, pagamentos ou NFs.

create table public.pendencias (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  tipo text not null default 'outro' check (tipo in ('emitir_nf', 'cadastrar_cliente', 'cobranca', 'outro')),
  cliente_id uuid references public.clientes(id) on delete set null,
  cliente_nome text,                    -- nome como foi falado (cliente novo pode não estar cadastrado)
  mes_referencia text check (mes_referencia ~ '^\d{4}-\d{2}$'),
  prazo date,
  valor numeric(12,2),
  detalhes text,
  status text not null default 'aberta' check (status in ('aberta', 'concluida', 'cancelada')),
  origem text not null default 'painel' check (origem in ('painel', 'teco')),
  solicitado_por text,                  -- quem pediu (no WhatsApp ou no painel)
  grupo text,                           -- grupo/conversa de origem
  mensagem_origem text,                 -- trecho da mensagem que gerou a pendência
  concluida_em timestamptz,
  concluida_por text,                   -- quem confirmou a conclusão
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pendencias_status_idx on public.pendencias (status);

alter table public.pendencias enable row level security;
revoke all on table public.pendencias from anon;
create policy "painel: usuarios ativos" on public.pendencias
  for all to authenticated using (public.usuario_ativo()) with check (public.usuario_ativo());
