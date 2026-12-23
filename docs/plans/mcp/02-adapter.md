# 02 — O adapter `ns mcp`

Volta: [00-visao-geral.md](00-visao-geral.md)

Comando `ns mcp`: servidor MCP por stdio, com `@modelcontextprotocol/sdk` v1 (spec 2025-11-25). Vive ao lado de `src/rpc/`, reaproveitando o registro de operações e os schemas Zod de input.

## Tools

Cada tool aponta para uma operação do núcleo. Descrição, annotations e projeção são metadado do adapter e moram no registro de tools do MCP, não no núcleo.

| Tool | Operação | readOnly | destructive | idempotent | openWorld | Confirmação |
|---|---|---|---|---|---|---|
| `status` | status | ✅ | — | ✅ | ❌ | — |
| `deps` | deps | ✅ | — | ✅ | ❌ | — |
| `snapshots` | dbSnapshots | ✅ | — | ✅ | ❌ | — |
| `logs` | logs (novo) | ✅ | — | ✅ | ❌ | — |
| `prepare` | prepare | ❌ | ❌ | ✅ | ✅ | — |
| `start` | start | ❌ | ❌ | ✅ | ✅ | — |
| `stop` | stop | ❌ | ❌ | ✅ | ❌ | — |
| `new` | new | ❌ | ❌ | ❌ | ✅ | — |
| `add_repo` | addRepo | ❌ | ❌ | ❌ | ✅ | — |
| `pull` | pull | ❌ | ❌ | ❌ | ✅ | — |
| `install_deps` | installDeps | ❌ | ❌ | ✅ | ✅ | — |
| `set_nickname` | setNickname | ❌ | ❌ | ✅ | ❌ | — |
| `snapshot` | dbSnapshot | ❌ | ✅ | ❌ | ❌ | só com `replace: true` |
| `restore` | dbRestore | ❌ | ✅ | ✅ | ❌ | sempre |
| `rm` | rmPreview + rm | ❌ | ✅ | ❌ | ❌ | sempre |
| `rm_snapshot` | dbRmSnapshot | ❌ | ✅ | ❌ | ❌ | sempre |
| `db_reset` | dbReset (novo) | ❌ | ✅ | ✅ | ❌ | sempre |

Fora da v1: `dbOpen` (abre um app gráfico; não é o que um agente precisa).

`snapshot` é destrutiva porque a annotation vale pela tool, não pela chamada.

## Descrições

Em português, com os termos do [glossário](../../../CONTEXT.md). Cada descrição diz quando usar, quando não usar, o que a tool não faz e o que chamar depois. Exemplos do que precisa estar escrito:

- `prepare` não põe nenhum Serviço no ar; para isso, `start`.
- `status` sem `branch` dá só o resumo; portas e URLs só com `branch`.
- `restore` aceita a Referência de snapshot `branch:nome`; sem `:`, é snapshot da própria branch.
- Tools longas (`new`, `start`, `prepare`, `install_deps`, `pull`, `db_reset`): se a chamada for interrompida, a operação segue; consulte `status` antes de repetir.

## Confirmação (elicitation)

O núcleo não confirma remoções; o adapter confirma.

- Antes de chamar a operação, o adapter monta a mensagem a partir do que se perde: o `rmPreview` no `rm`, o snapshot de origem e a branch alvo no `restore`, o snapshot no `rm_snapshot`, o banco da branch no `db_reset`, o snapshot existente no `snapshot` com `replace`.
- Pergunta ao humano por elicitation. O agente não responde a uma elicitation.
- Cliente sem elicitation, ou humano que recusa: `isError` com categoria `cancelado`, dica de fazer pelo terminal (ex.: `ns rm feat-x`), e a operação **não é chamada**.

Decidido no ticket #9, para as destrutivas:

- A mensagem vem dos previews do registro do `ns rpc` (`rmPreview` e `dbSnapshots` no `rm`, `dbRestorePreview`, `dbSnapshotFind`, `dbResetPreview`), chamados pelo adapter com o input já validado. O agente nunca os chama à parte.
- Mesmo formulário do `ctx.ask`, com o `default` em não. Só `accept` com sim segue; `decline`, `cancel`, aceite com não, timeout e falha da elicitation são `cancelado`. Sem elicitation, a mensagem do `cancelado` diz que o cliente não pergunta ao humano.
- A dica é o mesmo comando no terminal, onde o `ns` também pergunta (ex.: `ns rm feat-x --purge`).
- A operação recebe o que a pergunta mostrou: o `latest` do `restore` e do `rm_snapshot` vai resolvido, para um snapshot tirado enquanto o humano lê não ser o restaurado ou o removido. Os previews também entram no registro do `ns rpc`, para o Thalamus montar a mesma pergunta.
- `rm` com alterações não commitadas recusa antes de perguntar (`pre-condicao`), porque a operação recusaria depois do sim.
- `snapshot` com `replace` num nome que ainda não existe não pergunta e segue sem `replace`: um snapshot de mesmo nome criado no meio vira `conflito`, não é sobrescrito.

O `ctx.ask` do núcleo (hoje só a instalação de dependências no `prepare`) também vira elicitation. Sem elicitation, aplica `whenUnavailable`, como o contexto silencioso; a dica do erro aponta o campo de input que decide antes (ex.: `installMissingDeps`).

Decidido no ticket #7, para o `ctx.ask`:

- A elicitation é um formulário sem campos (o `default` da pergunta só vale quando não há resposta): `accept` vale sim, `decline` vale não, e `cancel` é `cancelado`, com a dica do campo que decide antes. Até a avaliação do ticket #10 havia um campo booleano `answer` ("Sim"), mas no Claude Code do terminal ele aparecia como um item a mais, em inglês, ao lado dos botões Accept e Decline, que já são o sim e o não.
- A mensagem das tools destrutivas tem no máximo três linhas: a pergunta numa linha curta e, abaixo, até dois itens com o que se perde. O Claude Code do terminal não quebra linhas longas e esconde o que passa de três linhas ("2 more lines…", sem como abrir). Uma frase única cortava o que se perde; cinco linhas escondiam as duas últimas.
- Sem resposta em 10 minutos (o timeout padrão do SDK, 60 s, é curto para um humano), ou com falha da elicitation, vale o `whenUnavailable`, como num cliente sem elicitation.

## Progresso e interrupção

- `ctx.emit` vira `notifications/progress` quando o cliente manda `progressToken`. Mantém vivo o timer de inatividade do Claude Code.
- `notifications/cancelled` não interrompe a operação: ela termina e o resultado é descartado.
- Quando o cliente fecha a entrada, o servidor espera as operações em andamento, inclusive as canceladas, antes de sair, para não deixar uma branch meio preparada.

Conferido na documentação do Claude Code em 2026-12-23, no ticket #7: no stdio, a chamada aborta depois de 30 minutos sem resposta nem progresso (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`), e cada progresso reinicia esse timer. Depois de 2 minutos a chamada vai para segundo plano (`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`), que mostra o último progresso. O limite total (`timeout` do servidor ou `MCP_TOOL_TIMEOUT`) não é estendido pelo progresso.

## Resultado

- `structuredContent` é o resultado do núcleo, projetado quando a tabela abaixo disser.
- `content` é o mesmo JSON, compacto, num bloco de texto.
- Sem `outputSchema` na v1.

### Projeção do `status`

Só no MCP. O `ns rpc`, o `--json` e o Thalamus não mudam. A regra: projetar pode, calcular dado novo não.

| Campo do núcleo | No MCP |
|---|---|
| `stale` | sai (duplica `flags`) |
| `services` | vira `states`, inteiro, inclusive os `parado` (os booleanos que o `--json` deriva dele não existem no núcleo) |
| `repos: [{repo, gitBranch}]` | vira mapa `{ repo: gitBranch }` |
| datas, `flags`, apelido | ficam |

Corte lista/detalhe:

- **Sem `branch`:** resumo por branch (nome, apelido, `states`, `flags`, dia do último commit e do último uso do `ns`), sem repos, portas e URLs. Sem campos nulos: Serviço ausente em `states` é o que a branch não tem. As datas ficam só com o dia (`AAAA-MM-DD`) e o `createdAt` fica só no detalhe.
- **Com `branch`:** detalhe completo, com as datas inteiras.

Medido em 2026-12-22: 40 branches, 31 KB no `--json`. Meta: lista abaixo de 8 KB.

Medido em 2026-12-23, no ticket #11: com a projeção da tabela, a lista dava 11,7 KB. Para caber na meta, o usuário escolheu tirar os nulos, cortar as datas no dia e deixar o `createdAt` só no detalhe, o que dá 7,8 KB. `states` continua inteiro, com os Parado.

## Erros

| Situação | Resposta |
|---|---|
| `NsError` | `isError: true`; texto `[categoria] mensagem` + `Dica: hint`; `structuredContent` com `{category, message, hint}` |
| Input inválido (Zod) | `isError: true` (não erro de protocolo), com o campo e os valores aceitos |
| Tool desconhecida | erro de protocolo (o SDK faz) |
| Erro que não é `NsError` | `isError: true`, "erro interno do ns"; stack no stderr; o processo segue |

As dicas do núcleo continuam com comandos de terminal; o agente tem Bash.

## Herdado do `ns rpc` (ADR 0003)

- Sem `ns init`: o servidor sobe, lista as tools, e cada uma responde `pre-condicao` com a dica de rodar `ns init`.
- O stdout é só do protocolo: `console.log` e a saída dos processos filhos não silenciosos vão para o stderr.

## Testes de contrato

`bun test`, com um cliente MCP do SDK em processo (`InMemoryTransport`) e as operações do núcleo injetadas, como em `createRpcOperations(deps)`. Cobrir:

- lista de tools, com nomes e annotations da tabela;
- input inválido vira `isError`, não erro de protocolo;
- `NsError` vira `isError` com a categoria e a dica;
- destrutiva sem elicitation: `cancelado`, e a operação injetada não é chamada;
- elicitation recusada: idem; aceita: a operação é chamada;
- `snapshot` sem `replace` não pede confirmação;
- `ctx.ask` vira elicitation; sem elicitation aplica `whenUnavailable`;
- eventos chegam como progress;
- projeção do `status` nos dois cortes;
- nada além do protocolo no stdout.

## A verificar na implementação

O SDK v1 traz dependências do transporte HTTP. Confirmar que o `bun build --compile` só embute o caminho stdio e medir o tamanho do binário antes e depois.
