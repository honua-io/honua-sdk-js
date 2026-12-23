import ts from "typescript";

const PARAMETER = "{}";
/** Functions of the SDK that take an address, or the last part of one. A bare word is an address there. */
const ADDRESS_FUNCTIONS = new Set(["json", "request", "bytes", "text", "resolveUrl", "operationPath", "operationUrl"]);
/** Functions that compare text with a path and request nothing. */
const COMPARISONS = new Set(["endsWith", "startsWith", "includes", "RegExp", "replace", "replaceAll", "split"]);

const calledName = ({ expression }) =>
  ts.isPropertyAccessExpression(expression) ? expression.name.text : expression.getText();

function literalText(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (!ts.isTemplateExpression(node)) return undefined;
  return node.head.text + node.templateSpans.map(({ literal }) => PARAMETER + literal.text).join("");
}

/** What a literal says about an address, without a base it is appended to and without the query. */
function addressPart(text, isAddressArgument) {
  const part = text.replace(/^(?:\{\})+(?=\/)/, "").split("?")[0];
  if (/^\/[a-z$]/i.test(part) && !/[\s<>|\\]/.test(part)) return part;
  return isAddressArgument && /^[a-z$][\w$./{}-]*$/i.test(part) ? `/${part}` : undefined;
}

function isAddressArgument(node) {
  let argument = node;
  while (ts.isConditionalExpression(argument.parent) || ts.isParenthesizedExpression(argument.parent))
    argument = argument.parent;
  const call = argument.parent;
  return ts.isCallExpression(call) && call.arguments.includes(argument) && ADDRESS_FUNCTIONS.has(calledName(call));
}

function requestsNothing({ parent }) {
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isLiteralTypeNode(parent)) return true;
  if (ts.isCallExpression(parent))
    return parent.expression.kind === ts.SyntaxKind.ImportKeyword || COMPARISONS.has(calledName(parent));
  return ts.isNewExpression(parent) && COMPARISONS.has(parent.expression.getText());
}

/** Every address, and part of one, that a module writes. */
export function findAddresses(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.ESNext, true);
  const found = [];
  const visit = (node) => {
    const text = literalText(node);
    const address = text !== undefined && !requestsNothing(node) && addressPart(text, isAddressArgument(node));
    if (address) found.push({ address, line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The routes in the server's source: HTTP endpoints, and the methods of its gRPC services. */
export function readRoutes(source) {
  const endpoints = source.matchAll(/new\("[A-Z]+",\s*"(\/[^"]*)"/g);
  const methods = source.matchAll(/new\(Grpc,\s*"([^"]+)"/g);
  return [...endpoints, ...Array.from(methods, ([, method]) => [undefined, `/${method}`])].map(([, route]) => route);
}

const segmentsOf = (path) => path.split("/").slice(1);
const isParameter = (segment) => /^\{[^{}]*\}$/.test(segment);
const isFileName = (segment) => /\.[a-z]+$/.test(segment);

const matches = (address, route) =>
  address.length === route.length &&
  address.every(
    (segment, i) =>
      segment === route[i] ||
      (isParameter(route[i]) && isParameter(segment)) ||
      (route[i] === "{fileName}" && isFileName(segment)),
  );

/** A whole route, its first segment, or the end of a route below an address that the caller gave. */
export function createRouteCheck(routes) {
  const known = routes.map(segmentsOf);
  const roots = new Set(known.map(([root]) => root));
  return (address) => {
    const segments = segmentsOf(address);
    // A file in a store that the caller names, such as a Zarr array.
    if (segments.length === 1 && isFileName(segments[0])) return true;
    if (segments.length === 1 && roots.has(segments[0])) return true;
    return known.some((route) => matches(segments, route.slice(-segments.length)));
  };
}
