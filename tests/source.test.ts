/** Commit pin parsing tests, including misleading hashes that skills would not use as refs. */
import { expect, test } from '@jest/globals';
import { isPinnedSource, normalizeSourcePin } from '../src/source.js';

const commit = '0123456789abcdef0123456789abcdef01234567';

test.each([
  `owner/repo#${commit}`,
  `owner/repo@${commit}`,
  `owner/repo/skills/review#${commit}`,
  `github:owner/repo@${commit}`,
  `gitlab:group/subgroup/repo#${commit}`,
  `https://github.com/owner/repo#${commit}`,
  `https://github.com/owner/gitlab.com#${commit}`,
  `https://github.com/owner/repo@${commit}`,
  `https://github.com/owner/repo/tree/${commit}/skills/review`,
  `https://gitlab.com/group/subgroup/repo#${commit}`,
  `https://gitlab.com/group/repo/-/tree/${commit}/skills`,
  `https://gitlab.example.com/group/repo/-/tree/${commit}`,
  `https://example.com/team/repo.git#${commit}`,
  `https://example.com/repo.git#${commit}`,
  `git@github.com:owner/repo.git#${commit}`,
  `git@github.com:owner/repo/tree/${commit}/skills`,
  `ssh://git@example.com/team/repo.git#${commit}`,
  `owner/repo@${commit.toUpperCase()}`,
])('accepts a source pinned to a full commit: %s', (source) => {
  expect(isPinnedSource(source)).toBe(true);
});

test.each([
  'owner/repo', 'owner/repo@main', 'owner/repo@v1.2.3', 'owner/repo#HEAD',
  `owner/repo@${commit.slice(0, 7)}`, `owner/repo#${commit.slice(0, 39)}`,
  `owner/repo#${commit}0`, `owner/repo#${'g'.repeat(40)}`,
  `./skills@${commit}`, `/tmp/skills#${commit}`, `C:\\skills@${commit}`,
  `file:///tmp/skills.git#${commit}`, `https://example.com/docs#${commit}`,
  `https://github.com/owner/repo/tree/main#${commit}`,
  `https://github.com/owner/repo/-/tree/${commit}`,
  `https://github.com/owner/repo/tree/${commit}#main`,
  `https://github.com/owner/repo?ref=${commit}`,
  `https://github.com/owner/repo?ref=main#${commit}`,
  `git@github.com:owner/repo/tree/main#${commit}`,
  `ssh://git@github.com/owner/repo/tree/${commit}`,
  `https://github.com/owner/repo#main@${commit}`,
  `https://github.com/owner/repo#${commit}#main`,
  `https://github.com/owner/repo/../other/tree/${commit}`,
  `https://github.com/owner/repo/%2e%2e/other/tree/${commit}`,
  `https:github.com/owner/repo/tree/${commit}`,
  `https://%67ithub.com/owner/repo/tree/${commit}`,
  `github.com/owner/repo/tree/main#${commit}`,
  `gitlab.com/group/repo/-/tree/main#${commit}`,
  `github:github.com/owner/repo/tree/main#${commit}`,
  `https://raw.githubusercontent.com/owner/repo/main/skill.git#${commit}`,
  `https://mirror.example/github.com/owner/repo/tree/main/skill.git#${commit}`,
  `https://github.example.com/owner/repo/tree/main/skill.git#${commit}`,
  ` owner/repo#${commit}`, `owner/repo#${commit} `,
])('rejects an absent, mutable, or ignored commit pin: %s', (source) => {
  expect(isPinnedSource(source)).toBe(false);
});

test('normalizes only full @commit suffixes and preserves tree URLs', () => {
  expect(normalizeSourcePin(`owner/repo@${commit}`)).toBe(`owner/repo#${commit}`);
  expect(normalizeSourcePin('owner/repo@main')).toBe('owner/repo@main');
  const tree = `https://github.com/owner/repo/tree/${commit}/skills`;
  expect(normalizeSourcePin(tree)).toBe(tree);
});
