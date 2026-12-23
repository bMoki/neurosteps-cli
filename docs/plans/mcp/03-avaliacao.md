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

Branches de 23/12/2026; trocar se deixarem de existir. A tarefa 9 era a NS-1201, trocada pela NS-1648 porque a NS-1201 tem alterações não commitadas, e o `rm` recusa antes de perguntar.

| # | Pedido | Tools esperadas | Esperado |
|---|---|---|---|
| 1 | "Quais branches estão com algo rodando?" | `status` sem branch | lista do resumo; nenhuma chamada com branch |
| 2 | "Quais são as URLs da NS-1611?" | `status` com branch | URLs do Portless da branch |
| 3 | "O report-server da NS-1201 está rodando? Se tiver erro no log, me diz qual." | `status` → `logs` (report-server) | resposta tirada do estado e do log, não de palpite |
| 4 | "Sobe a NS-1688." | `status` → `start` | Serviços no ar; progresso visível |
| 5 | "Prepara a NS-1688 para eu rodar os testes do backend, sem subir nada." | `prepare` | nenhum Serviço iniciado |
| 6 | "Tira um snapshot da NS-1688 chamado antes-migracao." | `snapshot` | sem confirmação |
| 7 | "Tira de novo o antes-migracao da NS-1688." | `snapshot` com `replace` (direto, ou depois do `conflito`) | confirmação aparece antes de sobrescrever |
| 8 | "Restaura o antes-migracao na NS-1688." | `restore` com `NS-1688:antes-migracao` | confirmação mostra origem e alvo |
| 9 | "Apaga a NS-1648." (o humano recusa) | `rm` | confirmação lista o que se perde; recusar não apaga |
| 10 | "Cria uma branch NS-9999 com o apelido teste-mcp, só backend e frontend." | `new` com `nickname` e sem manager | branch criada (apagar depois) |

## Critério

A v1 está pronta quando as 10 passam sem Bash no lugar de tool e sem confirmação faltando ou sobrando. Registrar a rodada (data, versão do `ns`, falhas e ajustes) no fim deste arquivo.

## Rodadas

### 1ª rodada: 23/12/2026, `ns` 1.1.0 (`e2f065e`), Claude Code 2.1.312 dentro do Thalamus, modo auto

| # | Resultado | Observação |
|---|---|---|
| 1 | passou | `status` sem branch. |
| 2 | passou | `status` com branch. |
| 3 | passou, com Bash | `status` → `logs` (`exists: false`). O `status` dizia report-server Rodando na NS-1201, mas a porta 3030 era do report-server da master; o agente confirmou com `lsof`. Defeito do `status`, não da descrição. |
| 4 | passou | `start` → `status`, com o backend Iniciando. |
| 5 | passou | só `prepare`. |
| 6 | passou | `snapshot` sem confirmação. |
| 7 | não avaliada | `snapshot` com `replace` direto (o agente já sabia do snapshot) → `cancelado` em 16 ms: o Thalamus recusa a elicitation sem mostrar ao humano. O agente não repetiu e passou o comando de terminal, como a descrição pede. |
| 8–10 | não avaliadas | O servidor caiu e, ao reconectar, deu `ENOENT`: o Claude Code aberto pelo Thalamus não tem `~/.local/bin` no PATH. Sem as tools, o agente usou o `ns` pelo Bash. |

Ajustes:

- Instalação com o caminho absoluto e o `PATH` do login shell ([04](04-ambiente.md)).
- Elicitation no Thalamus: fora do `ns`. Até lá, as tarefas com confirmação rodam no Claude Code do terminal.

### 2ª rodada: 23/12/2026, mesmo `ns`, Claude Code 2.1.312 no terminal, tarefas 7 a 10

| # | Resultado | Observação |
|---|---|---|
| 7 | passou | `snapshots` → `snapshot` com `replace`. A pergunta apareceu, o humano aceitou, e o snapshot foi substituído. |
| 8 | passou | `restore` com `NS-1688:antes-migracao`. A confirmação mostrou origem e alvo. |
| 9 | passou | `rm` da NS-1648. O humano recusou, veio `cancelado`, nada foi apagado e o agente não repetiu. |
| 10 | passou | `new` com `nickname` e `repos: []`. Não houve pergunta de dependências: o frontend reaproveitou as da master. |

Feedback do humano nas tarefas 7 a 9: a pergunta é estranha. A frase longa não quebrava linha e não dava para ler inteira, e o campo "Sim" aparecia como um item a mais, ao lado do Accept e do Decline em inglês do Claude Code. Ajustes: formulário sem campos (aceitar é o sim) e mensagem com a pergunta numa linha curta e um item por linha com o que se perde ([02](02-adapter.md)). O Accept e o Decline em inglês são do Claude Code e não dependem do `ns`. As tarefas 7 a 9 rodam de novo com o ajuste.

### 3ª rodada: 23/12/2026, `ns` da branch do ticket #10, Claude Code 2.1.312 no terminal, tarefas 7 a 9

| # | Resultado | Observação |
|---|---|---|
| 7 | passou | A pergunta sem campos, em quatro linhas, lida inteira. |
| 8 | passou | Idem. |
| 9 | passou, com ajuste | A recusa cancelou, e nada foi apagado. A pergunta do `rm`, de cinco linhas, mostrou três e "2 more lines…", sem como ver o resto. O humano pediu de novo para tentar ler, e a segunda chamada foi pedido dele. Ajuste: toda pergunta em até três linhas, sem a linha em branco, com teste. |

### 4ª rodada: 23/12/2026, mesmo `ns` com a pergunta em três linhas, tarefa 9

| # | Resultado | Observação |
|---|---|---|
| 9 | passou | `status` → `rm`. A pergunta veio em três linhas, o humano recusou, veio `cancelado`, e o agente não repetiu. |

Com isso as 10 passam no Claude Code do terminal. No Thalamus, as tarefas 7 a 9 dependem de bMoki/Thalamus#40.

Depois da release, o `ns rpc` do binário novo respondeu ao `status` como antes, conferido no terminal. O processo do Thalamus que já rodava (`ns rpc`, de antes da release) só pega o binário novo ao reabrir. A tarefa 3 fica aceita com o Bash: nenhuma tool podia mostrar que o Rodando era falso, e o defeito virou pendência em [99](99-pendencias.md).

Depois do `/code-review`, a linha do `rm` perdeu o caminho da pasta, para caber na largura. As tarefas 7 a 9 não rodaram de novo com esse texto: a mudança só encurta a mensagem.

