export interface ShellOptions {
  cwd?: string;
  env?: Record<string, string>;
  silent?: boolean;
}

export interface ShellResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  command: string[];
}

const SHELL_SAFE_ARG = /^[A-Za-z0-9_./:=@%+-]+$/;

export function quoteShellArg(arg: string): string {
  if (SHELL_SAFE_ARG.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function formatCommand(command: string[]): string {
  return command.map(quoteShellArg).join(" ");
}

export function formatShellCommand(
  cwd: string,
  env: Record<string, string>,
  command: string,
): string {
  const parts = [`cd ${quoteShellArg(cwd)}`];
  const envStr = Object.entries(env)
    .map(([k, v]) => `export ${k}=${quoteShellArg(v)}`)
    .join(" && ");
  if (envStr) parts.push(envStr);
  parts.push(command);
  return parts.join(" && ");
}

function quoteAppleScriptString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function commandErrorMessage(action: string, result: ShellResult): string {
  const output = (result.stderr || result.stdout).trim();
  const message = `Falha ao ${action} (exit ${result.exitCode}): ${formatCommand(result.command)}`;
  return output ? `${message}\n${output}` : message;
}

export function assertSuccess(result: ShellResult, action: string): void {
  if (result.exitCode !== 0) {
    throw new Error(commandErrorMessage(action, result));
  }
}

// Saída de processo filho não silencioso. O `ns rpc` e o `ns mcp` desviam para o stderr (fd 2),
// porque o stdout deles é só do protocolo.
let childStdout: "inherit" | 2 = "inherit";

/** Desvia a saída dos processos filhos para o stderr até a função devolvida ser chamada. */
export function routeChildStdoutToStderr(): () => void {
  const previous = childStdout;
  childStdout = 2;
  return () => {
    childStdout = previous;
  };
}

/**
 * Reserva o stdout para um protocolo (`ns rpc`, `ns mcp`): `console.log` e a saída de processos
 * filhos vão para o stderr. Devolve a função que desfaz o desvio.
 */
export function reserveStdoutForProtocol(): () => void {
  const { log, info, debug } = console;
  console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);
  const restoreChildStdout = routeChildStdoutToStderr();
  return () => {
    restoreChildStdout();
    console.log = log;
    console.info = info;
    console.debug = debug;
  };
}

export async function exec(
  command: string[],
  opts: ShellOptions = {},
): Promise<ShellResult> {
  const [cmd, ...args] = command;
  const proc = Bun.spawn([cmd!, ...args], {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    stdout: opts.silent ? "pipe" : childStdout,
    stderr: opts.silent ? "pipe" : "inherit",
  });

  const exitCode = await proc.exited;
  const stdout = opts.silent ? await new Response(proc.stdout as ReadableStream<Uint8Array>).text() : "";
  const stderr = opts.silent ? await new Response(proc.stderr).text() : "";

  return { exitCode, stdout, stderr, command };
}

export async function execChecked(
  command: string[],
  opts: ShellOptions = {},
  action = "executar comando externo",
): Promise<ShellResult> {
  let result: ShellResult;
  try {
    result = await exec(command, opts);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Falha ao ${action}: ${formatCommand(command)}\n${reason}`);
  }
  assertSuccess(result, action);
  return result;
}

export function execSync(
  command: string[],
  opts: ShellOptions = {},
): ShellResult {
  const [cmd, ...args] = command;
  const proc = Bun.spawnSync([cmd!, ...args], {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    stdout: opts.silent ? "pipe" : childStdout,
    stderr: opts.silent ? "pipe" : "inherit",
  });

  const stdout = opts.silent ? new TextDecoder().decode(proc.stdout) : "";
  const stderr = opts.silent ? new TextDecoder().decode(proc.stderr) : "";

  return { exitCode: proc.exitCode, stdout, stderr, command };
}

export function execSyncChecked(
  command: string[],
  opts: ShellOptions = {},
  action = "executar comando externo",
): ShellResult {
  let result: ShellResult;
  try {
    result = execSync(command, opts);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Falha ao ${action}: ${formatCommand(command)}\n${reason}`);
  }
  assertSuccess(result, action);
  return result;
}

export async function spawnTerminal(
  cwd: string,
  env: Record<string, string>,
  command: string,
): Promise<void> {
  const shellCommand = formatShellCommand(cwd, env, command);
  const script = `tell application "Terminal"
    do script ${quoteAppleScriptString(shellCommand)}
  end tell`;

  await execChecked(["osascript", "-e", script], { silent: true }, "abrir Terminal.app no macOS");
}

export async function openApp(app: string, path?: string): Promise<void> {
  const args = ["-a", app];
  if (path) args.push(path);
  await execChecked(["open", ...args], { silent: true }, `abrir app macOS ${app}`);
}
