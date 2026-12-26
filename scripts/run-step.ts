import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { jobsOf, runOf, stepsOf } from './workflow-text';

/*
 * Runs one step of a workflow as the runner does, for the tests that hold what a step does rather
 * than how it is written.
 */

const workflows = join(import.meta.dirname, '..', '.github', 'workflows');

/** What a step is given: the files in the folder it runs in, its environment and stand-ins. */
export interface Given {
    readonly files?: Readonly<Record<string, string>>;
    readonly env?: Readonly<Record<string, string>>;
    /** Shell put before the step, such as a function that stands in for a command. */
    readonly before?: string;
}

/** Runs a job's own step with bash, as the runner does, in a folder holding the files given. */
export const runStep = (
    file: string,
    job: string,
    name: string,
    { files = {}, env = {}, before = '' }: Given
) => {
    const body = jobsOf(readFileSync(join(workflows, `${file}.yml`), 'utf8')).find(
        ({ id }) => id === job
    )?.body;
    const step = stepsOf(body ?? '').find(({ text }) => text.includes(`- name: ${name}\n`));
    const script = runOf(step?.text ?? '');
    if (script === '') throw new Error(`${file}.yml has no step in ${job} named ${name}`);
    const at = mkdtempSync(join(tmpdir(), 'annotations-'));
    try {
        for (const [path, text] of Object.entries(files)) {
            mkdirSync(dirname(join(at, path)), { recursive: true });
            writeFileSync(join(at, path), text);
        }
        const { status, stdout, stderr } = spawnSync('bash', ['-e', '-c', `${before}\n${script}`], {
            cwd: at,
            encoding: 'utf8',
            env: {
                PATH: process.env['PATH'] ?? '',
                RUNNER_TEMP: at,
                GITHUB_OUTPUT: join(at, 'output'),
                GITHUB_STEP_SUMMARY: join(at, 'summary'),
                ...env,
            },
        });
        const lines = `${stdout}${stderr}`.split('\n');
        // The runner reads `::` as a command after any spaces, and `##[` anywhere in a line. A line
        // that starts with `::error::` is that one command, whatever else it holds.
        return { status, commands: lines.filter((line) => /^\s*::|##\[/.test(line)) };
    } finally {
        rmSync(at, { recursive: true, force: true });
    }
};
