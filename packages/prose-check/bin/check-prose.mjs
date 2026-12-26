#!/usr/bin/env node
/**
 * Fails when the repository it is run in holds prose that should never reach a reader, naming
 * each line, and passes otherwise. Run from anywhere in the repository, as `npm run verify` does.
 * It takes no arguments, since it reads the whole repository, and anything it cannot set up, such
 * as a folder outside git or a skip list it cannot read, ends it with one line and a failure.
 */
import { repositoryProblems, repositoryRoot } from '../src/index.mjs';
import { stop } from '../src/stop.mjs';

if (process.argv.length > 2) {
    stop(2, 'check-prose could not run', [
        'check-prose takes no arguments and reads the whole repository. To check one piece of text, call proseProblems(path, text) from the package.',
    ]);
}

/** @type {string[]} */
let failures;
try {
    failures = repositoryProblems(repositoryRoot(process.cwd()));
} catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    stop(2, 'check-prose could not run', [reason], `check-prose: ${reason}`);
}
if (failures.length > 0) {
    stop(
        1,
        'Prose check failed',
        failures,
        `Prose check failed with ${failures.length} problem(s):\n\n${failures.join('\n')}`
    );
}
console.log('Prose check passed. Every file it reads follows every rule.');
