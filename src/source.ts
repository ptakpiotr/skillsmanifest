import { isAbsolute } from 'node:path';

const commitHash = /^[a-f\d]{40}$/iu;

/**
 * Converts the manifest's @commit suffix to the fragment syntax understood by skills.
 * @param source - A repository source, optionally ending in a full commit hash.
 * @returns The source with its commit supplied as a Git ref rather than a skill selector.
 */
export function normalizeSourcePin(source: string): string {
  return source.replace(/@([a-f\d]{40})$/iu, '#$1');
}

/**
 * Checks commit pins only in positions that skills interprets as repository refs.
 * Local directories, branches, tags, shortened hashes, and hashes in query strings
 * do not provide an immutable source. Tree URL refs take precedence over fragments.
 * @param source - The unmodified source from the merged manifest.
 * @returns Whether installation will select a full 40-character Git commit hash.
 */
export function isPinnedSource(source: string): boolean {
  const normalized = normalizeSourcePin(source);
  if (source !== source.trim() || /[\s\\]/u.test(source)
    || isAbsolute(source) || /^(?:\.{1,2}(?:\/|$)|[a-z]:)/iu.test(source)) return false;

  const [repository = '', fragment, extraFragment] = normalized.split('#');
  if (extraFragment !== undefined || (fragment !== undefined && !commitHash.test(fragment))) return false;
  const shorthand = repository.replace(/^github:/u, '');
  if (/^(?:www\.)?(?:github|gitlab)\.com(?:[/:]|$)/iu.test(shorthand)) return false;
  if (/^[a-z\d_.-]+\/[a-z\d_.-]+(?:\/[^@:#?\s]+)*$/iu.test(shorthand)) {
    return fragment !== undefined;
  }

  const ssh = /^git@([^:]+):(.+)$/u.exec(repository);
  if (ssh) {
    const [, host = '', path = ''] = ssh;
    const tree = /^(?:[^/]+)\/(?:[^/]+)\/tree\/([^/]+)(?:\/.*)?$/u.exec(path);
    if (tree) return host.toLowerCase() === 'github.com'
      && commitHash.test(tree[1] ?? '') && (fragment === undefined || fragment === tree[1]);
    return fragment !== undefined && /^[^/]+\/.+$/u.test(path) && !/[?#]/u.test(path);
  }

  let url: URL;
  const input = repository.startsWith('gitlab:')
    ? `https://gitlab.com/${repository.slice('gitlab:'.length)}` : repository;
  const rawUrl = /^(?:https?|ssh):\/\/([^/?#]+)([^?#]*)$/iu.exec(input);
  if (!rawUrl || /%/u.test(rawUrl[1] ?? '') || (rawUrl[1]?.split('@').length ?? 0) > 2) return false;
  if ((rawUrl[2] ?? '').split('/').some((segment) => /^(?:\.|%2e){1,2}$/iu.test(segment))) return false;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  if (!['https:', 'http:', 'ssh:'].includes(url.protocol) || url.search) return false;
  if (['raw.githubusercontent.com', 'codeload.github.com', 'objects.githubusercontent.com'].includes(url.hostname)) {
    return false;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  const github = ['github.com', 'www.github.com'].includes(url.hostname);
  if (url.protocol === 'ssh:') return fragment !== undefined;
  if (github) {
    if (segments.length === 2) return fragment !== undefined;
    const ref = segments[2] === 'tree' ? segments[3] : undefined;
    return ref !== undefined && commitHash.test(ref) && (fragment === undefined || fragment === ref);
  }
  const gitlabTree = segments.indexOf('-');
  const treeRef = gitlabTree >= 2 && segments[gitlabTree + 1] === 'tree' ? segments[gitlabTree + 2] : undefined;
  if (treeRef !== undefined) {
    return commitHash.test(treeRef) && (fragment === undefined || fragment === treeRef);
  }
  if (gitlabTree >= 0) return false;
  if (segments.includes('tree')) return false;
  return fragment !== undefined && ((url.hostname === 'gitlab.com' && segments.length >= 2)
    || url.pathname.endsWith('.git'));
}
