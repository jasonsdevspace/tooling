# @jasonsdevspace/prose-check

[![npm version](https://img.shields.io/npm/v/@jasonsdevspace/prose-check)](https://www.npmjs.com/package/@jasonsdevspace/prose-check)
[![checks](https://img.shields.io/github/actions/workflow/status/jasonsdevspace/tooling/ci.yml?branch=main&label=checks)](https://github.com/jasonsdevspace/tooling/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/npm/l/@jasonsdevspace/prose-check)](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/LICENSE)

Catches what gets left behind in your comments, docs and page text, such as a `TODO`, a `[Name]`
still to fill in or an issue number in a comment. It fails the build and names the file, the line
and the rule, so you fix it before a reader finds it.

It also flags words that say little and holds the writing to my own house style, so a review spends
less time on wording. You can skip files but not single rules, so read
[What it checks](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#what-it-checks)
before you add it.

[Changelog](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/CHANGELOG.md) ·
[Source](https://github.com/jasonsdevspace/tooling/tree/main/packages/prose-check)

Contents: [Setup](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#setup) ·
[What a failure looks like](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#what-a-failure-looks-like) ·
[Its commands](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#its-commands) ·
[What it checks](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#what-it-checks) ·
[What it reads](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#what-it-reads) ·
[In CI and a pre-commit hook](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#in-ci-and-a-pre-commit-hook) ·
[Checking commit messages](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#checking-commit-messages) ·
[What it exports](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#what-it-exports) ·
[Versions and license](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#versions-and-license)

## Setup

```sh
npm install --save-dev --save-exact @jasonsdevspace/prose-check
```

It needs Node 24 or later and git. The install pins one exact version, since a minor version can
fail a build that passed, as
[Versions and license](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/README.md#versions-and-license)
explains.

Run it in `verify`, beside the other checks:

```json
{
    "scripts": {
        "prose": "check-prose",
        "verify": "npm run prose && npm run test:run"
    }
}
```

It reads the whole repository it is run in, whatever folder it starts from: every file git tracks
and every new one git would add, leaving out what the repository ignores. A repository names the
files the check should not read in the `package.json` at its top, never in a copy of the rules:

```json
{
    "proseCheck": {
        "skip": ["vendor/", "docs/imported.md"]
    }
}
```

Each path, from the top of the repository, names a file, or a folder and everything in it, written
with or without a leading `./` or `/` and a trailing slash. A path that matches no file fails the
check, so the list never outlives what it was written for.

## What a failure looks like

```text
Prose check failed with 3 problem(s):

README.md:3  leftover placeholder
    Built by [Your Name] for the web.
src/save.js:1  process artifact
    TODO: handle a failed save.
src/save.js:2  issue reference
    Fixes issue #12 by saving first.
```

Each problem names the file, the line and the rule, with the line beneath it. The command exits 0
when the repository passes, 1 when it finds a problem, and 2 when it could not run: given an
argument, outside git, with a `package.json` that is not valid JSON or with a skipped path that
matches no file. A failure to run is one line that says why. In GitHub Actions the first problem is
also marked as an error, so the run's page says why the step failed.

## Its commands

- **`check-prose`** reads a whole repository.
- **`check-commit-message`** reads a commit message or a pull request's title and body.
- **`proseProblems`**, a function, reads one piece of text.

## What it checks

### Something left behind

- **A process artifact**, a word that tells a reader something was missing or unsure when it was
  written: `TODO`, `FIXME`, `XXX`, `HACK` and `TBD` as whole words, and `coming soon`,
  `not implemented`, `waiting on`, `to be decided`, `to be determined`, and `for now` followed by
  `leave`, `left` or `skip`, in any case.
- **An issue or pull request number** in a comment or a page, as in `// See issue #12`, `PR 7`,
  `(#12)` or `GH-12`, since the number means nothing once the tracker moves on. Markdown is left
  out, so a pull request's body can say `Closes #12`.
- **A leftover placeholder**, such as `[Name]`, `[insert link]`, `2026-XX-XX` or `lorem ipsum`. A
  Markdown link and an index into code, such as `env[name]`, pass.

### Words that say little

- **An inflated word**, such as `leverage`, `utilize`, `seamless`, `pivotal`, `crucial`, `delve` or
  `testament to`. A word with a technical meaning in code or docs, such as `highlight`, `harness` or
  `dynamic`, is left out.
- **A trailing -ing clause**, one tacked on after a comma that restates what the sentence showed, as
  in `It sits in front of the API, ensuring reads stay fast.` Only verbs that rarely lead a real
  result are listed, so `, leaving a stepper short` passes.
- **An empty opener**, one that only announces, such as `Additionally,`, `Moreover,` or
  `It's worth noting`.
- **A canned closer**, a stock line such as `I hope this helps` or `In summary`, or a sentence
  opening with `Overall,`.
- **A wordy phrase**, `in order to`, where `to` says the same.
- **An intensifier**, `extremely` or `incredibly`.

### House style

- **A semicolon joining clauses**, one that follows a word, as in `It saves; then it closes.`, or
  one that follows a digit, a closing bracket or a quote with more on the line after it, as in
  `Fixed in version 12; see the notes.`
- **An em dash**, U+2014, anywhere in a file it reads, code included.
- **An en dash used as a dash**, spaced between words, as in `It reads comments – not code.` One
  between numbers in a range, as in `4–6`, passes.
- **A British spelling** from a list of the words code and docs use, such as `behaviour`, `colour`,
  `organise`, `cancelled`, `catalogue`, `centre`, `licence` and `whilst`, and `grey` in any of its
  forms. A name such as `Earl Grey Tea` passes.
- **An emoji** in prose, such as `🚀`. A symbol that is text, such as `✓`, `→` or `©`, passes.

The whole list of words and patterns is in
[the rules](https://github.com/jasonsdevspace/tooling/blob/prose-check-v0.4.0/packages/prose-check/src/rules.mjs).
Each rule reads one line at a time, so a phrase wrapped across two lines is not found. Rhythm,
structure and tone, such as a list of three or a run of sentences of one length, are left to people,
since a check that reads one line at a time would get them wrong.

## What it reads

- **Code**, in `.js`, `.mjs`, `.cjs`, `.ts`, `.tsx` and `.jsx` files: each line that starts with
  `//`, `/*` or `*`, up to where the comment closes. The code itself is left alone, an em dash
  aside, so a semicolon ending a statement passes. A comment after code on the same line is not
  read, and neither is code quoted in backticks or a doc comment's example, from its `@example` tag
  to the next tag.
- **Workflows, scripts and queries**: each line that starts with `#` in `.yml`, `.yaml` and `.sh`
  files and Dockerfiles, and with `--` in `.sql` files.
- **Markdown**, in `.md` files: the text, leaving out blocks fenced with backticks, blocks indented
  four spaces outside a list, code in single backticks and character references such as `&amp;` and
  `&#169;`. A reference such as `[link]` whose label the file defines is read as a link.
- **Pages**, in `.html` files: the text a visitor reads, the comments, the `alt`, `title`,
  `aria-label`, `aria-description` and `placeholder` attributes, and the content of the
  `description`, `og:description`, `og:title` and `twitter:description` meta tags. Scripts and
  styles are left out, and so is the text of a code sample, up to its closing tag or the end of the
  element it sits in.

Any other file, `.css` and `.json` among them, is not read.

## In CI and a pre-commit hook

In a GitHub Actions job, after the checkout step, which leaves the git repository the check reads:

```yaml
- uses: actions/setup-node@v7
  with:
      node-version: 24
- run: npm ci
- run: npm run prose
```

As a pre-commit hook, in `.git/hooks/pre-commit`, made executable with `chmod +x`:

```sh
#!/bin/sh
exec npm run prose
```

The hook reads the files as they are on disk, not as they are staged, so a line fixed on disk but
left unstaged passes the hook and is still committed.

## Checking commit messages

`check-commit-message` holds a commit message to every rule above, read as Markdown, so an issue
number such as `Closes #12` passes, and refuses one that names a tool rather than the work, such as
an assistant named in the text or a bot as a co-author. It takes the path to the message file, reads
only what git will store, leaving out git's comment lines and the diff below the scissors line, and
names each rule broken once, at the first line that breaks it, counting lines as the author wrote
them:

```text
The commit message breaks the process artifact rule on line 3. Describe the change in plain sentences.
```

Git's comment lines start with the character the repository sets in `core.commentChar` or
`core.commentString`, `#` when unset. With `auto`, the command works it out as git does, from git's
own "Please enter" line when the message holds one, so a line of the author's that starts with `#`
is still read when git chose another character.

It exits 0 when the message passes, 1 when it breaks a rule, and 2, with how to run it, when it is
given no file, a file it cannot read or an option it does not know. As a
commit hook, in `.git/hooks/commit-msg` or a hook manager's file of the same name:

```sh
npx --no-install check-commit-message "$1"
```

A pull request's title and body are written on GitHub, where no hook runs, so a workflow writes them
to a file, the title, a blank line and the body, and checks it with `--as-is`, which reads every
line as written, a heading that starts like a git comment included, and names a line as the title
or by its number in the body:

```yaml
- run: npm ci
- env:
      TITLE: ${{ github.event.pull_request.title }}
      BODY: ${{ github.event.pull_request.body }}
  run: |
      printf '%s\n\n%s\n' "$TITLE" "$BODY" > "$RUNNER_TEMP/message"
      npx --no-install check-commit-message --as-is "$RUNNER_TEMP/message"
```

## What it exports

`proseProblems(path, text, label?)` checks one piece of text and returns its problems in the form
the command prints, an empty list when there are none. The path says what kind of text it is, so a
pull request's or an issue's body goes in as Markdown. A path of a kind the check does not read,
such as the text itself, finds nothing. The label, when given, names each problem in place of the
path.

```js
import { proseProblems } from '@jasonsdevspace/prose-check';

const problems = proseProblems('body.md', body);
if (problems.length > 0) throw new Error(problems.join('\n'));
```

The command is built from the rest of the exports: `repositoryProblems(root)` for every problem in a
repository, `repositoryRoot(folder)` for the top of the repository a folder sits in,
`skippedIn(root)` for its skip list, `isScanned(path)` and `isDockerfile(path)` for whether a file
is read, and `problemsIn(text, { issues })` for the names of the rules one line of prose breaks,
issue numbers among them only when `issues` is true. The commit message command is built from
`messageProblems(message, { titleAndBody })`, for what is wrong with a message,
`commentOf(raw, setting)`, for the prefix of git's comment lines,
`textToCheck(raw, commentChar, asIs)`, for the text to check line for line, and `TOOLS`, the patterns
for the names it refuses. Each comes with its types.

## Versions and license

The rules live in this package and nowhere else, so a repository takes a fix by moving its exact pin
to the version that holds it. The package is versioned on its own, and before 1.0.0 a version says
what a build may do once a repository moves to it:

- **A minor version** can fail a build that passed before: a new rule, or a rule that matches more
  than it did.
- **A patch** never fails a build that passed: a rule that matches less than it did, or a fix that
  stops a rule from finding a problem that is not one.

Read the
[changelog](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/CHANGELOG.md)
before moving to a minor version, since a new rule may name lines written before it. The package is
MIT licensed, and the terms are in
[LICENSE](https://github.com/jasonsdevspace/tooling/blob/main/packages/prose-check/LICENSE).
