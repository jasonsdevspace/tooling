// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
    dockerfileProblems,
    npmFloorProblems,
    npmrcProblems,
    packageRootsOf,
    scriptsOnProblems,
} from './rules.mjs';

/** The line each problem of a Dockerfile names, from the problems that match a pattern. */
const linesOf = (text: string, kind: RegExp) => [
    ...new Set(
        dockerfileProblems('Dockerfile', text)
            .filter((problem) => kind.test(problem))
            .map((problem) => /^Dockerfile:(\d+)/.exec(problem)?.[1])
    ),
];

/** The lines of a Dockerfile that run before their stage turns install scripts off. */
const lines = (text: string) => linesOf(text, /ignore.scripts/i);

/** The lines of a Dockerfile that run before their stage stops git and URL dependencies. */
const fetchLines = (text: string) => linesOf(text, /git and URL/);

/** The lines of a Dockerfile that break either rule. */
const allLines = (text: string) => linesOf(text, /./);

describe('a Dockerfile', () => {
    it('passes a stage that turns install scripts off before it runs npm', () => {
        expect(lines('FROM node\nENV npm_config_ignore_scripts=true\nRUN npm ci\n')).toEqual([]);
    });

    it('names a RUN of npm or npx in a stage that never turns install scripts off', () => {
        expect(lines('FROM node\nRUN npm ci\n')).toEqual(['2']);
        expect(lines('FROM node\nRUN npx some-tool\n')).toEqual(['2']);
        expect(lines('FROM node\nRUN ["npm", "ci"]\n')).toEqual(['2']);
        expect(lines('FROM node\nRUN /usr/local/bin/npm install\n')).toEqual(['2']);
    });

    it('starts each stage afresh at its FROM', () => {
        const text =
            'FROM node AS build\nENV npm_config_ignore_scripts=true\nRUN npm ci\n' +
            'FROM node\nCOPY --from=build /app /app\nRUN npm ci --omit=dev\n';
        expect(lines(text)).toEqual(['6']);
    });

    it('names a RUN that comes before the setting in its stage', () => {
        expect(lines('FROM node\nRUN npm ci\nENV npm_config_ignore_scripts=true\n')).toEqual(['2']);
    });

    it('reads a continued RUN whole, past comment lines, and names the line it starts on', () => {
        expect(lines('FROM node\nRUN echo start \\\n# a note\n    && npm ci\n')).toEqual(['2']);
        expect(
            lines('FROM node\n# RUN npm ci\nENV npm_config_ignore_scripts=true\nRUN echo done\n')
        ).toEqual([]);
    });

    it('reads the setting in each form ENV takes, and a later false turns it back off', () => {
        expect(lines('FROM node\nENV npm_config_ignore_scripts true\nRUN npm ci\n')).toEqual([]);
        expect(lines('FROM node\nENV CI=1 npm_config_ignore_scripts="true"\nRUN npm ci\n')).toEqual(
            []
        );
        expect(lines('FROM node\nENV NPM_CONFIG_IGNORE_SCRIPTS=true\nRUN npm ci\n')).toEqual([]);
        expect(
            lines(
                'FROM node\nENV npm_config_ignore_scripts=true\nENV npm_config_ignore_scripts=false\nRUN npm ci\n'
            )
        ).toEqual(['4']);
    });

    it("reads a heredoc's body as part of its RUN", () => {
        expect(lines('FROM node\nRUN <<EOF\nset -e\nnpm ci\nEOF\n')).toEqual(['2']);
    });

    it('skips blank lines in a continued RUN, as it skips comment lines', () => {
        expect(lines('FROM node\nRUN echo start \\\n\n    && npm ci\n')).toEqual(['2']);
    });

    it('lets a stage built FROM an earlier stage inherit its setting', () => {
        const base = 'FROM node AS base\nENV npm_config_ignore_scripts=true\n';
        expect(lines(`${base}FROM base AS build\nRUN npm ci\n`)).toEqual([]);
        expect(lines(`${base}FROM --platform=linux/amd64 base\nRUN npm ci\n`)).toEqual([]);
        expect(lines(`${base}FROM node\nRUN npm ci\n`)).toEqual(['4']);
    });

    it('counts only ENV, never ARG, since a build argument can be overridden', () => {
        expect(lines('FROM node\nARG npm_config_ignore_scripts=true\nRUN npm ci\n')).toEqual(['3']);
    });

    it('needs the setting before any RUN of its stage, whatever the RUN runs', () => {
        expect(lines('FROM alpine\nRUN ./install.sh\n')).toEqual(['2']);
        expect(lines('FROM node\nRUN pnpm install && cat .npmrc\n')).toEqual(['2']);
        expect(lines('FROM node\nRUN rm -rf ~/.npm\n')).toEqual(['2']);
        expect(lines('FROM node\nENV npm_config_ignore_scripts=true\nRUN ./install.sh\n')).toEqual(
            []
        );
        expect(lines('FROM node\nCOPY . .\nWORKDIR /app\n')).toEqual([]);
    });

    it('needs the setting before an ONBUILD RUN as well', () => {
        expect(
            lines('FROM node\nONBUILD RUN npm ci\nENV npm_config_ignore_scripts=true\n')
        ).toEqual(['2']);
        expect(
            lines('FROM node\nENV npm_config_ignore_scripts=true\nONBUILD RUN npm ci\n')
        ).toEqual([]);
    });
});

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

describe('a file that runs commands', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const off = ['--ignore', '-scripts'].join('');
    const named = ['npm_config', '_ignore_scripts'].join('');

    it('names each line that turns install scripts back on, in any form', () => {
        expect(
            scriptsOnProblems('.github/workflows/ci.yml', `env:\n    ${named}: 'false'\n`)
        ).toEqual([
            `.github/workflows/ci.yml:2  turns install scripts back on\n    ${named}: 'false'`,
        ]);
        expect(
            scriptsOnProblems('package.json', `{ "scripts": { "setup": "npm ci ${off}=false" } }\n`)
        ).toHaveLength(1);
        expect(scriptsOnProblems('.husky/pre-commit', `npm ci ${off} false\n`)).toHaveLength(1);
        expect(scriptsOnProblems('run.sh', `npm ci --no${off.slice(1)}\n`)).toHaveLength(1);
        expect(
            scriptsOnProblems('Dockerfile', `RUN ${named.toUpperCase()}=0 npm ci\n`)
        ).toHaveLength(1);
    });

    it('passes a file that keeps install scripts off', () => {
        expect(
            scriptsOnProblems(
                '.github/workflows/ci.yml',
                `env:\n    ${named}: true\njobs:\n    a:\n        steps:\n            - uses: actions/checkout@v6\n            - run: npm ci ${off}\n`
            )
        ).toEqual([]);
        expect(
            scriptsOnProblems('Dockerfile', `ENV ${named}=true\nRUN ${named}="true" npm ci\n`)
        ).toEqual([]);
        expect(
            scriptsOnProblems('ci.yml', `printf 'ENV ${named}=true\\nRUN npm ci' > Dockerfile\n`)
        ).toEqual([]);
        expect(scriptsOnProblems('x.mjs', ` * sets \`${named}=true\`, and passes\n`)).toEqual([]);
    });
});

describe('the final review', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const off = ['--ignore', '-scripts'].join('');
    const named = ['npm_config', '_ignore', '_scripts'].join('');
    const hyphened = ['npm_config', '_ignore', '-scripts'].join('');

    it('refuses the flag given any value but true, quoted or not, as npm reads it', () => {
        for (const value of ['0', 'null', '"false"', "'false'", '', 'no'])
            expect(
                scriptsOnProblems('ci.yml', `run: npm ci ${off}=${value}\n`),
                value
            ).toHaveLength(1);
        for (const value of ['false', '0', 'null', '"false"', "'false'"])
            expect(
                scriptsOnProblems('ci.yml', `run: npm ci ${off} ${value}\n`),
                value
            ).toHaveLength(1);
        expect(scriptsOnProblems('ci.yml', `run: npm ci ${off}=true\n`)).toEqual([]);
        expect(scriptsOnProblems('ci.yml', `run: npm ci ${off}="true"\n`)).toEqual([]);
        expect(scriptsOnProblems('ci.yml', `run: npm install ${off} left-pad\n`)).toEqual([]);
    });

    it('reads the setting with a hyphen after the prefix too, in any case', () => {
        expect(
            scriptsOnProblems('ci.yml', `env:\n    ${hyphened.toUpperCase()}: 'false'\n`)
        ).toHaveLength(1);
        expect(lines(`FROM node\nENV ${hyphened}=true\nRUN npm ci\n`)).toEqual([]);
        expect(lines(`FROM node\nENV ${named.toUpperCase()}=true\nRUN npm ci\n`)).toEqual([]);
    });

    it('refuses an install pointed outside the project without the flag', () => {
        expect(
            scriptsOnProblems('ci.yml', 'run: npm --prefix /tmp/x install left-pad\n')
        ).toHaveLength(1);
        expect(scriptsOnProblems('ci.yml', 'run: npm ci -C ../other\n')).toHaveLength(1);
        expect(scriptsOnProblems('ci.yml', 'run: npm install --prefix=/opt/app\n')).toHaveLength(1);
        expect(
            scriptsOnProblems('ci.yml', `run: npm --prefix /tmp/x install ${off} --offline\n`)
        ).toEqual([]);
        expect(scriptsOnProblems('ci.yml', 'run: npm --prefix demo run build\n')).toEqual([]);
    });

    it('joins a continued line whose backslash has spaces or tabs after it', () => {
        expect(
            lines('FROM node\nENV CI=1 \\ \t\n    npm_config_ignore_scripts=true\nRUN npm ci\n')
        ).toEqual([]);
        expect(lines('FROM node\nRUN echo start \\  \n    && npm ci\nRUN echo done\n')).toEqual([
            '2',
            '4',
        ]);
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

describe('the fetch settings outside a .npmrc', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const git = ['--allow', '-git'].join('');
    const remote = ['--allow', '-remote'].join('');
    const gitSetting = ['npm_config', '_allow', '_git'].join('');
    const remoteSetting = ['npm_config', '_allow', '_remote'].join('');
    const refused = (path: string, text: string) => scriptsOnProblems(path, text).length;

    it('refuses a flag that lets npm fetch from git or a URL, given any value but none', () => {
        for (const flag of [git, remote]) {
            expect(refused('ci.yml', `run: npm ci ${flag}=all\n`), flag).toBe(1);
            expect(refused('ci.yml', `run: npm ci ${flag} root\n`), flag).toBe(1);
            expect(refused('ci.yml', `run: npm ci ${flag}="all"\n`), flag).toBe(1);
            expect(refused('ci.yml', `run: npm ci ${flag}=none\n`), flag).toBe(0);
            expect(refused('ci.yml', `run: npm ci ${flag} none\n`), flag).toBe(0);
        }
    });

    it('refuses the settings given any value but none in an env block, a Dockerfile or a script', () => {
        expect(refused('.github/workflows/ci.yml', `env:\n    ${gitSetting}: all\n`)).toBe(1);
        expect(
            refused(
                '.github/workflows/ci.yml',
                `env:\n    ${remoteSetting.toUpperCase()}: 'root'\n`
            )
        ).toBe(1);
        expect(refused('Dockerfile', `ENV ${gitSetting}=all\n`)).toBe(1);
        expect(
            refused('package.json', `{ "scripts": { "a": "${remoteSetting}=all npm ci" } }\n`)
        ).toBe(1);
        expect(refused('Dockerfile', `ENV ${gitSetting}=none ${remoteSetting}="none"\n`)).toBe(0);
    });
});

describe('a Dockerfile stage and the fetch settings', () => {
    const all =
        'ENV npm_config_ignore_scripts=true npm_config_allow_git=none npm_config_allow_remote=none\n';

    it('passes a stage that sets all three settings with ENV, or copies the .npmrc, before it runs', () => {
        expect(allLines(`FROM node\n${all}RUN npm ci\n`)).toEqual([]);
        expect(
            allLines('FROM node\nCOPY package.json package-lock.json .npmrc ./\nRUN npm ci\n')
        ).toEqual([]);
        expect(allLines(`FROM node AS base\n${all}FROM base\nRUN npm ci\n`)).toEqual([]);
    });

    it('refuses a stage that turns install scripts off but leaves the fetch settings unset', () => {
        expect(fetchLines('FROM node\nENV npm_config_ignore_scripts=true\nRUN npm ci\n')).toEqual([
            '3',
        ]);
        expect(
            fetchLines(
                'FROM node\nENV npm_config_ignore_scripts=true npm_config_allow_git=all npm_config_allow_remote=none\nRUN npm ci\n'
            )
        ).toEqual(['3']);
        expect(allLines('FROM node\nCOPY . .\nRUN npm ci\n')).toEqual(['3']);
    });
});

describe('install scripts turned back on from code', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const named = ['npm_config', '_ignore', '_scripts'].join('');

    it('reads a quote and a closing bracket before the separator', () => {
        expect(scriptsOnProblems('set.mjs', `process.env["${named}"] = "false";\n`)).toHaveLength(
            1
        );
        expect(scriptsOnProblems('set.py', `os.environ['${named}'] = 'false'\n`)).toHaveLength(1);
        expect(scriptsOnProblems('set.mjs', `process.env.${named} = 'false';\n`)).toHaveLength(1);
        expect(scriptsOnProblems('set.mjs', `process.env["${named}"] = "true";\n`)).toEqual([]);
        expect(
            scriptsOnProblems('set.mjs', `if (process.env["${named}"] === "true") run();\n`)
        ).toEqual([]);
    });
});

describe('npm config writing a project setting', () => {
    const at = (line: string) => scriptsOnProblems('ci.yml', `run: ${line}\n`).length;

    it('refuses a write of any of the three settings to the project file', () => {
        expect(at('npm config set ignore-scripts false --location=project')).toBe(1);
        expect(at('npm config set allow-git=all -L project')).toBe(1);
        expect(at('npm config delete allow-remote --location project')).toBe(1);
        expect(at('npm config edit --location=project')).toBe(1);
    });

    it('passes a write elsewhere, and a project write of another setting', () => {
        expect(at('npm config set ignore-scripts false')).toBe(0);
        expect(at('npm config set fund false --location=project')).toBe(0);
        expect(at('npm config get ignore-scripts')).toBe(0);
    });
});

describe('the installs no project setting reaches', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const off = ['--ignore', '-scripts'].join('');
    const at = (line: string) => scriptsOnProblems('ci.yml', `run: ${line}\n`).length;

    it('refuses a global install that leaves install scripts on', () => {
        expect(at('npm install -g npm@11.14.0')).toBe(1);
        expect(at('npm i --global left-pad')).toBe(1);
        expect(at('npm install --location=global left-pad')).toBe(1);
        expect(at(`npm install -g --offline ${off} "$tarball"`)).toBe(0);
        expect(at('npm ls -g')).toBe(0);
        expect(at('npm ci && git log -g')).toBe(0);
    });

    it('refuses npx, npm exec and npm x unless they are told not to fetch', () => {
        expect(at('npx playwright install')).toBe(1);
        expect(at('npm exec -- tsc')).toBe(1);
        expect(at('npm x tsc')).toBe(1);
        expect(at('npx --yes tsc')).toBe(1);
        expect(at('npx --no-install --yes tsc')).toBe(1);
        expect(at('npx --no-install tsc')).toBe(0);
        expect(at('npm exec --no -- tsc')).toBe(0);
        expect(at('npm exec --yes=false -- tsc')).toBe(0);

        expect(at('npx --no tsc')).toBe(0);
        expect(at('echo done && npx --no-install tsc')).toBe(0);
    });

    it('refuses npm create and npm init given an initializer, which always fetch one', () => {
        expect(at('npm create vite')).toBe(1);
        expect(at('npm init vite')).toBe(1);
        expect(at('npm init -y')).toBe(0);
    });

    it('reads only commands, not words in a sentence', () => {
        expect(
            scriptsOnProblems('x.mjs', ' * a run of npx tools, or the npm exec command\n')
        ).toEqual([]);
    });
});

describe('the review of the first round', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const off = ['--ignore', '-scripts'].join('');
    const fetchOff = ['--allow', '-git=none ', '--allow', '-remote=none'].join('');
    const at = (line: string) => scriptsOnProblems('ci.yml', `run: ${line}\n`).length;

    it("refuses npm's exec command given --no-install, which it does not read as --no", () => {
        expect(at('npm exec --no-install -- tsc')).toBe(1);
        expect(at('npm x --no-install tsc')).toBe(1);
    });

    it('refuses an install outside the project that turns install scripts off but may still fetch', () => {
        expect(at(`npm install -g ${off} github:someone/tool`)).toBe(1);
        expect(at(`npm ci --prefix other ${off}`)).toBe(1);
        expect(at(`npm install -g ${off} ${fetchOff} left-pad`)).toBe(0);
        expect(at(`npm install -g --offline ${off} "$tarball"`)).toBe(0);
    });

    it('counts a copied .npmrc only in the folder the stage runs in', () => {
        expect(allLines('FROM node\nCOPY .npmrc /root/backup/\nRUN npm ci\n')).toEqual(['3']);
        expect(
            allLines('FROM node\nWORKDIR /app\nCOPY .npmrc package.json ./\nRUN npm ci\n')
        ).toEqual([]);
        expect(allLines('FROM node\nWORKDIR /app\nCOPY [".npmrc", "/app/"]\nRUN npm ci\n')).toEqual(
            []
        );
        expect(
            allLines('FROM node\nWORKDIR /app\nCOPY .npmrc ./\nWORKDIR /srv\nRUN npm ci\n')
        ).toEqual(['5']);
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

describe('commands read as the shell runs them', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const off = ['--ignore', '-scripts'].join('');
    const held = `${off} ${['--allow', '-git=none ', '--allow', '-remote=none'].join('')}`;
    const at = (line: string) => scriptsOnProblems('ci.yml', `run: ${line}\n`).length;
    const workflow = (text: string) =>
        scriptsOnProblems('.github/workflows/ci.yml', text).map(
            (problem) => /^[^:]+:(\d+)/.exec(problem)?.[1]
        );

    it('holds an install after cd out of the checkout as one outside the project', () => {
        expect(at('cd "$RUNNER_TEMP/x" && npm install x')).toBe(1);
        expect(at('cd /tmp && npm i x')).toBe(1);
        expect(at('cd ~ && npm ci')).toBe(1);
        expect(at('cd .. && npm ci')).toBe(1);
        expect(at('cd packages/a && cd ../../.. && npm ci')).toBe(1);
        expect(at(`cd "$RUNNER_TEMP/x" && npm install ${held} x`)).toBe(0);
        expect(at(`cd /tmp && npm install ${off} --offline x`)).toBe(0);
    });

    it('leaves an install after cd into the checkout to the project settings', () => {
        expect(at('cd packages/site && npm ci')).toBe(0);
        expect(at('cd packages/site && cd .. && npm ci')).toBe(0);
        expect(at('cd "$GITHUB_WORKSPACE/demo" && npm ci')).toBe(0);
        expect(at('cd ${{ github.workspace }} && npm ci')).toBe(0);
        expect(at('cd /tmp && cd "$GITHUB_WORKSPACE" && npm ci')).toBe(0);
    });

    it('reads only an install that starts a command after cd, not one a string names', () => {
        expect(at("cd /tmp && printf 'RUN npm ci\\n' > Dockerfile")).toBe(0);
        expect(at('cd /tmp && npm run build')).toBe(0);
    });

    it('carries a cd through the lines of a literal block, and no further', () => {
        const text = [
            'steps:',
            '    - run: |',
            '          cd "$RUNNER_TEMP/x"',
            '          npm install x',
            '    - run: npm ci',
        ].join('\n');
        expect(workflow(text)).toEqual(['4']);
    });

    it('holds a step whose working-directory is outside the checkout as outside the project', () => {
        const step = (folder: string, command: string) =>
            workflow(
                [
                    'steps:',
                    '    - name: Install',
                    `      working-directory: ${folder}`,
                    `      run: ${command}`,
                    '    - run: npm ci',
                ].join('\n')
            );
        expect(step('${{ runner.temp }}/x', 'npm install x')).toEqual(['4']);
        expect(step('${{ runner.temp }}/x', `npm install ${held} x`)).toEqual([]);
        expect(step('packages/site', 'npm ci')).toEqual([]);
    });

    it('holds a default working-directory outside the checkout over every step it covers', () => {
        const text = [
            'jobs:',
            '    a:',
            '        defaults:',
            '            run:',
            '                working-directory: /srv/app',
            '        steps:',
            '            - uses: actions/checkout@v6',
            '            - run: npm ci',
            '    b:',
            '        steps:',
            '            - uses: actions/checkout@v6',
            '            - run: npm ci',
        ].join('\n');
        expect(workflow(text)).toEqual(['8']);
    });

    it('joins a backslash continuation before reading, and names the line it starts on', () => {
        expect(workflow('run: npm install \\\n    --prefix /x pkg\n')).toEqual(['1']);
        expect(workflow('run: npm \\\n    exec tool\n')).toEqual(['1']);
        expect(workflow(`run: npm install --prefix /x \\\n    ${held} pkg\n`)).toEqual([]);
    });

    it('joins a folded block into the line it runs as', () => {
        const text = [
            'steps:',
            '    - run: >',
            '          cd "$RUNNER_TEMP/x" &&',
            '          npm install x',
            '    - run: >-',
            '          npx',
            '          tool',
            '    - run: >',
            '          npx --no-install',
            '          tool',
        ].join('\n');
        expect(workflow(text)).toEqual(['2', '5']);
    });

    it('finds npx after a shell keyword, a bang or a command that runs another', () => {
        expect(at('if npx tool; then echo ok; fi')).toBe(1);
        expect(at('xargs npx tool')).toBe(1);
        expect(at('xargs -n 1 npx tool')).toBe(1);
        expect(at('timeout 60 npx tool')).toBe(1);
        expect(at('timeout -k 5 60s npx tool')).toBe(1);
        expect(at('nohup npx tool')).toBe(1);
        expect(at('! npx tool')).toBe(1);
        expect(at('while npx tool; do sleep 1; done')).toBe(1);
        expect(at('env -i npx tool')).toBe(1);
        expect(at('if npx --no-install tool; then echo ok; fi')).toBe(0);
        expect(at('xargs -n 1 npx --no-install tool')).toBe(0);
        expect(at('timeout 60 npx --no-install tool')).toBe(0);
        expect(at('nohup npx --no-install tool')).toBe(0);
        expect(at('! npx --no-install tool')).toBe(0);
        expect(at('timeout 60 npm exec --no -- tool')).toBe(0);
        expect(at('timeout 60 npm exec -- tool')).toBe(1);
    });

    it('reads a call that names npx in code by the options in its array', () => {
        const code = (text: string) => scriptsOnProblems('run.mjs', text).length;
        expect(code("spawnSync('npx', ['--no-install', 'vite'])\n")).toBe(0);
        expect(code("spawnSync('npx', ['vite', '--no-install'])\n")).toBe(1);
        expect(code("spawnSync('npx', ['vite'])\n")).toBe(1);
        expect(code('execFileSync("npx", [\n    "--no-install",\n    "vite",\n])\n')).toBe(0);
        expect(code('execFileSync("npx", [\n    "vite",\n])\n')).toBe(1);
        expect(code("spawn('npm', ['exec', '--no', '--', 'vite'])\n")).toBe(0);
        expect(code("spawn('npm', ['exec', '--', 'vite'])\n")).toBe(1);
        expect(code("spawn('npm', ['run', 'build'])\n")).toBe(0);
    });

    it('names the line a call starts on', () => {
        expect(
            scriptsOnProblems('run.mjs', "const a = 1;\nspawn('npx', [\n    'vite',\n]);\n")[0]
        ).toMatch(/^run\.mjs:2 /);
    });
});

describe('the review of the shell reading', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const held = ['--ignore', '-scripts --allow', '-git=none --allow', '-remote=none'].join('');
    const at = (line: string) => scriptsOnProblems('ci.yml', `run: ${line}\n`).length;
    const linesIn = (path: string, text: string) =>
        scriptsOnProblems(path, text).map((problem) => /^[^:]+:(\d+)/.exec(problem)?.[1]);

    it('reads a cd into a folder a workflow expression names', () => {
        expect(at('cd ${{ runner.temp }}/x && npm ci')).toBe(1);
        expect(at('cd "${{ runner.temp }}/x" && npm ci')).toBe(1);
        expect(at('cd /tmp && cd ${{ github.workspace }} && npm ci')).toBe(0);
    });

    it('keeps a substitution inside the install it belongs to', () => {
        expect(at(`npm install --prefix "$(mktemp -d)" ${held} pkg`)).toBe(0);
        expect(at(`npm install --prefix \`mktemp -d\` ${held} pkg`)).toBe(0);
        expect(at('npm install --prefix "$(mktemp -d)" pkg')).toBe(1);
    });

    it('returns to the folder before a pushd at its popd', () => {
        expect(linesIn('a.sh', 'pushd packages/a\npopd\nnpm ci\n')).toEqual([]);
        expect(linesIn('a.sh', 'pushd /tmp\npushd packages\npopd\nnpm ci\n')).toEqual(['4']);
        expect(linesIn('a.sh', 'popd\nnpm ci\n')).toEqual(['2']);
    });

    it('ends a cd inside a subshell where the subshell ends', () => {
        expect(linesIn('a.sh', '(cd /tmp && echo hi)\nnpm ci\n')).toEqual([]);
        expect(at('(cd /tmp && echo hi); npm ci')).toBe(0);
        expect(at('(cd /tmp && npm ci)')).toBe(1);
    });

    it('moves no folder for a cd inside a heredoc body', () => {
        expect(linesIn('a.sh', "cat > x.sh <<'EOF'\ncd /tmp\nEOF\nnpm ci\n")).toEqual([]);
        const block = [
            'steps:',
            '    - run: |',
            '          cat > x.sh <<EOF',
            '          cd /tmp',
            '          EOF',
            '          npm ci',
        ];
        expect(linesIn('ci.yml', block.join('\n'))).toEqual([]);
    });

    it("reads a package's script from the package's own folder", () => {
        const manifest = '{\n    "scripts": {\n        "x": "cd ../.. && npm ci"\n    }\n}\n';
        expect(linesIn('packages/a/package.json', manifest)).toEqual([]);
        expect(linesIn('package.json', manifest)).toEqual(['3']);
    });

    it("lets a step's own working-directory win over its job's defaults, wherever they sit", () => {
        const text = [
            'jobs:',
            '    a:',
            '        steps:',
            '            - working-directory: /tmp',
            '              run: npm ci',
            '        defaults:',
            '            run:',
            '                working-directory: packages/a',
        ].join('\n');
        expect(linesIn('ci.yml', text)).toEqual(['5']);
    });

    it("stops a backslash at a block's last line from taking in the next step", () => {
        const text = [
            'steps:',
            '    - run: |',
            '          echo a \\',
            '    - working-directory: /tmp',
            '      run: npm ci',
        ].join('\n');
        expect(linesIn('ci.yml', text)).toEqual(['5']);
    });

    it('reads a list item with more than one space after its dash', () => {
        const text = ['steps:', '    -   working-directory: /tmp', '        run: npm ci'].join(
            '\n'
        );
        expect(linesIn('ci.yml', text)).toEqual(['3']);
    });

    it("finds npx after a runner's long option and its value, env -S and a cd after if", () => {
        expect(at('timeout --signal KILL 60 npx tool')).toBe(1);
        expect(at('xargs --max-args 1 npx tool')).toBe(1);
        expect(at('sudo --user root npx tool')).toBe(1);
        expect(at("env -S 'npx tool'")).toBe(1);
        expect(at('if cd /tmp; then npm ci; fi')).toBe(1);
    });
});

describe('a job that checks nothing out', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const held = ['--ignore', '-scripts --allow', '-git=none --allow', '-remote=none'].join('');
    const off = ['--ignore', '-scripts'].join('');
    const linesIn = (text: string) =>
        scriptsOnProblems('.github/workflows/ci.yml', text).map(
            (problem) => /^[^:]+:(\d+)/.exec(problem)?.[1]
        );
    const workflow = (a: string[], b: string[]) =>
        [
            'on: push',
            'jobs:',
            '    a:',
            '        steps:',
            ...a,
            '    b:',
            '        steps:',
            ...b,
        ].join('\n');

    it('holds an install there as one outside the project', () => {
        const text = workflow(
            ['            - run: npm install x'],
            ['            - uses: actions/checkout@abc # v6', '            - run: npm install x']
        );
        expect(linesIn(text)).toEqual(['5']);
    });

    it('passes the install with the flags that hold the settings, or offline', () => {
        expect(linesIn(workflow([`            - run: npm install ${held} x`], []))).toEqual([]);
        expect(
            linesIn(workflow([`            - run: npm install ${off} --offline x`], []))
        ).toEqual([]);
    });

    it('leaves a file with no jobs, such as an action, read as before', () => {
        expect(
            scriptsOnProblems('action.yml', 'runs:\n    steps:\n        - run: npm ci\n')
        ).toEqual([]);
    });
});

describe('the review of a job that checks nothing out', () => {
    const linesIn = (path: string, text: string) =>
        scriptsOnProblems(path, text).map((problem) => /^[^:]+:(\d+)/.exec(problem)?.[1]);
    const ci = (text: string) => linesIn('.github/workflows/ci.yml', text);
    const job = (...steps: string[]) =>
        ['jobs:', '    a:', '        steps:', ...steps.map((step) => `            ${step}`)].join(
            '\n'
        );

    it('holds a job outside whatever working-directory covers it', () => {
        expect(ci(job('- working-directory: sub', '  run: npm install x'))).toEqual(['5']);
        expect(
            ci(
                [
                    'defaults:',
                    '    run:',
                    '        working-directory: app',
                    job('- run: npm install x'),
                ].join('\n')
            )
        ).toEqual(['7']);
        expect(ci(job('- working-directory: ${{ github.workspace }}', '  run: npm ci'))).toEqual([
            '5',
        ]);
    });

    it('holds a cd back to the empty workspace outside too', () => {
        expect(ci(job('- run: cd "$GITHUB_WORKSPACE" && npm install x'))).toEqual(['4']);
    });

    it('holds a step before the checkout outside, and passes one after it', () => {
        expect(
            ci(job('- run: npm install x', '- uses: actions/checkout@v6', '- run: npm install y'))
        ).toEqual(['4']);
    });

    it('reads the checkout action in any case, and a quoted jobs key', () => {
        expect(ci(job('- uses: Actions/Checkout@v6', '- run: npm ci'))).toEqual([]);
        expect(ci(`"jobs":\n    a:\n        steps:\n            - run: npm ci\n`)).toEqual(['4']);
    });

    it('reads only a GitHub workflow this way', () => {
        const circle =
            'jobs:\n    build:\n        steps:\n            - checkout\n            - run: npm ci\n';
        expect(linesIn('.circleci/config.yml', circle)).toEqual([]);
        expect(linesIn('azure-pipelines.yml', job('- script: npm ci'))).toEqual([]);
    });
});

describe('a checkout given a path', () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const held = ['--ignore', '-scripts --allow', '-git=none --allow', '-remote=none'].join('');
    const ci = (...steps: string[]) =>
        scriptsOnProblems(
            '.github/workflows/ci.yml',
            [
                'jobs:',
                '    a:',
                '        steps:',
                '            - uses: actions/checkout@v6',
                '              with:',
                '                  path: src',
                ...steps.map((step) => `            ${step}`),
            ].join('\n')
        ).map((problem) => /^[^:]+:(\d+)/.exec(problem)?.[1]);

    it('holds an install at the workspace root outside the project', () => {
        expect(ci('- run: npm install x')).toEqual(['7']);
        expect(ci('- run: cd "$GITHUB_WORKSPACE" && npm install x')).toEqual(['7']);
        expect(ci(`- run: npm install ${held} x`)).toEqual([]);
    });

    it('reads a step in the folder the path names as inside the checkout', () => {
        expect(ci('- working-directory: src', '  run: npm ci')).toEqual([]);
        expect(ci('- working-directory: src/packages/a', '  run: npm ci')).toEqual([]);
        expect(ci('- working-directory: ${{ github.workspace }}/src', '  run: npm ci')).toEqual([]);
        expect(ci('- run: cd "$GITHUB_WORKSPACE/src" && npm ci')).toEqual([]);
        expect(ci('- working-directory: other', '  run: npm ci')).toEqual(['8']);
        expect(ci('- working-directory: src', '  run: cd .. && npm ci')).toEqual(['8']);
    });

    it('reads a later checkout without a path from the workspace root again', () => {
        expect(ci('- uses: actions/checkout@v6', '- run: npm ci')).toEqual([]);
    });
});

describe('the review of a checkout given a path', () => {
    const ci = (...steps: string[]) =>
        scriptsOnProblems(
            '.github/workflows/ci.yml',
            [
                'jobs:',
                '    a:',
                '        steps:',
                ...steps.map((step) => `            ${step}`),
            ].join('\n')
        ).map((problem) => /^[^:]+:(\d+)/.exec(problem)?.[1]);
    const tools = [
        '- uses: actions/checkout@v6',
        '- uses: actions/checkout@v6',
        '  with:',
        '      repository: someone/tools',
        '      path: tools',
    ];

    it('keeps the root where this repository was checked out, after another is checked out', () => {
        expect(ci(...tools, '- run: npm ci')).toEqual([]);
    });

    it("holds an install in another repository's folder outside the project", () => {
        expect(ci(...tools, '- working-directory: tools', '  run: npm ci')).toEqual(['10']);
        expect(ci(...tools, '- run: cd tools && npm ci')).toEqual(['9']);
    });

    it('reads a path only from the keys directly under with', () => {
        expect(
            ci(
                '- uses: actions/checkout@v6',
                '  with:',
                '      sparse-checkout: |',
                '          path: x',
                '- run: npm ci'
            )
        ).toEqual([]);
    });

    it('resolves a path that climbs, as the folders it is compared with are', () => {
        expect(
            ci(
                '- uses: actions/checkout@v6',
                '  with:',
                '      path: a/../src',
                '- working-directory: src',
                '  run: npm ci'
            )
        ).toEqual([]);
    });

    it('follows a relative cd from the workspace into the checkout', () => {
        const src = ['- uses: actions/checkout@v6', '  with:', '      path: src'];
        expect(ci(...src, '- run: cd src && npm ci')).toEqual([]);
        expect(ci(...src, '- run: cd other && npm ci')).toEqual(['7']);
    });
});

describe("a shell's -c command, --yes given a value, audit fix, a substitution and npm by path", () => {
    // Each refused word is built from parts, so this file holds none of them whole.
    const held = ['--ignore', '-scripts --allow', '-git=none --allow', '-remote=none'].join('');
    const at = (line: string) => scriptsOnProblems('ci.yml', `run: ${line}\n`).length;

    it('reads the command a shell runs from -c as a subshell of its own', () => {
        expect(at("sh -c 'npx tool'")).toBe(1);
        expect(at('bash -c "npm install -g x"')).toBe(1);
        expect(at("su -c 'npm i -g x'")).toBe(1);
        expect(at("sh -c 'npx --no-install tool'")).toBe(0);
        expect(at(`bash -c "npm install -g ${held} x"`)).toBe(0);
        expect(at("sh -c 'cd /tmp' && npm ci")).toBe(0);
        expect(at("sh -c 'cd /tmp && npm ci'")).toBe(1);
    });

    it('lets --yes given any value but false fetch', () => {
        expect(at('npx --no-install --yes=true tool')).toBe(1);
        expect(at('npm exec --no --yes=1 foo')).toBe(1);
        expect(at('npx --yes=false tool')).toBe(0);
        expect(at('npx --yes=0 tool')).toBe(1);
    });

    it('reads npm audit fix as an install', () => {
        expect(at('cd /tmp && npm audit fix')).toBe(1);
        expect(at('npm audit fix --prefix /tmp/x')).toBe(1);
        expect(at('npm audit fix')).toBe(0);
        expect(at('cd /tmp && npm audit')).toBe(0);
        expect(at(`cd /tmp && npm audit fix ${held}`)).toBe(0);
    });

    it('reads an install inside a substitution after cd out of the checkout', () => {
        expect(at('cd /tmp && echo $(npm ci)')).toBe(1);
        expect(at('cd /tmp && cat <(npm ci)')).toBe(1);
        expect(at('cd /tmp && echo `npm ci`')).toBe(1);
        expect(at('echo $(npm ci)')).toBe(0);
        expect(at(`cd /tmp && echo $(npm ci ${held})`)).toBe(0);
    });

    it('reads npm called by a path', () => {
        expect(at('/usr/local/bin/npm install -g x')).toBe(1);
        expect(at('cd /tmp && /usr/local/bin/npm ci')).toBe(1);
        expect(at(`/usr/local/bin/npm install -g ${held} x`)).toBe(0);
    });
});

describe('the review of the last forms', () => {
    const held = ['--ignore', '-scripts --allow', '-git=none --allow', '-remote=none'].join('');
    const at = (line: string) => scriptsOnProblems('ci.yml', `run: ${line}\n`).length;

    it('reads --yes given a value exactly as npm does, false alone stopping a fetch', () => {
        expect(at('npx --yes=FALSE tool')).toBe(1);
        expect(at('npx --yes=False tool')).toBe(1);
        expect(at('npx --yes=null tool')).toBe(1);
        expect(at('npx --yes=00 tool')).toBe(1);
        expect(at('npx --yes= tool')).toBe(1);
    });

    it('opens -c past the options and the user before it', () => {
        expect(at("su root -c 'npm i -g x'")).toBe(1);
        expect(at("su - root -c 'npm i -g x'")).toBe(1);
        expect(at("bash -e -c 'npx tool'")).toBe(1);
        expect(at("bash --login -c 'npx tool'")).toBe(1);
        expect(at("su --command 'npx tool'")).toBe(1);
    });

    it('opens -c only where the shell starts a command', () => {
        expect(at("docker run node sh -c 'cd /app && npm ci'")).toBe(0);
        expect(at(`echo "run sh -c 'npx tool' later"`)).toBe(0);
        expect(at("timeout 60 sh -c 'npx tool'")).toBe(1);
    });

    it('reads audit fix with options between its words, and not a dry run', () => {
        expect(at('npm audit --prefix /tmp/x fix')).toBe(1);
        expect(at('cd /tmp && npm audit fix --dry-run')).toBe(0);
    });

    it('follows a cd inside a substitution, and reads >( ) as one', () => {
        expect(at('echo $(cd /tmp && npm ci)')).toBe(1);
        expect(at('cd /tmp && tee >(npm ci)')).toBe(1);
        expect(at(`npm install --prefix "$(mktemp -d)" ${held} pkg`)).toBe(0);
        expect(at('echo $(cd /tmp) && npm ci')).toBe(0);
    });
});

describe('--no-yes', () => {
    const at = (line: string) => scriptsOnProblems('ci.yml', `run: ${line}\n`).length;

    it('stops a fetch as npm reads it, the last of the options deciding', () => {
        expect(at('npx --no-yes tool')).toBe(0);
        expect(at('npm exec --no-yes -- tool')).toBe(0);
        expect(at('npx --no-yes --yes tool')).toBe(1);
        expect(at('npx --yes --no-yes tool')).toBe(0);
    });
});

describe('the review of --no-yes', () => {
    const at = (line: string) => scriptsOnProblems('ci.yml', `run: ${line}\n`).length;
    const code = (text: string) => scriptsOnProblems('run.mjs', text).length;

    it('takes a following true or false as the value of a yes option, as npm does', () => {
        expect(at('npx --no-yes false tool')).toBe(1);
        expect(at('npx --no-yes=false tool')).toBe(1);
        expect(at('npx --no-yes true tool')).toBe(0);
        expect(at('npx --yes false tool')).toBe(0);
        expect(at('npx --no false tool')).toBe(1);
        expect(at('npx --no true tool')).toBe(0);
    });

    it('reads a prefix of --yes that npm expands', () => {
        expect(at('npx --no --ye tool')).toBe(1);
        expect(at('npx --no-ye tool')).toBe(0);
    });

    it('reads --no-yes the same way through npm exec and a call in code', () => {
        expect(at('npm exec --no-yes --yes -- tool')).toBe(1);
        expect(code("spawnSync('npx', ['--no-yes', 'tool'])\n")).toBe(0);
        expect(code("spawnSync('npx', ['--no-yes', 'false', 'tool'])\n")).toBe(1);
    });
});
