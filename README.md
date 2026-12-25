# skillsmanifest

Keep your agent skills in a YAML file, split them into groups, and install them
with one command. `skillsmanifest` reads the file and calls the [skills CLI](https://github.com/vercel-labs/skills)
for each skill or pack.

## Table of contents

- [Getting started](#getting-started)
- [Installing and updating](#installing-and-updating)
- [Commit pins](#commit-pins)
- [Overrides](#overrides)
- [A few details](#a-few-details)
- [Development](#development)

## Getting started

Use Node.js 22.18 or later. From a checkout:

```sh
npm ci
npm run build
npm start -- --help
npm start -- -f examples/skillsmanifest.yaml install review --dry-run
```

The package provides a `skillsmanifest` command when installed or linked. You can
also run the build directly with `node dist/cli.js`.

The sample manifests live in [examples/skillsmanifest.yaml](examples/skillsmanifest.yaml)
and [examples/skillsmanifest.override.yaml](examples/skillsmanifest.override.yaml).
Pass their paths with `-f` when running them from this checkout.

For your own project, create a `skillsmanifest.yaml`:

```yaml
version: 1
agent: codex
skillGroups:
  review:
    scope: project
    skills:
      - source: https://github.com/mattpocock/skills#688f28b1fffc493a91d0d92f4a41ec1a8a853194
        skill: grill-me
  toolkit:
    scope: global
    packs:
      - source: https://github.com/mattpocock/skills#688f28b1fffc493a91d0d92f4a41ec1a8a853194
    options:
      skip: true
```

Choose `codex`, `claude`, or `copilot` as the agent. Each group needs a `project`
or `global` scope. A `skills` entry selects one skill; a `packs` entry installs
every skill from its source. Both accept optional `name` and `description` fields.

## Installing and updating

```sh
skillsmanifest init
skillsmanifest install review
skillsmanifest install all --dry-run
skillsmanifest update
```

`init` applies your existing manifest. Like `install all`, it leaves out groups
with `options.skip: true`. Installing a group by name includes it even when skipped.

`update` reapplies every group, including skipped ones, at its declared commit.
Edit the source commit hash to change a version. Skills outside the manifest are left alone.

Use `--dry-run` to see the commands before installing anything. For command-specific
help, run `skillsmanifest help install` or `skillsmanifest help update`.
Add `--no-color` to disable color, including in help and errors:

```sh
skillsmanifest install review --dry-run --no-color
```

## Commit pins

Every skill and pack source must reference a full 40-character Git commit hash.
Use a URL fragment, an `@commit` suffix, or a GitHub/GitLab tree URL:

```yaml
source: https://github.com/mattpocock/skills#688f28b1fffc493a91d0d92f4a41ec1a8a853194
```

```text
owner/repository@<full-commit-hash>
https://github.com/owner/repository/tree/<full-commit-hash>/skills
https://gitlab.com/group/repository/-/tree/<full-commit-hash>/skills
```

`@commit` suffixes are converted to `#commit` before calling skills, which treats
URL fragments as Git refs. Branches, tags, shortened hashes, and local directories
are rejected with `source not pinned` and exit code `1` before any installation starts.

`init`, `install`, and `update` enforce this rule, including `--dry-run`. Validation
covers the entire merged manifest, including skipped and unselected groups. An
override can supply a missing pin. Help and version output do not read the manifest.

## Overrides

For local changes, add a second file. The supplied
[override example](examples/skillsmanifest.override.yaml) changes the `review`
group's scope from global to project:

```yaml
# examples/skillsmanifest.override.yaml
skillGroups:
  review:
    scope: project
```

```sh
skillsmanifest -f examples/skillsmanifest.yaml -f examples/skillsmanifest.override.yaml install review --dry-run
```

Files merge from left to right. Nested mappings merge; later values and lists
replace earlier ones. Use `skills: []` or `packs: []` to clear a list.

Without `-f`, only `skillsmanifest.yaml` is read. Overrides must be passed explicitly.
Manifest file paths are relative to the directory you run the command from.

## A few details

The whole manifest is validated before installation starts. If skills fails,
execution stops and returns its exit code; earlier installations remain in place.

Output uses color when supported. Pass `--no-color` to disable it for both
skillsmanifest and the skills CLI.

## Development

The CLI and tests use TypeScript and ES modules. With the dependencies and
TypeScript compiler available:

```sh
npm run check
npm test
npm run test:smoke
```

`npm test` builds the CLI and runs Jest. The smoke test calls the real skills CLI
against temporary Git fixtures for Codex, Claude, and Copilot. It checks that an
older pinned commit is installed even when the repository has a newer commit,
then updates the installation after changing the manifest pin. The smoke test
requires Git; npx may need network access to fetch the skills CLI.
