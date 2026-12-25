/** Manifest agent names, including the equivalent skills CLI identifiers. */
export type Agent = 'codex' | 'claude' | 'copilot' | 'claude-code' | 'github-copilot';
/** Whether installations belong to the current project or the user account. */
export type Scope = 'global' | 'project';
/** Manifest operations that can produce an installation plan. */
export type PlanCommand = 'init' | 'install' | 'update';

/** A source whose entire skill collection should be installed. */
export interface Pack {
  /** Repository pinned to a full commit hash; @commit suffixes become #commit for skills. */
  source: string;
  /** Optional display label; does not rename the installed skill. */
  name?: string;
  /** Optional manifest metadata. */
  description?: string;
}

/** A single skill selected from a source. */
export interface Skill extends Pack {
  /** Skill name or selector understood by the skills CLI. */
  skill: string;
}

/** Skills and packs sharing one installation scope. */
export interface SkillGroup {
  scope: Scope;
  skills?: Skill[];
  packs?: Pack[];
  /** Skip during init and install all; explicit installs and updates include it. */
  options?: { skip?: boolean };
}

/** The complete version 1 document after all overrides have been merged. */
export interface Manifest {
  version: 1;
  agent: Agent;
  skillGroups: Record<string, SkillGroup>;
}

/** One shell-free skills invocation, with labels for progress output. */
export interface Operation {
  group: string;
  label: string;
  args: string[];
}

/** Controls execution and progress reporting without changing the plan. */
export interface RunOptions {
  /** Disable ANSI styling in this tool and its skills child process when false. */
  color?: boolean;
  /** Print planned commands without resolving npm or spawning child processes. */
  dryRun?: boolean;
  /** Receives formatted progress messages; defaults to console.log. */
  log?: (message: string) => void;
}

/** Parsed command options; file order determines override precedence. */
export interface CliOptions extends RunOptions {
  file: string[];
}
