import { describe, expect, mock, test } from "bun:test";
import { NsError, type NsErrorCategory, createSilentContext, runDbReset, runDbResetPreview } from "../../core";
import { SEED_VOLUME } from "../../lib/config";
import { createMockWorkspaceEnv } from "../setup";

const silent = createSilentContext();

/** Docker de mentira: anota a ordem dos passos. */
function createResetDeps() {
  const calls: string[] = [];
  const record = (name: string) => mock((..._args: unknown[]) => { calls.push(name); return Promise.resolve(); });
  const deps = {
    readEnv: mock((_branch: string) => Promise.resolve(createMockWorkspaceEnv() as any)),
    dockerRunning: mock(() => Promise.resolve(true)),
    volumeExists: mock((_volume: string) => Promise.resolve(true)),
    composeDown: record("down"),
    volumeRm: record("rm"),
    volumeCreate: record("create"),
    volumeCopy: record("copy"),
    composeUp: record("up"),
    waitPg: record("wait"),
  };
  return { deps, calls };
}

async function expectCategory(run: Promise<unknown>, category: NsErrorCategory) {
  const error = (await run.catch((e) => e)) as NsError;
  expect(error).toBeInstanceOf(NsError);
  expect(error.category).toBe(category);
}

describe("runDbReset", () => {
  test("para o banco, recria o volume como cópia do semente e sobe o banco de novo", async () => {
    const { deps, calls } = createResetDeps();
    const env = createMockWorkspaceEnv();

    const result = await runDbReset({ branch: "feat-123" }, silent, deps);

    expect(calls).toEqual(["down", "rm", "create", "copy", "up", "wait"]);
    expect(deps.volumeRm).toHaveBeenCalledWith(env.DB_VOLUME);
    expect(deps.volumeCopy).toHaveBeenCalledWith(SEED_VOLUME, env.DB_VOLUME);
    expect(result).toEqual({ branch: "feat-123", volume: env.DB_VOLUME, seedVolume: SEED_VOLUME });
  });

  test("avisa cada passo pelo contexto", async () => {
    const { deps } = createResetDeps();
    const emit = mock(() => {});

    await runDbReset({ branch: "feat-123" }, { ...silent, emit }, deps);

    expect(emit.mock.calls.map((call: any) => call[0].step)).toEqual(["db:stop", "reset:volume", "reset:seed", "db:start"]);
  });

  test("branch inexistente é nao-encontrado, sem mexer no docker", async () => {
    const { deps, calls } = createResetDeps();
    deps.readEnv = mock(() => Promise.resolve(null));

    await expectCategory(runDbReset({ branch: "sumiu" }, silent, deps), "nao-encontrado");
    expect(calls).toEqual([]);
  });

  test("docker parado é pre-condicao, sem mexer no banco", async () => {
    const { deps, calls } = createResetDeps();
    deps.dockerRunning = mock(() => Promise.resolve(false));

    await expectCategory(runDbReset({ branch: "feat-123" }, silent, deps), "pre-condicao");
    expect(calls).toEqual([]);
  });

  test("sem o volume semente é pre-condicao: o banco da branch não é apagado", async () => {
    const { deps, calls } = createResetDeps();
    deps.volumeExists = mock(() => Promise.resolve(false));

    await expectCategory(runDbReset({ branch: "feat-123" }, silent, deps), "pre-condicao");
    expect(calls).toEqual([]);
  });

  test("falha do docker é ferramenta-externa, e o banco sobe de novo mesmo assim", async () => {
    const { deps, calls } = createResetDeps();
    deps.volumeCopy = mock(() => Promise.reject(new Error("Falha ao copiar volume Docker")));

    await expectCategory(runDbReset({ branch: "feat-123" }, silent, deps), "ferramenta-externa");
    expect(calls).toEqual(["down", "rm", "create", "up", "wait"]);
  });
});

describe("runDbResetPreview", () => {
  test("diz o volume que se perde e o semente, sem mexer em nada", async () => {
    const { deps, calls } = createResetDeps();

    const preview = await runDbResetPreview({ branch: "feat-123" }, silent, deps);

    expect(preview).toEqual({ branch: "feat-123", volume: createMockWorkspaceEnv().DB_VOLUME, seedVolume: SEED_VOLUME });
    expect(calls).toEqual([]);
    expect(deps.dockerRunning).not.toHaveBeenCalled();
  });

  test("branch inexistente é nao-encontrado", async () => {
    const { deps } = createResetDeps();
    deps.readEnv = mock(() => Promise.resolve(null));

    await expectCategory(runDbResetPreview({ branch: "sumiu" }, silent, deps), "nao-encontrado");
  });
});
