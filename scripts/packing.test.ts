import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { published } from './published';

/*
 * CI packs every package in one job and proves each in another, so these hold the two scripts
 * between them: what one reports is what the other accepts, and nothing else is.
 */

const root = join(import.meta.dirname, '..');

/** Runs a script as its step does, and gives back its status, its errors and its outputs. */
const run = (script: string, args: readonly string[], temp: string, env = {}) => {
    const output = join(temp, 'output');
    writeFileSync(output, '');
    const { status, stdout, stderr } = spawnSync(join(root, 'scripts', script), args, {
        cwd: root,
        encoding: 'utf8',
        env: {
            PATH: process.env['PATH'] ?? '',
            HOME: temp,
            RUNNER_TEMP: temp,
            GITHUB_OUTPUT: output,
            GITHUB_STEP_SUMMARY: join(temp, 'summary'),
            ...env,
        },
    });
    const outputs = Object.fromEntries(
        readFileSync(output, 'utf8')
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => line.split('='))
    ) as Record<string, string>;
    const errors = `${stdout}${stderr}`.split('\n').filter((line) => line.startsWith('::error::'));
    return { status, errors, outputs };
};

describe('the packages, packed once', () => {
    let temp = '';
    let packed: ReturnType<typeof run>;
    beforeAll(() => {
        temp = mkdtempSync(join(tmpdir(), 'packing-'));
        packed = run('pack-packages.sh', [], temp);
    });
    afterAll(() => {
        rmSync(temp, { recursive: true, force: true });
    });

    const tarball = (name: string, version: string) => `jasonsdevspace-${name}-${version}.tgz`;

    it('are each reported by the checksum of their own tarball', () => {
        expect(packed).toMatchObject({ status: 0, errors: [] });
        const sums = published.map(({ name, manifest }) => {
            const path = join(temp, 'packed', name, tarball(name, manifest.version));
            return [
                `${name}-sha256`,
                createHash('sha256').update(readFileSync(path)).digest('hex'),
            ];
        });
        expect(packed.outputs).toEqual(Object.fromEntries(sums));
        const summary = readFileSync(join(temp, 'summary'), 'utf8');
        for (const { name, manifest } of published)
            expect(summary).toContain(
                `${packed.outputs[`${name}-sha256`]}  ${tarball(name, manifest.version)}\n`
            );
    });

    it.each([
        ['makes no tarball', 'exit 0', /^::error::packing \S+ did not make exactly one tarball$/],
        ['fails', 'exit 1', /^::error::packing \S+ failed, and the log above says why$/],
    ])('stop the job, with a reason, where packing %s', (_name, npm, reason) => {
        const at = mkdtempSync(join(temp, 'pack-'));
        writeFileSync(join(at, 'npm'), `#!/bin/sh\n${npm}\n`);
        chmodSync(join(at, 'npm'), 0o755);
        const PATH = `${at}:${process.env['PATH'] ?? ''}`;
        const { status, errors, outputs } = run('pack-packages.sh', [], at, { PATH });
        expect({ status, errors, outputs }).toEqual({
            status: 1,
            errors: [expect.stringMatching(reason)],
            outputs: {},
        });
    });

    /** Checks a package's tarball as its oldest Node job does, from a folder holding only it. */
    const check = (name: string, env: Record<string, string>, change?: (path: string) => void) => {
        const at = mkdtempSync(join(temp, 'check-'));
        const version = published.find((each) => each.name === name)?.manifest.version ?? '';
        const file = tarball(name, version);
        mkdirSync(join(at, 'packed'));
        const path = join(at, 'packed', file);
        writeFileSync(path, readFileSync(join(temp, 'packed', name, file)));
        change?.(path);
        return run('check-packed.sh', [name], at, env);
    };

    it.each(published.map(({ name }) => name))('hand on %s where it is the one packed', (name) => {
        const SHA256 = packed.outputs[`${name}-sha256`] ?? '';
        const { status, errors, outputs } = check(name, { PACKED: 'success', SHA256 });
        expect({ status, errors }).toEqual({ status: 0, errors: [] });
        expect(basename(outputs['tarball'] ?? '')).toMatch(`jasonsdevspace-${name}-`);
        expect(existsSync(outputs['tarball'] ?? '')).toBe(true);
    });

    const failed = 'the packages were not packed, and the packing job says why';
    const none = 'the packing job reported no checksum for config';
    const other = 'the packed config does not match the checksum the packing job reported';

    it.each([
        ['a packing job that failed after it reported', { PACKED: 'failure' }, undefined, failed],
        ['a packing job that was skipped', { PACKED: 'skipped' }, undefined, failed],
        ['no checksum', { SHA256: '' }, undefined, none],
        ['a checksum that is not one', { SHA256: 'success' }, undefined, none],
        ['the checksum of another tarball', { SHA256: 'a'.repeat(64) }, undefined, other],
        [
            'a tarball that was replaced',
            {},
            (path: string) => {
                writeFileSync(path, 'x');
            },
            other,
        ],
        [
            'a tarball that is missing',
            {},
            (path: string) => {
                rmSync(path);
            },
            other,
        ],
    ])('refuse %s, and hand nothing on', (_name, env, change, reason) => {
        const given = { PACKED: 'success', SHA256: packed.outputs['config-sha256'] ?? '', ...env };
        expect(check('config', given, change)).toEqual({
            status: 1,
            errors: [`::error::${reason}`],
            outputs: {},
        });
    });
});
