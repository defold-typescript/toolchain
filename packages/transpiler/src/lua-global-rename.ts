import * as ts from "typescript";
import {
  type File,
  type Identifier,
  isBlock,
  isDoStatement,
  isForInStatement,
  isForStatement,
  isFunctionDefinition,
  isFunctionExpression,
  isIdentifier,
  isRepeatStatement,
  isVariableDeclarationStatement,
  type Node,
  type Plugin,
  type SymbolId,
  type TransformationContext,
  tempSymbolId,
} from "typescript-to-lua";
import { getSymbolInfo } from "typescript-to-lua/dist/transformation/utils/symbols.js";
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
// (`transformOptionalChainWithCapture`). Such an identifier is resolved the way
// Lua resolves it, to the innermost local spelled the same in scope: the
// binding the copied reference names. Every other temporary identifier is
// spelled `____...`, never one of `spellings`.
function bindingsOfCopiedReferences(
  file: File,
  spellings: ReadonlySet<string>,
): Map<Identifier, SymbolId> {
  const found = new Map<Identifier, SymbolId>();
  const scopes: Map<string, SymbolId | undefined>[] = [new Map()];

  function declare(identifier: Identifier): void {
    scopes[scopes.length - 1]?.set(identifier.text, identifier.symbolId);
  }

  function lookup(text: string): SymbolId | undefined {
    for (let index = scopes.length - 1; index >= 0; index--) {
      const scope = scopes[index];
      if (scope?.has(text)) {
        return scope.get(text);
      }
    }
    return undefined;
  }

  function inScope(run: () => void): void {
    scopes.push(new Map());
    run();
    scopes.pop();
  }

  function visitEach(nodes: readonly Node[] | undefined): void {
    for (const node of nodes ?? []) {
      visit(node);
    }
  }

  function visit(node: Node | undefined): void {
    if (node === undefined) {
      return;
    }
    if (isIdentifier(node)) {
      if (node.symbolId === tempSymbolId && spellings.has(node.text)) {
        const symbolId = lookup(node.text);
        if (symbolId !== undefined) {
          found.set(node, symbolId);
        }
      }
      return;
    }
    if (isVariableDeclarationStatement(node)) {
      // `local function name` binds its name inside its own body.
      if (isFunctionDefinition(node)) {
        const [name] = node.left;
        if (name !== undefined) {
          declare(name);
        }
        visit(node.right[0]);
        return;
      }
      visitEach(node.right);
      for (const name of node.left) {
        declare(name);
      }
      return;
    }
    if (isFunctionExpression(node)) {
      inScope(() => {
        for (const param of node.params ?? []) {
          declare(param);
        }
        visit(node.body);
      });
      return;
    }
    if (isForStatement(node)) {
      visit(node.controlVariableInitializer);
      visit(node.limitExpression);
      visit(node.stepExpression);
      inScope(() => {
        declare(node.controlVariable);
        visit(node.body);
      });
      return;
    }
    if (isForInStatement(node)) {
      visitEach(node.expressions);
      inScope(() => {
        for (const name of node.names) {
          declare(name);
        }
        visit(node.body);
      });
      return;
    }
    // `repeat ... until` is the one loop whose condition sees the body's locals.
    if (isRepeatStatement(node)) {
      inScope(() => {
        visitEach(node.body.statements);
        visit(node.condition);
      });
      return;
    }
    if (isBlock(node) || isDoStatement(node)) {
      inScope(() => visitEach(node.statements));
      return;
    }
    forEachChild(node, visit);
  }

  visitEach(file.statements);
  return found;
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

  function rename(file: File, sourceFile: ts.SourceFile, context: TransformationContext): void {
    const used = new Set([LUALIB_LOCAL]);
    const identifiers: Identifier[] = [];
    const bound = new Map<SymbolId, string>();
    forEachLuaNode(file, (node) => {
      if (isIdentifier(node)) {
        used.add(node.text);
        identifiers.push(node);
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
    const spellings = new Set([...renamed.keys()].flatMap((symbolId) => bound.get(symbolId) ?? []));
    const copied = bindingsOfCopiedReferences(file, spellings);
    for (const identifier of identifiers) {
      const symbolId = copied.get(identifier) ?? identifier.symbolId;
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
        const file = context.superTransformNode(node)[0] as File;
        rename(file, node, context);
        return file;
      },
    },
  };

  return { plugin, luaNames };
}
