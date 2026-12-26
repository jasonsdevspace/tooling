#!/usr/bin/env node
/**
 * Fails when the repository it is run in holds prose that should never reach a reader, naming
 * each line, and passes otherwise. Run from anywhere in the repository, as `npm run verify` does.
 * It takes no arguments, since it reads the whole repository, and anything it cannot set up, such
 * as a folder outside git or a skip list it cannot read, ends it with one line and a failure.
 */
import { annotate } from '../src/annotate.mjs';
import { repositoryProblems, repositoryRoot } from '../src/index.mjs';

if (process.argv.length > 2) {
    const reason =
        'check-prose takes no arguments and reads the whole repository. To check one piece of text, call proseProblems(path, text) from the package.';
    console.error(reason);
    annotate('check-prose could not run', [reason]);
    process.exit(2);
}

/** @type {string[]} */
let failures;
try {
    failures = repositoryProblems(repositoryRoot(process.cwd()));
} catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`check-prose: ${reason}`);
    annotate('check-prose could not run', [reason]);
    process.exit(2);
}
if (failures.length > 0) {
    console.error(`Prose check failed with ${failures.length} problem(s):\n`);
    console.error(failures.join('\n'));
    annotate('Prose check failed', failures);
    process.exit(1);
}
console.log('Prose check passed. Every file it reads follows every rule.');
