# Servidor MCP "Newmark"

Servidor MCP remoto do painel da Newmark. Serve para o claude.ai, como **conector personalizado**, ler três
listas: contas a pagar em aberto, NFs a emitir e reembolsos pendentes.

- **Endpoint:** `https://newmark-app.vercel.app/mcp`
- **Transporte:** Streamable HTTP, sem sessão, com respostas em JSON. Usa o SDK oficial `@modelcontextprotocol/sdk`.
- **Dados:** lê o mesmo Supabase do painel, sem cópias.
- **Escrita:** as três ferramentas são **somente leitura** e têm `readOnlyHint: true`.
- **Acesso:** só um usuário do painel com perfil **Administrador** e ativo consegue autorizar e usar o conector.

Os nomes das ferramentas, dos parâmetros e dos campos são fixos, porque o Teco depende deles. As diferenças em
relação à especificação original estão em [Diferenças em relação à especificação](#diferenças-em-relação-à-especificação).

## Arquivos

| Arquivo | O que faz |
|---|---|
| `src/app/mcp/route.js` | Endpoint `/mcp` (POST, GET, DELETE, OPTIONS). Exige o Bearer do OAuth. |
| `src/lib/mcpServidor.js` | Registro das 3 ferramentas e consultas ao Supabase. |
| `src/lib/mcpDados.mjs` | Regras puras: filtros, formato dos itens, datas e envelope. É testado. |
| `src/lib/mcpOauth.js` | OAuth: metadados, cliente, tokens e validação do Bearer. |
| `src/lib/mcpPkce.mjs` | Verificação do PKCE S256. |
| `src/app/.well-known/oauth-protected-resource[/mcp]/route.js` | Metadados do recurso protegido (RFC 9728). |
| `src/app/.well-known/oauth-authorization-server/route.js` | Metadados do servidor de autorização (RFC 8414). |
| `src/app/api/oauth/register/route.js` | Registro dinâmico de cliente (RFC 7591). |
| `src/app/oauth/authorize/page.js` e `src/app/api/oauth/authorize/route.js` | Tela de login e consentimento. |
| `src/app/api/oauth/token/route.js` | Troca de código por token e renovação. |
| `src/app/api/oauth/revoke/route.js` | Revogação de token (RFC 7009). |
| `migration_mcp.sql` | Tabelas do OAuth e `updated_at` em parcelas, reembolsos e contas a pagar. |
| `tests/mcpDados.test.mjs` | Testes de formato, filtros e PKCE. |

## Variáveis de ambiente

Não há variável nova. O servidor usa as que o painel já tem:

| Variável | Uso |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Banco do painel |
| `SUPABASE_SERVICE_ROLE_KEY` | Leitura das tabelas e gravação dos clientes, códigos e tokens do OAuth (só no servidor) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Login do administrador na tela de autorização |

A URL pública vem do próprio pedido (`x-forwarded-host` e `x-forwarded-proto` na Vercel).

## Como rodar localmente

1. Rode `migration_mcp.sql` no SQL Editor do Supabase. É uma vez só, e a mesma migração vale para produção.
2. Rode `npm install` e depois `npx next dev -p 3123`.
3. O endpoint fica em `http://localhost:3123/mcp`. Fora de localhost, qualquer pedido sem HTTPS é recusado com `400`.
4. Para os testes automáticos, rode `npm test`.

## Como funciona o login (OAuth 2.1)

O próprio painel é o servidor de autorização.

1. O cliente chama `/mcp` sem token e recebe `401` com
   `WWW-Authenticate: Bearer resource_metadata="https://…/.well-known/oauth-protected-resource/mcp"`.
   O endpoint nunca responde sem login.
2. O cliente lê esse documento. Ele aponta para o servidor de autorização (`authorization_servers`). Em seguida o
   cliente lê `/.well-known/oauth-authorization-server`.
3. O cliente se registra em `POST /api/oauth/register` (registro dinâmico).
   - As `redirect_uris` precisam ser HTTPS. A exceção é `http://localhost`, usada pelo Inspector local.
   - Clientes públicos usam só PKCE. Clientes que pedem `client_secret_post` ou `client_secret_basic` recebem um
     segredo.
   - Registrar um cliente não dá acesso a nada.
4. O cliente abre `/oauth/authorize?response_type=code&client_id=…&redirect_uri=…&code_challenge=…&code_challenge_method=S256&state=…&resource=https://…/mcp`.
   - Se não houver sessão no painel, a tela leva ao `/login` e depois volta.
   - A tela mostra o que o aplicativo poderá ler. O administrador clica em **Permitir** ou **Negar**.
   - Só um usuário com perfil `Administrador` e `ativo` consegue autorizar.
5. O servidor devolve um código para o `redirect_uri` registrado. O código vale 10 minutos e só pode ser usado uma vez.
6. O cliente troca o código em `POST /api/oauth/token`, com `grant_type=authorization_code`, `code`, `code_verifier`
   e `redirect_uri`. Recebe um `access_token`, que vale 1 hora, e um `refresh_token`, que vale 30 dias e é trocado
   a cada renovação.
7. Cada chamada ao `/mcp` leva `Authorization: Bearer <access_token>`. O servidor confere três coisas:
   - o token: que exista, não esteja revogado nem vencido e seja do recurso `/mcp`;
   - o usuário: que continue Administrador e ativo;
   - se perder o acesso no painel, o conector para de funcionar na próxima chamada.

**Segurança**
- Tokens, códigos e segredos ficam no banco só como hash SHA-256.
- As tabelas `mcp_oauth_*` têm RLS ligado e nenhuma policy, então só a service role do servidor acessa.
- O PKCE S256 é obrigatório.
- Nenhuma ferramenta grava nada.

**Para revogar acesso**
- Pelo padrão OAuth: `POST /api/oauth/revoke` com o `token`.
- Pelo SQL Editor: `update mcp_oauth_tokens set revogado = true where usuario_id = '<uuid>';`
- Ou desative o usuário ou troque o perfil dele no painel.

## Formato comum das respostas

Cada ferramenta devolve o mesmo JSON em `structuredContent` e num único bloco de texto (o JSON serializado):

```json
{
  "gerado_em": "2026-12-20T12:00:00-03:00",
  "janela": { "de": "2026-12-20", "ate": "2026-12-23", "incluiu_vencidas": true },
  "total": 2,
  "itens": [ … ]
}
```

- **Datas:** `AAAA-MM-DD`. Data-hora em ISO 8601 com o fuso de America/Recife (`-03:00`).
- **Valores:** número em reais (`3200`, `199.9`).
- **Ordem e tamanho:** ordenado por `vencimento` (reembolsos por `data_solicitacao`), do mais antigo para o mais
  novo, com no máximo 200 itens.
- **Campos opcionais sem valor:** são omitidos.
- **`janela`:** é `null` em `reembolsos_pendentes`.
- **Lista vazia:** `"total": 0, "itens": []`. Não é erro.
- **Erro:** o resultado vem com `isError: true` e uma mensagem curta em português. Exemplos: banco indisponível,
  parâmetro inválido. Sem login ou sem permissão, a resposta é HTTP `401` ou `403` antes de chegar à ferramenta.

## Ferramentas e de onde vêm os dados

### `contas_a_pagar_proximas` (`dias` padrão 3, `incluir_vencidas` padrão true)

- **Tabela:** `contas_pagar`.
- **"Em aberto":** `status = 'Programado'`, que é "A pagar" na tela.
  - Saem da lista: `Pago` (comprovante já registrado, aguardando conciliação), `Conciliado` e `Cancelado`.
  - Uma conta paga ou cancelada no painel some na próxima chamada.
- **Janela:** `vencimento <= hoje + dias`. Com `incluir_vencidas=false`, também `vencimento >= hoje`.
- **`status`:** `vencida` se `vencimento < hoje`; senão `aberta`.
- **`descricao`:** `descricao` da conta ou, se estiver vazia, o favorecido.
- **`fornecedor`:** `favorecido`.
- **`categoria`:** `plano_contas` no formato "Grupo > Categoria". Uma conta dividida (`contas_pagar_rateio`) aparece
  como `Dividida: …`.
- **`obs`:** junta a `observacao`, o aviso de valor estimado, o código de barras ou linha digitável e a chave Pix.
  Esses dados já aparecem para o administrador na tela da conta.
- **`link`:** `https://…/?aba=contas_pagar`.
- **`atualizado_em`:** `updated_at`, mantido por trigger depois da migração.
- **`id`:** `cp-<uuid da conta>`.

### `nfs_nao_inseridas` (`dias` padrão 10, `incluir_vencidas` padrão true)

- **Tabela:** `parcelas` com `contratos` e `clientes`.
- **"Não inserida":** é a mesma regra da tela **Emissões**, quando a NF aparece como "Pendente":
  - `nf_numero` vazio;
  - `status` diferente de `Paga` e `Congelada`;
  - contrato não arquivado e que não seja rascunho aguardando aprovação;
  - parcela fora do congelamento (contrato congelado a partir da competência em `congelado_desde`).
  - Ao inserir o número da NF no painel, a parcela some na próxima chamada.
- **`sentido`:** sempre `emitir`, porque o site não registra NF de fornecedor.
- **`cliente_ou_fornecedor`:** apelido do cliente ou, se não houver, a razão social.
- **`descricao`:** "NF <título do contrato> — competência MM/AAAA".
- **`obs`:** "aguardando confirmação para emitir" quando a parcela tem esse sinal.
- **`numero_nf` e `responsavel`:** são omitidos. A NF ainda não existe, e a parcela não tem um responsável próprio.
- **`link`:** `https://…/?aba=emissoes`.
- **`atualizado_em`:** `parcelas.updated_at`, uma coluna nova com trigger.
- **`id`:** `nf-<uuid da parcela>`.

### `reembolsos_pendentes` (`solicitante` opcional)

- **Fontes:** as mesmas da tela **Reembolsos**.
  - Tabela `reembolsos` com `status = 'Pendente'`. O id é `rb-<uuid>`.
  - Comissões de prospecção: `contratos` com `prospeccao_usuario_id` preenchido e `prospeccao_status` `Pendente`
    ou vazio (id `rb-pc-<uuid do contrato>`), e as lançadas por regra a cada parcela paga, tabela
    `prospeccao_comissoes` com `status = 'Pendente'` (id `rb-pc-<uuid da comissão>`).
- **Saem da lista:** `Pago`, `Devolvido` e `Cancelado` somem na próxima chamada.
- **`status`:** sempre `pendente`, porque o site não tem etapa de aprovação. "Pendente" significa ainda não pago.
- **`solicitante`:** `usuario_nome`, ou o nome do perfil da comissão. O filtro não diferencia maiúsculas nem acentos
  e aceita parte do nome.
- **`data_solicitacao`:** data de `created_at` em Recife, ou `prospeccao_data` nas comissões (`data` nas lançadas por regra).
- **`previsao_pagamento`:** omitida, porque o site não registra previsão.
- **`link`:** `https://…/?aba=reembolsos`.
- **`atualizado_em`:** `reembolsos.updated_at`, uma coluna nova com trigger. Nas comissões é o `created_at` do
  contrato, ou o `updated_at` da comissão lançada por regra.

## Diferenças em relação à especificação

| Item | O que foi feito e por quê |
|---|---|
| Domínio | O endpoint fica no painel (`newmark-app.vercel.app/mcp`), que é onde estão contas a pagar, NFs e reembolsos. O site institucional não tem esses dados. |
| Ids | Os registros usam UUID, então os ids ficam como `cp-<uuid>`, `nf-<uuid>` e `rb-<uuid>`. As comissões de prospecção usam `rb-pc-<uuid do contrato>`, para não colidir com os reembolsos. |
| `sentido` | Sempre `emitir`. Não existe NF de fornecedor no site. |
| `status` de reembolso | Sempre `pendente`. Não existe etapa de aprovação. |
| Campos sem fonte | `numero_nf`, `responsavel` e `previsao_pagamento` são omitidos. |
| `link` | Aponta para a tela do item (`?aba=…`), não para o item. O painel não tem URL por registro. |
| Quem acessa | Só Administrador ativo. Contas a pagar e Extrato já são exclusivos do administrador no painel. |

## Teste com o MCP Inspector

1. Rode `npx @modelcontextprotocol/inspector`. Ele abre no navegador.
2. Configure a conexão:
   - **Transport Type:** `Streamable HTTP`;
   - **URL:** `https://newmark-app.vercel.app/mcp`, ou `http://localhost:3123/mcp` para testar localmente;
   - clique em **Connect**.
3. **Login:** o Inspector recebe o `401`, descobre o OAuth, registra o cliente e abre a tela "Conectar … à Newmark".
   Entre com um usuário Administrador e clique em **Permitir**. O Inspector deve voltar já conectado.
   - Para conferir passo a passo, use **Open Auth Settings → Quick OAuth Flow** ou **Guided OAuth Flow**.
   - Nos dois, a descoberta dos metadados, o registro, a autorização e o token devem aparecer em verde.
4. **Tools → List Tools:** devem aparecer `contas_a_pagar_proximas`, `nfs_nao_inseridas` e `reembolsos_pendentes`,
   todas com `readOnlyHint: true`.
5. Rode cada ferramenta e confira:
   - o resultado tem `structuredContent` e um bloco `text` com o mesmo JSON;
   - o JSON tem `gerado_em`, `janela` (`null` nos reembolsos), `total` e `itens`;
   - os ids têm prefixo (`cp-`, `nf-`, `rb-`), os valores são números e as datas estão no formato `AAAA-MM-DD`.
6. **Lista vazia:** rode `contas_a_pagar_proximas` com `dias: 0` e `incluir_vencidas: false` num dia sem conta
   vencendo, ou `reembolsos_pendentes` com `solicitante: "zzz"`. Deve vir `"total": 0, "itens": []` sem
   `isError`.
7. **Sem login:** rode
   `curl -i -X POST https://newmark-app.vercel.app/mcp -H 'Content-Type: application/json' -d '{}'`.
   Deve voltar `401` com o cabeçalho `WWW-Authenticate`.

## No claude.ai

Em **Configurações → Conectores → Adicionar conector personalizado**, informe a URL
`https://newmark-app.vercel.app/mcp`. O claude.ai faz o registro sozinho e abre a tela de autorização do painel.
