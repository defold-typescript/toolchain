import { describe, expect, test } from "bun:test";
import * as ts from "typescript";
import { couldNotResolveRequire } from "typescript-to-lua/dist/transpilation/diagnostics.js";
import { findEmittedRequires } from "./emitted-requires";
import { createTranspileSession } from "./session";
import { transpileProject } from "./transpile";

describe("createTranspileSession", () => {
  test("first update is output-equivalent to transpileProject for a single file", () => {
    const files = { "main.ts": "export const x = 1;" };
    const session = createTranspileSession();

    const sessionResult = session.update(files);
    const projectResult = transpileProject({ files });

    expect(sessionResult.lua).toEqual(projectResult.lua);
    expect(sessionResult.sourceMaps).toEqual(projectResult.sourceMaps);
    expect(sessionResult.diagnostics).toEqual(projectResult.diagnostics);
  });

  test("output-equivalent for a two-file import project", () => {
    const files = {
      "util.ts":
        "export function clamp(v: number, lo: number, hi: number): number {\n  if (v < lo) return lo;\n  if (v > hi) return hi;\n  return v;\n}\n",
      "main.ts": "import { clamp } from './util';\nexport const limit = clamp(42, 0, 100);\n",
    };
    const session = createTranspileSession();

    const sessionResult = session.update(files);
    const projectResult = transpileProject({ files });

    expect(Object.keys(sessionResult.lua).sort()).toEqual(Object.keys(projectResult.lua).sort());
    expect(sessionResult.lua).toEqual(projectResult.lua);
    expect(sessionResult.sourceMaps).toEqual(projectResult.sourceMaps);
  });

  test("output-equivalent for a script whose properties are evaluated", () => {
    const files = {
      "ribbon_trail.ts":
        "export const DEFAULT_OPTIONS = { pointCount: 50, textureTiling: false, width: 30, z: -0.5 };\n",
      "main.ts": [
        'import { defineScript } from "@defold-typescript/types";',
        'import { DEFAULT_OPTIONS } from "./ribbon_trail";',
        "",
        "export const TINT = vmath.vector4(1, 1, 1, 1);",
        "",
        "defineScript({",
        "  properties: { trail_tint: TINT, ...DEFAULT_OPTIONS, width: 40 },",
        "});",
        "",
      ].join("\n"),
    };
    const session = createTranspileSession();

    const sessionResult = session.update(files);
    const projectResult = transpileProject({ files });

    expect(projectResult.diagnostics).toEqual([]);
    expect(projectResult.companions?.["main.ts"]).toBeDefined();
    expect(sessionResult.lua).toEqual(projectResult.lua);
    expect(sessionResult.companions).toEqual(projectResult.companions);
    expect(sessionResult.diagnostics).toEqual(projectResult.diagnostics);
  });

  test("reuses the cached program: unchanged source file is the same reference", () => {
    const session = createTranspileSession();
    session.update({
      "util.ts": "export const helper = 1;\n",
      "main.ts": "import { helper } from './util';\nexport const x = helper;\n",
    });

    const before = session.getProgram()?.getSourceFile("util.ts");
    expect(before).toBeDefined();

    session.update({
      "main.ts": "import { helper } from './util';\nexport const x = helper + 1;\n",
    });

    const after = session.getProgram()?.getSourceFile("util.ts");
    expect(after).toBe(before);
  });

  test("incremental correctness: changed file updates, unchanged file byte-identical", () => {
    const session = createTranspileSession();
    const first = session.update({
      "util.ts": "export const helper = 1;\n",
      "main.ts": "import { helper } from './util';\nexport const x = helper;\n",
    });

    const second = session.update({
      "main.ts": "import { helper } from './util';\nexport const x = helper + 1;\n",
    });

    expect(second.lua["util.ts"]).toBe(first.lua["util.ts"]);
    expect(second.lua["main.ts"]).not.toBe(first.lua["main.ts"]);
    expect((second.lua["main.ts"] ?? "").length).toBeGreaterThan(0);
  });

  test("add and remove files across updates", () => {
    const session = createTranspileSession();
    session.update({
      "util.ts": "export const helper = 1;\n",
      "main.ts": "export const x = 1;\n",
    });

    const added = session.update({ "newmod.ts": "export const y = 2;\n" });
    expect(added.lua["newmod.ts"]?.length ?? 0).toBeGreaterThan(0);
    expect(added.lua["util.ts"]?.length ?? 0).toBeGreaterThan(0);

    const removed = session.update({ "util.ts": null });
    expect(removed.lua["util.ts"]).toBeUndefined();
    expect(removed.sourceMaps["util.ts"]).toBeUndefined();
    expect(removed.lua["main.ts"]?.length ?? 0).toBeGreaterThan(0);
    expect(removed.lua["newmod.ts"]?.length ?? 0).toBeGreaterThan(0);
    expect(session.getProgram()?.getSourceFile("util.ts")).toBeUndefined();
  });

  test("selects the same hsm modules as transpileProject", () => {
    const files = {
      "door.ts": [
        'import { defineMachine } from "@defold-typescript/types/hsm";',
        'export const door = defineMachine<{}, { type: "GO" }>()({',
        '  initial: "/idle",',
        '  states: { idle: { on: { GO: "/done" } }, done: {} },',
        "});",
        "",
      ].join("\n"),
    };
    const sessionResult = createTranspileSession().update(files);
    const projectResult = transpileProject({ files });

    expect(sessionResult.diagnostics).toEqual([]);
    expect(sessionResult.lua).toEqual(projectResult.lua);
    expect(Object.keys(sessionResult.libraryModules ?? {})).toEqual([
      "defold_typescript_hsm.index",
    ]);
    expect(sessionResult.libraryModules).toEqual(projectResult.libraryModules);
    expect(Object.keys(sessionResult.librarySourceMaps ?? {})).toEqual([
      "defold_typescript_hsm.index",
    ]);
    expect(sessionResult.librarySourceMaps).toEqual(projectResult.librarySourceMaps);
  });

  test("surfaces the lualib bundle on the incremental update path", () => {
    const files = { "main.ts": "export const ks = Object.keys({ a: 1, b: 2 });\n" };
    const session = createTranspileSession();

    const sessionResult = session.update(files);
    const projectResult = transpileProject({ files });

    expect(sessionResult.lua["main.ts"]).toContain('require("lualib_bundle")');
    expect(sessionResult.lualib).toBe(projectResult.lualib);
    expect(sessionResult.lualib ?? "").toContain("__TS__ObjectKeys");
  });

  test("reports a type error that names an engine type the file does not import", () => {
    const source = 'const o: { a: number } = { a: 1, target: msg.url("#x") };\nexport {};\n';
    const result = createTranspileSession().update({ "src/bad.ts": source });

    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({ file: "src/bad.ts", line: 1, column: 34 });
    expect(result.diagnostics[0]?.message).toContain("'target' does not exist in type");
  });
});

describe("path aliases", () => {
  type Aliases = Record<string, string[]>;

  // Object spread, so the helper registers a lualib feature and the bundle is emitted.
  const MATH = [
    "export function double(n: number): number {",
    "  const pair = { ...{ a: n }, b: n };",
    "  return pair.a + pair.b;",
    "}",
    "",
  ].join("\n");

  // A second module under the same name, so a require of the wrong one emits differently.
  const MATH_B = [
    "export function double(n: number): number {",
    "  const pair = { ...{ a: n }, b: n };",
    "  return pair.a + pair.b + 1;",
    "}",
    "",
  ].join("\n");

  // The exported value splits the script into a companion.
  function scriptImporting(specifier: string): string {
    return [
      'import { defineScript } from "@defold-typescript/types";',
      `import { double } from "${specifier}";`,
      "",
      "export const SCALE = double(2);",
      "",
      "defineScript({",
      "  init() {",
      "    print(double(SCALE));",
      "  },",
      "});",
      "",
    ].join("\n");
  }

  function compile(files: Record<string, string>, aliases?: Aliases) {
    return createTranspileSession({ pathAliases: () => aliases }).update(files);
  }

  // TSTL names an import's local after the specifier's last segment, so each
  // alias ends in the segment its relative twin ends in.
  function expectSameEmit(
    aliased: Record<string, string>,
    aliases: Aliases,
    relative: Record<string, string>,
  ): void {
    const viaAlias = compile(aliased, aliases);
    const viaRelative = compile(relative);

    expect(viaRelative.diagnostics).toEqual([]);
    expect(viaAlias.diagnostics).toEqual([]);
    expect(viaRelative.companions?.["src/main.ts"]).toBeDefined();
    expect(viaRelative.lualib).toBeDefined();
    expect(viaAlias.lua).toEqual(viaRelative.lua);
    expect(viaAlias.companions).toEqual(viaRelative.companions);
    expect(viaAlias.lualib).toBe(viaRelative.lualib);
  }

  test("a wildcard alias emits what the relative import emits", () => {
    expectSameEmit(
      { "src/main.ts": scriptImporting("@lib/math"), "src/lib/math.ts": MATH },
      { "@lib/*": ["./src/lib/*"] },
      { "src/main.ts": scriptImporting("./lib/math"), "src/lib/math.ts": MATH },
    );
  });

  test("an exact alias emits what the relative import emits", () => {
    expectSameEmit(
      { "src/main.ts": scriptImporting("@app/math"), "src/lib/math.ts": MATH },
      { "@app/math": ["./src/lib/math"] },
      { "src/main.ts": scriptImporting("./lib/math"), "src/lib/math.ts": MATH },
    );
  });

  test("an alias with two targets resolves to the one that exists", () => {
    expectSameEmit(
      { "src/main.ts": scriptImporting("@lib/math"), "src/lib/math.ts": MATH },
      { "@lib/*": ["./src/missing/*", "./src/lib/*"] },
      { "src/main.ts": scriptImporting("./lib/math"), "src/lib/math.ts": MATH },
    );
  });

  test("a folder target resolves to its index", () => {
    expectSameEmit(
      { "src/main.ts": scriptImporting("@app/lib"), "src/lib/index.ts": MATH },
      { "@app/lib": ["./src/lib"] },
      { "src/main.ts": scriptImporting("./lib"), "src/lib/index.ts": MATH },
    );
  });

  test("an exact key wins over a wildcard declared before it, its targets tried in order", () => {
    const modules = { "src/a/math.ts": MATH, "src/b/math.ts": MATH_B };
    expectSameEmit(
      { ...modules, "src/main.ts": scriptImporting("@lib/math") },
      { "@lib/*": ["./src/a/*"], "@lib/math": ["./src/b/math", "./src/a/math"] },
      { ...modules, "src/main.ts": scriptImporting("./b/math") },
    );
  });

  test("the wildcard key with the longest prefix wins over one declared before it", () => {
    const modules = { "src/a/lib/math.ts": MATH, "src/b/math.ts": MATH_B };
    expectSameEmit(
      { ...modules, "src/main.ts": scriptImporting("@app/lib/math") },
      { "@app/*": ["./src/a/*"], "@app/lib/*": ["./src/b/*"] },
      { ...modules, "src/main.ts": scriptImporting("./b/math") },
    );
  });

  test("an alias whose last segment differs requires the module its relative twin requires", () => {
    const viaAlias = compile(
      { "src/main.ts": scriptImporting("@config"), "src/settings.ts": MATH },
      { "@config": ["./src/settings"] },
    );
    const viaRelative = compile({
      "src/main.ts": scriptImporting("./settings"),
      "src/settings.ts": MATH,
    });
    const requires = (result: typeof viaAlias) => ({
      chunk: findEmittedRequires(result.lua["src/main.ts"] ?? ""),
      companion: findEmittedRequires(result.companions?.["src/main.ts"] ?? ""),
    });

    expect(viaRelative.diagnostics).toEqual([]);
    expect(viaAlias.diagnostics).toEqual([]);
    expect(Object.values(requires(viaRelative)).flat()).toContain("src.settings");
    expect(requires(viaAlias)).toEqual(requires(viaRelative));
    expect(viaRelative.lua["src/settings.ts"]).toBeDefined();
    expect(viaAlias.lua["src/settings.ts"]).toBe(viaRelative.lua["src/settings.ts"]);
    expect(viaRelative.lualib).toBeDefined();
    expect(viaAlias.lualib).toBe(viaRelative.lualib);
  });

  const declarationOnly: [string, Aliases | undefined, string][] = [
    ["./decl", undefined, "src/decl.d.ts"],
    ["@lib/decl", { "@lib/*": ["./src/lib/*"] }, "src/lib/decl.d.ts"],
  ];
  for (const [specifier, aliases, declaration] of declarationOnly) {
    test(`a value import of ${specifier}, a declaration with no source, keeps TSTL's one error`, () => {
      const result = compile(
        {
          "src/main.ts": `import { value } from "${specifier}";\n\nprint(value);\n`,
          [declaration]: "export declare const value: number;\n",
        },
        aliases,
      );
      const expected = ts.flattenDiagnosticMessageText(
        couldNotResolveRequire(specifier, "src/main.ts").messageText,
        "\n",
      );

      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0]?.message.replace(/\\/g, "/")).toBe(expected);
    });
  }

  test("a type-only aliased import checks and emits no require", () => {
    const result = compile(
      {
        "src/main.ts": [
          'import type { Shape } from "@lib/shapes";',
          "",
          "export const unit: Shape = { side: 1 };",
          "",
        ].join("\n"),
        "src/lib/shapes.ts": "export interface Shape {\n  side: number;\n}\n",
      },
      { "@lib/*": ["./src/lib/*"] },
    );

    expect(result.diagnostics).toEqual([]);
    expect(findEmittedRequires(result.lua["src/main.ts"] ?? "")).not.toContain("src.lib.shapes");
  });

  test("an editor script reaches its aliased helper as it reaches a relative one", () => {
    const editorScript = (specifier: string): string =>
      [
        'import { defineEditorScript } from "@defold-typescript/types/editor-script";',
        `import { hostPlatform } from "${specifier}";`,
        "",
        "export default defineEditorScript({",
        "  get_commands: () => [",
        '    { label: "Platform", locations: ["Edit"], run: () => print(hostPlatform()) },',
        "  ],",
        "});",
        "",
      ].join("\n");
    const helper = "export function hostPlatform(): string {\n  return editor.platform;\n}\n";

    const viaRelative = compile({
      "src/tools.ts": editorScript("./lib/editor-help"),
      "src/lib/editor-help.ts": helper,
    });
    const viaAlias = compile(
      { "src/tools.ts": editorScript("@lib/editor-help"), "src/lib/editor-help.ts": helper },
      { "@lib/*": ["./src/lib/*"] },
    );

    expect(viaRelative.diagnostics).toEqual([]);
    expect(viaAlias.diagnostics).toEqual([]);
    expect(viaAlias.lua).toEqual(viaRelative.lua);
  });

  for (const specifier of ["@lib/nope", "./nope"]) {
    test(`an import of ${specifier} that resolves nowhere reports one located error`, () => {
      const source = [
        'import { double } from "./lib/math";',
        `import { triple } from "${specifier}";`,
        "",
        "export const x = double(triple(1));",
        "",
      ].join("\n");
      const result = compile(
        { "src/main.ts": source, "src/lib/math.ts": MATH },
        { "@lib/*": ["./src/lib/*"] },
      );

      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0]).toMatchObject({
        file: "src/main.ts",
        line: 2,
        column: (source.split("\n")[1] ?? "").indexOf(`"${specifier}"`) + 1,
      });
      expect(result.diagnostics[0]?.message).toContain(`Cannot find module '${specifier}'`);
    });
  }

  test("a session with no aliases, or an empty map, compiles as one without the option", () => {
    const files = { "src/main.ts": scriptImporting("./lib/math"), "src/lib/math.ts": MATH };
    const plain = createTranspileSession().update(files);

    expect(compile(files, {})).toEqual(plain);
    expect(compile(files, undefined)).toEqual(plain);
  });
});
