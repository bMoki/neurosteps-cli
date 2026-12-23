import { SEED_VOLUME, readWorkspaceEnv } from "../../lib/config";
import {
  dockerComposeDown,
  dockerComposeUp,
  dockerVolumeCopy,
  dockerVolumeCreate,
  dockerVolumeExists,
  dockerVolumeRm,
  isDockerRunning,
  waitForPostgres,
} from "../../lib/docker";
import type { NsContext } from "../context";
import { asNsError, preCondicao } from "../errors";
import { readBranchEnv, withStoppedDatabase } from "./database";

export interface DbResetInput {
  branch: string;
}

/** O que Recriar o banco apaga (o volume da branch) e de onde ele volta (o volume semente). */
export interface DbResetPreview {
  branch: string;
  volume: string;
  seedVolume: string;
}

export interface DbResetDeps {
  readEnv: typeof readWorkspaceEnv;
  dockerRunning: typeof isDockerRunning;
  volumeExists: typeof dockerVolumeExists;
  composeDown: typeof dockerComposeDown;
  volumeRm: typeof dockerVolumeRm;
  volumeCreate: typeof dockerVolumeCreate;
  volumeCopy: typeof dockerVolumeCopy;
  composeUp: typeof dockerComposeUp;
  waitPg: typeof waitForPostgres;
}

const defaultDeps: DbResetDeps = {
  readEnv: readWorkspaceEnv,
  dockerRunning: isDockerRunning,
  volumeExists: dockerVolumeExists,
  composeDown: dockerComposeDown,
  volumeRm: dockerVolumeRm,
  volumeCreate: dockerVolumeCreate,
  volumeCopy: dockerVolumeCopy,
  composeUp: dockerComposeUp,
  waitPg: waitForPostgres,
};

/** Prévia de Recriar o banco, para a confirmação dos adapters: não mexe em nada. */
export async function runDbResetPreview(input: DbResetInput, _ctx: NsContext, deps: Partial<DbResetDeps> = {}): Promise<DbResetPreview> {
  const env = await readBranchEnv(input.branch, { ...defaultDeps, ...deps });
  return { branch: input.branch, volume: env.DB_VOLUME, seedVolume: SEED_VOLUME };
}

/**
 * Recriar o banco: apaga o volume do banco da branch e o recria como cópia do volume semente.
 * Não confirma: quem confirma é o adapter. Os Snapshots da branch ficam.
 */
export async function runDbReset(input: DbResetInput, ctx: NsContext, deps: Partial<DbResetDeps> = {}): Promise<DbResetPreview> {
  const d = { ...defaultDeps, ...deps };
  const env = await readBranchEnv(input.branch, d);
  if (!(await d.dockerRunning())) {
    throw preCondicao("Docker não está rodando", "Abra o Docker e tente de novo.");
  }
  // Sem o volume semente, o `docker run` criaria um vazio, e a branch ficaria sem dados.
  if (!(await d.volumeExists(SEED_VOLUME).catch((error) => { throw asNsError(error); }))) {
    throw preCondicao(`Volume semente '${SEED_VOLUME}' não encontrado`, "Confira NS_SEED_VOLUME com: ns doctor");
  }

  await withStoppedDatabase(input.branch, env, ctx, d, async () => {
    ctx.emit({ step: "reset:volume", label: "Removendo volume do banco..." });
    await d.volumeRm(env.DB_VOLUME);
    ctx.emit({ step: "reset:seed", label: "Copiando o volume semente..." });
    await d.volumeCreate(env.DB_VOLUME);
    await d.volumeCopy(SEED_VOLUME, env.DB_VOLUME);
  });
  return { branch: input.branch, volume: env.DB_VOLUME, seedVolume: SEED_VOLUME };
}
