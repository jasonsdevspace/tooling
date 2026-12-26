/**
 * Stops a command, printing why. In GitHub Actions, where a failed step's page shows only an exit
 * code otherwise, the first problem is marked as an error too, with how many more the log holds,
 * since GitHub shows only a few errors for one step.
 *
 * The text can quote a file's name or a line of it. GitHub reads a line that starts with `::` as a
 * command, so in Actions the error comes first, with its line ends written as GitHub reads them
 * inside a message, and commands are then turned off while the text prints.
 *
 * @param {number} status the exit code, 1 for a refusal and 2 where the command could not run
 * @param {string} said what stopped, such as `Install check failed`
 * @param {readonly string[]} problems
 * @param {string} [text] what the log shows, the problems a line each unless given
 * @returns {never}
 */
export function stop(status: number, said: string, problems: readonly string[], text?: string): never;
