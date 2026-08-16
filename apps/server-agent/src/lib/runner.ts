import { exec, spawn } from "child_process";
import { promisify } from "util";
import { isCommandAllowed } from "./allowed-commands.js";
import { logger } from "./logger.js";

const execAsync = promisify(exec);

export class CommandNotAllowedError extends Error {
  constructor(command: string) {
    super(`Command not allowed: ${command}`);
    this.name = "CommandNotAllowedError";
  }
}

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/**
 * Execute an allowlisted command.
 * Always verify against the allowlist before running.
 */
export async function runCommand(
  command: string,
  options: { timeout?: number; cwd?: string } = {},
): Promise<RunResult> {
  if (!isCommandAllowed(command)) {
    logger.warn({ command }, "Blocked non-allowlisted command");
    throw new CommandNotAllowedError(command);
  }

  logger.info({ command }, "Executing command");

  try {
    const { stdout, stderr } = await execAsync(command, {
      timeout: options.timeout ?? 30_000,
      cwd: options.cwd,
      env: { ...process.env, DEBIAN_FRONTEND: "noninteractive" },
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const error = err as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: error.stdout ?? "",
      stderr: error.stderr ?? String(err),
      exitCode: error.code ?? 1,
    };
  }
}

/**
 * Stream the output of a command line by line via a callback.
 * Used for long-running operations like docker build, deployments.
 */
export function streamCommand(
  command: string,
  args: string[],
  onLine: (line: string, isError: boolean) => void,
  options: { timeout?: number; cwd?: string } = {},
): Promise<number> {
  return new Promise((resolve, reject) => {
    if (!isCommandAllowed(`${command} ${args.join(" ")}`)) {
      reject(new CommandNotAllowedError(`${command} ${args.join(" ")}`));
      return;
    }

    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, DEBIAN_FRONTEND: "noninteractive" },
      stdio: ["ignore", "pipe", "pipe"],
    });

    child.stdout.on("data", (chunk: Buffer) => {
      chunk.toString().split("\n").filter(Boolean).forEach((line) => onLine(line, false));
    });

    child.stderr.on("data", (chunk: Buffer) => {
      chunk.toString().split("\n").filter(Boolean).forEach((line) => onLine(line, true));
    });

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("Command timed out"));
    }, options.timeout ?? 600_000);

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code ?? 0);
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}
