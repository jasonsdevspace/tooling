// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as exported from './index.mjs';

/** The command, as a repository that installs the package runs it. */
const COMMAND = fileURLToPath(new URL('../bin/check-installs.mjs', import.meta.url));

/**
 * The environment with every `GIT_` variable dropped and git's global and system config shut off,
 * so a throwaway repository is not pointed at a real one by a hook's variables, and outside GitHub
 * Actions unless a test says otherwise.
 */
const isolated = (): NodeJS.ProcessEnv => ({
    ...Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !/^(?:GIT_|GITHUB_ACTIONS$)/.test(name))
    ),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
});

/** The setting each package root's `.npmrc` holds. */
const OFF = 'ignore-scripts=true\nallow-git=none\nallow-remote=none\n';

/**
 * Runs the command in a throwaway repository holding a package.json at its root, a `.npmrc` that
 * turns install scripts off beside it unless `null` replaces it, and the files given.
 */
const runIn = (
    files: Record<string, string | null>,
    {
        args = [],
        git = true,
        npm = '11.14.0',
        agent,
        actions = false,
    }: {
        args?: string[];
        git?: boolean;
        npm?: string;
        agent?: string;
        actions?: boolean;
    } = {}
) => {
    const root = mkdtempSync(join(tmpdir(), 'repo-check-'));
    // A stand-in npm first on the path, which prints the version given, so a test does not hang on
    // the npm of the machine it runs on. The user agent npm sets for the scripts it runs is left
    // out unless a test gives one, since the command reads it first.
    const env = isolated();
    delete env['npm_config_user_agent'];
    if (actions) env['GITHUB_ACTIONS'] = 'true';
    if (agent !== undefined) env['npm_config_user_agent'] = agent;
    const bin = mkdtempSync(join(tmpdir(), 'repo-check-npm-'));
    writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho ${npm}\n`, { mode: 0o755 });
    env['PATH'] = `${bin}:${env['PATH'] ?? ''}`;
    const options = { cwd: root, env, timeout: 10_000 };
    try {
        if (git) execFileSync('git', ['init', '--quiet'], options);
        const written: Record<string, string | null> = {
            'package.json': '{}\n',
            '.npmrc': OFF,
            ...files,
        };
        for (const [path, text] of Object.entries(written)) {
            if (text === null) continue;
            mkdirSync(dirname(join(root, path)), { recursive: true });
            writeFileSync(join(root, path), text);
        }
        const { status, stdout, stderr } = spawnSync(process.execPath, [COMMAND, ...args], {
            ...options,
            encoding: 'utf8',
        });
        return { status, stdout, stderr };
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
};

describe('check-installs', () => {
    it('passes a repository whose package root turns install scripts off', () => {
        const { status, stdout } = runIn({});
        expect(status).toBe(0);
        expect(stdout).toContain('Install check passed');
        expect(
            runIn({ '.npmrc': `; settings\nignore-scripts = true\n${OFF.slice(20)}` }).status
        ).toBe(0);
    });

    it('marks its reason as an error in GitHub Actions', () => {
        expect(runIn({ '.npmrc': null }, { actions: true }).stdout).toMatch(
            /^::error::Install check failed: \.npmrc {2}is missing[^\n]*\n$/
        );
        expect(runIn({}, { actions: true, args: ['.'] }).stdout).toMatch(
            /^::error::check-installs could not run: check-installs takes no arguments[^\n]*\n$/
        );
    });

    it('refuses a package root with no .npmrc, or one that leaves the setting out', () => {
        const missing = runIn({ '.npmrc': null });
        expect(missing.status).toBe(1);
        expect(missing.stderr).toMatch(/^\.npmrc {2}/m);
        const unset = runIn({ '.npmrc': 'fund=false\n' });
        expect(unset.status).toBe(1);
        expect(unset.stderr).toMatch(/^\.npmrc {2}/m);
    });

    it('refuses ignore-scripts=false in any .npmrc, naming its line', () => {
        const turned = runIn({ '.npmrc': 'ignore-scripts=true\nignore-scripts=false\n' });
        expect(turned.status).toBe(1);
        expect(turned.stderr).toContain('.npmrc:2');
        const elsewhere = runIn({ 'docs/.npmrc': 'ignore-scripts=false\n' });
        expect(elsewhere.status).toBe(1);
        expect(elsewhere.stderr).toContain('docs/.npmrc:1');
    });

    it('refuses a nested package root that is no workspace and has no .npmrc of its own', () => {
        const { status, stderr } = runIn({ 'demo/package.json': '{}\n' });
        expect(status).toBe(1);
        expect(stderr).toMatch(/^demo\/\.npmrc {2}/m);
        expect(runIn({ 'demo/package.json': '{}\n', 'demo/.npmrc': OFF }).status).toBe(0);
    });

    it("passes a workspace without a .npmrc, since it shares its root's", () => {
        expect(
            runIn({
                'package.json': '{ "workspaces": ["packages/*"] }\n',
                'packages/a/package.json': '{}\n',
            }).status
        ).toBe(0);
        expect(
            runIn({
                'package.json': '{ "workspaces": { "packages": ["apps/**"] } }\n',
                'apps/web/site/package.json': '{}\n',
            }).status
        ).toBe(0);
    });

    it('refuses an npm older than the first that reads allow-git and allow-remote', () => {
        const old = runIn({}, { npm: '11.13.0' });
        expect(old.status).toBe(1);
        expect(old.stderr).toContain('npm 11.13.0 is older than 11.14.0');
        expect(runIn({}, { npm: '11.14.0' }).status).toBe(0);
        expect(runIn({}, { npm: '12.0.0' }).status).toBe(0);
    });

    it('reads the version of the npm that runs it from the user agent npm sets, before the path', () => {
        const old = runIn({}, { agent: 'npm/11.13.0 node/v24.22.2 darwin arm64 workspaces/false' });
        expect(old.status).toBe(1);
        expect(old.stderr).toContain('npm 11.13.0 is older');
        expect(
            runIn({}, { npm: '11.13.0', agent: 'npm/11.19.1 node/v24.22.2 linux x64' }).status
        ).toBe(0);
    });

    it('exits 2 with how to run it when given an argument or run outside git', () => {
        const given = runIn({}, { args: ['.npmrc'] });
        expect(given.status).toBe(2);
        expect(given.stderr).toContain('check-installs takes no arguments');
        const outside = runIn({}, { git: false });
        expect(outside.status).toBe(2);
        expect(outside.stderr).toContain('not inside a git repository');
    });
});

describe('the package', () => {
    it('exports every rule the command is built from', () => {
        expect(Object.keys(exported).sort()).toEqual([
            'installProblems',
            'nodeFiles',
            'nodeMismatches',
            'npmFloorProblems',
            'npmrcProblems',
            'packageRootsOf',
            'repositoryRoot',
        ]);
    });
});
