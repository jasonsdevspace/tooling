// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { npmFloorProblems, npmrcProblems, packageRootsOf } from './rules.mjs';

describe('a .npmrc', () => {
    const FETCH = 'allow-git=none\nallow-remote=none\n';
    const problems = (text: string) => npmrcProblems('.npmrc', text, true);

    it('reads a value as npm reads an ini file: inline comments left out, quotes taken off', () => {
        expect(problems(`ignore-scripts=true ; scripts stay off\n${FETCH}`)).toEqual([]);
        expect(problems(`ignore-scripts = true # off\n${FETCH}`)).toEqual([]);
        expect(problems(`ignore-scripts="true"\n${FETCH}`)).toEqual([]);
        expect(npmrcProblems('docs/.npmrc', 'ignore-scripts=false ; on\n', false)).toEqual([
            'docs/.npmrc:1  ignore-scripts=false turns install scripts back on',
        ]);
    });

    it('reads a bare key as true', () => {
        expect(problems(`ignore-scripts\n${FETCH}`)).toEqual([]);
    });

    it('says what a package root lacks when it leaves the setting out', () => {
        expect(problems(`fund=false\n${FETCH}`)).toEqual([
            ".npmrc  a package root's .npmrc sets ignore-scripts=true, and this one does not",
        ]);
    });

    it('needs a package root to keep npm from fetching git and URL dependencies', () => {
        expect(problems('ignore-scripts=true\n')).toEqual([
            ".npmrc  a package root's .npmrc sets allow-git=none, and this one does not",
            ".npmrc  a package root's .npmrc sets allow-remote=none, and this one does not",
        ]);
        expect(npmrcProblems('docs/.npmrc', 'allow-git=all\nallow-remote=root\n', false)).toEqual([
            'docs/.npmrc:1  allow-git=all lets npm fetch dependencies from git',
            'docs/.npmrc:2  allow-remote=root lets npm fetch dependencies from URLs',
        ]);
    });
});

describe('the package roots', () => {
    const roots = (files: Record<string, string>) => packageRootsOf(new Map(Object.entries(files)));

    it('leaves out a folder a workspace glob negates, as npm does, so it is its own root', () => {
        expect(
            roots({
                'package.json': '{ "workspaces": ["packages/*", "!packages/legacy"] }',
                'packages/a/package.json': '{}',
                'packages/legacy/package.json': '{}',
            })
        ).toEqual(['', 'packages/legacy']);
    });

    it('expands a brace list in a workspace glob', () => {
        expect(
            roots({
                'package.json': '{ "workspaces": ["{apps,libs}/*"] }',
                'apps/web/package.json': '{}',
                'libs/ui/package.json': '{}',
                'tools/x/package.json': '{}',
            })
        ).toEqual(['', 'tools/x']);
    });
});

describe('a .npmrc, read as npm reads it', () => {
    it('unquotes a key before reading it', () => {
        expect(npmrcProblems('docs/.npmrc', '"ignore-scripts"=false\n', false)).toEqual([
            'docs/.npmrc:1  ignore-scripts=false turns install scripts back on',
        ]);
        expect(npmrcProblems('docs/.npmrc', "'allow-git'=all\n", false)).toHaveLength(1);
    });
});

describe('nested workspaces', () => {
    const roots = (files: Record<string, string>) => packageRootsOf(new Map(Object.entries(files)));

    it('makes a workspace that declares workspaces of its own a package root for its children', () => {
        expect(
            roots({
                'package.json': '{ "workspaces": ["packages/*"] }',
                'packages/a/package.json': '{ "workspaces": ["sub/*"] }',
                'packages/a/sub/x/package.json': '{}',
                'packages/b/package.json': '{}',
            })
        ).toEqual(['', 'packages/a']);
        expect(
            roots({
                'package.json': '{ "workspaces": ["packages/**"] }',
                'packages/a/package.json': '{ "workspaces": ["sub/*"] }',
                'packages/a/sub/x/package.json': '{}',
            })
        ).toEqual(['', 'packages/a']);
    });
});

describe('the npm floor', () => {
    it('refuses an npm older than the first that reads allow-git and allow-remote', () => {
        expect(npmFloorProblems('11.13.9')).toHaveLength(1);
        expect(npmFloorProblems('10.9.2\n')).toHaveLength(1);
        expect(npmFloorProblems('11.14.0')).toEqual([]);
        expect(npmFloorProblems('11.14.0-pre.0')).toHaveLength(1);
        expect(npmFloorProblems('11.14.1-pre.0')).toEqual([]);

        expect(npmFloorProblems('11.19.1-pre.0+build.5')).toEqual([]);
        expect(npmFloorProblems('12.0.0')).toEqual([]);
    });
});
