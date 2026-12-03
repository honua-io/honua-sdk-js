import ts from "typescript";
import { collectUnsupportedPropertyNames, isAssignableObjectProperty } from "./emitter.js";

export function isSafeLayerListCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "LayerList constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "LayerList constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "map", "container", "includeHidden", "autoRefresh", "listItemCreatedFunction"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "LayerList options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `LayerList options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeTableListWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "TableList constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "TableList constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "map", "container", "tables", "autoRefresh"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "TableList options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `TableList options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeFeatureWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Feature constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Feature constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "map", "container", "graphic", "title"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Feature options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Feature options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeFeatureTemplatesWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "FeatureTemplates constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "FeatureTemplates constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "layerInfos", "container", "filterFunction", "groupBy"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "FeatureTemplates options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `FeatureTemplates options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeFeatureFormWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "FeatureForm constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "FeatureForm constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "view",
    "layer",
    "container",
    "feature",
    "fieldConfig",
    "groupDisplay",
    "headingLevel",
    "visibleElements",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "FeatureForm options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `FeatureForm options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeFeatureTableWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "FeatureTable constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "FeatureTable constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "view",
    "layer",
    "container",
    "title",
    "description",
    "actionColumnConfig",
    "attachmentsEnabled",
    "paginationEnabled",
    "objectIdField",
    "where",
    "filterGeometry",
    "filterBySelectionEnabled",
    "relatedRecordsEnabled",
    "tableTemplate",
    "visibleElements",
    "fieldConfigs",
    "editingEnabled",
    "multiSortEnabled",
    "highlightIds",
    "selectionMode",
    "rowSelectionEnabled",
    "highlightEnabled",
    "pageSize",
    "autoRefreshEnabled",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "FeatureTable options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `FeatureTable options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeFeatureSetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "FeatureSet constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "FeatureSet constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "features",
    "fields",
    "geometryType",
    "spatialReference",
    "objectIdFieldName",
    "displayFieldName",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "FeatureSet options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `FeatureSet options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeLegendWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Legend constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Legend constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "map", "layers", "container", "includeHidden", "autoRefresh"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Legend options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Legend options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafePopupWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Popup constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Popup constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "autoOpenEnabled", "dockEnabled", "dockOptions"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Popup options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Popup options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafePopupTemplateCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "PopupTemplate constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "PopupTemplate constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["title", "content", "fieldInfos", "actions", "expressionInfos", "outFields"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "PopupTemplate options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `PopupTemplate options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeSwipeWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Swipe constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Swipe constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "leadingLayers", "trailingLayers", "position"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Swipe options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Swipe options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafePrintWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Print constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Print constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "printServiceUrl", "templateOptions"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Print options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Print options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeHomeWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Home constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Home constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "viewpoint"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Home options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Home options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeBasemapToggleWidgetCompatCall(
  node: ts.NewExpression,
): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "BasemapToggle constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "BasemapToggle constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "map", "container", "nextBasemap"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "BasemapToggle options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `BasemapToggle options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeLocateWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Locate constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Locate constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "zoom", "locateProvider"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Locate options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Locate options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeScaleBarWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "ScaleBar constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "ScaleBar constructor argument is not an object literal.",
    };
  }

  const allowed = new Set(["view", "container", "unit"]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "ScaleBar options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `ScaleBar options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}

export function isSafeSearchWidgetCompatCall(node: ts.NewExpression): { ok: true } | { ok: false; reason: string } {
  const args = node.arguments;
  if (!args || args.length === 0) {
    return { ok: true };
  }
  if (args.length !== 1) {
    return {
      ok: false,
      reason: "Search constructor has more than one argument; requires manual migration.",
    };
  }

  const [arg] = args;
  if (!ts.isObjectLiteralExpression(arg)) {
    return {
      ok: false,
      reason: "Search constructor argument is not an object literal.",
    };
  }

  const allowed = new Set([
    "view",
    "container",
    "sources",
    "includeDefaultSources",
    "autoNavigate",
    "autoRefreshSources",
    "searchAllEnabled",
    "popupEnabled",
    "maxResults",
    "allPlaceholder",
    "locationEnabled",
    "resultGraphicEnabled",
  ]);
  for (const property of arg.properties) {
    if (!isAssignableObjectProperty(property)) {
      return {
        ok: false,
        reason: "Search options contain spread/method/computed property syntax; requires manual migration.",
      };
    }
  }

  const unsupported = collectUnsupportedPropertyNames(arg, allowed);
  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `Search options include unsupported properties: ${unsupported.join(", ")}; requires manual migration.`,
    };
  }

  return { ok: true };
}
