import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { dirname } from "path";
import { logsAction } from "../../commands/logs";
import { resolveBranchStateDir, resolveServiceLogFile } from "../../lib/config";

describe("ns logs", () => {
  const branch = "logs-cmd";
  const file = resolveServiceLogFile(branch, "backend");
  const deps = { branchExists: () => true };
  let stdout: string[] = [];
  let stderr: string[] = [];
  let spies: ReturnType<typeof spyOn>[] = [];
  beforeEach(() => {
    stdout = [];
    stderr = [];
    spies = [
      spyOn(console, "log").mockImplementation((...args: unknown[]) => { stdout.push(args.join(" ")); }),
      spyOn(console, "error").mockImplementation((...args: unknown[]) => { stderr.push(args.join(" ")); }),
    ];
  });
  afterEach(() => {
    spies.forEach((spy) => spy.mockRestore());
    rmSync(resolveBranchStateDir(branch), { recursive: true, force: true });
  });

  const writeLog = (text: string) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };

  test("as linhas vão para o stdout e o aviso de corte, com o caminho, para o stderr", async () => {
    writeLog("um\ndois\ntrês\n");

    await logsAction(branch, "backend", { lines: 2 }, deps);

    expect(stdout).toEqual(["dois", "três"]);
    expect(stderr.join("\n")).toContain(`Últimas 2 de 3 linhas. Log completo: ${file}`);
  });

  test("sem arquivo, avisa que o Serviço nunca subiu, sem erro", async () => {
    await logsAction(branch, "manager", {}, deps);

    expect(stdout).toEqual([]);
    expect(stderr.join("\n")).toContain("nunca subiu pelo ns start, ou a branch não o tem");
  });

  test("grep sem nenhuma linha casando diz isso", async () => {
    writeLog("tudo certo\n");

    await logsAction(branch, "backend", { grep: "exception" }, deps);

    expect(stdout).toEqual([]);
    expect(stderr.join("\n")).toContain("Nenhuma linha casa com 'exception'");
  });
});
