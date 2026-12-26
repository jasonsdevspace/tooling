/**
 * Marks why a command stopped as an error in GitHub Actions, where a failed step's page shows only
 * an exit code otherwise. Anywhere else it prints nothing.
 *
 * It names the first problem and says how many more the log holds, since GitHub shows only a few
 * errors for one step. A line end is written as GitHub reads one inside a message, so a file's name
 * or text stays in this error and starts no command of its own.
 *
 * @param {string} said what stopped, such as `Install check failed`
 * @param {readonly string[]} problems
 */
export function annotate(said: string, problems: readonly string[]): void;
