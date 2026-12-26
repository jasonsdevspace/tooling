import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { runStep } from './run-step';

/*
 * The release script, run against a stand-in for gh that keeps what it was
 * asked to create: the title it was given, and the notes, which are the
 * version's changelog entry with any lead paragraph above it, each paragraph
 * and list item joined into one line.
 */

const SCRIPT = join(import.meta.dirname, 'github-release.sh');

const CHANGELOG = `# Changelog

## 0.6.0

- **Faster.** It is faster.

## 0.5.0

- **Older.** Not this one.
`;

/** Runs the script in a folder of its own, and reads back what the stand-in gh was asked for. */
const release = (
    lead?: string,
    exists = false,
    title = 'ShelfLens engine 0.6.0',
    changelog = CHANGELOG
) => {
    const at = mkdtempSync(join(tmpdir(), 'github-release-'));
    try {
        writeFileSync(join(at, 'CHANGELOG.md'), changelog);
        // "release view" finds nothing, and "release create" keeps its arguments and its notes.
        const gh = join(at, 'gh');
        writeFileSync(
            gh,
            `#!/usr/bin/env bash
if [ "$2" = "view" ]; then exit ${exists ? 0 : 1}; fi
printf '%s\\n' "$@" > "${at}/args"
while [ $# -gt 0 ]; do
    if [ "$1" = "--notes-file" ]; then cp "$2" "${at}/notes"; fi
    shift
done
`
        );
        chmodSync(gh, 0o755);
        // The lead is only the one this call gives, never one the shell running the tests has set.
        const { NOTES_LEAD: _outside, ...env } = process.env;
        execFileSync('bash', [SCRIPT, 'engine-v0.6.0', '0.6.0', 'CHANGELOG.md', title], {
            cwd: at,
            encoding: 'utf8',
            env: {
                ...env,
                PATH: `${at}:${env['PATH'] ?? ''}`,
                GITHUB_STEP_SUMMARY: join(at, 'summary'),
                GITHUB_SERVER_URL: 'https://github.com',
                GITHUB_REPOSITORY: 'o/r',
                ...(lead === undefined ? {} : { NOTES_LEAD: lead }),
            },
        });
        const read = (name: string) =>
            existsSync(join(at, name)) ? readFileSync(join(at, name), 'utf8') : '';
        return { args: read('args').split('\n'), notes: read('notes'), summary: read('summary') };
    } finally {
        rmSync(at, { recursive: true, force: true });
    }
};

describe('the release on GitHub', () => {
    it('takes the title it is given, and the version entry alone as its notes', () => {
        const { args, notes } = release();
        expect(args.slice(0, 5)).toEqual([
            'release',
            'create',
            'engine-v0.6.0',
            '--title',
            'ShelfLens engine 0.6.0',
        ]);
        // The blank line before the next version's heading comes along, as it always has.
        expect(notes).toBe('- **Faster.** It is faster.\n\n');
    });

    it('puts a lead paragraph above the entry when it is given one', () => {
        const { notes } = release('Install with `npm install x@0.6.0`.');
        expect(notes).toBe(
            'Install with `npm install x@0.6.0`.\n\n- **Faster.** It is faster.\n\n'
        );
    });

    it("says on the run's page that it made the release, and links it", () => {
        expect(release().summary).toBe(
            '### Released on GitHub\n\n[ShelfLens engine 0.6.0](https://github.com/o/r/releases/tag/engine-v0.6.0), with the changelog entry as its notes.\n'
        );
    });

    it('stops where the version has an empty changelog entry, and says so', () => {
        const empty = '# Changelog\n\n## 0.6.0\n\n## 0.5.0\n\n- **Older.** Not this one.\n';
        expect(() => release(undefined, false, undefined, empty)).toThrow(
            expect.objectContaining({
                status: 1,
                stdout: '::error::the changelog entry for 0.6.0 in CHANGELOG.md is empty\n',
            })
        );
    });

    it("leaves a release that exists alone, and says so on the run's page", () => {
        const { args, summary } = release(undefined, true);
        expect(args).toEqual(['']);
        expect(summary).toBe(
            '### On GitHub\n\n[ShelfLens engine 0.6.0](https://github.com/o/r/releases/tag/engine-v0.6.0) was already released, so it was left as it is.\n'
        );
    });

    it('draws each paragraph and list item as one line, as GitHub breaks every line', () => {
        const entry = [
            "An opening paragraph wrapped at the changelog's",
            'column, over three',
            'lines.',
            '',
            '### Added',
            '',
            '- **Wrapped.** A list item wrapped onto',
            '  an indented second line.',
            '  - A nested item, wrapped',
            '    under it.',
            '    1. A numbered item nested',
            '       deeper still.',
            '* A second item.',
            '',
            '```bash',
            'npm install x@0.6.0',
            '- not an item',
            '  nor a line to join',
            '```',
            '',
            '| A table | stays |',
            '| ------- | ----- |',
            '',
            '> A quote',
            '> stays.',
            '',
            '<!-- A comment',
            'stays. -->',
            '',
        ].join('\n');
        const { notes } = release(
            'The lead.',
            false,
            undefined,
            `# Changelog\n\n## 0.6.0\n\n${entry}\n## 0.5.0\n`
        );
        expect(notes).toBe(
            [
                'The lead.',
                '',
                "An opening paragraph wrapped at the changelog's column, over three lines.",
                '',
                '### Added',
                '',
                '- **Wrapped.** A list item wrapped onto an indented second line.',
                '  - A nested item, wrapped under it.',
                '    1. A numbered item nested deeper still.',
                '* A second item.',
                '',
                '```bash',
                'npm install x@0.6.0',
                '- not an item',
                '  nor a line to join',
                '```',
                '',
                '| A table | stays |',
                '| ------- | ----- |',
                '',
                '> A quote stays.',
                '',
                '<!-- A comment',
                'stays. -->',
                '',
                '',
            ].join('\n')
        );
    });

    it('escapes the brackets of a title, so they cannot end the link to the release', () => {
        expect(release(undefined, false, 'Engine [beta] 0.6.0').summary).toContain(
            '[Engine \\[beta\\] 0.6.0](https://github.com/o/r/releases/tag/engine-v0.6.0)'
        );
    });
});

/** The notes the script creates from an entry of these lines, read back as lines. */
const unwrapped = (entry: string[]): string[] =>
    release(
        undefined,
        false,
        undefined,
        `# Changelog\n\n## 0.6.0\n\n${entry.join('\n')}\n\n## 0.5.0\n`
    )
        .notes.replace(/\n\n$/, '')
        .split('\n');

/*
 * Each entry is written as GitHub's Markdown reads it, so a line joins another only where GitHub
 * would draw the two as one run of text.
 */
describe('the lines a release joins, as GitHub reads Markdown', () => {
    it.each<[string, string[], string[]]>([
        [
            'an ordered marker that is not 1 inside a paragraph is part of its text',
            ['A paragraph wrapped before', '13. of them, and', '2) more.'],
            ['A paragraph wrapped before 13. of them, and 2) more.'],
        ],
        [
            'an ordered list goes on past its first item',
            ['1. One,', '   wrapped.', '2. Two.'],
            ['1. One, wrapped.', '2. Two.'],
        ],
        [
            'a tab before a marker',
            ['- An item', '\t- A nested item', '\t  wrapped.', '\t> A quote in it.'],
            ['- An item', '\t- A nested item wrapped.', '\t> A quote in it.'],
        ],
        [
            'a table without pipes at its edges',
            ['Name | Value', '--- | ---', 'a | b', 'c | d'],
            ['Name | Value', '--- | ---', 'a | b', 'c | d'],
        ],
        [
            'a table under a paragraph, whose last line is its header',
            ['A paragraph', 'wrapped.', 'Name | Value', ':-- | --:', 'a | b'],
            ['A paragraph wrapped.', 'Name | Value', ':-- | --:', 'a | b'],
        ],
        [
            'an indented code block',
            ['Text.', '', '    first line', '    second line', '', 'After.'],
            ['Text.', '', '    first line', '    second line', '', 'After.'],
        ],
        [
            "an indented code block in a list item, four spaces past the item's text",
            ['- An item', '', '      first line', '      second line'],
            ['- An item', '', '      first line', '      second line'],
        ],
        [
            'link reference definitions',
            ['[a]: https://a.example', '   [b]: https://b.example'],
            ['[a]: https://a.example', '   [b]: https://b.example'],
        ],
        [
            'a run of backticks with a backtick after it, which is no fence',
            ['```not`a fence', 'so this joins.'],
            ['```not`a fence so this joins.'],
        ],
        [
            'an even run of backslashes, which is no hard break',
            ['Two backslashes \\\\', 'are no break.'],
            ['Two backslashes \\\\ are no break.'],
        ],
        [
            'a hard break of two spaces or a backslash, which keeps its line',
            ['Two spaces  ', 'then a backslash\\', 'then wrapped', 'text.'],
            ['Two spaces  ', 'then a backslash\\', 'then wrapped text.'],
        ],
        [
            'a wrapped quote, and an alert marker on its own line',
            ['> A quote wrapped', '> over two lines.', '>', '> [!NOTE]', '> A note', '> wrapped.'],
            ['> A quote wrapped over two lines.', '>', '> [!NOTE]', '> A note wrapped.'],
        ],
        [
            'a tilde fence closed by a longer fence',
            ['~~~~', 'code', '~~~', 'still code', '~~~~~', 'After', 'joined.'],
            ['~~~~', 'code', '~~~', 'still code', '~~~~~', 'After joined.'],
        ],
        [
            'plus and parenthesis markers',
            ['+ A plus item', '  wrapped.', '1) A parenthesis item', '   wrapped.'],
            ['+ A plus item wrapped.', '1) A parenthesis item wrapped.'],
        ],
        [
            'setext headings',
            ['A setext', 'heading', '===', '', 'Another', '---'],
            ['A setext heading', '===', '', 'Another', '---'],
        ],
        [
            'an HTML comment on one line',
            ['<!-- One line. -->', 'A paragraph', 'wrapped.'],
            ['<!-- One line. -->', 'A paragraph wrapped.'],
        ],
    ])('%s', (_name, entry, notes) => {
        expect(unwrapped(entry)).toEqual(notes);
    });
});

describe("the release workflow's step that makes it", () => {
    it.each([
        ['1.2.3', 'false', ''],
        ['1.2.3-rc.0', 'true', ' --prerelease'],
    ])('makes %s with prerelease %s, and never passes --latest', (version, prerelease, flags) => {
        // The step's own script and the release script it calls, with only gh standing in, to say
        // what it was asked for.
        const gh = `#!/bin/sh\n[ "$2" = view ] && exit 1\necho "::notice::$*"\n`;
        expect(
            runStep('release', 'release', 'Create the GitHub release', {
                files: {
                    'bin/gh': gh,
                    'packages/config/package.json': '{"name":"@jasonsdevspace/config"}',
                    'packages/config/CHANGELOG.md': `# Changelog\n\n## ${version}\n\nA change.\n`,
                },
                env: {
                    PACKAGE: 'config',
                    VERSION: version,
                    PRERELEASE: prerelease,
                    TAG: `config-v${version}`,
                },
                before: `chmod +x bin/gh; PATH="$PWD/bin:$PATH"; scripts/github-release.sh() { bash "${SCRIPT}" "$@"; }`,
            })
        ).toEqual({
            status: 0,
            commands: [
                `::notice::release create config-v${version} --title config ${version} --notes-file notes.md${flags}`,
            ],
        });
    });
});
