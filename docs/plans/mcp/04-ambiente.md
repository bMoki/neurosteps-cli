# 04 — Ambiente: instalação, permissões e skills

Volta: [00-visao-geral.md](00-visao-geral.md)

## Instalação

Configuração por usuário, porque o `ns` é global (`~/.local/bin/ns`) e o agente precisa dele em qualquer worktree:

```bash
claude mcp add --scope user ns -e PATH="$(fish -lc 'string join : $PATH')" -- ~/.local/bin/ns mcp
```

O caminho absoluto e o `PATH` do login shell fazem falta porque o Claude Code aberto pelo Thalamus herda só `/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`. Sem eles, o servidor não sobe (`ENOENT` ao reconectar) ou não acha `tmux`, `git`, `bun` e `mvn`. Se o `PATH` do shell mudar, rode o comando de novo.

Depois de `bun run install-global`, reiniciar as sessões do Claude Code para pegar o binário novo.

## Permissões

Em `~/.claude/settings.json`, liberar só as tools de leitura:

```json
{
  "permissions": {
    "allow": [
      "mcp__ns__status",
      "mcp__ns__deps",
      "mcp__ns__snapshots",
      "mcp__ns__logs"
    ]
  }
}
```

As outras pedem permissão normalmente. Os três portões, em ordem:

| Portão | Quem decide | Cobre |
|---|---|---|
| Permissão do Claude Code | o usuário, por tool | tudo que escreve |
| Annotation `destructiveHint` | o cliente | informativo |
| Elicitation do `ns mcp` | o usuário, por chamada, vendo o que se perde | `rm`, `restore`, `rm_snapshot`, `db_reset`, `snapshot` com `replace` |

## Migração das skills

Depois que a v1 estiver instalada, as skills que chamam o `ns` pelo Bash passam a usar as tools `mcp__ns__*`, para o agente não ter dois caminhos para a mesma coisa:

- `~/.claude/skills/neurosteps-worktree-playwright/SKILL.md`: `ns status --json` → `status`; `ns start` → `start`; `ns db reset` → `db_reset` (a instrução "Confirm the CLI prompt" sai: sem TTY ela nem funciona).
- `~/.claude/skills/neurosteps-video-dev/SKILL.md`: revisar os mesmos pontos.

O Bash fica só para o que o MCP não cobre de propósito, como `psql` no banco da branch.
