#!/usr/bin/env node
/** Registers CLI commands and reports manifest or installation failures. */
import { Command } from 'commander';
import chalk from './colors.js';
import { readFileSync } from 'node:fs';
import { loadManifest, createPlan } from './manifest.js';
import { runPlan, SkillsError } from './runner.js';
import type { CliOptions, PlanCommand } from './types.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const program = new Command();

program
  .name('skillsmanifest')
  .description('Install agent skills from a YAML manifest.')
  .version(version, '-v, --version', 'Show the version number')
  .helpOption('-h, --help', 'Show help')
  .addHelpCommand('help [command]', 'Show help for a command')
  .configureHelp({
    showGlobalOptions: true,
    styleTitle: (title) => chalk.bold(title),
    styleOptionTerm: (term) => chalk.cyan(term),
    styleSubcommandTerm: (term) => chalk.cyan(term),
  })
  .configureOutput({ outputError: (message, write) => write(chalk.red(message)) })
  .option('-f, --file <path>', 'Manifest file; repeat to merge left to right',
    (file: string, files: string[]) => [...files, file], [])
  .option('--dry-run', 'Preview commands without installing')
  .option('--no-color', 'Disable colored output')
  .showHelpAfterError('(Run skillsmanifest --help for usage.)')
  .showSuggestionAfterError()
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ skillsmanifest install review
  $ skillsmanifest update --dry-run
  $ skillsmanifest -f skillsmanifest.yaml -f local.yaml init

Reads ./skillsmanifest.yaml by default. Sources must use full commit hashes.
See help <command> for details.
`);

/**
 * Loads the ordered input files and executes the selected manifest operation.
 * @param command - Determines whether skipped groups are included.
 * @param group - A named group, or all groups when omitted.
 */
function apply(command: PlanCommand, group = 'all'): void {
  const options = program.opts<CliOptions>();
  const files = options.file.length > 0 ? options.file : ['skillsmanifest.yaml'];
  const manifest = loadManifest(files);
  runPlan(createPlan(manifest, command, group), options);
}

program.command('init')
  .description('Apply all groups except skipped groups')
  .addHelpText('after', '\nReads an existing manifest. Groups with options.skip: true are omitted.\n')
  .action(() => apply('init'));

program.command('install [group]')
  .description('Install one group, or all active groups')
  .addHelpText('after', '\nDefaults to all. Named groups install even when options.skip is true.\nExample: skillsmanifest install review --dry-run\n')
  .action((group?: string) => apply('install', group));

program.command('update')
  .description('Reapply every group, including skipped groups')
  .addHelpText('after', '\nReapplies declared commits through skills add.\nChange a source commit hash in YAML to request another version.\n')
  .action(() => apply('update'));

program.action(() => program.help());

try {
  program.parse();
} catch (error) {
  console.error(chalk.red(`Error: ${error instanceof Error ? error.message : String(error)}`));
  process.exitCode = error instanceof SkillsError ? error.exitCode : 1;
}
