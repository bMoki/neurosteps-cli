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

**Linha longa demais no `logs`.**
O `logs` limita o número de linhas, não o tamanho de cada uma. Uma linha enorme (um JSON minificado, um bundle) pode encher o contexto do agente. Cortar cada linha num tamanho fixo se isso aparecer.

**`grep` sem limite de tempo no `logs`.**
O `grep` é uma expressão regular de quem chama, aplicada ao log inteiro. Uma expressão de backtracking catastrófico num log grande prende o `ns mcp` ou o `ns rpc` até terminar. Risco baixo com um usuário só; limitar o tempo (rodar num worker) se aparecer.

**Autocomplete do Serviço no `ns logs`.**
O autocomplete completa a branch, mas não o segundo argumento (`backend`, `frontend`, ...). Os scripts de completion só sabem de comando seguido de branch.

**Snapshot tirado depois do sim no `rm` com `purge`.**
A pergunta lista os snapshots da branch, mas o `rm` apaga os que houver na hora. Um snapshot tirado enquanto o humano lê a pergunta vai junto sem ter sido mostrado. Fechar exige o núcleo receber a lista confirmada; risco baixo com um usuário só.

**Avaliação automatizada.**
A bateria de [03](03-avaliacao.md) é manual. Automatizar só vale se as descrições mudarem com frequência.

**Mensagens de input inválido em português.**
O motivo de um input inválido vem do Zod, em inglês ("Invalid option: expected one of …"), no `ns mcp` e no `ns rpc`. Ele nomeia o campo e os valores aceitos, e o `ns mcp` junta os campos aceitos na dica, o que basta para o modelo se corrigir. Traduzir com um `error map` do Zod, que vale para os dois adapters, quando a mensagem chegar a um humano.

**`prepare` não avisa de dependências da master que divergem.**
Achado na verificação do ticket #7, com a NS-1599. O `prepare` só pergunta ao reaproveitar o `node_modules` da master num Repo que não tem nenhum; uma cópia antiga que já existe e diverge do que a branch declara passa calada, e só o `deps` mostra `da-master-divergentes`. É do núcleo, não do adapter: vale também para o terminal e o Thalamus. Resolver no `prepare` (perguntar ou listar em `depsMissing` com motivo `divergente`) quando incomodar.

**PATH do `ns mcp` quando o Claude Code não vem de um shell.**
O servidor herda o ambiente do Claude Code. Aberto pelo terminal, o PATH é o do fish e tem o `portless` (do nvm) e o `tmux`; num ambiente sem ele (no teste do ticket #7, o sandbox), o `start` sobe o banco e falha em "portless não encontrado". Conferir no ticket #10 se o app desktop do Claude Code passa o PATH do shell; se não, documentar o `env` no `claude mcp add` em [04](04-ambiente.md).
