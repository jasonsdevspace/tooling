import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { jobsOf, runOf, stepsOf } from './workflow-text';

/*
 * GitHub shows a failed step on the run's page as an exit code alone, unless a line it prints is
 * marked as an error. The checks the release, CI and the message workflow make of their own each
 * run here on a failing input, and mark their reason in a line of its own. The release script's
 * own test holds its line, and the shared message workflow's tests hold its reasons.
 */

const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/** What a step is given: the files in the folder it runs in, its environment and stand-ins. */
interface Given {
    readonly files?: Readonly<Record<string, string>>;
    readonly env?: Readonly<Record<string, string>>;
    /** Shell put before the step, such as a function that stands in for a command. */
    readonly before?: string;
}

/** Runs a job's own step with bash, as the runner does, in a folder holding the files given. */
const runStep = (
    file: string,
    job: string,
    name: string,
    { files = {}, env = {}, before = '' }: Given
) => {
    const body = jobsOf(read(`.github/workflows/${file}.yml`)).find(({ id }) => id === job)?.body;
    const step = stepsOf(body ?? '').find(({ text }) => text.includes(`- name: ${name}\n`));
    const script = runOf(step?.text ?? '');
    if (script === '') throw new Error(`${file}.yml has no step in ${job} named ${name}`);
    const at = mkdtempSync(join(tmpdir(), 'annotations-'));
    try {
        for (const [path, text] of Object.entries(files)) {
            mkdirSync(dirname(join(at, path)), { recursive: true });
            writeFileSync(join(at, path), text);
        }
        const { status, stdout, stderr } = spawnSync(
            'bash',
            ['--noprofile', '--norc', '-eo', 'pipefail', '-c', `${before}\n${script}`],
            {
                cwd: at,
                encoding: 'utf8',
                env: {
                    PATH: process.env['PATH'] ?? '',
                    RUNNER_TEMP: at,
                    GITHUB_OUTPUT: join(at, 'output'),
                    GITHUB_STEP_SUMMARY: join(at, 'summary'),
                    ...env,
                },
            }
        );
        const lines = `${stdout}${stderr}`.split('\n');
        // The runner reads `::` as a command after any spaces, and `##[` anywhere in a line. A line
        // that starts with `::error::` is that one command, whatever else it holds.
        return { status, commands: lines.filter((line) => /^\s*::|##\[/.test(line)) };
    } finally {
        rmSync(at, { recursive: true, force: true });
    }
};

describe("a failed check's reason, as the runner reads it", () => {
    const agree = 'Check tag, version, changelog and branch';
    const agreeing = {
        'packages/config/package.json': '{"version":"1.2.3"}',
        'packages/config/CHANGELOG.md': '# Changelog\n\n## 1.2.3\n',
        'packages/config/changes/README.md': '',
    };
    const TAG = 'config-v1.2.3';
    const onMain = 'git() { return 0; }';

    it('is nothing where the tag, the version, the changelog and the branch agree', () => {
        const given = { files: agreeing, env: { TAG }, before: onMain };
        expect(runStep('release', 'agree', agree, given)).toEqual({ status: 0, commands: [] });
    });

    it('names a tag that belongs to no package', () => {
        const given = { files: agreeing, env: { TAG: 'other-v1.2.3' }, before: onMain };
        expect(runStep('release', 'agree', agree, given)).toEqual({
            status: 1,
            commands: ['::error::other-v1.2.3 names no package this workflow releases'],
        });
    });

    it.each<[string, Record<string, string>, string, string]>([
        [
            'a version that holds a command',
            { 'packages/config/package.json': '{"version":"1\\n::warning::x\\r::warning::y"}' },
            onMain,
            'the tag says 1.2.3 but packages/config/package.json says 1 ::warning::x ::warning::y',
        ],
        [
            'no entry',
            { 'packages/config/CHANGELOG.md': '' },
            onMain,
            'packages/config/CHANGELOG.md has no entry for 1.2.3',
        ],
        [
            'an Unreleased heading',
            { 'packages/config/CHANGELOG.md': '## Unreleased\n\n## 1.2.3\n' },
            onMain,
            'packages/config/CHANGELOG.md still has an Unreleased heading, which ## 1.2.3 replaces',
        ],
        [
            'a change file whose name holds a command',
            { 'packages/config/changes/a\n::warning::b.md': '' },
            onMain,
            'fold these change files into packages/config/CHANGELOG.md and delete them: packages/config/changes/a ::warning::b.md',
        ],
        ['a commit off main', {}, 'git() { return 1; }', 'the tagged commit is not on main'],
    ])('names %s', (_name, change, before, reason) => {
        const given = { files: { ...agreeing, ...change }, env: { TAG }, before };
        expect(runStep('release', 'agree', agree, given)).toEqual({
            status: 1,
            commands: [`::error::${reason}`],
        });
    });

    const tarball = 'package/jasonsdevspace-config-1.2.3.tgz';
    /** Runs the staging step on an artifact's files, with npm standing in to say that it staged. */
    const stage = (files: Record<string, string>, SHA256: string) =>
        runStep('release', 'publish', 'Stage the version on npm with provenance', {
            files,
            env: { PACKAGE: 'config', VERSION: '1.2.3', PRERELEASE: 'false', SHA256 },
            before: 'npm() { if [ "$1" = view ]; then return 1; fi; echo "::notice::staged"; }',
        });

    it.each<[string, Record<string, string>, string, string]>([
        [
            'an artifact that holds other files',
            { 'package/::warning::a\nb.tgz': '' },
            'a'.repeat(64),
            'the packed package is not 1.2.3, the artifact holds: ::warning::a b.tgz',
        ],
        [
            'a checksum the checks never gave',
            { [tarball]: '' },
            '',
            'the checks reported no checksum for the packed package',
        ],
        [
            'a tarball that is not the one the checks proved',
            { [tarball]: 'swapped' },
            'a'.repeat(64),
            'the packed package does not match the checksum the checks reported',
        ],
    ])('names %s, and stages nothing', (_name, files, SHA256, reason) => {
        expect(stage(files, SHA256)).toEqual({ status: 1, commands: [`::error::${reason}`] });
    });

    it('stages the tarball the checks proved', () => {
        const proved = createHash('sha256').update('proved').digest('hex');
        expect(stage({ [tarball]: 'proved' }, proved)).toEqual({
            status: 0,
            commands: ['::notice::staged'],
        });
    });

    it('names an npm that is not the pinned one, and installs nothing', () => {
        expect(
            runStep('release', 'publish', 'Use a pinned npm', {
                env: { NPM_VERSION: '1.0.0', NPM_INTEGRITY: 'sha512-x' },
                before: 'curl() { echo other > "$RUNNER_TEMP/npm-1.0.0.tgz"; }; npm() { echo "::notice::ran"; }',
            })
        ).toEqual({
            status: 1,
            commands: ['::error::npm 1.0.0 does not match its pinned checksum'],
        });
    });

    const packs = [
        ['prose-check', 'Pack the prose check'],
        ['repo-check', 'Pack the repo check'],
        ['config', 'Pack the config'],
    ] as const;

    it.each(packs)('names a pack of %s that made no tarball', (name, step) => {
        expect(runStep('ci', `${name}-floor`, step, { before: 'npm() { :; }' })).toEqual({
            status: 1,
            commands: ['::error::packing did not make exactly one tarball'],
        });
    });

    it.each(packs)('names an oldest Node for %s that cannot be read', (name) => {
        expect(
            runStep('ci', `${name}-floor`, 'Find the oldest supported Node', {
                files: {
                    [`packages/${name}/package.json`]: '{"engines":{"node":"22 || 24"}}',
                    'scripts/floor.mjs': read('scripts/floor.mjs'),
                },
            })
        ).toEqual({
            status: 1,
            commands: ['::error::engines.node is not a range the oldest Node check can read'],
        });
    });

    /** Runs this repository's own check of a pull request, on its own command. */
    const message = (TITLE: string, BODY: string, before = '') =>
        runStep('message', 'message', 'Check the title and body', {
            env: { TITLE, BODY, AUTHOR: 'someone' },
            before: `${before}\ncd "${root}"`,
        });

    it('is nothing where a pull request passes, and names the rule its title breaks', () => {
        expect(message('Check each title', 'A plain body.')).toEqual({ status: 0, commands: [] });
        const { status, commands } = message(
            `Check each title ${String.fromCodePoint(0x2014)} twice`,
            'A plain body.'
        );
        expect(status).toBe(1);
        expect(commands).toEqual([
            expect.stringMatching(/^::error::The commit message .*em dash.* in the title\b/),
        ]);
    });

    it('keeps a reason that quotes the message on one line, so its text starts no command', () => {
        const quoting = String.raw`node() { printf 'quotes a\n::warning::b\r::warning::c\n' >&2; return 1; }`;
        expect(message('A title', 'A body.', quoting)).toEqual({
            status: 1,
            commands: ['::error::quotes a ::warning::b ::warning::c'],
        });
    });
});
