/** Verifies exact commit installation and pin changes through skills using temporary Git repositories. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const directory = mkdtempSync(join(tmpdir(), 'skillsmanifest-smoke-'));
const repository = join(directory, 'source');
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

/** Executes Git only in the temporary fixture repository and returns its output. */
function git(args: string[]): string {
  const result = spawnSync('git', args, { cwd: repository, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout.trim();
}

/** Commits all fixture changes without depending on the user's Git identity. */
function commit(message: string): string {
  git(['add', '.']);
  git(['-c', 'user.name=Skills Manifest Tests', '-c', 'user.email=skillsmanifest@example.invalid', 'commit', '-m', message]);
  return git(['rev-parse', 'HEAD']);
}

try {
  for (const name of ['selected-skill', 'pack-skill']) {
    const skillDirectory = join(repository, name);
    mkdirSync(skillDirectory, { recursive: true });
    writeFileSync(join(skillDirectory, 'SKILL.md'), `---\nname: ${name}\ndescription: A Git fixture for CLI integration testing.\n---\n\nInitial fixture.\n`);
  }
  git(['init', '--initial-branch=main']);
  const firstCommit = commit('Initial fixtures');
  writeFileSync(join(repository, 'selected-skill', 'SKILL.md'), '---\nname: selected-skill\ndescription: A Git fixture for CLI integration testing.\n---\n\nUpdated fixture.\n');
  const secondCommit = commit('Update selected skill');
  for (const agent of ['codex', 'claude', 'copilot']) {
    const project = join(directory, agent);
    const installedSkills = join(project, agent === 'claude' ? '.claude' : '.agents', 'skills');
    mkdirSync(project);
    const manifest = `version: 1
agent: ${agent}
skillGroups:
  selected:
    scope: project
    skills:
      - source: https://fixture.invalid/skills.git#${firstCommit}
        skill: selected-skill
  pack:
    scope: project
    packs:
      - source: https://fixture.invalid/skills.git#${firstCommit}
    options:
      skip: true
`;
    writeFileSync(join(project, 'skillsmanifest.yaml'), manifest);
    for (const command of [['init'], ['install', 'pack'], ['update']]) {
      if (command[0] === 'update') {
        writeFileSync(join(project, 'skillsmanifest.yaml'), manifest.replaceAll(firstCommit, secondCommit));
      }
      const result = spawnSync(process.execPath, [cli, ...command, '--no-color'], {
        cwd: project,
        encoding: 'utf8',
        env: {
          ...process.env,
          DISABLE_TELEMETRY: '1',
          DO_NOT_TRACK: '1',
          FORCE_COLOR: '1',
          GIT_CONFIG_COUNT: '2',
          GIT_CONFIG_KEY_0: `url.file://${repository}/.insteadOf`,
          GIT_CONFIG_VALUE_0: 'https://fixture.invalid/skills.git',
          GIT_CONFIG_KEY_1: 'protocol.file.allow',
          GIT_CONFIG_VALUE_1: 'always',
        },
      });
      assert.equal(result.status, 0, `${agent} ${command.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
      assert.doesNotMatch(result.stdout + result.stderr, /\u001b\[[\d;:]*m/u, `${agent}: colored output with --no-color`);
      assert.ok(existsSync(join(installedSkills, 'selected-skill', 'SKILL.md')), `${agent}: missing selected skill after ${command.join(' ')}`);
      if (command[0] === 'init') {
        assert.ok(!existsSync(join(installedSkills, 'pack-skill', 'SKILL.md')));
      } else {
        assert.ok(existsSync(join(installedSkills, 'pack-skill', 'SKILL.md')));
      }
      if (command[0] === 'update') {
        assert.ok(readFileSync(join(installedSkills, 'selected-skill', 'SKILL.md'), 'utf8').includes('Updated fixture.'));
      } else {
        assert.ok(readFileSync(join(installedSkills, 'selected-skill', 'SKILL.md'), 'utf8').includes('Initial fixture.'));
      }
    }
    console.log(`Real skills CLI smoke test passed for ${agent}.`);
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
