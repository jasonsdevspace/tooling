# tooling

**The checks and settings my repositories share, as three small npm packages.**

My design system, [design-kit](https://github.com/jasonsdevspace/design-kit),
[ShelfLens](https://github.com/jasonsdevspace/shelflens),
[inventory-reservations](https://github.com/jasonsdevspace/inventory-reservations) and [Game Table
Tally](https://github.com/jasonsdevspace/gametabletally) take their writing check, setup checks,
lint rules and TypeScript settings from here. A fix is made once, and each repository takes it by
moving to the new version. The packages are public and under the MIT License. The writing check and
the settings follow my own house style, so read a package's README before adding it to yours.

## Packages

| Package                                                                                    | What it does                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@jasonsdevspace/prose-check`](https://www.npmjs.com/package/@jasonsdevspace/prose-check) | Catches what gets left behind in comments, docs and page text, such as a `TODO`, an unfilled placeholder or an issue number in a comment, and holds the writing to one house style. A problem fails the build. Its [README](packages/prose-check/README.md) lists every rule.     |
| [`@jasonsdevspace/repo-check`](https://www.npmjs.com/package/@jasonsdevspace/repo-check)   | Two checks of a repository as a whole. `check-installs` requires the npm settings that stop install scripts and git and URL dependencies, and `check-node` fails wherever a Node major differs from `.nvmrc`. Its [README](packages/repo-check/README.md) says why.               |
| [`@jasonsdevspace/config`](https://www.npmjs.com/package/@jasonsdevspace/config)           | The lint, format and TypeScript settings the jasonsdevspace repositories share: ESLint presets for any code, type-aware rules, tests and React hooks, the Prettier config and a strict TypeScript base. Its [README](packages/config/README.md) says how a repository takes each. |

Each package is versioned on its own and keeps its own changelog.

The repository also holds a [workflow](.github/workflows/pr-message.yml) that other repositories
call to check a pull request's title and body with the prose check's `check-commit-message`. The
caller pins it to a commit, such as the one tagged `pr-message/v1.1.0`, and it runs the prose check
the caller's lockfile names, 0.3.0 or later. It runs on GitHub's smallest machine, since a private
repository is billed a whole minute for it.

## Development

Install with `npm ci`, on the Node in `.nvmrc`, then run `npm run prepare` to set up the hooks that
check each commit and its message. The `.npmrc` turns npm's install scripts off and keeps it from
fetching git and URL dependencies, so npm runs no package's code as it installs, and it skips this
repository's own `prepare` as well until it is run by name. `npm run verify` runs these checks, and
CI runs each of them too:

- `npm run type-check`, the TypeScript compiler over the scripts and each package
- `npm run lint`, ESLint, where every rule is an error
- `npm run format:check`, Prettier
- `npm run prose`, the prose check from this repository's own package, over every file it reads
- `npm run installs`, the repo check's `check-installs` from this repository's own package, over
  its `.npmrc`
- `npm run node-check`, the repo check's `check-node` from this repository's own package, which
  keeps every place that names a Node major on the one in `.nvmrc`
- `npm run test:run`, the unit tests, the workflows' own tests among them

CI also checks that the lockfile matches each package's manifest. It packs each package, checks its
manifest against what the tarball holds, and installs it in an empty repository on the oldest Node
its engines admit, where its command passes a repository that keeps its rules, refuses one that
breaks them, and type-checks as Node and a bundler resolve it.

## How a release reaches npm

A package releases when a tag that names it, such as `prose-check-v0.2.0`, is pushed to a commit on
main. The release workflow checks that the tag, the package's version and its changelog agree and
that no change file is left, runs every check CI runs, and stages the tarball CI packed and proved
on the oldest supported Node, held to the checksum reported when it was packed. It publishes through
npm's trusted publishing, so no npm token is stored anywhere and each version carries provenance
linking it to the commit and the run that built it. A staged version goes live only once it is
promoted on npm, and a release on GitHub carries its changelog entry. The
[contributing guide](.github/CONTRIBUTING.md#releasing) lists the steps around it, and the comment
that opens [`release.yml`](.github/workflows/release.yml) lists what a new package adds.

## Decisions

The decisions behind this repository, with the options each turned down, are in
[docs/decisions](docs/decisions/README.md), starting with why these tools live here rather
than beside design-kit.

## License

MIT, as [LICENSE](LICENSE) says.
