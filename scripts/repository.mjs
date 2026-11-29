/**
 * The files a repository test reads.
 *
 * A test reads the repository its own file sits in, from the top, wherever
 * it is started. It reads tracked files and new ones not yet added, and skips
 * whatever the repository ignores.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The repository's files a test reads, by path from its top, with their text.
 * Only the paths `wanted` keeps are opened, and a listed folder, such as a
 * submodule, is passed over.
 *
 * @param {string} scriptUrl the test's `import.meta.url`
 * @param {(path: string) => boolean} wanted
 * @returns {Map<string, string>}
 */
export const repositoryFiles = (scriptUrl, wanted) => {
    const here = dirname(fileURLToPath(scriptUrl));
    process.chdir(
        execFileSync('git', ['rev-parse', '--show-toplevel'], {
            cwd: here,
            encoding: 'utf8',
        }).trim()
    );
    const listed = execFileSync(
        'git',
        ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
        {
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
        }
    ).split('\0');
    const paths = [...new Set(listed)].filter(
        (path) =>
            path !== '' &&
            wanted(path) &&
            statSync(path, { throwIfNoEntry: false })?.isFile() === true
    );
    return new Map(paths.map((path) => [path, readFileSync(path, 'utf8')]));
};
