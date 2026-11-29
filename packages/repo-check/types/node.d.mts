export function nodeMismatches(files: Map<string, string>): string[];
export function nodeFiles(root: string): Map<string, string>;
/**
 * The parts of a package.json this reads, each `unknown` until looked at.
 */
export type PackageJson = {
    private?: unknown;
    engines?: {
        node?: unknown;
    };
    dependencies?: Record<string, unknown>;
    devDependencies?: Record<string, unknown>;
    overrides?: Record<string, unknown>;
};
