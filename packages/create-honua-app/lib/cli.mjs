import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { scaffoldProject } from "./scaffold.mjs";
import { DEFAULT_TEMPLATE, PACKAGE_ROOT, TEMPLATES, playgroundLinks } from "./templates.mjs";

const USAGE = `Usage: create-honua-app [directory] [options]

Options:
  -t, --template <id>   Starter to scaffold (default: ${DEFAULT_TEMPLATE})
      --list-templates  Print the available templates and exit
      --force           Scaffold into a directory that already has files
  -h, --help            Print this message and exit
  -v, --version         Print the version and exit`;

const OPTIONS = {
  template: { type: "string", short: "t", default: DEFAULT_TEMPLATE },
  "list-templates": { type: "boolean" },
  force: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

function helpText() {
  const templates = TEMPLATES.map(({ id, summary }) => `  ${id.padEnd(12)} ${summary}`);
  return `${USAGE}\n\nTemplates:\n${templates.join("\n")}\n`;
}

function templateListing() {
  const entries = TEMPLATES.map(({ id, title, summary }) => {
    const links = playgroundLinks(id).map((link) => `  ${link.title}: ${link.url}`);
    return [`${id}: ${title}`, `  ${summary}`, ...links].join("\n");
  });
  return `${entries.join("\n")}\n`;
}

const packageVersion = () => JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8")).version;

function nextSteps({ projectName, targetRoot }, cwd) {
  const folder = path.relative(cwd, targetRoot);
  const steps = [...(folder ? [`cd ${folder}`] : []), "npm install", "npm run dev"];
  return `Created ${projectName}.\n\nNext steps:\n${steps.map((step) => `  ${step}`).join("\n")}\n`;
}

function answer(argv, cwd) {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  if (values.help) return helpText();
  if (values.version) return `${packageVersion()}\n`;
  if (values["list-templates"]) return templateListing();
  if (positionals.length > 1) throw new Error(`Unexpected extra argument: ${positionals[1]}`);
  const [directory = "honua-app"] = positionals;
  return nextSteps(scaffoldProject({ templateId: values.template, directory, force: values.force, cwd }), cwd);
}

/** Run the command. Returns the exit code, so that only the bin file touches the process. */
export function run(argv, { cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr } = {}) {
  try {
    stdout.write(answer(argv, cwd));
    return 0;
  } catch (error) {
    stderr.write(`${error.message}\n\nRun create-honua-app --help for the options.\n`);
    return 1;
  }
}
