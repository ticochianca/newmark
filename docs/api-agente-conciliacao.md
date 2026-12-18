# API de agente: conciliação de contas a pagar com o extrato do Inter

Base: `https://newmark-app.vercel.app/api/agente/contas-pagar/conciliacao`

A API **só registra um pagamento que já aconteceu**, ou seja, uma saída já liquidada no extrato do Banco Inter. Ela
nunca inicia, autoriza ou agenda um pagamento.

Código:
- regras: `src/lib/conciliacaoAgente.mjs`;
- rota: `src/app/api/agente/contas-pagar/conciliacao/route.js`;
- gravação atômica: função SQL `conciliar_conta_agente` em `migration_conciliacao_agente.sql`;
- testes: `tests/conciliacaoAgente.test.mjs`.

## Acesso

| | |
|---|---|
| Cabeçalho | `Authorization: Bearer <OPENCLAW_API_KEY>` (a mesma chave do Teco) |
| Permissão própria (opcional) | Com `OPENCLAW_CONCILIACAO_API_KEY` configurada na Vercel, só ela vale nesta rota e a chave geral recebe `403`. A chave de conciliação não abre as outras rotas (`401`). |
| Escopo | Só contas de `contas_pagar` (as contas a pagar da Newmark) e só a conta corrente Newmark no Inter. |
| Extrato | Nunca é devolvido inteiro. Só aparecem as transações que correspondem a alguma conta. |
| Quem executou | Opcional: cabeçalho `X-Executado-Por: <nome>`, gravado na auditoria como `agente:conciliacao (<nome>)`. |

## GET: consulta

```
GET /api/agente/contas-pagar/conciliacao?de=2026-11-20&ate=2026-12-18&conta_id=<uuid>&situacao=confirmavel&pagina=1&por_pagina=50
```

| Parâmetro | Padrão | Regra |
|---|---|---|
| `de`, `ate` | últimos 30 dias até hoje | `YYYY-MM-DD`, no máximo 89 dias (limite do Inter) |
| `conta_id` | todas | uuid de uma conta |
| `situacao` | todas | `confirmavel`, `ambigua`, `sem_correspondencia` ou `ja_conciliada` |
| `pagina`, `por_pagina` | 1, 50 | `por_pagina` vai até 200 |

O período define quais **saídas** são avaliadas. Sem `conta_id`, entram:
- as contas em aberto com vencimento entre `de − 10` e `ate + 15` dias;
- as contas marcadas como pagas com data de pagamento em `de ± 3` dias;
- as contas conciliadas com uma saída do período.

A unicidade é sempre conferida contra **todas** as contas em aberto.

Resposta `200`:

```json
{
  "extrato_atualizado_em": "2026-12-18T11:31:11.270Z",
  "fonte": "Banco Inter (consulta ao vivo)",
  "ultima_movimentacao_em": "2026-12-18 00:11:37.000",
  "periodo": { "de": "2026-11-20", "ate": "2026-12-18" },
  "resumo": { "confirmavel": 1, "ambigua": 1, "sem_correspondencia": 3, "ja_conciliada": 4 },
  "total": 9, "total_paginas": 1, "pagina": 1, "por_pagina": 50,
  "itens": [{
    "conta_id": "…", "situacao": "confirmavel",
    "transacao_id": "…", "data_liquidacao": "2026-12-17", "valor_centavos": 239935, "meio_pagamento": "boleto",
    "motivo": "codigo_barras", "motivo_texto": "código de barras e valor exatos",
    "conta": { "favorecido": "…", "descricao": "…", "vencimento": "2026-12-20", "valor_centavos": 239935, "status": "Programado" },
    "candidatos": [], "revisao": null
  }]
}
```

- **`extrato_atualizado_em`:** hora da consulta. O extrato é lido ao vivo no Inter e não existe cópia local.
- **`ultima_movimentacao_em`:** a movimentação mais recente que o Inter devolveu, no horário de Brasília e no formato do Inter.
- **`meio_pagamento`:** `boleto`, `pix`, `debito`, `transferencia` ou `outro`.
- **Itens `ambigua`:** trazem `candidatos` (até 5) com `transacao_id`, `data_liquidacao`, `valor_centavos`,
  `meio_pagamento`, `motivo` e, quando falta identificador, `coincidencias`, que podem ser `valor`, `data`, `cnpj`,
  `chave_pix` e `nome`.
- **Itens `ja_conciliada`:** trazem `revisao` quando a saída foi estornada ou devolvida depois.

### Situações e motivos

| `situacao` | `motivo` | Quando |
|---|---|---|
| `confirmavel` | `codigo_barras` | Boleto: código de barras (ou linha digitável normalizada) e valor exatos |
| `confirmavel` | `pix_end_to_end` / `pix_txid` | Pix: endToEndId do comprovante ou txid da cobrança gravado na conta, e valor exato |
| `ambigua` | `sem_identificador` | Só nome, CNPJ, chave, valor e/ou data coincidem |
| `ambigua` | `pagamento_parcial` / `valor_maior` | O identificador confere, mas o valor não |
| `ambigua` | `juros_ou_multa` | Boleto pago com juros ou multa (mesmo que o valor feche) |
| `ambigua` | `valor_estimado` | O valor da conta ainda é estimativa |
| `ambigua` | `estornada` | A saída tem devolução Pix ou estorno |
| `ambigua` | `mais_de_uma_saida` / `saida_disputada` / `mais_de_um_candidato` | A correspondência não é única |
| `sem_correspondencia` | — | Nenhuma saída livre corresponde |
| `ja_conciliada` | `conciliada` | A conta já tem `extrato_id` |

**Regra da baixa automática (`confirmavel`).** Todas as condições abaixo precisam valer:
- a saída está liquidada no extrato, sem estorno e sem devolução;
- a saída ainda não está vinculada a nenhuma conta nem marcada como "não é conta";
- há um identificador verificável: código de barras, endToEndId ou txid;
- o valor é exato, sem juros nem multa;
- a correspondência é única: uma saída para a conta, e essa saída serve só para ela.

Todo o resto fica para revisão em **Extrato → Tratar**.

## POST: gravação

```
POST /api/agente/contas-pagar/conciliacao
Content-Type: application/json
X-Executado-Por: Teco

{ "conta_id": "<uuid>", "transacao_id": "<idTransacao do Inter>" }
```

O corpo aceita **apenas** `conta_id` e `transacao_id`; qualquer outro campo é recusado com `400`. Data e valor vêm
sempre do extrato.

Passos do servidor:
1. Lê o extrato dos últimos 89 dias até agora.
2. Revalida as regras do GET.
3. Chama `conciliar_conta_agente`, que faz numa única transação:
   - trava a conta (`FOR UPDATE`) e revalida conta e transação;
   - grava `status = 'Conciliado'`, `extrato_id`, `extrato_data` e `data_pagamento` (data do extrato), `valor_pago`
     (valor do extrato) e `metodo_conciliacao = 'agente'`;
   - registra a auditoria.

O índice único em `contas_pagar.extrato_id` impede que duas requisições simultâneas vinculem a mesma transação.

| Código | `resultado` | Quando |
|---|---|---|
| `201` | `conciliada` | Baixa feita. Traz `conciliacao` (conta, transação, data, valor em centavos, método), `evidencia` e `extrato_atualizado_em`. |
| `200` | `ja_conciliada` | Pedido repetido (mesma conta e mesma transação). Devolve a conciliação existente, sem nova baixa. |
| `409` | `conflito` | A transação já está vinculada a outra conta, a conta já está ligada a outra transação, ou a saída foi marcada como "não é conta". Nada é alterado. |
| `422` | `recusada` | Não é `confirmavel` agora. Traz `situacao`, `motivo` e `motivo_texto`; vai para revisão em Extrato → Tratar. |
| `404` | `recusada` | A conta não existe, ou a transação não está entre as saídas dos últimos 89 dias. |
| `409` | `recusada` | A conta está cancelada. |
| `400` | — | Corpo inválido ou campos a mais. |
| `401` / `403` | — | Ver **Acesso**. |
| `503` | — | As migrations ainda não foram rodadas. |

## Auditoria

A tabela `contas_pagar_conciliacao_log` só pode ser lida pelo Administrador; quem grava é só o servidor. Cada linha
guarda:
- `acao`: `conciliada`, `repetida`, `conflito`, `recusada` ou `estorno_sinalizado`;
- `motivo`;
- `executado_por`;
- `conta_id` e `extrato_id`;
- `evidencia` (JSON): regra, transação, data, valor em centavos, meio, código de barras, endToEndId, txid e hora da
  consulta ao extrato;
- `estado_anterior`: a linha inteira da conta antes da operação.

## Estorno depois da baixa

A sincronização diária (`/api/inter/sync`, às 10h UTC) lê os últimos 60 dias do extrato. Quando acha um pagamento
conciliado que foi estornado (por qualquer método), ela:
- grava `contas_pagar.revisao_conciliacao` e `revisao_conciliacao_em`;
- registra `estorno_sinalizado` na auditoria.

Na tela Extrato a saída aparece com a etiqueta "Revisar" e entra no atalho "Pendências". O GET mostra a mesma
informação em `revisao` nos itens `ja_conciliada`.

Como cada caso é detectado:
- **Pix:** pela lista `detalhes.devolucoes` da própria saída. Foi conferido com dados reais: o `rtrId` da devolução
  é o `endToEndId` do crédito devolvido.
- **Boleto:** por um crédito do tipo `ESTORNO` (ou com "estorno" no título) posterior à saída, com o mesmo código de
  barras ou o mesmo valor. A detecção é conservadora: na dúvida, a conta vai para revisão. Até agora não houve
  estorno de boleto no extrato para confirmar o formato que o Inter usa.

## Como a conta ganha um identificador Pix

Pela rota `contas-pagar` (Teco):
- `POST` com `pix_copia_cola`: o txid é extraído do campo 62/05 do QR estático;
- `POST` com `pix_txid`;
- `PATCH` de pagamento com `pix_e2e`, o endToEndId do comprovante.

As colunas `pix_e2e` e `pix_txid` vêm de `migration_conciliacao_agente.sql`. O código de barras do boleto já existia
(`codigo_barras`).

## Implantação

1. Rodar `migration_conciliacao_agente.sql` no Supabase.
2. Fazer o deploy e colar a skill atualizada no Teco (ele usa a mesma `NEWMARK_API_KEY`).
3. Opcional, para separar a permissão: criar `OPENCLAW_CONCILIACAO_API_KEY` na Vercel e trocar a chave no curl da
   seção "Baixa pelo extrato" da skill.
