/*
 * Reads a workflow's text for the tests over it: its jobs, their steps and the shell a step runs.
 */

/** One step of a workflow: how far its dash is indented, and its lines. */
export interface Step {
    readonly indent: string;
    readonly text: string;
}

/**
 * A workflow's steps, each with its lines, read without comments or Windows line ends. A comment
 * after a value is dropped as well as a line of one, so a step that mentions a flag in a comment
 * is not taken for using it.
 */
export const stepsOf = (text: string): Step[] =>
    [
        ...`${text}\n`
            .replace(/\r\n/g, '\n')
            .replace(/^[ \t]*#.*\n/gm, '')
            .replace(/[ \t]+#[ \t].*$/gm, '')
            .matchAll(/^( *)- .*\n(?:\1 {2}.*\n|[ \t]*\n)*/gm),
    ].map(([step = '', indent = '']) => ({ indent, text: step }));

/** A workflow's jobs, each by its id with the lines under it, read without comments. */
export const jobsOf = (text: string) => {
    const lines = `${text}\n`
        .replace(/\r\n/g, '\n')
        .replace(/^[ \t]*#.*\n/gm, '')
        .replace(/[ \t]+#[ \t].*$/gm, '');
    const start = lines.search(/^jobs:/m);
    if (start < 0) return [];
    return lines
        .slice(start)
        .split(/^ {4}(?=[A-Za-z_][\w-]*:\s*$)/m)
        .slice(1)
        .map((block) => ({
            id: block.slice(0, block.indexOf(':')),
            body: `\n${block.slice(block.indexOf('\n') + 1)}`,
        }));
};

/**
 * The shell a step runs, read from its `run: |` block with the block's own indent taken off, so a
 * test can run it as GitHub would.
 */
export const runOf = (step: string): string => {
    const lines = step.split('\n');
    const at = lines.findIndex((line) => /^\s+run: \|\s*$/.test(line));
    if (at < 0) return '';
    const block = lines.slice(at + 1);
    const kept = block.filter((line) => line.trim() !== '');
    const indent = Math.min(...kept.map((line) => line.length - line.trimStart().length));
    return block
        .map((line) => line.slice(indent))
        .join('\n')
        .trimEnd();
};
