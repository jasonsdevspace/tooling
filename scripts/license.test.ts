import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { published } from './published';

/*
 * npm packs the license in a package's own folder, so each package that is published keeps a copy
 * of the repository's. This holds every copy to the one at the root, so a change there reaches
 * what ships. A private package is never packed, and needs none.
 */

const root = new URL('../', import.meta.url);
const license = readFileSync(new URL('LICENSE', root), 'utf8');
describe('the license', () => {
    it('has a package to ship with', () => {
        expect(published.map(({ name }) => name)).toContain('prose-check');
    });

    for (const { name } of published) {
        it(`ships with ${name} as the repository holds it`, () => {
            expect(readFileSync(new URL(`packages/${name}/LICENSE`, root), 'utf8')).toBe(license);
        });
    }
});
