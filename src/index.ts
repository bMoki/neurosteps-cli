import { Command, CommanderError } from "commander";
import {
  statusCommand,
  prepareCommand,
  stopCommand,
  initCommand,
  portlessCommand,
  startCommand,
  openCommand,
  closeCommand,
  newCommand,
  rmCommand,
  dbCommand,
  doctorCommand,
  workspaceCommand,
  configCommand,
  completionCommand,
  addCommand,
  pullCommand,
  depsCommand,
  logsCommand,
  rpcCommand,
  mcpCommand,
} from "./commands";
import { isConfigured, getMissingVars } from "./lib/env";
import { addGlobalCliOptions, configureCliProgram, isDebugEnabled, isGlobalBooleanFlag } from "./lib/cli";
import { error, warn, hint } from "./lib/logger";
import { isNsError } from "./core";

process.on("SIGINT", () => {
  process.stderr.write("\nInterrompido.\n");
  process.exit(130);
});

process.on("SIGTERM", () => {
  process.stderr.write("\nEncerrado.\n");
  process.exit(143);
});

const program = configureCliProgram(new Command()
  .name("ns")
  .description("NeuroSteps Workspace CLI")
  .version("1.1.0")
  .addHelpText("after", "\nProblemas ou sugestões? https://github.com/bMoki/neurosteps-cli/issues"));

program
  .addCommand(initCommand())
  .addCommand(prepareCommand())
  .addCommand(startCommand())
  .addCommand(stopCommand())
  .addCommand(statusCommand())
  .addCommand(portlessCommand())
  .addCommand(addCommand())
  .addCommand(newCommand())
  .addCommand(rmCommand())
  .addCommand(pullCommand())
  .addCommand(depsCommand())
  .addCommand(logsCommand())
  .addCommand(openCommand())
  .addCommand(closeCommand())
  .addCommand(doctorCommand())
  .addCommand(dbCommand())
  .addCommand(workspaceCommand())
  .addCommand(configCommand())
  .addCommand(completionCommand())
  .addCommand(rpcCommand())
  .addCommand(mcpCommand())
  .addCommand(
    new Command("help")
      .description("Exibe ajuda para um comando")
      .argument("[command]", "nome do comando")
      .action((cmdName: string | undefined) => {
        if (!cmdName) {
          program.outputHelp();
          return;
        }
        const found = program.commands.find((c) => c.name() === cmdName);
        if (found) {
          found.outputHelp();
        } else {
          error(`Comando desconhecido: ${cmdName}`);
          process.exitCode = 1;
        }
      }),
  );

addGlobalCliOptions(program);

async function main(argv = process.argv): Promise<void> {
  // ─── Validate configuration (except for bootstrap-safe commands) ───
  const args = argv.slice(2);
  const commandArgs = args.filter((arg) => !isGlobalBooleanFlag(arg));
  const firstArg = commandArgs[0];
  const wantsHelp = commandArgs.includes("--help") || commandArgs.includes("-h") || firstArg === "help";
  const wantsVersion = commandArgs.includes("--version") || commandArgs.includes("-V");
  const isBootstrapSafe =
    commandArgs.length === 0 ||
    wantsHelp ||
    wantsVersion ||
    firstArg === "init" ||
    firstArg === "config" ||
    firstArg === "completion" ||
    firstArg === "rpc" ||
    firstArg === "mcp";

  if (!isBootstrapSafe && !isConfigured()) {
    warn("CLI não configurado.");
    const missing = getMissingVars();
    for (const v of missing) {
      hint(`  variável faltando: ${v}`);
    }
    hint("Rode 'ns init' para configurar.");
    process.exit(1);
  }

  if (commandArgs.length <= 0) {
    program.outputHelp();
    return;
  }

  await program.parseAsync(argv);
}

function isCommanderError(error: unknown): error is CommanderError {
  return error instanceof CommanderError
    || (typeof error === "object"
      && error !== null
      && "code" in error
      && String((error as { code?: unknown }).code).startsWith("commander."));
}

main().catch((err) => {
  if (isCommanderError(err)) {
    process.exitCode = err.exitCode;
    return;
  }

  // Erro do núcleo: já vem com mensagem para humano. Exit code 1 em toda categoria.
  if (isNsError(err)) {
    error(err.message);
    if (err.hint) hint(err.hint);
    if (isDebugEnabled() && err.cause) {
      console.error("");
      console.error(err.cause instanceof Error && err.cause.stack ? err.cause.stack : err.cause);
    }
    process.exitCode = 1;
    return;
  }

  error(err instanceof Error ? err.message : String(err));
  if (isDebugEnabled()) {
    console.error("");
    console.error(err instanceof Error && err.stack ? err.stack : err);
  } else {
    console.error("Rode novamente com --debug para detalhes técnicos.");
  }
  process.exitCode = 1;
});
