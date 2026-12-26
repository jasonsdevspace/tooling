# Changelog

What changed in each version of `@jasonsdevspace/repo-check`, newest first. Until 1.0.0, a minor
version can fail a build that passed before, with a rule that asks more, and a patch never does, as
the package's README says. Each version has a release on GitHub with its entry as the notes.

## 0.8.0

A failed check says why on the run's page in GitHub Actions, and `check-node` refuses an argument,
in a minor version, since a script that passed it one now fails.

- **Command.** In GitHub Actions, `check-installs` and `check-node` each mark their first problem,
  or why they could not run, as an error, and text they quote from a file starts no command of its
  own there. Breaking: `check-node` given an argument exits 2 rather than ignoring it.
- **Tests.** Each reason is held as one error, and an argument to `check-node` is refused. A root
  README that writes `Node` rather than `Node.js` is held to the major, and `check-node` passes over
  a tracked file that was deleted and not staged.

## 0.7.1

The README opens with a shorter summary and shows its setup before its rules, in a patch, since
neither check changes.

- **Docs.** The README opens with what each command fails on, opens its section on the rule
  `check-installs` holds with why install scripts are a risk, and moves Setup and What a failure
  looks like ahead of the rule sections. Its badges are version, checks and license from shields.io, every link is
  absolute, and the package's `description` is the opener's first sentence.

## 0.7.0

`check-node` now holds a local composite action to the rule a workflow follows, so it can fail a
build that passed before.

- **Rules.** An `action.yml` or `action.yaml` under `.github/actions` that names its own
  `node-version` fails, as a workflow does, so a composite action that sets up Node reads
  `node-version-file: .nvmrc`. A `node-version` declared under `inputs` or `outputs`, or passed on
  from an input, is left to the caller and passes.
- **Docs.** The README says the check reads local composite actions.
- **Tests.** An action naming its own version fails with its file and line, at the top of
  `.github/actions`, nested or ending in `.yaml`, and one reading `.nvmrc` or passing an input on
  passes.

## 0.6.0

`check-installs` now reads only each package root's `.npmrc` and the npm that runs it, and no longer
reads commands in other files. The package also ships `check-node`, which keeps every place in a
repository that names a Node major on the one in `.nvmrc`.

- **Rules.** `check-installs` no longer reads a flag or `npm_config_` setting in a workflow, script
  or other file, a Dockerfile stage, a write to the project's `.npmrc`, an install outside the
  project or a tool fetched to run. npm honors the `.npmrc` settings for every install inside the
  project however it is written.
- **Command.** `check-node` fails on an `engines.node` range, an `@types/node` version, a workflow's
  own `node-version`, a Dockerfile's Node image or a line of the root README that names another
  major than `.nvmrc`. It also fails when `.nvmrc` is missing or holds more than a bare major, when
  the root `package.json` sets no `engines.node`, and when a Node image's tag names no major, such
  as `node:lts`. It exits 2 when run outside a git repository.
- **Function.** Breaking: `dockerfileProblems`, `scriptsOnProblems` and `isDockerfile` are no longer
  exported, so code that imports any of them fails to load. Nothing replaces them, since the check
  no longer reads what they read. `nodeMismatches(files)` and `nodeFiles(root)` are exported with
  their types.
- **Docs.** The README names only the `.npmrc` rule and the npm floor, and says review catches the
  installs no project setting reaches, such as a global install or a tool fetched with npx. It says
  each Dockerfile stage copies the `.npmrc` or sets the three settings before any RUN, which the
  check no longer verifies, and what the Node check holds and how to run it.
- **Tests.** The tests of the command reader are removed, and the tests of the `.npmrc` rule, the
  package roots and the npm floor stay. The Node check's tests moved here from the repositories that
  each held a copy, and run the command from a folder inside a throwaway repository.

## 0.5.0

The check now reads the command a shell runs from `-c`, what a substitution runs, the options that
say whether npx may fetch as npm reads them, `npm audit fix`, and npm called by a path.

- **Rules.** The command a shell that starts a command runs from `-c` or `--command`, as in
  `sh -c`, `bash -e -c` or `su root -c`, and what a command or process substitution runs, are each
  read as a subshell of their own, so a fetch or an install in one is judged and a `cd` in one moves
  no folder after it. A `-c` given a shell a container runs, or written in a sentence, is left
  alone. The options that say whether npx and npm's `exec` command may fetch are read as npm reads
  them: `--no-yes` stops a fetch and `--no` stands for it, `--yes` given any value but `false` after
  `=` lets a fetch through, since npm reads no other value as false, a `true` or `false` after one
  of these options is taken as its value, `no-` turns a value after `=` around, and a prefix of
  `--yes` that npm expands counts as the whole, the last of them deciding. `npm audit fix` counts
  as an install, with options between its words or not, since it installs what it changes, unless
  it is a dry run. npm called by a path, such as `/usr/local/bin/npm`, is read as npm.
- **Docs.** The README says how each of these is read.
- **Tests.** Each form fails the check through the rules and through the command, and passes with
  the flags that hold the settings, `--no-install` or `--no-yes` for npx, or `--yes=false`, through
  a command and through a call in code.

## 0.4.0

The check now reads a GitHub workflow from a checkout's point of view, so an install before the
repository is checked out, and one outside the folder a checkout puts it in, are each held as
installs outside the project.

- **Rules.** In a workflow job, every line before the first step that uses `actions/checkout`, or
  the whole job where no step does, has nothing from the repository in its workspace, so no
  `.npmrc`, whatever folder a step runs in. An install there is refused unless it turns install
  scripts off and stops git and URL dependencies, by their flags or by `--offline`. The action's
  name is read in any case, and only files under `.github/workflows` are read this way. A checkout
  with a `path` input puts the repository in that folder of the workspace, so every line after it,
  until the next checkout of the repository or the end of the job, reads that folder as the
  checkout's root. An install at the workspace itself is held as one outside the project, and one
  whose `working-directory` or `cd` leads into that folder as inside. A checkout of another
  repository, named by its `repository` input, leaves the root where it was, and an install in the
  folder its `path` names is held as outside. A `path` is read only from the keys directly under
  the step's `with:`, and a path the check cannot read, such as a variable's, leaves every folder
  outside.
- **Docs.** The README says how a job without a checkout, a checkout given a `path`, and one of
  another repository are read.
- **Tests.** An install in a job with no checkout or before it, at the workspace root after a
  checkout given a `path`, or in another repository's folder, fails the check, through the rules
  and through the command. One with no checkout or before it, or at the workspace root after a
  `path` checkout, passes with the flags or `--offline`, and one in the folder the path names
  passes.

## 0.3.0

The check now reads a command as the shell runs it, so an install after `cd` out of the checkout, a
command continued or folded across lines, and an npx after a shell keyword or a runner are each
judged whole.

- **Rules.** An install run after `cd` into a folder outside the checkout, or in a workflow step,
  or under defaults, whose `working-directory` is outside it, is held as an install outside the
  project, refused unless it turns install scripts off and stops git and URL dependencies, by their
  flags or by `--offline`. A folder counts as inside only where it plainly is: a relative path that
  stays within the checkout, or one that starts from `$GITHUB_WORKSPACE` or
  `${{ github.workspace }}`. A line ending in a backslash is joined to the next, and a folded YAML
  block into the line it runs as, before either is read. A `cd` or `pushd` carries through the rest
  of its line, a literal YAML block or a shell script, until a `popd` or the end of its subshell,
  and one in a heredoc's text moves nothing. A package's scripts start in its own folder. npx,
  and npm's `exec` command and its alias, are found after a shell keyword such as `if`, a `!`, or a
  command that runs another, such as `xargs`, `timeout`, `nohup`, `env` or `sudo`. A call in code
  that names npx or npm with an array of options is read by the strings in its array, and named by
  the line it starts on.
- **Docs.** The README says how a `cd`, a `working-directory`, a continued or folded line and a call
  in code are read.
- **Tests.** Each form has a test through the rules, and a `cd`, a `working-directory`, a continued
  and a folded line, an npx after a runner and a call in code each have one through the command.

## 0.2.0

The check now refuses the flags, settings and commands that npm reads ahead of a project's `.npmrc`,
and the two installs no project setting reaches, and it fails on an npm too old to read `allow-git`
and `allow-remote`.

- **Rules.** The `--allow-git` and `--allow-remote` flags, and the `npm_config_allow_git` and
  `npm_config_allow_remote` settings, given anything but `none` are refused in any text file but a
  doc or a test, as the install scripts flag and setting already are. A setting is read after a
  quote and a closing bracket, as code writes a key, and past the rest of a comparison such as
  `===`. npm's config command writing one of the three settings to the project's `.npmrc`, or
  editing it, is refused. An install into npm's global folder, or pointed at another folder, is
  refused unless it turns install scripts off and stops git and URL dependencies, by their flags or
  by `--offline`, each command on a line judged by its own words. npx, and npm's `exec` command and
  its alias, are refused unless their own options end with `--no`, or with `--no-install` for npx
  alone, and npm's `create` command, and its `init` command given an initializer, are refused, each
  read where it starts a command. Every Dockerfile stage now holds all three settings before its
  first RUN, each set with ENV or the `.npmrc` copied in by name to the folder its `WORKDIR` names.
- **Command.** `check-installs` fails when the npm that runs it is older than 11.14.0, a prerelease
  of it included, reading the version from the user agent npm sets and otherwise from the npm on the
  path, through a shell on Windows. The package now needs Node 24.18 or later, the first whose
  bundled npm is new enough.
- **Function.** `npmFloorProblems` is exported with its types.
- **Docs.** The README says what each new rule refuses and why, and no longer says that no command
  is read.
- **Tests.** Each new form is refused through the rules alone, and the npm floor and a workflow that
  fetches are refused through the command, with a stand-in npm on the path for the floor.

## 0.1.0

The first version: a `check-installs` command that fails a build wherever npm could run a
package's install scripts or fetch a dependency from git or a URL, holding a repository to npm's
own settings rather than reading the commands it runs.

- **Rules.** Every package root, the repository's root and any folder with a `package.json` of its
  own that no package above it lists as a workspace, holds a `.npmrc` that sets
  `ignore-scripts=true`, `allow-git=none` and `allow-remote=none`, with workspace globs read as npm
  reads them, brace lists expanded and `!` entries leaving folders out. No `.npmrc` sets any of the
  three otherwise, each read as npm's ini reader reads it. No text file but a doc or a test turns
  install scripts back on with the flag or the `npm_config_ignore_scripts` setting. Every Dockerfile
  stage sets `npm_config_ignore_scripts=true` with ENV before its first RUN or ONBUILD RUN, a `FROM`
  an image starting a stage with the setting unset and a `FROM` an earlier stage inheriting it.
- **Command.** `check-installs` reads every `package.json`, `.npmrc`, Dockerfile and other text file
  git tracks or would add, names each file that breaks a rule, with its line where there is one,
  and exits 0 on a pass, 1 on a refusal and 2 with how to run it when given an argument or run
  outside a git repository.
- **Function.** `installProblems`, `packageRootsOf`, `npmrcProblems`, `dockerfileProblems`,
  `scriptsOnProblems`, `isDockerfile` and `repositoryRoot` are exported with their types.
- **Docs.** The README says what the rule is and why, how hooks and builds run by name under it,
  what the check reads, and what a failure looks like.
- **Tests.** Each rule is checked through the command in throwaway repositories and through the
  rules alone, with a package root without a `.npmrc`, settings left out or set otherwise, a nested
  package root that is no workspace, a workspace that needs no `.npmrc`, a workflow and a script
  that turn install scripts back on, a multi-stage Dockerfile, a setting made after its RUN, ARG in
  place of ENV, and a continued RUN.
