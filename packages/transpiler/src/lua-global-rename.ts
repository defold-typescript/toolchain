import * as ts from "typescript";
import {
  type Expression,
  type File,
  type Identifier,
  isBinaryExpression,
  isCallExpression,
  isForInStatement,
  isForStatement,
  isFunctionExpression,
  isIdentifier,
  isIfStatement,
  isNilLiteral,
  isTableExpression,
  isVariableDeclarationStatement,
  type Node,
  type Plugin,
  type SymbolId,
  SyntaxKind,
  type TransformationContext,
} from "typescript-to-lua";
import { getSymbolInfo } from "typescript-to-lua/dist/transformation/utils/symbols.js";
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

// `ancestors` runs from the root to the node's parent and is only valid during
// the call.
function forEachLuaNode(root: Node, visit: (node: Node, ancestors: readonly Node[]) => void): void {
  const ancestors: Node[] = [];
  const walk = (node: Node): void => {
    visit(node, ancestors);
    ancestors.push(node);
    forEachChild(node, walk);
    ancestors.pop();
  };
  walk(root);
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

// TypeScript-to-Lua nil-checks the Lua identifier an optional chain reuses from
// its receiver or captures in a temporary, as `left and <continuation>` or `if
// left ~= nil then <continuation> end`, and a reused identifier lends only its
// text to the chain's continuation identifiers, which keep the temporary symbol
// id (`transformOptionalChainWithCapture`). A continuation therefore takes the
// final text of the identifier its own chain nil-checks: the nearest such check
// above it, since call arguments and index keys, where another chain can sit,
// are siblings of the path down to the continuation. TypeScript-to-Lua also
// places the same continuation node as the `self` argument (`params[0]`) of the
// call it makes on a chain's result (`go?.read?.()`), a call whose callee is
// itself a continuation, so a visit through that argument pairs nothing; a
// continuation passed to a runtime helper (`__TS__StringAccess(go, 0)`) is not
// shared and pairs like any other.
function nilCheckedIdentifier(
  continuation: Identifier,
  ancestors: readonly Node[],
  continuations: ReadonlySet<Identifier>,
): Identifier | undefined {
  let child: Node = continuation;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const ancestor = ancestors[i] as Node;
    if (
      isCallExpression(ancestor) &&
      ancestor.params[0] === child &&
      isIdentifier(ancestor.expression) &&
      continuations.has(ancestor.expression)
    ) {
      return undefined;
    }
    if (
      isBinaryExpression(ancestor) &&
      ancestor.operator === SyntaxKind.AndOperator &&
      ancestor.right === child &&
      isIdentifier(ancestor.left)
    ) {
      return ancestor.left;
    }
    if (isIfStatement(ancestor) && ancestor.ifBlock === child) {
      const condition = ancestor.condition;
      if (
        isBinaryExpression(condition) &&
        condition.operator === SyntaxKind.InequalityOperator &&
        isIdentifier(condition.left) &&
        isNilLiteral(condition.right)
      ) {
        return condition.left;
      }
    }
    child = ancestor;
  }
  return undefined;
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

  let continuations: Set<Identifier> | undefined;

  function rename(
    file: File,
    sourceFile: ts.SourceFile,
    context: TransformationContext,
    continuationsOfFile: ReadonlySet<Identifier>,
  ): void {
    const used = new Set([LUALIB_LOCAL]);
    const identifiers: Identifier[] = [];
    const nilChecked = new Map<Identifier, Identifier>();
    const bound = new Map<SymbolId, string>();
    const tableDefaults: SelfDefaultedTable[] = [];
    forEachLuaNode(file, (node, ancestors) => {
      if (isIdentifier(node)) {
        used.add(node.text);
        identifiers.push(node);
        if (continuationsOfFile.has(node)) {
          const checked = nilCheckedIdentifier(node, ancestors, continuationsOfFile);
          if (checked !== undefined) {
            nilChecked.set(node, checked);
          }
        }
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
      const name = identifier.symbolId === undefined ? undefined : renamed.get(identifier.symbolId);
      if (name !== undefined) {
        identifier.text = name;
      }
    }
    for (const [continuation, checked] of nilChecked) {
      continuation.text = checked.text;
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
        const continuationsOfFile = new Set<Identifier>();
        continuations = continuationsOfFile;
        const file = context.superTransformNode(node)[0] as File;
        continuations = undefined;
        rename(file, node, context, continuationsOfFile);
        return file;
      },
      [ts.SyntaxKind.Identifier]: (node, context) => {
        const result = context.superTransformExpression(node);
        if (isOptionalContinuation(node) && isIdentifier(result)) {
          continuations?.add(result);
        }
        return result;
      },
    },
  };

  return { plugin, luaNames };
}
