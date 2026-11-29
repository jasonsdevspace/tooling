/**
 * The rules the repo check holds: every package root turns npm's install scripts off in its
 * `.npmrc` and keeps it from fetching git and URL dependencies, and no `.npmrc` sets any of those
 * settings otherwise. npm honors its own settings for every install however it is written, so how
 * an install is written need not be read.
 */

/**
 * A value as npm's ini reader takes it: quotes taken off a quoted value, and otherwise everything
 * from an unescaped `;` or `#` on left out as a comment.
 *
 * @param {string} written
 */
const iniValue = (written) => {
    const quoted = /^(["'])(.*)\1$/.exec(written.trim());
    if (quoted) return quoted[2] ?? '';
    let value = '';
    for (let at = 0; at < written.length; at += 1) {
        const char = written[at] ?? '';
        if (char === '\\' && at + 1 < written.length) {
            value += written[at + 1] ?? '';
            at += 1;
        } else if (char === ';' || char === '#') break;
        else value += char;
    }
    return value.trim();
};

/**
 * Every line at the top level of an ini file, before any `[section]`, that sets a key, each with
 * the value it gives and its line number. A key written alone is true, as npm reads it.
 *
 * @param {string} text
 * @param {string} key
 * @returns {{ value: string, line: number }[]}
 */
const settingsOf = (text, key) => {
    /** @type {{ value: string, line: number }[]} */
    const settings = [];
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    for (const [index, line] of lines.entries()) {
        if (/^\s*\[/.test(line)) break;
        const found = /^\s*([^=;#\s][^=]*?)\s*(?:=(.*))?$/.exec(line);
        if (!found || iniValue(found[1] ?? '') !== key) continue;
        settings.push({
            value: found[2] === undefined ? 'true' : iniValue(found[2]),
            line: index + 1,
        });
    }
    return settings;
};

/** The settings a package root's `.npmrc` holds, each with the value it needs and what any other does. */
const REQUIRED = [
    { key: 'ignore-scripts', value: 'true', wrong: 'turns install scripts back on' },
    { key: 'allow-git', value: 'none', wrong: 'lets npm fetch dependencies from git' },
    { key: 'allow-remote', value: 'none', wrong: 'lets npm fetch dependencies from URLs' },
];

/**
 * What a `.npmrc` holds wrong: each line that sets one of the settings the check holds to another
 * value than it needs, and, for a package root's own file, each of those settings it leaves out.
 *
 * @param {string} path
 * @param {string} text
 * @param {boolean} packageRoot
 * @returns {string[]}
 */
export function npmrcProblems(path, text, packageRoot) {
    return REQUIRED.flatMap(({ key, value: needed, wrong }) => {
        const settings = settingsOf(text, key);
        const problems = settings
            .filter(({ value }) => value !== needed)
            .map(({ value, line }) => `${path}:${line}  ${key}=${value} ${wrong}`);
        if (packageRoot && !settings.some(({ value }) => value === needed))
            problems.unshift(
                `${path}  a package root's .npmrc sets ${key}=${needed}, and this one does not`
            );
        return problems;
    });
}

/**
 * A glob with each brace list expanded, `{a,b}/*` as `a/*` and `b/*`.
 *
 * @param {string} glob
 * @returns {string[]}
 */
const expanded = (glob) => {
    const found = /\{([^{}]*)\}/.exec(glob);
    if (!found) return [glob];
    const [whole, list = ''] = found;
    return list
        .split(',')
        .flatMap((choice) =>
            expanded(glob.slice(0, found.index) + choice + glob.slice(found.index + whole.length))
        );
};

/**
 * The pattern a workspace glob names, from the folder of the package.json that lists it: `**` for
 * any depth and `*` for one folder's name.
 *
 * @param {string} folder
 * @param {string} glob
 */
const workspacePattern = (folder, glob) => {
    const path = `${folder === '' ? '' : `${folder}/`}${glob.replace(/^\.\//, '').replace(/\/+$/, '')}`;
    const source = path
        .split('/')
        .map((part) =>
            part === '**'
                ? '.*'
                : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')
        )
        .join('/');
    return new RegExp(`^${source}$`);
};

/**
 * The workspace globs a package.json lists, as an array or under `packages`, or none.
 *
 * @param {string} text
 * @returns {string[]}
 */
const workspacesOf = (text) => {
    /** @type {unknown} */
    let manifest;
    try {
        manifest = JSON.parse(text);
    } catch {
        return [];
    }
    if (typeof manifest !== 'object' || manifest === null || !('workspaces' in manifest)) return [];
    /** @type {unknown} */
    const listed = manifest.workspaces;
    /** @type {unknown} */
    const globs =
        typeof listed === 'object' && listed !== null && 'packages' in listed
            ? listed.packages
            : listed;
    return Array.isArray(globs) ? globs.filter((glob) => typeof glob === 'string') : [];
};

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
export function packageRootsOf(manifests) {
    const folders = [...manifests.keys()]
        .map((path) => (path === 'package.json' ? '' : path.slice(0, -'/package.json'.length)))
        .sort((a, b) => b.length - a.length);
    const lists = new Map(
        folders.map((folder) => {
            const globs = workspacesOf(
                manifests.get(folder === '' ? 'package.json' : `${folder}/package.json`) ?? ''
            ).flatMap(expanded);
            const pattern = (/** @type {string} */ glob) => workspacePattern(folder, glob);
            return [
                folder,
                {
                    declares: globs.length > 0,
                    included: globs.filter((glob) => !glob.startsWith('!')).map(pattern),
                    excluded: globs
                        .filter((glob) => glob.startsWith('!'))
                        .map((glob) => pattern(glob.slice(1))),
                },
            ];
        })
    );
    const above = (/** @type {string} */ folder) =>
        folders.filter(
            (other) => other !== folder && (other === '' || folder.startsWith(`${other}/`))
        );
    // A folder is a workspace of the nearest package above it whose globs list it, unless that
    // package's `!` entries leave it out. One that declares workspaces of its own is a package root,
    // since npm reads only one level of workspaces, from the root it runs in.
    const isWorkspace = (/** @type {string} */ folder) => {
        for (const other of above(folder)) {
            const list = lists.get(other);
            if (list?.included.some((pattern) => pattern.test(folder)))
                return !list.excluded.some((pattern) => pattern.test(folder));
        }
        return false;
    };
    return folders
        .filter(
            (folder) =>
                folder === '' || lists.get(folder)?.declares === true || !isWorkspace(folder)
        )
        .sort((a, b) => a.length - b.length);
}

/** The first npm that reads `allow-git` and `allow-remote`, which the settings rely on. */
const NPM_FLOOR = [11, 14, 0];

/**
 * What is wrong with the npm that runs the check, given its version: older than the first that
 * reads `allow-git` and `allow-remote`, a prerelease of it included, so it would pass over both
 * settings without a word. The floor is held here rather than by `engines.npm`, since Dependabot's
 * npm updater reads that field and may refuse to run on an older npm.
 *
 * @param {string} version
 * @returns {string[]}
 */
export function npmFloorProblems(version) {
    const written = version.trim();
    // The release's own numbers end at the first hyphen, which starts a prerelease, or plus sign,
    // which starts build details. Found by a plain search, so a long version costs one pass.
    const cut = [...written].findIndex((char) => char === '-' || char === '+');
    const release = cut < 0 ? written : written.slice(0, cut);
    const prerelease = cut >= 0 && written[cut] === '-';
    const parts = release.split('.').map(Number);
    const differs = NPM_FLOOR.findIndex((part, index) => (parts[index] ?? 0) !== part);
    // A prerelease of the floor itself comes before the release, so it may not read the settings.
    const enough = differs < 0 ? !prerelease : (parts[differs] ?? 0) > (NPM_FLOOR[differs] ?? 0);
    return enough
        ? []
        : [
              `npm ${written} is older than ${NPM_FLOOR.join('.')}, the first that reads allow-git and allow-remote, so it would pass over both`,
          ];
}
