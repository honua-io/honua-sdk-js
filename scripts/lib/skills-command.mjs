export const SKILLS_COMMAND = "npx --package @honua/sdk honua-skills";

const PACKAGE_RUNNER = String.raw`\b(?:npx|npm\s+(?:exec|x)|pnpx|(?:pnpm|yarn)\s+(?:dlx|exec)|bunx)\b`;
const SUBCOMMAND = String.raw`[ \t]+(?:list|print|install|help|--help|-h|<command>)(?![\w-])`;
const CLI_MENTION = new RegExp(String.raw`(${PACKAGE_RUNNER}[^\n\`]*?)?\bhonua-skills\b(${SUBCOMMAND})?`, "g");

/** Commands that run the skills CLI without naming the package that ships it. */
export function findUnnamedSkillsCommands(text) {
  const commands = [...text.matchAll(CLI_MENTION)].flatMap(([command, runner, subcommand = ""]) => {
    const isCommand = Boolean(runner || subcommand);
    const namesPackage = command.slice(0, command.length - subcommand.length).endsWith(SKILLS_COMMAND);
    return isCommand && !namesPackage ? [command] : [];
  });
  return [...new Set(commands)];
}
