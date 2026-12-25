// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { floorOf } from './floor.mjs';
import { published } from './published';
import { repositoryFiles } from './repository.mjs';
import { jobsOf, stepsOf } from './workflow-text';

/*
 * What the workflows promise that only reading them can hold: npx run only with --no-install, every
 * job on a named image with a time limit, and a release that publishes each package from its own
 * tag, artifact and checksum, from a job that holds the publishing token and does nothing else.
 */

const workflows = repositoryFiles(import.meta.url, (path) =>
    /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)
);

/** A version's numbers, with any prerelease or build suffix left off. */
const versionParts = (version: string): number[] =>
    version
        .trim()
        .replace(/[-+].*$/, '')
        .split('.')
        .map(Number);

/** Whether a version is at least the floor, number by number. */
const atLeast = (version: readonly number[], floor: readonly number[]): boolean => {
    const differs = floor.findIndex((part, index) => (version[index] ?? 0) !== part);
    return differs < 0 || (version[differs] ?? 0) > (floor[differs] ?? 0);
};

describe('the workflows', () => {
    const steps = [...workflows.values()].flatMap(stepsOf);

    // A workflow that can publish to npm, by the environment npm's trusted publisher is registered
    // against. Its publishing job holds the token trusted publishing issues, so what it installs is
    // what a release trusts most, and every such workflow is held to the same rules.
    const releases = [...workflows].filter(([, text]) =>
        /^\s+environment:\s*(?:npm|\n\s+name:\s*npm)\s*$/m.test(text)
    );
    const publishing = releases.flatMap(([, text]) => stepsOf(text));

    // Every package releases through the one workflow, by its tag's prefix, so the rules a
    // release keeps are written once.
    const RELEASE = '.github/workflows/release.yml';
    const PACKAGES = published.map(({ name }) => name);
    const releaseJob = (id: string) =>
        jobsOf(workflows.get(RELEASE) ?? '').find((job) => job.id === id)?.body ?? '';

    /** The package the release's agree step names for a tag, or undefined where it stops. */
    const packageFor = (tag: string): string | undefined => {
        const step =
            stepsOf(releaseJob('agree')).find(({ text }) => /case "\$TAG" in/.test(text))?.text ??
            '';
        const block = /case "\$TAG" in[\s\S]*?\besac\b/.exec(step)?.[0] ?? '';
        expect(block).not.toBe('');
        const run = spawnSync(
            'bash',
            ['-c', `${block.replace(/^\s+/gm, '')}\nprintf %s "$package"`],
            {
                env: { TAG: tag, PATH: process.env['PATH'] ?? '' },
                encoding: 'utf8',
            }
        );
        return run.status === 0 ? run.stdout : undefined;
    };

    it('publish to npm from one workflow, for each package by its tag', () => {
        expect(releases.map(([path]) => path)).toEqual([RELEASE]);
        for (const name of PACKAGES)
            expect(workflows.get(RELEASE)).toMatch(new RegExp(`^\\s+- '${name}-v\\*'\\s*$`, 'm'));
    });

    it('use no cache in any workflow that publishes to npm', () => {
        expect(
            releases
                .filter(([, text]) => !/^cache-mode: none\s*$/m.test(text))
                .map(([path]) => path)
        ).toEqual([]);
        expect(steps.filter(({ text }) => /actions\/cache|^\s+cache: /m.test(text))).toEqual([]);
    });

    it('pin every action they use to a full commit', () => {
        const unpinned = [...workflows].flatMap(([path, text]) =>
            [...text.matchAll(/^\s+(?:- )?uses: (\S+)/gm)]
                .map((match) => match[1] ?? '')
                .filter((use) => !use.startsWith('./') && !/@[0-9a-f]{40}$/.test(use))
                .map((use) => `${path} ${use}`)
        );
        for (const path of [RELEASE, '.github/workflows/ci.yml'])
            expect(workflows.get(path) ?? '', path).toMatch(/^\s+(?:- )?uses: \S+@[0-9a-f]{40}/m);
        expect(unpinned).toEqual([]);
    });

    it('check out without keeping the token in the repository', () => {
        const keeping = [...workflows].flatMap(([path, text]) =>
            stepsOf(text)
                .filter(({ text: step }) => /uses: actions\/checkout@/.test(step))
                .filter(({ text: step }) => !/^\s+persist-credentials: false$/m.test(step))
                .map(() => path)
        );
        for (const path of [RELEASE, '.github/workflows/ci.yml'])
            expect(workflows.get(path) ?? '', path).toMatch(/uses: actions\/checkout@/);
        expect(keeping).toEqual([]);
    });

    /**
     * How the release's agree step ends for a package folder holding the version and changelog
     * given, when the tag names `version`: its version, heading and Unreleased checks, taken from
     * the workflow and run in bash, as the release runs them.
     */
    const agreeEnds = (declared: string, changelog: string, version: string) => {
        const step =
            stepsOf(releaseJob('agree')).find(({ text }) => /declared=/.test(text))?.text ?? '';
        const block = /declared=[\s\S]*?(?=\n\s*left=)/.exec(step)?.[0] ?? '';
        expect(block).not.toBe('');
        const root = mkdtempSync(join(tmpdir(), 'agree-'));
        try {
            mkdirSync(join(root, 'package'));
            writeFileSync(
                join(root, 'package', 'package.json'),
                JSON.stringify({ version: declared })
            );
            writeFileSync(join(root, 'package', 'CHANGELOG.md'), changelog);
            // GitHub runs a step's block with these options, so the test stops where it does.
            const { status, stdout } = spawnSync(
                'bash',
                ['--noprofile', '--norc', '-eo', 'pipefail', '-c', block.replace(/^\s+/gm, '')],
                {
                    cwd: root,
                    env: { dir: 'package', version, PATH: process.env['PATH'] ?? '' },
                    encoding: 'utf8',
                }
            );
            return { status, stdout };
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    };

    it('release only a version its package declares and its changelog heads, with no Unreleased heading left', () => {
        const changelog = '# Changelog\n\n## 0.2.0\n\nA change.\n\n## 0.1.0\n\nThe first.\n';
        expect(agreeEnds('0.2.0', changelog, '0.2.0').status).toBe(0);
        const stops = (ends: { status: number | null; stdout: string }, says: string) => {
            expect(ends.status).toBe(1);
            expect(ends.stdout).toContain(says);
        };
        stops(agreeEnds('0.1.0', changelog, '0.2.0'), 'the tag says 0.2.0');
        stops(agreeEnds('0.3.0', changelog, '0.3.0'), 'has no entry for 0.3.0');
        stops(
            agreeEnds('0.2.0', `# Changelog\n\n## Unreleased\n\n${changelog.slice(13)}`, '0.2.0'),
            'still has an Unreleased heading'
        );
    });

    it('name the package from its tag, and stop on a tag that names none', () => {
        expect(packageFor('prose-check-v0.2.0')).toBe('prose-check');
        expect(packageFor('prose-check-v0.2.0-next.1')).toBe('prose-check');
        expect(packageFor('repo-check-v0.1.0')).toBe('repo-check');
        expect(packageFor('config-v0.1.0')).toBe('config');
        expect(packageFor('design-kit-v1.0.0')).toBeUndefined();
    });

    it('publish the package the tag names, from its own artifact and its own checksum', () => {
        const publish = releaseJob('publish');
        expect(publish).toMatch(/name: \$\{\{ needs\.agree\.outputs\.package \}\}-package\s*$/m);
        expect(publish).toMatch(
            /^ {12}SHA256: \$\{\{ needs\.agree\.outputs\.package == 'prose-check' && needs\.checks\.outputs\.prose-check-sha256 \|\| needs\.agree\.outputs\.package == 'repo-check' && needs\.checks\.outputs\.repo-check-sha256 \|\| needs\.agree\.outputs\.package == 'config' && needs\.checks\.outputs\.config-sha256 \|\| '' \}\}$/m
        );
        expect(publish).toMatch(
            /"\$RUNNER_TEMP\/package\/jasonsdevspace-\$PACKAGE-\$VERSION\.tgz"/
        );
        expect(publish).not.toMatch(/jasonsdevspace-prose-check-/);
        const ci = workflows.get('.github/workflows/ci.yml') ?? '';
        for (const name of PACKAGES)
            expect(ci).toMatch(new RegExp(`^\\s+name: ${name}-package\\s*$`, 'm'));
    });

    it('stop a release while a change file is left beside its package', () => {
        for (const name of PACKAGES)
            expect(
                existsSync(new URL(`../packages/${name}/changes/README.md`, import.meta.url)),
                name
            ).toBe(true);
        expect(releaseJob('agree')).toMatch(/^\s+dir="packages\/\$package"\s*$/m);
        expect(releaseJob('agree')).toMatch(
            /left=\$\(find "\$dir\/changes" ! -type d ! -path "\$dir\/changes\/README\.md"\)\n\s+if \[ -n "\$left" \]; then\n(?:\s+echo[^\n]*\n)+\s+exit 1\n/
        );
    });

    it('install npm where a release publishes only from a tarball held to a pinned checksum', () => {
        const installs = publishing.filter(({ text }) => /\bnpm install -g\b/.test(text));
        expect(installs.length).toBeGreaterThan(0);
        for (const { text } of installs) {
            expect(text).toMatch(/NPM_INTEGRITY: sha512-[A-Za-z0-9+/]+=*\s*$/m);
            // The digest is compared with the pin, and a mismatch stops the step, before the
            // install.
            const compared = text.search(
                /if \[ "\$got" != "\$NPM_INTEGRITY" \]; then\n\s+echo[^\n]*\n\s+exit 1\n/
            );
            expect(text.indexOf('openssl dgst -sha512')).toBeGreaterThan(-1);
            expect(compared).toBeGreaterThan(text.indexOf('openssl dgst -sha512'));
            expect(compared).toBeLessThan(text.indexOf('npm install -g'));
            expect(text).toMatch(/npm install -g --offline --ignore-scripts "\$tarball"/);
            expect(text).not.toMatch(/npm install -g[^\n]*\bnpm@/);
        }
    });

    // The oldest Node whose bundled npm reads allow-git and allow-remote, 11.16.0 in Node
    // 24.18.0, past the 11.14.0 that first reads them. An older npm warns that each is an unknown
    // setting and ignores it, so an oldest Node job below this sets neither, and one at or above
    // it sets both.
    const FETCH_SETTINGS_NODE = [24, 18, 0] as const;

    it('set the fetch settings in an oldest Node job exactly where its npm reads them', () => {
        const ci = workflows.get('.github/workflows/ci.yml') ?? '';
        const jobs = jobsOf(ci);
        for (const { name, manifest } of published) {
            const floor = floorOf(manifest.engines?.node ?? '');
            expect(floor, name).toBeDefined();
            const body = jobs.find(({ id }) => id === `${name}-floor`)?.body ?? '';
            expect(body, name).not.toBe('');
            // Anywhere in the job but an install's own flags, so a heredoc, tee or npm config set is
            // found as a redirect is. An install names both flags whatever npm runs it, since the
            // repo check needs them on an install outside the checkout.
            const settings = body.replace(/^.*\bnpm install\b.*$/gm, (line) =>
                line.replace(/\s--allow-(?:git|remote)=none\b/g, '')
            );
            const sets = ['allow-git', 'allow-remote'].filter((setting) =>
                settings.includes(setting)
            );
            if (atLeast(versionParts(floor ?? ''), FETCH_SETTINGS_NODE)) {
                expect(sets, name).toEqual(['allow-git', 'allow-remote']);
            } else {
                expect(sets, name).toEqual([]);
            }
        }
    });

    it("hand the release each package's checksum from that package's own oldest Node job", () => {
        const ci = workflows.get('.github/workflows/ci.yml') ?? '';
        for (const name of PACKAGES)
            expect(ci, name).toMatch(
                new RegExp(
                    `^ {12}${name}-sha256:\\n(?: {16}.*\\n)*? {16}value: \\$\\{\\{ jobs\\.${name}-floor\\.outputs\\.sha256 \\}\\}\\s*$`,
                    'm'
                )
            );
    });

    it('give the publishing token to no job in CI', () => {
        // Called from a release, every job in CI runs as the release, so any of them holding the
        // token could publish to npm as the release does.
        const ci = (workflows.get('.github/workflows/ci.yml') ?? '')
            .replace(/\r\n/g, '\n')
            .replace(/^[ \t]*#.*\n/gm, '')
            .replace(/[ \t]+#[ \t].*$/gm, '');
        expect(ci).not.toMatch(/id-token:\s*write|write-all/);
    });

    it('name no secret in any workflow', () => {
        const naming = [...workflows]
            .filter(([, text]) => /\bsecrets\b(?!\.GITHUB_TOKEN\b)/.test(text))
            .map(([path]) => path);
        expect(naming).toEqual([]);
    });

    it('run every job on a named image, with a name and a time limit of its own', () => {
        const unready = [...workflows].flatMap(([path, text]) =>
            jobsOf(text)
                // A job that calls another workflow takes the image and the time limits of the
                // jobs in it.
                .filter(({ body }) => !/^ {8}uses:/m.test(body))
                .filter(
                    ({ body }) =>
                        !/^ {8}name: \S/m.test(body) ||
                        !/^ {8}timeout-minutes: \d+\s*$/m.test(body) ||
                        !/^ {8}runs-on: ubuntu-26\.04\s*$/m.test(body)
                )
                .map(({ id }) => `${path} ${id}`)
        );
        expect([...workflows.keys()].length).toBeGreaterThan(0);
        expect(unready).toEqual([]);
    });

    it("read a workflow's jobs by their ids, each with its own lines", () => {
        const jobs = jobsOf(
            [
                'on: push',
                'jobs:',
                '    build:',
                '        name: Build',
                '        runs-on: ubuntu-26.04',
                '        timeout-minutes: 5',
                '    checks:',
                '        uses: ./.github/workflows/ci.yml',
                '    Lint_All:',
                '        runs-on: ubuntu-26.04 # a comment after the value',
            ].join('\n')
        );
        expect(jobs.map(({ id }) => id)).toEqual(['build', 'checks', 'Lint_All']);
        expect(jobs[2]?.body).toMatch(/^ {8}runs-on: ubuntu-26\.04\s*$/m);
        expect(jobs[0]?.body).toContain('timeout-minutes: 5');
        expect(jobs[1]?.body).not.toContain('runs-on');
    });
});

describe('the release workflow', () => {
    const text = workflows.get('.github/workflows/release.yml') ?? '';
    const jobs = jobsOf(text);
    const job = (id: string) => jobs.find((found) => found.id === id)?.body ?? '';

    it('grants only read access to the repository by default', () => {
        expect(text).toMatch(/^permissions:\n {4}contents: read\n/m);
    });

    it('runs one release at a time for a tag, never canceling one under way', () => {
        expect(text).toMatch(
            /^concurrency:\n {4}group: release-\$\{\{ github\.ref \}\}\n {4}cancel-in-progress: false\n/m
        );
    });

    it('releases only a commit on main', () => {
        expect(job('agree')).toMatch(
            /^ {18}if ! git merge-base --is-ancestor "\$GITHUB_SHA" origin\/main; then\n {22}echo "::error::the tagged commit is not on main"\n {22}exit 1\n/m
        );
    });

    it('holds the npm environment and its publishing token in the publish job alone', () => {
        expect(
            jobs.filter(({ body }) => /^ {8}environment: npm$/m.test(body)).map(({ id }) => id)
        ).toEqual(['publish']);
        expect(job('publish')).toMatch(
            /^ {8}permissions:\n {12}contents: read\n {12}id-token: write\n/m
        );
    });

    it('stages with provenance, under next for a version with a hyphen and latest otherwise', () => {
        const publish = job('publish');
        expect(publish).toMatch(
            /^ {18}tag=latest\n {18}\[ "\$PRERELEASE" = "true" \] && tag=next\n {18}npm stage publish "\$tarball" --provenance --access public --tag "\$tag"$/m
        );
        expect(job('agree')).toMatch(
            /^ {22}\*-\*\) echo "prerelease=true" >> "\$GITHUB_OUTPUT" ;;$/m
        );
    });

    it('never marks a package Latest by hand, so each release takes the default', () => {
        expect(text).not.toMatch(/--latest/);
    });
});
