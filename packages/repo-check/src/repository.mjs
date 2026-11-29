/**
 * The repo check over a whole repository: its package roots and its `.npmrc` files.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { npmrcProblems, packageRootsOf } from './rules.mjs';

/**
 * The top of the git repository a folder sits in.
 *
 * @param {string} folder
 * @returns {string}
 */
export function repositoryRoot(folder) {
    try {
        return execFileSync('git', ['rev-parse', '--show-toplevel'], {
            cwd: folder,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    } catch {
        throw new Error(`${folder} is not inside a git repository`);
    }
}

/**
 * Every file of the repository at `root` by path from its top, from the files git tracks and the
 * new ones it would add, leaving out a listed folder such as a submodule.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function listedFiles(root) {
    return [
        ...new Set(
            execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
                cwd: root,
                encoding: 'utf8',
                maxBuffer: 64 * 1024 * 1024,
            }).split('\0')
        ),
    ].filter(
        (path) => path !== '' && statSync(join(root, path), { throwIfNoEntry: false })?.isFile()
    );
}

/**
 * Every place in the repository at `root` that lets npm run install scripts or fetch git and URL
 * dependencies: a package root with no `.npmrc` or one that leaves a setting out, and a `.npmrc`
 * that sets one otherwise, each as `path:line  what is wrong`, from the files git tracks and the
 * new ones it would add.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function installProblems(root) {
    const listed = listedFiles(root);
    const read = (/** @type {string} */ path) => readFileSync(join(root, path), 'utf8');
    const manifests = new Map(
        listed
            .filter((path) => path === 'package.json' || path.endsWith('/package.json'))
            .map((path) => [path, read(path)])
    );
    const npmrcs = new Set(listed.filter((path) => path === '.npmrc' || path.endsWith('/.npmrc')));
    const roots = new Set(
        packageRootsOf(manifests).map((folder) => (folder === '' ? '.npmrc' : `${folder}/.npmrc`))
    );
    return [
        ...[...roots]
            .filter((path) => !npmrcs.has(path))
            .map(
                (path) =>
                    `${path}  is missing, and each package root holds one with the three settings`
            ),
        ...[...npmrcs].flatMap((path) => npmrcProblems(path, read(path), roots.has(path))),
    ];
}
