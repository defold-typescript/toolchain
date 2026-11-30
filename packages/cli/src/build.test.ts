import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Writable } from "node:stream";
import {
  type BuildConfig,
  computeOutputRel,
  ECS_LIBRARY,
  findEmittedRequires,
  GO_PROPERTY_DIRECT_CALL_MESSAGE,
  HSM_LIBRARY,
  requirePathForRel,
  resolveLibrarySourceDir,
  type SceneComponentIndex,
  scanEmittedRequires,
} from "@defold-typescript/transpiler";
import { type RunBuildResult, runBuild } from "./build";
import {
  BuildFailureError,
  GENERATED_BANNER,
  LUALIB_BUNDLE_LABEL,
  libraryModuleRel,
  lualibBundleRel,
  timersModuleRel,
} from "./build-output";
import { TMP_FOLDS_CASE } from "./case-folding.test-support";
import { decodeMappings } from "./console-source-map";
import { CURRENT_STABLE_DEFOLD_VERSION } from "./defold-version";
import { dispatch } from "./dispatch";
import type { CompileAnswer, EditorIssue, RunAnswer } from "./editor-attach";
import { skipWithoutGitFreeTemp } from "./git-free-temp.test-support";
import { runInit } from "./init";
import {
  installEngineSurface,
  scaffoldResolvedProject,
  scaffoldScriptApiProject,
} from "./resolved-project-fixture";
import {
  runSceneTypes,
  SCENE_ADDRESSES_DECLARATION,
  sceneIndexForBuild,
  scriptWorldsForBuild,
} from "./scene-types-command";
import { canLinkFiles, linkDir, linkFile } from "./symlink.test-support";
import type { WatchEditorClient } from "./watch";

function countMatches(haystack: string, needle: RegExp): number {
  return haystack.match(needle)?.length ?? 0;
}

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-build-"));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

function writeFile(rel: string, contents: string): void {
  const abs = path.join(cwd, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, contents);
}

const DEFAULT_TSCONFIG = JSON.stringify(
  {
    compilerOptions: { target: "ES2022", module: "ESNext", strict: true },
    include: ["src/**/*.ts"],
  },
  null,
  2,
);

// The build config the outDir cases share, in both the shapes they need it:
// the tsconfig text the build reads, and the parsed form the expected output
// paths are computed from.
const OUTDIR_CONFIG: BuildConfig = { outDir: "out/lua", include: ["src/**/*.ts"] };
const OUTDIR_TSCONFIG = JSON.stringify(
  {
    compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir: "out/lua" },
    include: ["src/**/*.ts"],
  },
  null,
  2,
);
const DOTTED_OUTDIR_TSCONFIG = JSON.stringify(
  {
    compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir: "build.out" },
    include: ["src/**/*.ts"],
  },
  null,
  2,
);

const MAIN_SCRIPT =
  'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() { vmath.vector3(0, 0, 0); } });\n';

const EMPTY_SCRIPT =
  'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({});\n';

const GLOBAL_TABLE_DTS = [
  "/**",
  " * @noResolution",
  " * @globalTable",
  " */",
  'declare module "pixels" {',
  "  export function fill(color: number): void;",
  "}",
  "",
].join("\n");

const GLOBAL_TABLE_MAIN = [
  'import { defineScript } from "@defold-typescript/types";',
  'import * as pixels from "pixels";',
  "export default defineScript({ init() { pixels.fill(7); } });",
  "",
].join("\n");

describe("runBuild (a scene-address declaration inside include)", () => {
  // Scaffold with the real writer, then fill the declaration with the real
  // generator, so the entry under test is the one `init` emits and the file it
  // names is the one `scene-types` writes.
  function scaffoldWithDeclaration(): void {
    writeFile(
      "game.project",
      "[bootstrap]\nmain_collection = /game/player.collectionc\n\n[project]\n",
    );
    writeFile(
      "game/player.collection",
      'instances {\n  id: "player"\n  prototype: "/game/player.go"\n}\n',
    );
    writeFile("game/player.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
    // A `.go` on disk reads as an existing project, so `init` skips scaffolding
    // `src/main.ts`; the build needs a real source to have anything to emit.
    writeFile("src/main.ts", MAIN_SCRIPT);
    runInit({ cwd });
    const result = runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION });
    expect(result.wrote).toBe(true);
  }

  test("builds successfully and emits no output derived from the declaration", () => {
    scaffoldWithDeclaration();

    const result = runBuild({ cwd });

    expect(result.written).not.toContain(SCENE_ADDRESSES_DECLARATION);
    expect(result.written.some((rel) => rel.includes("scene-addresses"))).toBe(false);
    expect(result.written.length).toBeGreaterThan(0);
  });

  test("the orphan scan stays quiet about the declaration", () => {
    scaffoldWithDeclaration();

    const result = runBuild({ cwd });

    expect(result.warnings.some((w) => w.includes("scene-addresses"))).toBe(false);
  });

  test("a source indexing an address the declaration carries compiles", () => {
    scaffoldWithDeclaration();
    const declaration = readFileSync(path.join(cwd, SCENE_ADDRESSES_DECLARATION), "utf8");
    expect(declaration).toContain('"/player"');
    writeFile(
      "src/addresses.ts",
      'export const hero: keyof SceneGameObjectAddresses = "/player";\n',
    );

    expect(() => runBuild({ cwd })).not.toThrow();
  });

  test("a source indexing an address the declaration does not carry fails the build", () => {
    scaffoldWithDeclaration();
    writeFile(
      "src/addresses.ts",
      'export const ghost: keyof SceneGameObjectAddresses = "/nobody";\n',
    );

    expect(() => runBuild({ cwd })).toThrow(/nobody/);
  });
});

describe("runBuild (a project holding only what resolve writes)", () => {
  test("builds curated native imports, a vendored library and a shipped @globalTable module", () => {
    scaffoldResolvedProject(cwd);

    const result = runBuild({ cwd });

    expect(result.written).toEqual(["src/main.ts.script"]);
    const lua = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8");
    const requires = scanEmittedRequires(lua).map(({ path: requirePath }) => requirePath);
    expect(requires).not.toContain("pixels");
    expect(requires).not.toContain("png");
    expect(lua).toMatchSnapshot();
  });

  test("builds a shared and a dotted .script_api namespace as global aliases", async () => {
    await scaffoldScriptApiProject(cwd);

    const result = runBuild({ cwd });

    expect(result.written).toEqual(["src/main.ts.script"]);
    const lua = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8");
    expect(scanEmittedRequires(lua)).toEqual([]);
    expect(lua).toMatchSnapshot();
  });

  test("builds under the tsconfig a resolve that also pins the engine surface leaves", () => {
    scaffoldResolvedProject(cwd);
    installEngineSurface(cwd);

    expect(runBuild({ cwd }).written).toEqual(["src/main.ts.script"]);
  });

  test("builds an editor script that imports a resolved Lua library", () => {
    scaffoldResolvedProject(cwd);
    writeFile(
      "src/tools.ts",
      resolvedEditorScript(
        'import * as checkpoint from "checkpoint.checkpoint";',
        "print(checkpoint.project_save_path);",
      ),
    );

    const result = runBuild({ cwd });

    expect(result.written).toContain("src/tools.ts.editor_script");
    expect(result.written).toContain("src/main.ts.script");
  });

  test("rejects an editor script that imports a native extension, on that script", () => {
    scaffoldResolvedProject(cwd);
    writeFile(
      "src/tools.ts",
      resolvedEditorScript('import * as png from "png";', "print(png.RGBA);"),
    );

    const located = locatedBuildErrors();

    expect(located).toHaveLength(1);
    expect(located[0]).toMatch(/src\/tools\.ts:\d+:\d+:.*Cannot find module 'png'/);
  });
});

function resolvedEditorScript(importLine: string, printLine: string): string {
  return [
    'import { defineEditorScript } from "@defold-typescript/types/editor-script";',
    importLine,
    "export default defineEditorScript({",
    "  get_commands: () => {",
    `    ${printLine}`,
    "    return [];",
    "  },",
    "});",
    "",
  ].join("\n");
}

// The `src/<file>.ts:<line>:<col>:` lines of the error `runBuild` throws.
function locatedBuildErrors(): string[] {
  let caught: Error | undefined;
  try {
    runBuild({ cwd });
  } catch (err) {
    caught = err as Error;
  }
  expect(caught).toBeDefined();
  return (caught?.message ?? "").split("\n").filter((l) => /src\/\w+\.ts:\d+:\d+:/.test(l));
}

describe("runBuild", () => {
  test("transpiles a single lifecycle source to a Defold script component", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);

    const result = runBuild({ cwd });

    expect(result.written).toEqual(["src/main.ts.script"]);
    const lua = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8");
    expect(lua.length).toBeGreaterThan(0);
  });

  test("a @globalTable module import builds to a global alias with no surviving require", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/pixels.d.ts", GLOBAL_TABLE_DTS);
    writeFile("src/main.ts", GLOBAL_TABLE_MAIN);

    const result = runBuild({ cwd });

    expect(result.written).toEqual(["src/main.ts.script"]);
    const lua = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8");
    expect(scanEmittedRequires(lua)).toEqual([]);
    expect(lua).toMatchSnapshot();
  });

  test("preserves nested directory structure for helper modules alongside source", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/a.ts", "export const a = 1;\n");
    writeFile("src/b/c.ts", "export const c = 2;\n");

    const result = runBuild({ cwd });

    expect(result.written.sort()).toEqual(["src/a.lua", "src/b/c.lua"].sort());
    expect(existsSync(path.join(cwd, "src/a.lua"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/b/c.lua"))).toBe(true);
  });

  test("outDir of '.' or '' behaves identically to absent (alongside)", () => {
    for (const outDir of [".", ""]) {
      writeFile(
        "tsconfig.json",
        JSON.stringify(
          { compilerOptions: { outDir, strict: true }, include: ["src/**/*.ts"] },
          null,
          2,
        ),
      );
      writeFile("src/main.ts", EMPTY_SCRIPT);

      const result = runBuild({ cwd });

      expect(result.written).toEqual(["src/main.ts.script"]);
      expect(existsSync(path.join(cwd, "src/main.ts.script"))).toBe(true);
      rmSync(path.join(cwd, "src"), { recursive: true, force: true });
    }
  });

  test("honors tsconfig.compilerOptions.outDir when set", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify(
        {
          compilerOptions: { outDir: "out/lua", strict: true },
          include: ["src/**/*.ts"],
        },
        null,
        2,
      ),
    );
    writeFile("src/main.ts", EMPTY_SCRIPT);

    const result = runBuild({ cwd });

    expect(result.written).toEqual(["out/lua/main.ts.script"]);
    expect(existsSync(path.join(cwd, "out/lua/main.ts.script"))).toBe(true);
    expect(existsSync(path.join(cwd, "build/lua/main.ts.script"))).toBe(false);
  });

  test("throws when tsconfig.json is missing", () => {
    writeFile("src/main.ts", "export const a = 1;\n");

    expect(() => runBuild({ cwd })).toThrow(/defold-typescript build/);
    expect(existsSync(path.join(cwd, "build"))).toBe(false);
  });

  test("returns empty written list when src/ has no .ts files", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    mkdirSync(path.join(cwd, "src"), { recursive: true });

    const result = runBuild({ cwd });

    expect(result.written).toEqual([]);
    expect(existsSync(path.join(cwd, "build/lua"))).toBe(false);
  });

  test("throws on type errors and writes no Lua for the failing file", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", 'const x: number = "oops";\n');

    expect(() => runBuild({ cwd })).toThrow(/src\/main\.ts/);
    expect(existsSync(path.join(cwd, "src/main.lua"))).toBe(false);
  });

  test("a test bun runs beside the module it tests builds to nothing and joins no program", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/score.ts", "export function double(n: number): number {\n  return n * 2;\n}\n");
    writeFile(
      "src/score.test.ts",
      [
        '/// <reference types="bun-types/test" />',
        'import { expect, test } from "bun:test";',
        'import { double } from "./score";',
        'test("doubles", () => {',
        "  expect(double(Math.floor(1))).toBe(2);",
        "});",
        "",
      ].join("\n"),
    );

    const result = runBuild({ cwd });

    expect(result.warnings).toEqual([]);
    expect(result.written).toEqual(["src/score.lua"]);
    expect(existsSync(path.join(cwd, "src/score.lua"))).toBe(true);
    expect(
      readdirSync(path.join(cwd, "src"), { recursive: true })
        .map(String)
        .filter((rel) => rel.includes("score.test")),
    ).toEqual(["score.test.ts"]);
  });

  describe("the src/test/ folder", () => {
    beforeEach(() => {
      writeFile("tsconfig.json", DEFAULT_TSCONFIG);
      writeFile("src/test/helpers.ts", "export function helper(): number {\n  return 1;\n}\n");
      writeFile("src/test/globals.d.ts", "declare const fromTestFolder: number;\n");
    });

    test("writes no output for a module there", () => {
      writeFile("src/main.ts", "export function main(): number {\n  return 2;\n}\n");

      const result = runBuild({ cwd });

      expect(result.written).toEqual(["src/main.lua"]);
      expect(
        readdirSync(cwd, { recursive: true })
          .map((rel) => String(rel).replaceAll("\\", "/"))
          .filter((rel) => rel.includes("test/helpers")),
      ).toEqual(["src/test/helpers.ts"]);
    });

    test("hands none of its declarations to the build's type pass", () => {
      writeFile("src/main.ts", "export function main(): number {\n  return fromTestFolder;\n}\n");

      expect(() => runBuild({ cwd })).toThrow("Cannot find name 'fromTestFolder'");
    });
  });

  test("resolves cross-file imports between src/ TypeScript files", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/util.ts",
      "export function clamp(v: number, lo: number, hi: number): number {\n  return v < lo ? lo : v > hi ? hi : v;\n}\n",
    );
    writeFile(
      "src/main.ts",
      'import { defineScript } from "@defold-typescript/types";\nimport { clamp } from "./util";\nexport default defineScript({ init() { clamp(42, 0, 100); } });\n',
    );

    const result = runBuild({ cwd });

    expect(result.written.sort()).toEqual(["src/main.ts.script", "src/util.lua"]);
    expect(existsSync(path.join(cwd, "src/main.ts.script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/util.lua"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/util.ts.script"))).toBe(false);
    const lua = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8");
    const requireId = lua.match(/require\("([^"]+)"\)/)?.[1];
    expect(requireId?.split(".").join("/")).toBe("src/util");
  });

  test("writes a sibling .ts.script.map and a sourceMappingURL comment", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);

    const result = runBuild({ cwd });

    expect(result.written).toEqual(["src/main.ts.script"]);
    expect(existsSync(path.join(cwd, "src/main.ts.script.map"))).toBe(true);

    const rawMap = readFileSync(path.join(cwd, "src/main.ts.script.map"), "utf8");
    const map = JSON.parse(rawMap) as { version: number };
    expect(map.version).toBe(3);

    const lua = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8");
    expect(lua).toContain(`\n${GENERATED_BANNER}\n`);
    // The sourceMappingURL directive must remain the last line — debuggers only
    // honor it at end-of-file — so the banner precedes it, never follows it.
    expect(lua.trimEnd().endsWith("--# sourceMappingURL=main.ts.script.map")).toBe(true);
  });

  test("emits gui/render/script suffixes from the lifecycle factory each source calls", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/hud.ts",
      'import { defineGuiScript } from "@defold-typescript/types";\nexport default defineGuiScript({});\n',
    );
    writeFile(
      "src/camera.ts",
      'import { defineRenderScript } from "@defold-typescript/types";\nexport default defineRenderScript({});\n',
    );
    writeFile("src/main.ts", EMPTY_SCRIPT);

    const result = runBuild({ cwd });

    expect(result.written.sort()).toEqual([
      "src/camera.ts.render_script",
      "src/hud.ts.gui_script",
      "src/main.ts.script",
    ]);
    expect(existsSync(path.join(cwd, "src/camera.ts.render_script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/hud.ts.gui_script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/main.ts.script"))).toBe(true);
  });

  test("the guide's explicit type-argument factory builds to its component suffix", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/menu.ts",
      [
        'import { defineGuiScript, type Hash } from "@defold-typescript/types";',
        "",
        "type MenuSelf = {",
        "  root: Hash;",
        "};",
        "",
        "export default defineGuiScript<MenuSelf>({",
        "  on_input(_self, action_id, action) {",
        "    if (action_id == null) {",
        "      return;",
        "    }",
        "",
        "    if (action.released) {",
        "      const text = action.text;",
        "      void text;",
        "    }",
        "  },",
        "});",
        "",
      ].join("\n"),
    );

    const result = runBuild({ cwd });

    expect(result.written).toEqual(["src/menu.ts.gui_script"]);
    expect(existsSync(path.join(cwd, "src/menu.ts.gui_script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/menu.lua"))).toBe(false);
  });

  test("writes lualib_bundle.lua in the runtime folder when a source uses a lualib feature", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", "export const ks = Object.keys({ a: 1, b: 2 });\n");

    const result = runBuild({ cwd });

    const bundlePath = path.join(cwd, "lib/defold_typescript/lualib_bundle.lua");
    expect(existsSync(bundlePath)).toBe(true);
    expect(readFileSync(bundlePath, "utf8")).toContain("__TS__ObjectKeys");
    expect(result.written).toContain("lib/defold_typescript/lualib_bundle.lua");
    expect(existsSync(path.join(cwd, "lualib_bundle.lua"))).toBe(false);

    const lua = readFileSync(path.join(cwd, "src/main.lua"), "utf8");
    expect(lua).toContain('require("lib.defold_typescript.lualib_bundle")');
    expect(lua).not.toContain('require("lualib_bundle")');
  });

  test("writes lualib_bundle.lua under outDir when one is configured", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify(
        { compilerOptions: { outDir: "out/lua", strict: true }, include: ["src/**/*.ts"] },
        null,
        2,
      ),
    );
    writeFile("src/main.ts", "export const ks = Object.keys({ a: 1, b: 2 });\n");

    const result = runBuild({ cwd });

    expect(existsSync(path.join(cwd, "out/lua/lib/defold_typescript/lualib_bundle.lua"))).toBe(
      true,
    );
    expect(existsSync(path.join(cwd, "out/lua/lualib_bundle.lua"))).toBe(false);
    expect(existsSync(path.join(cwd, "lualib_bundle.lua"))).toBe(false);
    expect(result.written).toContain("out/lua/lib/defold_typescript/lualib_bundle.lua");

    const lua = readFileSync(path.join(cwd, "out/lua/main.lua"), "utf8");
    expect(lua).toContain('require("out.lua.lib.defold_typescript.lualib_bundle")');
    expect(lua).not.toContain('require("lualib_bundle")');
  });

  test("does not write a lualib bundle when no source uses a lualib feature", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);

    runBuild({ cwd });

    expect(existsSync(path.join(cwd, "lib/defold_typescript/lualib_bundle.lua"))).toBe(false);
  });

  test("writes the timers runtime in the runtime folder when a source imports it", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/main.ts",
      'import { setTimeout } from "@defold-typescript/types/timers";\nsetTimeout(() => print(1), 250);\n',
    );

    const result = runBuild({ cwd });

    const runtimePath = path.join(cwd, "lib/defold_typescript/timers.lua");
    expect(existsSync(runtimePath)).toBe(true);
    expect(readFileSync(runtimePath, "utf8")).toContain("timer.delay");
    expect(result.written).toContain("lib/defold_typescript/timers.lua");

    const lua = readFileSync(path.join(cwd, "src/main.lua"), "utf8");
    expect(lua).toContain('require("lib.defold_typescript.timers")');

    // The runtime requires the bundle, so the timers import alone must write it.
    const bundlePath = path.join(cwd, "lib/defold_typescript/lualib_bundle.lua");
    expect(existsSync(bundlePath)).toBe(true);
    expect(result.written).toContain("lib/defold_typescript/lualib_bundle.lua");
    // The bare name no longer reaches the bundle, so the runtime's own require
    // is respelled even with no outDir.
    expect(readFileSync(runtimePath, "utf8")).toContain(
      'require("lib.defold_typescript.lualib_bundle")',
    );
    expect(readFileSync(runtimePath, "utf8")).not.toContain('require("lualib_bundle")');
  });

  test("writes the timers runtime under outDir when one is configured", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify(
        { compilerOptions: { outDir: "out/lua", strict: true }, include: ["src/**/*.ts"] },
        null,
        2,
      ),
    );
    writeFile(
      "src/main.ts",
      'import { setInterval } from "@defold-typescript/types/timers";\nsetInterval(() => print(1), 1000);\n',
    );

    const result = runBuild({ cwd });

    const runtimeRel = "out/lua/lib/defold_typescript/timers.lua";
    const bundleRel = "out/lua/lib/defold_typescript/lualib_bundle.lua";
    expect(existsSync(path.join(cwd, runtimeRel))).toBe(true);
    expect(existsSync(path.join(cwd, "out/lua/defold_typescript_timers.lua"))).toBe(false);
    expect(result.written).toContain(runtimeRel);

    const lua = readFileSync(path.join(cwd, "out/lua/main.lua"), "utf8");
    expect(lua).toContain(`require("${requirePathForRel(runtimeRel)}")`);
    expect(lua).not.toContain('require("defold_typescript_timers")');

    expect(existsSync(path.join(cwd, bundleRel))).toBe(true);
    expect(result.written).toContain(bundleRel);

    // Under an outDir the runtime's own bundle require must be relocated too.
    const runtime = readFileSync(path.join(cwd, runtimeRel), "utf8");
    expect(runtime).toContain(`require("${requirePathForRel(bundleRel)}")`);
    expect(runtime).not.toContain('require("lualib_bundle")');
  });

  test("does not write the timers runtime when no source imports it", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);

    runBuild({ cwd });

    expect(existsSync(path.join(cwd, "lib/defold_typescript/timers.lua"))).toBe(false);
  });

  test("lualibRequiredBy names only the outputs whose Lua requires the bundle", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", "export const ks = Object.keys({ a: 1, b: 2 });\n");
    writeFile("src/plain.ts", "export const answer = 42;\n");

    expect(runBuild({ cwd }).lualibRequiredBy).toEqual(["src/main.lua"]);
  });

  test("lualibRequiredBy covers outputs this run did not rewrite", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", "export const ks = Object.keys({ a: 1, b: 2 });\n");
    runBuild({ cwd });

    const second = runBuild({ cwd });

    expect(second.written).not.toContain("src/main.lua");
    expect(second.lualibRequiredBy).toEqual(["src/main.lua"]);
  });

  test("lualibRequiredBy lists the timers runtime", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/main.ts",
      'import { setTimeout } from "@defold-typescript/types/timers";\nsetTimeout(() => print(1), 250);\n',
    );

    expect(runBuild({ cwd }).lualibRequiredBy).toContain("lib/defold_typescript/timers.lua");
  });

  test("lualibRequiredBy lists a bundled library module, sorted with the sources", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/main.ts",
      [
        'import { sequence } from "@defold-typescript/types/hsm/async";',
        "export const ks = Object.keys({ a: 1 });",
        "export const task = sequence((_ctx, signal) => signal.wait(0.5));",
        "",
      ].join("\n"),
    );

    expect(runBuild({ cwd }).lualibRequiredBy).toEqual([
      "lib/defold_typescript/hsm/async.lua",
      "src/main.lua",
    ]);
  });

  test("lualibRequiredBy lists a companion whose Lua requires the bundle", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/door.ts",
      [
        'import { defineScript } from "@defold-typescript/types";',
        "export const KEYS = Object.keys({ a: 1 });",
        "export default defineScript({ init() { print(KEYS.length); } });",
        "",
      ].join("\n"),
    );

    expect(runBuild({ cwd }).lualibRequiredBy).toContain("src/door.lua");
  });

  test("lualibRequiredBy is empty when nothing requires the bundle", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);

    expect(runBuild({ cwd }).lualibRequiredBy).toEqual([]);
  });

  const HSM_SCRIPT = [
    'import { defineScript } from "@defold-typescript/types";',
    'import { defineMachine } from "@defold-typescript/types/hsm";',
    'import { messageEvents } from "@defold-typescript/types/hsm/defold";',
    "",
    'const events = messageEvents(["trigger_response"]);',
    'const door = defineMachine<{}, { type: "trigger_response"; enter: boolean }>()({',
    '  initial: "/closed",',
    '  states: { closed: { on: { trigger_response: "/open" } }, open: {} },',
    "});",
    "",
    "export default defineScript({",
    "  init() {",
    "    door.start({});",
    "  },",
    "  on_message(_self, message_id, message, sender) {",
    "    events.toEvent(message_id, message, sender);",
    "  },",
    "});",
    "",
  ].join("\n");

  test("writes each hsm module a source imports in the runtime folder, each with its map", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/door.ts", HSM_SCRIPT);

    const result = runBuild({ cwd });

    for (const name of ["index", "defold"]) {
      const rel = libraryModuleRel(
        { outDir: undefined, include: ["src/**/*.ts"] },
        { library: HSM_LIBRARY, name },
      );
      expect(rel).toBe(`lib/defold_typescript/hsm/${name}.lua`);
      expect(result.written).toContain(rel);
      expect(existsSync(path.join(cwd, `${rel}.map`))).toBe(true);
      const lines = readFileSync(path.join(cwd, rel), "utf8").trimEnd().split("\n");
      expect(lines.slice(-2)).toEqual([GENERATED_BANNER, `--# sourceMappingURL=${name}.lua.map`]);
    }
    const script = readFileSync(path.join(cwd, "src/door.ts.script"), "utf8");
    expect(script).toContain('require("lib.defold_typescript.hsm.index")');
    expect(script).toContain('require("lib.defold_typescript.hsm.defold")');
    expect(script).not.toContain('require("defold_typescript_hsm.index")');
  });

  test("writes the hsm modules under outDir and respells the requires", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify(
        { compilerOptions: { outDir: "out/lua", strict: true }, include: ["src/**/*.ts"] },
        null,
        2,
      ),
    );
    writeFile("src/door.ts", HSM_SCRIPT);

    const result = runBuild({ cwd });

    const config: BuildConfig = { outDir: "out/lua", include: ["src/**/*.ts"] };
    const indexRel = libraryModuleRel(config, { library: HSM_LIBRARY, name: "index" });
    expect(indexRel).toBe("out/lua/lib/defold_typescript/hsm/index.lua");
    expect(result.written).toContain(indexRel);
    expect(result.written).toContain(
      libraryModuleRel(config, { library: HSM_LIBRARY, name: "defold" }),
    );
    expect(existsSync(path.join(cwd, "lib"))).toBe(false);

    const script = readFileSync(path.join(cwd, "out/lua/door.ts.script"), "utf8");
    expect(script).toContain(`require("${requirePathForRel(indexRel)}")`);
    expect(requirePathForRel(indexRel)).toBe("out.lua.lib.defold_typescript.hsm.index");
    expect(script).not.toContain('require("defold_typescript_hsm.index")');
  });

  test("writes no hsm module when no source imports one", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);

    runBuild({ cwd });

    expect(existsSync(path.join(cwd, "lib/defold_typescript/hsm"))).toBe(false);
  });

  test("fails, writing nothing over it, when a source lands on an hsm output path", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify(
        { compilerOptions: { outDir: "out/lua", strict: true }, include: ["src/**/*.ts"] },
        null,
        2,
      ),
    );
    writeFile("src/door.ts", HSM_SCRIPT);
    writeFile("src/lib/defold_typescript/hsm/index.ts", "export const mine = 1;\n");

    let failure: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(BuildFailureError);
    const entries = (failure as BuildFailureError).entries;
    expect(entries.map((entry) => entry.message).join("\n")).toContain(HSM_LIBRARY.label);
    expect(existsSync(path.join(cwd, "out/lua/lib/defold_typescript/hsm/index.lua"))).toBe(false);
  });

  test("with runtime-dir set, a source landing on the chosen folder fails and the default folder is free", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify(
        { compilerOptions: { outDir: "out/lua", strict: true }, include: ["src/**/*.ts"] },
        null,
        2,
      ),
    );
    writeFile(
      "package.json",
      JSON.stringify({ "defold-typescript": { "runtime-dir": "vendor/rt" } }),
    );
    writeFile("src/main.ts", "export const ks = Object.keys({ a: 1 });\n");
    writeFile("src/vendor/rt/lualib_bundle.ts", "export const mine = 1;\n");

    let failure: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(BuildFailureError);
    const messages = (failure as BuildFailureError).entries.map((entry) => entry.message);
    expect(messages.join("\n")).toContain(LUALIB_BUNDLE_LABEL);
    expect(existsSync(path.join(cwd, "out/lua/vendor/rt/lualib_bundle.lua"))).toBe(false);

    rmSync(path.join(cwd, "src/vendor"), { recursive: true });
    writeFile("src/door.ts", HSM_SCRIPT);
    writeFile("src/lib/defold_typescript/hsm/index.ts", "export const mine = 1;\n");

    const result = runBuild({ cwd });

    expect(result.written).toContain("out/lua/lib/defold_typescript/hsm/index.lua");
    expect(result.written).toContain("out/lua/vendor/rt/hsm/index.lua");
  });

  const ECS_SURFACES = [
    {
      rel: "src/game.ts",
      kind: "script",
      source: [
        'import { defineScript } from "@defold-typescript/types";',
        'import { world } from "@defold-typescript/types/ecs";',
        "",
        "export default defineScript({",
        "  init() {",
        "    world<{ x: number }>({ x: 0 });",
        "  },",
        "});",
        "",
      ].join("\n"),
    },
    {
      rel: "src/hud.ts",
      kind: "gui-script",
      source: [
        'import { defineGuiScript } from "@defold-typescript/types";',
        'import { world } from "@defold-typescript/types/ecs";',
        "",
        "export default defineGuiScript({",
        "  init() {",
        "    world<{ x: number }>({ x: 0 });",
        "  },",
        "});",
        "",
      ].join("\n"),
    },
    {
      rel: "src/view.ts",
      kind: "render-script",
      source: [
        'import { defineRenderScript } from "@defold-typescript/types";',
        'import { world } from "@defold-typescript/types/ecs";',
        "",
        "export default defineRenderScript({",
        "  init() {",
        "    world<{ x: number }>({ x: 0 });",
        "  },",
        "});",
        "",
      ].join("\n"),
    },
    {
      rel: "src/entities.ts",
      kind: "module",
      source: [
        'import { world } from "@defold-typescript/types/ecs";',
        "",
        "export const entities = world<{ x: number }>({ x: 0 });",
        "",
      ].join("\n"),
    },
  ] as const;
  const ECS_OUTDIR_TSCONFIG = JSON.stringify({
    compilerOptions: { outDir: "out/lua", strict: true },
    include: ["src/**/*.ts"],
  });

  test("writes the ecs module once for a script, GUI script, render script and module that call it", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    for (const { rel, source } of ECS_SURFACES) {
      writeFile(rel, source);
    }

    const result = runBuild({ cwd });

    const config: BuildConfig = { outDir: undefined, include: ["src/**/*.ts"] };
    const ecsRel = libraryModuleRel(config, { library: ECS_LIBRARY, name: "index" });
    expect(ecsRel).toBe("lib/defold_typescript/ecs/index.lua");
    expect(result.written.filter((rel) => rel === ecsRel)).toHaveLength(1);
    expect(existsSync(path.join(cwd, `${ecsRel}.map`))).toBe(true);
    for (const { rel, kind } of ECS_SURFACES) {
      const outputRel = computeOutputRel(rel, config, kind);
      expect(result.written).toContain(outputRel);
      const lua = readFileSync(path.join(cwd, outputRel), "utf8");
      expect(findEmittedRequires(lua)).toContain("lib.defold_typescript.ecs.index");
    }
  });

  test("writes the ecs module under outDir", () => {
    writeFile("tsconfig.json", ECS_OUTDIR_TSCONFIG);
    writeFile("src/entities.ts", ECS_SURFACES[3].source);

    const result = runBuild({ cwd });

    expect(result.written).toContain("out/lua/lib/defold_typescript/ecs/index.lua");
    expect(existsSync(path.join(cwd, "lib"))).toBe(false);
    const config: BuildConfig = { outDir: "out/lua", include: ["src/**/*.ts"] };
    const moduleRel = computeOutputRel("src/entities.ts", config, "module");
    const lua = readFileSync(path.join(cwd, moduleRel), "utf8");
    expect(findEmittedRequires(lua)).toContain("out.lua.lib.defold_typescript.ecs.index");
  });

  test("writes no ecs module when a source imports only its types", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/entities.ts",
      [
        'import type { World } from "@defold-typescript/types/ecs";',
        "",
        "export function size(_entities: World<{ x: number }>): number {",
        "  return 0;",
        "}",
        "",
      ].join("\n"),
    );

    runBuild({ cwd });

    expect(existsSync(path.join(cwd, "lib/defold_typescript/ecs"))).toBe(false);
  });

  test("fails, writing nothing over it, when a source lands on the ecs output path", () => {
    writeFile("tsconfig.json", ECS_OUTDIR_TSCONFIG);
    writeFile("src/entities.ts", ECS_SURFACES[3].source);
    writeFile("src/lib/defold_typescript/ecs/index.ts", "export const mine = 1;\n");

    let failure: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(BuildFailureError);
    const entries = (failure as BuildFailureError).entries;
    expect(entries.map((entry) => entry.message).join("\n")).toContain(ECS_LIBRARY.label);
    expect(existsSync(path.join(cwd, "out/lua/lib/defold_typescript/ecs/index.lua"))).toBe(false);
  });

  test("a source whose require name is the ecs library's fails the build", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { strict: true },
        include: ["src/**/*.ts", "defold_typescript_ecs/**/*.ts"],
      }),
    );
    writeFile("src/entities.ts", ECS_SURFACES[3].source);
    writeFile("defold_typescript_ecs/index.ts", "export const mine = 1;\n");

    let failure: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(BuildFailureError);
    const entries = (failure as BuildFailureError).entries;
    expect(entries.map((entry) => entry.file)).toContain("defold_typescript_ecs/index.ts");
    expect(entries.map((entry) => entry.message).join("\n")).toContain(
      "defold_typescript_ecs.index",
    );
  });

  const ECS_HSM_SCRIPT = [
    'import { defineScript } from "@defold-typescript/types";',
    'import { processingSystem, requireAll, update, world } from "@defold-typescript/types/ecs";',
    'import { member, tickMachines } from "@defold-typescript/types/ecs/hsm";',
    'import { defineMachine, type MachineInstance } from "@defold-typescript/types/hsm";',
    "",
    'type Ev = { type: "GO" };',
    "interface Ent {",
    "  moving?: true;",
    "  fsm?: MachineInstance<Ent, Ev>;",
    "}",
    "",
    'const movers = processingSystem<Ent>()(requireAll("moving"), { process() {} });',
    'const entities = world<Ent>(tickMachines<Ent>("fsm"), movers);',
    "const walker = defineMachine<Ent, Ev>()({",
    '  initial: "/idle",',
    '  states: { idle: { on: { GO: "/walk" } }, walk: member(entities, "moving") },',
    "});",
    "",
    "export default defineScript({",
    "  init() {",
    "    const e: Ent = {};",
    "    e.fsm = walker.start(e);",
    "    entities.addEntity(e);",
    "  },",
    "  update(_self, dt) {",
    "    update(entities, dt);",
    "  },",
    "});",
    "",
  ].join("\n");

  test("an ecs-only project gets no hsm Lua and no bridge module", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/entities.ts", ECS_SURFACES[3].source);

    const result = runBuild({ cwd });

    expect(result.written).toContain("lib/defold_typescript/ecs/index.lua");
    expect(existsSync(path.join(cwd, "lib/defold_typescript/hsm"))).toBe(false);
    expect(existsSync(path.join(cwd, "lib/defold_typescript/ecs/hsm.lua"))).toBe(false);
  });

  test("an hsm-only project gets no ecs Lua", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/door.ts", HSM_SCRIPT);

    const result = runBuild({ cwd });

    expect(result.written).toContain("lib/defold_typescript/hsm/index.lua");
    expect(existsSync(path.join(cwd, "lib/defold_typescript/ecs"))).toBe(false);
  });

  test("a project using both gets the bridge, which requires only the ecs index", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/walker.ts", ECS_HSM_SCRIPT);

    const result = runBuild({ cwd });

    for (const rel of ["ecs/index.lua", "ecs/hsm.lua", "hsm/index.lua"]) {
      expect(result.written).toContain(`lib/defold_typescript/${rel}`);
    }
    const bridge = readFileSync(path.join(cwd, "lib/defold_typescript/ecs/hsm.lua"), "utf8");
    expect(findEmittedRequires(bridge)).toEqual(["lib.defold_typescript.ecs.index"]);
  });

  test("aggregates diagnostics across multiple broken files", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/a.ts", 'const a: number = "bad";\n');
    writeFile("src/b.ts", "const b: string = 42;\n");

    let caught: Error | undefined;
    try {
      runBuild({ cwd });
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    expect(caught?.message).toContain("src/a.ts");
    expect(caught?.message).toContain("src/b.ts");
  });

  test("surfaces both located lines when a single file has two errors", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", 'const a: number = "bad";\nconst b: string = 42;\n');

    let caught: Error | undefined;
    try {
      runBuild({ cwd });
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    const lines = (caught?.message ?? "")
      .split("\n")
      .filter((l) => /src\/main\.ts:\d+:\d+:/.test(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/src\/main\.ts:1:\d+:/);
    expect(lines[1]).toMatch(/src\/main\.ts:2:\d+:/);
  });

  const RENDER_SCRIPT =
    'import { defineRenderScript } from "@defold-typescript/types";\nexport default defineRenderScript({});\n';

  test("prunes a source's stale .lua/.lua.map when it switches to a render-script kind", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.lua", `return 1\n${GENERATED_BANNER}\n`);
    writeFile("src/main.lua.map", "{}");
    writeFile("src/main.ts", RENDER_SCRIPT);

    const result = runBuild({ cwd });

    expect(result.written).toContain("src/main.ts.render_script");
    expect(existsSync(path.join(cwd, "src/main.ts.render_script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/main.lua"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/main.lua.map"))).toBe(false);
  });

  const EDITOR_SCRIPT = [
    'import { defineEditorScript } from "@defold-typescript/types/editor-script";',
    "export default defineEditorScript({",
    '  get_commands: () => [{ label: "Say Hi", locations: ["Edit"], run: () => print("hi") }],',
    "});",
    "",
  ].join("\n");

  test("builds a defineEditorScript source to a .ts.editor_script returning the hooks table", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/tools.ts", EDITOR_SCRIPT);

    const result = runBuild({ cwd });

    expect(result.written).toContain("src/tools.ts.editor_script");
    const lua = readFileSync(path.join(cwd, "src/tools.ts.editor_script"), "utf8");
    expect(lua).toContain("return {");
    expect(lua).toContain("get_commands =");
    expect(lua).not.toContain("default");
    // The generated banner is a trailer, so the chunk's `return` stays the last
    // Lua statement (a trailing comment after `return` is not a statement).
    expect(lua).toContain(GENERATED_BANNER);
    expect(lua.indexOf("return {")).toBeLessThan(lua.indexOf(GENERATED_BANNER));
  });

  test("checks an editor script against the editor surface and a game script against the runtime's", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/tools.ts",
      [
        'import { defineEditorScript } from "@defold-typescript/types/editor-script";',
        "export default defineEditorScript({",
        "  get_commands: () => {",
        '    print(image.load_file("a.png"));',
        "    return [];",
        "  },",
        "});",
        "",
      ].join("\n"),
    );
    writeFile(
      "src/main.ts",
      [
        'import { defineScript } from "@defold-typescript/types";',
        "export default defineScript({",
        "  init() {",
        '    zip.pack("out.zip", ["a.txt"]);',
        "  },",
        "});",
        "",
      ].join("\n"),
    );

    let caught: Error | undefined;
    try {
      runBuild({ cwd });
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    const located = (caught?.message ?? "")
      .split("\n")
      .filter((l) => /src\/(main|tools)\.ts:\d+:\d+:/.test(l));
    expect(located).toHaveLength(1);
    expect(located[0]).toMatch(/src\/main\.ts:4:\d+:.*Cannot find name 'zip'/);
  });

  test("reports an editor script's runtime-only call on the editor script", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/tools.ts",
      [
        'import { defineEditorScript } from "@defold-typescript/types/editor-script";',
        "export default defineEditorScript({",
        "  get_commands: () => {",
        "    go.get_position();",
        "    return [];",
        "  },",
        "});",
        "",
      ].join("\n"),
    );
    writeFile("src/main.ts", MAIN_SCRIPT);

    const located = locatedBuildErrors();

    expect(located).toHaveLength(1);
    expect(located[0]).toMatch(/src\/tools\.ts:4:\d+:.*Cannot find name 'go'/);
  });

  test("prunes a stale .ts.editor_script when its source switches to a runtime factory", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/tools.ts.editor_script", `return {}\n${GENERATED_BANNER}\n`);
    writeFile("src/tools.ts.editor_script.map", "{}");
    writeFile("src/tools.ts", MAIN_SCRIPT);

    const result = runBuild({ cwd });

    expect(result.written).toContain("src/tools.ts.script");
    expect(existsSync(path.join(cwd, "src/tools.ts.script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/tools.ts.editor_script"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/tools.ts.editor_script.map"))).toBe(false);
  });

  test("warns about a banner-carrying orphan .lua whose .ts source no longer exists", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/keep.ts", "export const k = 1;\n");
    writeFile("src/old.lua", `return 1\n${GENERATED_BANNER}\n`);

    const result = runBuild({ cwd });

    expect(result.warnings.some((w) => w.includes("src/old.lua"))).toBe(true);
  });

  test("does not warn about a hand-authored .lua without the banner, nor the lualib/timers bundles", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/main.ts",
      'import { setTimeout } from "@defold-typescript/types/timers";\nexport const ks = Object.keys({ a: 1 });\nsetTimeout(() => print(1), 10);\n',
    );
    writeFile("src/hand.lua", "return { hand = true }\n");

    const result = runBuild({ cwd });

    expect(existsSync(path.join(cwd, "lib/defold_typescript/lualib_bundle.lua"))).toBe(true);
    expect(existsSync(path.join(cwd, "lib/defold_typescript/timers.lua"))).toBe(true);
    expect(result.warnings).toEqual([]);
  });
});

describe("written lists only files the build changed", () => {
  const BUNDLE_REL = "lib/defold_typescript/lualib_bundle.lua";

  beforeEach(() => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/a.ts", "export const value = 1;\n");
    writeFile("src/b.ts", "export const ks = Object.keys({ a: 1, b: 2 });\n");
  });

  test("a second build with nothing edited lists nothing", () => {
    expect(runBuild({ cwd }).written).toEqual([BUNDLE_REL, "src/a.lua", "src/b.lua"]);

    expect(runBuild({ cwd }).written).toEqual([]);
  });

  test("an edit lists only the edited source's output and leaves the bundle untouched", () => {
    runBuild({ cwd });
    const bundlePath = path.join(cwd, BUNDLE_REL);
    const bundleBefore = readFileSync(bundlePath, "utf8");
    const bundleMtimeBefore = statSync(bundlePath).mtimeMs;

    writeFile("src/a.ts", "export const value = 2;\n");

    expect(runBuild({ cwd }).written).toEqual(["src/a.lua"]);
    expect(readFileSync(bundlePath, "utf8")).toBe(bundleBefore);
    expect(statSync(bundlePath).mtimeMs).toBe(bundleMtimeBefore);
  });

  test("build on an up-to-date project reports an empty written list", async () => {
    runBuild({ cwd });
    const json = captureStreams();
    const human = captureStreams();

    const jsonCode = await dispatch(["build", "--json", cwd], json.io, {
      editorClient: makeBuildEditor(null).client,
    });
    const humanCode = await dispatch(["build", cwd], human.io, {
      editorClient: makeBuildEditor(null).client,
    });

    expect(jsonCode).toBe(0);
    expect(json.out()).toContain('"written":[]');
    expect(humanCode).toBe(0);
    expect(human.out()).toContain("defold-typescript build: wrote 0 files\n");
  });
});

describe("runBuild outDir tree mirroring", () => {
  const NESTED_SCRIPT =
    'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() {} });\n';

  test("mirrors a nested source tree under a configured outDir", () => {
    writeFile("tsconfig.json", OUTDIR_TSCONFIG);
    writeFile("src/util.ts", "export const u = 1;\n");
    writeFile("src/world/player.ts", NESTED_SCRIPT);
    writeFile("src/world/ui/hud.ts", NESTED_SCRIPT);

    const result = runBuild({ cwd });

    const mirrored = [
      "out/lua/util.lua",
      "out/lua/world/player.ts.script",
      "out/lua/world/ui/hud.ts.script",
    ];
    for (const rel of mirrored) {
      expect(existsSync(path.join(cwd, rel))).toBe(true);
      expect(result.written).toContain(rel);
    }

    // Output must not also land alongside the source under src/.
    expect(existsSync(path.join(cwd, "src/util.lua"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/world/player.ts.script"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/world/ui/hud.ts.script"))).toBe(false);

    // The returned manifest matches what actually landed on disk.
    for (const rel of result.written) {
      expect(existsSync(path.join(cwd, rel))).toBe(true);
    }
  });

  test("lualib bundle and timers runtime, when emitted, land in the outDir runtime folder", () => {
    writeFile("tsconfig.json", OUTDIR_TSCONFIG);
    writeFile("src/world/player.ts", NESTED_SCRIPT);

    const result = runBuild({ cwd });

    for (const rootFile of [
      "out/lua/lib/defold_typescript/lualib_bundle.lua",
      "out/lua/lib/defold_typescript/timers.lua",
    ]) {
      if (result.written.includes(rootFile)) {
        expect(existsSync(path.join(cwd, rootFile))).toBe(true);
      }
    }
    // Never re-rooted under the source subtree.
    expect(result.written).not.toContain("out/lua/world/lib/defold_typescript/lualib_bundle.lua");
    expect(result.written).not.toContain("out/lua/world/lib/defold_typescript/timers.lua");
  });

  // The only cover these two chunk kinds get: the resolution check reads
  // `result.lua` alone, so neither a companion nor a generated runtime is ever
  // scanned by it.
  test("a component, its companion and a module it pulls in all require their written paths", () => {
    writeFile("tsconfig.json", OUTDIR_TSCONFIG);
    writeFile(
      "src/math/clamp.ts",
      "export const clamp = (n: number): number => (n < 0 ? 0 : n);\n",
    );
    writeFile(
      "src/world/player.ts",
      [
        'import { defineScript } from "@defold-typescript/types";',
        'import { clamp } from "../math/clamp";',
        "export const health = clamp(-1);",
        "export default defineScript({ init() { print(health); } });",
        "",
      ].join("\n"),
    );
    writeFile(
      "src/world/hud.ts",
      [
        'import { defineScript } from "@defold-typescript/types";',
        'import { health } from "./player";',
        "export default defineScript({ init() { print(health); } });",
        "",
      ].join("\n"),
    );

    const result = runBuild({ cwd });

    const componentRel = computeOutputRel("src/world/player.ts", OUTDIR_CONFIG, "script");
    const companionRel = computeOutputRel("src/world/player.ts", OUTDIR_CONFIG, "module");
    const clampRel = computeOutputRel("src/math/clamp.ts", OUTDIR_CONFIG, "module");
    const hudRel = computeOutputRel("src/world/hud.ts", OUTDIR_CONFIG, "script");
    for (const rel of [componentRel, companionRel, clampRel, hudRel]) {
      expect(result.written).toContain(rel);
      expect(existsSync(path.join(cwd, rel))).toBe(true);
    }

    // The component reaches its own companion, and the companion reaches the
    // third module the split carried its statements away from.
    expect(readFileSync(path.join(cwd, componentRel), "utf8")).toContain(
      `require("${requirePathForRel(companionRel)}")`,
    );
    expect(readFileSync(path.join(cwd, companionRel), "utf8")).toContain(
      `require("${requirePathForRel(clampRel)}")`,
    );
    expect(readFileSync(path.join(cwd, hudRel), "utf8")).toContain(
      `require("${requirePathForRel(companionRel)}")`,
    );

    // Every build-owned require in every written chunk reaches a written file.
    for (const rel of [componentRel, companionRel, clampRel, hudRel]) {
      expect(readFileSync(path.join(cwd, rel), "utf8")).not.toContain('require("src.');
    }
  });

  test("the written timers runtime requires the relocated lualib bundle", () => {
    writeFile("tsconfig.json", OUTDIR_TSCONFIG);
    writeFile(
      "src/main.ts",
      [
        'import { setTimeout } from "@defold-typescript/types/timers";',
        "export const ks = Object.keys({ a: 1 });",
        "setTimeout(() => print(ks.length), 250);",
        "",
      ].join("\n"),
    );

    const result = runBuild({ cwd });

    const bundleRel = lualibBundleRel(OUTDIR_CONFIG);
    const runtimeRel = timersModuleRel(OUTDIR_CONFIG);
    expect(result.written).toContain(bundleRel);
    expect(result.written).toContain(runtimeRel);

    const runtime = readFileSync(path.join(cwd, runtimeRel), "utf8");
    expect(runtime).toContain(`require("${requirePathForRel(bundleRel)}")`);
    expect(runtime).not.toContain('require("lualib_bundle")');

    const main = readFileSync(
      path.join(cwd, computeOutputRel("src/main.ts", OUTDIR_CONFIG, "module")),
      "utf8",
    );
    expect(main).toContain(`require("${requirePathForRel(bundleRel)}")`);
    expect(main).toContain(`require("${requirePathForRel(runtimeRel)}")`);
  });
});

describe("runBuild unaddressable runtime artifacts", () => {
  // A dot in the `outDir` is underscored by the require rule but kept in the
  // written path, so neither artifact can be named by any require. Nothing
  // reports it today: the resolution check never scans a generated chunk, and
  // both names are exempt from it anyway.
  test("a dotted outDir fails the build for the lualib bundle and writes nothing", () => {
    writeFile("tsconfig.json", DOTTED_OUTDIR_TSCONFIG);
    writeFile("src/main.ts", "export const ks = Object.keys({ a: 1, b: 2 });\n");

    let thrown: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const message = (thrown as BuildFailureError).message;
    expect(message).toContain("build.out/lib/defold_typescript/lualib_bundle.lua");
    expect(message).toContain("build_out.lib.defold_typescript.lualib_bundle");
    expect(existsSync(path.join(cwd, "build.out"))).toBe(false);
  });

  test("a dotted outDir fails the build for the timers runtime and writes nothing", () => {
    writeFile("tsconfig.json", DOTTED_OUTDIR_TSCONFIG);
    writeFile(
      "src/main.ts",
      'import { setInterval } from "@defold-typescript/types/timers";\nsetInterval(() => print(1), 1000);\n',
    );

    let thrown: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const message = (thrown as BuildFailureError).message;
    expect(message).toContain("build.out/lib/defold_typescript/timers.lua");
    expect(message).toContain("build_out.lib.defold_typescript.timers");
    expect(existsSync(path.join(cwd, "build.out"))).toBe(false);
  });
});

describe("runBuild runtime folder", () => {
  const RUNTIME_SCRIPT = [
    'import { defineScript } from "@defold-typescript/types";',
    'import { defineMachine } from "@defold-typescript/types/hsm";',
    'import { sequence } from "@defold-typescript/types/hsm/async";',
    'import { messageEvents } from "@defold-typescript/types/hsm/defold";',
    'import { setTimeout } from "@defold-typescript/types/timers";',
    'import { keyCount } from "./util";',
    "",
    'const events = messageEvents(["trigger_response"]);',
    'const door = defineMachine<{}, { type: "trigger_response"; enter: boolean }>()({',
    '  initial: "/opening",',
    "  states: {",
    "    opening: {",
    "      task: sequence((_ctx, signal) => signal.wait(0.5)),",
    '      on: { trigger_response: "/open" },',
    "    },",
    "    open: {},",
    "  },",
    "});",
    "",
    "export default defineScript({",
    "  init() {",
    "    door.start({});",
    "    setTimeout(() => print(keyCount({ a: 1 })), 250);",
    "  },",
    "  on_message(_self, message_id, message, sender) {",
    "    events.toEvent(message_id, message, sender);",
    "  },",
    "});",
    "",
  ].join("\n");
  const UTIL_MODULE = "export const keyCount = (o: object): number => Object.keys(o).length;\n";

  // A map reaches the hsm source through a relative `sourceRoot`, which cannot
  // cross drives on Windows (a checkout on D:, the temp folder on C:), so the
  // project sits on the source's drive.
  beforeEach(() => {
    const root = path.parse(resolveLibrarySourceDir(HSM_LIBRARY) ?? cwd).root;
    if (path.parse(cwd).root.toLowerCase() === root.toLowerCase()) return;
    rmSync(cwd, { recursive: true, force: true });
    cwd = mkdtempSync(path.join(root, "defold-typescript-build-"));
  });

  function writeRuntimeProject(outDir: string | undefined, runtimeDir: string | undefined): void {
    writeFile(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { strict: true, ...(outDir !== undefined ? { outDir } : {}) },
        include: ["src/**/*.ts"],
      }),
    );
    if (runtimeDir !== undefined) {
      writeFile(
        "package.json",
        JSON.stringify({ "defold-typescript": { "runtime-dir": runtimeDir } }),
      );
    }
    writeFile("src/door.ts", RUNTIME_SCRIPT);
    writeFile("src/util.ts", UTIL_MODULE);
  }

  test.each([
    { outDir: undefined, runtimeDir: undefined, folder: "lib/defold_typescript" },
    { outDir: "out/lua", runtimeDir: undefined, folder: "out/lua/lib/defold_typescript" },
    { outDir: "out/lua", runtimeDir: "vendor/rt", folder: "out/lua/vendor/rt" },
  ])(
    "writes every runtime file in $folder, and every require loads a written file",
    ({ outDir, runtimeDir, folder }) => {
      writeRuntimeProject(outDir, runtimeDir);

      const result = runBuild({ cwd });

      const runtimeRels = [
        `${folder}/lualib_bundle.lua`,
        `${folder}/timers.lua`,
        `${folder}/hsm/index.lua`,
        `${folder}/hsm/defold.lua`,
        `${folder}/hsm/async.lua`,
      ];
      for (const rel of runtimeRels) {
        expect(result.written).toContain(rel);
      }
      const outputRoot = outDir ?? "";
      for (const legacy of [
        "lualib_bundle.lua",
        "defold_typescript_timers.lua",
        "defold_typescript_hsm",
      ]) {
        expect(existsSync(path.join(cwd, outputRoot, legacy))).toBe(false);
      }

      // Lua's loader turns every dot in a require name into a folder separator,
      // so each require must name a file the build wrote under cwd.
      const required = new Set<string>();
      for (const rel of result.written) {
        if (!rel.endsWith(".lua") && !rel.endsWith(".ts.script")) {
          continue;
        }
        for (const { path: requirePath } of scanEmittedRequires(
          readFileSync(path.join(cwd, rel), "utf8"),
        )) {
          required.add(requirePath);
          const loadPath = `${requirePath.replace(/\./g, "/")}.lua`;
          expect({ rel, requirePath, loads: existsSync(path.join(cwd, loadPath)) }).toEqual({
            rel,
            requirePath,
            loads: true,
          });
        }
      }
      for (const rel of runtimeRels) {
        expect([...required]).toContain(requirePathForRel(rel));
      }
    },
  );

  test.each([
    { outDir: undefined, runtimeDir: undefined, folder: "lib/defold_typescript" },
    { outDir: "out/lua", runtimeDir: "a/b/c/rt", folder: "out/lua/a/b/c/rt" },
  ])(
    "each hsm map in $folder opens the hsm source the module was compiled from",
    ({ outDir, runtimeDir, folder }) => {
      writeRuntimeProject(outDir, runtimeDir);

      runBuild({ cwd });

      const sourceDir = resolveLibrarySourceDir(HSM_LIBRARY);
      expect(sourceDir).not.toBeNull();
      for (const name of ["index", "defold", "async"]) {
        const mapAbs = path.join(cwd, folder, "hsm", `${name}.lua.map`);
        const map = JSON.parse(readFileSync(mapAbs, "utf8"));
        // The Local Lua Debugger's rule: the map's folder, then `sourceRoot`, then the source.
        const source = path.resolve(path.dirname(mapAbs), map.sourceRoot || ".", map.sources[0]);
        expect(source).toBe(path.join(sourceDir ?? "", `${name}.ts`));
        expect(existsSync(source)).toBe(true);
      }
    },
  );

  test("a line of the written async module maps to the hsm source line it came from", () => {
    writeRuntimeProject(undefined, undefined);

    runBuild({ cwd });

    const rel = "lib/defold_typescript/hsm/async.lua";
    const lines = readFileSync(path.join(cwd, rel), "utf8").split("\n");
    expect(lines).toContain('local ____lualib = require("lib.defold_typescript.lualib_bundle")');
    const generatedLine = lines.findIndex((line) =>
      line.startsWith("function ____exports.sequence("),
    );
    expect(generatedLine).toBeGreaterThanOrEqual(0);
    const map = JSON.parse(readFileSync(path.join(cwd, `${rel}.map`), "utf8"));
    const [segment] = decodeMappings(map.mappings)[generatedLine] ?? [];
    expect(segment).toBeDefined();
    const [, sourceIndex, sourceLine] = segment ?? [];
    const source = path.resolve(
      path.join(cwd, path.dirname(rel)),
      map.sourceRoot || ".",
      map.sources[sourceIndex ?? 0],
    );
    expect(readFileSync(source, "utf8").split("\n")[sourceLine ?? -1]).toContain(
      "function sequence",
    );
  });

  test("a line of the written ecs module maps past the license header to its source line", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }),
    );
    writeFile(
      "src/entities.ts",
      [
        'import { system, world } from "@defold-typescript/types/ecs";',
        "",
        "export const entities = world<{ x: number }>(system<{ x: number }>()({}));",
        "",
      ].join("\n"),
    );

    runBuild({ cwd });

    const rel = "lib/defold_typescript/ecs/index.lua";
    const lines = readFileSync(path.join(cwd, rel), "utf8").split("\n");
    expect(lines[0]).toBe("--[[");
    const generatedLine = lines.findIndex((line) =>
      line.startsWith("function ____exports.system("),
    );
    expect(generatedLine).toBeGreaterThan(0);
    const map = JSON.parse(readFileSync(path.join(cwd, `${rel}.map`), "utf8"));
    const [segment] = decodeMappings(map.mappings)[generatedLine] ?? [];
    expect(segment).toBeDefined();
    const [, sourceIndex, sourceLine] = segment ?? [];
    const source = path.resolve(
      path.join(cwd, path.dirname(rel)),
      map.sourceRoot || ".",
      map.sources[sourceIndex ?? 0],
    );
    const ecsSource = path.join(resolveLibrarySourceDir(ECS_LIBRARY) ?? "", "index.ts");
    expect(source).toBe(ecsSource);
    const sourceLines = readFileSync(source, "utf8").split("\n");
    expect(sourceLine).toBe(
      sourceLines.findIndex((line) => line.startsWith("export function system<")),
    );
  });

  test("a runtime-dir with a dot in a folder name fails the build before writing anything", () => {
    writeRuntimeProject("out/lua", "lib/rt.v2");

    expect(() => runBuild({ cwd })).toThrow(/"defold-typescript"\."runtime-dir".*"lib\/rt\.v2"/);
    expect(existsSync(path.join(cwd, "out"))).toBe(false);
  });

  const LEGACY_RUNTIME_RELS = [
    "lualib_bundle.lua",
    "defold_typescript_timers.lua",
    "defold_typescript_hsm/index.lua",
  ];
  const HSM_MODULE = [
    'import { defineMachine } from "@defold-typescript/types/hsm";',
    'export const door = defineMachine<{}, { type: "GO" }>()({',
    '  initial: "/idle",',
    '  states: { idle: { on: { GO: "/done" } }, done: {} },',
    "});",
    "",
  ].join("\n");

  function writeLegacyRuntime(): void {
    for (const rel of LEGACY_RUNTIME_RELS) {
      writeFile(rel, `return {}\n${GENERATED_BANNER}\n`);
    }
  }

  test("an upgraded project loses the runtime files an earlier build wrote at the output root", () => {
    writeLegacyRuntime();
    writeRuntimeProject(undefined, undefined);

    const result = runBuild({ cwd });

    for (const rel of LEGACY_RUNTIME_RELS) {
      expect(existsSync(path.join(cwd, rel))).toBe(false);
    }
    expect(existsSync(path.join(cwd, "defold_typescript_hsm"))).toBe(false);
    for (const rel of [
      "lib/defold_typescript/lualib_bundle.lua",
      "lib/defold_typescript/timers.lua",
      "lib/defold_typescript/hsm/index.lua",
    ]) {
      expect(result.written).toContain(rel);
      expect(existsSync(path.join(cwd, rel))).toBe(true);
    }
  });

  test("the old runtime files go even when the program needs none of them", () => {
    writeLegacyRuntime();
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);

    runBuild({ cwd });

    for (const rel of LEGACY_RUNTIME_RELS) {
      expect(existsSync(path.join(cwd, rel))).toBe(false);
    }
    expect(existsSync(path.join(cwd, "defold_typescript_hsm"))).toBe(false);
  });

  test("cleanup keeps root files the build did not write", () => {
    const foreign = "-- another toolchain's bundle\nreturn {}\n";
    const notes = "kept by hand\n";
    writeFile("lualib_bundle.lua", foreign);
    writeFile("defold_typescript_hsm/debug.lua", foreign);
    writeFile("defold_typescript_hsm/notes.txt", notes);
    writeRuntimeProject(undefined, undefined);

    runBuild({ cwd });

    expect(readFileSync(path.join(cwd, "lualib_bundle.lua"), "utf8")).toBe(foreign);
    expect(readFileSync(path.join(cwd, "defold_typescript_hsm/debug.lua"), "utf8")).toBe(foreign);
    expect(readFileSync(path.join(cwd, "defold_typescript_hsm/notes.txt"), "utf8")).toBe(notes);
  });

  test("cleanup keeps a live source's output on an old runtime path", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { strict: true, outDir: "out" },
        include: ["src/**/*.ts"],
      }),
    );
    writeFile("src/door.ts", HSM_MODULE);
    writeFile("src/defold_typescript_hsm/index.ts", "export const mine = 1;\n");

    const result = runBuild({ cwd });

    expect(result.written).toContain("out/defold_typescript_hsm/index.lua");
    const lua = readFileSync(path.join(cwd, "out/defold_typescript_hsm/index.lua"), "utf8");
    expect(lua).toContain("mine");
    expect(lua.split("\n")).toContain(GENERATED_BANNER);
  });

  test("a source whose require name is the hsm library's fails the build", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { strict: true },
        include: ["src/**/*.ts", "defold_typescript_hsm/**/*.ts"],
      }),
    );
    writeFile("src/door.ts", HSM_MODULE);
    writeFile("defold_typescript_hsm/index.ts", "export const mine = 1;\n");

    let failure: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(BuildFailureError);
    const files = (failure as BuildFailureError).entries.map((entry) => entry.file);
    expect(files).toContain("defold_typescript_hsm/index.ts");
  });

  test("a root lualib_bundle source builds until the program needs the bundle", () => {
    writeFile(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["**/*.ts"] }),
    );
    writeFile("lualib_bundle.ts", "export const mine = 1;\n");
    writeFile("main.ts", MAIN_SCRIPT);

    expect(runBuild({ cwd }).written).toContain("lualib_bundle.lua");

    writeFile("keys.ts", "export const ks = Object.keys({ a: 1 });\n");
    let failure: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(BuildFailureError);
    expect((failure as BuildFailureError).message).toContain("lualib_bundle.ts");
  });

  const BUNDLE_REL = "lib/defold_typescript/lualib_bundle.lua";
  const KEYS_SOURCE = "export const ks = Object.keys({ a: 1 });\n";
  const PLAIN_SOURCE = "export const answer = 42;\n";

  test("a clean build removes a runtime file nothing requires", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", KEYS_SOURCE);
    expect(runBuild({ cwd }).written).toContain(BUNDLE_REL);

    writeFile("src/main.ts", PLAIN_SOURCE);
    const result = runBuild({ cwd });

    expect(existsSync(path.join(cwd, BUNDLE_REL))).toBe(false);
    expect(result.removed).toEqual([BUNDLE_REL]);
    expect(result.lualibRequiredBy).toEqual([]);
    expect(runBuild({ cwd }).removed).toEqual([]);
  });

  test("keeps the bundle while an unchanged output still requires it", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/a.ts", KEYS_SOURCE);
    writeFile("src/b.ts", KEYS_SOURCE);
    runBuild({ cwd });

    writeFile("src/b.ts", PLAIN_SOURCE);
    const result = runBuild({ cwd });

    // The bundle is unchanged, so this build does not list it as written.
    expect(result.written).toEqual(["src/b.lua"]);
    expect(existsSync(path.join(cwd, BUNDLE_REL))).toBe(true);
    expect(result.removed).toEqual([]);
    expect(result.lualibRequiredBy).toEqual(["src/a.lua"]);
  });

  test("leaves a runtime file without the generated banner", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", PLAIN_SOURCE);
    writeFile(BUNDLE_REL, "return {}\n");

    const result = runBuild({ cwd });

    expect(readFileSync(path.join(cwd, BUNDLE_REL), "utf8")).toBe("return {}\n");
    expect(result.removed).toEqual([]);
  });

  test.each([
    {
      rel: "scripts/helper.lua",
      text: 'local lualib = require "lib.defold_typescript.lualib_bundle"\n',
    },
    {
      rel: "main/hand.script",
      text: "local lualib = require('lib.defold_typescript.lualib_bundle')\n",
    },
  ])("keeps a runtime file the project's own Lua requires ($rel)", ({ rel, text }) => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", KEYS_SOURCE);
    runBuild({ cwd });
    writeFile(rel, text);

    writeFile("src/main.ts", PLAIN_SOURCE);
    const result = runBuild({ cwd });

    expect(existsSync(path.join(cwd, BUNDLE_REL))).toBe(true);
    expect(result.removed).toEqual([]);
  });

  test("a failing build removes nothing, and the next clean build does", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", KEYS_SOURCE);
    runBuild({ cwd });

    writeFile("src/main.ts", PLAIN_SOURCE);
    writeFile("src/broken.ts", 'export const n: number = "x";\n');
    expect(() => runBuild({ cwd })).toThrow(BuildFailureError);
    expect(existsSync(path.join(cwd, BUNDLE_REL))).toBe(true);

    rmSync(path.join(cwd, "src/broken.ts"));
    const result = runBuild({ cwd });

    expect(existsSync(path.join(cwd, BUNDLE_REL))).toBe(false);
    expect(result.removed).toEqual([BUNDLE_REL]);
  });

  test("removes the timers runtime and an hsm module the program stopped importing", () => {
    const timersRel = "lib/defold_typescript/timers.lua";
    const asyncRel = "lib/defold_typescript/hsm/async.lua";
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/main.ts",
      [
        'import { sequence } from "@defold-typescript/types/hsm/async";',
        'import { setTimeout } from "@defold-typescript/types/timers";',
        'export const task = sequence<{}, { type: "GO" }>((_ctx, signal) => signal.wait(0.5));',
        "setTimeout(() => print(1), 250);",
        "",
      ].join("\n"),
    );
    const first = runBuild({ cwd });
    expect(first.written).toContain(timersRel);
    expect(first.written).toContain(asyncRel);
    expect(existsSync(path.join(cwd, `${asyncRel}.map`))).toBe(true);

    writeFile("src/main.ts", PLAIN_SOURCE);
    const result = runBuild({ cwd });

    for (const rel of [BUNDLE_REL, timersRel, asyncRel, `${asyncRel}.map`]) {
      expect({ rel, exists: existsSync(path.join(cwd, rel)) }).toEqual({ rel, exists: false });
    }
    expect(existsSync(path.join(cwd, "lib/defold_typescript/hsm"))).toBe(false);
    expect(result.removed).toEqual([asyncRel, BUNDLE_REL, timersRel]);
  });

  const OCCUPANT_IMPORT = 'import { tick } from "./lib/defold_typescript/timers";';

  test.each([
    { name: "module", text: "export const tick = (): number => 1;\n" },
    {
      name: "script companion",
      text: [
        'import { defineScript } from "@defold-typescript/types";',
        "export const tick = 1;",
        "export default defineScript({ init() { print(tick); } });",
        "",
      ].join("\n"),
    },
  ])("keeps a source output that lands on a runtime path ($name)", ({ text }) => {
    const occupantRel = timersModuleRel(OUTDIR_CONFIG);
    writeFile("tsconfig.json", OUTDIR_TSCONFIG);
    writeFile("src/lib/defold_typescript/timers.ts", text);
    writeFile("src/main.ts", `${OCCUPANT_IMPORT}\nexport const ks = Object.keys({ a: tick });\n`);
    const first = runBuild({ cwd });

    expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
    expect(first.removed).toEqual([]);

    writeFile("src/main.ts", `${OCCUPANT_IMPORT}\nexport const t = tick;\n`);
    const result = runBuild({ cwd });

    expect(result.written).not.toContain(occupantRel);
    expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
    expect(result.removed).toEqual([lualibBundleRel(OUTDIR_CONFIG)]);
  });

  const CASED_OCCUPANT_SOURCE = "src/lib/defold_typescript/Timers.ts";
  const CASED_OCCUPANT_IMPORT = 'import { tick } from "./lib/defold_typescript/Timers";';

  describe.skipIf(!TMP_FOLDS_CASE)("on a disk that ignores letter case", () => {
    test.each([
      { name: "module", text: "export const tick = (): number => 1;\n" },
      {
        name: "script companion",
        text: [
          'import { defineScript } from "@defold-typescript/types";',
          "export const tick = 1;",
          "export default defineScript({ init() { print(tick); } });",
          "",
        ].join("\n"),
      },
    ])("keeps a source output a differently cased runtime path reaches ($name)", ({ text }) => {
      const occupantRel = computeOutputRel(CASED_OCCUPANT_SOURCE, OUTDIR_CONFIG, "module");
      writeFile("tsconfig.json", OUTDIR_TSCONFIG);
      writeFile(CASED_OCCUPANT_SOURCE, text);
      writeFile(
        "src/main.ts",
        `${CASED_OCCUPANT_IMPORT}\nexport const ks = Object.keys({ a: tick });\n`,
      );
      const first = runBuild({ cwd });

      expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
      expect(first.removed).toEqual([]);

      writeFile("src/main.ts", `${CASED_OCCUPANT_IMPORT}\nexport const t = tick;\n`);
      const result = runBuild({ cwd });

      expect(result.written).not.toContain(occupantRel);
      expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
      expect(result.removed).toEqual([lualibBundleRel(OUTDIR_CONFIG)]);
    });

    test("keeps a source output a differently cased legacy runtime path reaches", () => {
      writeFile("tsconfig.json", OUTDIR_TSCONFIG);
      writeFile("src/Defold_Typescript_Timers.ts", "export const tick = 1;\n");
      runBuild({ cwd });

      const occupantRel = computeOutputRel(
        "src/Defold_Typescript_Timers.ts",
        OUTDIR_CONFIG,
        "module",
      );
      expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
    });
  });

  describe.skipIf(TMP_FOLDS_CASE)("on a case-sensitive disk", () => {
    test("removes a stale runtime file whose path differs from a source output only in case", () => {
      const occupantRel = computeOutputRel(CASED_OCCUPANT_SOURCE, OUTDIR_CONFIG, "module");
      writeFile("tsconfig.json", OUTDIR_TSCONFIG);
      writeFile(CASED_OCCUPANT_SOURCE, "export const tick = (): number => 1;\n");
      writeFile(
        "src/main.ts",
        [
          CASED_OCCUPANT_IMPORT,
          'import { setTimeout } from "@defold-typescript/types/timers";',
          "setTimeout(() => print(tick()), 250);",
          "",
        ].join("\n"),
      );
      runBuild({ cwd });

      expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
      expect(existsSync(path.join(cwd, timersModuleRel(OUTDIR_CONFIG)))).toBe(true);

      writeFile("src/main.ts", `${CASED_OCCUPANT_IMPORT}\nexport const t = tick;\n`);
      const result = runBuild({ cwd });

      expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
      expect(existsSync(path.join(cwd, timersModuleRel(OUTDIR_CONFIG)))).toBe(false);
      expect(result.removed).toEqual([
        lualibBundleRel(OUTDIR_CONFIG),
        timersModuleRel(OUTDIR_CONFIG),
      ]);
    });
  });

  test("keeps the runtime files a runtime kept for hand-written Lua requires", () => {
    const timersRel = "lib/defold_typescript/timers.lua";
    const asyncRel = "lib/defold_typescript/hsm/async.lua";
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/main.ts",
      [
        'import { sequence } from "@defold-typescript/types/hsm/async";',
        'import { setTimeout } from "@defold-typescript/types/timers";',
        'export const task = sequence<{}, { type: "GO" }>((_ctx, signal) => signal.wait(0.5));',
        "setTimeout(() => print(1), 250);",
        "",
      ].join("\n"),
    );
    runBuild({ cwd });
    writeFile("scripts/hand.lua", 'local timers = require "lib.defold_typescript.timers"\n');

    writeFile("src/main.ts", PLAIN_SOURCE);
    const result = runBuild({ cwd });

    expect(existsSync(path.join(cwd, timersRel))).toBe(true);
    expect(existsSync(path.join(cwd, BUNDLE_REL))).toBe(true);
    expect(existsSync(path.join(cwd, asyncRel))).toBe(false);
    expect(existsSync(path.join(cwd, `${asyncRel}.map`))).toBe(false);
    expect(result.removed).toEqual([asyncRel]);
  });
});

function captureStreams() {
  const outChunks: Buffer[] = [];
  const errChunks: Buffer[] = [];
  const collect = (chunks: Buffer[]) =>
    new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        cb();
      },
    });
  return {
    io: { stdout: collect(outChunks), stderr: collect(errChunks) },
    out: () => Buffer.concat(outChunks).toString("utf8"),
    err: () => Buffer.concat(errChunks).toString("utf8"),
  };
}

interface BuildEditor {
  readonly client: WatchEditorClient;
  resolveCount(): number;
  consoleOpenCount(): number;
  postCount(): number;
  compileCount(): number;
  /** Whether the built chunk was already on disk when each compile was posted. */
  chunkWrittenAtCompile(): readonly boolean[];
  /** The `focus` each run was posted with, in order. */
  runFocuses(): readonly boolean[];
  /** Whether the built chunk was already on disk when each run was posted. */
  chunkWrittenAtRun(): readonly boolean[];
  /** The signal production handed the most recent resolve, if any. */
  lastResolveSignal(): AbortSignal | undefined;
}

const COMPILE_SUCCEEDED: CompileAnswer = {
  outcome: "compiled",
  result: { success: true, issues: [] },
};

const RUNNING_AT = "http://127.0.0.1:57069";

const RUN_SUCCEEDED: RunAnswer = {
  outcome: "ran",
  result: { success: true, issues: [], targetUrl: RUNNING_AT },
};

function makeBuildEditor(
  baseUrl: string | null,
  compileAnswer: (cwd: string) => CompileAnswer = () => COMPILE_SUCCEEDED,
  runAnswer: (cwd: string) => RunAnswer = () => RUN_SUCCEEDED,
): BuildEditor {
  const counts = { resolves: 0, consoles: 0, posts: 0, compiles: 0 };
  const chunkWritten: boolean[] = [];
  const runFocuses: boolean[] = [];
  const chunkWrittenAtRun: boolean[] = [];
  let lastSignal: AbortSignal | undefined;
  return {
    client: {
      resolve(_cwd, signal) {
        counts.resolves += 1;
        lastSignal = signal;
        return Promise.resolve(baseUrl === null ? null : { baseUrl });
      },
      postCommand() {
        counts.posts += 1;
        return Promise.resolve({ outcome: "accepted" as const, result: null });
      },
      openConsole() {
        counts.consoles += 1;
        return Promise.resolve(null);
      },
      compile(projectDir) {
        counts.compiles += 1;
        chunkWritten.push(existsSync(path.join(projectDir, "src/main.ts.script")));
        return Promise.resolve(compileAnswer(projectDir));
      },
      run(projectDir, options) {
        runFocuses.push(options.focus);
        chunkWrittenAtRun.push(existsSync(path.join(projectDir, "src/main.ts.script")));
        return Promise.resolve(runAnswer(projectDir));
      },
    },
    resolveCount: () => counts.resolves,
    consoleOpenCount: () => counts.consoles,
    postCount: () => counts.posts,
    compileCount: () => counts.compiles,
    chunkWrittenAtCompile: () => chunkWritten,
    runFocuses: () => runFocuses,
    chunkWrittenAtRun: () => chunkWrittenAtRun,
    lastResolveSignal: () => lastSignal,
  };
}

/** An editor that answers its port probe but never finishes resolving. */
function makeHungBuildEditor(): BuildEditor {
  const counts = { resolves: 0, consoles: 0, posts: 0 };
  let lastSignal: AbortSignal | undefined;
  return {
    client: {
      resolve(_cwd, signal) {
        counts.resolves += 1;
        lastSignal = signal;
        return new Promise<never>(() => {});
      },
      postCommand() {
        counts.posts += 1;
        return Promise.resolve({ outcome: "accepted" as const, result: null });
      },
      openConsole() {
        counts.consoles += 1;
        return Promise.resolve(null);
      },
    },
    resolveCount: () => counts.resolves,
    consoleOpenCount: () => counts.consoles,
    postCount: () => counts.posts,
    compileCount: () => 0,
    chunkWrittenAtCompile: () => [],
    runFocuses: () => [],
    chunkWrittenAtRun: () => [],
    lastResolveSignal: () => lastSignal,
  };
}

describe("build editor attach", () => {
  beforeEach(() => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);
  });

  test("a running editor is named once, and no console stream or command is opened", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { editorClient: editor.client });

    expect(code).toBe(0);
    expect(countMatches(err(), /http:\/\/localhost:4242/g)).toBe(1);
    expect(editor.consoleOpenCount()).toBe(0);
    expect(editor.postCount()).toBe(0);
  });

  test("no editor leaves stdout and the exit code exactly as an attached run, and adds no stderr", async () => {
    // Both compared runs then find every output current, so their stdout agrees.
    runBuild({ cwd });
    const attached = captureStreams();
    const attachedCode = await dispatch(["build", cwd], attached.io, {
      editorClient: makeBuildEditor("http://localhost:4242").client,
    });

    const headlessEditor = makeBuildEditor(null);
    const headless = captureStreams();
    const headlessCode = await dispatch(["build", cwd], headless.io, {
      editorClient: headlessEditor.client,
    });

    expect(headlessCode).toBe(attachedCode);
    expect(headless.out()).toBe(attached.out());
    expect(headless.err()).toBe("");
    expect(headlessEditor.resolveCount()).toBe(1);
  });

  test("an editor that never answers is treated as absent rather than blocking the build", async () => {
    // Both compared runs then find every output current, so their stdout agrees.
    runBuild({ cwd });
    const attached = captureStreams();
    const attachedCode = await dispatch(["build", cwd], attached.io, {
      editorClient: makeBuildEditor(null).client,
    });

    const hung = makeHungBuildEditor();
    const probed = captureStreams();
    const probedCode = await dispatch(["build", cwd], probed.io, {
      editorClient: hung.client,
      editorProbeTimeoutMs: 10,
    });

    expect(probedCode).toBe(attachedCode);
    expect(probed.out()).toBe(attached.out());
    expect(probed.err()).toBe("");
    expect(hung.resolveCount()).toBe(1);
  });

  test("the probe timeout releases the request instead of leaving it in flight", async () => {
    const hung = makeHungBuildEditor();
    const { io } = captureStreams();

    await dispatch(["build", cwd], io, {
      editorClient: hung.client,
      editorProbeTimeoutMs: 10,
    });

    expect(hung.lastResolveSignal()?.aborted).toBe(true);
  });

  test("a responsive editor's probe is never aborted", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { editorClient: editor.client });

    expect(code).toBe(0);
    expect(countMatches(err(), /http:\/\/localhost:4242/g)).toBe(1);
    expect(editor.lastResolveSignal()?.aborted).toBe(false);
  });

  test("build --json emits no free-text attach line", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io, out, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { editorClient: editor.client });

    expect(code).toBe(0);
    for (const line of out().trimEnd().split("\n")) {
      expect(() => JSON.parse(line) as unknown).not.toThrow();
    }
    expect(out()).not.toContain("http://localhost:4242");
    expect(err()).not.toContain("http://localhost:4242");
  });
});

/** An issue on the built chunk's `vmath.vector3` line, which is authored line 2. */
function chunkIssue(projectDir: string): EditorIssue {
  const lua = readFileSync(path.join(projectDir, "src/main.ts.script"), "utf8").split("\n");
  const line = lua.findIndex((text) => text.includes("vmath.vector3"));
  expect(line).toBeGreaterThan(-1);
  return {
    message: "attempt to call a nil value",
    severity: "error",
    resource: "/src/main.ts.script",
    range: { start: { line, character: 4 }, end: { line, character: 17 } },
  };
}

describe("build --editor-compile", () => {
  beforeEach(() => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);
  });

  const failedCompile = (projectDir: string): CompileAnswer => ({
    outcome: "compiled",
    result: { success: false, issues: [chunkIssue(projectDir)] },
  });

  test("a successful compile exits 0 and is posted once, after the output is on disk", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io } = captureStreams();

    const code = await dispatch(["build", "--editor-compile", cwd], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(editor.compileCount()).toBe(1);
    expect(editor.chunkWrittenAtCompile()).toEqual([true]);
  });

  test("a failed compile exits 1 and prints the issue at its authored location", async () => {
    const editor = makeBuildEditor("http://localhost:4242", failedCompile);
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-compile"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(1);
    expect(err()).toMatch(
      /defold-typescript build: editor: src\/main\.ts:2:\d+ \(\/src\/main\.ts\.script:\d+\): error: attempt to call a nil value/,
    );
  });

  test("a failed compile under --json reports ok false, the issue count and each mapped issue", async () => {
    const editor = makeBuildEditor("http://localhost:4242", failedCompile);
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-compile", "--json"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(1);
    expect(editor.compileCount()).toBe(1);
    const payload = JSON.parse(out());
    expect(payload.ok).toBe(false);
    expect(payload.error).toContain("1 issue");
    expect(payload.editorCompile.outcome).toBe("compiled");
    expect(payload.editorCompile.success).toBe(false);
    expect(payload.editorCompile.issues).toHaveLength(1);
    expect(payload.editorCompile.issues[0]).toMatchObject({
      message: "attempt to call a nil value",
      resource: "/src/main.ts.script",
      source: { file: "src/main.ts", line: 2 },
    });
  });

  test("a successful compile under --json carries its result and stays ok", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-compile", "--json"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    const payload = JSON.parse(out());
    expect(payload.ok).toBe(true);
    expect(payload.editorCompile).toEqual({ outcome: "compiled", success: true, issues: [] });
  });

  test.each([
    ["unsupported", "1.13.2"],
    ["unavailable", "no Defold editor is attached"],
  ] as const)("%s exits 0 with one plain stderr line", async (outcome, wording) => {
    const editor = makeBuildEditor(null, () => ({ outcome, result: null }));
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-compile"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    const lines = err().trimEnd().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(wording);
  });

  test.each(["unsupported", "unavailable"] as const)(
    "%s puts only the outcome in --json and stays ok",
    async (outcome) => {
      const editor = makeBuildEditor(null, () => ({ outcome, result: null }));
      const { io, out } = captureStreams();

      const code = await dispatch(["build", cwd, "--editor-compile", "--json"], io, {
        editorClient: editor.client,
      });

      expect(code).toBe(0);
      const payload = JSON.parse(out());
      expect(payload.ok).toBe(true);
      expect(payload.editorCompile).toEqual({ outcome });
    },
  );

  test.each([
    ["skipped", null],
    ["compiled", null],
  ] as const)("%s with no result exits 0 with one plain stderr line", async (outcome, result) => {
    const editor = makeBuildEditor(null, () => ({ outcome, result }));
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-compile"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(editor.compileCount()).toBe(1);
    const lines = err().trimEnd().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("defold-typescript build: ");
  });

  test("without the flag no compile is posted and --json has no editorCompile key", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { editorClient: editor.client });

    expect(code).toBe(0);
    expect(editor.compileCount()).toBe(0);
    expect("editorCompile" in JSON.parse(out())).toBe(false);
  });
});

describe("build --editor-run", () => {
  beforeEach(() => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/main.ts", MAIN_SCRIPT);
  });

  const failedRun = (projectDir: string): RunAnswer => ({
    outcome: "ran",
    result: { success: false, issues: [chunkIssue(projectDir)] },
  });

  test("a running game exits 0, is posted once after the output is on disk, without focus", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io, err } = captureStreams();

    const code = await dispatch(["build", "--editor-run", cwd], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(editor.runFocuses()).toEqual([false]);
    expect(editor.chunkWrittenAtRun()).toEqual([true]);
    expect(err()).toContain(`defold-typescript build: editor: running at ${RUNNING_AT}\n`);
  });

  test("--editor-focus posts the run with focus", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-run", "--editor-focus"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(editor.runFocuses()).toEqual([true]);
  });

  test("a failed run exits 1 and prints the issue at its authored location", async () => {
    const editor = makeBuildEditor("http://localhost:4242", undefined, failedRun);
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-run"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(1);
    expect(err()).toMatch(
      /defold-typescript build: editor: src\/main\.ts:2:\d+ \(\/src\/main\.ts\.script:\d+\): error: attempt to call a nil value/,
    );
  });

  test("a failed run under --json reports ok false, the issue count and each mapped issue", async () => {
    const editor = makeBuildEditor("http://localhost:4242", undefined, failedRun);
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-run", "--json"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(1);
    const payload = JSON.parse(out());
    expect(payload.ok).toBe(false);
    expect(payload.error).toContain("1 issue");
    expect(payload.editorRun.outcome).toBe("ran");
    expect(payload.editorRun.success).toBe(false);
    expect(payload.editorRun).not.toHaveProperty("targetUrl");
    expect(payload.editorRun.issues).toHaveLength(1);
    expect(payload.editorRun.issues[0]).toMatchObject({
      message: "attempt to call a nil value",
      resource: "/src/main.ts.script",
      source: { file: "src/main.ts", line: 2 },
    });
  });

  test("a running game under --json carries its target URL and stays ok", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-run", "--json"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    const payload = JSON.parse(out());
    expect(payload.ok).toBe(true);
    expect(payload.editorRun).toEqual({
      outcome: "ran",
      success: true,
      issues: [],
      targetUrl: RUNNING_AT,
    });
  });

  test("a run with no target URL exits 0, prints the warning and says no URL came back", async () => {
    const warning: EditorIssue = {
      message: "The engine did not report its URL in time",
      severity: "warning",
    };
    const editor = makeBuildEditor("http://localhost:4242", undefined, () => ({
      outcome: "ran",
      result: { success: true, issues: [warning] },
    }));
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-run"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(err()).toContain(
      "defold-typescript build: editor: warning: The engine did not report its URL in time\n",
    );
    expect(err()).toContain("defold-typescript build: editor: no target URL");

    const json = captureStreams();
    await dispatch(["build", cwd, "--editor-run", "--json"], json.io, {
      editorClient: editor.client,
    });
    const payload = JSON.parse(json.out());
    expect(payload.ok).toBe(true);
    expect(payload.editorRun).not.toHaveProperty("targetUrl");
  });

  test.each([
    ["unsupported", "--editor-run needs Defold 1.13.2"],
    ["unavailable", "no Defold editor is attached"],
  ] as const)(
    "%s exits 0 with one plain stderr line and only the outcome in --json",
    async (outcome, wording) => {
      const editor = makeBuildEditor(null, undefined, () => ({ outcome, result: null }));
      const { io, err } = captureStreams();

      const code = await dispatch(["build", cwd, "--editor-run"], io, {
        editorClient: editor.client,
      });

      expect(code).toBe(0);
      const lines = err().trimEnd().split("\n");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(wording);

      const json = captureStreams();
      const jsonCode = await dispatch(["build", cwd, "--editor-run", "--json"], json.io, {
        editorClient: editor.client,
      });
      expect(jsonCode).toBe(0);
      const payload = JSON.parse(json.out());
      expect(payload.ok).toBe(true);
      expect(payload.editorRun).toEqual({ outcome });
    },
  );

  test("--editor-run with --editor-compile posts only the run", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-compile", "--editor-run", "--json"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(editor.runFocuses()).toHaveLength(1);
    expect(editor.compileCount()).toBe(0);
    const payload = JSON.parse(out());
    expect(payload.editorRun.outcome).toBe("ran");
    expect("editorCompile" in payload).toBe(false);
  });

  test("without the flag no run is posted and --json has no editorRun key", async () => {
    const editor = makeBuildEditor("http://localhost:4242");
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--editor-focus", "--json"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(editor.runFocuses()).toEqual([]);
    expect("editorRun" in JSON.parse(out())).toBe(false);
  });
});

describe("build regenerates the scene-address declaration", () => {
  // The scaffold `init` writes, without ever running the generator: the
  // declaration's absence is the starting state one of these tests asserts, and
  // the others reach a stale state by editing scenes after a generation.
  function scaffoldScenes(): void {
    writeFile(
      "game.project",
      "[bootstrap]\nmain_collection = /game/player.collectionc\n\n[project]\n",
    );
    writeFile(
      "game/player.collection",
      'instances {\n  id: "player"\n  prototype: "/game/player.go"\n}\n',
    );
    writeFile("game/player.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
    // A `.go` on disk reads as an existing project, so `init` skips scaffolding
    // `src/main.ts`; the build needs a real source to have anything to emit.
    writeFile("src/main.ts", MAIN_SCRIPT);
    runInit({ cwd });
  }

  function addEnemyGameObject(): void {
    writeFile("game/enemy.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
    writeFile(
      "game/player.collection",
      'instances {\n  id: "player"\n  prototype: "/game/player.go"\n}\n' +
        'instances {\n  id: "enemy"\n  prototype: "/game/enemy.go"\n}\n',
    );
  }

  async function headlessBuild(io: { stdout: Writable; stderr: Writable }): Promise<number> {
    return await dispatch(["build", cwd], io, { editorClient: makeBuildEditor(null).client });
  }

  test("a declaration stale since the last scene-types run is brought back to the scenes on disk", async () => {
    scaffoldScenes();
    expect(runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }).wrote).toBe(true);
    addEnemyGameObject();
    const declarationPath = path.join(cwd, SCENE_ADDRESSES_DECLARATION);
    expect(readFileSync(declarationPath, "utf8")).not.toContain('"/enemy"');

    const { io } = captureStreams();
    const code = await headlessBuild(io);

    expect(code).toBe(0);
    expect(readFileSync(declarationPath, "utf8")).toContain('"/enemy"');
  });

  test("a project with no declaration at all gets one written, and still compiles", async () => {
    scaffoldScenes();
    const declarationPath = path.join(cwd, SCENE_ADDRESSES_DECLARATION);
    expect(existsSync(declarationPath)).toBe(false);

    const { io } = captureStreams();
    const code = await headlessBuild(io);

    expect(code).toBe(0);
    expect(readFileSync(declarationPath, "utf8")).toContain('"/player"');
    expect(existsSync(path.join(cwd, "src/main.ts.script"))).toBe(true);
  });

  test("a source indexing a game object added since the last generation compiles", async () => {
    scaffoldScenes();
    expect(runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }).wrote).toBe(true);
    addEnemyGameObject();
    writeFile("src/addresses.ts", 'export const foe: keyof SceneGameObjectAddresses = "/enemy";\n');

    const { io, err } = captureStreams();
    const code = await headlessBuild(io);

    // Regeneration ordered after the transpile leaves `/enemy` out of the
    // program the compile checks, which is a type error rather than a 0.
    expect(err()).not.toContain("/enemy");
    expect(code).toBe(0);
  });

  test("an unchanged scene universe leaves the declaration untouched", async () => {
    scaffoldScenes();
    expect(runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }).wrote).toBe(true);
    const declarationPath = path.join(cwd, SCENE_ADDRESSES_DECLARATION);
    const before = statSync(declarationPath).mtimeMs;

    const { io } = captureStreams();
    const code = await headlessBuild(io);

    expect(code).toBe(0);
    expect(statSync(declarationPath).mtimeMs).toBe(before);
  });
});

describe("runBuild reports unreachable component addresses", () => {
  // A real scene universe on disk: the component id the check proves reachable
  // comes from `runSceneTypes` reading these files, never from a set the test
  // hands to production.
  function scaffoldAddressProject(): void {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("game.project", "[project]\n");
    writeFile("game/player.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
  }

  // The same conditional spread the two dispatch build branches use, so the
  // test drives `runBuild` exactly the way production does.
  function buildWith(sceneIndex: SceneComponentIndex | undefined): RunBuildResult {
    return runBuild({ cwd, ...(sceneIndex !== undefined ? { sceneIndex } : {}) });
  }

  function postTo(address: string): string {
    return (
      'import { defineScript } from "@defold-typescript/types";\n' +
      `export default defineScript({ init() { msg.post("${address}", "hello"); } });\n`
    );
  }

  test("an unresolvable fragment becomes a build warning and the build succeeds", () => {
    scaffoldAddressProject();
    writeFile("src/main.ts", postTo("#nobody"));

    const result = buildWith(
      sceneIndexForBuild(runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION })),
    );

    const warning = result.warnings.find((w) => w.includes("nobody"));
    expect(warning).toBeDefined();
    expect(warning).toContain("src/main.ts");
    expect(result.written).toContain("src/main.ts.script");

    // The finding is advisory: the same project addressing a component the
    // scenes do declare emits exactly the same set.
    writeFile("src/main.ts", postTo("#sprite"));
    const reachable = buildWith(
      sceneIndexForBuild(runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION })),
    );

    expect(reachable.warnings.some((w) => w.includes("nobody"))).toBe(false);
    expect(result.written).toEqual(reachable.written);
  });

  test("a hole in the universe suppresses the check instead of reporting the fragment", () => {
    scaffoldAddressProject();
    writeFile("src/main.ts", postTo("#nobody"));
    const { index } = runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION });

    const result = runBuild({
      cwd,
      sceneIndex: { ids: index.ids, incomplete: ["game/lib.collection: could not be read"] },
    });

    const suppressed = result.warnings.find((w) => w.includes("did not run"));
    expect(suppressed).toBeDefined();
    expect(suppressed).toContain("game/lib.collection: could not be read");
    expect(result.warnings.some((w) => w.includes("nobody"))).toBe(false);
  });

  test("a caller passing no index gets no reachability warning at all", () => {
    scaffoldAddressProject();
    writeFile("src/main.ts", postTo("#nobody"));

    const result = runBuild({ cwd });

    expect(result.warnings.some((w) => w.includes("nobody"))).toBe(false);
    expect(result.warnings.some((w) => w.includes("did not run"))).toBe(false);
  });

  test("a project with no scenes is not reported as a suppressed check", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("game.project", "[project]\n");
    writeFile("src/main.ts", postTo("#nobody"));
    const sceneTypes = runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION });

    // The parse universe on its own does call a scene-less project a hole; the
    // build's index is what decides there is nothing to report.
    expect(sceneTypes.index.incomplete.length).toBeGreaterThan(0);
    expect(sceneIndexForBuild(sceneTypes)).toBeUndefined();

    const result = buildWith(sceneIndexForBuild(sceneTypes));

    expect(result.warnings.some((w) => w.includes("did not run"))).toBe(false);
    expect(result.warnings.some((w) => w.includes("nobody"))).toBe(false);
  });
});

describe("runBuild reports addresses naming a foreign world", () => {
  // A bootstrap world whose object hosts the built script, and a proxy world
  // named `mylevel` beside it — the worlds are read off these files by
  // `runSceneTypes`, never handed to production by the test.
  function scaffoldWorldProject(): void {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("game.project", "[bootstrap]\nmain_collection = /game/main.collectionc\n");
    writeFile(
      "game/main.collection",
      'instances {\n  id: "loader"\n  prototype: "/game/loader.go"\n}\n' +
        'instances {\n  id: "home"\n  prototype: "/game/home.go"\n}\n',
    );
    writeFile(
      "game/loader.go",
      'embedded_components {\n  id: "loader"\n  type: "collectionproxy"\n' +
        '  data: "collection: \\"/game/level1.collection\\"\\n"\n}\n',
    );
    writeFile(
      "game/home.go",
      'components {\n  id: "brain"\n  component: "/src/main.ts.script"\n}\n',
    );
    writeFile(
      "game/level1.collection",
      'name: "mylevel"\ninstances {\n  id: "enemy"\n  prototype: "/game/enemy.go"\n}\n',
    );
    writeFile("game/enemy.go", 'embedded_components {\n  id: "body"\n  type: "sprite"\n}\n');
  }

  function getPosition(address: string): string {
    return (
      'import { defineScript } from "@defold-typescript/types";\n' +
      `export default defineScript({ init() { go.get_position("${address}"); } });\n`
    );
  }

  // The same conditional spread the dispatch build branches use.
  function buildWith(cross: boolean): RunBuildResult {
    const sceneTypes = runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION });
    const sceneIndex = sceneIndexForBuild(sceneTypes);
    const scriptWorlds = cross ? scriptWorldsForBuild(sceneTypes, cwd) : undefined;
    return runBuild({
      cwd,
      ...(sceneIndex !== undefined ? { sceneIndex } : {}),
      ...(scriptWorlds !== undefined ? { scriptWorlds } : {}),
    });
  }

  test("an address naming another world becomes a warning and a structured entry", () => {
    scaffoldWorldProject();
    writeFile("src/main.ts", getPosition("mylevel:/enemy"));

    const result = buildWith(true);

    expect(result.crossWorldAddresses).toEqual([
      {
        file: "src/main.ts",
        address: "mylevel:/enemy",
        socket: "mylevel",
        message: expect.stringContaining("mylevel") as unknown as string,
      },
    ]);
    expect(
      result.warnings.some((w) => w.includes(result.crossWorldAddresses[0]?.message ?? "")),
    ).toBe(true);
    expect(result.written).toContain("src/main.ts.script");
  });

  test("the same slot addressing the caller's own world is not reported", () => {
    scaffoldWorldProject();
    writeFile("src/main.ts", getPosition("/enemy"));

    const result = buildWith(true);

    expect(result.crossWorldAddresses).toEqual([]);
    expect(result.warnings.some((w) => w.includes("mylevel"))).toBe(false);
  });

  test("a caller passing no resolver gets no cross-world warning at all", () => {
    scaffoldWorldProject();
    writeFile("src/main.ts", getPosition("mylevel:/enemy"));

    const result = buildWith(false);

    expect(result.crossWorldAddresses).toEqual([]);
    expect(result.warnings.some((w) => w.includes("mylevel"))).toBe(false);
  });
});

describe("runBuild reports component literals naming no fragment", () => {
  // No scene at all: the check reads only the literal and the slot's class.
  function scaffoldFactoryProject(address: string): void {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("game.project", "[project]\n");
    writeFile(
      "src/main.ts",
      'import { defineScript } from "@defold-typescript/types";\n' +
        `export default defineScript({ init() { factory.create("${address}"); } });\n`,
    );
  }

  test("a project with no scenes reports the literal as a warning and a structured entry", () => {
    scaffoldFactoryProject("/spawner");

    const result = runBuild({ cwd });

    expect(result.missingFragmentAddresses).toEqual([
      {
        file: "src/main.ts",
        call: "factory.create",
        address: "/spawner",
        message: expect.stringContaining("/spawner") as unknown as string,
      },
    ]);
    expect(result.warnings).toContain(
      `src/main.ts: ${result.missingFragmentAddresses[0]?.message}`,
    );
    expect(result.written).toContain("src/main.ts.script");
  });

  test("a literal naming its component reports nothing", () => {
    scaffoldFactoryProject("/spawner#factory");

    const result = runBuild({ cwd });

    expect(result.missingFragmentAddresses).toEqual([]);
    expect(result.warnings.some((w) => w.includes("/spawner"))).toBe(false);
  });
});

describe('package.json "global-shadows"', () => {
  test("a former shadow builds clean and the stale key gets the unrecognized-key warning", async () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/probe.ts",
      'export function f(select: number): number {\n  return select + (string.find("a", "a")[1] ?? 0);\n}\n',
    );
    writeFile(
      "package.json",
      JSON.stringify({ "defold-typescript": { "global-shadows": "error" } }),
    );
    const { io, out } = captureStreams();

    const code = await dispatch(["build", "--json", cwd], io, {
      editorClient: makeBuildEditor(null).client,
    });

    const payload = JSON.parse(out()) as Record<string, unknown>;
    expect(code).toBe(0);
    expect(payload.ok).toBe(true);
    expect(payload.warnings).toEqual([
      'package.json "defold-typescript"."global-shadows" is not a recognized key (recognized: "defold-target", "runtime-dir" and "link-roots"); it is ignored.',
    ]);
    expect(readFileSync(path.join(cwd, "src/probe.lua"), "utf8")).toContain("____select");
  });
});

describe("runBuild reports transpile advisories", () => {
  test("a direct go.property call warns, naming the file", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/main.ts",
      [
        'import { defineScript } from "@defold-typescript/types";',
        "",
        'go.property("speed", 450);',
        "",
        "export default defineScript({ init: () => ({}) });",
        "",
      ].join("\n"),
    );

    const result = runBuild({ cwd });

    expect(result.written).toEqual(["src/main.ts.script"]);
    expect(result.warnings).toEqual([`src/main.ts: ${GO_PROPERTY_DIRECT_CALL_MESSAGE}`]);
  });
});

describe("runBuild (require resolution)", () => {
  const SHARED_SCRIPT =
    'import { defineScript } from "@defold-typescript/types";\nexport type Shared = number;\nexport const shared = 7;\nexport default defineScript({ init() {} });\n';
  const IMPORTER_VALUE =
    'import { defineScript } from "@defold-typescript/types";\nimport { shared } from "./shared";\nexport default defineScript({ init() { print(shared); } });\n';
  const IMPORTER_TYPE_ONLY =
    'import { defineScript } from "@defold-typescript/types";\nimport type { Shared } from "./shared";\nexport default defineScript({ init() { const s: Shared = 1; print(s); } });\n';

  test("a script-to-script value import resolves through the exporter's companion", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/shared.ts", SHARED_SCRIPT);
    writeFile("src/importer.ts", IMPORTER_VALUE);

    const result = runBuild({ cwd });

    expect(result.written.sort()).toEqual([
      "src/importer.ts.script",
      "src/shared.lua",
      "src/shared.ts.script",
    ]);
    const importer = readFileSync(path.join(cwd, "src/importer.ts.script"), "utf8");
    expect(importer).toContain('require("src.shared")');
  });

  test("a type-only import across the same pair builds and emits no require between them", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/shared.ts", SHARED_SCRIPT);
    writeFile("src/importer.ts", IMPORTER_TYPE_ONLY);

    const result = runBuild({ cwd });

    expect(result.written).toContain("src/importer.ts.script");
    expect(readFileSync(path.join(cwd, "src/importer.ts.script"), "utf8")).not.toContain(
      'require("src.shared")',
    );
  });

  test("a cross-file module import under a configured outDir requires the written path", () => {
    writeFile("tsconfig.json", OUTDIR_TSCONFIG);
    writeFile("src/bar.ts", "export const v = 1;\n");
    writeFile("src/foo.ts", "import { v } from './bar';\nexport const w = v + 1;\n");

    const result = runBuild({ cwd });

    const targetRel = computeOutputRel("src/bar.ts", OUTDIR_CONFIG, "module");
    expect(result.written).toContain(targetRel);
    expect(existsSync(path.join(cwd, targetRel))).toBe(true);

    const importer = readFileSync(
      path.join(cwd, computeOutputRel("src/foo.ts", OUTDIR_CONFIG, "module")),
      "utf8",
    );
    expect(importer).toContain(`require("${requirePathForRel(targetRel)}")`);
    expect(importer).not.toContain('require("src.bar")');
  });

  test("fails on a dotted plain module a script imports, and writes nothing", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/foo.bar.ts", "export const shared = 1;\n");
    writeFile(
      "src/main.ts",
      'import { defineScript } from "@defold-typescript/types";\nimport { shared } from "./foo.bar";\nexport default defineScript({ init() { print(shared); } });\n',
    );

    let thrown: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const entries = (thrown as BuildFailureError).entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.file).toBe("src/main.ts");
    expect(entries[0]?.message).toContain("src.foo_bar");
    expect(entries[0]?.message).toContain("src/foo_bar.lua");
    expect(existsSync(path.join(cwd, "src/main.ts.script"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/foo.bar.lua"))).toBe(false);
  });

  test("two sources sharing one require path fail the build", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/foo.bar.ts", "export const a = 1;\n");
    writeFile("src/foo_bar.ts", "export const b = 2;\n");

    let thrown: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const entries = (thrown as BuildFailureError).entries;
    // This collision is reported by TSTL's own `emitPathCollision` diagnostic,
    // which embeds paths with the host separator — unlike our own messages,
    // which are always `/`. Normalize so the assertion reads the same on
    // Windows as it does on Linux and macOS.
    const joined = entries
      .map((entry) => `${entry.file}: ${entry.message}`)
      .join("\n")
      .replaceAll("\\", "/");
    expect(joined).toContain("src/foo.bar.ts");
    expect(joined).toContain("src/foo_bar.ts");
    expect(joined).toContain("src/foo_bar.lua");
  });
});

describe("runBuild (companion closure violations)", () => {
  const SHARED_MUTABLE = [
    'import { defineScript } from "@defold-typescript/types";',
    "",
    "let count = 0;",
    "export function increment(): void {",
    "  count++;",
    "}",
    "",
    "export default defineScript({",
    "  update() {",
    "    increment();",
    "    print(count);",
    "  },",
    "});",
    "",
  ].join("\n");

  const ORDINARY = [
    'import { defineScript } from "@defold-typescript/types";',
    "",
    "export const SPEED = 3;",
    "",
    "export default defineScript({",
    "  init() {",
    "    print(SPEED);",
    "  },",
    "});",
    "",
  ].join("\n");

  test("fails on a mutable member reached from both chunks and writes no output", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/door.ts", SHARED_MUTABLE);

    let thrown: unknown;
    try {
      runBuild({ cwd });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const entries = (thrown as BuildFailureError).entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.file).toBe("src/door.ts");
    expect(entries[0]?.message).toContain("count");
    expect(entries[0]?.message).toContain("5:3");
    expect(entries[0]?.message).toContain("11:11");
    expect(entries[0]?.line).toBeUndefined();
    expect(existsSync(path.join(cwd, "src/door.ts.script"))).toBe(false);
  });

  test("the ordinary defineScript plus export const source still builds", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/door.ts", ORDINARY);

    expect(runBuild({ cwd }).written).toContain("src/door.ts.script");
  });

  test("a plain module is never checked, so ordered top-level work is fine", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/util.ts",
      'const first = print("first");\nexport const second = print("second");\n',
    );

    expect(runBuild({ cwd }).written).toContain("src/util.lua");
  });
});

describe("runBuild (text script properties)", () => {
  const TEXT_PROPERTY = [
    'import { defineScript } from "@defold-typescript/types";',
    "",
    "defineScript({",
    '  properties: { greeting: "Hello!\\nWelcome", speed: 1 },',
    "});",
    "",
  ].join("\n");

  function thrownBy(run: () => unknown): unknown {
    try {
      run();
    } catch (error) {
      return error;
    }
    return undefined;
  }

  test("fails on a pre-1.13.2 target naming both versions and writes no output", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/greeter.ts", TEXT_PROPERTY);

    const thrown = thrownBy(() => runBuild({ cwd, defoldVersion: "1.12.4" }));

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const error = thrown as BuildFailureError;
    expect(error.message).toContain("src/greeter.ts:4:27");
    expect(error.message).toContain("greeting");
    expect(error.message).toContain("1.13.2");
    expect(error.message).toContain("1.12.4");
    expect(error.entries).toEqual([
      expect.objectContaining({ file: "src/greeter.ts", line: 4, column: 27 }),
    ]);
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(false);
  });

  test("refuses the text property beside a failing source and still writes clean files", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/broken.ts", 'export const n: number = "x";\n');
    writeFile("src/greeter.ts", TEXT_PROPERTY);
    writeFile("src/util.ts", "export const one = 1;\n");

    const thrown = thrownBy(() => runBuild({ cwd, defoldVersion: "1.12.4" }));

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const error = thrown as BuildFailureError;
    expect(error.entries.map((entry) => entry.file)).toContain("src/broken.ts");
    expect(error.entries).toContainEqual(
      expect.objectContaining({ file: "src/greeter.ts", line: 4, column: 27 }),
    );
    expect(error.message).toContain("src/greeter.ts:4:27");
    expect(error.message).toContain("1.13.2");
    expect(error.message).toContain("1.12.4");
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/util.lua"))).toBe(true);
  });

  test("a 1.13.2 target fails only the broken source and writes the text property", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/broken.ts", 'export const n: number = "x";\n');
    writeFile("src/greeter.ts", TEXT_PROPERTY);
    writeFile("src/util.ts", "export const one = 1;\n");

    const thrown = thrownBy(() => runBuild({ cwd, defoldVersion: "1.13.2" }));

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const files = new Set((thrown as BuildFailureError).entries.map((entry) => entry.file));
    expect([...files]).toEqual(["src/broken.ts"]);
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(true);
  });

  test("a single-digit minor compares numerically, not as text", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/greeter.ts", TEXT_PROPERTY);

    expect(thrownBy(() => runBuild({ cwd, defoldVersion: "1.9.9" }))).toBeInstanceOf(
      BuildFailureError,
    );
  });

  test("builds on a 1.13.2 target and when no target is known", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/greeter.ts", TEXT_PROPERTY);

    expect(runBuild({ cwd, defoldVersion: "1.13.2" }).written).toContain("src/greeter.ts.script");
    rmSync(path.join(cwd, "src/greeter.ts.script"));
    expect(runBuild({ cwd }).written).toContain("src/greeter.ts.script");
  });

  test("a prerelease suffix is decided by its numeric core", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/greeter.ts", TEXT_PROPERTY);

    expect(runBuild({ cwd, defoldVersion: "1.13.2-beta" }).written).toContain(
      "src/greeter.ts.script",
    );
  });

  test("gates a direct string go.property on a pre-1.13.2 target and builds it on 1.13.2", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/greeter.ts",
      [
        'import { defineScript } from "@defold-typescript/types";',
        "",
        'go.property("greeting", "Hello");',
        "",
        "defineScript({});",
        "",
      ].join("\n"),
    );

    const thrown = thrownBy(() => runBuild({ cwd, defoldVersion: "1.12.4" }));

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const error = thrown as BuildFailureError;
    expect(error.message).toContain("src/greeter.ts:3:25");
    expect(error.message).toContain("greeting");
    expect(error.message).toContain("1.13.2");
    expect(error.message).toContain("1.12.4");
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(false);

    expect(runBuild({ cwd, defoldVersion: "1.13.2" }).written).toContain("src/greeter.ts.script");
  });

  test("a script without a text property builds on an older target", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile(
      "src/mover.ts",
      'import { defineScript } from "@defold-typescript/types";\n\ndefineScript({ properties: { speed: 1 } });\n',
    );

    expect(runBuild({ cwd, defoldVersion: "1.12.4" }).written).toContain("src/mover.ts.script");
  });

  test("a script spreading imported defaults builds with a literal registration per name", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/config/defaults.ts", "export const DEFAULTS = { pointCount: 50 };\n");
    writeFile(
      "src/trail.ts",
      [
        'import { defineScript } from "@defold-typescript/types";',
        'import { DEFAULTS } from "./config/defaults";',
        "",
        "defineScript({ properties: { ...DEFAULTS } });",
        "",
      ].join("\n"),
    );

    expect(runBuild({ cwd, defoldVersion: "1.12.4" }).written).toContain("src/trail.ts.script");
    expect(readFileSync(path.join(cwd, "src/trail.ts.script"), "utf8")).toContain(
      'go.property("pointCount", 50)',
    );
  });
});

describe("runBuild (companion module emit)", () => {
  // The bug-199 arrangement itself: a door component that owns lifecycle hooks
  // and also exports a value the player reads.
  const DOOR =
    'import { defineScript } from "@defold-typescript/types";\n' +
    "export const DOOR_SPEED = 3;\n" +
    "export default defineScript({ init() { print(DOOR_SPEED); } });\n";
  const PLAYER =
    'import { defineScript } from "@defold-typescript/types";\n' +
    'import { DOOR_SPEED } from "./doors/door";\n' +
    "export default defineScript({ update() { print(DOOR_SPEED); } });\n";

  function scaffold(): void {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/doors/door.ts", DOOR);
    writeFile("src/player.ts", PLAYER);
  }

  test("writes both components and the companion, and every require names a written file", () => {
    scaffold();

    const result = runBuild({ cwd });

    expect(result.written.sort()).toEqual([
      "src/doors/door.lua",
      "src/doors/door.ts.script",
      "src/player.ts.script",
    ]);
    const written = new Set(result.written);
    for (const rel of ["src/doors/door.ts.script", "src/player.ts.script"]) {
      const lua = readFileSync(path.join(cwd, rel), "utf8");
      for (const [, requirePath] of lua.matchAll(/require\("([^"]+)"\)/g)) {
        expect(written.has(`${(requirePath as string).split(".").join("/")}.lua`)).toBe(true);
      }
    }
  });

  test("the exported value is one definition, read by both chunks off the companion", () => {
    scaffold();
    runBuild({ cwd });

    const companion = readFileSync(path.join(cwd, "src/doors/door.lua"), "utf8");
    const script = readFileSync(path.join(cwd, "src/doors/door.ts.script"), "utf8");

    expect(companion).toContain("____exports.DOOR_SPEED = 3");
    expect(script).not.toContain("DOOR_SPEED = 3");
    expect(script).toContain('require("src.doors.door")');
  });

  test("a module flipped to script-kind keeps the same .lua path claimed", () => {
    writeFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeFile("src/doors/door.ts", "export const DOOR_SPEED = 3;\n");
    writeFile("src/player.ts", PLAYER);

    expect(runBuild({ cwd }).written).toContain("src/doors/door.lua");

    writeFile("src/doors/door.ts", DOOR);
    const flipped = runBuild({ cwd });

    expect(flipped.written).toContain("src/doors/door.lua");
    expect(readFileSync(path.join(cwd, "src/player.ts.script"), "utf8")).toContain(
      'require("src.doors.door")',
    );
  });

  test("prune keeps the live companion and drops it once the last export goes", () => {
    scaffold();
    runBuild({ cwd });
    expect(existsSync(path.join(cwd, "src/doors/door.lua"))).toBe(true);

    writeFile("src/player.ts", EMPTY_SCRIPT);
    writeFile(
      "src/doors/door.ts",
      'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() {} });\n',
    );
    const rebuilt = runBuild({ cwd });

    expect(rebuilt.written).not.toContain("src/doors/door.lua");
    expect(existsSync(path.join(cwd, "src/doors/door.lua"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/doors/door.ts.script"))).toBe(true);
  });
});

describe("runBuild (two include roots under one outDir)", () => {
  const VENDOR_SCRIPT =
    'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() {} });\n';

  function writeTsconfig(): void {
    writeFile(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir: "out" },
        include: ["src/**/*.ts", "vendor/**/*.ts"],
      }),
    );
  }

  // Each source has the other's output among the paths it could produce.
  function scaffold(moduleRel = "src/shared.ts"): void {
    writeTsconfig();
    writeFile(moduleRel, "export const VALUE = 2;\n");
    writeFile("vendor/shared.ts", VENDOR_SCRIPT);
  }

  function readAll(rels: readonly string[]): string[] {
    return rels.map((rel) => readFileSync(path.join(cwd, rel), "utf8"));
  }

  // Set in the past, so a rewrite within the same clock tick still moves them.
  function pinMtimes(rels: readonly string[]): number[] {
    const past = new Date("2001-01-01T00:00:00Z");
    return rels.map((rel) => {
      const abs = path.join(cwd, rel);
      utimesSync(abs, past, past);
      return statSync(abs).mtimeMs;
    });
  }

  const OUTPUTS_AND_MAPS = [
    "out/shared.lua",
    "out/shared.lua.map",
    "out/shared.ts.script",
    "out/shared.ts.script.map",
  ];

  function readModuleAndMap(): string[] {
    return ["out/shared.lua", "out/shared.lua.map"].map((rel) =>
      readFileSync(path.join(cwd, rel), "utf8"),
    );
  }

  test("each build keeps both roots' outputs, and a failing root's module", () => {
    scaffold();

    const first = runBuild({ cwd });
    expect(first.written).toEqual(["out/shared.lua", "out/shared.ts.script"]);
    expect(first.written.filter((rel) => !existsSync(path.join(cwd, rel)))).toEqual([]);

    const second = runBuild({ cwd });
    expect(second.written).toEqual([]);
    expect(OUTPUTS_AND_MAPS.filter((rel) => !existsSync(path.join(cwd, rel)))).toEqual([]);
    const moduleBytes = readModuleAndMap();

    writeFile("src/shared.ts", 'export const VALUE: number = "two";\n');
    expect(() => runBuild({ cwd })).toThrow(BuildFailureError);
    expect(readModuleAndMap()).toEqual(moduleBytes);
  });

  const GUI_SCRIPT =
    'import { defineGuiScript } from "@defold-typescript/types";\n' +
    "const RATE = 1;\n" +
    "export default defineGuiScript({ init() { print(RATE); } });\n";
  const FAILING_GUI_SCRIPT = GUI_SCRIPT.replace("const RATE = 1;", 'const RATE: number = "one";');
  const RENDER_SCRIPT =
    'import { defineRenderScript } from "@defold-typescript/types";\nexport default defineRenderScript({});\n';
  const FAILING_RENDER_SCRIPT =
    'import { defineRenderScript } from "@defold-typescript/types";\n' +
    'const RATE: number = "one";\n' +
    "export default defineRenderScript({ init() { print(RATE); } });\n";
  const EXPORTING_SCRIPT =
    'import { defineScript } from "@defold-typescript/types";\n' +
    "export const DOOR_SPEED = 3;\n" +
    "export default defineScript({ init() { print(DOOR_SPEED); } });\n";

  function failedFiles(): string[] {
    try {
      runBuild({ cwd });
    } catch (error) {
      expect(error).toBeInstanceOf(BuildFailureError);
      return (error as BuildFailureError).entries.map((entry) => entry.file);
    }
    throw new Error("runBuild succeeded");
  }

  function existing(rels: readonly string[]): string[] {
    return rels.filter((rel) => existsSync(path.join(cwd, rel)));
  }

  test("a failing root that switches kind keeps its last module while the other root's old script goes", () => {
    scaffold();
    runBuild({ cwd });
    const moduleBytes = readModuleAndMap();

    writeFile("src/shared.ts", FAILING_GUI_SCRIPT);
    writeFile("vendor/shared.ts", RENDER_SCRIPT);

    expect(failedFiles()).toEqual(["src/shared.ts"]);
    expect(readModuleAndMap()).toEqual(moduleBytes);
    expect(
      existing([
        "out/shared.ts.script",
        "out/shared.ts.script.map",
        "out/shared.ts.render_script",
        "out/shared.ts.gui_script",
      ]),
    ).toEqual(["out/shared.ts.render_script"]);
  });

  test("a failing root keeps its last script and companion", () => {
    writeTsconfig();
    writeFile("src/shared.ts", EXPORTING_SCRIPT);
    writeFile("vendor/shared.ts", VENDOR_SCRIPT.replaceAll("defineScript", "defineGuiScript"));
    expect(runBuild({ cwd }).written).toEqual([
      "out/shared.lua",
      "out/shared.ts.gui_script",
      "out/shared.ts.script",
    ]);
    const kept = ["out/shared.ts.script", "out/shared.ts.script.map", "out/shared.lua"];
    const keptBytes = readAll(kept);

    writeFile("src/shared.ts", FAILING_RENDER_SCRIPT);

    expect(failedFiles()).toEqual(["src/shared.ts"]);
    expect(readAll(kept)).toEqual(keptBytes);
  });

  test("the next clean build drops a recovered root's old outputs", () => {
    scaffold();
    runBuild({ cwd });
    writeFile("src/shared.ts", FAILING_GUI_SCRIPT);
    writeFile("vendor/shared.ts", RENDER_SCRIPT);
    expect(failedFiles()).toEqual(["src/shared.ts"]);

    writeFile("src/shared.ts", GUI_SCRIPT);

    expect(runBuild({ cwd }).written).toEqual(["out/shared.ts.gui_script"]);
    expect(
      existing([
        "out/shared.lua",
        "out/shared.lua.map",
        "out/shared.ts.gui_script",
        "out/shared.ts.render_script",
      ]),
    ).toEqual(["out/shared.ts.gui_script", "out/shared.ts.render_script"]);
  });

  test("a failing root with an unreadable module map fails on its type error", () => {
    scaffold();
    runBuild({ cwd });
    writeFile("out/shared.lua.map", "not json");
    writeFile("src/shared.ts", FAILING_GUI_SCRIPT);
    writeFile("vendor/shared.ts", RENDER_SCRIPT);

    expect(failedFiles()).toEqual(["src/shared.ts"]);
  });

  // The vendor root's exporting script takes over `out/shared.lua` with its
  // companion. Returns the module map the first build wrote there.
  function takeOverModule(): string {
    scaffold();
    runBuild({ cwd });
    const moduleMap = readFileSync(path.join(cwd, "out/shared.lua.map"), "utf8");
    writeFile("src/shared.ts", GUI_SCRIPT);
    writeFile("vendor/shared.ts", EXPORTING_SCRIPT);
    runBuild({ cwd });
    return moduleMap;
  }

  test("a companion that takes over the other root's module removes its map and outlives its own root's failure", () => {
    takeOverModule();
    expect(existing(["out/shared.lua", "out/shared.lua.map"])).toEqual(["out/shared.lua"]);
    const kept = ["out/shared.lua", "out/shared.ts.script", "out/shared.ts.script.map"];
    const keptBytes = readAll(kept);

    writeFile("vendor/shared.ts", FAILING_RENDER_SCRIPT);

    expect(failedFiles()).toEqual(["vendor/shared.ts"]);
    expect(readAll(kept)).toEqual(keptBytes);
    expect(existing(["out/shared.ts.gui_script"])).toEqual(["out/shared.ts.gui_script"]);
  });

  test("a module map left beside the other root's companion does not claim it", () => {
    writeFile("out/shared.lua.map", takeOverModule());
    const companionBytes = readAll(["out/shared.lua"]);

    writeFile("vendor/shared.ts", FAILING_RENDER_SCRIPT);

    expect(failedFiles()).toEqual(["vendor/shared.ts"]);
    expect(existing(["out/shared.lua"])).toEqual(["out/shared.lua"]);
    expect(readAll(["out/shared.lua"])).toEqual(companionBytes);
  });

  test("a module map left beside a dropped companion does not keep it for the module's returning root", () => {
    scaffold();
    runBuild({ cwd });
    const moduleMap = readFileSync(path.join(cwd, "out/shared.lua.map"), "utf8");
    rmSync(path.join(cwd, "src/shared.ts"));
    writeFile("vendor/shared.ts", EXPORTING_SCRIPT);
    runBuild({ cwd });
    writeFile("out/shared.lua.map", moduleMap);

    writeFile("src/shared.ts", FAILING_GUI_SCRIPT);
    writeFile("vendor/shared.ts", RENDER_SCRIPT);

    expect(failedFiles()).toEqual(["src/shared.ts"]);
    expect(
      existing([
        "out/shared.lua",
        "out/shared.lua.map",
        "out/shared.ts.script",
        "out/shared.ts.render_script",
      ]),
    ).toEqual(["out/shared.ts.render_script"]);
  });

  test("a failing root keeps its module while the other root's old output at its planned path goes", () => {
    writeTsconfig();
    writeFile("src/shared.ts", "export const VALUE = 2;\n");
    writeFile("vendor/shared.ts", GUI_SCRIPT);
    expect(runBuild({ cwd }).written).toEqual(["out/shared.lua", "out/shared.ts.gui_script"]);
    const moduleBytes = readModuleAndMap();

    writeFile("src/shared.ts", FAILING_GUI_SCRIPT);
    writeFile("vendor/shared.ts", RENDER_SCRIPT);

    expect(failedFiles()).toEqual(["src/shared.ts"]);
    expect(readModuleAndMap()).toEqual(moduleBytes);
    expect(
      existing([
        "out/shared.ts.gui_script",
        "out/shared.ts.gui_script.map",
        "out/shared.ts.render_script",
      ]),
    ).toEqual(["out/shared.ts.render_script"]);
  });

  describe.skipIf(!TMP_FOLDS_CASE)("on a disk that ignores letter case", () => {
    test("keeps a module whose path another root's alternative spells in lower case", () => {
      scaffold("src/Shared.ts");
      const outputsAndMaps = [
        "out/Shared.lua",
        "out/Shared.lua.map",
        "out/shared.ts.script",
        "out/shared.ts.script.map",
      ];

      const first = runBuild({ cwd });
      expect(first.written).toEqual(["out/Shared.lua", "out/shared.ts.script"]);
      expect(outputsAndMaps.filter((rel) => !existsSync(path.join(cwd, rel)))).toEqual([]);
      const firstBytes = readAll(outputsAndMaps);
      const mtimes = pinMtimes(outputsAndMaps);

      const second = runBuild({ cwd });
      expect(second.written).toEqual([]);
      expect(readAll(outputsAndMaps)).toEqual(firstBytes);
      expect(outputsAndMaps.map((rel) => statSync(path.join(cwd, rel)).mtimeMs)).toEqual(mtimes);
    });
  });

  describe.skipIf(TMP_FOLDS_CASE)("on a case-sensitive disk", () => {
    test("removes a stale module whose path differs from a live one only in case", () => {
      writeTsconfig();
      writeFile("vendor/shared.ts", "export const VALUE = 3;\n");
      expect(runBuild({ cwd }).written).toEqual(["out/shared.lua"]);

      writeFile("src/Shared.ts", "export const VALUE = 2;\n");
      writeFile("vendor/shared.ts", VENDOR_SCRIPT);
      const second = runBuild({ cwd });

      expect(second.written).toEqual(["out/Shared.lua", "out/shared.ts.script"]);
      expect(existsSync(path.join(cwd, "out/Shared.lua"))).toBe(true);
      expect(existsSync(path.join(cwd, "out/Shared.lua.map"))).toBe(true);
      expect(existsSync(path.join(cwd, "out/shared.lua"))).toBe(false);
      expect(existsSync(path.join(cwd, "out/shared.lua.map"))).toBe(false);
    });
  });
});

describe("runBuild writes only inside the project", () => {
  let tmp: string;
  let proj: string;
  let outside: string;

  beforeEach(() => {
    tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "defold-typescript-contained-build-")));
    proj = path.join(tmp, "proj");
    outside = path.join(tmp, "outside");
    mkdirSync(path.join(proj, "src"), { recursive: true });
    mkdirSync(outside, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  function writeProjectFile(rel: string, contents: string): void {
    const abs = path.join(proj, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, contents);
  }

  function tsconfigWithOutDir(outDir: string): string {
    return JSON.stringify({
      compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir },
      include: ["src/**/*.ts"],
    });
  }

  function buildFailure(): BuildFailureError {
    try {
      runBuild({ cwd: proj });
    } catch (error) {
      if (error instanceof BuildFailureError) {
        return error;
      }
      throw error;
    }
    throw new Error("runBuild succeeded");
  }

  function linkText(rel: string): string {
    return readlinkSync(path.join(proj, rel));
  }

  test.skipIf(!canLinkFiles)(
    "a dangling link at an output path fails the build before anything is written",
    () => {
      writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
      writeProjectFile("src/alpha.ts", "export const alpha = 1;\n");
      writeProjectFile("src/levels.ts", "export const levels = 2;\n");
      linkFile("../../outside/new.txt", path.join(proj, "src/levels.lua"));

      const failure = buildFailure();

      expect(
        failure.entries.some(
          ({ message }) =>
            message.includes("src/levels.lua") && message.includes(linkText("src/levels.lua")),
        ),
      ).toBe(true);
      expect(existsSync(path.join(outside, "new.txt"))).toBe(false);
      expect(existsSync(path.join(proj, "src/alpha.lua"))).toBe(false);
    },
  );

  test.skipIf(!canLinkFiles)(
    "a link to a file outside holding the generated banner leaves it unchanged",
    () => {
      const victim = `${GENERATED_BANNER}\nprecious\n`;
      writeFileSync(path.join(outside, "victim.txt"), victim);
      writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
      writeProjectFile("src/levels.ts", "export const levels = 2;\n");
      linkFile("../../outside/victim.txt", path.join(proj, "src/levels.lua"));

      buildFailure();

      expect(readFileSync(path.join(outside, "victim.txt"), "utf8")).toBe(victim);
    },
  );

  test.skipIf(!canLinkFiles)("a link at a source-map path leaves its target unchanged", () => {
    writeFileSync(path.join(outside, "victim.txt"), "precious\n");
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/levels.ts", "export const levels = 2;\n");
    linkFile("../../outside/victim.txt", path.join(proj, "src/levels.lua.map"));

    const failure = buildFailure();

    expect(failure.entries.some(({ message }) => message.includes("src/levels.lua.map"))).toBe(
      true,
    );
    expect(readFileSync(path.join(outside, "victim.txt"), "utf8")).toBe("precious\n");
  });

  // Windows keeps named pipes outside the file system.
  test.skipIf(process.platform === "win32")(
    "a named pipe at a script's module path and at its map stays, and the build writes the script",
    () => {
      writeProjectFile("tsconfig.json", tsconfigWithOutDir("out"));
      writeProjectFile("src/gone.ts", EMPTY_SCRIPT);
      mkdirSync(path.join(proj, "out"));
      Bun.spawnSync([
        "mkfifo",
        path.join(proj, "out/gone.lua"),
        path.join(proj, "out/gone.lua.map"),
      ]);

      // In a child: a read blocked on the pipe cannot be interrupted in-process,
      // so only the child's timeout bounds the case.
      const script = `const { runBuild } = await import(${JSON.stringify(path.join(import.meta.dir, "build.ts"))}); console.log(JSON.stringify(runBuild({ cwd: process.cwd() }).written));`;
      const proc = Bun.spawnSync([process.execPath, "-e", script], {
        cwd: proj,
        timeout: 15_000,
        stdout: "pipe",
        stderr: "pipe",
      });

      expect({ exitCode: proc.exitCode, written: proc.stdout.toString().trim() }).toEqual({
        exitCode: 0,
        written: JSON.stringify(["out/gone.ts.script"]),
      });
      expect(lstatSync(path.join(proj, "out/gone.lua")).isFIFO()).toBe(true);
      expect(lstatSync(path.join(proj, "out/gone.lua.map")).isFIFO()).toBe(true);
    },
    30_000,
  );

  test.skipIf(!canLinkFiles)(
    "a link at a script's module path fails the build and leaves its target unchanged",
    () => {
      writeFileSync(path.join(outside, "victim.txt"), "precious\n");
      writeProjectFile("tsconfig.json", tsconfigWithOutDir("out"));
      writeProjectFile("src/gone.ts", EMPTY_SCRIPT);
      mkdirSync(path.join(proj, "out"));
      linkFile("../../outside/victim.txt", path.join(proj, "out/gone.lua"));
      const linkBefore = linkText("out/gone.lua");

      let message = "runBuild succeeded";
      try {
        runBuild({ cwd: proj });
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }

      expect(message).toContain("out/gone.lua");
      expect(message).toContain(linkBefore);
      expect(linkText("out/gone.lua")).toBe(linkBefore);
      expect(readFileSync(path.join(outside, "victim.txt"), "utf8")).toBe("precious\n");
      expect(existsSync(path.join(proj, "out/gone.ts.script"))).toBe(false);
    },
  );

  test.skipIf(!canLinkFiles)(
    "a link at a script's module path to its built output fails the next build and leaves both unchanged",
    () => {
      writeProjectFile("tsconfig.json", tsconfigWithOutDir("out"));
      writeProjectFile("src/gone.ts", EMPTY_SCRIPT);
      expect(runBuild({ cwd: proj }).written).toEqual(["out/gone.ts.script"]);
      const script = readFileSync(path.join(proj, "out/gone.ts.script"), "utf8");
      linkFile("gone.ts.script", path.join(proj, "out/gone.lua"));
      const linkBefore = linkText("out/gone.lua");

      let message = "runBuild succeeded";
      try {
        runBuild({ cwd: proj });
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }

      expect(message).toContain("out/gone.lua");
      expect(message).toContain(linkBefore);
      expect(linkText("out/gone.lua")).toBe(linkBefore);
      expect(readFileSync(path.join(proj, "out/gone.ts.script"), "utf8")).toBe(script);
    },
  );

  test("an outDir that is a folder link leading outside fails the build", () => {
    writeProjectFile("tsconfig.json", tsconfigWithOutDir("out"));
    writeProjectFile("src/main.ts", "export const main = 1;\n");
    linkDir(path.join("..", "outside"), path.join(proj, "out"));

    const failure = buildFailure();

    expect(failure.entries.some(({ message }) => message.includes(linkText("out")))).toBe(true);
    expect(readdirSync(outside)).toEqual([]);
  });

  test("a runtime folder that is a folder link leading outside fails the build", () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", "export const ks = Object.keys({ a: 1 });\n");
    mkdirSync(path.join(proj, "lib"));
    linkDir(path.join("..", "..", "outside"), path.join(proj, "lib/defold_typescript"));

    const failure = buildFailure();

    expect(failure.entries.some(({ message }) => message.includes("lib/defold_typescript"))).toBe(
      true,
    );
    expect(readdirSync(outside)).toEqual([]);
  });

  test("an outDir that is a folder link staying inside the project builds through it", () => {
    writeProjectFile("tsconfig.json", tsconfigWithOutDir("out"));
    writeProjectFile("src/main.ts", "export const main = 1;\n");
    mkdirSync(path.join(proj, "real-out"));
    linkDir("real-out", path.join(proj, "out"));

    runBuild({ cwd: proj });

    expect(existsSync(path.join(proj, "real-out/main.lua"))).toBe(true);
  });

  // Windows reads the backslash as a separator, so no link can carry that name there.
  test.skipIf(process.platform === "win32")(
    "a backslash in outDir separates folders, so a link named with it is never written through",
    () => {
      writeProjectFile("tsconfig.json", tsconfigWithOutDir("out\\lua"));
      writeProjectFile("src/main.ts", "export const ks = Object.keys({ a: 1 });\n");
      linkDir(path.join("..", "outside"), path.join(proj, "out\\lua"));

      runBuild({ cwd: proj });

      expect(existsSync(path.join(proj, "out/lua/main.lua"))).toBe(true);
      expect(existsSync(path.join(proj, "out/lua/lib/defold_typescript/lualib_bundle.lua"))).toBe(
        true,
      );
      const out = lstatSync(path.join(proj, "out"));
      expect(out.isDirectory()).toBe(true);
      expect(out.isSymbolicLink()).toBe(false);
      expect(readdirSync(outside)).toEqual([]);
    },
  );

  test("an outDir that climbs out of the project is rejected", () => {
    writeProjectFile("tsconfig.json", tsconfigWithOutDir("../escape"));
    writeProjectFile("src/main.ts", "export const main = 1;\n");

    expect(() => runBuild({ cwd: proj })).toThrow('"compilerOptions"."outDir"');
    expect(existsSync(path.join(tmp, "escape"))).toBe(false);
  });

  function luaOutputsUnder(root: string): string[] {
    return readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
      (entry) => entry.endsWith(".lua") || entry.endsWith(".script"),
    );
  }

  test.each([
    "build",
    "build/lua",
    "./build",
    "build\\lua",
    "builtins",
    ".internal/out",
    ".git/out",
    "Build",
    "BUILTINS/lua",
    ".Git/out",
  ])("an outDir of %p, in a folder the Defold editor keeps for itself, is rejected", (outDir) => {
    writeProjectFile("tsconfig.json", tsconfigWithOutDir(outDir));
    writeProjectFile("src/main.ts", MAIN_SCRIPT);

    let message = "";
    try {
      runBuild({ cwd: proj });
    } catch (err) {
      message = (err as Error).message;
    }

    expect(message).toContain('"compilerOptions"."outDir"');
    expect(message).toContain(JSON.stringify(outDir.replace(/\\/g, "/")));
    expect(message).toContain('"out"');
    expect(luaOutputsUnder(proj)).toEqual([]);
  });

  test.each(["generated/lua", "Generated/lua"])(
    "an outDir of %p inside a folder .defignore lists is rejected, naming the line",
    (outDir) => {
      writeProjectFile("tsconfig.json", tsconfigWithOutDir(outDir));
      writeProjectFile("src/main.ts", MAIN_SCRIPT);
      writeProjectFile(".defignore", "/generated\n");

      let message = "";
      try {
        runBuild({ cwd: proj });
      } catch (err) {
        message = (err as Error).message;
      }

      expect(message).toContain('"compilerOptions"."outDir"');
      expect(message).toContain(".defignore");
      expect(message).toContain("/generated");
      expect(luaOutputsUnder(proj)).toEqual([]);
    },
  );

  test.each([
    { outDir: "Build", note: 'macOS and Windows treat "Build" and "build" as the same folder' },
    {
      outDir: "Generated/lua",
      note: 'macOS and Windows treat "Generated" and "generated" as the same folder',
    },
    { outDir: "build", note: undefined },
    { outDir: "generated/lua", note: undefined },
  ])(
    "an outDir of $outDir says when it matches a hidden folder only in letter case",
    ({ outDir, note }) => {
      writeProjectFile("tsconfig.json", tsconfigWithOutDir(outDir));
      writeProjectFile("src/main.ts", MAIN_SCRIPT);
      writeProjectFile(".defignore", "/generated\n");

      let message = "";
      try {
        runBuild({ cwd: proj });
      } catch (err) {
        message = (err as Error).message;
      }

      if (note === undefined) {
        expect(message).toContain('"compilerOptions"."outDir"');
        expect(message).not.toContain("as the same folder");
      } else {
        expect(message).toContain(note);
      }
    },
  );

  test("the same outDir builds when no .defignore lists its folder", () => {
    writeProjectFile("tsconfig.json", tsconfigWithOutDir("generated/lua"));
    writeProjectFile("src/main.ts", MAIN_SCRIPT);

    expect(runBuild({ cwd: proj }).written).toContain("generated/lua/main.ts.script");
  });

  test("an outDir with a reserved name below the project root builds", () => {
    writeProjectFile("tsconfig.json", tsconfigWithOutDir("src/build"));
    writeProjectFile("src/main.ts", MAIN_SCRIPT);

    expect(runBuild({ cwd: proj }).written).toContain("src/build/main.ts.script");
  });

  test.each(["src/build/extra.ts", "src/Build/extra.ts"])(
    "a source at %p, inside outDir, fails the build as a failed file",
    (inside) => {
      writeProjectFile("tsconfig.json", tsconfigWithOutDir("src/build"));
      writeProjectFile("src/main.ts", MAIN_SCRIPT);
      writeProjectFile(inside, MAIN_SCRIPT);

      const failure = buildFailure();

      expect(failure.entries.map((entry) => entry.file)).toEqual([inside]);
      expect(failure.entries[0]?.message).toContain('"compilerOptions"."outDir"');
      expect(failure.entries[0]?.message).toContain('"src/build"');
      expect(existsSync(path.join(proj, "src/build/main.ts.script"))).toBe(true);
      expect(existsSync(path.join(proj, "src/build/build/extra.ts.script"))).toBe(false);
      expect(existsSync(path.join(proj, "src/build/Build/extra.ts.script"))).toBe(false);
    },
  );

  test("an outDir of the project root holds no source inside it", () => {
    writeProjectFile("tsconfig.json", tsconfigWithOutDir("."));
    writeProjectFile("src/main.ts", MAIN_SCRIPT);
    writeProjectFile("src/extra.ts", MAIN_SCRIPT);

    expect(runBuild({ cwd: proj }).written).toEqual(
      expect.arrayContaining(["src/main.ts.script", "src/extra.ts.script"]),
    );
  });

  test("a .defold-types folder link leading outside fails the build and writes nothing there", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", MAIN_SCRIPT);
    linkDir(path.join("..", "outside"), path.join(proj, ".defold-types"));
    const { io, err } = captureStreams();

    const code = await dispatch(["build", proj], io, {
      editorClient: makeBuildEditor(null).client,
    });

    expect(code).not.toBe(0);
    expect(err()).toContain(".defold-types");
    expect(err()).toContain(linkText(".defold-types"));
    expect(readdirSync(outside)).toEqual([]);
  });

  test.skipIf(!canLinkFiles)(
    "a .gitignore link leading outside fails the build and leaves its target as it was",
    async () => {
      writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
      writeProjectFile("src/main.ts", MAIN_SCRIPT);
      writeFileSync(path.join(outside, "ignore.txt"), "keep\n");
      linkFile("../outside/ignore.txt", path.join(proj, ".gitignore"));
      const { io, err } = captureStreams();

      const code = await dispatch(["build", proj], io, {
        editorClient: makeBuildEditor(null).client,
      });

      expect(code).not.toBe(0);
      expect(err()).toContain(".gitignore");
      expect(readFileSync(path.join(outside, "ignore.txt"), "utf8")).toBe("keep\n");
    },
  );
});

describe("runBuild with symlinked source folders", () => {
  let tmp: string;
  let repo: string;
  let proj: string;

  const SAVE = "export function save(): number {\n  return 1;\n}\n";
  const UTIL = "export const depth = 2;\n";
  const MAIN_MODULE = 'import { save } from "./core/save";\nexport const saved = save();\n';

  beforeEach(() => {
    tmp = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "defold-typescript-linked-")));
    repo = path.join(tmp, "repo");
    mkdirSync(path.join(repo, ".git"), { recursive: true });
    mkdirSync(path.join(repo, "factory-core", "src", "deep"), { recursive: true });
    writeFileSync(path.join(repo, "factory-core", "src", "save.ts"), SAVE);
    writeFileSync(path.join(repo, "factory-core", "src", "deep", "util.ts"), UTIL);
    proj = scaffoldLinkedProject("game", { outDir: "out" });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  function scaffoldLinkedProject(name: string, compilerOptions: Record<string, string>): string {
    const root = path.join(repo, name);
    mkdirSync(path.join(root, "src"), { recursive: true });
    writeFileSync(
      path.join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { target: "ES2022", module: "ESNext", strict: true, ...compilerOptions },
        include: ["src/**/*.ts"],
      }),
    );
    writeFileSync(path.join(root, "src", "main.ts"), MAIN_MODULE);
    linkDir("../../factory-core/src", path.join(root, "src", "core"));
    return root;
  }

  function listing(dir: string): string[] {
    return readdirSync(dir, { recursive: true })
      .map((entry) => String(entry).split(path.sep).join("/"))
      .sort();
  }

  function outputsUnder(dir: string): string[] {
    return listing(dir).filter((rel) => rel.endsWith(".lua") || rel.endsWith(".map"));
  }

  test("a linked folder builds under outDir at its link path", () => {
    runBuild({ cwd: proj });

    expect(existsSync(path.join(proj, "out", "core", "save.lua"))).toBe(true);
    expect(existsSync(path.join(proj, "out", "core", "deep", "util.lua"))).toBe(true);
    expect(readFileSync(path.join(proj, "out", "main.lua"), "utf8")).toContain(
      'require("out.core.save")',
    );
  });

  test("maps and requires derive from the link path, never the target's", () => {
    runBuild({ cwd: proj });

    const map = JSON.parse(readFileSync(path.join(proj, "out", "core", "save.lua.map"), "utf8"));
    expect(map.sourceRoot).toBe("../../src/core");
    for (const rel of outputsUnder(path.join(proj, "out"))) {
      expect(readFileSync(path.join(proj, "out", rel), "utf8")).not.toContain("factory-core");
    }
  });

  test("the link's target folder is left unchanged", () => {
    const before = listing(path.join(repo, "factory-core"));
    runBuild({ cwd: proj });
    expect(listing(path.join(repo, "factory-core"))).toEqual(before);
  });

  test("two projects linking one folder each write only under their own outDir", () => {
    const tool = scaffoldLinkedProject("tool", { outDir: "out" });
    const before = listing(path.join(repo, "factory-core"));

    const gameBuild = runBuild({ cwd: proj });
    const toolBuild = runBuild({ cwd: tool });

    for (const [root, result] of [
      [proj, gameBuild],
      [tool, toolBuild],
    ] as const) {
      expect(result.written).toContain("out/core/save.lua");
      expect(result.written.every((rel) => rel.startsWith("out/"))).toBe(true);
      expect(existsSync(path.join(root, "out", "core", "save.lua"))).toBe(true);
    }
    expect(listing(path.join(repo, "factory-core"))).toEqual(before);
  });

  test("without outDir a linked source fails the build, naming the link and outDir, and writes nothing", () => {
    rmSync(proj, { recursive: true, force: true });
    const alongside = scaffoldLinkedProject("game", {});
    const before = listing(repo);

    let failure: unknown;
    try {
      runBuild({ cwd: alongside });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(BuildFailureError);
    const message = (failure as Error).message;
    expect(message).toContain(
      `src/core is a symbolic link to ${readlinkSync(path.join(alongside, "src", "core"))}`,
    );
    expect(message).toContain('"compilerOptions"."outDir"');
    expect(listing(repo)).toEqual(before);
  });

  test("a link leading outside the repository fails until link-roots lists its folder", () => {
    mkdirSync(path.join(tmp, "shared"), { recursive: true });
    writeFileSync(path.join(tmp, "shared", "far.ts"), "export const far = 3;\n");
    linkDir(path.join("..", "..", "..", "shared"), path.join(proj, "src", "far"));

    expect(() => runBuild({ cwd: proj })).toThrow(
      `src/far is a symbolic link to ${readlinkSync(path.join(proj, "src", "far"))}, which leads outside the repository (..).`,
    );

    writeFileSync(
      path.join(proj, "package.json"),
      JSON.stringify({ name: "game", "defold-typescript": { "link-roots": ["../../shared"] } }),
    );
    runBuild({ cwd: proj });
    expect(existsSync(path.join(proj, "out", "far", "far.lua"))).toBe(true);
  });

  test.skipIf(skipWithoutGitFreeTemp)(
    "with no .git above the project, a link leaving it fails naming the project as the boundary",
    () => {
      const bare = realpathSync.native(
        mkdtempSync(path.join(os.tmpdir(), "defold-typescript-no-git-")),
      );
      try {
        const game = path.join(bare, "game");
        mkdirSync(path.join(game, "src"), { recursive: true });
        mkdirSync(path.join(bare, "shared"));
        writeFileSync(path.join(bare, "shared", "far.ts"), "export const far = 3;\n");
        writeFileSync(
          path.join(game, "tsconfig.json"),
          JSON.stringify({
            compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir: "out" },
            include: ["src/**/*.ts"],
          }),
        );
        linkDir(path.join("..", "..", "shared"), path.join(game, "src", "far"));

        expect(() => runBuild({ cwd: game })).toThrow(
          `src/far is a symbolic link to ${readlinkSync(path.join(game, "src", "far"))}, which leads outside the project (no .git at or above it marks a repository). List its folder in package.json "defold-typescript"."link-roots" to compile it.`,
        );

        writeFileSync(
          path.join(game, "package.json"),
          JSON.stringify({ name: "game", "defold-typescript": { "link-roots": ["../shared"] } }),
        );
        runBuild({ cwd: game });
        expect(existsSync(path.join(game, "out", "far", "far.lua"))).toBe(true);
      } finally {
        rmSync(bare, { recursive: true, force: true });
      }
    },
  );

  test("a link leading outside the repository that no include pattern reaches does not fail the build", () => {
    const tsconfigPath = path.join(proj, "tsconfig.json");
    const tsconfig = JSON.parse(readFileSync(tsconfigPath, "utf8"));
    writeFileSync(tsconfigPath, JSON.stringify({ ...tsconfig, include: ["src/*.ts"] }));
    writeFileSync(path.join(proj, "src", "main.ts"), "export const ready = 1;\n");
    mkdirSync(path.join(tmp, "elsewhere"), { recursive: true });
    writeFileSync(path.join(tmp, "elsewhere", "far.ts"), "export const far = 3;\n");
    linkDir(path.join("..", "..", "..", "elsewhere"), path.join(proj, "src", "assets"));

    runBuild({ cwd: proj });

    expect(existsSync(path.join(proj, "out", "main.lua"))).toBe(true);
    expect(
      readdirSync(path.join(proj, "out")).filter((name) => name === "assets" || name === "core"),
    ).toEqual([]);
  });
});
