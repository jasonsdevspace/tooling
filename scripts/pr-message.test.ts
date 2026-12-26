// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { jobsOf, runOf, stepsOf } from './workflow-text';

/** The workflow each app repository calls to check a pull request's title and body. */
const PR_MESSAGE = '.github/workflows/pr-message.yml';

const root = join(import.meta.dirname, '..');

describe('the shared pull request message workflow', () => {
    const text = readFileSync(join(root, PR_MESSAGE), 'utf8');
    const step = stepsOf(text).find(({ text: lines }) =>
        lines.includes('check-commit-message.mjs')
    );
    const script = runOf(step?.text ?? '');
    let work = '';
    let version = '';
    let tarball = '';
    let integrity = '';
    let registry = '';

    beforeAll(() => {
        work = mkdtempSync(join(tmpdir(), 'pr-message-'));
        const removeWork = () => rmSync(work, { recursive: true, force: true });
        try {
            const manifest: unknown = JSON.parse(
                readFileSync(join(root, 'packages/prose-check/package.json'), 'utf8')
            );
            version =
                typeof manifest === 'object' &&
                manifest !== null &&
                'version' in manifest &&
                typeof manifest.version === 'string'
                    ? manifest.version
                    : '';
            const packed = spawnSync(
                'npm',
                ['pack', '--ignore-scripts', '--pack-destination', work, './packages/prose-check'],
                { cwd: root, encoding: 'utf8' }
            );
            if (packed.status !== 0) throw new Error(packed.stderr);
            tarball = join(work, readdirSync(work).find((name) => name.endsWith('.tgz')) ?? '');
            integrity = `sha512-${createHash('sha512').update(readFileSync(tarball)).digest('base64')}`;
            registry = `https://registry.npmjs.org/@jasonsdevspace/prose-check/-/prose-check-${version}.tgz`;
        } catch (error) {
            removeWork();
            throw error;
        }
        return removeWork;
    });

    /** One case of the step: a lockfile entry's fields over the real ones, a title, a body and an author. */
    interface Case {
        readonly entry?: Readonly<Record<string, string>> | null;
        /** The text of the lockfile, in place of one written from the entry. */
        readonly lockfile?: string;
        readonly title?: string;
        readonly body?: string;
        readonly author?: string;
        /** Serve a tarball without the commit message command, as a release before 0.3.0 is. */
        readonly missing?: boolean;
        /** Serve a tarball whose commit message command refuses every message, saying this. */
        readonly says?: string;
    }

    /**
     * How the step ends for a lockfile entry, a title, a body and an author, run as GitHub runs a
     * step, with `curl` replaced by one that serves the packed prose check whatever address it is
     * given. An entry of `null` leaves the prose check out of the lockfile.
     */
    const ends = (given: Case = {}) => {
        const { entry, title, body, author, missing, says, lockfile } = {
            entry: {},
            title: 'Check each pull request title',
            body: 'A plain body.',
            author: 'someone',
            missing: false,
            says: undefined,
            lockfile: undefined,
            ...given,
        };
        const dir = mkdtempSync(join(work, 'case-'));
        const bin = join(dir, 'bin');
        const temp = join(dir, 'temp');
        mkdirSync(bin);
        mkdirSync(temp);
        const packages =
            entry === null
                ? {}
                : {
                      'node_modules/@jasonsdevspace/prose-check': {
                          version,
                          resolved: registry,
                          integrity,
                          ...entry,
                      },
                  };
        let served = tarball;
        let recorded = integrity;
        if (missing || says !== undefined) {
            const unpacked = join(dir, 'old');
            mkdirSync(unpacked);
            spawnSync('tar', ['-xzf', tarball, '-C', unpacked]);
            const command = join(unpacked, 'package/bin/check-commit-message.mjs');
            rmSync(command);
            if (says !== undefined)
                writeFileSync(
                    command,
                    `console.error(${JSON.stringify(says)});\nprocess.exit(1);\n`
                );
            served = join(dir, 'old.tgz');
            spawnSync('tar', ['-czf', served, '-C', unpacked, 'package']);
            recorded = `sha512-${createHash('sha512').update(readFileSync(served)).digest('base64')}`;
        }
        const lock =
            entry === null
                ? packages
                : {
                      'node_modules/@jasonsdevspace/prose-check': {
                          ...packages['node_modules/@jasonsdevspace/prose-check'],
                          ...(served !== tarball ? { integrity: recorded } : {}),
                      },
                  };
        writeFileSync(
            join(dir, 'package-lock.json'),
            lockfile ?? JSON.stringify({ packages: lock })
        );
        writeFileSync(
            join(bin, 'curl'),
            `#!/bin/bash\nwhile [ $# -gt 1 ]; do [ "$1" = --output ] && out=$2; shift; done\ncp "${served}" "$out"\n`
        );
        chmodSync(join(bin, 'curl'), 0o755);
        const { status, stdout, stderr } = spawnSync(
            'bash',
            ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script],
            {
                cwd: dir,
                encoding: 'utf8',
                env: {
                    PATH: `${bin}:${process.env['PATH'] ?? ''}`,
                    RUNNER_TEMP: temp,
                    TITLE: title,
                    BODY: body,
                    AUTHOR: author,
                },
            }
        );
        return { status, output: `${stdout}${stderr}` };
    };

    it('is called by another workflow and by nothing else', () => {
        expect(text).toMatch(/^on:\n {4}workflow_call:\s*$/m);
        expect(text).not.toMatch(/^\s+(?:pull_request|pull_request_target|push|workflow_run):/m);
    });

    it('grants only read access to the repository', () => {
        expect(text).toMatch(/^permissions:\n {4}contents: read\n(?! )/m);
        expect(text).not.toMatch(/^ {8}permissions:/m);
    });

    it('names its job so a caller named Message reports the check as Message / PR title and body', () => {
        const jobs = jobsOf(text);
        expect(jobs.map(({ id }) => id)).toEqual(['check']);
        expect(jobs[0]?.body).toMatch(/^ {8}name: PR title and body\s*$/m);
    });

    it('passes the title, body and author into the shell only through env', () => {
        expect(step?.text).toMatch(/^\s+TITLE: \$\{\{ github\.event\.pull_request\.title \}\}$/m);
        expect(step?.text).toMatch(/^\s+BODY: \$\{\{ github\.event\.pull_request\.body \}\}$/m);
        expect(step?.text).toMatch(
            /^\s+AUTHOR: \$\{\{ github\.event\.pull_request\.user\.login \}\}$/m
        );
        expect(script).not.toBe('');
        expect(script).not.toMatch(/\$\{\{/);
    });

    it('passes a plain title and body from the tarball the lockfile names, installing nothing', () => {
        expect(ends()).toEqual({ status: 0, output: '' });
        expect(text.replace(/^\s*#.*$/gm, '')).not.toMatch(
            /\bnpx\b|\bnpm (?:exec|x|ci|install|i|add)\b/
        );
    });

    it('refuses a title that breaks a prose rule, naming the rule', () => {
        const refused = ends({ title: `Check each title ${String.fromCodePoint(0x2014)} twice` });
        expect(refused.status).toBe(1);
        expect(refused.output).toMatch(/^::error::The commit message .*em dash.* in the title\b/);
    });

    it('refuses a body that breaks a prose rule, naming the rule', () => {
        const refused = ends({ body: `Each line ${String.fromCodePoint(0x2014)} read once.` });
        expect(refused.status).toBe(1);
        expect(refused.output).toMatch(/^::error::The commit message .*em dash.* of the body\b/);
    });

    it('keeps a reason that quotes the message on one line, so its text starts no command', () => {
        const refused = ends({ says: 'quotes a\n::warning::b\r::warning::c' });
        expect(refused).toEqual({
            status: 1,
            output: '::error::quotes a ::warning::b ::warning::c\n',
        });
    });

    it("holds only Dependabot's title to the rules, since its body quotes release notes", () => {
        expect(
            ends({
                author: 'dependabot[bot]',
                body: `Release notes ${String.fromCodePoint(0x2014)} written elsewhere.`,
            }).status
        ).toBe(0);
    });

    it('stops when called for anything but a pull request, which has no title', () => {
        const refused = ends({ title: '' });
        expect(refused.status).toBe(1);
        expect(refused.output).toContain('::error::this check runs only for a pull request');
    });

    it('refuses a tarball whose hash is not the one the lockfile records', () => {
        const refused = ends({ entry: { integrity: `${integrity.slice(0, -6)}AAAAA=` } });
        expect(refused.status).toBe(1);
        expect(refused.output).toContain(
            "::error::the prose check's tarball does not match the lockfile's hash"
        );
    });

    it('refuses a lockfile that records only a sha1 hash', () => {
        const refused = ends({ entry: { integrity: 'sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=' } });
        expect(refused.status).toBe(1);
        expect(refused.output).toContain(
            "::error::the prose check's tarball does not match the lockfile's hash"
        );
    });

    it('refuses an address that is not the registry address of the version the lockfile names', () => {
        for (const resolved of [
            'https://example.com/prose-check.tgz',
            'https://registry.example.com/@jasonsdevspace/prose-check/-/prose-check-0.3.0.tgz',
            `${registry.slice(0, -4)}/../../../../evil/-/evil-1.0.0.tgz`,
        ]) {
            const refused = ends({ entry: { resolved } });
            expect(refused.status, resolved).toBe(1);
            expect(refused.output, resolved).toContain(
                '::error::the lockfile resolves the prose check outside the npm registry'
            );
        }
        const crafted = 'x/../../../evil/-/evil-1.0.0';
        expect(
            ends({
                entry: {
                    version: crafted,
                    resolved: `https://registry.npmjs.org/@jasonsdevspace/prose-check/-/prose-check-${crafted}.tgz`,
                },
            }).status
        ).toBe(1);
    });

    it('stops on a lockfile that names no version of the prose check, or leaves it out', () => {
        const unnamed = ends({ entry: { version: '' } });
        expect(unnamed.status).toBe(1);
        expect(unnamed.output).toContain('::error::the lockfile names no version');
        const left = ends({ entry: null });
        expect(left.status).toBe(1);
        expect(left.output).toContain('::error::the lockfile names no version');
    });

    it('says when the lockfile cannot be read, and prints none of its text', () => {
        expect(ends({ lockfile: '{"a":\n::warning::x\n}' })).toEqual({
            status: 1,
            output: '::error::package-lock.json could not be read\n',
        });
    });

    it('reads the lockfile as data, so a lockfile that is a folder of code runs nothing', () => {
        expect(script).not.toMatch(/require\(['"]\.\/package-lock/);
        expect(script).toMatch(/readFileSync\('package-lock\.json', 'utf8'\)/);
    });

    it('takes a lockfile hash list whose sha512 entry matches, beside an older hash', () => {
        expect(
            ends({ entry: { integrity: `${integrity} sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=` } }).status
        ).toBe(0);
    });

    it('says to move a prose check too old to have the commit message command', () => {
        const old = ends({ entry: {}, missing: true });
        expect(old.status).toBe(1);
        expect(old.output).toMatch(/^::error::.*move it to 0\.3\.0 or later$/m);
    });

    it('checks a body with Windows line ends as it checks the same body with plain ones', () => {
        expect(ends({ body: 'A plain body.\r\nSecond line.\r\n' }).status).toBe(0);
    });

    it('retries a failed download of the tarball', () => {
        expect(script).toMatch(/curl [^\n]*--retry \d/);
    });
});
