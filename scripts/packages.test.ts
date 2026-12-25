import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { published } from './published';

/*
 * What each package promises whoever installs it: no script run on install, nothing brought in
 * beside a package that runs alone, and declarations that carry no lint directive.
 */

/** What the lockfile records for one installed package. */
type LockEntry = {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    hasInstallScript?: boolean;
};

/** The peers a package needs installed beside it, the optional ones left out. */
const requiredPeers = (entry: LockEntry | undefined) =>
    Object.keys(entry?.peerDependencies ?? {}).filter(
        (name) => entry?.peerDependenciesMeta?.[name]?.optional !== true
    );

/**
 * Every lockfile path installed for `names` as `from` resolves them, and for what those depend
 * on in turn, required peers included, found as Node finds a package: in the folder's own
 * node_modules, then each one above.
 */
const reachableFrom = (from: string, names: string[], packages: Record<string, LockEntry>) => {
    const seen = new Set<string>();
    const visit = (folder: string, name: string) => {
        let at = folder;
        for (;;) {
            const path = at === '' ? `node_modules/${name}` : `${at}/node_modules/${name}`;
            if (path in packages) {
                if (seen.has(path)) return;
                seen.add(path);
                const entry = packages[path];
                for (const next of [
                    ...Object.keys({ ...entry?.dependencies, ...entry?.optionalDependencies }),
                    ...requiredPeers(entry),
                ])
                    visit(path, next);
                return;
            }
            if (at === '') return;
            const cut = at.lastIndexOf('/node_modules/');
            at = cut === -1 ? '' : at.slice(0, cut);
        }
    };
    for (const name of names) visit(from, name);
    return [...seen];
};

describe('the packages', () => {
    it('are found, so each rule here has something to hold', () => {
        expect(published.map(({ name }) => name)).toEqual(
            expect.arrayContaining(['config', 'prose-check', 'repo-check'])
        );
    });

    // The prose check and the repo check run unpacked with no install, the prose check from the
    // tarball a repository's message workflow downloads, so each has to work alone, and a new
    // package is held to the same until it is named here. The config package is installed as a
    // development dependency and brings the lint plugins its presets name.
    const UNPACKED = published.filter(({ name }) => name !== 'config');

    it('publish the packages that run unpacked with no dependency, so installing one brings in nothing else', () => {
        const fields = [
            'dependencies',
            'optionalDependencies',
            'peerDependencies',
            'bundleDependencies',
        ];
        const declared = UNPACKED.flatMap(({ name, manifest }) =>
            fields.filter((field) => field in manifest).map((field) => `${name} ${field}`)
        );
        expect(declared).toEqual([]);
    });

    it('install the config with its plugins by caret ranges, none of which runs an install script at the version this repository locks', () => {
        const manifest: unknown = JSON.parse(
            readFileSync(new URL('../packages/config/package.json', import.meta.url), 'utf8')
        );
        const deps: Record<string, string> =
            typeof manifest === 'object' && manifest !== null && 'dependencies' in manifest
                ? (manifest.dependencies as Record<string, string>)
                : {};
        expect(Object.keys(deps).length).toBeGreaterThan(0);
        expect(
            Object.entries(deps)
                .filter(([, version]) => !/^\^\d+\.\d+\.\d+$/.test(version))
                .map(([name]) => name)
        ).toEqual([]);
        const lock = JSON.parse(
            readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')
        ) as { packages: Record<string, LockEntry> };
        expect(
            Object.keys(lock.packages).filter((path) =>
                /node_modules\/eslint-plugin-(?:import-x|sonarjs)$/.test(path)
            )
        ).toEqual([]);
        const config = lock.packages['packages/config'];
        const scripted = reachableFrom(
            'packages/config',
            [...Object.keys(deps), ...requiredPeers(config)],
            lock.packages
        ).filter((path) => lock.packages[path]?.hasInstallScript === true);
        expect(scripted).toEqual([]);
    });

    // The lint leaves the declarations out, since they are written from the JSDoc, so this holds
    // them to carrying no lint directive at all, which tsc could otherwise copy from a comment.
    it('write declarations that hold no lint directive', () => {
        const found = published.flatMap(({ name }) => {
            const folder = new URL(`../packages/${name}/types/`, import.meta.url);
            if (!existsSync(folder)) return [];
            return readdirSync(folder)
                .filter((file) =>
                    /eslint-(?:disable|enable)/.test(readFileSync(new URL(file, folder), 'utf8'))
                )
                .map((file) => `${name}/types/${file}`);
        });
        expect(found).toEqual([]);
    });

    it('publish packages that run no script of their own when they are installed', () => {
        for (const { name, manifest } of published)
            expect(
                Object.keys(manifest.scripts ?? {}).filter((script) =>
                    /^(?:pre|post)?install$/.test(script)
                ),
                name
            ).toEqual([]);
    });
});
