/**
 * The rules the repo check holds: every package root turns npm's install scripts off in its
 * `.npmrc` and keeps it from fetching git and URL dependencies, no file sets any of those settings
 * otherwise, and every Dockerfile stage sets all three before it runs anything. npm honors its own
 * settings for every install however it is written, so how an install is written need not be read,
 * apart from the two cases no project setting reaches: an install into npm's global folder, and a
 * tool that npx, or npm's exec command, may fetch to run.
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

/**
 * The settings an ENV instruction's words give, each by its npm name, such as `allow-git`, with the
 * value it is given, in both forms ENV takes.
 *
 * @param {string} rest
 * @returns {Map<string, string>}
 */
const envSettings = (rest) => {
    const pairs = [...rest.matchAll(/(\S+?)=("[^"]*"|'[^']*'|\S*)/g)].map(
        ([, key = '', value = '']) => [key, value.replace(/^(["'])(.*)\1$/, '$2')]
    );
    const legacy = /^(\S+)\s+(\S.*)$/.exec(rest.trim());
    const all = pairs.length > 0 ? pairs : legacy ? [[legacy[1] ?? '', legacy[2] ?? '']] : [];
    /** @type {Map<string, string>} */
    const settings = new Map();
    for (const [key = '', value = ''] of all) {
        const named = ENV_NAME.exec(key);
        if (named) settings.set((named[1] ?? '').toLowerCase().replace(/_/g, '-'), value.trim());
    }
    return settings;
};

/**
 * A folder in the image, from where a stage stands and a path that may be relative to it, with no
 * slash at its end but the root's own.
 *
 * @param {string} from
 * @param {string} path
 */
const folderAt = (from, path) => {
    const whole = path.startsWith('/') ? path : `${from.replace(/\/$/, '')}/${path}`;
    /** @type {string[]} */
    const parts = [];
    for (const part of whole.split('/')) {
        if (part === '..') parts.pop();
        else if (part !== '' && part !== '.') parts.push(part);
    }
    return `/${parts.join('/')}`;
};

/**
 * Whether a COPY or ADD instruction's words copy a `.npmrc` into the folder the stage runs in,
 * named as one of its sources, so npm reads it there. A copy of a whole folder does not count,
 * since a `.dockerignore` may leave the file out, and nor does a copy to another folder.
 *
 * @param {string} rest
 * @param {string} workdir
 */
const copiesNpmrc = (rest, workdir) => {
    const words = rest
        .split(/\s+/)
        .filter((word) => word !== '' && !word.startsWith('--'))
        .map((word) => word.replace(/["',[\]]/g, ''))
        .filter(Boolean);
    const target = words.at(-1) ?? '';
    const into = folderAt(workdir, target.replace(/(?:^|\/)\.npmrc$/, '') || '.');
    return (
        words.slice(0, -1).some((word) => /(?:^|\/)\.npmrc$/.test(word)) &&
        into === folderAt(workdir, '.')
    );
};

/**
 * Each instruction of a Dockerfile with the line it starts on: continued lines joined past any
 * comment or blank line among them, as Docker joins them, comment lines dropped, and a heredoc's body kept
 * with the RUN that opens it.
 *
 * @param {string} text
 * @returns {{ text: string, line: number }[]}
 */
const instructionsOf = (text) => {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    /** @type {{ text: string, line: number }[]} */
    const instructions = [];
    let at = 0;
    while (at < lines.length) {
        const start = at;
        let joined = lines[at] ?? '';
        at += 1;
        if (/^\s*#/.test(joined) || joined.trim() === '') continue;
        while (/\\[ \t]*$/.test(joined) && at < lines.length) {
            const next = lines[at] ?? '';
            at += 1;
            joined = joined.replace(/\\[ \t]*$/, '\\');
            if (!/^\s*#/.test(next) && next.trim() !== '')
                joined = `${joined.slice(0, -1)} ${next}`;
        }
        const heredoc = /(?:^|\s)<<-?(["']?)([A-Za-z_]\w*)\1/.exec(joined);
        const end = heredoc
            ? lines.findIndex((line, index) => index >= at && line.trim() === heredoc[2])
            : -1;
        if (end >= 0) {
            joined = `${joined}\n${lines.slice(at, end).join('\n')}`;
            at = end + 1;
        }
        instructions.push({ text: joined, line: start + 1 });
    }
    return instructions;
};

/**
 * The stage a FROM starts: the image or earlier stage it builds on, and the name it gives itself.
 *
 * @param {string} rest
 */
const stageOf = (rest) => {
    const words = rest.split(/\s+/).filter((word) => word !== '' && !word.startsWith('--'));
    const as = words.findIndex((word) => word.toLowerCase() === 'as');
    return { base: words[0] ?? '', name: as >= 0 ? words[as + 1] : undefined };
};

/**
 * What a stage has set before a RUN: install scripts off, git and URL dependencies each stopped,
 * the folder it runs in, and the folder a `.npmrc` that holds all three was copied into, if any.
 *
 * @typedef {{ scripts: boolean, git: boolean, remote: boolean, workdir: string, npmrc: string | undefined }} Held
 */

/** A stage that has set nothing, as one built on an image starts, in the image's root. */
const UNSET = Object.freeze({
    scripts: false,
    git: false,
    remote: false,
    workdir: '/',
    npmrc: undefined,
});

/**
 * What a FROM's stage starts with, and the name it is known by: what an earlier stage held when it
 * builds on one, and nothing when it builds on an image.
 *
 * @param {string} rest
 * @param {ReadonlyMap<string, Held>} stages
 */
const entering = (rest, stages) => {
    const { base, name } = stageOf(rest);
    return { held: { ...(stages.get(base.toLowerCase()) ?? UNSET) }, stage: name?.toLowerCase() };
};

/**
 * Whether an instruction runs a command in the image, as RUN does now and ONBUILD RUN does in a
 * later build.
 *
 * @param {string} keyword
 * @param {string} rest
 */
const runs = (keyword, rest) =>
    keyword === 'RUN' || (keyword === 'ONBUILD' && /^RUN\b/i.test(rest));

/**
 * What a stage holds after an ENV instruction: each of the three settings it gives counts where it
 * gives the value that stops what the setting governs, and is unset where it gives any other.
 *
 * @param {Held} held
 * @param {string} rest
 * @returns {Held}
 */
const afterEnv = (held, rest) => {
    const settings = envSettings(rest);
    const set = (
        /** @type {string} */ key,
        /** @type {string} */ needed,
        /** @type {boolean} */ was
    ) => (settings.has(key) ? settings.get(key) === needed : was);
    return {
        ...held,
        scripts: set('ignore-scripts', 'true', held.scripts),
        git: set('allow-git', 'none', held.git),
        remote: set('allow-remote', 'none', held.remote),
    };
};

/**
 * What is wrong with a RUN, given what its stage holds as it runs: install scripts not yet off, and
 * git and URL dependencies not yet stopped, unless the `.npmrc` was copied into the folder it runs
 * in.
 *
 * @param {string} where
 * @param {Held} held
 * @param {string} rest
 * @returns {string[]}
 */
const runProblems = (where, held, rest) => {
    if (held.npmrc === held.workdir) return [];
    const command = rest.split('\n')[0]?.trim() ?? '';
    return [
        ...(held.scripts
            ? []
            : [
                  `${where}  runs before its stage sets ${SETTING}=true with ENV or copies in the .npmrc\n    ${command}`,
              ]),
        ...(held.git && held.remote
            ? []
            : [
                  `${where}  runs before its stage stops git and URL dependencies, with ${FETCH_SETTINGS} set to none by ENV or the .npmrc copied in\n    ${command}`,
              ]),
    ];
};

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
export function dockerfileProblems(path, text) {
    /** @type {string[]} */
    const problems = [];
    /** @type {Map<string, Held>} */
    const stages = new Map();
    /** @type {string | undefined} */
    let stage;
    /** @type {Held} */
    let held = { ...UNSET };
    for (const { text: instruction, line } of instructionsOf(text)) {
        const [, word = '', rest = ''] = /^\s*(\S+)\s*([\s\S]*)$/.exec(instruction) ?? [];
        const keyword = word.toUpperCase();
        if (keyword === 'FROM') {
            if (stage !== undefined) stages.set(stage, held);
            ({ held, stage } = entering(rest, stages));
        } else if (keyword === 'ENV') held = afterEnv(held, rest);
        else if (keyword === 'WORKDIR')
            held = { ...held, workdir: folderAt(held.workdir, rest.trim()) };
        else if ((keyword === 'COPY' || keyword === 'ADD') && copiesNpmrc(rest, held.workdir))
            held = { ...held, npmrc: held.workdir };
        else if (runs(keyword, rest)) problems.push(...runProblems(`${path}:${line}`, held, rest));
    }
    return problems;
}

/**
 * The npm flag and environment setting that name install scripts, each built from its parts, so
 * this file holds neither whole and the check can read it like any other. npm reads the setting's
 * name in any case, with an underscore or a hyphen after the prefix.
 */
const FLAG = ['--ignore', '-scripts'].join('');
const SETTING = ['npm_config', '_ignore', '_scripts'].join('');
const SETTING_SOURCE = `${SETTING.slice(0, -'_scripts'.length)}[-_]scripts`;

/**
 * The environment names of the three settings, each with what follows the prefix, so `allow_git`
 * reads as `allow-git`. npm reads them in any case, with an underscore or a hyphen between words.
 */
const ENV_NAME = /^npm_config[-_]((?:ignore|allow)[-_](?:scripts|git|remote))$/i;

/** The two fetch settings as a Dockerfile sets them, named in a message. */
const FETCH_SETTINGS = ['allow_git', 'allow_remote']
    .map((name) => `npm_config_${name}`)
    .join(' and ');

/** A value with its quotes taken off, in lower case. */
const plain = (/** @type {string} */ value) => value.replace(/^(["'])(.*)\1$/, '$2').toLowerCase();

/**
 * The flag given a value with `=`, which npm reads as false for anything but true, and the flag
 * followed by a word npm reads as false, quoted or not.
 */
const FLAG_VALUE = new RegExp(`${FLAG}=("[^"]*"|'[^']*'|[^\\s;&|)]*)`, 'gi');
const FLAG_FALSE = new RegExp(
    `${FLAG}\\s+(["']?)(?:false|0|null)\\1(?![\\w-])|--no${FLAG.slice(1)}\\b`,
    'i'
);

/**
 * The environment setting given a value with `=` or `:`, quoted or not, in any case. An unquoted
 * value ends at a space, a shell operator, a bracket, a backslash, a backtick or a quote.
 */
const VALUE = `("[^"\\n]*"|'[^'\\n]*'|[^\\s;&|,})\\]\\\\\\x60"']*)`;

/**
 * The separator between a setting's name and its value: a colon or an equals sign, after a quote
 * and a closing bracket where code reads it as a key, such as `env["name"] = value`, and with the
 * rest of a comparison such as `===` passed over, so a test of the value reads the value it tests.
 */
const SEPARATOR = `["']?\\]?\\s*[:=]=*\\s*`;
const SETTING_VALUE = new RegExp(`${SETTING_SOURCE}${SEPARATOR}${VALUE}`, 'gi');

/**
 * The flags and environment settings that let npm fetch dependencies from git or a URL, each given
 * a value, which npm reads in place of the `.npmrc`'s whenever it is anything but none. Each is
 * built from its parts, as the install scripts flag is.
 */
const FETCH_FLAG_VALUE = new RegExp(
    `${['--allow', '-'].join('')}(?:git|remote)(?:=|\\s+)("[^"]*"|'[^']*'|[^\\s;&|)]*)`,
    'gi'
);
const FETCH_SETTING_VALUE = new RegExp(
    `${['npm_config', '[-_]allow'].join('')}[-_](?:git|remote)${SEPARATOR}${VALUE}`,
    'gi'
);

/** npm's subcommands that install, in every spelling it accepts. */
const INSTALLS =
    'ci|clean-install|ic|install-clean|isntall-clean|i|in|ins|inst|insta|instal|install|isnt|isnta|isntal|isntall|add|it|cit|sit|install-test|install-ci-test|clean-install-test|rebuild|rb|update|up|upgrade|udpate|dedupe|ddp|link|ln';

/** An npm install on a line that names another project with `--prefix` or `-C`. */
const INSTALL = new RegExp(`(?:^|[\\s;&|(/])npm\\s(?:.*\\s)?(?:${INSTALLS})(?=\\s|$)`);
const ELSEWHERE =
    /\s(?:--prefix(?:=|\s)|-C\s|-g(?=\s|$)|--global(?=[\s=]|$)|--location(?:=|\s+)global\b)/;

/**
 * A write to the project's own `.npmrc` by npm's config command: `edit` of the whole file, or `set`
 * or `delete` of one of the three settings, which would change what the check read from the file
 * after it read it.
 */
const CONFIG_WRITE = /(?:^|[\s;&|(])npm\s+(?:.*\s)?(?:config|c)\s+(set|delete|rm|edit)\b(.*)$/;
const PROJECT = /\s(?:--location|-L)(?:=|\s+)project\b/;
const HELD_KEY = /\b(?:ignore-scripts|allow-git|allow-remote)\b/;

/**
 * Whether a line writes one of the three settings into the project's `.npmrc`.
 *
 * @param {string} line
 */
const writesProject = (line) => {
    const found = CONFIG_WRITE.exec(line);
    if (!found || !PROJECT.test(line)) return false;
    return found[1] === 'edit' || HELD_KEY.test(found[2] ?? '');
};

/** npm's and npx's options that take a value, so the value is not read as the tool. */
const VALUED = new Set([
    '--prefix',
    '--workspace',
    '-w',
    '-C',
    '--cache',
    '--loglevel',
    '--userconfig',
    '--registry',
    '--scope',
    '--package',
    '-p',
    '--call',
    '-c',
]);

/**
 * The words that may come before a command where it starts a line or a script: a list item's dash,
 * a key such as `run:` or a script's name, a Dockerfile's RUN, a variable set for the command, a
 * shell keyword such as `if` or `do`, a `!` or `{`, and the builtins that run the command after
 * them.
 */
const LEAD =
    /^(?:-|[\w.-]+:|RUN|ONBUILD|exec|time|command|builtin|if|then|else|elif|while|until|do|!|\{|[A-Za-z_]\w*=\S*)$/;

/**
 * The commands that run the command named after their own options, each with its options that take
 * a value as the next word, and whether a duration comes before the command, as one does after
 * `timeout`. The string `env -S` takes is the command itself, so its words are read as one.
 */
const RUNNERS = new Map([
    [
        'sudo',
        {
            valued: [
                ...['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-U', '--user', '--group'],
                ...['--host', '--prompt', '--chdir', '--role', '--type', '--other-user'],
                '--close-from',
            ],
            duration: false,
        },
    ],
    ['env', { valued: ['-u', '-C', '--unset', '--chdir'], duration: false }],
    ['nohup', { valued: [], duration: false }],
    ['nice', { valued: ['-n', '--adjustment'], duration: false }],
    ['stdbuf', { valued: ['-i', '-o', '-e'], duration: false }],
    [
        'xargs',
        {
            valued: [
                ...['-I', '-n', '-P', '-L', '-d', '-a', '-E', '-s', '--max-args', '--max-procs'],
                ...['--max-lines', '--delimiter', '--arg-file', '--eof', '--max-chars'],
                '--process-slot-var',
            ],
            duration: false,
        },
    ],
    ['timeout', { valued: ['-s', '-k', '--signal', '--kill-after'], duration: true }],
]);

/**
 * Where the command in a command's words starts, past the words that lead it and each runner with
 * its options and duration.
 *
 * @param {readonly string[]} words
 */
const startOf = (words) => {
    let at = 0;
    while (at < words.length) {
        const word = words[at] ?? '';
        const runner = RUNNERS.get(word.replace(/^.*\//, ''));
        if (LEAD.test(word)) at += 1;
        else if (runner) {
            at += 1;
            while ((words[at] ?? '').startsWith('-'))
                at += runner.valued.includes(words[at] ?? '') ? 2 : 1;
            if (runner.duration && /^\d+(?:\.\d+)?[smhd]?$/.test(words[at] ?? '')) at += 1;
        } else return at;
    }
    return at;
};

/** A line split into the commands the shell runs one after another, and where a substitution starts. */
const commandsOf = (/** @type {string} */ line) => line.split(/&&|\|\||;|\||&|\$\(|`/);

/** A command's words, split at spaces, quotes and the shell's own grouping and redirection. */
const wordsOf = (/** @type {string} */ command) => command.split(/[\s"'()<>]+/).filter(Boolean);

/** Whether a word runs a tool, by name or by a path that ends in it. */
const isTool = (/** @type {string} */ word, /** @type {string} */ tool) =>
    word === tool || word.endsWith(`/${tool}`);

/** Where the first word from `from` that is not an option sits, passing over an option's value. */
const operandAt = (/** @type {readonly string[]} */ words, /** @type {number} */ from) => {
    for (let at = from; at < words.length; at += 1) {
        const word = words[at] ?? '';
        if (word === '--') return at + 1 < words.length ? at + 1 : -1;
        if (!word.startsWith('-')) return at;
        if (VALUED.has(word)) at += 1;
    }
    return -1;
};

/**
 * npm's option that says whether npx and its exec command may fetch: `--yes`, `-y`, a prefix of
 * `--yes` npm expands, each turned around by `no-`, and `--no` alone, which npm reads as
 * `--no-yes`, with the value given after `=`, if any.
 */
const YES = /^(?:-y|--(no)(?:-(?:y|ye|yes))?|--(?:y|ye|yes))(?:=(.*))?$/;

/**
 * Whether npx, or npm's exec command, by its own options before the tool, may fetch what it runs:
 * the last of the options that say whether it may deciding, and fetching when none is given. npx
 * reads `--no-install` as `--no`, and npm's exec command does not, so there it stops nothing.
 *
 * @param {readonly string[]} words
 * @param {number} from
 * @param {boolean} throughNpx
 */
const mayFetch = (words, from, throughNpx) => {
    let fetches = true;
    for (let at = from; at < words.length; at += 1) {
        const word = words[at] ?? '';
        if (word === '--' || !word.startsWith('-')) break;
        const yes = yesAt(words, at);
        if (yes) [fetches, at] = [yes.fetches, yes.last];
        else if (throughNpx && word === '--no-install') fetches = false;
        else if (VALUED.has(word)) at += 1;
    }
    return fetches;
};

/**
 * What the yes option at `at` says, if the word there is one: whether it lets a fetch through, and
 * the last word it takes, past a following `true` or `false`, which npm reads as its value. npm
 * reads null as no answer, which fetches where nothing can be asked.
 *
 * @param {readonly string[]} words
 * @param {number} at
 */
const yesAt = (words, at) => {
    const yes = YES.exec(words[at] ?? '');
    if (!yes) return undefined;
    const given = yes[2];
    const next = words[at + 1];
    const takes = given === undefined && (next === 'true' || next === 'false');
    const value = given !== undefined ? given !== 'false' : !takes || next === 'true';
    return {
        fetches: given === 'null' || (yes[1] === undefined ? value : !value),
        last: takes ? at + 1 : at,
    };
};

const FLAG_OFF = new RegExp(`${FLAG}(?![=\\w-])|${FLAG}=(["']?)true\\1(?![\\w-])`, 'i');

/** The flags that stop an install fetching from git and from a URL, built from their parts. */
const FETCH_OFF = ['git', 'remote'].map(
    (kind) =>
        new RegExp(`${['--allow', '-'].join('')}${kind}(?:=|\\s+)(["']?)none\\1(?![\\w-])`, 'i')
);

/**
 * Whether npm's words from `from` on, the first past npm's own options being its subcommand, may
 * fetch a package to run it: its exec command or that command's alias whose own options leave it
 * free to fetch, its create command, or its init command given an initializer.
 *
 * @param {readonly string[]} words
 * @param {number} from
 */
const npmFetches = (words, from) => {
    const sub = operandAt(words, from);
    const subcommand = sub < 0 ? '' : (words[sub] ?? '');
    if (subcommand === 'exec' || subcommand === 'x') return mayFetch(words, sub + 1, false);
    if (subcommand === 'create') return true;
    if (subcommand === 'init' || subcommand === 'innit') return operandAt(words, sub + 1) >= 0;
    return false;
};

/**
 * Whether a command runs one that may fetch a package to run it: npx whose own options leave it free
 * to fetch, or npm as `npmFetches` reads it, each read only where it starts the command, past a
 * shell keyword or a runner such as `timeout`, so a sentence that names one is passed over.
 *
 * @param {string} command
 */
const fetchesToRun = (command) => {
    const words = wordsOf(command);
    const at = startOf(words);
    const first = words[at] ?? '';
    if (isTool(first, 'npx')) return mayFetch(words, at + 1, true);
    return isTool(first, 'npm') && npmFetches(words, at + 1);
};

/** npm's install subcommands, as words. */
const INSTALL_WORDS = new Set(INSTALLS.split('|'));

/**
 * Whether npm's words from `from` on run its audit command with fix, which installs what it
 * changes, unless it is only a dry run.
 *
 * @param {readonly string[]} words
 * @param {number} from
 */
const auditFixes = (words, from) => {
    const sub = operandAt(words, from);
    return (
        words[sub] === 'audit' &&
        words[operandAt(words, sub + 1)] === 'fix' &&
        !words.includes('--dry-run')
    );
};

/** Whether a command starts with an npm install or `audit fix`, past the words that may lead it. */
const startsInstall = (/** @type {string} */ command) => {
    const words = wordsOf(command);
    const at = startOf(words);
    if (!isTool(words[at] ?? '', 'npm')) return false;
    const sub = operandAt(words, at + 1);
    return sub >= 0 && (INSTALL_WORDS.has(words[sub] ?? '') || auditFixes(words, at + 1));
};

/** Whether a command runs npm's `audit fix` anywhere in it, as INSTALL finds an install. */
const auditsAnywhere = (/** @type {string} */ command) => {
    const words = wordsOf(command);
    return words.some((word, at) => isTool(word, 'npm') && auditFixes(words, at + 1));
};

/**
 * Whether a command holds what the project's `.npmrc` would: install scripts off, and git and URL
 * dependencies stopped, by their two flags or by `--offline`, which fetches nothing.
 *
 * @param {string} command
 */
const holdsSettings = (command) =>
    FLAG_OFF.test(command) &&
    (/\s--offline\b/.test(command) || FETCH_OFF.every((flag) => flag.test(command)));

/** The workspace, as a workflow names it, the checkout's own folder unless a `path` moves it. */
const WORKSPACE =
    /^(?:\$\{\{\s*github\.workspace\s*\}\}|\$GITHUB_WORKSPACE|\$\{GITHUB_WORKSPACE\})(?=\/|$)/;

/**
 * A folder by its names from the workspace, or from the repository's root outside a workflow, or
 * null for one outside it or one the check cannot place.
 *
 * @typedef {readonly string[] | null} Folder
 */

/**
 * The folder a path leads to from another, or null where it climbs above the workspace or starts
 * from a folder the check cannot place.
 *
 * @param {Folder} from
 * @param {string} path
 * @returns {Folder}
 */
const resolved = (from, path) => {
    if (from === null) return null;
    const parts = [...from];
    for (const part of path.split('/')) {
        if (part === '..') {
            if (parts.length === 0) return null;
            parts.pop();
        } else if (part !== '' && part !== '.') parts.push(part);
    }
    return parts;
};

/**
 * The folder a `cd` or a `working-directory` names, from the folder before it: one that starts from
 * the workspace read from there, a relative one from the folder before it, and one named by any
 * other variable, from the root or from the home folder, null, since the check cannot know where it
 * points.
 *
 * @param {Folder} from
 * @param {string} written
 * @returns {Folder}
 */
const movedTo = (from, written) => {
    const folder = written.replace(/["']/g, '').trim();
    const workspace = WORKSPACE.exec(folder);
    if (workspace) return resolved([], folder.slice(workspace[0].length));
    if (folder === '' || /^[/~$`-]/.test(folder)) return null;
    return resolved(from, folder);
};

/** Whether a folder is another or sits within it. */
const within = (/** @type {readonly string[]} */ folder, /** @type {readonly string[]} */ outer) =>
    outer.every((name, index) => folder[index] === name);

/**
 * Where a line runs from a checkout's point of view: before any checkout of the repository, so its
 * workspace holds nothing from it, the folder the repository was checked out in, null where the
 * check cannot place it, and the folders other repositories were checked out in.
 *
 * @typedef {{ bare: boolean, root: Folder, foreign: readonly (readonly string[])[] }} Checkout
 */

/** A line with the repository at the workspace's own folder and nothing else checked out. */
const CHECKED_OUT = Object.freeze({ bare: false, root: [], foreign: [] });

/**
 * Whether a folder is inside the checkout of the repository: within the folder it was checked out
 * in, and in none another repository was checked out in.
 *
 * @param {Folder} folder
 * @param {Checkout} checkout
 */
const isInside = (folder, { bare, root, foreign }) =>
    !bare &&
    folder !== null &&
    root !== null &&
    within(folder, root) &&
    !foreign.some((other) => within(folder, other));

/**
 * What may come before a command on its line: a list item's dash, a key, a Dockerfile's RUN, and a
 * shell keyword such as `if` or a `!`.
 */
const KEYED =
    /^\s*(?:-\s+)?(?:"?[\w.:-]+"?:\s+"?)?(?:RUN\s+)?(?:(?:if|then|else|elif|while|until|do|!)\s+)*/;

/**
 * A command that moves into a folder, with all it gives after the command, a workflow expression
 * kept whole, and one that moves back to the folder before the last `pushd`.
 */
const CD = /^\s*\{?\s*(cd|pushd)(?:\s+(.*))?$/;

/** The folder a `cd` or `pushd` names, past its options. */
const folderOf = (/** @type {string} */ rest) => rest.trim().replace(/^(?:(?:-[LPe@]|--)\s+)*/, '');
const POPD = /^\s*\{?\s*popd\b/;

/**
 * Where the commands of a run are: the folder they run in, the folder before each `pushd` not yet
 * undone, the folder before each subshell still open, and the line's checkout.
 *
 * @typedef {{ at: Folder, pushed: Folder[], subshells: Folder[], checkout: Checkout }} Place
 */

/** A place in the folder given, with no `pushd` or subshell open. */
const placeAt = (/** @type {Folder} */ at, /** @type {Checkout} */ checkout = CHECKED_OUT) => ({
    at,
    pushed: [],
    subshells: [],
    checkout,
});

/** How many more of one character than of another a text holds, or none. */
const surplus = (
    /** @type {string} */ text,
    /** @type {string} */ more,
    /** @type {string} */ less
) => Math.max(0, text.split(more).length - text.split(less).length);

/**
 * Moves a place by one command: into each subshell it opens, into the folder a `cd` or `pushd`
 * names, back by a `popd`, and out of each subshell it closes, to the folder before it.
 *
 * @param {Place} place
 * @param {string} command
 */
const moveBy = (place, command) => {
    const bare = command.replace(KEYED, '');
    const opens = /^\s*\(+/.exec(bare)?.[0].trim().length ?? 0;
    for (let open = 0; open < opens; open += 1) place.subshells.push(place.at);
    const inner = bare.replace(/^\s*\(+/, '');
    const cd = CD.exec(inner.replace(/\)+\s*$/, ''));
    if (cd) {
        if (cd[1] === 'pushd') place.pushed.push(place.at);
        place.at = movedTo(place.at, folderOf(cd[2] ?? ''));
    } else if (POPD.test(inner))
        place.at = place.pushed.length > 0 ? (place.pushed.pop() ?? null) : null;
    for (let close = surplus(inner, ')', '('); close > 0; close -= 1)
        if (place.subshells.length > 0) place.at = place.subshells.pop() ?? null;
};

/**
 * Whether a line runs an install outside the project, where its `.npmrc` is not read, without the
 * flags that hold its settings: one that names another project by `--prefix` or `-C`, one into
 * npm's global folder, and one run in a folder outside the checkout. Each command on the line is
 * judged by its own words, a substitution kept with the command it sits in, and a `cd` moves the
 * folder the commands after it run in, which `place` carries from line to line.
 *
 * @param {string} line
 * @param {Place} place
 */
const installsOutside = (line, place) => {
    let found = false;
    for (const command of line.split(/&&|\|\||;|\||&/)) {
        if (
            (((INSTALL.test(command) || auditsAnywhere(command)) && ELSEWHERE.test(command)) ||
                (!isInside(place.at, place.checkout) &&
                    command.split(/\$\(|`|[<>]\(/).some(startsInstall))) &&
            !holdsSettings(command)
        )
            found = true;
        moveBy(place, command);
    }
    return found;
};

/** The shells that run a command given them with `-c`, `su` among them. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'su']);

/** A quoted text at the start of a string, in double or single quotes. */
const QUOTED = /^\s*(?:"([^"\n]*)"|'([^'\n]*)')/;

/** Where a command may begin within a line: past a separator, a substitution or a bracket. */
const COMMAND_START = /&&|\|\||;|\||&|\$\(|`|[<>]?\(/g;

/**
 * Whether the shell named at `shellAt` starts a command: only words that may lead a command come
 * between it and the separator before it.
 *
 * @param {string} line
 * @param {number} shellAt
 * @param {string} name
 */
const startsCommand = (line, shellAt, name) => {
    const before = line.slice(0, shellAt);
    const cut = Math.max(
        0,
        ...[...before.matchAll(COMMAND_START)].map((sep) => sep.index + sep[0].length)
    );
    const leading = wordsOf(before.slice(cut));
    return startOf([...leading, name]) === leading.length;
};

/**
 * The command a shell gives with `-c` or `--command`, from the text after the shell's name, past
 * its options and the user `su` is given, or undefined.
 *
 * @param {string} rest
 * @param {string} name
 */
const commandGiven = (rest, name) => {
    let offset = 0;
    for (const part of rest.split(/(\s+)/)) {
        offset += part.length;
        const word = part.trim();
        if (word === '') continue;
        if (/^-[a-z]*c$/.test(word) || word === '--command') {
            const quoted = QUOTED.exec(rest.slice(offset));
            return quoted ? (quoted[1] ?? quoted[2] ?? '') : undefined;
        }
        if (!word.startsWith('-') && !(name === 'su' && /^[\w.-]+$/.test(word))) return undefined;
    }
    return undefined;
};

/**
 * The commands a line opens without running them where they are written: what a shell that starts
 * a command runs from `-c` or `--command`, and what a command or process substitution runs. A `-c`
 * given a shell that does not start a command, such as one a container runs, or written in a
 * sentence, is left alone.
 *
 * @param {string} line
 * @returns {string[]}
 */
const opened = (line) => {
    /** @type {string[]} */
    const found = [];
    for (const match of line.matchAll(/(?:^|[\s;&|(`])((?:\S*\/)?([a-z]+))(?=\s)/g)) {
        const name = match[2] ?? '';
        if (!SHELLS.has(name)) continue;
        const written = match[1] ?? '';
        const shellAt = (match.index ?? 0) + match[0].length - written.length;
        if (!startsCommand(line, shellAt, name)) continue;
        const given = commandGiven(line.slice(shellAt + written.length), name);
        if (given !== undefined) found.push(given);
    }
    for (const match of line.matchAll(/\$\(([^()]*)\)|`([^`]*)`|[<>]\(([^()]*)\)/g))
        found.push(match[1] ?? match[2] ?? match[3] ?? '');
    return found;
};

/**
 * A line with each command it opens, as `opened` finds them, read after it as a subshell of its
 * own, so a `cd` in one moves no folder after it.
 *
 * @param {string} line
 */
const shellsOpened = (line) => [line, ...opened(line).map((inner) => `( ${inner} )`)].join(' ; ');

/** What a run that may fetch a package to run it lacks. */
const FETCHES = 'may fetch a package to run it, without --no, or --no-install for npx, to stop it';

/**
 * What a line does that the settings do not hold, or undefined: turns install scripts back on, with
 * the flag given any value npm reads as false or negated, the environment setting given any value
 * but true, or a write of one of the settings to the project's `.npmrc`. Installs outside the
 * project without the flags that hold its settings. Lets npm fetch from git or a URL, with a flag
 * or a setting given any value but none. Or fetches a package to run it.
 *
 * @param {string} written
 * @param {Place} place
 * @returns {string | undefined}
 */
const lineProblem = (written, place) => {
    const line = shellsOpened(written);
    const outside = installsOutside(line, place);
    const flagOn =
        FLAG_FALSE.test(line) ||
        [...line.matchAll(FLAG_VALUE)].some(([, value = '']) => plain(value) !== 'true');
    const setOn = [...line.matchAll(SETTING_VALUE)].some(
        ([, value = '']) => plain(value) !== 'true'
    );
    if (flagOn || setOn || writesProject(line)) return 'turns install scripts back on';
    if (outside)
        return 'installs outside the project, where its .npmrc is not read, without the flags that hold its settings';
    const fetchOn = [
        ...line.matchAll(FETCH_FLAG_VALUE),
        ...line.matchAll(FETCH_SETTING_VALUE),
    ].some(([, value = '']) => plain(value) !== 'none');
    if (fetchOn) return 'lets npm fetch dependencies from git or URLs';
    if (commandsOf(line).some(fetchesToRun)) return FETCHES;
    return undefined;
};

/**
 * A line as the shell would read it: the text it runs, the line it starts on, the run it belongs
 * to, whose lines share the folder a `cd` moves into, the folder that run starts in, whether it is
 * text a heredoc gives rather than a command, and where it runs from a checkout's point of view.
 *
 * @typedef {{ text: string, line: number, run: number, start: Folder, here: boolean, checkout: Checkout }} Read
 */

/** How far a line is indented, and whether it holds nothing but a comment. */
const indentOf = (/** @type {string} */ text) => text.length - text.trimStart().length;
const isNote = (/** @type {string} */ text) => /^\s*(?:#.*)?$/.test(text);

/** How far the first key of a YAML list item sits in, past its dash, or -1 for a line that starts none. */
const itemIndentOf = (/** @type {string} */ text) => /^\s*-\s+/.exec(text)?.[0].length ?? -1;

/**
 * Where the YAML mapping holding a key on line `index` at `indent` starts, the indent its lines
 * sit deeper than, and the line of the key that holds it: -1 for each when the mapping is the
 * whole file, and the parent -1 when a list item starts it.
 *
 * @param {readonly { text: string }[]} rows
 * @param {number} index
 * @param {number} indent
 */
const keyAbove = (rows, index, indent) => {
    const own = rows[index]?.text ?? '';
    if (itemIndentOf(own) >= 0) return { start: index, edge: indentOf(own), parent: -1 };
    for (let at = index - 1; at >= 0; at -= 1) {
        const text = rows[at]?.text ?? '';
        if (isNote(text)) continue;
        if (itemIndentOf(text) === indent) return { start: at, edge: indentOf(text), parent: -1 };
        if (indentOf(text) < indent) return { start: at + 1, edge: indentOf(text), parent: at };
    }
    return { start: 0, edge: -1, parent: -1 };
};

/**
 * The first line after `index` that is no deeper than `edge`, by `deeper`'s reading of a line, or
 * the end of the file.
 *
 * @param {readonly { text: string }[]} rows
 * @param {number} index
 * @param {(text: string) => boolean} deeper
 */
const endAfter = (rows, index, deeper) => {
    let end = index + 1;
    while (end < rows.length && deeper(rows[end]?.text ?? '')) end += 1;
    return end;
};

/**
 * The YAML mapping a key on line `index` at `indent` sits in, as the range of lines it covers, and
 * the line of the key that holds it, or -1 when a list item starts it or it is the whole file.
 *
 * @param {readonly { text: string }[]} rows
 * @param {number} index
 * @param {number} indent
 */
const mappingOf = (rows, index, indent) => {
    const { start, edge, parent } = keyAbove(rows, index, indent);
    const end =
        edge < 0
            ? rows.length
            : endAfter(rows, index, (text) => isNote(text) || indentOf(text) > edge);
    return { start, end, parent };
};

/**
 * The lines a `working-directory` key on line `index` covers: the step it sits in, or, under
 * `defaults: run:`, the whole of what those defaults cover, with whether it is a default.
 *
 * @param {readonly { text: string }[]} rows
 * @param {number} index
 * @param {number} indent
 */
const coveredBy = (rows, index, indent) => {
    const own = mappingOf(rows, index, indent);
    const runKey = rows[own.parent]?.text ?? '';
    if (!/^\s*run:\s*$/.test(runKey)) return { ...own, fallback: false };
    const run = mappingOf(rows, own.parent, indentOf(runKey));
    const defaultsKey = rows[run.parent]?.text ?? '';
    if (!/^\s*defaults:\s*$/.test(defaultsKey)) return { ...own, fallback: false };
    return { ...mappingOf(rows, run.parent, indentOf(defaultsKey)), fallback: true };
};

/** A YAML key whose value is a block, literal with `|` or folded with `>`. */
const BLOCK = /^(\s*)(-\s+)?[\w-]+:\s*([|>])[-+0-9]*\s*(?:#.*)?$/;

/** A YAML `working-directory` key with the folder it names. */
const WORKING_DIRECTORY = /^(\s*)(-\s+)?working-directory:\s*(.*?)\s*(?:\s#.*)?$/;

/** How far a YAML key sits in, from the spaces before it and a list item's dash. */
const keyIndentOf = (/** @type {RegExpExecArray} */ found) =>
    (found[1] ?? '').length + (found[2] ?? '').length;

/**
 * Whether a line continues the one before it that ends in a backslash. In a YAML file it does only
 * where it stays within the same value: deeper than a key's line, and no shallower than a block's
 * line, so a block's last line never takes in the next key.
 *
 * @param {string} first
 * @param {string} next
 * @param {boolean} yaml
 */
const continues = (first, next, yaml) => {
    if (!yaml) return true;
    if (next.trim() === '') return false;
    const keyed = /^\s*(?:-\s+)?[\w-]+:/.test(first);
    return keyed ? indentOf(next) > indentOf(first) : indentOf(next) >= indentOf(first);
};

/**
 * A file's lines with each backslash continuation joined to the line it continues, as the shell
 * reads a command, each by the line it starts on.
 *
 * @param {string} text
 * @param {boolean} yaml
 */
const joinedRows = (text, yaml) => {
    /** @type {{ text: string, line: number }[]} */
    const rows = [];
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    for (let at = 0; at < lines.length; at += 1) {
        const line = at + 1;
        let joined = lines[at] ?? '';
        const first = joined;
        while (
            /\\[ \t]*$/.test(joined) &&
            at + 1 < lines.length &&
            continues(first, lines[at + 1] ?? '', yaml)
        ) {
            at += 1;
            joined = `${joined.replace(/\\[ \t]*$/, '')} ${(lines[at] ?? '').trim()}`;
        }
        rows.push({ text: joined, line });
    }
    return rows;
};

/** A step that uses the checkout action, in any case, as GitHub reads an action's name. */
const CHECKOUT = /^\s*(?:-\s+)?uses:\s*["']?actions\/checkout@/i;

/**
 * The inputs a step on line `index` gives under its `with:` key, each by its name, read only from
 * the keys directly under it, so a line inside a block value is never taken for one.
 *
 * @param {readonly { text: string }[]} rows
 * @param {number} index
 * @returns {Map<string, string>}
 */
const inputsOf = (rows, index) => {
    const keyIndent = itemIndentOf(rows[index]?.text ?? '');
    const { end } = mappingOf(rows, index, keyIndent);
    const at = rows.findIndex(
        ({ text }, row) =>
            row >= index &&
            row < end &&
            /^\s*(?:-\s+)?with:\s*(?:#.*)?$/.test(text) &&
            (row === index ? itemIndentOf(text) : indentOf(text)) === keyIndent
    );
    /** @type {Map<string, string>} */
    const inputs = new Map();
    if (at < 0) return inputs;
    const close = endAfter(rows, at, (text) => isNote(text) || indentOf(text) > keyIndent);
    const first = rows.slice(at + 1, close).find(({ text }) => !isNote(text));
    const inner = indentOf(first?.text ?? '');
    for (const { text } of rows.slice(at + 1, close)) {
        const found = /^\s*([\w-]+):\s*(.*?)\s*(?:\s#.*)?$/.exec(text);
        if (found && indentOf(text) === inner)
            inputs.set(found[1] ?? '', (found[2] ?? '').replace(/^(["'])(.*)\1$/, '$2'));
    }
    return inputs;
};

/**
 * Where each line of a GitHub workflow runs from a checkout's point of view. In each job, every
 * line before the first step that checks out the repository, or the whole job where none does, runs
 * where nothing from it is checked out, so no `.npmrc` of the project's is read there, whatever
 * folder within the workspace a step runs in. A step that uses `actions/checkout` with no
 * `repository` input, or with this one's, puts the repository in the folder its `path` names, the
 * workspace itself without one, for every line from that step to the next such step or the end of
 * the job. One with another `repository` puts that repository in its `path`, a folder outside the
 * project, or in place of the workspace without one.
 *
 * @param {readonly { text: string }[]} rows
 * @returns {Checkout[]}
 */
const checkoutsOf = (rows) => {
    /** @type {Checkout[]} */
    const lines = rows.map(() => CHECKED_OUT);
    const top = rows.findIndex(({ text }) => /^["']?jobs["']?:\s*(?:#.*)?$/.test(text));
    if (top < 0) return lines;
    const end = endAfter(rows, top, (text) => isNote(text) || indentOf(text) > 0);
    const first = rows.slice(top + 1, end).find(({ text }) => !isNote(text));
    const indent = indentOf(first?.text ?? '');
    for (let at = top + 1; at < end; at += 1) {
        const text = rows[at]?.text ?? '';
        if (isNote(text) || indentOf(text) !== indent) continue;
        const close = endAfter(rows, at, (next) => isNote(next) || indentOf(next) > indent);
        /** @type {Checkout} */
        let state = { bare: true, root: [], foreign: [] };
        for (let row = at; row < close; row += 1) {
            const line = rows[row]?.text ?? '';
            if (CHECKOUT.test(line)) {
                const step = keyAbove(rows, row, (/^\s*(?:-\s+)?/.exec(line) ?? [''])[0].length);
                state = afterCheckout(state, inputsOf(rows, step.start));
                for (let back = step.start; back < row; back += 1) lines[back] = state;
            }
            lines[row] = state;
        }
    }
    return lines;
};

/**
 * Where lines run after a checkout step given these inputs, from where they ran before it.
 *
 * @param {Checkout} before
 * @param {ReadonlyMap<string, string>} inputs
 * @returns {Checkout}
 */
const afterCheckout = (before, inputs) => {
    const path = inputs.get('path') ?? '';
    const folder = /^[/~$`]/.test(path) ? null : resolved([], path);
    const repository = inputs.get('repository') ?? '';
    const own = repository === '' || /^\$\{\{\s*github\.repository\s*\}\}$/.test(repository);
    if (own) return { bare: false, root: folder, foreign: before.foreign };
    if (folder === null || folder.length === 0) return { ...before, bare: false, root: null };
    return { ...before, foreign: [...before.foreign, folder] };
};

/**
 * The folder each line of a YAML file starts in, from the `working-directory` that covers it, read
 * from the workspace, or the workspace itself where none does. A step's own key takes its lines
 * over the defaults, as a workflow reads them.
 *
 * @param {readonly { text: string }[]} rows
 * @returns {Folder[]}
 */
const startFolders = (rows) => {
    /** @type {Folder[]} */
    const folders = rows.map(() => []);
    const keys = rows.flatMap(({ text }, index) => {
        const found = WORKING_DIRECTORY.exec(text);
        if (!found) return [];
        return [{ ...coveredBy(rows, index, keyIndentOf(found)), folder: found[3] ?? '' }];
    });
    // Defaults first, so a step's own key takes its lines wherever the defaults sit.
    for (const { start, end, folder } of [
        ...keys.filter(({ fallback }) => fallback),
        ...keys.filter(({ fallback }) => !fallback),
    ])
        folders.fill(movedTo([], folder), start, end);
    return folders;
};

/**
 * A YAML file's lines as a workflow runs them: a folded block joined into the one line it runs as,
 * and each line of a literal block in one run.
 *
 * @param {readonly { text: string, line: number }[]} rows
 * @param {boolean} workflow
 * @returns {Read[]}
 */
const yamlReads = (rows, workflow) => {
    const checkouts = workflow ? checkoutsOf(rows) : rows.map(() => CHECKED_OUT);
    const folders = startFolders(rows);
    /** @type {Read[]} */
    const read = [];
    for (let at = 0; at < rows.length; at += 1) {
        const { text, line } = rows[at] ?? { text: '', line: 0 };
        const found = folders[at];
        const start = found === undefined ? [] : found;
        const checkout = checkouts[at] ?? CHECKED_OUT;
        const block = BLOCK.exec(text);
        if (!block) {
            read.push({ text, line, run: at, start, here: false, checkout });
            continue;
        }
        const keyIndent = keyIndentOf(block);
        const end = endAfter(rows, at, (next) => next.trim() === '' || indentOf(next) > keyIndent);
        const body = rows.slice(at + 1, end);
        if (block[3] === '>') {
            const folded = body.map(({ text: part }) => part.trim()).filter(Boolean);
            const key = text.replace(/>[-+0-9]*.*$/, '');
            const joined = `${key}${folded.join(' ')}`;
            read.push({ text: joined, line, run: at, start, here: false, checkout });
        } else
            read.push(...body.map((part) => ({ ...part, run: at, start, here: false, checkout })));
        at = end - 1;
    }
    return read;
};

/**
 * Each line of a file as the shell would read it: a backslash continuation joined to the line it
 * continues, and, in a YAML file, a folded block joined into the one line it runs as, each line of
 * a literal block in one run, and each line under a `working-directory` held to start in the
 * folder it names. A shell script, a git hook among them, is one run.
 *
 * @param {string} path
 * @param {string} text
 * @returns {Read[]}
 */
const readAsRun = (path, text) => {
    const yaml = /\.ya?ml$/i.test(path);
    const rows = joinedRows(text, yaml);
    if (yaml) return heredocsMarked(yamlReads(rows, /(?:^|\/)\.github\/workflows\//.test(path)));
    const shell = /\.(?:sh|bash|zsh)$|(?:^|\/)\.husky\/[^/_][^/]*$/.test(path);
    // npm runs a package's scripts in the package's own folder.
    const start = /(?:^|\/)package\.json$/.test(path) ? path.split('/').slice(0, -1) : [];
    const read = rows.map((row, index) => ({
        ...row,
        run: shell ? 0 : index,
        start,
        here: false,
        checkout: CHECKED_OUT,
    }));
    return shell || isDockerfile(path) ? heredocsMarked(read) : read;
};

/**
 * Whether a path names a Dockerfile: `Dockerfile`, `Dockerfile.` followed by a name, or a name
 * ending in `.Dockerfile`. The prose check holds the same rule, and a test holds the two alike.
 *
 * @param {string} path
 * @returns {boolean}
 */
export function isDockerfile(path) {
    return /^Dockerfile(\..+)?$|\.Dockerfile$/.test(path.slice(path.lastIndexOf('/') + 1));
}

/**
 * Lines with each heredoc's body, and the word that ends it, marked, so a `cd` written into the
 * text a heredoc gives moves no folder.
 *
 * @param {Read[]} reads
 * @returns {Read[]}
 */
const heredocsMarked = (reads) => {
    /** @type {string | undefined} */
    let ending;
    return reads.map((read) => {
        if (ending !== undefined) {
            if (read.text.trim() === ending) ending = undefined;
            return { ...read, here: true };
        }
        ending = /(?<!<)<<-?\s*(["']?)([A-Za-z_]\w*)\1/.exec(read.text)?.[2];
        return read;
    });
};

/** A call that names npx or npm in code, with the array of options it is given. */
const CALL = /(["'`])(npx|npm)\1\s*,\s*\[([^\]]*)\]/g;

/**
 * Each call in a file's code that runs npx or npm with an array of options that leaves it free to
 * fetch a package to run it, read from the strings in the array, each by the line it starts on.
 *
 * @param {string} path
 * @param {string} text
 * @returns {string[]}
 */
const callProblems = (path, text) => {
    const lines = text.split('\n');
    return [...text.matchAll(CALL)].flatMap((found) => {
        const words = [...(found[3] ?? '').matchAll(/(["'`])(.*?)\1/g)].map(
            ([, , word = '']) => word
        );
        const fetches = found[2] === 'npx' ? mayFetch(words, 0, true) : npmFetches(words, 0);
        if (!fetches) return [];
        const line = text.slice(0, found.index).split('\n').length;
        return [`${path}:${line}  ${FETCHES}\n    ${(lines[line - 1] ?? '').trim()}`];
    });
};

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
export function scriptsOnProblems(path, text) {
    /** @type {number | undefined} */
    let run;
    let place = placeAt([]);
    const problems = readAsRun(path, text).flatMap((read) => {
        if (read.run !== run) [run, place] = [read.run, placeAt(read.start)];
        place.checkout = read.checkout;
        const problem = lineProblem(
            read.text,
            read.here ? placeAt(place.at, read.checkout) : place
        );
        return problem === undefined
            ? []
            : [
                  {
                      line: read.line,
                      problem: `${path}:${read.line}  ${problem}\n    ${read.text.trim()}`,
                  },
              ];
    });
    const calls = callProblems(path, text.replace(/\r\n/g, '\n')).map((problem) => ({
        line: Number(/:(\d+) /.exec(problem)?.[1] ?? 0),
        problem,
    }));
    return [...problems, ...calls].sort((a, b) => a.line - b.line).map(({ problem }) => problem);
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
