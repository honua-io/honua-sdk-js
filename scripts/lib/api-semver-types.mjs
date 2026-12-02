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

function hasTrailingRestParam(decl) {
  const last = decl.parameters?.[decl.parameters.length - 1];
  return Boolean(last?.dotDotDotToken);
}

function compareCallableSignatures(meta, baseDecl, curDecl) {
  const findings = [];
  const baseReq = requiredParamCount(baseDecl);
  const curReq = requiredParamCount(curDecl);
  if (curReq > baseReq) {
    findings.push({ code: meta.narrowCode, subpath: meta.subpath, symbol: meta.symbol, message: `${meta.label} in "${meta.subpath}" increased minimum required parameters (${baseReq} -> ${curReq}).` });
  }
  if (curDecl.parameters.length < baseDecl.parameters.length && !hasTrailingRestParam(curDecl)) {
    findings.push({ code: meta.narrowCode, subpath: meta.subpath, symbol: meta.symbol, message: `${meta.label} in "${meta.subpath}" removed parameter(s) (${baseDecl.parameters.length} -> ${curDecl.parameters.length}).` });
  }
  findings.push(...compareCallableTypes(meta, baseDecl, curDecl));
  return findings;
}

function compareCallableTypes(meta, baseDecl, curDecl) {
  const findings = [];
  const sharedCount = Math.min(baseDecl.parameters.length, curDecl.parameters.length);
  for (let i = 0; i < sharedCount; i += 1) {
    const baseParam = baseDecl.parameters[i];
    const curParam = curDecl.parameters[i];
    if (!acceptsAllBaseTypes(baseParam.type, curParam.type)) {
      findings.push({ code: meta.paramCode, subpath: meta.subpath, symbol: meta.symbol, message: `${meta.label} in "${meta.subpath}" narrowed parameter ${i + 1} from "${printNodeText(baseParam.type)}" to "${printNodeText(curParam.type)}".` });
    }
  }
  if (baseDecl.type && curDecl.type && !producesSubsetOfBase(baseDecl.type, curDecl.type)) {
    findings.push({ code: meta.returnCode, subpath: meta.subpath, symbol: meta.symbol, message: `${meta.label} in "${meta.subpath}" changed return type from "${printNodeText(baseDecl.type)}" to "${printNodeText(curDecl.type)}".` });
  }
  return findings;
}

export function compareFunctionDeclarations(subpath, name, pair) {
  const baseFns = pair.base.declarations.filter((decl) => ts.isFunctionDeclaration(decl));
  const curFns = pair.current.declarations.filter((decl) => ts.isFunctionDeclaration(decl));
  if (baseFns.length === 0 || curFns.length === 0) return [];
  const meta = { subpath, symbol: name, label: `Function "${name}"`, narrowCode: "narrowed-function-signature", paramCode: "incompatible-parameter-type", returnCode: "incompatible-return-type" };
  if (baseFns.length === 1 && curFns.length === 1) {
    return compareCallableSignatures(meta, baseFns[0], curFns[0]);
  }
  const findings = [];
  for (const baseFn of baseFns) {
    const compatible = curFns.some((curFn) => compareCallableSignatures(meta, baseFn, curFn).length === 0);
    if (!compatible) {
      findings.push({ code: "removed-function-overload", subpath, symbol: name, message: `Function "${name}" in "${subpath}" removed or narrowed an overload signature.` });
    }
  }
  return findings;
}

function collectTypeElementMembers(elements) {
  const members = new Map();
  for (const member of elements) {
    if (!member.name) continue;
    const memberName = member.name.getText();
    const optional = Boolean(member.questionToken);
    const typeNode = ts.isPropertySignature(member) || ts.isMethodSignature(member) ? member.type : undefined;
    members.set(memberName, { optional, typeNode, decl: member });
  }
  return members;
}

function collectInterfaceMembers(declarations) {
  const elements = [];
  for (const decl of declarations) {
    if (ts.isInterfaceDeclaration(decl)) elements.push(...decl.members);
  }
  return collectTypeElementMembers(elements);
}

function compareInterfacePropertyType(subpath, name, entry) {
  const { memberName, baseInfo, curInfo } = entry;
  if (ts.isPropertySignature(baseInfo.decl) !== ts.isPropertySignature(curInfo.decl)) {
    return [
      {
        code: "incompatible-interface-member-type",
        subpath,
        symbol: name,
        message: `Interface "${name}" in "${subpath}" changed member "${memberName}" kind between property and method.`,
      },
    ];
  }
  if (
    ts.isPropertySignature(baseInfo.decl) &&
    ts.isPropertySignature(curInfo.decl) &&
    baseInfo.typeNode &&
    curInfo.typeNode &&
    printNodeText(baseInfo.typeNode) !== printNodeText(curInfo.typeNode)
  ) {
    return [
      {
        code: "incompatible-interface-member-type",
        subpath,
        symbol: name,
        message: `Interface "${name}" in "${subpath}" changed member "${memberName}" type from "${printNodeText(baseInfo.typeNode)}" to "${printNodeText(curInfo.typeNode)}".`,
      },
    ];
  }
  return [];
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
  if (ts.isMethodSignature(baseInfo.decl) && ts.isMethodSignature(curInfo.decl)) {
    const meta = {
      subpath,
      symbol: `${name}.${memberName}`,
      label: `Interface method "${name}.${memberName}"`,
      narrowCode: "narrowed-interface-method-signature",
      paramCode: "incompatible-interface-method-parameter-type",
      returnCode: "incompatible-interface-method-return-type",
    };
    return [...findings, ...compareCallableSignatures(meta, baseInfo.decl, curInfo.decl)];
  }
  return [...findings, ...compareInterfacePropertyType(subpath, name, entry)];
}

function compareMemberMaps(subpath, name, pair) {
  const findings = [];
  for (const [memberName, baseInfo] of pair.base) {
    const curInfo = pair.current.get(memberName);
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
  for (const [memberName, curInfo] of pair.current) {
    if (!pair.base.has(memberName) && !curInfo.optional) {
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

export function compareInterfaceDeclarations(subpath, name, pair) {
  return compareMemberMaps(subpath, name, {
    base: collectInterfaceMembers(pair.base.declarations),
    current: collectInterfaceMembers(pair.current.declarations),
  });
}

function isPrivateClassMember(member) {
  if (member.name && ts.isPrivateIdentifier(member.name)) return true;
  const modifiers = ts.canHaveModifiers(member) ? ts.getModifiers(member) : undefined;
  return Boolean(modifiers?.some((mod) => mod.kind === ts.SyntaxKind.PrivateKeyword));
}

function isStaticClassMember(member) {
  const modifiers = ts.canHaveModifiers(member) ? ts.getModifiers(member) : undefined;
  return Boolean(modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword));
}

function collectClassMembers(declarations) {
  const members = new Map();
  const constructors = [];
  for (const decl of declarations) {
    if (!ts.isClassDeclaration(decl)) continue;
    for (const member of decl.members) {
      if (isPrivateClassMember(member)) continue;
      if (ts.isConstructorDeclaration(member)) {
        constructors.push(member);
        continue;
      }
      if (!member.name) continue;
      const scope = isStaticClassMember(member) ? "static" : "instance";
      members.set(`${scope}:${member.name.getText()}`, { scope, name: member.name.getText(), node: member });
    }
  }
  return { members, constructors };
}

function compareClassConstructors(subpath, name, pair) {
  if (pair.base.length !== 1 || pair.current.length !== 1) return [];
  const meta = {
    subpath,
    symbol: `${name}.constructor`,
    label: `Constructor of "${name}"`,
    narrowCode: "narrowed-constructor-signature",
    paramCode: "incompatible-constructor-parameter-type",
    returnCode: "incompatible-constructor-return-type",
  };
  return compareCallableSignatures(meta, pair.base[0], pair.current[0]);
}

function compareSharedClassMember(subpath, name, entry) {
  const { memberName, baseMember, curMember } = entry;
  if (ts.isMethodDeclaration(baseMember) && ts.isMethodDeclaration(curMember)) {
    return compareCallableSignatures(
      {
        subpath,
        symbol: `${name}.${memberName}`,
        label: `Method "${name}.${memberName}"`,
        narrowCode: "narrowed-method-signature",
        paramCode: "incompatible-method-parameter-type",
        returnCode: "incompatible-method-return-type",
      },
      baseMember,
      curMember,
    );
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
  const baseClass = collectClassMembers(pair.base.declarations);
  const curClass = collectClassMembers(pair.current.declarations);
  const findings = [...compareClassConstructors(subpath, name, { base: baseClass.constructors, current: curClass.constructors })];
  for (const [key, baseEntry] of baseClass.members) {
    const curEntry = curClass.members.get(key);
    const memberName = baseEntry.scope === "static" ? `static ${baseEntry.name}` : baseEntry.name;
    if (!curEntry) {
      findings.push({
        code: "removed-class-member",
        subpath,
        symbol: name,
        message: `Class "${name}" in "${subpath}" removed public/protected member "${memberName}".`,
      });
      continue;
    }
    findings.push(...compareSharedClassMember(subpath, name, { memberName, baseMember: baseEntry.node, curMember: curEntry.node }));
  }
  return findings;
}

export function compareTypeAliasDeclarations(subpath, name, pair) {
  const baseAlias = pair.base.declarations.find((decl) => ts.isTypeAliasDeclaration(decl));
  const curAlias = pair.current.declarations.find((decl) => ts.isTypeAliasDeclaration(decl));
  if (!baseAlias || !curAlias) return [];
  if (ts.isTypeLiteralNode(baseAlias.type) && ts.isTypeLiteralNode(curAlias.type)) {
    return compareMemberMaps(subpath, name, {
      base: collectTypeElementMembers(baseAlias.type.members),
      current: collectTypeElementMembers(curAlias.type.members),
    });
  }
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

function compareEnumDeclarations(subpath, name, pair) {
  const findings = [];
  const baseMembers = collectEnumMembers(pair.base.declarations);
  const curMembers = collectEnumMembers(pair.current.declarations);
  for (const [memberName, baseInit] of baseMembers) {
    if (!curMembers.has(memberName)) {
      findings.push({ code: "removed-enum-member", subpath, symbol: name, message: `Enum "${name}" in "${subpath}" removed member "${memberName}".` });
      continue;
    }
    const curInit = curMembers.get(memberName);
    if (baseInit !== undefined && curInit !== baseInit) {
      findings.push({ code: "changed-enum-value", subpath, symbol: name, message: `Enum "${name}.${memberName}" in "${subpath}" changed value from ${baseInit} to ${curInit ?? "implicit"}.` });
    }
  }
  return findings;
}
export { compareEnumDeclarations };
