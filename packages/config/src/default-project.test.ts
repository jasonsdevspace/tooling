import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ESLint } from 'eslint';
import { afterAll, expect, it } from 'vitest';

import { typed } from './eslint.mjs';

/*
 * Apart from the presets' other tests, since typescript-eslint keeps the first project service a
 * process makes, and so the files named to the first preset that runs.
 */

const project = mkdtempSync(join(tmpdir(), 'config-default-'));
afterAll(() => {
    rmSync(project, { recursive: true, force: true });
});

it('the typed preset reads a file no tsconfig includes, with its types, where it is named', async () => {
    writeFileSync(
        join(project, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] })
    );
    const text = 'const later = async () => 1;\nlater();\nexport {};\n';
    const file = join(project, 'outside.ts');
    writeFileSync(file, text);
    const eslint = new ESLint({
        cwd: project,
        overrideConfigFile: true,
        overrideConfig: typed({ tsconfigRootDir: project, allowDefaultProject: ['outside.ts'] }),
    });
    const [result] = await eslint.lintText(text, { filePath: file });
    expect(result?.messages.map(({ ruleId }) => ruleId)).toContain(
        '@typescript-eslint/no-floating-promises'
    );
});
