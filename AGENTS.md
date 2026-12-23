# Workspace CLI — Agent Guide

## Stack
- **Runtime**: Bun 1.3+
- **Language**: TypeScript 5.9+
- **CLI**: Commander.js
- **Validation**: Zod (env vars)
- **Tests**: bun:test (nativo)

## Architecture
```
src/
├── index.ts              # Entry point + commander setup
├── lib/
│   ├── env.ts            # Zod env schema (ALL env vars here)
│   ├── config.ts         # Paths, constants, env reader
│   ├── settings.ts       # CLI config (~/.config/ns/settings.json)
│   ├── apps.ts           # IDE/DB app detection
│   ├── ports.ts          # Port allocation (lsof)
│   ├── shell.ts          # Shell execution
│   ├── docker.ts         # Docker volume/compose helpers
│   ├── git.ts            # Git worktree helpers
│   ├── portless.ts       # Portless alias management
│   ├── templates.ts      # Template rendering/copying
│   └── logger.ts         # chalk + ora
├── core/                 # Núcleo: operações run(input, ctx) sem I/O de terminal
├── rpc/                  # Adapter `ns rpc` (NDJSON no stdio)
├── mcp/                  # Adapter `ns mcp` (servidor MCP no stdio, ADR 0004)
├── commands/             # Commander command definitions
├── actions/              # Command business logic
└── __tests__/            # Test suites
```

## Env Vars
All configuration is via env vars validated by Zod in `src/lib/env.ts`:

| Variable | Required | Description |
|----------|----------|-------------|
| `NS_PRODUCT_NAME` | Yes | Product name (used for aliases, volumes, containers) |
| `NS_BACKEND_MODULE` | Yes | Backend module name |
| `NS_BACKEND_REPO_NAME` | Yes | Backend repo folder name |
| `NS_MANAGER_REPO_NAME` | Yes | Manager repo folder name |
| `NS_DOCS_REPO_NAME` | No | Docs repo folder name (default: `docs`) |
| `NS_PARENTS_REPO_NAME` | No | Parents app repo folder name (default: `scalemed-parents`) |
| `NS_SEED_VOLUME` | Yes | Full Docker volume name for DB seeding |
| `NS_BASE_DIR` | No | Base directory (default: `~/Developer`) |
| `NS_CONFIG_DIR` | No | Folder of `env.json` and `settings.json` (default: `~/.config/ns`). Read in `settings.ts`, not in the Zod schema, because the schema is loaded from that folder. The test suite points it at a temp folder |
| `NS_STATE_DIR` | No | Folder of the service logs, one subfolder per branch (default: `~/.local/state/ns`) |
| `NS_BACKEND_REPO` | No | Override backend repo path |
| `NS_FRONTEND_REPO` | No | Override frontend repo path |
| `NS_MANAGER_REPO` | No | Override manager repo path |
| `NS_DOCS_REPO` | No | Override docs repo path |
| `NS_PARENTS_REPO` | No | Override parents app repo path |
| `NS_DB_USER` | No | PostgreSQL user (default: `postgres`) |
| `NS_DB_PASSWORD` | No | PostgreSQL password (default: `docker`) |
| `NS_DB_NAME` | No | PostgreSQL database (default: `app_database`) |
| `NS_PORTLESS_PROXY_PORT` | No | Portless proxy port (default: `1355`) |

## Golden Rules
1. **No hardcoded paths** — use `lib/env.ts`
2. **No hardcoded product names** — use `env.NS_PRODUCT_NAME`
3. **Each command implements its own logic** — no bash script wrappers
4. Use `Bun.spawn()` / `Bun.spawnSync()` for shell execution
5. Use `Bun.file()` and `Bun.write()` for file I/O
6. Always validate worktree existence before operating
7. Colors: info=blue, ok=green, warn=yellow, err=red
8. Spinners (ora) for commands > 2s
9. Interactive confirmations (@inquirer) for destructive actions

## Build
```bash
bun run build      # → dist/ns (single binary)
```

## Test
```bash
bun test
```

## Adding a New Command
1. Create action in `src/actions/<name>.ts`
2. Create command in `src/commands/<name>.ts`
3. Export from `src/commands/index.ts`
4. Register in `src/index.ts`
5. Add tests in `src/__tests__/actions/<name>.test.ts`
6. Update completion in `src/commands/completion.ts`

Operações migradas para o núcleo (ADR 0002) não têm action: a lógica fica em `src/core/operations/<nome>.ts`, com testes em `src/__tests__/core/`, e o comando só a apresenta. Para servi-la no `ns rpc`, registre-a em `src/rpc/operations.ts`.

Para servi-la também no `ns mcp` (ADR 0004), depois de registrada no `ns rpc`, acrescente uma entrada em `MCP_TOOLS` (`src/mcp/tools.ts`). O input da tool é o schema da operação no registro, sem cópia.
- `name`: snake_case.
- `description`: em português, com o vocabulário do `CONTEXT.md`. Diga quando usar, o que não faz e para qual tool ir no lugar.
- `annotations`: `READ_ONLY`, `mutating(...)` ou `destructive(...)`.
- `projection`, opcional: tira campos ou muda o formato, nunca calcula dado novo.
- `answeredBy`: quando a operação pergunta algo que um campo do input pode responder antes.
- `confirm`: obrigatória quando a operação apaga dado. Sem ela, a tool destrutiva não pergunta ao humano. A pergunta sai de um preview do registro e fixa o input que o humano viu.

Cubra a tool nos testes de contrato em `src/__tests__/mcp/server.test.ts`.

## Tickets

Os tickets são as issues do `bMoki/neurosteps-cli` (`gh issue list -R bMoki/neurosteps-cli`), com a mesma regra do Thalamus:

- Um ticket por vez, numa branch própria a partir de `main`. Nada vai direto para `main`: push da branch, pull request e merge com merge commit. Commit, push e merge só quando o usuário pedir.
- Ao terminar um ticket:
  1. Rode `/code-review` (Standards e Spec) e corrija os achados.
  2. Rode `bun test` e o typecheck.
  3. Faça a triagem das pendências do plano do ticket (`docs/plans/<plano>/99-pendencias.md`).
  4. Marque os checklists da issue e ponha `Closes #N` na descrição do PR, para o merge fechar a issue.

  Depois disso, pare e espere a revisão do usuário antes do próximo.
- Uma issue nova segue o formato dos tickets: o que construir, "Blocked by" com `#N` (e a dependência nativa do GitHub), critérios em checklist, "Before marking done", "Fora do escopo" e "Notas". O título é só o nome, sem número, e a label é `bug` ou `enhancement`.
- Commits em inglês, no formato Conventional Commits, sem `Co-Authored-By` nem qualquer outra atribuição, e sem código de ticket.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, invoke the `skill` tool with `skill: "graphify"` before doing anything else.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
