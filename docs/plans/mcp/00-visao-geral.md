# Plano — `ns mcp`, adapter MCP do núcleo

Glossário: [CONTEXT.md](../../../CONTEXT.md)
Decisão: [ADR 0004](../../adr/0004-ns-mcp-adapter.md) (depende das ADRs [0002](../../adr/0002-nucleo-e-adapters.md) e [0003](../../adr/0003-ns-rpc-adapter-stdio.md))

Objetivo: um agente (o Claude Code) dirigir o núcleo com as tools do MCP, com perguntas respondidas pelo humano no meio da operação e confirmação, do lado do servidor, de tudo que destrói dado.

## Como usar estes arquivos

| Arquivo | Escopo | Depende de |
|---|---|---|
| [01-nucleo.md](01-nucleo.md) | operações novas no núcleo: `logs` e `db_reset` | — |
| [02-adapter.md](02-adapter.md) | o comando `ns mcp`: tools, confirmação, erros, projeção | 01 |
| [03-avaliacao.md](03-avaliacao.md) | bateria de tarefas com agente, antes de dar a v1 por pronta | 02 |
| [04-ambiente.md](04-ambiente.md) | instalação no Claude Code, permissões, migração das skills | 02 |
| [99-pendencias.md](99-pendencias.md) | o que ficou de fora, com motivo | — |

## Decisões que sustentam o plano

1. **Por que MCP.** O Claude Code já usa o `ns` pelo Bash com skills. O MCP vale pelo que o Bash não dá: responder a `ctx.ask` no meio da operação (elicitation) e confirmar com o humano, vendo o que se perde, antes de uma operação destrutiva.
2. **Cliente.** O Claude Code. Clientes sem shell (Claude Desktop) são um bônus, não guiam o desenho.
3. **Onde vive.** `ns mcp`, um adapter stdio no próprio binário, irmão do `ns rpc`. Não acrescenta lógica de domínio.
4. **Superfície.** Curada a partir do registro do `ns rpc`, sem espelhá-lo 1:1. Cada tool é metadado (descrição, annotations, projeção) por cima de uma operação do núcleo, nunca lógica nova.
5. **Operação nova nasce no núcleo.** `logs` e `db_reset` entram no núcleo primeiro. O `ns rpc` e o Thalamus ganham junto.
6. **Confirmação no adapter.** O núcleo não confirma remoções. O `ns mcp` pede confirmação por elicitation, com mensagem montada do que se perde. Sem elicitation, ou com recusa, responde `cancelado` e não chama a operação.
7. **Operações longas.** Chamada síncrona, com `ctx.emit` virando `notifications/progress`. SDK `@modelcontextprotocol/sdk` v1 estável, spec 2025-11-25. A extensão Tasks fica para quando o SDK v2 estabilizar e o núcleo souber cancelar.
8. **Interrupção.** `notifications/cancelled` não interrompe a operação, que segue até o fim; o resultado é descartado. O próximo `status` mostra o estado real.
9. **Resultado.** `structuredContent` é o resultado do núcleo; `content` leva o mesmo JSON compacto. O adapter pode **projetar** um resultado (tirar campos, mudar o formato), nunca calcular dado novo. Sem `outputSchema` na v1.
10. **Erros.** `NsError` e input inválido voltam como `isError: true`, para o modelo se corrigir. Tool desconhecida é erro de protocolo. Bug do `ns` é `isError` com o stack no stderr; o processo nunca cai.
11. **Nomes e descrições.** Nomes em inglês `snake_case`, iguais às operações. Descrições em português, com os termos do glossário.
12. **Modos.** Sem `--read-only` na v1. Configuração por usuário no Claude Code.
13. **Herdado do `ns rpc`.** Sem `ns init`, o servidor sobe e cada tool responde `pre-condicao`. O stdout é só do protocolo.

## Ordem

`01` → `02` → `04` → `03`. A avaliação roda no ambiente já configurado, com as skills migradas.
