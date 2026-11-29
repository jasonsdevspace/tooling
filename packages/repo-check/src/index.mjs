/**
 * The repo check: `installProblems` for every package root and `.npmrc` in a repository that lets
 * npm run install scripts, which the `check-installs` command runs, and the rules it is built from.
 */
export { installProblems, repositoryRoot } from './repository.mjs';
export { npmFloorProblems, npmrcProblems, packageRootsOf } from './rules.mjs';
