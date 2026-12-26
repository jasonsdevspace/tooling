/**
 * Prints the oldest Node a package supports, for the CI job that proves the package on it.
 *
 *   node scripts/print-floor.mjs <package>
 */
import { readFileSync } from 'node:fs';

import { floorOf } from './floor.mjs';

const { engines } = JSON.parse(readFileSync(`packages/${process.argv[2]}/package.json`, 'utf8'));
const floor = floorOf(engines.node);
if (floor === undefined) {
    console.error('::error::engines.node is not a range the oldest Node check can read');
    process.exit(1);
}
console.log(floor);
