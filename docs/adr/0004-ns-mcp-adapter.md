# 4. `ns mcp`: adapter MCP do núcleo, com confirmação do lado do servidor

Data: 2026-12-22

## Status

Aceito (implementação pendente).

Plano de execução: [docs/plans/mcp/](../plans/mcp/00-visao-geral.md)

Depende de: [ADR 0002](0002-nucleo-e-adapters.md) e [ADR 0003](0003-ns-rpc-adapter-stdio.md).

## Contexto

O Claude Code já dirige o `ns` pelo Bash, guiado por skills (`ns status --json`, `ns start`, `ns db reset`). Funciona para leitura, mas tem dois buracos:

- **Perguntas do meio da operação.** Sem TTY, o `ctx.ask` aborta ou segue com o padrão em silêncio. O agente não tem como levar a pergunta ao humano.
- **Operações destrutivas.** `rm`, `db restore` e `db reset` dependem só da permissão do comando Bash. Em modo automático, ou com o comando já liberado, ninguém vê o que vai se perder. E o núcleo não confirma remoções: hoje quem confirma é o adapter (o terminal pelo inquirer, o Thalamus pela tela do `rmPreview`).

A ADR 0002 já listava o MCP como um adapter possível, sem mudança no núcleo. O MCP traz exatamente o que falta: elicitation (o servidor pergunta ao humano, e o agente não pode responder por ele), notificações de progresso e annotations que marcam tools destrutivas.

## Decisão

Decidimos criar o **`ns mcp`**, um adapter MCP por stdio no próprio binário `ns`, irmão do `ns rpc`, com a **confirmação das operações destrutivas feita pelo próprio adapter, por elicitation**, em vez de confiar só no prompt de permissão do cliente ou em skills sobre o Bash.

### 1. Mesmo binário, mesma fonte de operações

`ns mcp` vive ao lado de `src/rpc/` e serve operações do mesmo registro, com os mesmos schemas de input. Cada tool é metadado (descrição, annotations, projeção) por cima de uma operação do núcleo, nunca lógica nova. Operação que o agente precisa e não existe nasce no núcleo primeiro (`logs` e `db_reset` na v1), e o `ns rpc` ganha junto.

A superfície é **curada**, não um espelho do `ns rpc`: `rmPreview` deixa de ser tool e vira a mensagem de confirmação do `rm`; `dbOpen` fica de fora. Nomes em inglês, iguais às operações; descrições em português, com os termos do glossário.

### 2. Confirmação do lado do servidor

`rm`, `restore`, `rm_snapshot`, `db_reset` e `snapshot` com `replace` pedem confirmação por elicitation antes de chamar a operação. A mensagem diz o que se perde. Cliente sem elicitation, ou humano que recusa: a tool responde `cancelado`, com a dica de fazer pelo terminal, e a operação não é chamada.

As annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) vão corretas em todas as tools, mas não são a garantia: são dicas que o cliente pode ignorar.

O `ctx.ask` do núcleo também vira elicitation. Sem elicitation, vale o `whenUnavailable` da pergunta, como no contexto silencioso e no `ns rpc`.

### 3. Chamada síncrona com progresso, sem Tasks

As operações longas respondem no fim da chamada, com `ctx.emit` virando `notifications/progress`. Usamos o SDK v1 estável (spec 2025-11-25). Interrupção pelo cliente não cancela a operação: ela segue e o resultado é descartado.

### 4. O adapter pode projetar, não calcular

`structuredContent` é o resultado do núcleo. O adapter pode tirar campos e mudar o formato para o agente (o `status` sem branch vira resumo; com branch, detalhe), mas todo dado que importa continua nascendo no núcleo (decisão 7 da ADR 0002). O `ns rpc`, o `--json` e o Thalamus não mudam.

### 5. Erro de input é para o modelo se corrigir

`NsError` e input inválido voltam como resultado com `isError: true`, com categoria e dica, e não como erro de protocolo. Diferente do `ns rpc`, onde input inválido é `protocolo`: lá o cliente é um programa; aqui é um modelo que lê a mensagem e tenta de novo.

## Consequências

**Positivas**

- Um humano confirma toda perda de dado, vendo o que se perde, mesmo com o Claude Code em modo automático ou com a tool liberada.
- As perguntas do núcleo chegam ao humano pelo agente, em vez de abortar.
- O agente ganha `logs` e `db_reset`, e o terminal e o Thalamus ganham junto, porque nascem no núcleo.
- As skills deixam de ensinar flags e de ler texto do terminal: o contrato é descoberto pelo cliente.

**Negativas / trade-offs**

- **Um terceiro adapter para manter**, com contrato próprio (nomes, descrições, projeções). As descrições precisam de avaliação com agente, não só de teste.
- **Confirmação dupla no modo manual**: o prompt de permissão do Claude Code e a elicitation. São perguntas diferentes ("deixo o agente chamar?" e "aceito perder isto?"), mas a pessoa confirma duas vezes.
- **Cliente sem elicitation não consegue usar as tools destrutivas.** É de propósito.
- **Sem cancelamento.** Interromper uma operação longa não a para; o agente precisa consultar `status` antes de repetir.
- **Operação longa depende dos timeouts do cliente.** O progresso mantém vivo o timer de inatividade do Claude Code, mas não o limite total da chamada.
- **O SDK entra no binário compilado.** Precisa confirmar que só o caminho stdio é embutido.

## Alternativas consideradas

- **Skills + CLI com `--json`, sem MCP.** Zero código novo, e é o que existe hoje. Descartada porque não leva o `ctx.ask` ao humano e não tem portão de confirmação que o modo automático não pule.
- **Confirmação só pela annotation `destructiveHint`.** Mais simples, sem confirmação dupla. Descartada porque depende de o cliente respeitar a dica, some quando a tool está liberada, e o prompt mostra só os argumentos, não o que se perde.
- **Espelhar o registro do `ns rpc` 1:1.** Zero desenho. Descartada porque traz ruído de interface feita para o Thalamus (`rmPreview` como tool solta) e faz a superfície passar de ~15 tools sem necessidade.
- **Extensão Tasks (spec 2026-07-28, SDK v2).** O padrão oficial para operações longas. Adiada: o SDK v2 está em beta e o `tasks/cancel` não teria o que cancelar, porque o núcleo não aceita sinal de cancelamento. Como toda tool já é `run(input, ctx)` com eventos, migrar depois é trocar o transporte.
- **Plugin separado que importa o núcleo.** Segue a ADR 0002 ao pé da letra, mas é mais um binário para instalar e versionar, pelo mesmo motivo que a ADR 0003 descartou para o `ns rpc`.
- **Servidor MCP por HTTP.** Serviria a clientes remotos, mas abre uma porta em `localhost` alcançável por qualquer página (ADR 0002). O cliente inicia o processo, então stdio basta.
