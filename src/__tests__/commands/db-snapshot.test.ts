import { afterEach, describe, expect, mock, test } from "bun:test";
import { listSnapshotsAction, resetAction, restoreAction, rmSnapshotAction, snapshotAction } from "../../commands/db";
import { SNAPSHOTS_DIR } from "../../lib/config";
import { createSnapshotDeps } from "../fixtures/snapshots";

const originalError = console.error;
const originalWrite = process.stdout.write.bind(process.stdout);

afterEach(() => {
  console.error = originalError;
  process.stdout.write = originalWrite;
});

function captureStderr(): string[] {
  const lines: string[] = [];
  console.error = mock((line: unknown) => { lines.push(String(line)); });
  return lines;
}

describe("ns db restore", () => {
  test("pergunta com a origem antes de restaurar de outra branch", async () => {
    const { deps, addSnapshot } = createSnapshotDeps();
    addSnapshot("master", "seed");
    const confirm = mock(() => Promise.resolve(true));
    captureStderr();

    await restoreAction("feat-123", "master:seed", false, { ...deps, confirm });

    expect((confirm.mock.calls[0] as any)[0]).toBe("Restaurar 'master:seed' (origem: master) em 'feat-123'? Isso substituirá o banco atual.");
    expect(deps.volumeCopy).toHaveBeenCalledWith("vol-master-seed", "myapp_db_feat-123");
  });

  test("resposta não cancela sem mexer no banco", async () => {
    const { deps, addSnapshot } = createSnapshotDeps();
    addSnapshot("feat-123", "base");
    captureStderr();

    await restoreAction("feat-123", "base", false, { ...deps, confirm: mock(() => Promise.resolve(false)) });

    expect(deps.composeDown).not.toHaveBeenCalled();
  });

  test("--dry-run só descreve", async () => {
    const { deps, addSnapshot } = createSnapshotDeps();
    addSnapshot("feat-123", "base");
    const lines = captureStderr();

    await restoreAction("feat-123", "base", false, deps, true);

    expect(lines.some((line) => line.includes("substituir volume myapp_db_feat-123 pelo snapshot 'base'"))).toBe(true);
    expect(deps.composeDown).not.toHaveBeenCalled();
  });
});

describe("ns db snapshot", () => {
  test("nome repetido pergunta antes de substituir", async () => {
    const { deps, addSnapshot } = createSnapshotDeps();
    addSnapshot("feat-123", "base", "2026-05-07T11:00:00.000Z", "vol-antigo");
    const confirm = mock(() => Promise.resolve(true));
    captureStderr();

    await snapshotAction("feat-123", "base", false, { ...deps, confirm });

    expect((confirm.mock.calls[0] as any)[0]).toBe("Já existe um snapshot 'base' em feat-123. Substituir?");
    expect(deps.volumeRm).toHaveBeenCalledWith("vol-antigo");
  });

  test("resposta não mantém o Snapshot antigo sem mexer no banco", async () => {
    const { deps, addSnapshot } = createSnapshotDeps();
    addSnapshot("feat-123", "base");
    captureStderr();

    await snapshotAction("feat-123", "base", false, { ...deps, confirm: mock(() => Promise.resolve(false)) });

    expect(deps.composeDown).not.toHaveBeenCalled();
  });

  test("--force substitui sem perguntar, e nome novo não pergunta", async () => {
    const { deps, addSnapshot } = createSnapshotDeps();
    addSnapshot("feat-123", "base");
    const confirm = mock(() => Promise.resolve(false));
    captureStderr();

    await snapshotAction("feat-123", "base", true, { ...deps, confirm });
    await snapshotAction("feat-123", "novo", false, { ...deps, confirm });

    expect(confirm).not.toHaveBeenCalled();
    expect(deps.volumeCopy).toHaveBeenCalledTimes(2);
  });
});

describe("ns db snapshots", () => {
  test("mostra os Snapshots de branches removidas como órfãos", async () => {
    const { deps, dirs, addSnapshot } = createSnapshotDeps();
    dirs.add(SNAPSHOTS_DIR);
    addSnapshot("feat-123", "base");
    addSnapshot("removida", "antes");
    const lines = captureStderr();

    await listSnapshotsAction(undefined, deps);

    expect(lines.some((line) => line.includes("Snapshots: feat-123"))).toBe(true);
    expect(lines.some((line) => line.includes("Órfãos: removida (branch removida)"))).toBe(true);
  });

  test("lista por branch com a referência completa", async () => {
    const { deps, addSnapshot } = createSnapshotDeps();
    addSnapshot("feat-123", "base");
    const lines = captureStderr();

    await listSnapshotsAction("feat-123", deps);

    expect(lines.some((line) => line.includes("Snapshots: feat-123"))).toBe(true);
    expect(lines.some((line) => line.includes("feat-123:base:"))).toBe(true);
  });

  test("--json da branch mantém o formato", async () => {
    const { deps, addSnapshot } = createSnapshotDeps();
    addSnapshot("feat-123", "snap1");
    const output: string[] = [];
    process.stdout.write = ((chunk: string) => { output.push(chunk); return true; }) as any;

    await listSnapshotsAction("feat-123", deps, true);

    expect(JSON.parse(output.join(""))).toEqual([
      { name: "snap1", ref: "feat-123:snap1", created_at: "2026-05-07T11:00:00.000Z", volume: "vol-feat-123-snap1" },
    ]);
  });
});

describe("ns db rm-snapshot", () => {
  test("pede confirmação antes de remover", async () => {
    const { deps, addSnapshot } = createSnapshotDeps();
    addSnapshot("feat-123", "base");
    const confirm = mock(() => Promise.resolve(false));
    captureStderr();

    await rmSnapshotAction("feat-123", "base", false, { ...deps, confirm });

    expect((confirm.mock.calls[0] as any)[0]).toBe("Remover snapshot 'base' de feat-123?");
    expect(deps.volumeRm).not.toHaveBeenCalled();
  });
});

describe("ns db reset", () => {
  function resetDeps(confirm: () => Promise<boolean>) {
    return {
      readEnv: mock((_branch: string) => Promise.resolve({ DB_VOLUME: "myapp_db_feat-123", COMPOSE_PROJECT: "p", DB_CONTAINER: "c" } as any)),
      dockerRunning: mock(() => Promise.resolve(true)),
      volumeExists: mock(() => Promise.resolve(true)),
      composeDown: mock(() => Promise.resolve()),
      volumeRm: mock(() => Promise.resolve()),
      volumeCreate: mock(() => Promise.resolve()),
      volumeCopy: mock(() => Promise.resolve()),
      composeUp: mock(() => Promise.resolve()),
      waitPg: mock(() => Promise.resolve()),
      confirm: mock(confirm),
    };
  }

  test("pergunta antes e recria o banco pelo núcleo", async () => {
    const deps = resetDeps(() => Promise.resolve(true));
    captureStderr();

    await resetAction("feat-123", false, deps);

    expect((deps.confirm.mock.calls[0] as any)[0]).toBe("Isso vai APAGAR o volume de banco da branch 'feat-123' e reseedar a partir do original.");
    expect(deps.volumeRm).toHaveBeenCalledWith("myapp_db_feat-123");
  });

  test("resposta não cancela sem mexer no banco", async () => {
    const deps = resetDeps(() => Promise.resolve(false));
    const lines = captureStderr();

    await resetAction("feat-123", false, deps);

    expect(deps.composeDown).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("Operação cancelada.");
  });

  test("dry-run mostra o volume e o semente sem perguntar", async () => {
    const deps = resetDeps(() => Promise.resolve(true));
    const lines = captureStderr();

    await resetAction("feat-123", true, deps);

    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.composeDown).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("remover volume: myapp_db_feat-123");
  });
});
