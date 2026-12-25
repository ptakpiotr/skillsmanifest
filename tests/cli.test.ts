/** CLI integration tests using npm's normal launcher contract to record skills calls. */
import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const firstCommit = '0123456789abcdef0123456789abcdef01234567';
const secondCommit = '89abcdef0123456789abcdef0123456789abcdef';
const skillSource = `owner/skills#${firstCommit}`;
const packSource = `owner/pack#${secondCommit}`;
let directory: string;
let trace: string;
let npmLauncher: string;

/** An invocation captured after the npm exec prefix has been verified and removed. */
interface RecordedCall {
  args: string[];
  cwd: string;
  forceColor?: string;
}

const base = `version: 1
agent: codex
skillGroups:
  review:
    scope: project
    skills:
      - source: ${skillSource}
        skill: review
        name: Code Review
        description: Review the implementation.
  optional:
    scope: global
    packs:
      - source: ${packSource}
    options:
      skip: true
`;

/** Writes a manifest fixture into the current test's isolated working directory. */
function write(filename: string, content: string): void {
  writeFileSync(join(directory, filename), content);
}

/** Runs the compiled CLI with an isolated npm launcher and optional environment changes. */
function run(args: string[] = [], environment: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: undefined, npm_execpath: npmLauncher, TRACE_FILE: trace, ...environment },
  });
}

/** Reads recorded skills invocations, returning an empty list when no child ran. */
function calls(): RecordedCall[] {
  return existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as RecordedCall) : [];
}

/** Requires at least one captured invocation before checking its arguments. */
function firstCall(): RecordedCall {
  const recorded = calls()[0];
  if (!recorded) throw new Error('Expected skills to be invoked.');
  return recorded;
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'skillsmanifest-test-'));
  trace = join(directory, 'calls.jsonl');
  npmLauncher = join(directory, 'fake-npm.mjs');
  writeFileSync(npmLauncher, `#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
const args = process.argv.slice(2);
assert.deepEqual(args.slice(0, 4), ['exec', '--yes', '--', 'skills']);
fs.appendFileSync(process.env.TRACE_FILE, JSON.stringify({ args: args.slice(4), cwd: process.cwd(), forceColor: process.env.FORCE_COLOR }) + '\\n');
process.exit(Number(process.env.SKILLS_TEST_EXIT || 0));
`, { mode: 0o755 });
  write('skillsmanifest.yaml', base);
});

afterEach(() => rmSync(directory, { recursive: true, force: true }));

test.each([{ args: [] }, { args: ['--help'] }, { args: ['-h'] }])('shows useful top-level help for $args', ({ args }) => {
  const result = run(args);
  expect(result.status).toBe(0);
  for (const phrase of ['init', 'install', 'update', '--file', '--dry-run', '--no-color', 'left to right', 'Examples:']) {
    expect(result.stdout).toContain(phrase);
  }
  expect(calls()).toEqual([]);
  expect(result.stdout.split('\n').length).toBeLessThan(35);
  expect(result.stdout.match(/^Commands:/gm)).toHaveLength(1);
  expect(result.stdout).not.toContain('Manifest format');
});

test.each(['init', 'install', 'update'])('%s help includes global options', (command) => {
  const result = run([command, '--help']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('--file');
  expect(result.stdout).toContain('--dry-run');
  expect(result.stdout).toContain('--no-color');
  expect(calls()).toEqual([]);
});

test('supports the help command and version flags', () => {
  expect(run(['help', 'install']).stdout).toContain('Named groups install');
  expect(run(['--version']).stdout.trim()).toBe('1.0.0');
  expect(run(['-v']).status).toBe(0);
});

test.each([['init'], ['install'], ['install', 'all']])('%j applies only active groups', (...input) => {
  const args = input.flat();
  const result = run(args);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(calls()).toEqual([{
    args: ['add', skillSource, '--agent', 'codex', '--skill', 'review', '--project', '--yes'],
    cwd: directory,
  }]);
});

test('explicit installation includes a skipped group and installs every skill in a pack', () => {
  expect(run(['install', 'optional']).status).toBe(0);
  expect(firstCall().args).toEqual(['add', packSource, '--agent', 'codex', '--skill', '*', '--global', '--yes']);
});

test('update reapplies all manifest groups including skipped groups', () => {
  expect(run(['update']).status).toBe(0);
  expect(calls().map((entry) => entry.args[1])).toEqual([skillSource, packSource]);
});

test('files merge left to right with inherited values and replaced lists', () => {
  write('first.yaml', 'agent: claude\nskillGroups:\n  review:\n    scope: global\n');
  write('second.yaml', `skillGroups:\n  review:\n    skills:\n      - source: replacement/repo#${secondCommit}\n        skill: replacement\n`);
  const result = run(['-f', 'skillsmanifest.yaml', 'install', 'review', '-f', 'first.yaml', '--file', 'second.yaml']);
  expect(result.status).toBe(0);
  expect(calls()).toHaveLength(1);
  expect(firstCall().args).toEqual(['add', `replacement/repo#${secondCommit}`, '--agent', 'claude-code', '--skill', 'replacement', '--global', '--yes']);
});

test('reversing override order reverses precedence', () => {
  write('first.yaml', 'skillGroups: {review: {scope: global}}');
  write('second.yaml', 'skillGroups: {review: {scope: project}}');
  expect(run(['-f', 'skillsmanifest.yaml', '-f', 'second.yaml', '-f', 'first.yaml', 'install']).status).toBe(0);
  expect(firstCall().args).toContain('--global');
});

test('explicit file paths replace the default list and can add groups', () => {
  write('skillsmanifest.yaml', 'invalid: [');
  write('custom.yaml', base + '  empty:\n    scope: project\n');
  expect(run(['install', '-f', 'custom.yaml']).status).toBe(0);
  expect(calls()).toHaveLength(1);
});

test('does not automatically load the conventional override file', () => {
  write('skillsmanifest.override.yaml', 'agent: invalid');
  expect(run(['init']).status).toBe(0);
});

test('an empty list clears inherited skills', () => {
  write('clear.yaml', 'skillGroups: {review: {skills: []}}');
  const result = run(['-f', 'skillsmanifest.yaml', '-f', 'clear.yaml', 'init']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('No skills to install');
  expect(calls()).toEqual([]);
});

test('an override can enable a skipped group', () => {
  write('enable.yaml', 'skillGroups: {optional: {options: {skip: false}}}');
  expect(run(['init', '-f', 'skillsmanifest.yaml', '-f', 'enable.yaml']).status).toBe(0);
  expect(calls()).toHaveLength(2);
});

test.each([
  ['codex', 'codex'], ['claude', 'claude-code'], ['copilot', 'github-copilot'],
  ['claude-code', 'claude-code'], ['github-copilot', 'github-copilot'],
])('maps %s to the skills agent %s', (agent, expected) => {
  write('skillsmanifest.yaml', base.replace('agent: codex', `agent: ${agent}`));
  expect(run(['install']).status).toBe(0);
  expect(firstCall().args[3]).toBe(expected);
});

test('dry-run validates and prints commands without launching an executable', () => {
  const result = run(['update', '--dry-run'], { npm_execpath: '/missing/npm-cli.js', PATH: '' });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('Would install Code Review [review]');
  expect(result.stdout).toContain(packSource);
  expect(result.stdout).toContain('Planned 2 installations.');
  expect(calls()).toEqual([]);
});

test('default dry-run documents npx invocation', () => {
  const result = run(['init', '--dry-run']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(`npx --yes skills add "${skillSource}"`);
});

test('uses shell-free argv for sources and selectors with metacharacters', () => {
  write('skillsmanifest.yaml', `version: 1
agent: codex
skillGroups:
  local:
    scope: project
    skills:
      - source: 'https://example.com/skills;touch\${IFS}injected.git#${firstCommit}'
        skill: 'review;echo injected'
`);
  expect(run(['install']).status).toBe(0);
  expect(firstCall().args[1]).toBe(`https://example.com/skills;touch\${IFS}injected.git#${firstCommit}`);
  expect(firstCall().args[5]).toBe('review;echo injected');
  expect(existsSync(join(directory, 'injected'))).toBe(false);
});

test.each([
  ['empty document', '', 'expected a mapping'],
  ['malformed YAML', 'version: [', 'Cannot read manifest'],
  ['duplicate key', 'version: 1\nversion: 1', 'duplicated mapping key'],
  ['multiple documents', 'version: 1\n---\nversion: 1', 'single document'],
  ['wrong version', base.replace('version: 1', 'version: 2'), 'version: expected 1'],
  ['wrong agent', base.replace('agent: codex', 'agent: unknown'), 'agent: expected'],
  ['wrong scope', base.replace('scope: project', 'scope: user'), 'review.scope'],
  ['string boolean', base.replace('skip: true', 'skip: "true"'), 'options.skip'],
  ['missing selector', base.replace('        skill: review\n', ''), 'skills[0].skill'],
  ['empty source', base.replace(`source: ${skillSource}`, 'source: ""'), 'skills[0].source'],
  ['flag source', base.replace(`source: ${skillSource}`, 'source: --global'), 'hyphen'],
  ['flag selector', base.replace('skill: review', 'skill: --global'), 'hyphen'],
  ['unknown field', base.replace('scope: project', 'scope: project\n    typo: true'), 'unknown field'],
  ['null group', 'version: 1\nagent: codex\nskillGroups: {bad: null}', 'skillGroups.bad'],
  ['list groups', 'version: 1\nagent: codex\nskillGroups: []', 'skillGroups: expected'],
  ['scalar skills', base.replace(`skills:\n      - source: ${skillSource}\n        skill: review\n        name: Code Review\n        description: Review the implementation.`, 'skills: bad'), 'expected a list'],
  ['unsafe tag', '!!js/function function() {}', 'unknown tag'],
  ['reserved key', 'version: 1\nagent: codex\nskillGroups: {__proto__: {scope: project}}', 'reserved key'],
  ['cyclic alias', 'version: 1\nagent: codex\nskillGroups: &groups {loop: *groups}', 'cyclic YAML'],
])('rejects %s before running any skills command', (label, content, message) => {
  write('skillsmanifest.yaml', content);
  const result = run(['update']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(message);
  expect(calls()).toEqual([]);
});

test('validates every group before applying any group', () => {
  write('skillsmanifest.yaml', base.replace('scope: global', 'scope: broken'));
  expect(run(['install', 'review']).status).toBe(1);
  expect(calls()).toEqual([]);
});

test('reports missing files with their paths', () => {
  const result = run(['init', '-f', 'missing.yaml']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('missing.yaml');
  expect(calls()).toEqual([]);
});

test('unknown group reports available groups', () => {
  const result = run(['install', 'typo']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Available groups: review, optional');
  expect(calls()).toEqual([]);
});

test.each([['typo'], ['init', '--unknown'], ['install', 'review', 'extra'], ['init', '-f']])('rejects invalid usage %j', (...input) => {
  const result = run(input.flat());
  expect(result.status).toBe(1);
  expect(calls()).toEqual([]);
});

test('propagates failure status and stops before the next operation', () => {
  const result = run(['update'], { SKILLS_TEST_EXIT: '7' });
  expect(result.status).toBe(7);
  expect(result.stderr).toContain('group "review" (exit 7)');
  expect(calls()).toHaveLength(1);
});

test('reports launch errors', () => {
  const result = run(['init'], { npm_execpath: undefined, PATH: '' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Cannot run skills');
});

test('preserves the manifest when initializing installed skills', () => {
  expect(run(['init']).status).toBe(0);
  expect(readFileSync(join(directory, 'skillsmanifest.yaml'), 'utf8')).toBe(base);
});

test('colors installation progress and success when color is enabled', () => {
  const result = run(['init'], { FORCE_COLOR: '1' });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('\u001b[36mInstalling\u001b[39m');
  expect(result.stdout).toContain('\u001b[1mCode Review\u001b[22m');
  expect(result.stdout).toContain('\u001b[32mApplied 1 installation.\u001b[39m');
});

test('colors dry-run commands and help when color is enabled', () => {
  const environment = { FORCE_COLOR: '1' };
  const preview = run(['init', '--dry-run'], environment);
  expect(preview.stdout).toContain('\u001b[36mWould install\u001b[39m');
  expect(preview.stdout).toContain('\u001b[2m');
  const help = run(['--help'], environment);
  expect(help.stdout).toContain('\u001b[1mOptions:');
  expect(help.stdout).toContain('\u001b[36m');
  expect(calls()).toEqual([]);
});

test.each([
  ['--no-color', 'init'], ['init', '--no-color'], ['update', '--dry-run', '--no-color'],
  ['--help', '--no-color'], ['install', '--help', '--no-color'],
])('%j disables colors even when the terminal forces them', (...input) => {
  const result = run(input.flat(), { FORCE_COLOR: '1' });
  expect(result.status).toBe(0);
  expect(result.stdout).not.toMatch(/\u001b\[/u);
  expect(result.stderr).toBe('');
});

test('--no-color also disables colored argument errors', () => {
  const result = run(['init', '--unknown', '--no-color'], { FORCE_COLOR: '1' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('unknown option');
  expect(result.stderr).not.toMatch(/\u001b\[/u);
});

test('--no-color is forwarded to the skills process', () => {
  expect(run(['init', '--no-color'], { FORCE_COLOR: '1' }).status).toBe(0);
  expect(firstCall().args.at(-1)).toBe('--no-color');
  expect(firstCall().forceColor).toBe('0');
});

test.each([
  ['init'], ['install'], ['install', 'all'], ['install', 'review'], ['update'],
  ['init', '--dry-run'], ['install', 'review', '--dry-run'], ['update', '--dry-run'],
])('%j rejects unpinned sources before starting any installation', (...input) => {
  write('skillsmanifest.yaml', base.replace(skillSource, 'owner/skills#main'));
  const result = run(input.flat());
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('skillGroups.review.skills[0].source: source not pinned');
  expect(calls()).toEqual([]);
});

test('rejects unpinned packs even in an unselected skipped group', () => {
  write('skillsmanifest.yaml', base.replace(packSource, 'owner/pack@stable'));
  const result = run(['install', 'review']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('skillGroups.optional.packs[0].source: source not pinned');
  expect(calls()).toEqual([]);
});

test('validates commit pins after merging overrides', () => {
  write('skillsmanifest.yaml', base.replace(skillSource, 'owner/skills'));
  write('pinned.yaml', `skillGroups:\n  review:\n    skills:\n      - source: ${skillSource}\n        skill: review\n`);
  expect(run(['-f', 'skillsmanifest.yaml', '-f', 'pinned.yaml', 'init']).status).toBe(0);
  expect(firstCall().args[1]).toBe(skillSource);
});

test('normalizes @commit to a Git ref understood by skills', () => {
  write('skillsmanifest.yaml', base.replace(skillSource, `https://github.com/owner/skills@${firstCommit}`));
  expect(run(['install', 'review']).status).toBe(0);
  expect(firstCall().args[1]).toBe(`https://github.com/owner/skills#${firstCommit}`);
});
