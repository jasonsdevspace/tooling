# Security

## Reporting a vulnerability

Please report security issues privately through
[GitHub's private vulnerability reporting](https://github.com/jasonsdevspace/tooling/security/advisories/new)
rather than in a public issue.

## Supported versions

Fixes land in a new version of the package on npm. Older versions and prereleases are not patched,
so upgrade to pick up a fix.

## What is in scope

These are tools that run in a repository's own checks, on a developer's machine and in CI, not a
deployed service: the prose check, `@jasonsdevspace/prose-check`, the repo check,
`@jasonsdevspace/repo-check`, the shared lint, format and TypeScript settings,
`@jasonsdevspace/config`, and the workflow other repositories call to check a pull request's title
and body. Reports about the code are welcome, especially a way for a repository's files or its
settings to make either check read a file outside the repository, run a command other than git or
npm, take far longer than its text warrants, or pass a repository that lets npm run install scripts,
or for a pull request's text to do more in the workflow than be checked.

## Dependencies and licenses

The prose check and the repo check depend on nothing at run time. The config package depends on two
lint plugins, ESLint's own rules and a table of globals, all under the MIT license, and leaves the
rest its presets use to the repository that installs it. Everything else the repository installs is
a tool for checking the code, and none of it ships. Among them, a CSS parser that a test tool brings
in is under the Mozilla Public License, and a table of browser versions that a lint plugin brings in
is under Creative Commons Attribution 4.0, both accepted for tools that run only in development.
