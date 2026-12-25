import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Chalk } from 'chalk';
import chalk from './colors.js';
import type { Operation, RunOptions } from './types.js';

/** An installation failure carrying the child process exit code back to the CLI. */
export class SkillsError extends Error {
  /** Exit status to return after stopping the remaining installations. */
  exitCode: number;

  /**
   * @param message - The failed group and process status.
   * @param exitCode - A nonzero exit status suitable for the parent process.
   */
  constructor(message: string, exitCode: number) {
    super(message);
    this.exitCode = exitCode;
  }
}

/**
 * Resolves the npm launcher without invoking a shell.
 * Windows uses npm's JavaScript entry point so argument contents stay literal.
 * @throws When npm cannot be located on Windows.
 */
function skillsCommand(): { executable: string; prefix: string[] } {
  if (process.env.npm_execpath && existsSync(process.env.npm_execpath)) {
    return { executable: process.execPath, prefix: [process.env.npm_execpath, 'exec', '--yes', '--', 'skills'] };
  }
  if (process.platform !== 'win32') return { executable: 'npx', prefix: ['--yes', 'skills'] };
  const directories = [dirname(process.execPath), ...(process.env.PATH ?? '').split(delimiter)];
  for (const directory of directories) {
    const npx = join(directory, 'node_modules', 'npm', 'bin', 'npx-cli.js');
    if (existsSync(npx)) return { executable: process.execPath, prefix: [npx, '--yes', 'skills'] };
  }
  throw new Error('Cannot locate npx. Add npm to PATH.');
}

/** Formats argv for display only; the result is never passed to a shell. */
export function formatCommand(executable: string, args: string[]): string {
  return [executable, ...args].map((argument) => /^[\w./:@=-]+$/u.test(argument)
    ? argument : JSON.stringify(argument)).join(' ');
}

/**
 * Applies installations sequentially, stopping at the first launch or skills error.
 * @param plan - Validated installation commands in manifest order.
 * @param options - Preview mode, color preference, and an optional output sink.
 * @throws {SkillsError} When skills exits unsuccessfully or receives a signal.
 * @throws When the child process cannot be launched.
 */
export function runPlan(plan: Operation[], { dryRun = false, color = true, log = console.log }: RunOptions = {}): void {
  const styles = color ? chalk : new Chalk({ level: 0 });
  if (plan.length === 0) {
    log(styles.dim('No skills to install. No changes were made.'));
    return;
  }
  const command = dryRun ? { executable: 'npx', prefix: ['--yes', 'skills'] } : skillsCommand();
  for (const operation of plan) {
    log(`${styles.cyan(dryRun ? 'Would install' : 'Installing')} ${styles.bold(operation.label)} ${styles.dim(`[${operation.group}]`)}`);
    const args = [...command.prefix, ...operation.args, ...(!color ? ['--no-color'] : [])];
    if (dryRun) {
      log(styles.dim(`  ${formatCommand(command.executable, args)}`));
      continue;
    }
    const result = spawnSync(command.executable, args, {
      stdio: 'inherit',
      shell: false,
      ...(!color ? { env: { ...process.env, FORCE_COLOR: '0' } } : {}),
    });
    if (result.error) {
      throw new Error(`Cannot run skills for group "${operation.group}": ${result.error.message}`);
    }
    if (result.signal || result.status !== 0) {
      const exitCode = result.status !== null && result.status > 0 && result.status <= 255 ? result.status : 1;
      throw new SkillsError(`skills failed for group "${operation.group}" (${result.signal ?? `exit ${result.status}`}).`, exitCode);
    }
  }
  const summary = `${dryRun ? 'Planned' : 'Applied'} ${plan.length} installation${plan.length === 1 ? '' : 's'}.`;
  log(dryRun ? styles.cyan(summary) : styles.green(summary));
}
