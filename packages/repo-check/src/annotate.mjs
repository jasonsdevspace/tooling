/**
 * Marks why a command stopped as an error in GitHub Actions, where a failed step's page shows only
 * an exit code otherwise. Anywhere else it prints nothing.
 *
 * It names the first problem and says how many more the log holds, since GitHub shows only a few
 * errors for one step. A line end is written as GitHub reads one inside a message, so a file's name
 * or text stays in this error and starts no command of its own. A command calls this before it lists
 * the problems, since a line quoted there could tell GitHub to stop reading commands.
 *
 * @param {string} said what stopped, such as `Install check failed`
 * @param {readonly string[]} problems
 */
export function annotate(said, problems) {
    if (process.env['GITHUB_ACTIONS'] !== 'true') return;
    const more = problems.length > 1 ? `\n${problems.length - 1} more in this step's log` : '';
    const text = `${said}: ${problems[0] ?? ''}${more}`
        .replaceAll('%', '%25')
        .replaceAll('\r', '%0D')
        .replaceAll('\n', '%0A');
    console.error(`::error::${text}`);
}
