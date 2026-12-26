#!/usr/bin/env node
/**
 * Fails when a place in the repository it is run in names another Node major than the one in
 * `.nvmrc`: an `engines.node` range, an `@types/node` version, a workflow's or a local action's own
 * `node-version`, a Dockerfile's Node image or the root README, naming each file and line. It
 * passes otherwise. It exits 0 on a pass, 1 on a refusal, and 2 with what went wrong when run
 * outside a git repository.
 */
import { annotate } from '../src/annotate.mjs';
import { nodeFiles, nodeMismatches, repositoryRoot } from '../src/index.mjs';

if (process.argv.length > 2) {
    const reason =
        'check-node takes no arguments and reads the whole repository it is run in. Run it from anywhere inside the repository.';
    console.error(reason);
    annotate('check-node could not run', [reason]);
    process.exit(2);
}

/** @type {Map<string, string>} */
let files;
try {
    files = nodeFiles(repositoryRoot(process.cwd()));
} catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`check-node: ${reason}`);
    annotate('check-node could not run', [reason]);
    process.exit(2);
}
const problems = nodeMismatches(files);
if (problems.length > 0) {
    annotate('Node version check failed', problems);
    console.error(`Node version check failed.\n\n${problems.join('\n')}`);
    process.exit(1);
}
console.log(`Node version check passed. Everything names Node ${files.get('.nvmrc')?.trim()}.`);
