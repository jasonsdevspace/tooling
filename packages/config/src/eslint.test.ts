import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ESLint, type Linter } from 'eslint';
import { afterAll, describe, expect, it } from 'vitest';

import { base, tests, typed } from './eslint.mjs';
import prettier from './prettier.mjs';
import { react } from './react.mjs';

/** A project of its own, so the type-aware rules read a tsconfig that holds only the sample. */
const project = mkdtempSync(join(tmpdir(), 'config-'));
writeFileSync(
    join(project, 'tsconfig.json'),
    JSON.stringify({
        compilerOptions: { strict: true, target: 'ES2023', module: 'ESNext', noEmit: true },
        include: ['*.ts', '*.tsx', '*.mts', '*.cts'],
    })
);
afterAll(() => {
    rmSync(project, { recursive: true, force: true });
});

/** Every preset together, as a repository that takes them all would compose them. */
const all: Linter.Config[] = [
    ...base(),
    ...typed({ tsconfigRootDir: project }),
    ...react({ files: ['**/*.{tsx,jsx}'] }),
    ...tests(),
];

/** The rules that fire on `text`, read as the file at `name` inside the sample project. */
const fired = async (config: Linter.Config[], name: string, text: string) => {
    writeFileSync(join(project, name), text);
    const eslint = new ESLint({ cwd: project, overrideConfigFile: true, overrideConfig: config });
    const [result] = await eslint.lintText(text, { filePath: join(project, name) });
    return (result?.messages ?? []).map(({ ruleId, severity }) => ({ ruleId, severity }));
};

/** Whether a rule's setting is a warning, written as a word, a number or the first of a list. */
const warns = (setting: unknown) => {
    const level: unknown = Array.isArray(setting) ? setting[0] : setting;
    return level === 'warn' || level === 1;
};

describe('the presets', () => {
    it('set no rule to a warning, for any kind of file', async () => {
        const eslint = new ESLint({ cwd: project, overrideConfigFile: true, overrideConfig: all });
        for (const name of [
            'a.js',
            'a.mjs',
            'a.cjs',
            'a.jsx',
            'a.ts',
            'a.mts',
            'a.cts',
            'a.tsx',
            'a.test.ts',
            'a.test.tsx',
            'a.test.cjs',
        ]) {
            const resolved = (await eslint.calculateConfigForFile(join(project, name))) as {
                rules?: Record<string, unknown>;
            };
            const warnings = Object.entries(resolved.rules ?? {})
                .filter(([, setting]) => warns(setting))
                .map(([rule]) => `${name} ${rule}`);
            expect(warnings).toEqual([]);
        }
    });

    it('hold any code to the bug catchers at an error', async () => {
        expect(await fired(base(), 'loose.js', 'export const same = (a, b) => a == b;\n')).toEqual([
            { ruleId: 'eqeqeq', severity: 2 },
        ]);
    });

    it('catch a value compared with itself and an else if that repeats its condition', async () => {
        expect(await fired(base(), 'self.js', 'export const odd = (a) => a === a;\n')).toEqual([
            { ruleId: 'no-self-compare', severity: 2 },
        ]);
        const repeated =
            'export const pick = (a) => {\n    if (a) return 1;\n    else if (a) return 2;\n    return 3;\n};\n';
        expect(await fired(base(), 'repeat.js', repeated)).toContainEqual({
            ruleId: 'no-dupe-else-if',
            severity: 2,
        });
    });

    it('catch a return that does nothing at the end of a function', async () => {
        const text = 'export const run = (f) => {\n    f();\n    return;\n};\n';
        expect(await fired(base(), 'jump.js', text)).toEqual([
            { ruleId: 'no-useless-return', severity: 2 },
        ]);
    });

    const plain = base();
    const withTypes = [...base(), ...typed({ tsconfigRootDir: project })];
    const nested = 'if (a.b) if (a.c) if (a.d) if (a.e) if (a.f) a.g();';
    const branches = Array.from({ length: 16 }, (_, at) => `    if (a === ${at}) f();\n`).join('');
    // One sample for each rule or set of rules the README names, breaking that rule alone.
    it.each<[string, Linter.Config[], string, string, string]>([
        [
            "what ESLint's recommended set refuses",
            plain,
            'a.js',
            'no-undef',
            'export const x = missing;\n',
        ],
        [
            "what typescript-eslint's recommended set refuses",
            plain,
            'a.ts',
            '@typescript-eslint/no-explicit-any',
            'export const x = (a: any) => a;\n',
        ],
        [
            'a function with too many paths',
            plain,
            'a.js',
            'complexity',
            `export const run = (a, f) => {\n${branches}};\n`,
        ],
        [
            'blocks nested too deep',
            plain,
            'a.js',
            'max-depth',
            `export const run = (a) => {\n    ${nested}\n};\n`,
        ],
        [
            'imports out of order',
            plain,
            'a.js',
            'simple-import-sort/imports',
            "import { b } from 'b';\nimport { a } from 'a';\n\nexport const c = [a, b];\n",
        ],
        [
            'a function written as a declaration',
            plain,
            'a.js',
            'func-style',
            'export function run() {}\n',
        ],
        [
            'a callback written as a function',
            plain,
            'a.js',
            'prefer-arrow-callback',
            'export const run = (f) => f(function () {});\n',
        ],
        [
            "what typescript-eslint's type-aware set refuses",
            withTypes,
            'a.ts',
            '@typescript-eslint/no-unsafe-assignment',
            "export const text: string = JSON.parse('1');\n",
        ],
        [
            'a condition that is always true',
            withTypes,
            'a.ts',
            '@typescript-eslint/no-unnecessary-condition',
            'export const pick = (a: string[]) => (a ? 1 : 2);\n',
        ],
    ])('fail %s', async (_name, config, file, ruleId, text) => {
        expect(await fired(config, file, text)).toEqual([{ ruleId, severity: 2 }]);
    });

    it('leave out the builds, the coverage reports and the paths given, and nothing beside them', async () => {
        const eslint = new ESLint({
            cwd: project,
            overrideConfigFile: true,
            overrideConfig: base({ ignores: ['made'] }),
        });
        const left = [];
        for (const path of [
            'dist/a.js',
            'packages/a/dist/a.js',
            'coverage/a.js',
            'packages/a/coverage/a.js',
            'made/a.js',
            'src/a.js',
        ])
            if (await eslint.isPathIgnored(join(project, path))) left.push(path);
        expect(left).toEqual([
            'dist/a.js',
            'packages/a/dist/a.js',
            'coverage/a.js',
            'packages/a/coverage/a.js',
            'made/a.js',
        ]);
    });

    it('fail two imports of one module, and pass a type import kept apart', async () => {
        const twice = "import { a } from 'x';\nimport { b } from 'x';\n\nexport { a, b };\n";
        expect(await fired(base(), 'twice.ts', twice)).toContainEqual({
            ruleId: 'no-duplicate-imports',
            severity: 2,
        });
        const apart =
            "import type { A } from 'x';\nimport { b } from 'x';\n\nexport const c: A = b;\n";
        expect(await fired(base(), 'apart.ts', apart)).toEqual([]);
    });

    it('catch the value of a call that returns nothing with the type-aware rules', async () => {
        const text = 'const none = (): void => {};\nexport const got = none();\n';
        expect(
            await fired([...base(), ...typed({ tsconfigRootDir: project })], 'empty.ts', text)
        ).toContainEqual({
            ruleId: '@typescript-eslint/no-confusing-void-expression',
            severity: 2,
        });
    });

    it('fail a disable comment that gives no reason, and pass one that does', async () => {
        const bare = '// eslint-disable-next-line eqeqeq\nexport const same = (a, b) => a == b;\n';
        expect(await fired(base(), 'bare.js', bare)).toContainEqual({
            ruleId: '@eslint-community/eslint-comments/require-description',
            severity: 2,
        });
        const said =
            '// eslint-disable-next-line eqeqeq -- loose on purpose\nexport const same = (a, b) => a == b;\n';
        expect(await fired(base(), 'said.js', said)).toEqual([]);
    });

    it('read every kind of JavaScript and TypeScript file, CommonJS and module files among them', async () => {
        const bare =
            '// eslint-disable-next-line eqeqeq\nconst same = (a, b) => a == b;\nvoid same;\n';
        for (const name of ['bare.cjs', 'bare.mts', 'bare.cts', 'bare.jsx'])
            expect(await fired(base(), name, bare), name).toContainEqual({
                ruleId: '@eslint-community/eslint-comments/require-description',
                severity: 2,
            });
    });

    it('read a CommonJS file as CommonJS, with require and module.exports', async () => {
        const text = "const x = require('x');\n\nmodule.exports = x;\n";
        expect(await fired(base(), 'common.cjs', text)).toEqual([]);
    });

    it('fail a disable comment that suppresses nothing', async () => {
        const stale = '// eslint-disable-next-line eqeqeq -- once needed\nexport const one = 1;\n';
        expect(await fired(base(), 'stale.js', stale)).toEqual([{ ruleId: null, severity: 2 }]);
    });

    it('catch a promise nobody awaits with the type-aware rules', async () => {
        const text = 'const later = async () => 1;\nlater();\nexport {};\n';
        expect(
            await fired([...base(), ...typed({ tsconfigRootDir: project })], 'floating.ts', text)
        ).toContainEqual({ ruleId: '@typescript-eslint/no-floating-promises', severity: 2 });
    });

    it("hold a component's hooks to React's rules at an error", async () => {
        const text = [
            "import { useState } from 'react';",
            '',
            'export const View = ({ open }: { open: boolean }) => {',
            '    if (open) {',
            '        useState(0);',
            '    }',
            '    return null;',
            '};',
            '',
        ].join('\n');
        expect(
            await fired([...base(), ...react({ files: ['**/*.tsx'] })], 'view.tsx', text)
        ).toContainEqual({ ruleId: 'react-hooks/rules-of-hooks', severity: 2 });
    });

    it("hold a JavaScript component's hooks to React's rules, reading its markup", async () => {
        const text = [
            "import { useState } from 'react';",
            '',
            'export const View = ({ open }) => {',
            '    if (open) {',
            '        useState(0);',
            '    }',
            '    return <p>open</p>;',
            '};',
            '',
        ].join('\n');
        expect(
            await fired([...base(), ...react({ files: ['**/*.jsx'] })], 'view.jsx', text)
        ).toContainEqual({ ruleId: 'react-hooks/rules-of-hooks', severity: 2 });
    });

    it('let a test take more parameters than code does, and change nothing else for it', async () => {
        const text = 'export const row = (a, b, c, d, e) => [a, b, c, d, e];\n';
        expect(await fired(base(), 'row.js', text)).toEqual([
            { ruleId: 'max-params', severity: 2 },
        ]);
        expect(await fired([...base(), ...tests()], 'row.test.js', text)).toEqual([]);
        expect(await fired([...base(), ...tests()], 'row.test.cjs', text)).toEqual([]);
        const rules = tests().flatMap(({ rules: set }) => Object.entries(set ?? {}));
        expect(rules).toEqual([['max-params', 'off']]);
    });
});

describe('the Prettier config', () => {
    it("is the house's style", () => {
        expect(prettier).toEqual({
            semi: true,
            singleQuote: true,
            tabWidth: 4,
            trailingComma: 'es5',
            printWidth: 100,
            arrowParens: 'always',
        });
    });
});

describe('the TypeScript base', () => {
    it('turns on every strict check the house holds to, library declarations included', () => {
        const { compilerOptions } = JSON.parse(
            readFileSync(new URL('../tsconfig.base.json', import.meta.url), 'utf8')
        ) as { compilerOptions: Record<string, unknown> };
        expect(compilerOptions).toMatchObject({
            strict: true,
            noUncheckedIndexedAccess: true,
            exactOptionalPropertyTypes: true,
            noImplicitOverride: true,
            noFallthroughCasesInSwitch: true,
            noImplicitReturns: true,
            noPropertyAccessFromIndexSignature: true,
            noUnusedLocals: true,
            noUnusedParameters: true,
            verbatimModuleSyntax: true,
            isolatedModules: true,
            skipLibCheck: false,
        });
    });
});
