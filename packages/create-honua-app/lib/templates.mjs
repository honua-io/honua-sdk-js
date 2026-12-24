import path from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const TEMPLATES = [
  {
    id: "vanilla-ts",
    title: "Vanilla TypeScript",
    summary: "Vite and TypeScript: a map, a filter, a count and a legend written as HTML elements.",
  },
  {
    id: "react-ts",
    title: "React TypeScript",
    summary: "Vite, React and TypeScript: the same page, with a component that reads its state through hooks.",
  },
];

export const DEFAULT_TEMPLATE = TEMPLATES[0].id;

const REPOSITORY_FOLDER = "honua-io/honua-sdk-js/tree/trunk/packages/create-honua-app/templates";

/** Addresses that open a template in a browser editor without installing anything. */
export function playgroundLinks(templateId) {
  return [
    { title: "StackBlitz", url: `https://stackblitz.com/github/${REPOSITORY_FOLDER}/${templateId}` },
    { title: "CodeSandbox", url: `https://codesandbox.io/s/github/${REPOSITORY_FOLDER}/${templateId}` },
  ];
}

/** The folder that holds a template's files inside the installed package. */
export function templateRoot(templateId) {
  if (!TEMPLATES.some(({ id }) => id === templateId)) {
    throw new Error(`Unknown template "${templateId}". Available: ${TEMPLATES.map(({ id }) => id).join(", ")}.`);
  }
  return path.join(PACKAGE_ROOT, "templates", templateId);
}
