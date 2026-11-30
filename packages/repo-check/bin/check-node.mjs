#!/usr/bin/env node
/**
 * Fails when a place in the repository it is run in names another Node major than the one in
 * `.nvmrc`: an `engines.node` range, an `@types/node` version, a workflow's or a local composite action's
 * own `node-version`, a Dockerfile's Node image or the root README, naming each file and line. It
 * passes otherwise.
 * It exits 0 on a pass, 1 on a refusal, and 2 with what went wrong when run outside a git
 * repository.
 */
import { nodeFiles, nodeMismatches, repositoryRoot } from '../src/index.mjs';

/** @type {Map<string, string>} */
let files;
try {
    files = nodeFiles(repositoryRoot(process.cwd()));
} catch (error) {
    console.error(`check-node: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
}
const problems = nodeMismatches(files);
if (problems.length > 0) {
    console.error(`Node version check failed.\n\n${problems.join('\n')}`);
    process.exit(1);
}
console.log(`Node version check passed. Everything names Node ${files.get('.nvmrc')?.trim()}.`);
