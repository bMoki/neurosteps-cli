# 99 — Pendências

Volta: [00-visao-geral.md](00-visao-geral.md)

O que ficou de fora da v1 do `ns mcp`, com o motivo.

**Extensão Tasks (spec 2026-07-28).**
O padrão oficial para operações longas, com `tasks/get` e `tasks/cancel`. Exige o SDK v2, em beta em 2026-12, e só faz sentido com cancelamento no núcleo. Como toda tool já é `run(input, ctx)` com eventos, migrar é trocar o transporte, não a operação. Entra quando o SDK v2 estabilizar **e** o núcleo souber cancelar.

**Cancelar uma operação em andamento.**
Mesma pendência do `ns rpc` (`plugin-adapters/99-pendencias.md`): o núcleo não aceita sinal de cancelamento. No MCP, `notifications/cancelled` é ignorado e a operação vai até o fim.

**`outputSchema`.**
Os resultados do núcleo são tipos TypeScript, não Zod. Escrever schemas de saída à mão duplicaria o contrato. Gerar a partir dos tipos quando houver um cliente que valide a saída.

**`--read-only`.**
Registrar só as tools de leitura, no estilo do GitHub MCP. Hoje há um usuário só, e a elicitation já protege as destrutivas. Entra se o `ns mcp` for usado por outra pessoa ou num agente sem supervisão.

**`doctor` no núcleo.**
Útil quando nada sobe, mas `logs` cobre o caso mais comum. Migra sob demanda.

**`dbOpen` como tool.**
Abre um app gráfico no Mac; um agente raramente precisa. Entra se aparecer o pedido.

**Log do banco em `logs`.**
O `logs` lê só os quatro Serviços. O banco tem `ns db logs`, que lê do container. Unificar se o agente precisar.

**Avaliação automatizada.**
A bateria de [03](03-avaliacao.md) é manual. Automatizar só vale se as descrições mudarem com frequência.

**Mensagens de input inválido em português.**
O motivo de um input inválido vem do Zod, em inglês ("Invalid option: expected one of …"), no `ns mcp` e no `ns rpc`. Ele nomeia o campo e os valores aceitos, e o `ns mcp` junta os campos aceitos na dica, o que basta para o modelo se corrigir. Traduzir com um `error map` do Zod, que vale para os dois adapters, quando a mensagem chegar a um humano.
