# @jasonsdevspace/repo-check

[![npm version](https://img.shields.io/npm/v/@jasonsdevspace/repo-check)](https://www.npmjs.com/package/@jasonsdevspace/repo-check)
[![checks](https://img.shields.io/github/actions/workflow/status/jasonsdevspace/tooling/ci.yml?branch=main&label=checks)](https://github.com/jasonsdevspace/tooling/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/npm/l/@jasonsdevspace/repo-check)](https://github.com/jasonsdevspace/tooling/blob/main/packages/repo-check/LICENSE)

Two checks of a repository as a whole. `check-installs` fails a build unless each package root's
`.npmrc` stops install scripts and git and URL dependencies, and the npm running it is new enough
to read those settings. `check-node` fails it wherever a Node major differs from `.nvmrc`.

[Changelog](https://github.com/jasonsdevspace/tooling/blob/main/packages/repo-check/CHANGELOG.md) ·
[Source](https://github.com/jasonsdevspace/tooling/tree/main/packages/repo-check)

## Setup

```sh
npm install --save-dev --save-exact @jasonsdevspace/repo-check
printf '\nignore-scripts=true\nallow-git=none\nallow-remote=none\n' >> .npmrc
```

The settings are added to the `.npmrc` each package root already has, beside what it holds, after a
newline in case its last line has none. It needs Node 24.18 or later, the first whose bundled npm is
11.14.0 or later, and git. The install pins one exact version, since a minor version can fail a
build that passed, as
[Versions and license](https://github.com/jasonsdevspace/tooling/blob/main/packages/repo-check/README.md#versions-and-license)
explains.

Run it in `verify`, beside the other checks, and in CI:

```json
{
    "scripts": {
        "installs": "check-installs",
        "node-check": "check-node",
        "verify": "npm run installs && npm run node-check && npm run test:run"
    }
}
```

## What a failure looks like

```text
Install check failed. Each place below lets npm run install scripts or fetch what it should not:

demo/.npmrc  is missing, and each package root holds one with the three settings
.npmrc:4  allow-git=all lets npm fetch dependencies from git
```

Each problem names the file, and the line where there is one. The command exits 0 when the
repository keeps the rule, 1 when it does not, and 2 with how to run it when given an argument or
run outside a git repository. In GitHub Actions the first problem is also marked as an error, so the
run's page says why the step failed.

## The rule `check-installs` holds

An install script runs code from every package as it installs, before any test has looked at it,
which is how a compromised release spreads. npm's own settings stop every install inside the
project, however it is written, so the check holds a repository to those settings rather than
reading the commands it runs.

- **Every package root holds a `.npmrc` that sets `ignore-scripts=true`, `allow-git=none` and
  `allow-remote=none`.** The first stops install scripts. The other two stop npm fetching a
  dependency from a git repository or a tarball's address, which npm's notes name as a way around
  the first. A package root is the repository's root, and any folder with a `package.json` of its
  own that no package above it lists as a workspace, such as a demo with its own dependencies. npm
  reads a project's `.npmrc` from the root of the project it runs in, and a workspace shares its
  root's. Workspace globs are read as npm reads them, a brace list expanded and a `!` entry leaving
  a folder out, so a folder left out is a package root of its own, and so is a workspace that
  declares workspaces of its own, since npm reads only one level of them.
- **No `.npmrc` sets any of the three otherwise.**
- **The npm that runs the check is 11.14.0 or later**, the first that reads `allow-git` and
  `allow-remote`. An older npm, or a prerelease of 11.14.0, passes over both without a word. The
  command reads the version from the user agent npm sets for a script it runs, and otherwise asks
  the npm on the path. The floor is held by the command
  rather than by `engines.npm`, since Dependabot's npm updater reads that field and may refuse to
  run on an older npm.

npm honors these settings for `npm ci`, `npm install` and every other way of installing inside the
project, so no command needs to be read for how it installs. A flag that turns install scripts off
on an install inside the project stays harmless, and is no longer needed. A command in the
repository's own files that gives a setting another value could only come from the maintainer in a
reviewed pull request.

An image build reads no `.npmrc` it has not copied, so each Dockerfile stage copies the `.npmrc`
into its `WORKDIR`, or sets `npm_config_ignore_scripts=true`, `npm_config_allow_git=none` and
`npm_config_allow_remote=none` with ENV, before any RUN. The check no longer verifies it.

## Lifecycle scripts under the rule

With install scripts off, npm skips more than a package's install scripts. It skips a repository's
own `prepare`, `prepack` and `prepublishOnly`, and every `pre` and `post` script, such as
`pretest`. npm's docs say a script run by name still runs: commands "explicitly intended to run a
particular script, such as `npm start`, `npm stop`, `npm restart`, `npm test`, and `npm run` will
still run their intended script if `ignore-scripts` is set". So under the rule:

- **Hooks are set up by name.** A hook manager such as husky sets itself up in `prepare`, so setup
  runs it after installing:

    ```sh
    npm ci
    npm run prepare
    ```

- **A package builds by name before it packs.** A package that builds in `prepack` would be packed
  without its build, so the build runs by name before `npm pack`, and `prepack` can go.
- **`allowScripts` can go.** The field lists packages allowed to run install scripts, and npm 11
  does nothing with it by default.

A project's `.npmrc` covers the installs run in that project. An install pointed elsewhere reads the
other place's settings instead: a global install, such as `npm install -g`, one given another folder
with `--prefix` or `-C`, one run after `cd` into a folder outside the checkout, and one in a
workflow job before its checkout or in a job with no checkout. So it carries the three settings as
flags itself. A tool fetched with npx, `npm exec` or `npm create` runs outside the project too, so
it is run with `--no` or `--no-install` once installed. The check does not read for any of these,
so review is what catches them.

## What it reads

- **Every `package.json`**, to find the package roots and the workspaces each lists, as an array or
  under `packages`, with `*` for one folder's name and `**` for any depth.
- **Every `.npmrc`**, for its three settings at the top level, as npm's ini reader takes them: a
  quoted value unquoted, an inline `;` or `#` comment left out, and a key written alone read as
  true.
- **The npm on the path**, for its version.

It finds them among every file git tracks and every new one git would add, leaving out what the
repository ignores.

## The Node check

CI and nvm read `.nvmrc`, so it is the Node the checks run on. It holds a bare major, such as `24`.
Moving to a new major means changing it, and `check-node` fails on each place that stays behind,
since Dependabot leaves Node majors alone on purpose:

- **`engines.node`** at the root, which needs one, and in any package that sets one. A private
  package admits that major and no other, such as `>=24 <25`, `^24`, `~24`, `24` or `24.x`, so npm
  warns anyone installing on another. A published package starts at or below it with no upper
  bound, such as `>=20`, since the people using it choose their own Node.
- **`@types/node`**, in `dependencies`, `devDependencies` or `overrides`, which names the major and
  no other, since it should describe the runtime that runs.
- **A workflow** under `.github/workflows`, or a local composite action in an `action.yml` or
  `action.yaml` under `.github/actions`, that names its own `node-version` instead of reading
  `node-version-file: .nvmrc`. An action may still declare a `node-version` input or output, and
  pass an input on as `node-version: ${{ inputs.node-version }}`, since its caller then chooses.
- **A Dockerfile's Node images**, by any of its usual names, from the tag of `node` and `nodejs` or
  from the name of an image such as `nodejs24` or `nodejs-20`. A Node image whose tag names no
  major, such as `node:lts`, fails too.
- **The root README**, which tells a contributor which Node to install, where it writes `Node` or
  `Node.js` followed by a major.

A whole-line comment in a workflow, an action or a Dockerfile is passed over, so a note about a
version is not taken for a use of one. It reads the same files git lists as `check-installs` does.

```text
Node version check failed.

Dockerfile:1: uses Node 20 (node:20)
README.md:1: tells a reader Node 22
```

The command exits 0 when everything names the major in `.nvmrc`, 1 when something does not, and 2
with what went wrong when given an argument or run outside a git repository. It marks its reason in
GitHub Actions as `check-installs` does.

## What it exports

`installProblems(root)` returns every problem in the repository at `root`, in the form the command
prints, and an empty list when there are none. The rules it is built from are exported too:

- `packageRootsOf(manifests)` gives the package roots, by folder, from a map of each `package.json`
  path to its text.
- `npmrcProblems(path, text, packageRoot)` gives what a `.npmrc` holds wrong.
- `npmFloorProblems(version)` gives what is wrong with an npm of that version, an empty list for
  11.14.0 or later.
- `repositoryRoot(folder)` gives the top of the git repository a folder sits in.

`nodeMismatches(files)` returns every place that names another Node major than `.nvmrc`, from a
map of each path to its text, in the form `check-node` prints, and `nodeFiles(root)` gives the files
of the repository at `root` that it reads, in that form.

Each comes with its types.

## Versions and license

The rules live in this package and nowhere else, so a repository takes a fix by moving its exact pin
to the version that holds it. The package is versioned on its own, and before 1.0.0 a version says
what a build may do once a repository moves to it:

- **A minor version** can fail a build that passed before: a rule that asks more than it did, or a
  new command.
- **A patch** never fails a build that passed: a fix that stops a check from naming a file that
  keeps its rule.

Read the
[changelog](https://github.com/jasonsdevspace/tooling/blob/main/packages/repo-check/CHANGELOG.md)
before moving to a minor version. The package is MIT licensed, and the terms are in
[LICENSE](https://github.com/jasonsdevspace/tooling/blob/main/packages/repo-check/LICENSE).
