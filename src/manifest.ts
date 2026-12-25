import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import yaml from 'js-yaml';
import { isPinnedSource, normalizeSourcePin } from './source.js';
import type { Manifest, Operation, PlanCommand } from './types.js';

const blockedKeys = new Set(['__proto__', 'prototype', 'constructor']);
const agents = new Set(['codex', 'claude', 'copilot', 'claude-code', 'github-copilot']);

/** Distinguishes YAML mappings from scalars, null values, and sequences. */
function isMapping(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Reports validation failures using the offending field's manifest path. */
function fail(path: string, message: string): never {
  throw new Error(`${path}: ${message}`);
}

/** Requires a mapping before reading or validating its fields. */
function mapping(value: unknown, path: string): asserts value is Record<string, unknown> {
  if (!isMapping(value)) fail(path, 'expected a mapping.');
}

/** Rejects unsupported fields so misspelled configuration is not silently ignored. */
function keys(value: Record<string, unknown>, allowed: string[], path: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`${path}.${key}`, 'unknown field.');
  }
}

/** Requires nonblank text without NUL characters or embedded line breaks. */
function text(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(path, 'expected a non-empty string.');
  }
  if (value.includes('\0') || /[\r\n]/u.test(value)) {
    fail(path, 'must not contain NUL or line breaks.');
  }
}

/**
 * Rejects reserved property names and recursive aliases before merging YAML.
 * The ancestor set follows the current branch, allowing shared noncyclic aliases.
 */
function safeTree(value: unknown, path: string, ancestors = new Set<object>()): void {
  if (value === null || typeof value !== 'object') return;
  if (ancestors.has(value)) fail(path, 'cyclic YAML aliases are not supported.');
  ancestors.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (blockedKeys.has(key)) fail(`${path}.${key}`, 'reserved key.');
    safeTree(child, `${path}.${key}`, ancestors);
  }
  ancestors.delete(value);
}

/** Recursively merges mappings; later lists and scalar values replace earlier ones. */
function merge(left: unknown, right: unknown): unknown {
  if (!isMapping(left) || !isMapping(right)) return right;
  const result = { ...left };
  for (const [key, value] of Object.entries(right)) {
    result[key] = Object.hasOwn(left, key) ? merge(left[key], value) : value;
  }
  return result;
}

/**
 * Validates the complete document, including commit pins in unselected and skipped groups.
 * @param manifest - Parsed YAML after ordered overrides have been merged.
 * @returns A manifest whose required fields and entry types have been checked.
 * @throws When a field is missing, unsupported, or has an invalid value.
 */
export function validateManifest(manifest: unknown): Manifest {
  mapping(manifest, 'manifest');
  keys(manifest, ['version', 'agent', 'skillGroups'], 'manifest');
  if (manifest.version !== 1) fail('version', 'expected 1.');
  if (typeof manifest.agent !== 'string' || !agents.has(manifest.agent)) {
    fail('agent', 'expected codex, claude, copilot, claude-code, or github-copilot.');
  }
  mapping(manifest.skillGroups, 'skillGroups');
  for (const [groupName, group] of Object.entries(manifest.skillGroups)) {
    const path = `skillGroups.${groupName}`;
    text(groupName, path);
    mapping(group, path);
    keys(group, ['scope', 'skills', 'packs', 'options'], path);
    if (group.scope !== 'global' && group.scope !== 'project') {
      fail(`${path}.scope`, 'expected global or project.');
    }
    if (group.options !== undefined) {
      mapping(group.options, `${path}.options`);
      keys(group.options, ['skip'], `${path}.options`);
      if (group.options.skip !== undefined && typeof group.options.skip !== 'boolean') {
        fail(`${path}.options.skip`, 'expected true or false.');
      }
    }
    for (const kind of ['skills', 'packs']) {
      const entries = group[kind];
      if (entries === undefined) continue;
      if (!Array.isArray(entries)) fail(`${path}.${kind}`, 'expected a list.');
      for (const [index, entry] of entries.entries()) {
        const entryPath = `${path}.${kind}[${index}]`;
        mapping(entry, entryPath);
        keys(entry, kind === 'skills'
          ? ['name', 'description', 'source', 'skill']
          : ['name', 'description', 'source'], entryPath);
        text(entry.source, `${entryPath}.source`);
        if (entry.source.startsWith('-')) fail(`${entryPath}.source`, 'must not start with a hyphen.');
        if (!isPinnedSource(entry.source)) {
          fail(`${entryPath}.source`, 'source not pinned; expected a full 40-character commit hash.');
        }
        for (const metadata of ['name', 'description']) {
          if (entry[metadata] !== undefined) text(entry[metadata], `${entryPath}.${metadata}`);
        }
        if (kind === 'skills') {
          text(entry.skill, `${entryPath}.skill`);
          if (entry.skill.startsWith('-')) fail(`${entryPath}.skill`, 'must not start with a hyphen.');
        }
      }
    }
  }
  return manifest as unknown as Manifest;
}

/**
 * Reads YAML files from left to right and validates their combined contents.
 * @param files - Explicit input paths in override order.
 * @param cwd - Base directory for relative file paths.
 * @returns The merged, validated manifest.
 * @throws When a file cannot be read, parsed, safely merged, or validated.
 */
export function loadManifest(files: string[], cwd = process.cwd()): Manifest {
  let manifest: unknown = {};
  for (const file of files) {
    const filename = resolve(cwd, file);
    let document: unknown;
    try {
      document = yaml.safeLoad(readFileSync(filename, 'utf8'), { filename });
    } catch (error) {
      throw new Error(`Cannot read manifest ${filename}: ${error instanceof Error ? error.message : String(error)}`);
    }
    mapping(document, filename);
    safeTree(document, filename);
    manifest = merge(manifest, document);
  }
  return validateManifest(manifest);
}

/**
 * Selects groups and converts their entries into skills CLI argument lists.
 * Init and install all omit skipped groups; named installs and update include them.
 * @param manifest - The complete manifest to validate and plan.
 * @param command - The operation controlling group selection.
 * @param groupName - A group name, or all groups by default.
 * @returns Commands in group order, with individual skills before packs.
 * @throws When the manifest is invalid or a named group does not exist.
 */
export function createPlan(manifest: Manifest, command: PlanCommand, groupName = 'all'): Operation[] {
  validateManifest(manifest);
  if (command === 'install' && groupName !== 'all' && !Object.hasOwn(manifest.skillGroups, groupName)) {
    throw new Error(`Unknown group "${groupName}". Available groups: ${Object.keys(manifest.skillGroups).join(', ') || '(none)'}.`);
  }
  const agent = manifest.agent === 'claude' ? 'claude-code'
    : manifest.agent === 'copilot' ? 'github-copilot' : manifest.agent;
  const plan: Operation[] = [];
  for (const [name, group] of Object.entries(manifest.skillGroups)) {
    if (command === 'install' && groupName !== 'all' && name !== groupName) continue;
    if (command !== 'update' && groupName === 'all' && group.options?.skip) continue;
    const entries = [
      ...(group.skills ?? []).map((entry) => ({ entry, selector: entry.skill })),
      ...(group.packs ?? []).map((entry) => ({ entry, selector: '*' })),
    ];
    for (const { entry, selector } of entries) {
      plan.push({
        group: name,
        label: entry.name ?? (selector === '*' ? entry.source : selector),
        args: ['add', normalizeSourcePin(entry.source), '--agent', agent, '--skill', selector,
          group.scope === 'global' ? '--global' : '--project', '--yes'],
      });
    }
  }
  return plan;
}
