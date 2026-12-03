import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import * as ts from "typescript";
import * as tstl from "typescript-to-lua";
import { couldNotResolveRequire } from "typescript-to-lua/dist/transpilation/diagnostics.js";
import { bundledLibraryLoweringPlugin } from "./bundled-libraries";
import { type CompanionEmitter, createCompanionEmitPlugin } from "./companion-emit";
import { editorScriptErasurePlugin } from "./editor-script-erasure";
import { findMissingJsGlobals } from "./js-runtime-globals";
import { AMBIENT_FILES, EDITOR_AMBIENT_FILES, isEditorSideSource } from "./kind-surfaces";
import { createLifecycleErasure, type LifecycleErasure } from "./lifecycle-erasure";
import { LUA_COMPILE_LIB } from "./lua-compile-lib";
import { createLuaGlobalRename, type LuaGlobalRename } from "./lua-global-rename";
import { messageDispatchLoweringPlugin } from "./message-dispatch-lowering";
import { messageGuardLoweringPlugin } from "./message-guard-lowering";
import { nativeGlobalModulesPlugin } from "./native-global-modules";
import { physicsEventGuardLoweringPlugin } from "./physics-event-guard-lowering";
import {
  collectOutputs,
  evaluatePendingProperties,
  type TranspileProjectResult,
} from "./project-output";
import { timersLoweringPlugin } from "./timers-lowering";
import { typeApplicationErasurePlugin } from "./type-application-erasure";
import { windowEventGuardLoweringPlugin } from "./window-event-guard-lowering";

export interface TranspileSession {
  update(changes: Readonly<Record<string, string | null>>): TranspileProjectResult;
  /**
   * The program of the runtime side: every source that is not editor-side, and
   * each helper those import. The CLI's companion, text-property and address
   * scans read it alone, since an editor script never splits and has no
   * properties. Undefined when the last update had no such source.
   */
  getProgram(): ts.Program | undefined;
}

const requireFromHere = createRequire(import.meta.url);

// A function rather than a const because the companion emitter, the lifecycle
// erasure and the global rename carry the state of one transpile: a shared
// instance would hand an editor rebuild the companions of the rebuild before
// it. Keep in lockstep with the library compile in project-output.ts.
function compilerOptions(
  companionEmit: CompanionEmitter,
  erasure: LifecycleErasure,
  rename: LuaGlobalRename,
  aliases: PathAliases | undefined,
  aliasResolution: tstl.Plugin,
): tstl.CompilerOptions {
  const hasAliases = aliases !== undefined && Object.keys(aliases).length > 0;
  // TypeScript takes `paths` against the host's empty current directory, so a
  // `./`-led project-relative target lands on a user key; it rejects a target
  // without the `./` while `baseUrl` is unset (TS5090). TSTL tries `paths` only
  // with a base, which `configFilePath` gives as the same project root.
  const aliasOptions: tstl.CompilerOptions = hasAliases
    ? {
        paths: Object.fromEntries(
          Object.entries(aliases).map(([key, targets]) => [key, [...targets]]),
        ),
        configFilePath: "tsconfig.json",
      }
    : {};
  return {
    ...aliasOptions,
    luaTarget: tstl.LuaTarget.Lua51,
    sourceMap: true,
    // The one Lua-compile lib, shared with the library compile; the Lua-bound
    // tsconfigs resolve to it too, so `tsc` there accepts what this accepts.
    lib: [...LUA_COMPILE_LIB],
    // Don't cross-check the seeded ambient .d.ts surface against itself; only user
    // files matter (mirrors the library compile and the editor's skipLibCheck).
    skipLibCheck: true,
    // TypeScript turns this on under its default `bundler` resolution. With it on,
    // an error that has to name a module-declared type the file does not import
    // (`Url`, `Hash`, `Vector3`) throws inside the checker, which builds a module
    // specifier from an undefined base path and the virtual host's empty current
    // directory. The virtual host reads every `package.json` as empty, so no `#`
    // import resolves with the option on or off.
    resolvePackageJsonImports: false,
    // Defold scripts are not OO: free helper functions never receive a context,
    // so suppress TSTL's implicit `self` parameter and the `_G` call-site filler.
    noImplicitSelf: true,
    luaPlugins: [
      { plugin: erasure.plugin },
      { plugin: editorScriptErasurePlugin },
      { plugin: messageGuardLoweringPlugin },
      { plugin: windowEventGuardLoweringPlugin },
      { plugin: physicsEventGuardLoweringPlugin },
      { plugin: messageDispatchLoweringPlugin },
      { plugin: timersLoweringPlugin },
      { plugin: nativeGlobalModulesPlugin },
      { plugin: bundledLibraryLoweringPlugin },
      { plugin: typeApplicationErasurePlugin },
      { plugin: companionEmit.plugin },
      ...(hasAliases ? [{ plugin: aliasResolution }] : []),
      // Last, so its `SourceFile` visitor runs outermost and renames the
      // finished Lua of every other plugin.
      { plugin: rename.plugin },
    ],
  };
}

const DECLARATION_EXTENSIONS: ReadonlySet<string> = new Set([
  ts.Extension.Dts,
  ts.Extension.Dmts,
  ts.Extension.Dcts,
]);

// TSTL walks `paths` in declaration order and requires the first key whose
// target holds a file, while TypeScript takes an exact key, then the `*` key
// with the longest prefix. Handing TSTL the user file TypeScript resolved keeps
// the require on the module the checker typed. A specifier this declines, such
// as one TypeScript resolved to a declaration, falls back to TSTL's own `paths`.
function checkedAliasResolution(host: ts.CompilerHost, userKeys: ReadonlySet<string>): tstl.Plugin {
  return {
    moduleResolution(specifier, requiringFile, options) {
      const importer = normalizeSlashes(requiringFile);
      if (ts.isExternalModuleNameRelative(specifier) || !userKeys.has(importer)) {
        return undefined;
      }
      const { resolvedModule } = ts.resolveModuleName(specifier, importer, options, host);
      if (resolvedModule === undefined || DECLARATION_EXTENSIONS.has(resolvedModule.extension)) {
        return undefined;
      }
      const target = normalizeSlashes(resolvedModule.resolvedFileName);
      if (!userKeys.has(target)) {
        return undefined;
      }
      // TSTL joins only a `./`- or `../`-led result onto the requiring file's folder.
      const relative = path.posix.relative(path.posix.dirname(importer), target);
      return relative.startsWith("../") ? relative : `./${relative}`;
    },
  };
}

function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/");
}

interface CollectorFile {
  outPath: string;
  sourceFiles: ts.SourceFile[];
  lua?: string;
  luaSourceMap?: string;
}

function createOutputCollector(): { writeFile: ts.WriteFileCallback; files: CollectorFile[] } {
  const files: CollectorFile[] = [];
  const writeFile: ts.WriteFileCallback = (fileName, data, _bom, _onError, sourceFiles = []) => {
    let file = files.find((f) => f.sourceFiles.some((s) => sourceFiles.includes(s)));
    if (!file) {
      file = { outPath: fileName, sourceFiles: [...sourceFiles] };
      files.push(file);
    } else {
      for (const s of sourceFiles) {
        if (!file.sourceFiles.includes(s)) {
          file.sourceFiles.push(s);
        }
      }
    }
    if (fileName.endsWith(".lua")) {
      file.lua = data;
    } else if (fileName.endsWith(".lua.map")) {
      file.luaSourceMap = data;
    }
  };
  return { writeFile, files };
}

interface SideEmit {
  readonly program: ts.Program;
  readonly files: readonly CollectorFile[];
  readonly reported: readonly ts.Diagnostic[];
  readonly companions: ReadonlyMap<string, string>;
}

// One check surface: its own declarations, host and previous program, so a
// rebuild reuses only the program that saw the same declarations.
interface Side {
  program: ts.Program | undefined;
  readonly ambientKeys: readonly string[];
  readonly host: ts.CompilerHost;
  forget(fileName: string): void;
}

export interface TranspileSessionOptions {
  /**
   * Whether a declaration file describes code only the game runtime loads, such
   * as a native extension's namespace. Such a file stays off the editor side.
   * Called with the forward-slash form of the name.
   */
  readonly isRuntimeOnly?: (fileName: string) => boolean;
  /**
   * The project's own tsconfig `paths` aliases, each target project-relative
   * with forward slashes and a leading `./`. Read on every update, so a
   * long-lived session follows a tsconfig edit.
   */
  readonly pathAliases?: () => PathAliases | undefined;
}

export type PathAliases = Readonly<Record<string, readonly string[]>>;

const UNRESOLVED_MODULE_CODES: ReadonlySet<number> = new Set([2307, 2792]);

function stringLiteralAt(sourceFile: ts.SourceFile, start: number): string | undefined {
  let found: string | undefined;
  const visit = (node: ts.Node): void => {
    if (found !== undefined || start < node.pos || start >= node.end) {
      return;
    }
    if (ts.isStringLiteralLike(node) && node.getStart(sourceFile) === start) {
      found = node.text;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

// TSTL reports an import it cannot resolve with no position, beside the located
// error TypeScript gave the same import. Keep TypeScript's alone; a require only
// TSTL failed to resolve still reports.
function withoutDuplicateUnresolvedRequires(
  program: ts.Program,
  checked: readonly ts.Diagnostic[],
  transpiled: readonly ts.Diagnostic[],
): ts.Diagnostic[] {
  const projectRoot = tstl.getProjectRoot(program);
  const covered = new Set<string>();
  for (const { code, file, start } of checked) {
    if (!UNRESOLVED_MODULE_CODES.has(code) || file === undefined || start === undefined) {
      continue;
    }
    const specifier = stringLiteralAt(file, start);
    if (specifier === undefined) {
      continue;
    }
    const duplicate = couldNotResolveRequire(
      specifier,
      path.relative(projectRoot, file.fileName),
    ).messageText;
    covered.add(normalizeSlashes(ts.flattenDiagnosticMessageText(duplicate, "\n")));
  }
  return transpiled.filter(
    ({ code, messageText }) =>
      code !== couldNotResolveRequire.code ||
      !covered.has(normalizeSlashes(ts.flattenDiagnosticMessageText(messageText, "\n"))),
  );
}

// Every module a file names, at any depth: `import` and `export ... from`
// declarations (namespace re-exports included), `import x = require(...)`,
// dynamic `import()`, and `import("...")` types.
function moduleSpecifiers(sourceFile: ts.SourceFile): string[] {
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      specifiers.push(node.argument.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers;
}

export function createTranspileSession(options: TranspileSessionOptions = {}): TranspileSession {
  const isRuntimeOnly = options.isRuntimeOnly ?? (() => false);
  const userFiles = new Map<string, string>();
  const libCache = new Map<string, ts.SourceFile>();

  function createSide(ambient: Readonly<Record<string, string>>): Side {
    const sourceFileCache = new Map<string, ts.SourceFile>();

    function mergedContent(normalized: string): string | undefined {
      if (userFiles.has(normalized)) {
        return userFiles.get(normalized);
      }
      return ambient[normalized];
    }

    const getSourceFile: ts.CompilerHost["getSourceFile"] = (fileName) => {
      const normalized = normalizeSlashes(fileName);
      const content = mergedContent(normalized);
      if (content !== undefined) {
        const cached = sourceFileCache.get(normalized);
        if (cached) {
          return cached;
        }
        const created = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, false);
        sourceFileCache.set(normalized, created);
        return created;
      }

      let filePath: string | undefined;
      if (fileName.startsWith("lib.")) {
        const typeScriptDir = path.dirname(requireFromHere.resolve("typescript"));
        filePath = path.join(typeScriptDir, fileName);
      }
      if (fileName.includes("language-extensions")) {
        const dtsName = fileName.replace(/(\.d)?(\.ts)$/, ".d.ts");
        filePath = path.resolve(dtsName);
      }
      if (filePath !== undefined) {
        const cached = libCache.get(fileName);
        if (cached) {
          return cached;
        }
        const fileContent = readFileSync(filePath, "utf8");
        const created = ts.createSourceFile(filePath, fileContent, ts.ScriptTarget.Latest, false);
        libCache.set(fileName, created);
        return created;
      }
      return undefined;
    };

    const host: ts.CompilerHost = {
      fileExists: (fileName) =>
        mergedContent(normalizeSlashes(fileName)) !== undefined || ts.sys.fileExists(fileName),
      getCanonicalFileName: (fileName) => fileName,
      getCurrentDirectory: () => "",
      getDefaultLibFileName: ts.getDefaultLibFileName,
      readFile: () => "",
      getNewLine: () => "\n",
      useCaseSensitiveFileNames: () => false,
      writeFile() {},
      getSourceFile,
    };

    return {
      program: undefined,
      ambientKeys: Object.keys(ambient).map(normalizeSlashes),
      host,
      forget: (fileName) => sourceFileCache.delete(fileName),
    };
  }

  const runtime = createSide(AMBIENT_FILES);
  const editor = createSide(EDITOR_AMBIENT_FILES);

  function emitSide(
    side: Side,
    userRoots: readonly string[],
    userKeys: ReadonlySet<string>,
    aliases: PathAliases | undefined,
  ): SideEmit {
    const rename = createLuaGlobalRename();
    const companionEmit = createCompanionEmitPlugin(rename);
    const erasure = createLifecycleErasure();
    const program = ts.createProgram(
      [...side.ambientKeys, ...userRoots],
      compilerOptions(
        companionEmit,
        erasure,
        rename,
        aliases,
        checkedAliasResolution(side.host, userKeys),
      ),
      side.host,
      side.program,
    );
    side.program = program;

    const preEmitDiagnostics = ts.getPreEmitDiagnostics(program);
    let collector = createOutputCollector();
    const { diagnostics: transpileDiagnostics } = new tstl.Transpiler().emit({
      program,
      writeFile: collector.writeFile,
    });
    const reported = [
      ...preEmitDiagnostics,
      ...withoutDuplicateUnresolvedRequires(program, preEmitDiagnostics, transpileDiagnostics),
    ];

    if (erasure.pending.size > 0) {
      const emitted = collectOutputs(collector.files, [], userKeys, companionEmit.companions);
      const evaluated = evaluatePendingProperties(erasure.pending, emitted);
      reported.push(...evaluated.diagnostics);
      erasure.pending.clear();
      erasure.setEvaluatedDefaults(evaluated.values);
      companionEmit.reset();
      collector = createOutputCollector();
      new tstl.Transpiler().emit({ program, writeFile: collector.writeFile });
    }

    const userSources = [...userKeys].flatMap((name) => program.getSourceFile(name) ?? []);
    reported.push(...userSources.flatMap((s) => findMissingJsGlobals(program, s)));

    return {
      program,
      files: collector.files,
      reported,
      companions: companionEmit.companions,
    };
  }

  // The user files the editor-side sources reach through their own imports and
  // re-exports. The editor program also holds every shared declaration and
  // whatever that imports, but a helper a declaration imports for a type is the
  // runtime side's.
  function editorReach(
    roots: ReadonlySet<string>,
    userKeys: ReadonlySet<string>,
    program: ts.Program,
  ): Set<string> {
    const options = program.getCompilerOptions();
    const reached = new Set<string>();
    const pending = [...roots];
    for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
      if (reached.has(name)) {
        continue;
      }
      reached.add(name);
      const sourceFile = program.getSourceFile(name);
      const specifiers = sourceFile === undefined ? [] : moduleSpecifiers(sourceFile);
      for (const specifier of specifiers) {
        const { resolvedModule } = ts.resolveModuleName(specifier, name, options, editor.host);
        const target =
          resolvedModule === undefined
            ? undefined
            : normalizeSlashes(resolvedModule.resolvedFileName);
        if (target !== undefined && userKeys.has(target)) {
          pending.push(target);
        }
      }
    }
    return reached;
  }

  // The editor side goes first: which helpers it reaches is known only from the
  // editor-side sources' imports, and every user file they reach leaves the
  // runtime side's roots. A runtime source that imports one of them pulls it
  // back in, so a helper both sides import is checked against both surfaces. A
  // declaration file describes code both VMs can load, so both sides take it as
  // a root, except one that is editor-side on its own or that `isRuntimeOnly`
  // marks. The editor side reports only on what it reaches.
  function update(changes: Readonly<Record<string, string | null>>): TranspileProjectResult {
    for (const [name, value] of Object.entries(changes)) {
      const normalized = normalizeSlashes(name);
      if (value === null) {
        userFiles.delete(normalized);
      } else {
        userFiles.set(normalized, value);
      }
      runtime.forget(normalized);
      editor.forget(normalized);
    }

    const aliases = options.pathAliases?.();
    const userKeys = new Set(userFiles.keys());
    const editorSide = new Set(
      [...userFiles].filter(([, text]) => isEditorSideSource(text)).map(([name]) => name),
    );
    const isSharedDeclaration = (name: string): boolean =>
      name.endsWith(".d.ts") && !editorSide.has(name);

    let editorReached = new Set<string>();
    let editorEmit: SideEmit | undefined;
    if (editorSide.size > 0) {
      const editorRoots = [...userKeys].filter(
        (name) => editorSide.has(name) || (isSharedDeclaration(name) && !isRuntimeOnly(name)),
      );
      editorEmit = emitSide(editor, editorRoots, userKeys, aliases);
      editorReached = editorReach(editorSide, userKeys, editorEmit.program);
    } else {
      editor.program = undefined;
    }

    const runtimeRoots = [...userKeys].filter(
      (name) => !editorReached.has(name) || isSharedDeclaration(name),
    );
    let runtimeEmit: SideEmit | undefined;
    if (runtimeRoots.length > 0) {
      runtimeEmit = emitSide(runtime, runtimeRoots, userKeys, aliases);
    } else {
      runtime.program = undefined;
    }

    // A file both programs emit takes the runtime side's chunk, and the runtime
    // side's files come last so its lualib bundle is the one kept.
    const runtimeEmitted = new Set(
      (runtimeEmit?.files ?? []).flatMap((file) => file.sourceFiles.map((s) => s.fileName)),
    );
    const editorFiles = (editorEmit?.files ?? []).filter(
      (file) =>
        file.sourceFiles.length === 0 ||
        !file.sourceFiles.some((s) => runtimeEmitted.has(s.fileName)),
    );
    const files = [...editorFiles, ...(runtimeEmit?.files ?? [])];
    const companions = new Map([
      ...(editorEmit?.companions ?? []),
      ...(runtimeEmit?.companions ?? []),
    ]);
    const editorReported = (editorEmit?.reported ?? []).filter(
      ({ file }) =>
        file === undefined || !userKeys.has(file.fileName) || editorReached.has(file.fileName),
    );
    const reported = [...editorReported, ...(runtimeEmit?.reported ?? [])];
    const diagnostics = [...ts.sortAndDeduplicateDiagnostics(reported)];
    return collectOutputs(files, diagnostics, userKeys, companions);
  }

  return {
    update,
    getProgram: () => runtime.program,
  };
}
