/**
 * The repo check: `installProblems` for every place in a repository that lets npm run install
 * scripts, which the `check-installs` command runs, `nodeMismatches` for every place that names
 * another Node major than `.nvmrc`, which the `check-node` command runs, and the rules they are
 * built from.
 */
export { nodeFiles, nodeMismatches } from './node.mjs';
export { installProblems, isDockerfile, repositoryRoot } from './repository.mjs';
export {
    dockerfileProblems,
    npmFloorProblems,
    npmrcProblems,
    packageRootsOf,
    scriptsOnProblems,
} from './rules.mjs';
