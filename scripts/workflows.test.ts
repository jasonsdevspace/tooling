// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { floorOf } from './floor.mjs';
import { published } from './published';
import { repositoryFiles } from './repository.mjs';
import { jobsOf, stepsOf } from './workflow-text';

/*
 * What the workflows promise that only reading them can hold: every job on a named image with a
 * time limit, and a release that publishes each package from its own tag, artifact and checksum,
 * from a job that holds the publishing token and does nothing else.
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
        for (const path of ['release', 'ci', 'message', 'pr-message'])
            expect(workflows.get(`.github/workflows/${path}.yml`), path).toMatch(
                /uses: actions\/checkout@/
            );
        expect(keeping).toEqual([]);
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
        // One branch for each package, in any order, and nothing for a tag that names none.
        const sum = /^ {12}SHA256: \$\{\{ (.*) \}\}$/m.exec(publish)?.[1]?.split(' || ') ?? [];
        expect(sum.at(-1)).toBe("''");
        expect(sum.slice(0, -1).sort()).toEqual(
            PACKAGES.map(
                (name) =>
                    `needs.agree.outputs.package == '${name}' && needs.checks.outputs.${name}-sha256`
            ).sort()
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

    it("run each oldest Node job on its package's floor, with the fetch settings exactly where its npm reads them", () => {
        const ci = workflows.get('.github/workflows/ci.yml') ?? '';
        const jobs = jobsOf(ci);
        for (const { name, manifest } of published) {
            const floor = floorOf(manifest.engines?.node ?? '');
            expect(floor, name).toBeDefined();
            const body = jobs.find(({ id }) => id === `${name}-floor`)?.body ?? '';
            expect(body, name).not.toBe('');
            // The Node read from the package's own range, never the project's.
            expect(body, name).toMatch(new RegExp(`^ {18}node-version-file: ${name}-floor$`, 'm'));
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

    const ciJob = (id: string) => {
        const body = jobsOf(workflows.get('.github/workflows/ci.yml') ?? '').find(
            (job) => job.id === id
        )?.body;
        expect(body, id).toBeDefined();
        return body ?? '';
    };

    it("hand the release each package's checksum only once its own oldest Node job passed", () => {
        const ci = workflows.get('.github/workflows/ci.yml') ?? '';
        for (const name of PACKAGES) {
            const value = `value: \${{ jobs.${name}-floor.result == 'success' && jobs.pack.outputs.${name}-sha256 || '' }}\n`;
            const output = ci.split(`\n            ${name}-sha256:\n`)[1]?.split(/^ {0,12}\S/m)[0];
            expect(output ?? '', name).toContain(value);
            expect(ciJob('pack'), name).toContain(
                `\n            ${name}-sha256: \${{ steps.pack.outputs.${name}-sha256 }}\n`
            );
        }
        // Publishing waits for all of CI, with no condition that could let it go on without it.
        expect(releaseJob('publish')).toMatch(/^ {8}needs: \[agree, checks\]$/m);
        expect(releaseJob('publish')).not.toMatch(/^ {8}if:/m);
    });

    it("pack every package in a job that runs no dependency's code", () => {
        const body = ciJob('pack');
        const uses = [...body.matchAll(/\buses: ([^@\s]+)/g)].map(([, action]) => action);
        expect([...new Set(uses)]).toEqual([
            'actions/checkout',
            'actions/setup-node',
            'actions/upload-artifact',
        ]);
        const runs = [...body.matchAll(/^\s+(?:- )?run:(.*)$/gm)].map(([, run]) => run?.trim());
        expect(runs).toEqual(['scripts/pack-packages.sh']);
        expect(body).not.toMatch(/\bcache:/);
        // The script runs in the job too, so it may name npm once, to pack, and nothing else that
        // installs a dependency or runs one.
        const script = [
            ...repositoryFiles(
                import.meta.url,
                (path) => path === 'scripts/pack-packages.sh'
            ).values(),
        ]
            .join('')
            .replace(/^\s*#.*$/gm, '');
        expect(script).toContain('npm pack --ignore-scripts --workspace ');
        expect(script.match(/\b(?:npm|npx|node|node_modules|yarn|pnpm|corepack)\b/g)).toEqual([
            'npm',
        ]);
    });

    it('fail each oldest Node job where packing failed, and check its tarball before any install', () => {
        for (const name of PACKAGES) {
            const body = ciJob(`${name}-floor`);
            // A skipped job counts as a passed check, so these run after a failed packing job.
            expect(body, name).toMatch(/^ {8}needs: pack$/m);
            expect(body, name).toMatch(/^ {8}if: \$\{\{ always\(\) \}\}$/m);
            const steps = stepsOf(body);
            const check = steps.findIndex(({ text }) =>
                text.includes(`run: scripts/check-packed.sh ${name}\n`)
            );
            const before = steps.slice(0, check).map(({ text }) => text);
            expect(before, name).toEqual([
                expect.stringContaining('uses: actions/checkout@'),
                expect.stringContaining(`name: ${name}-package\n`),
            ]);
            const text = steps[check]?.text ?? '';
            expect(text, name).not.toMatch(/^\s+(?:if|continue-on-error):/m);
            expect(text, name).toContain('PACKED: ${{ needs.pack.result }}\n');
            expect(text, name).toContain(`SHA256: \${{ needs.pack.outputs.${name}-sha256 }}\n`);
            // A failed step let through would leave the job passing with nothing proven.
            expect(body, name).not.toMatch(/continue-on-error/);
            // The manifest check and the install both read the tarball that was checked.
            const given = [...body.matchAll(/^\s+TARBALL: (.*)$/gm)].map(([, value]) => value);
            const checked = '${{ steps.packed.outputs.tarball }}';
            expect(given, name).toEqual([checked, checked]);
            expect(body, name).not.toMatch(/\.tgz/);
            expect(body, name).toMatch(/^\s+run: npx --no-install publint "\$TARBALL"$/m);
            expect(body, name).toMatch(/--save-dev "\$TARBALL"/);
        }
    });

    it('give the publishing token to no job in CI', () => {
        // Called from a release, every job in CI runs as the release, so any of them holding the
        // token could publish to npm as the release does.
        const ci = (workflows.get('.github/workflows/ci.yml') ?? '')
            .replace(/\r\n/g, '\n')
            .replace(/^[ \t]*#.*\n/gm, '')
            .replace(/[ \t]+#[ \t].*$/gm, '');
        expect(ci).not.toMatch(/id-token['"]?:\s*['"]?write|write-all/);
    });

    it('name no secret in any workflow', () => {
        const naming = [...workflows]
            .filter(([, text]) => /\bsecrets\b(?!\.GITHUB_TOKEN\b)/.test(text))
            .map(([path]) => path);
        expect(naming).toEqual([]);
    });

    it('run every job on a numbered image, with a name and a time limit of its own', () => {
        // The shared message check alone runs on the smallest machine, whose image has no number.
        const imageOf = (path: string, id: string) =>
            path === '.github/workflows/pr-message.yml' && id === 'check'
                ? 'ubuntu-slim'
                : 'ubuntu-26.04';
        const unready = [...workflows].flatMap(([path, text]) =>
            jobsOf(text)
                // A job that calls another workflow takes the image and the time limits of the
                // jobs in it.
                .filter(({ body }) => !/^ {8}uses:/m.test(body))
                .filter(
                    ({ id, body }) =>
                        !/^ {8}name: \S/m.test(body) ||
                        !/^ {8}timeout-minutes: \d+\s*$/m.test(body) ||
                        /^ {8}runs-on: (\S+)\s*$/m.exec(body)?.[1] !== imageOf(path, id)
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
        // The lines above the jobs give their permissions to every job that sets none.
        const token = /id-token['"]?:\s*['"]?write|write-all/;
        expect(jobs.filter(({ body }) => token.test(body)).map(({ id }) => id)).toEqual([
            'publish',
        ]);
        expect(text.slice(0, text.search(/^jobs:/m))).not.toMatch(token);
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
