import { join } from "path";
import { WORKTREES_DIR, readWorkspaceEnv, type WorkspaceEnv } from "../../lib/config";
import { dockerComposeDown, dockerComposeUp, waitForPostgres } from "../../lib/docker";
import type { NsContext } from "../context";
import { asNsError, naoEncontrado } from "../errors";

/** O que as operações do banco da branch (Snapshot, Restaurar, Recriar) usam para achá-lo, pará-lo e subi-lo. */
export interface DatabaseDeps {
  readEnv: typeof readWorkspaceEnv;
  composeDown: typeof dockerComposeDown;
  composeUp: typeof dockerComposeUp;
  waitPg: typeof waitForPostgres;
}

/** O env da branch; sem ele, a branch não existe. */
export async function readBranchEnv(branch: string, d: Pick<DatabaseDeps, "readEnv">): Promise<WorkspaceEnv> {
  const env = await d.readEnv(branch);
  if (!env) throw naoEncontrado(`Branch '${branch}' não encontrada`, "Rode 'ns status' para ver as branches disponíveis.");
  return env;
}

/** Para o banco da branch, faz o trabalho e sobe o banco de novo. Falha vira `NsError`. */
export async function withStoppedDatabase(
  branch: string,
  env: WorkspaceEnv,
  ctx: NsContext,
  d: Omit<DatabaseDeps, "readEnv">,
  work: () => Promise<void>,
): Promise<void> {
  const composeFile = join(WORKTREES_DIR, branch, "docker-compose.yml");
  // O banco volta a subir mesmo se a cópia falhar, para a branch não ficar sem banco.
  try {
    ctx.emit({ step: "db:stop", label: "Parando PostgreSQL..." });
    await d.composeDown(composeFile, env.COMPOSE_PROJECT);
    try {
      await work();
    } finally {
      ctx.emit({ step: "db:start", label: "Reiniciando PostgreSQL..." });
      await d.composeUp(composeFile, env.COMPOSE_PROJECT);
      await d.waitPg(env.DB_CONTAINER, { user: env.DB_USER, database: env.DB_NAME });
    }
  } catch (error) {
    throw asNsError(error);
  }
}

