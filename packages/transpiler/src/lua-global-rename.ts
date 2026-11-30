import * as ts from "typescript";
import {
  type Expression,
  type File,
  type Identifier,
  isBinaryExpression,
  isForInStatement,
  isForStatement,
  isFunctionExpression,
  isIdentifier,
  isTableExpression,
  isVariableDeclarationStatement,
  type Node,
  type Plugin,
  type SymbolId,
  SyntaxKind,
  type TransformationContext,
} from "typescript-to-lua";
import {
  getSymbolIdOfSymbol,
  getSymbolInfo,
} from "typescript-to-lua/dist/transformation/utils/symbols.js";
import { isOptionalContinuation } from "typescript-to-lua/dist/transformation/visitors/optional-chaining.js";
import { DISPATCH_NAME } from "./message-dispatch-lowering";
import { GUARD_NAME as MESSAGE_GUARD_NAME } from "./message-guard-lowering";
import { GUARD_NAME as PHYSICS_EVENT_GUARD_NAME } from "./physics-event-guard-lowering";
import { GUARD_NAME as WINDOW_EVENT_GUARD_NAME } from "./window-event-guard-lowering";

const LANGUAGE_EXTENSIONS_SEGMENT = "@typescript-to-lua/language-extensions/";

// Globals `@defold-typescript/types` declares for TypeScript alone: a lowering
// replaces each call, so no Lua global by that name exists to reach.
const LOWERED_GLOBALS: ReadonlySet<string> = new Set([
  DISPATCH_NAME,
  MESSAGE_GUARD_NAME,
  PHYSICS_EVENT_GUARD_NAME,
  WINDOW_EVENT_GUARD_NAME,
]);

// The local the printer binds the lualib bundle to, which no file's Lua AST
// carries until it is printed.
const LUALIB_LOCAL = "____lualib";

/**
 * Whether `name` is a global the Lua runtime provides: a value the program's
 * global scope declares outside TypeScript's default library and the
 * TypeScript-to-Lua language extensions, which describe nothing at runtime. An
 * interface or type alias augmentation (`Function`) declares no value, and a
 * name a lowering replaces (`onMessage`) has no Lua global behind it.
 */
export function isRuntimeGlobal(
  program: ts.Program,
  checker: ts.TypeChecker,
  name: string,
): boolean {
  if (LOWERED_GLOBALS.has(name)) {
    return false;
  }
  const symbol = checker.resolveName(name, undefined, ts.SymbolFlags.Value, false);
  return (
    symbol?.declarations?.some((declaration) => {
      const file = declaration.getSourceFile();
      return (
        !ts.isInterfaceDeclaration(declaration) &&
        !ts.isTypeAliasDeclaration(declaration) &&
        !program.isSourceFileDefaultLibrary(file) &&
        !file.fileName.replace(/\\/g, "/").includes(LANGUAGE_EXTENSIONS_SEGMENT)
      );
    }) ?? false
  );
}

function isLuaNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).kind === "number";
}

function forEachLuaNode(root: Node, visit: (node: Node) => void): void {
  visit(root);
  forEachChild(root, (child) => forEachLuaNode(child, visit));
}

// Every position that introduces a Lua local: `local` declarations (a `local
// function` included), function parameters, and both kinds of `for` variable.
function bindersOf(node: Node): readonly Identifier[] {
  if (isVariableDeclarationStatement(node)) {
    return node.left;
  }
  if (isFunctionExpression(node)) {
    return node.params ?? [];
  }
  if (isForInStatement(node)) {
    return node.names;
  }
  if (isForStatement(node)) {
    return [node.controlVariable];
  }
  return [];
}

function freshName(text: string, used: ReadonlySet<string>): string {
  const base = `____${text}`;
  if (!used.has(base)) {
    return base;
  }
  for (let n = 1; ; n++) {
    const candidate = `${base}_${n}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
}

function forEachChild(node: Node, visit: (child: Node) => void): void {
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const element of value) {
        if (isLuaNode(element)) {
          visit(element);
        }
      }
    } else if (isLuaNode(value)) {
      visit(value);
    }
  }
}

// TypeScript-to-Lua reuses a plain reference on the left of an optional chain
// by copying its text onto the chain's continuation identifiers, which keep the
// temporary symbol id rather than the binding's
// (`transformOptionalChainWithCapture`). Each continuation identifier is
// recorded with its receiver and the text it was created with; one whose text
// later differs is such a copy, and it takes the binding TypeScript resolves the
// receiver to. One that keeps its text reads a captured temporary instead.
interface ContinuationRecord {
  readonly receiver: ts.Node;
  readonly text: string;
}

function skipOuterExpressions(node: ts.Node): ts.Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isPartiallyEmittedExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

// TypeScript-to-Lua declares an enum's table as `local E = E or ({})`. A Lua
// local is not in scope in its own initializer, so once `E` is renamed the right
// side reads a global by the chosen name; a renamed declaration keeps the table
// alone.
interface SelfDefaultedTable {
  readonly right: Expression[];
  readonly symbolId: SymbolId;
  readonly table: Expression;
}

function selfDefaultedTable(node: Node): SelfDefaultedTable | undefined {
  if (!isVariableDeclarationStatement(node) || node.left.length !== 1 || node.right === undefined) {
    return undefined;
  }
  const [binder] = node.left;
  const [value] = node.right;
  if (
    binder?.symbolId === undefined ||
    value === undefined ||
    !isBinaryExpression(value) ||
    value.operator !== SyntaxKind.OrOperator ||
    !isIdentifier(value.left) ||
    value.left.symbolId !== binder.symbolId ||
    !isTableExpression(value.right)
  ) {
    return undefined;
  }
  return { right: node.right, symbolId: binder.symbolId, table: value.right };
}

function bindingOf(
  identifier: Identifier,
  recorded: ReadonlyMap<Identifier, ContinuationRecord>,
  context: TransformationContext,
): SymbolId | undefined {
  const record = recorded.get(identifier);
  if (record === undefined || record.text === identifier.text) {
    return identifier.symbolId;
  }
  const symbol = context.checker.getSymbolAtLocation(skipOuterExpressions(record.receiver));
  return symbol === undefined ? undefined : getSymbolIdOfSymbol(context, symbol);
}

export interface LuaGlobalRename {
  readonly plugin: Plugin;
  /**
   * The Lua name of each binding the last emit renamed, by source file name and
   * TypeScript symbol. A file with no renamed binding has no entry.
   */
  readonly luaNames: ReadonlyMap<string, ReadonlyMap<ts.Symbol, string>>;
}

/**
 * Renames every Lua local the emit binds under the name of a runtime global, so
 * the Lua TypeScript-to-Lua generates there (`select(2, ...)`) and any engine
 * table reach the real global. The new name follows the TypeScript symbol, not
 * the spelling: each identifier carrying a renamed binding's symbol id takes
 * its new text in place, keeping its source position and original name for the
 * source map. Generated identifiers carry no symbol id and keep their text.
 *
 * A factory rather than a shared constant: `luaNames` belongs to one emit, and
 * the companion split of that same emit reads it.
 */
export function createLuaGlobalRename(): LuaGlobalRename {
  const luaNames = new Map<string, Map<ts.Symbol, string>>();

  let continuations: Map<Identifier, ContinuationRecord> | undefined;

  function rename(
    file: File,
    sourceFile: ts.SourceFile,
    context: TransformationContext,
    recorded: ReadonlyMap<Identifier, ContinuationRecord>,
  ): void {
    const used = new Set([LUALIB_LOCAL]);
    const identifiers: Identifier[] = [];
    const bound = new Map<SymbolId, string>();
    const tableDefaults: SelfDefaultedTable[] = [];
    forEachLuaNode(file, (node) => {
      if (isIdentifier(node)) {
        used.add(node.text);
        identifiers.push(node);
      }
      const tableDefault = selfDefaultedTable(node);
      if (tableDefault !== undefined) {
        tableDefaults.push(tableDefault);
      }
      for (const binder of bindersOf(node)) {
        if (binder.symbolId !== undefined && binder.symbolId > 0) {
          bound.set(binder.symbolId, binder.text);
        }
      }
    });

    const isGlobal = new Map<string, boolean>();
    const renamed = new Map<SymbolId, string>();
    for (const [symbolId, text] of [...bound].sort(([a], [b]) => a - b)) {
      let global = isGlobal.get(text);
      if (global === undefined) {
        global = isRuntimeGlobal(context.program, context.checker, text);
        isGlobal.set(text, global);
      }
      if (!global) {
        continue;
      }
      const name = freshName(text, used);
      used.add(name);
      renamed.set(symbolId, name);
    }

    luaNames.delete(sourceFile.fileName);
    if (renamed.size === 0) {
      return;
    }
    for (const { right, symbolId, table } of tableDefaults) {
      if (renamed.has(symbolId)) {
        right[0] = table;
      }
    }
    for (const identifier of identifiers) {
      const symbolId = bindingOf(identifier, recorded, context);
      const name = symbolId === undefined ? undefined : renamed.get(symbolId);
      if (name !== undefined) {
        identifier.text = name;
      }
    }
    const names = new Map<ts.Symbol, string>();
    for (const [symbolId, name] of renamed) {
      const info = getSymbolInfo(context, symbolId);
      if (info !== undefined) {
        names.set(info.symbol, name);
      }
    }
    luaNames.set(sourceFile.fileName, names);
  }

  const plugin: Plugin = {
    visitors: {
      [ts.SyntaxKind.SourceFile]: (node, context) => {
        const recorded = new Map<Identifier, ContinuationRecord>();
        continuations = recorded;
        const file = context.superTransformNode(node)[0] as File;
        continuations = undefined;
        rename(file, node, context, recorded);
        return file;
      },
      [ts.SyntaxKind.Identifier]: (node, context) => {
        const result = context.superTransformExpression(node);
        if (isOptionalContinuation(node) && isIdentifier(result)) {
          continuations?.set(result, { receiver: ts.getOriginalNode(node), text: result.text });
        }
        return result;
      },
    },
  };

  return { plugin, luaNames };
}
