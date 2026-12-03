-- Momento em que o pagamento foi lançado no painel (diferente de data_pagamento, que é
-- a data em que o cliente pagou). Usado pelo assistente para dizer até quando os
-- pagamentos estão atualizados ("último lançamento de pagamentos foi em ...").

alter table public.parcelas
  add column pagamento_registrado_em timestamptz;

comment on column public.parcelas.pagamento_registrado_em is
  'Quando o pagamento foi registrado no painel. Null para pagamentos lançados antes desta coluna existir.';
