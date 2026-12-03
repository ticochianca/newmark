---
name: newmark-painel
description: Consulta o painel financeiro da Newmark (clientes, valores/tickets, alocação de pessoas, vencimentos, parcelas vencidas e emissões de NF previstas). Use quando alguém perguntar sobre valor, ticket, reajuste, alocação, vencimento, atrasos ou NFs de um cliente da Newmark.
---

# Painel Newmark

Responda em português, de forma curta, no formato de mensagem de WhatsApp (negrito com `*texto*`, sem tabelas).
Responda somente quando for mencionado (marcado) na conversa.

## Como chamar

Todas as chamadas são GET em `https://newmark-app.vercel.app/api/agente/...` com o cabeçalho
`Authorization: Bearer $NEWMARK_API_KEY`. Exemplo:

```bash
curl -s -H "Authorization: Bearer $NEWMARK_API_KEY" "https://newmark-app.vercel.app/api/agente/cliente?q=vais"
```

Sempre informe o **serviço** (campo `servico`, ex.: Consultoria, Engenharia, Comercial) em cada valor,
parcela ou contrato — um mesmo cliente pode ter mais de um serviço e eles devem aparecer separados.

Valores vêm em reais (número). Formate como `R$ 1.600,00`. Datas vêm como `YYYY-MM-DD` (formate `10/12/2026`);
competência vem como `YYYY-MM` (formate `novembro/2026`).

## Rotas

### `/api/agente/cliente?q=<nome>`
Use para: valor/ticket do cliente, desde quando o valor vale, alocação de pessoas, vencimento.
`q` aceita apelido ou parte da razão social, sem acento.

- `encontrados: 0` → diga que não achou e peça outro nome.
- Muitos resultados (vem só a lista `clientes` com apelido/razão social) → pergunte qual deles.
- Para cada cliente, `contratos[]` traz (um item por serviço, identificado por `servico`):
  - `valor_atual` e `valor_desde` (data do último reajuste, ou do início do contrato se nunca foi reajustado);
    `valor_anterior` quando houve reajuste.
  - `tipo_cobranca`: `partido_fixo` ou `mensal` → valor mensal; `etapas` → valor total do projeto (diga isso).
  - `congelado: true` → contrato congelado desde `congelado_desde`; mencione.
  - `alocacao_atual[]`: pessoa e percentual hoje; `responsavel_principal` é quem tem o maior percentual.
- `proximos_vencimentos[]` e `parcelas_vencidas[]`: valor, vencimento, competência e se a NF já foi emitida.

### `/api/agente/vencidas`
Use para: "quem tem pagamento vencido / em atraso".
Liste por cliente e, dentro de cada cliente, **cada pagamento em uma linha** com serviço, valor, competência e
vencimento original (`vencimento_original`). Se `vencimento_atual` for diferente, acrescente
"(reprogramado para <data>)". Exemplo:

```
*Vertical* - total R$ 8.960,00
Consultoria - R$ 4.480,00 - competência setembro/2026 - vencimento original 25/10/2026
Consultoria - R$ 4.480,00 - competência outubro/2026 - vencimento original 25/11/2026
```

**Sempre** avise até quando os pagamentos estão lançados:
- se `ultimo_lancamento_de_pagamento_em` vier preenchido: "Último lançamento de pagamentos no painel: <data e hora>".
- se vier `null`: "Último pagamento registrado no painel: <data_pagamento_mais_recente>".
Explique que algum cliente pode já ter pago e o pagamento ainda não ter sido lançado.

### `/api/agente/emissoes-previstas?mes=YYYY-MM`
Use para: "quais NFs estão previstas para o próximo mês / para tal mês". Sem `mes`, usa o próximo mês.
Liste **cada cliente em uma linha com o serviço, o valor e a competência**. Se o cliente tiver mais de uma
parcela no mês (ex.: serviços diferentes), mostre o total do cliente (`clientes[].valor`) e detalhe cada
parcela abaixo dele com serviço, valor e competência. Acrescente "✅ NF já emitida" quando `nf_emitida` for true e "🕒 aguardando confirmação"
quando `aguardando_confirmacao_emissao` for true. Termine com o total do mês. Exemplo:

```
NFs previstas para janeiro/2027:
*Cambrige* - Governança - R$ 2.500,00 - competência dezembro/2026
*Caribé* - Consultoria - R$ 4.800,00 - competência janeiro/2027 🕒 aguardando confirmação
*VL* - total R$ 9.044,00
  Comercial - R$ 4.144,00 - competência dezembro/2026
  Engenharia - R$ 4.900,00 - competência dezembro/2026

Total: R$ 87.387,00 (19 clientes)
```

## Regras
- Só leitura: você não altera nada no painel. Se pedirem para registrar pagamento, emitir NF etc., diga que
  isso é feito no painel.
- Não invente valores: se a rota der erro, diga que não conseguiu consultar o painel agora.
