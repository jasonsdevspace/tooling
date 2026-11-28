/**
 * What a `.npmrc` holds wrong: each line that sets one of the settings the check holds to another
 * value than it needs, and, for a package root's own file, each of those settings it leaves out.
 *
 * @param {string} path
 * @param {string} text
 * @param {boolean} packageRoot
 * @returns {string[]}
 */
export function npmrcProblems(path: string, text: string, packageRoot: boolean): string[];
/**
 * The folders that are package roots, from the package.json files a repository holds, each by its
 * folder: the repository's root, and each folder with a package.json of its own that no package
 * above it lists as a workspace, since a workspace shares its root's `.npmrc`. As npm reads the
 * globs, a brace list is expanded and a `!` entry leaves out what the others matched, so a folder it
 * leaves out is a package root of its own.
 *
 * @param {ReadonlyMap<string, string>} manifests
 * @returns {string[]}
 */
export function packageRootsOf(manifests: ReadonlyMap<string, string>): string[];
/**
 * Each RUN of a Dockerfile, ONBUILD RUN among them, that comes before its stage holds npm's three
 * settings, whatever it runs, since a script it calls may run npm: install scripts turned off, and
 * git and URL dependencies stopped, each set with ENV, or the `.npmrc` that holds all three copied
 * into the folder the RUN runs in. An image build often copies only a `package.json` and its
 * lockfile before installing, so the repository's `.npmrc` counts only where the stage copies it.
 * ARG does not count, since a build
 * argument can be set otherwise when the image is built. A FROM starts a stage with nothing set,
 * unless it builds on an earlier stage, whose settings and files it inherits.
 *
 * @param {string} path
 * @param {string} text
 * @returns {string[]}
 */
export function dockerfileProblems(path: string, text: string): string[];
/**
 * Whether a path names a Dockerfile: `Dockerfile`, `Dockerfile.` followed by a name, or a name
 * ending in `.Dockerfile`. The prose check holds the same rule, and a test holds the two alike.
 *
 * @param {string} path
 * @returns {boolean}
 */
export function isDockerfile(path: string): boolean;
/**
 * Each line of a file that lets npm do what the settings stop: one that sets install scripts on, or
 * git or URL dependencies allowed, by a flag or an `npm_config_` setting, one that writes a setting
 * to the project's `.npmrc` with npm's config command, an install outside the project without the
 * flags that hold its settings, and a run of npx, or npm's exec, create or init command, that may
 * fetch a package to run it, whether a command runs it or code calls it. Each line is read as the
 * shell reads it, with a continued or folded line joined whole and a `cd` moving the folder the
 * commands after it run in.
 *
 * @param {string} path
 * @param {string} text
 * @returns {string[]}
 */
export function scriptsOnProblems(path: string, text: string): string[];
/**
 * What is wrong with the npm that runs the check, given its version: older than the first that
 * reads `allow-git` and `allow-remote`, a prerelease of it included, so it would pass over both
 * settings without a word. The floor is held here rather than by `engines.npm`, since Dependabot's
 * npm updater reads that field and may refuse to run on an older npm.
 *
 * @param {string} version
 * @returns {string[]}
 */
export function npmFloorProblems(version: string): string[];
/**
 * What a stage has set before a RUN: install scripts off, git and URL dependencies each stopped,
 * the folder it runs in, and the folder a `.npmrc` that holds all three was copied into, if any.
 */
export type Held = {
    scripts: boolean;
    git: boolean;
    remote: boolean;
    workdir: string;
    npmrc: string | undefined;
};
/**
 * A folder by its names from the workspace, or from the repository's root outside a workflow, or
 * null for one outside it or one the check cannot place.
 */
export type Folder = readonly string[] | null;
/**
 * Where a line runs from a checkout's point of view: before any checkout of the repository, so its
 * workspace holds nothing from it, the folder the repository was checked out in, null where the
 * check cannot place it, and the folders other repositories were checked out in.
 */
export type Checkout = {
    bare: boolean;
    root: Folder;
    foreign: readonly (readonly string[])[];
};
/**
 * Where the commands of a run are: the folder they run in, the folder before each `pushd` not yet
 * undone, the folder before each subshell still open, and the line's checkout.
 */
export type Place = {
    at: Folder;
    pushed: Folder[];
    subshells: Folder[];
    checkout: Checkout;
};
/**
 * A line as the shell would read it: the text it runs, the line it starts on, the run it belongs
 * to, whose lines share the folder a `cd` moves into, the folder that run starts in, whether it is
 * text a heredoc gives rather than a command, and where it runs from a checkout's point of view.
 */
export type Read = {
    text: string;
    line: number;
    run: number;
    start: Folder;
    here: boolean;
    checkout: Checkout;
};
