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

O terminal ganha `ns logs <branch> <serviço>` de graça (oportunidade listada em `plugin-adapters/99-pendencias.md`).

## `db_reset`: recriar o banco da branch

Migrar `ns db reset` de `src/actions/` para o núcleo: remove o volume do banco da branch e o recria a partir do volume semente.

- Sem confirmação no núcleo: quem confirma é o adapter (o terminal pelo inquirer, o MCP por elicitation).
- Falhas de docker viram `ferramenta-externa`; branch inexistente, `nao-encontrado`; docker parado, `pre-condicao`.
- Emite eventos de progresso por passo.
- Expor um preview (o que se perde: banco atual da branch) para a mensagem de confirmação dos adapters, no mesmo espírito do `rmPreview`.

## Fora deste arquivo

`doctor` continua fora do núcleo. Consulta SQL ao banco da branch não vira operação: o agente usa `psql` pelo Bash.
