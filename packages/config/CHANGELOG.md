# Changelog

What changed in each version of `@jasonsdevspace/config`, newest first. Until 1.0.0, a minor version
can fail a build that passed before, with a rule that asks more, and a patch never does, as the
package's README says. Each version has a release on GitHub with its entry as the notes.

## 0.2.1

The README names the jasonsdevspace repositories and keeps its version rules together, in a
patch, since no preset or setting changes.

- **Docs.** The README and the package's `description` name the jasonsdevspace repositories, and
  the notes on the TypeScript range and on a plugin defined twice move to the end of Versions and
  licenses. Its badges are version, checks and license from shields.io.

## 0.2.0

The presets catch the same mistakes without the import and SonarJS plugins, the plugins are taken by
caret ranges, and the TypeScript peer admits the 6 major alone.

- **ESLint.** `no-duplicate-imports`, with a type import allowed apart from the value import of the
  same module, replaces `import-x/no-duplicates`, and `import-x/first` and
  `import-x/newline-after-import` are dropped, since Prettier and import sorting already keep
  imports together at the top. Of the SonarJS rules, `no-identical-conditions` moves to
  `no-dupe-else-if`, `no-identical-expressions` to `no-self-compare`, `no-redundant-jump` to
  `no-useless-return`, `no-gratuitous-expressions` to `@typescript-eslint/no-unnecessary-condition`,
  which `typed` already sets, `no-use-of-empty-return-value` to
  `@typescript-eslint/no-confusing-void-expression` in `typed`, with an arrow that hands back a call
  in shorthand or with `void` left alone, and `cognitive-complexity` to `complexity`, which `base`
  already sets. `no-all-duplicated-branches`, `no-element-overwrite`, `no-ignored-return`,
  `no-empty-collection`, `no-unused-collection` and `no-collection-size-mischeck` have no
  counterpart and are dropped, and `no-extra-arguments` is left to TypeScript, which refuses an
  extra argument itself. The type-aware counterparts reach TypeScript files alone, so a JavaScript
  file no longer fails on the value of a call that returns nothing, a condition that is always true
  or an extra argument. `no-duplicate-imports` has no fix, so `eslint --fix` no longer merges two
  imports of one module, and it compares the module as written, so `./x` and `./x.js` read as two
  modules. The package no longer installs `eslint-plugin-import-x` or `eslint-plugin-sonarjs`, so a
  repository that sets a rule of either installs the plugin and registers it in its own config, as
  it does React's hooks plugin. Every plugin the package installs is taken by a caret range, and the
  `typescript` peer is `^6.0.0`.
- **Docs.** The README names the new bug catchers, says every plugin the package installs is MIT
  licensed and taken by a caret range, and no longer names the LGPL license SonarJS's plugin
  carried.
- **Tests.** A sample compared with itself, an `else if` that repeats its condition, a return that
  does nothing, two imports of one module and the value of a call that returns nothing each fail
  their preset, a type import kept apart passes, and the workflow test holds the plugins to caret
  ranges with neither dropped plugin in the lockfile.

## 0.1.0

The first version: the lint, format and TypeScript settings every repository of the house shares,
so a rule raised in one is raised in all of them through a published version.

- **ESLint.** Four presets, each a function that returns flat config objects. `base` holds any code
  to ESLint's and typescript-eslint's recommended sets, the bug catchers, the size budgets and the
  mechanical rules, with a disable comment that has to say why and fails once its rule no longer
  fires. `typed` holds TypeScript files to the rules that need the types, read through each file's
  own tsconfig. `tests` turns off `max-params` and nothing else. Every preset reads every kind of
  JavaScript and TypeScript file, CommonJS and module files and markup among them, and a `.cjs` file
  reads as CommonJS, with `require` and `module.exports`. `react`, from
  `@jasonsdevspace/config/react`, holds the files given to React's rules of hooks, every one at an
  error, with markup parsed in JavaScript files too. No rule in any preset is a warning. The lint
  plugins the presets name come with the package, apart from React's hooks plugin, an optional peer
  a repository with React installs itself, and ESLint, typescript-eslint and TypeScript stay the
  repository's own.
- **Prettier.** The house's style, four spaces, single quotes, a hundred columns, named from a
  repository's `package.json` as `"@jasonsdevspace/config/prettier"`.
- **TypeScript.** A strict base, extended as `"@jasonsdevspace/config/tsconfig.json"`, with every
  check the house holds to and library declarations checked too.
- **Docs.** The README says how a repository takes each preset, the Prettier config and the
  TypeScript base, and what it keeps for itself.
- **Tests.** A sample breaks a rule of each preset and fails at an error, a disable comment with no
  reason fails, no rule resolves to a warning for any kind of file, and CI installs the packed
  package in an empty project and runs every preset, the Prettier config and the TypeScript base
  there.
