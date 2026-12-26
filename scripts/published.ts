import { existsSync, readdirSync, readFileSync } from 'node:fs';

/** The parts of a package's manifest the tests read. */
interface Manifest {
    readonly version: string;
    readonly private?: boolean;
    readonly engines?: { readonly node?: string };
    readonly scripts?: Readonly<Record<string, string>>;
}

const root = new URL('../packages/', import.meta.url);

/**
 * Every package this repository publishes, by its folder's name, with its manifest. Read from the
 * folders, so a package added to them is held to each rule without a list being edited.
 */
export const published = readdirSync(root)
    .filter((name) => existsSync(new URL(`${name}/package.json`, root)))
    .map((name) => ({
        name,
        manifest: JSON.parse(
            readFileSync(new URL(`${name}/package.json`, root), 'utf8')
        ) as Manifest,
    }))
    .filter(({ manifest }) => manifest.private !== true);

// A test that loops over nothing passes, so an empty list stops each file that reads it.
if (published.length === 0) throw new Error('packages/ holds no published package');
