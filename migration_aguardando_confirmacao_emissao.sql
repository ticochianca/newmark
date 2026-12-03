-- Marca parcelas cuja emissão da NF está aguardando confirmação do cliente
-- (botão de relógio na tela de Emissões). Parcelas sem NF e sem essa marca
-- aparecem no filtro "Sem NF, emissão autorizada".

alter table public.parcelas
  add column aguardando_confirmacao_emissao boolean not null default false;

comment on column public.parcelas.aguardando_confirmacao_emissao is
  'true = emissão da NF aguardando confirmação (não autorizada ainda). false = emissão autorizada.';
