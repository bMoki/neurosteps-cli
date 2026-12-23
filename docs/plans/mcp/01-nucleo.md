# 01 — Operações novas no núcleo

Volta: [00-visao-geral.md](00-visao-geral.md)

Duas operações que um agente precisa e que hoje não existem no núcleo. Seguem o padrão das já migradas: `src/core/operations/<nome>.ts`, `run(input, ctx)`, erros `NsError`, testes em `src/__tests__/core/`, registro em `src/rpc/operations.ts`.

## `logs`: ler o Log de serviço

Ler o fim do Log de serviço de um dos quatro Serviços do Plano de serviços (backend, frontend, manager, report-server). O banco fica de fora: a saída dele é a do container.

**Input**

| Campo | Tipo | Padrão |
|---|---|---|
| `branch` | string | obrigatório |
| `service` | um dos `SERVICE_IDS` | obrigatório |
| `lines` | inteiro, 1–2000 | 200 |
| `grep` | string, opcional; filtra as linhas que casam antes de cortar em `lines` | — |

**Comportamento**

- O caminho do arquivo é o mesmo que o Plano de serviços fixa. Não há caminho escolhido pelo adapter.
- Remove os códigos de cor e de cursor, como `lastErrorLine` já faz (`src/lib/services.ts`).
- Lê só o fim do arquivo, sem carregar logs grandes inteiros.
- Branch inexistente: `nao-encontrado`. Serviço que nunca subiu (sem arquivo): resultado vazio com indicação de que não há log, não erro.
- Só leitura.

**Resultado:** as linhas, quantas havia no total, se foi cortado, e o caminho do arquivo (para o humano abrir).

**Decisões da implementação**

- "Só o fim" é sobre memória: o arquivo é lido em pedaços e só as últimas `lines` linhas ficam guardadas. O arquivo inteiro passa pela leitura, porque o `total` e o `grep` precisam dele; sem `grep`, só as linhas que ficam são limpas. O log recomeça a cada start, mas um backend que roda dias pode deixá-lo grande: se a leitura ficar lenta, contar o `total` pelos bytes de `\n` e ler o fim de trás para frente.
- `grep` é expressão regular, sem diferenciar maiúsculas (`error|exception` pega `ERROR`). Expressão inválida é `pre-condicao`.
- Com `grep`, `total` conta as linhas que casam; `truncated` é `total` maior que as linhas devolvidas.
- Sem arquivo: `exists: false`, sem linhas. Isso cobre o Serviço que nunca subiu pelo `start` e o que a branch não tem.
- O texto escrito por cima com `\r` (barras de progresso) fica só com a última versão, como o terminal mostraria.

O terminal ganha `ns logs <branch> <serviço>` de graça (era uma oportunidade de `plugin-adapters/99-pendencias.md`, que sai de lá com este ticket).

## `db_reset`: recriar o banco da branch

Migrar `ns db reset` de `src/actions/` para o núcleo: remove o volume do banco da branch e o recria a partir do volume semente.

- Sem confirmação no núcleo: quem confirma é o adapter (o terminal pelo inquirer, o MCP por elicitation).
- Falhas de docker viram `ferramenta-externa`; branch inexistente, `nao-encontrado`; docker parado, `pre-condicao`.
- Emite eventos de progresso por passo.
- Expor um preview (o que se perde: banco atual da branch) para a mensagem de confirmação dos adapters, no mesmo espírito do `rmPreview`.

**Decisões da implementação**

- O preview (`dbResetPreview`) dá o volume que se perde e o volume semente de onde o banco volta.
- Antes de parar o banco, confere o Docker rodando e o volume semente: sem ele, o `docker run` da cópia criaria um volume vazio, e a branch ficaria sem dados. Os dois são `pre-condicao`.
- Para e sobe o banco como o `restore`: se a cópia falhar, o banco sobe de novo mesmo assim.
- O `ns db reset` no terminal mantém a pergunta, o `--dry-run` e as mensagens; os passos do spinner passam a ser os eventos do núcleo.

## Fora deste arquivo

`doctor` continua fora do núcleo. Consulta SQL ao banco da branch não vira operação: o agente usa `psql` pelo Bash.
