import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  HSM_LIBRARY,
  resolveLibrarySourceDir,
  type TranspileDiagnostic,
  transpileProject,
} from "@defold-typescript/transpiler";
import { runBuild } from "./build";
import {
  BuildFailureError,
  collectFailures,
  computeOutputRel,
  detectSourceOutputKind,
  GENERATED_BANNER,
  isFileIncluded,
  isTranspilerSource,
  libraryModuleRel,
  liveOutputs,
  lualibBundleRel,
  outputRelsForSource,
  parseBuildConfig,
  pruneAlternativeOutputs,
  readBuildConfig,
  retargetLibrarySourceMap,
  retargetSourceRoot,
  throwIfFailures,
  timersModuleRel,
  toPosix,
  writeScriptFile,
} from "./build-output";
import { INCLUDE_PARITY_FILES, INCLUDE_PARITY_PATTERNS } from "./include-parity.test-support";

// biome-ignore lint/suspicious/noTemplateCurlyInString: TypeScript's own config placeholder, written literally
const CONFIG_DIR = "${configDir}";

describe("readBuildConfig runtime-dir", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-runtime-dir-"));
    writeFileSync(path.join(cwd, "tsconfig.json"), JSON.stringify({ include: ["src/**/*.ts"] }));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  function writePackageJson(namespace: Record<string, unknown>): void {
    writeFileSync(
      path.join(cwd, "package.json"),
      JSON.stringify({ name: "game", "defold-typescript": namespace }),
    );
  }

  test("reads the folder a package.json sets", () => {
    writePackageJson({ "defold-target": "stable", "runtime-dir": "vendor/rt" });

    const config = readBuildConfig(cwd);

    expect(config.runtimeDir).toBe("vendor/rt");
    expect(lualibBundleRel(config)).toBe("vendor/rt/lualib_bundle.lua");
  });

  test("places every runtime file under lib/defold_typescript with no package.json", () => {
    const config = readBuildConfig(cwd);

    expect(lualibBundleRel(config)).toBe("lib/defold_typescript/lualib_bundle.lua");
    expect(timersModuleRel(config)).toBe("lib/defold_typescript/timers.lua");
    expect(libraryModuleRel(config, { library: HSM_LIBRARY, name: "index" })).toBe(
      "lib/defold_typescript/hsm/index.lua",
    );
  });

  test("places every runtime file under lib/defold_typescript when the key is absent", () => {
    writePackageJson({ "defold-target": "stable" });

    const config = readBuildConfig(cwd);

    expect(lualibBundleRel(config)).toBe("lib/defold_typescript/lualib_bundle.lua");
    expect(timersModuleRel(config)).toBe("lib/defold_typescript/timers.lua");
    expect(libraryModuleRel(config, { library: HSM_LIBRARY, name: "index" })).toBe(
      "lib/defold_typescript/hsm/index.lua",
    );
  });

  test("joins the folder under a configured outDir", () => {
    const config = { outDir: "out/lua", include: [], runtimeDir: "vendor/rt" };

    expect(timersModuleRel(config)).toBe("out/lua/vendor/rt/timers.lua");
    expect(libraryModuleRel(config, { library: HSM_LIBRARY, name: "async" })).toBe(
      "out/lua/vendor/rt/hsm/async.lua",
    );
  });

  test.each([
    "lib/rt.v2",
    ".rt",
    "../rt",
    "a/../b",
    "/abs/rt",
    "C:/rt",
    "a\\b",
    "a//b",
    "lib/",
    "",
  ])("rejects %p, naming the setting and the value", (value) => {
    writePackageJson({ "runtime-dir": value });

    let thrown: unknown;
    try {
      readBuildConfig(cwd);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    const message = (thrown as Error).message;
    expect(message).toContain('"defold-typescript"."runtime-dir"');
    expect(message).toContain(JSON.stringify(value));
  });
});

describe("readBuildConfig reads the config as TypeScript does", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), "defold-typescript-effective-config-")));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  function write(root: string, rel: string, contents: string): void {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, contents);
  }

  // The editor plugin's host reader gets the same two files in
  // `packages/tstl-plugin/src/build-config.test.ts` and must agree.
  test("a commented root that extends a base gives the base's outDir and include", () => {
    write(cwd, "tsconfig.json", '// root\n{ "extends": "./configs/base.json", }\n');
    write(
      cwd,
      "configs/base.json",
      JSON.stringify({ compilerOptions: { outDir: "../out/lua" }, include: ["../game/**/*.ts"] }),
    );

    expect(readBuildConfig(cwd)).toEqual({ outDir: "out/lua", include: ["game/**/*.ts"] });
  });

  test(`a ${CONFIG_DIR} include discovers the same sources and names outputs out/main.ts.script, not out/src/main.ts.script`, () => {
    const outputs: string[][] = [];
    for (const [name, include] of [
      ["config-dir", `${CONFIG_DIR}/src/**/*.ts`],
      ["control", "src/**/*.ts"],
    ] as const) {
      const root = path.join(cwd, name);
      write(
        root,
        "tsconfig.json",
        JSON.stringify({ compilerOptions: { outDir: "out" }, include: [include] }),
      );
      write(
        root,
        "src/main.ts",
        'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({});\n',
      );
      runBuild({ cwd: root });
      outputs.push(
        globSync("out/**/*.ts.script", { cwd: root })
          .map((rel) => toPosix(rel))
          .sort(),
      );
    }

    expect(outputs[0]).toEqual(["out/main.ts.script"]);
    expect(outputs[0]).toEqual(outputs[1] as string[]);
  });
});

describe("a backslash in outDir", () => {
  test("separates folders in every output and runtime path", () => {
    const config = parseBuildConfig("/project/tsconfig.json", (file) =>
      file === "/project/tsconfig.json"
        ? JSON.stringify({ compilerOptions: { outDir: "out\\lua" } })
        : undefined,
    );

    expect(computeOutputRel("src/main.ts", config, "module")).toBe("out/lua/main.lua");
    expect(lualibBundleRel(config)).toBe("out/lua/lib/defold_typescript/lualib_bundle.lua");
  });
});

describe("toPosix separator injection", () => {
  test("normalizes a Windows-separator path when sep is backslash", () => {
    expect(toPosix("src\\game\\hero.ts", "\\")).toBe("src/game/hero.ts");
  });

  test("default-separator call is unchanged (opt-in param)", () => {
    expect(toPosix("src/game/hero.ts")).toBe("src/game/hero.ts");
  });
});

describe("isTranspilerSource", () => {
  test("accepts every TypeScript input extension", () => {
    expect(isTranspilerSource("src/main.ts")).toBe(true);
    expect(isTranspilerSource("a.tsx")).toBe(true);
    expect(isTranspilerSource("b.mts")).toBe(true);
    expect(isTranspilerSource("c.cts")).toBe(true);
  });

  test("rejects generated output and non-source files", () => {
    expect(isTranspilerSource("src/main.ts.script")).toBe(false);
    expect(isTranspilerSource("src/main.ts.script.map")).toBe(false);
    expect(isTranspilerSource("game.project")).toBe(false);
    expect(isTranspilerSource("x.png")).toBe(false);
  });

  test("rejects a file bun test runs beside the module it tests", () => {
    expect(isTranspilerSource("src/a.test.ts")).toBe(false);
    expect(isTranspilerSource("src/a.ts")).toBe(true);
  });

  test("rejects every file under src/test/ and nothing beside it", () => {
    expect(isTranspilerSource("src/test/helpers.ts")).toBe(false);
    expect(isTranspilerSource("src/test/deep/b.ts")).toBe(false);
    expect(isTranspilerSource("src\\test\\c.ts")).toBe(false);
    expect(isTranspilerSource("./src/test/d.ts")).toBe(false);
    expect(isTranspilerSource("src/testing/a.ts")).toBe(true);
    expect(isTranspilerSource("src/tests/a.ts")).toBe(true);
    expect(isTranspilerSource("src/game/test/a.ts")).toBe(true);
  });

  test("normalizes backslash separators before matching", () => {
    expect(isTranspilerSource("src\\game\\hero.ts")).toBe(true);
    expect(isTranspilerSource("src\\game\\hero.ts.script")).toBe(false);
  });
});

describe("isFileIncluded", () => {
  test("anchored base dir with ** and a single trailing segment", () => {
    expect(isFileIncluded("src/main.ts", ["src/**/*.ts"])).toBe(true);
    expect(isFileIncluded("src/game/hero.ts", ["src/**/*.ts"])).toBe(true);
    expect(isFileIncluded("scripts/main.ts", ["src/**/*.ts"])).toBe(false);
  });

  test("bare **/*.ts matches any depth but only .ts", () => {
    expect(isFileIncluded("a/b/c.ts", ["**/*.ts"])).toBe(true);
    expect(isFileIncluded("foo.lua", ["**/*.ts"])).toBe(false);
  });

  test("single-segment * does not cross a directory boundary", () => {
    expect(isFileIncluded("src/main.ts", ["src/*.ts"])).toBe(true);
    expect(isFileIncluded("src/game/hero.ts", ["src/*.ts"])).toBe(false);
  });

  test("a backslash path is normalized before matching", () => {
    expect(isFileIncluded("src\\game\\hero.ts", ["src/**/*.ts"])).toBe(true);
  });

  test("a pattern starting with ./ matches the project-relative path", () => {
    expect(isFileIncluded("src/game/hero.ts", ["./src/**/*.ts"])).toBe(true);
  });

  describe("on a real tree", () => {
    let cwd: string;
    const files = ["src/main.ts", ...INCLUDE_PARITY_FILES.map((rel) => `src/real/${rel}`)];

    beforeEach(() => {
      cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-include-parity-"));
      for (const rel of files) {
        mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true });
        writeFileSync(path.join(cwd, rel), "export {};\n");
      }
    });

    afterEach(() => {
      rmSync(cwd, { recursive: true, force: true });
    });

    test.each(INCLUDE_PARITY_PATTERNS)("%s includes exactly what globSync discovers", (pattern) => {
      const discovered = new Set(globSync(pattern, { cwd }).map((rel) => toPosix(rel)));
      expect(files.filter((rel) => isFileIncluded(rel, [pattern]))).toEqual(
        files.filter((rel) => discovered.has(rel)),
      );
    });
  });
});

describe("computeOutputRel script paths", () => {
  test("no-outDir branch appends .ts.script next to the source", () => {
    expect(
      computeOutputRel("src/player.ts", { outDir: undefined, include: ["src/**/*.ts"] }, "script"),
    ).toBe("src/player.ts.script");
  });

  test("outDir branch strips the include base, then appends .ts.script", () => {
    expect(
      computeOutputRel("src/player.ts", { outDir: "out", include: ["src/**/*.ts"] }, "script"),
    ).toBe("out/player.ts.script");
  });

  test("alongside mode yields the same posix output as a posix input", () => {
    const rel = toPosix("src\\game\\hero.ts", "\\");
    expect(computeOutputRel(rel, { outDir: undefined, include: ["src/**/*.ts"] }, "script")).toBe(
      "src/game/hero.ts.script",
    );
  });

  test("outDir mode strips the includeBase only because normalization ran first", () => {
    const rel = toPosix("src\\game\\hero.ts", "\\");
    expect(computeOutputRel(rel, { outDir: "out/lua", include: ["src/**/*.ts"] }, "script")).toBe(
      "out/lua/game/hero.ts.script",
    );
  });
});

describe("detectSourceOutputKind", () => {
  test("classifies helper-only sources as modules and factory calls as components", () => {
    expect(detectSourceOutputKind("export function helper() { return 1; }")).toBe("module");
    expect(detectSourceOutputKind("export default defineScript({});")).toBe("script");
    expect(detectSourceOutputKind("export default defineGuiScript({});")).toBe("gui-script");
    expect(detectSourceOutputKind("export default defineRenderScript({});")).toBe("render-script");
  });

  test("keys on the call, not the import: imports all but calls render", () => {
    const source = [
      'import { defineScript, defineGuiScript, defineRenderScript } from "@defold-typescript/types";',
      "export default defineRenderScript({});",
    ].join("\n");
    expect(detectSourceOutputKind(source)).toBe("render-script");
  });

  test("a defineEditorScript call is an editor-script; the import alone does not decide", () => {
    expect(detectSourceOutputKind("export default defineEditorScript({});")).toBe("editor-script");
    expect(
      detectSourceOutputKind(
        'import { defineEditorScript } from "@defold-typescript/types/editor-script";\nexport const helper = 1;',
      ),
    ).toBe("module");
  });

  test("each factory in its explicit type-argument form classifies as its own kind", () => {
    expect(detectSourceOutputKind("export default defineEditorScript<S>({});")).toBe(
      "editor-script",
    );
    expect(detectSourceOutputKind("export default defineRenderScript<S>({});")).toBe(
      "render-script",
    );
    expect(detectSourceOutputKind("export default defineGuiScript<MenuSelf>({});")).toBe(
      "gui-script",
    );
    expect(detectSourceOutputKind("export default defineScript<Self>({});")).toBe("script");
  });

  test("a generic call still keys on the call, not the import", () => {
    const imports =
      'import { defineScript, defineGuiScript, defineRenderScript } from "@defold-typescript/types";';
    expect(
      detectSourceOutputKind([imports, "export default defineRenderScript<S>({});"].join("\n")),
    ).toBe("render-script");
    expect(detectSourceOutputKind([imports, "export const helper = 1;"].join("\n"))).toBe("module");
  });

  test("a nested generic and an inline object-literal type argument both classify", () => {
    expect(detectSourceOutputKind("export default defineScript<Box<T>>({});")).toBe("script");
    expect(detectSourceOutputKind("export default defineScript<{ speed: number }>({});")).toBe(
      "script",
    );
  });

  test("whitespace and newlines around the type-argument brackets are accepted", () => {
    expect(detectSourceOutputKind("export default defineScript <Self> ({});")).toBe("script");
    expect(detectSourceOutputKind("export default defineGuiScript<\n  MenuSelf,\n>(\n{});")).toBe(
      "gui-script",
    );
  });

  test("a `<` that is not a type-argument list does not classify", () => {
    expect(detectSourceOutputKind("const flag = defineScript < threshold;")).toBe("module");
  });
});

describe("computeOutputRel kind suffix", () => {
  const include = ["src/**/*.ts"];

  test("gui-script emits a .ts.gui_script suffix", () => {
    expect(computeOutputRel("src/hud.ts", { outDir: undefined, include }, "gui-script")).toBe(
      "src/hud.ts.gui_script",
    );
  });

  test("render-script emits a .ts.render_script suffix", () => {
    expect(computeOutputRel("src/cam.ts", { outDir: undefined, include }, "render-script")).toBe(
      "src/cam.ts.render_script",
    );
  });

  test("script emits the .ts.script suffix", () => {
    expect(computeOutputRel("src/main.ts", { outDir: undefined, include }, "script")).toBe(
      "src/main.ts.script",
    );
  });

  test("module emits a .lua path alongside source", () => {
    expect(computeOutputRel("src/util.ts", { outDir: undefined, include }, "module")).toBe(
      "src/util.lua",
    );
  });

  test("outDir mode re-roots module paths after stripping the include base", () => {
    expect(computeOutputRel("src/util.ts", { outDir: "out", include }, "module")).toBe(
      "out/util.lua",
    );
  });

  test("outDir mode re-roots and applies the kind suffix", () => {
    expect(computeOutputRel("src/hud.ts", { outDir: "out", include }, "gui-script")).toBe(
      "out/hud.ts.gui_script",
    );
  });

  test("editor-script emits a .ts.editor_script suffix", () => {
    expect(computeOutputRel("src/tools.ts", { outDir: undefined, include }, "editor-script")).toBe(
      "src/tools.ts.editor_script",
    );
  });

  test("outDir mode re-roots and applies the editor-script suffix", () => {
    expect(computeOutputRel("src/tools.ts", { outDir: "out", include }, "editor-script")).toBe(
      "out/tools.ts.editor_script",
    );
  });
});

describe("outputRelsForSource editor-script coverage", () => {
  const include = ["src/**/*.ts"];

  test("includes the editor-script output and its map so a kind switch prunes it", () => {
    const rels = outputRelsForSource("src/tools.ts", { outDir: undefined, include });
    expect(rels).toContain("src/tools.ts.editor_script");
    expect(rels).toContain("src/tools.ts.editor_script.map");
  });
});

describe("retargetSourceRoot", () => {
  // Formatted, so an implementation that re-stringifies unconditionally cannot
  // return a byte-identical string by accident.
  function mapWithSources(sources: string[]): string {
    return JSON.stringify(
      { version: 3, sources, names: [], mappings: ";;AAGE", file: "hero.lua", sourceRoot: "" },
      null,
      2,
    );
  }

  test("points the source root at the authored directory for an outDir layout", () => {
    const retargeted = retargetSourceRoot(
      mapWithSources(["hero.ts"]),
      "out/lua/game/hero.ts.script",
      "src/game/hero.ts",
    );

    const parsed = JSON.parse(retargeted as string) as Record<string, unknown>;
    expect(parsed.sourceRoot).toBe("../../../src/game");
    expect(parsed.sources).toEqual(["hero.ts"]);
  });

  test("returns the map unchanged when the output sits beside its source", () => {
    const map = mapWithSources(["main.ts"]);

    expect(retargetSourceRoot(map, "src/main.ts.script", "src/main.ts")).toBe(map);
  });

  test("returns the map unchanged when it is not valid JSON", () => {
    const map = "{ not json";

    expect(retargetSourceRoot(map, "out/lua/game/hero.ts.script", "src/game/hero.ts")).toBe(map);
  });

  test("returns the map unchanged when it carries more than one source", () => {
    const map = mapWithSources(["hero.ts", "sidekick.ts"]);

    expect(retargetSourceRoot(map, "out/lua/game/hero.ts.script", "src/game/hero.ts")).toBe(map);
  });

  test("returns undefined when there is no map to retarget", () => {
    expect(
      retargetSourceRoot(undefined, "out/lua/game/hero.ts.script", "src/game/hero.ts"),
    ).toBeUndefined();
  });
});

describe("retargetLibrarySourceMap in a published install", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-hsm-map-"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  test.each(["lib/defold_typescript/hsm/index.lua", "out/lua/a/b/c/rt/hsm/index.lua"])(
    "the map beside %s opens the installed hsm source",
    (moduleRel) => {
      const packageRoot = path.join(cwd, "node_modules/@defold-typescript/transpiler");
      const installed = path.join(packageRoot, "dist/hsm/index.ts");
      mkdirSync(path.dirname(installed), { recursive: true });
      writeFileSync(installed, "export {};\n");
      const dir = resolveLibrarySourceDir(HSM_LIBRARY, packageRoot);
      expect(dir).toBe(path.dirname(installed));
      const program = transpileProject({
        files: {
          "door.ts":
            'import { defineMachine } from "@defold-typescript/types/hsm";\nexport const define = defineMachine;\n',
        },
      });
      const real = program.librarySourceMaps?.["defold_typescript_hsm.index"];
      expect(real).toBeDefined();

      const retargeted = retargetLibrarySourceMap(cwd, moduleRel, real, dir ?? "");

      const map = JSON.parse(retargeted ?? "");
      // The Local Lua Debugger's rule: the map's folder, then `sourceRoot`, then the source.
      const mapDir = path.dirname(path.join(cwd, moduleRel));
      expect(path.resolve(mapDir, map.sourceRoot || ".", map.sources[0])).toBe(installed);
    },
  );
});

describe("writeScriptFile source-map sibling", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-build-output-"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  test("writes a basename-only sourceMappingURL for a nested scriptRel", () => {
    writeScriptFile(cwd, "out/lua/game/hero.ts.script", "print('hi')", "{}");
    const script = readFileSync(path.join(cwd, "out/lua/game/hero.ts.script"), "utf8");
    const map = readFileSync(path.join(cwd, "out/lua/game/hero.ts.script.map"), "utf8");
    expect(map).toBe("{}");
    expect(script).toContain("\n--# sourceMappingURL=hero.ts.script.map\n");
    expect(script).not.toContain("game/hero.ts.script.map");
  });

  test("writes the script with only the generated banner when the map is undefined", () => {
    writeScriptFile(cwd, "src/player.ts.script", "print('hi')", undefined);
    const script = readFileSync(path.join(cwd, "src/player.ts.script"), "utf8");
    expect(script).toBe(`print('hi')\n${GENERATED_BANNER}\n`);
    expect(existsSync(path.join(cwd, "src/player.ts.script.map"))).toBe(false);
  });
});

describe("writeScriptFile generated banner", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-banner-"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  test("appends the banner as the final line in the no-map branch", () => {
    writeScriptFile(cwd, "src/m.lua", "local x = 1", undefined);
    const lua = readFileSync(path.join(cwd, "src/m.lua"), "utf8");
    const lines = lua.split("\n");
    expect(lines[0]).toBe("local x = 1");
    expect(lua.trimEnd().split("\n").at(-1)).toBe(GENERATED_BANNER);
  });

  test("in the with-map branch the banner precedes the sourceMappingURL trailer", () => {
    writeScriptFile(cwd, "src/m.ts.script", "local x = 1", "{}");
    const script = readFileSync(path.join(cwd, "src/m.ts.script"), "utf8");
    expect(script).toContain(`\n${GENERATED_BANNER}\n`);
    // sourceMappingURL stays the last line; the banner comes before it.
    expect(script.indexOf(GENERATED_BANNER)).toBeLessThan(script.indexOf("sourceMappingURL"));
    expect(script.trimEnd().split("\n").at(-1)).toBe("--# sourceMappingURL=m.ts.script.map");
  });

  test("with a map, the body stays at line 1, sourceMappingURL is basename-only and last", () => {
    writeScriptFile(cwd, "out/lua/game/hero.ts.script", "local x = 1", "{}");
    const script = readFileSync(path.join(cwd, "out/lua/game/hero.ts.script"), "utf8");
    // Both trailers sit after the mapped body, so line 1 is still the first Lua line.
    expect(script.split("\n")[0]).toBe("local x = 1");
    expect(script).toContain("\n--# sourceMappingURL=hero.ts.script.map\n");
    expect(script).not.toContain("game/hero.ts.script.map");
    // The sourceMappingURL directive must be the file's last line.
    expect(script.trimEnd().split("\n").at(-1)).toBe("--# sourceMappingURL=hero.ts.script.map");
    expect(script.indexOf(GENERATED_BANNER)).toBeLessThan(script.indexOf("sourceMappingURL"));
  });
});

describe("writeScriptFile leaves identical outputs untouched", () => {
  const SCRIPT_REL = "src/player.ts.script";
  const OLD = new Date("2020-01-01T00:00:00Z");
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-unchanged-"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  function ageOutputs(): void {
    utimesSync(path.join(cwd, SCRIPT_REL), OLD, OLD);
    utimesSync(path.join(cwd, `${SCRIPT_REL}.map`), OLD, OLD);
  }

  function modifiedAt(rel: string): number {
    return statSync(path.join(cwd, rel)).mtimeMs;
  }

  test("rewriting the same script and map moves neither file's time", () => {
    writeScriptFile(cwd, SCRIPT_REL, "local x = 1", "{}");
    ageOutputs();
    writeScriptFile(cwd, SCRIPT_REL, "local x = 1", "{}");
    expect(modifiedAt(SCRIPT_REL)).toBe(OLD.getTime());
    expect(modifiedAt(`${SCRIPT_REL}.map`)).toBe(OLD.getTime());
  });

  test("new Lua moves the script's time and not the unchanged map's", () => {
    writeScriptFile(cwd, SCRIPT_REL, "local x = 1", "{}");
    ageOutputs();
    writeScriptFile(cwd, SCRIPT_REL, "local x = 2", "{}");
    expect(modifiedAt(SCRIPT_REL)).toBeGreaterThan(OLD.getTime());
    expect(readFileSync(path.join(cwd, SCRIPT_REL), "utf8")).toStartWith("local x = 2\n");
    expect(modifiedAt(`${SCRIPT_REL}.map`)).toBe(OLD.getTime());
  });
});

describe("pruneAlternativeOutputs", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-prune-"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  // As the build writes them: the banner on each output, none on a map.
  function writeGeneratedOutputs(outputs: readonly string[]): void {
    for (const out of outputs) {
      const abs = path.join(cwd, out);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, out.endsWith(".map") ? "x" : `x\n${GENERATED_BANNER}\n`);
    }
  }

  test("deletes every non-kept output of a source and leaves keepRel and its map", () => {
    const config = { outDir: undefined, include: ["src/**/*.ts"] };
    const rel = "src/main.ts";
    const all = outputRelsForSource(rel, config);
    writeGeneratedOutputs(all);
    const keepRel = computeOutputRel(rel, config, "render-script");

    pruneAlternativeOutputs(cwd, rel, config, liveOutputs(cwd, [keepRel]));

    expect(existsSync(path.join(cwd, keepRel))).toBe(true);
    expect(existsSync(path.join(cwd, `${keepRel}.map`))).toBe(true);
    for (const out of all) {
      if (out === keepRel || out === `${keepRel}.map`) {
        continue;
      }
      expect(existsSync(path.join(cwd, out))).toBe(false);
    }
  });

  test("with no keepRel, deletes all of a source's outputs", () => {
    const config = { outDir: undefined, include: ["src/**/*.ts"] };
    const rel = "src/main.ts";
    const all = outputRelsForSource(rel, config);
    writeGeneratedOutputs(all);

    pruneAlternativeOutputs(cwd, rel, config);

    for (const out of all) {
      expect(existsSync(path.join(cwd, out))).toBe(false);
    }
  });

  test("keeps an alternative output without the generated banner and deletes its map", () => {
    const config = { outDir: undefined, include: ["src/**/*.ts"] };
    const rel = "src/main.ts";
    const all = outputRelsForSource(rel, config);
    writeGeneratedOutputs(all);
    const handWritten = "return { hand = true }\n";
    writeFileSync(path.join(cwd, "src/main.lua"), handWritten);
    const keepRel = computeOutputRel(rel, config, "render-script");

    pruneAlternativeOutputs(cwd, rel, config, liveOutputs(cwd, [keepRel]));

    expect(readFileSync(path.join(cwd, "src/main.lua"), "utf8")).toBe(handWritten);
    expect(existsSync(path.join(cwd, "src/main.lua.map"))).toBe(false);
    expect(existsSync(path.join(cwd, keepRel))).toBe(true);
    expect(existsSync(path.join(cwd, `${keepRel}.map`))).toBe(true);
    for (const out of all) {
      if (["src/main.lua", keepRel, `${keepRel}.map`].includes(out)) {
        continue;
      }
      expect({ out, exists: existsSync(path.join(cwd, out)) }).toEqual({ out, exists: false });
    }
  });
});

describe("collectFailures", () => {
  test("keeps one entry per diagnostic on the same file, each with its position", () => {
    const diagnostics: TranspileDiagnostic[] = [
      { file: "src/main.ts", message: "err one", line: 2, column: 5 },
      { file: "src/main.ts", message: "err two", line: 7, column: 3 },
    ];
    const failures = collectFailures(diagnostics);
    expect(failures.has("src/main.ts")).toBe(true);
    const entries = failures.get("src/main.ts");
    expect(entries).toHaveLength(2);
    expect(entries?.[0]).toEqual({ message: "err one", line: 2, column: 5 });
    expect(entries?.[1]).toEqual({ message: "err two", line: 7, column: 3 });
  });
});

describe("throwIfFailures", () => {
  test("throws BuildFailureError with one located line per diagnostic and structured entries", () => {
    const failures = collectFailures([
      { file: "src/main.ts", message: "err one", line: 2, column: 5 },
      { file: "src/main.ts", message: "err two", line: 7, column: 3 },
    ]);

    let caught: unknown;
    try {
      throwIfFailures(failures);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BuildFailureError);
    const error = caught as BuildFailureError;
    expect(error.message).toContain("  src/main.ts:2:5: err one");
    expect(error.message).toContain("  src/main.ts:7:3: err two");
    expect(error.entries).toEqual([
      { file: "src/main.ts", message: "err one", line: 2, column: 5 },
      { file: "src/main.ts", message: "err two", line: 7, column: 3 },
    ]);
  });

  test("renders a positionless project diagnostic without a :line:column suffix", () => {
    const failures = collectFailures([{ message: "global boom" }]);

    let caught: unknown;
    try {
      throwIfFailures(failures);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BuildFailureError);
    const error = caught as BuildFailureError;
    expect(error.message).toContain("global boom");
    expect(error.message).not.toMatch(/:\d+:\d+:/);
    expect(error.entries[0]?.line).toBeUndefined();
    expect(error.entries[0]?.column).toBeUndefined();
  });
});
