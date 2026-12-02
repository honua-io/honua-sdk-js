import ts from "typescript";

const printer = ts.createPrinter({ removeComments: true });

function printNodeText(node) {
  if (!node) return "any";
  try {
    return printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()).replace(/\s+/g, " ").trim();
  } catch {
    return node.getText().replace(/\s+/g, " ").trim();
  }
}

function unionParts(typeNode) {
  if (!typeNode) return ["any"];
  if (ts.isParenthesizedTypeNode(typeNode)) return unionParts(typeNode.type);
  if (ts.isUnionTypeNode(typeNode)) return typeNode.types.flatMap((member) => unionParts(member));
  return [printNodeText(typeNode)];
}

/**
 * Checks whether `currentNode` accepts every type accepted by `baseNode`
 * (covariant widening: e.g. `string` -> `string | number` is compatible;
 * `string | number` -> `string` is a breaking narrowing).
 */
function acceptsAllBaseTypes(baseNode, currentNode) {
  const baseText = printNodeText(baseNode);
  const curText = printNodeText(currentNode);
  if (baseText === curText || curText === "any" || curText === "unknown") return true;
  const curSet = new Set(unionParts(currentNode));
  return unionParts(baseNode).every((part) => curSet.has(part));
}

/**
 * Checks whether `currentNode` produces a subset of `baseNode`
 * (e.g. returning `string` where `string | number` was returned is compatible).
 */
function producesSubsetOfBase(baseNode, currentNode) {
  const baseText = printNodeText(baseNode);
  const curText = printNodeText(currentNode);
  if (baseText === curText || baseText === "any" || baseText === "unknown") return true;
  const baseSet = new Set(unionParts(baseNode));
  return unionParts(currentNode).every((part) => baseSet.has(part));
}

function requiredParamCount(decl) {
  let count = 0;
  for (const param of decl.parameters ?? []) {
    if (param.questionToken || param.initializer || param.dotDotDotToken) break;
    count += 1;
  }
  return count;
}

function compareCallableSignatures(meta, baseDecl, curDecl) {
  const findings = [];
  const baseReq = requiredParamCount(baseDecl);
  const curReq = requiredParamCount(curDecl);
  if (curReq > baseReq) {
    findings.push({
      code: meta.narrowCode,
      subpath: meta.subpath,
      symbol: meta.symbol,
      message: `${meta.label} in "${meta.subpath}" increased minimum required parameters (${baseReq} -> ${curReq}).`,
    });
  }
  const sharedCount = Math.min(baseDecl.parameters.length, curDecl.parameters.length);
  for (let i = 0; i < sharedCount; i += 1) {
    const baseParam = baseDecl.parameters[i];
    const curParam = curDecl.parameters[i];
    if (!acceptsAllBaseTypes(baseParam.type, curParam.type)) {
      findings.push({
        code: meta.paramCode,
        subpath: meta.subpath,
        symbol: meta.symbol,
        message: `${meta.label} in "${meta.subpath}" narrowed parameter ${i + 1} from "${printNodeText(baseParam.type)}" to "${printNodeText(curParam.type)}".`,
      });
    }
  }
  if (baseDecl.type && curDecl.type && !producesSubsetOfBase(baseDecl.type, curDecl.type)) {
    findings.push({
      code: meta.returnCode,
      subpath: meta.subpath,
      symbol: meta.symbol,
      message: `${meta.label} in "${meta.subpath}" changed return type from "${printNodeText(baseDecl.type)}" to "${printNodeText(curDecl.type)}".`,
    });
  }
  return findings;
}

export function compareFunctionDeclarations(subpath, name, pair) {
  const baseFns = pair.base.declarations.filter((decl) => ts.isFunctionDeclaration(decl));
  const curFns = pair.current.declarations.filter((decl) => ts.isFunctionDeclaration(decl));
  if (baseFns.length === 0 || curFns.length === 0) return [];
  const meta = {
    subpath,
    symbol: name,
    label: `Function "${name}"`,
    narrowCode: "narrowed-function-signature",
    paramCode: "incompatible-parameter-type",
    returnCode: "incompatible-return-type",
  };
  if (baseFns.length === 1 && curFns.length === 1) {
    return compareCallableSignatures(meta, baseFns[0], curFns[0]);
  }
  const baseMin = Math.min(...baseFns.map(requiredParamCount));
  const curMin = Math.min(...curFns.map(requiredParamCount));
  return curMin > baseMin
    ? [
        {
          code: "narrowed-function-signature",
          subpath,
          symbol: name,
          message: `Function "${name}" in "${subpath}" increased minimum required parameters (${baseMin} -> ${curMin}).`,
        },
      ]
    : [];
}

function collectInterfaceMembers(declarations) {
  const members = new Map();
  for (const decl of declarations) {
    if (!ts.isInterfaceDeclaration(decl)) continue;
    for (const member of decl.members) {
      if (!member.name) continue;
      const memberName = member.name.getText();
      const optional = Boolean(member.questionToken);
      const typeNode = ts.isPropertySignature(member) || ts.isMethodSignature(member) ? member.type : undefined;
      members.set(memberName, { optional, typeNode, decl: member });
    }
  }
  return members;
}

function compareSharedInterfaceMember(subpath, name, entry) {
  const { memberName, baseInfo, curInfo } = entry;
  const findings = [];
  if (baseInfo.optional && !curInfo.optional) {
    findings.push({
      code: "tightened-interface-member",
      subpath,
      symbol: name,
      message: `Interface "${name}" in "${subpath}" changed optional member "${memberName}" to required.`,
    });
  }
  if (
    ts.isPropertySignature(baseInfo.decl) &&
    ts.isPropertySignature(curInfo.decl) &&
    baseInfo.typeNode &&
    curInfo.typeNode &&
    printNodeText(baseInfo.typeNode) !== printNodeText(curInfo.typeNode)
  ) {
    findings.push({
      code: "incompatible-interface-member-type",
      subpath,
      symbol: name,
      message: `Interface "${name}" in "${subpath}" changed member "${memberName}" type from "${printNodeText(baseInfo.typeNode)}" to "${printNodeText(curInfo.typeNode)}".`,
    });
  }
  return findings;
}

export function compareInterfaceDeclarations(subpath, name, pair) {
  const findings = [];
  const baseMembers = collectInterfaceMembers(pair.base.declarations);
  const curMembers = collectInterfaceMembers(pair.current.declarations);
  for (const [memberName, baseInfo] of baseMembers) {
    const curInfo = curMembers.get(memberName);
    if (!curInfo) {
      findings.push({
        code: "removed-interface-member",
        subpath,
        symbol: name,
        message: `Interface "${name}" in "${subpath}" removed member "${memberName}".`,
      });
      continue;
    }
    findings.push(...compareSharedInterfaceMember(subpath, name, { memberName, baseInfo, curInfo }));
  }
  for (const [memberName, curInfo] of curMembers) {
    if (!baseMembers.has(memberName) && !curInfo.optional) {
      findings.push({
        code: "added-required-interface-member",
        subpath,
        symbol: name,
        message: `Interface "${name}" in "${subpath}" added new required member "${memberName}".`,
      });
    }
  }
  return findings;
}

function isPrivateClassMember(member) {
  if (member.name && ts.isPrivateIdentifier(member.name)) return true;
  const modifiers = ts.canHaveModifiers(member) ? ts.getModifiers(member) : undefined;
  return Boolean(modifiers?.some((mod) => mod.kind === ts.SyntaxKind.PrivateKeyword));
}

function collectClassMembers(declarations) {
  const members = new Map();
  for (const decl of declarations) {
    if (!ts.isClassDeclaration(decl)) continue;
    for (const member of decl.members) {
      if (isPrivateClassMember(member) || !member.name) continue;
      const memberName = member.name.getText();
      members.set(memberName, member);
    }
  }
  return members;
}

function compareSharedClassMember(subpath, name, entry) {
  const { memberName, baseMember, curMember } = entry;
  if (ts.isMethodDeclaration(baseMember) && ts.isMethodDeclaration(curMember)) {
    const meta = {
      subpath,
      symbol: `${name}.${memberName}`,
      label: `Method "${name}.${memberName}"`,
      narrowCode: "narrowed-method-signature",
      paramCode: "incompatible-method-parameter-type",
      returnCode: "incompatible-method-return-type",
    };
    return compareCallableSignatures(meta, baseMember, curMember);
  }
  if (
    ts.isPropertyDeclaration(baseMember) &&
    ts.isPropertyDeclaration(curMember) &&
    baseMember.type &&
    curMember.type &&
    printNodeText(baseMember.type) !== printNodeText(curMember.type)
  ) {
    return [
      {
        code: "incompatible-class-member-type",
        subpath,
        symbol: `${name}.${memberName}`,
        message: `Class "${name}" in "${subpath}" changed property "${memberName}" type from "${printNodeText(baseMember.type)}" to "${printNodeText(curMember.type)}".`,
      },
    ];
  }
  return [];
}

export function compareClassDeclarations(subpath, name, pair) {
  const findings = [];
  const baseMembers = collectClassMembers(pair.base.declarations);
  const curMembers = collectClassMembers(pair.current.declarations);
  for (const [memberName, baseMember] of baseMembers) {
    const curMember = curMembers.get(memberName);
    if (!curMember) {
      findings.push({
        code: "removed-class-member",
        subpath,
        symbol: name,
        message: `Class "${name}" in "${subpath}" removed public/protected member "${memberName}".`,
      });
      continue;
    }
    findings.push(...compareSharedClassMember(subpath, name, { memberName, baseMember, curMember }));
  }
  return findings;
}

export function compareTypeAliasDeclarations(subpath, name, pair) {
  const baseAlias = pair.base.declarations.find((decl) => ts.isTypeAliasDeclaration(decl));
  const curAlias = pair.current.declarations.find((decl) => ts.isTypeAliasDeclaration(decl));
  if (!baseAlias || !curAlias) return [];
  if (acceptsAllBaseTypes(baseAlias.type, curAlias.type)) return [];
  return [
    {
      code: "incompatible-type-alias",
      subpath,
      symbol: name,
      message: `Type alias "${name}" in "${subpath}" changed incompatibly from "${printNodeText(baseAlias.type)}" to "${printNodeText(curAlias.type)}".`,
    },
  ];
}

function collectEnumMembers(declarations) {
  const members = new Map();
  for (const decl of declarations) {
    if (!ts.isEnumDeclaration(decl)) continue;
    for (const member of decl.members) {
      members.set(member.name.getText(), member.initializer ? printNodeText(member.initializer) : undefined);
    }
  }
  return members;
}

export function compareEnumDeclarations(subpath, name, pair) {
  const findings = [];
  const baseMembers = collectEnumMembers(pair.base.declarations);
  const curMembers = collectEnumMembers(pair.current.declarations);
  for (const [memberName, baseInit] of baseMembers) {
    if (!curMembers.has(memberName)) {
      findings.push({
        code: "removed-enum-member",
        subpath,
        symbol: name,
        message: `Enum "${name}" in "${subpath}" removed member "${memberName}".`,
      });
      continue;
    }
    const curInit = curMembers.get(memberName);
    if (baseInit !== undefined && curInit !== baseInit) {
      findings.push({
        code: "changed-enum-value",
        subpath,
        symbol: name,
        message: `Enum "${name}.${memberName}" in "${subpath}" changed value from ${baseInit} to ${curInit ?? "implicit"}.`,
      });
    }
  }
  return findings;
}
