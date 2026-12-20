-- Servidor MCP "Newmark" (conector personalizado do claude.ai): OAuth 2.1 e "atualizado_em" confiável.
-- Rode uma vez no SQL Editor do Supabase. Ver MCP_NEWMARK.md.

-- ── OAuth 2.1 (registro dinâmico de cliente, código com PKCE, tokens) ─────────────────────────────
-- Só o servidor (service role) lê e grava. Tokens, códigos e segredos ficam só como hash SHA-256.
create table if not exists public.mcp_oauth_clientes (
  client_id text primary key,
  client_name text,
  redirect_uris text[] not null,
  segredo_hash text,                       -- null = cliente público (só PKCE)
  created_at timestamptz not null default now()
);

create table if not exists public.mcp_oauth_codigos (
  codigo_hash text primary key,
  client_id text not null references public.mcp_oauth_clientes(client_id) on delete cascade,
  usuario_id uuid not null references auth.users(id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  escopo text,
  recurso text,
  expira_em timestamptz not null,
  usado boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.mcp_oauth_tokens (
  token_hash text primary key,
  tipo text not null check (tipo in ('acesso', 'renovacao')),
  client_id text not null references public.mcp_oauth_clientes(client_id) on delete cascade,
  usuario_id uuid not null references auth.users(id) on delete cascade,
  escopo text,
  recurso text,
  expira_em timestamptz not null,
  revogado boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists mcp_oauth_tokens_usuario_idx on public.mcp_oauth_tokens (usuario_id);

alter table public.mcp_oauth_clientes enable row level security;
alter table public.mcp_oauth_codigos enable row level security;
alter table public.mcp_oauth_tokens enable row level security;
-- (sem policies: nenhum acesso pelo navegador; só a service role do servidor)

-- ── "atualizado_em": data da última alteração ───────────────────────────────────────────────────
create or replace function public.tocar_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- parcelas e reembolsos ganham updated_at (começa igual ao created_at)
alter table public.parcelas add column if not exists updated_at timestamptz;
update public.parcelas set updated_at = created_at where updated_at is null;
alter table public.parcelas alter column updated_at set default now();

alter table public.reembolsos add column if not exists updated_at timestamptz;
update public.reembolsos set updated_at = created_at where updated_at is null;
alter table public.reembolsos alter column updated_at set default now();

drop trigger if exists parcelas_tocar_updated_at on public.parcelas;
create trigger parcelas_tocar_updated_at before update on public.parcelas
  for each row execute function public.tocar_updated_at();

drop trigger if exists reembolsos_tocar_updated_at on public.reembolsos;
create trigger reembolsos_tocar_updated_at before update on public.reembolsos
  for each row execute function public.tocar_updated_at();

-- contas_pagar já tem updated_at, mas nem toda tela o atualiza
drop trigger if exists contas_pagar_tocar_updated_at on public.contas_pagar;
create trigger contas_pagar_tocar_updated_at before update on public.contas_pagar
  for each row execute function public.tocar_updated_at();
