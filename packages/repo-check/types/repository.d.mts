/**
 * The top of the git repository a folder sits in.
 *
 * @param {string} folder
 * @returns {string}
 */
export function repositoryRoot(folder: string): string;
/**
 * Every file of the repository at `root` by path from its top, from the files git tracks and the
 * new ones it would add, leaving out a listed folder such as a submodule.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function listedFiles(root: string): string[];
/**
 * Every place in the repository at `root` that lets npm run install scripts or fetch git and URL
 * dependencies: a package root whose `.npmrc` leaves a setting out, a `.npmrc` that sets one
 * otherwise, a Dockerfile stage that runs a command before turning install scripts off, and a line
 * of any other text file but a doc or a test that turns them back on, each as `path:line  what is wrong`, from the files git tracks
 * and the new ones it would add.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function installProblems(root: string): string[];
export { isDockerfile };
import { isDockerfile } from './rules.mjs';
