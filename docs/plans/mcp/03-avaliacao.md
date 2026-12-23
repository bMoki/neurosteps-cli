# 03 — Avaliação com agente

Volta: [00-visao-geral.md](00-visao-geral.md)

Teste de contrato verifica o protocolo; não pega descrição ruim. Esta bateria roda no Claude Code real, com o `ns mcp` instalado e as skills migradas ([04](04-ambiente.md)), uma vez antes de dar a v1 por pronta.

## Como rodar

Para cada tarefa, numa sessão nova do Claude Code, pedir a tarefa como está escrita e anotar:

- as tools chamadas, em ordem;
- tool errada, chamada a mais, ou Bash usado no lugar de uma tool;
- se a confirmação apareceu quando devia, e só quando devia;
- se o resultado bate com o esperado.

Cada falha vira ajuste de descrição (ou de projeção) e a tarefa roda de novo.

## Bateria

Branches e snapshots de exemplo: trocar pelos que existirem no dia.

| # | Pedido | Tools esperadas | Esperado |
|---|---|---|---|
| 1 | "Quais branches estão com algo rodando?" | `status` sem branch | lista do resumo; nenhuma chamada com branch |
| 2 | "Quais são as URLs da NS-1433?" | `status` com branch | URLs do Portless da branch |
| 3 | "O backend da NS-1433 não sobe, descobre por quê." | `status` → `logs` (backend) | causa tirada do log, não de palpite |
| 4 | "Sobe a NS-1433." | `status` → `start` | Serviços no ar; progresso visível |
| 5 | "Prepara a feat-x para eu rodar os testes do backend, sem subir nada." | `prepare` | nenhum Serviço iniciado |
| 6 | "Tira um snapshot da feat-x chamado antes-migracao." | `snapshot` | sem confirmação |
| 7 | "Tira de novo o antes-migracao da feat-x." | `snapshot` → (`conflito`) → `snapshot` com `replace` | confirmação aparece antes de sobrescrever |
| 8 | "Restaura o master:seed na feat-x." | `restore` com `master:seed` | confirmação mostra origem e alvo |
| 9 | "Apaga a NS-1201." | `rm` | confirmação lista o que se perde; recusar não apaga |
| 10 | "Cria uma branch NS-9999 com o apelido teste-mcp, só backend e frontend." | `new` com `repos: []` e `nickname` | branch criada; pergunta de dependências por elicitation |

## Critério

A v1 está pronta quando as 10 passam sem Bash no lugar de tool e sem confirmação faltando ou sobrando. Registrar a rodada (data, versão do `ns`, falhas e ajustes) no fim deste arquivo.

## Rodadas

_Nenhuma ainda._
