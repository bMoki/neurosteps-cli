import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { dirname } from "path";
import { NsError, createSilentContext, runLogs } from "../../core";
import { resolveBranchStateDir, resolveServiceLogFile } from "../../lib/config";

const silent = createSilentContext();
const branch = "logs-branch";
const file = resolveServiceLogFile(branch, "backend");
const withBranch = { branchExists: () => true };

function writeLog(text: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `linha ${i + 1}`);

afterEach(() => rmSync(resolveBranchStateDir(branch), { recursive: true, force: true }));

describe("runLogs", () => {
  test("lê o arquivo que o Plano de serviços fixa e devolve as últimas linhas", async () => {
    writeLog(numbered(300).join("\n") + "\n");

    const result = await runLogs({ branch, service: "backend" }, silent, withBranch);

    expect(result.file).toBe(file);
    expect(result.exists).toBe(true);
    expect(result.lines).toHaveLength(200);
    expect(result.lines[0]).toBe("linha 101");
    expect(result.lines.at(-1)).toBe("linha 300");
    expect(result.total).toBe(300);
    expect(result.truncated).toBe(true);
  });

  test("log menor que `lines` volta inteiro, sem corte", async () => {
    writeLog("a\nb\nc");

    const result = await runLogs({ branch, service: "backend", lines: 10 }, silent, withBranch);

    expect(result).toMatchObject({ lines: ["a", "b", "c"], total: 3, truncated: false });
  });

  test("`grep` filtra antes de cortar, sem diferenciar maiúsculas, e `total` conta as que casam", async () => {
    writeLog(["INFO subiu", "ERROR um", "info", "Error dois", "error três", "fim"].join("\n"));

    const result = await runLogs({ branch, service: "backend", lines: 2, grep: "error" }, silent, withBranch);

    expect(result).toMatchObject({ lines: ["Error dois", "error três"], total: 3, truncated: true });
  });

  test("tira os códigos de cor e de cursor e o texto escrito por cima com `\\r`", async () => {
    writeLog("\x1b[32mINFO\x1b[0m pronto\r\n\x1b[2K 10%\r 50%\r100%\r\n\x1b]0;título\x07fim\n");

    const result = await runLogs({ branch, service: "backend" }, silent, withBranch);

    expect(result.lines).toEqual(["INFO pronto", "100%", "fim"]);
  });

  test("log grande é lido em pedaços: linhas partidas entre pedaços continuam inteiras", async () => {
    const lines = numbered(200_000);
    writeLog(lines.join("\r\n"));

    const result = await runLogs({ branch, service: "backend", lines: 2000 }, silent, withBranch);

    expect(result.total).toBe(200_000);
    expect(result.lines).toEqual(lines.slice(-2000));
  });

  test("Serviço que nunca subiu não tem arquivo: resultado vazio, não erro", async () => {
    const result = await runLogs({ branch, service: "manager" }, silent, withBranch);

    expect(result).toEqual({
      branch,
      service: "manager",
      file: resolveServiceLogFile(branch, "manager"),
      exists: false,
      lines: [],
      total: 0,
      truncated: false,
    });
  });

  test("branch inexistente é nao-encontrado", async () => {
    const error = await runLogs({ branch: "nao-existe", service: "backend" }, silent, { branchExists: () => false }).catch((e) => e);

    expect(error).toBeInstanceOf(NsError);
    expect(error.category).toBe("nao-encontrado");
  });

  test("`grep` inválido e `lines` fora de 1–2000 são pre-condicao", async () => {
    writeLog("a\n");
    const categoryOf = (input: { lines?: number; grep?: string }) =>
      runLogs({ branch, service: "backend", ...input }, silent, withBranch).catch((e: NsError) => e.category);

    expect(await categoryOf({ grep: "(" })).toBe("pre-condicao");
    expect(await categoryOf({ lines: 0 })).toBe("pre-condicao");
    expect(await categoryOf({ lines: 2001 })).toBe("pre-condicao");
  });
});
