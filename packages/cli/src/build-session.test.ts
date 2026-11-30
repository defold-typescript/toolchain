import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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
import {
  type BuildConfig,
  bundledModules,
  computeOutputRel,
  ECS_LIBRARY,
  GO_PROPERTY_DIRECT_CALL_MESSAGE,
  HSM_LIBRARY,
  requirePathForRel,
  type SceneComponentIndex,
} from "@defold-typescript/transpiler";
import { runBuild } from "./build";
import {
  BuildFailureError,
  builtinRuntimeRels,
  GENERATED_BANNER,
  libraryModuleRel,
  lualibBundleRel,
  readBuildConfig,
  timersModuleRel,
} from "./build-output";
import { createBuildSession } from "./build-session";
import { TMP_FOLDS_CASE } from "./case-folding.test-support";
import { scanOrphanOutputs } from "./orphan-scan";
import { scaffoldResolvedProject } from "./resolved-project-fixture";
import { linkDir } from "./symlink.test-support";

const OUTDIR_CONFIG: BuildConfig = { outDir: "out/lua", include: ["src/**/*.ts"] };

let cwd: string;
let other: string;

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-session-"));
  other = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-session-ref-"));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  rmSync(other, { recursive: true, force: true });
});

const DEFAULT_TSCONFIG = JSON.stringify(
  {
    compilerOptions: { target: "ES2022", module: "ESNext", strict: true },
    include: ["src/**/*.ts"],
  },
  null,
  2,
);

function writeIn(root: string, rel: string, contents: string): void {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, contents);
}

// Set in the past, so a rewrite within the same clock tick still moves it.
function pinMtime(root: string, rel: string): number {
  const abs = path.join(root, rel);
  const past = new Date("2001-01-01T00:00:00Z");
  utimesSync(abs, past, past);
  return statSync(abs).mtimeMs;
}

function failedFiles(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BuildFailureError);
    return (error as BuildFailureError).entries.map((entry) => entry.file);
  }
  throw new Error("the build succeeded");
}

const UTIL =
  "export function clamp(v: number, lo: number, hi: number): number {\n  return v < lo ? lo : v > hi ? hi : v;\n}\n";
const MAIN =
  'import { defineScript } from "@defold-typescript/types";\nimport { clamp } from "./util";\nexport default defineScript({ init() { clamp(42, 0, 100); } });\n';
const MAIN_NO_IMPORT =
  'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() { vmath.vector3(0, 0, 0); } });\n';

const ADVISORY_SCRIPT = [
  'import { defineScript } from "@defold-typescript/types";',
  "",
  'go.property("speed", 450);',
  "",
  "export default defineScript({ init: () => ({ n: 1 }) });",
  "",
].join("\n");

describe("createBuildSession", () => {
  test("buildAll writes the same Lua and maps as runBuild", () => {
    for (const root of [cwd, other]) {
      writeIn(root, "tsconfig.json", DEFAULT_TSCONFIG);
      writeIn(root, "src/util.ts", UTIL);
      writeIn(root, "src/main.ts", MAIN);
    }

    const reference = runBuild({ cwd: other });
    const session = createBuildSession({ cwd });
    const result = session.buildAll();

    expect(result.written.sort()).toEqual(reference.written.sort());
    for (const rel of result.written) {
      expect(readFileSync(path.join(cwd, rel), "utf8")).toBe(
        readFileSync(path.join(other, rel), "utf8"),
      );
      const map = path.join(cwd, `${rel}.map`);
      const refMap = path.join(other, `${rel}.map`);
      expect(existsSync(map)).toBe(existsSync(refMap));
      if (existsSync(map)) {
        expect(readFileSync(map, "utf8")).toBe(readFileSync(refMap, "utf8"));
      }
    }
  });

  test("buildAll and an applyEvents rebuild warn on transpile advisories as runBuild does", () => {
    for (const root of [cwd, other]) {
      writeIn(root, "tsconfig.json", DEFAULT_TSCONFIG);
      writeIn(root, "src/main.ts", ADVISORY_SCRIPT);
    }
    const advisoryLine = `src/main.ts: ${GO_PROPERTY_DIRECT_CALL_MESSAGE}`;

    const reference = runBuild({ cwd: other });
    const session = createBuildSession({ cwd });
    const built = session.buildAll();

    expect(reference.warnings).toEqual([advisoryLine]);
    expect(built.warnings).toEqual(reference.warnings);

    writeIn(cwd, "src/main.ts", ADVISORY_SCRIPT.replace("n: 1", "n: 2"));
    const rebuilt = session.applyEvents(["src/main.ts"], []);

    expect(rebuilt.written).toEqual(["src/main.ts.script"]);
    expect(rebuilt.warnings).toEqual([advisoryLine]);
  });

  test("buildAll writes the same global-alias Lua as runBuild for a @globalTable module", () => {
    const dts = [
      "/**",
      " * @noResolution",
      " * @globalTable",
      " */",
      'declare module "pixels" {',
      "  export function fill(color: number): void;",
      "}",
      "",
    ].join("\n");
    const main = [
      'import { defineScript } from "@defold-typescript/types";',
      'import * as pixels from "pixels";',
      "export default defineScript({ init() { pixels.fill(7); } });",
      "",
    ].join("\n");
    for (const root of [cwd, other]) {
      writeIn(root, "tsconfig.json", DEFAULT_TSCONFIG);
      writeIn(root, "src/pixels.d.ts", dts);
      writeIn(root, "src/main.ts", main);
    }

    const reference = runBuild({ cwd: other });
    const session = createBuildSession({ cwd });
    const result = session.buildAll();

    expect(result.written.sort()).toEqual(reference.written.sort());
    expect(result.written).toContain("src/main.ts.script");
    for (const rel of result.written) {
      expect(readFileSync(path.join(cwd, rel), "utf8")).toBe(
        readFileSync(path.join(other, rel), "utf8"),
      );
    }
  });

  test("buildAll writes the same Lua as runBuild for a project holding only what resolve writes", () => {
    for (const root of [cwd, other]) {
      scaffoldResolvedProject(root);
    }

    const reference = runBuild({ cwd: other });
    const result = createBuildSession({ cwd }).buildAll();

    expect(result.written).toEqual(["src/main.ts.script"]);
    expect(result.written).toEqual(reference.written);
    expect(readFileSync(path.join(cwd, "src/main.ts.script"), "utf8")).toBe(
      readFileSync(path.join(other, "src/main.ts.script"), "utf8"),
    );
  });

  test("an editor script sees resolved Lua libraries and never a native extension, in full and incremental builds", () => {
    const editorScript = (importLine: string, printLine: string): string =>
      [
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
    scaffoldResolvedProject(cwd);
    writeIn(
      cwd,
      "src/tools.ts",
      editorScript(
        'import * as checkpoint from "checkpoint.checkpoint";',
        "print(checkpoint.project_save_path);",
      ),
    );
    const session = createBuildSession({ cwd });

    expect(session.buildAll().written).toContain("src/tools.ts.editor_script");

    writeIn(cwd, "src/tools.ts", editorScript('import * as png from "png";', "print(png.RGBA);"));
    expect(() => session.applyEvents(["src/tools.ts"], [])).toThrow(
      /src\/tools\.ts.*Cannot find module 'png'/,
    );
  });

  test("applyEvents re-reads and rewrites only the changed file", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/util.ts", UTIL);
    writeIn(cwd, "src/main.ts", MAIN_NO_IMPORT);

    const session = createBuildSession({ cwd });
    session.buildAll();

    const utilLuaBefore = readFileSync(path.join(cwd, "src/util.lua"), "utf8");
    const mainLuaBefore = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8");

    rmSync(path.join(cwd, "src/util.ts"));
    writeIn(cwd, "src/main.ts", `${MAIN_NO_IMPORT}export const extra = 1;\n`);

    const result = session.applyEvents(["src/main.ts"], []);

    // The new export opens a companion alongside the script, so the rebuild
    // writes both of the one changed source's outputs and nothing else.
    expect(result.written).toEqual(["src/main.lua", "src/main.ts.script"]);
    expect(readFileSync(path.join(cwd, "src/util.lua"), "utf8")).toBe(utilLuaBefore);
    expect(readFileSync(path.join(cwd, "src/main.ts.script"), "utf8")).not.toBe(mainLuaBefore);
  });

  test("applyEvents leaves an untouched sibling's output byte-identical", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/a.ts", "export const a = 1;\n");
    writeIn(cwd, "src/b.ts", "export const b = 2;\n");

    const session = createBuildSession({ cwd });
    session.buildAll();

    const bLuaBefore = readFileSync(path.join(cwd, "src/b.lua"), "utf8");
    const bMtimeBefore = statSync(path.join(cwd, "src/b.lua")).mtimeMs;

    writeIn(cwd, "src/a.ts", "export const a = 99;\n");
    session.applyEvents(["src/a.ts"], []);

    expect(readFileSync(path.join(cwd, "src/b.lua"), "utf8")).toBe(bLuaBefore);
    expect(statSync(path.join(cwd, "src/b.lua")).mtimeMs).toBe(bMtimeBefore);
  });

  test("buildAll writes the timers runtime when a source imports the module", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(
      cwd,
      "src/main.ts",
      'import { setTimeout } from "@defold-typescript/types/timers";\nsetTimeout(() => print(1), 250);\n',
    );

    const result = createBuildSession({ cwd }).buildAll();

    const runtimePath = path.join(cwd, "lib/defold_typescript/timers.lua");
    expect(existsSync(runtimePath)).toBe(true);
    expect(readFileSync(runtimePath, "utf8")).toContain("timer.delay");
    expect(result.written).toContain("lib/defold_typescript/timers.lua");

    expect(existsSync(path.join(cwd, "lib/defold_typescript/lualib_bundle.lua"))).toBe(true);
    expect(result.written).toContain("lib/defold_typescript/lualib_bundle.lua");
    expect(readFileSync(runtimePath, "utf8")).toContain(
      'require("lib.defold_typescript.lualib_bundle")',
    );
  });

  test("applyEvents never removes a runtime file, and the next buildAll does", () => {
    const bundleRel = "lib/defold_typescript/lualib_bundle.lua";
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", "export const ks = Object.keys({ a: 1 });\n");
    const session = createBuildSession({ cwd });
    const first = session.buildAll();
    expect(first.written).toContain(bundleRel);
    expect(first.removed).toEqual([]);

    writeIn(cwd, "src/main.ts", "export const answer = 42;\n");
    const rebuild = session.applyEvents(["src/main.ts"], []);

    expect(existsSync(path.join(cwd, bundleRel))).toBe(true);
    expect(rebuild.removed).toEqual([]);

    const restart = createBuildSession({ cwd }).buildAll();

    expect(existsSync(path.join(cwd, bundleRel))).toBe(false);
    expect(restart.removed).toEqual([bundleRel]);
  });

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
  ])("buildAll keeps a source output that lands on a runtime path ($name)", ({ text }) => {
    const occupantImport = 'import { tick } from "./lib/defold_typescript/timers";';
    const occupantRel = timersModuleRel(OUTDIR_CONFIG);
    writeIn(
      cwd,
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { outDir: "out/lua" }, include: ["src/**/*.ts"] }),
    );
    writeIn(cwd, "src/lib/defold_typescript/timers.ts", text);
    writeIn(cwd, "src/main.ts", `${occupantImport}\nexport const ks = Object.keys({ a: tick });\n`);
    createBuildSession({ cwd }).buildAll();

    writeIn(cwd, "src/main.ts", `${occupantImport}\nexport const t = tick;\n`);
    const result = createBuildSession({ cwd }).buildAll();

    expect(result.written).not.toContain(occupantRel);
    expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
    expect(result.removed).toEqual([lualibBundleRel(OUTDIR_CONFIG)]);
  });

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
    ])(
      "buildAll keeps a source output a differently cased runtime path reaches ($name)",
      ({ text }) => {
        const occupantSource = "src/lib/defold_typescript/Timers.ts";
        const occupantImport = 'import { tick } from "./lib/defold_typescript/Timers";';
        const occupantRel = computeOutputRel(occupantSource, OUTDIR_CONFIG, "module");
        writeIn(
          cwd,
          "tsconfig.json",
          JSON.stringify({ compilerOptions: { outDir: "out/lua" }, include: ["src/**/*.ts"] }),
        );
        writeIn(cwd, occupantSource, text);
        writeIn(
          cwd,
          "src/main.ts",
          `${occupantImport}\nexport const ks = Object.keys({ a: tick });\n`,
        );
        const first = createBuildSession({ cwd }).buildAll();

        expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
        expect(first.removed).toEqual([]);

        writeIn(cwd, "src/main.ts", `${occupantImport}\nexport const t = tick;\n`);
        const result = createBuildSession({ cwd }).buildAll();

        expect(result.written).not.toContain(occupantRel);
        expect(existsSync(path.join(cwd, occupantRel))).toBe(true);
        expect(result.removed).toEqual([lualibBundleRel(OUTDIR_CONFIG)]);
      },
    );
  });

  test("adding an ecs value import to a watched source writes the ecs module", () => {
    const config: BuildConfig = { outDir: "out/lua", include: ["src/**/*.ts"] };
    writeIn(
      cwd,
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { outDir: "out/lua" }, include: ["src/**/*.ts"] }),
    );
    writeIn(cwd, "src/entities.ts", "export const entities = 1;\n");

    const session = createBuildSession({ cwd });
    session.buildAll();
    const ecsRel = libraryModuleRel(config, { library: ECS_LIBRARY, name: "index" });
    expect(existsSync(path.join(cwd, ecsRel))).toBe(false);
    expect(session.isOwnOutput(ecsRel)).toBe(true);

    writeIn(
      cwd,
      "src/entities.ts",
      [
        'import { world } from "@defold-typescript/types/ecs";',
        "",
        "export const entities = world<{ x: number }>({ x: 0 });",
        "",
      ].join("\n"),
    );
    const rebuilt = session.applyEvents(["src/entities.ts"], []);

    expect(rebuilt.written).toContain(ecsRel);
    expect(existsSync(path.join(cwd, ecsRel))).toBe(true);
    expect(existsSync(path.join(cwd, `${ecsRel}.map`))).toBe(true);
    const lua = readFileSync(
      path.join(cwd, computeOutputRel("src/entities.ts", config, "module")),
      "utf8",
    );
    expect(lua).toContain(`require("${requirePathForRel(ecsRel)}")`);
  });

  test("hsm outputs stay current across rebuilds and are never read as orphans", () => {
    const config: BuildConfig = { outDir: "out/lua", include: ["src/**/*.ts"] };
    writeIn(
      cwd,
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { outDir: "out/lua" }, include: ["src/**/*.ts"] }),
    );
    const machine = (target: string) =>
      [
        'import { defineMachine } from "@defold-typescript/types/hsm";',
        'export const door = defineMachine<{}, { type: "GO" }>()({',
        '  initial: "/idle",',
        `  states: { idle: { on: { GO: "/${target}" } }, done: {}, gone: {} },`,
        "});",
        "",
      ].join("\n");
    writeIn(cwd, "src/door.ts", machine("done"));

    const session = createBuildSession({ cwd });
    session.buildAll();
    const indexRel = libraryModuleRel(config, { library: HSM_LIBRARY, name: "index" });
    expect(existsSync(path.join(cwd, indexRel))).toBe(true);

    rmSync(path.join(cwd, indexRel));
    writeIn(cwd, "src/door.ts", machine("gone"));
    const rebuilt = session.applyEvents(["src/door.ts"], []);
    expect(rebuilt.written).toContain(indexRel);
    expect(existsSync(path.join(cwd, indexRel))).toBe(true);

    for (const module of bundledModules(HSM_LIBRARY)) {
      expect(session.isOwnOutput(libraryModuleRel(config, module))).toBe(true);
    }

    writeIn(cwd, "src/door.ts", "export const door = 1;\n");
    session.applyEvents(["src/door.ts"], []);
    expect(existsSync(path.join(cwd, indexRel))).toBe(true);
    expect(existsSync(path.join(cwd, `${indexRel}.map`))).toBe(true);
    expect(scanOrphanOutputs(cwd, ["src/door.ts"], config)).toEqual([]);
  });

  test("applyEvents removes a deleted helper file's module outputs and drops it from later builds", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/a.ts", "export const a = 1;\n");
    writeIn(cwd, "src/b.ts", "export const b = 2;\n");

    const session = createBuildSession({ cwd });
    session.buildAll();
    expect(existsSync(path.join(cwd, "src/b.lua"))).toBe(true);

    rmSync(path.join(cwd, "src/b.ts"));
    session.applyEvents([], ["src/b.ts"]);

    expect(existsSync(path.join(cwd, "src/b.lua"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/b.lua.map"))).toBe(false);

    writeIn(cwd, "src/a.ts", "export const a = 3;\n");
    session.applyEvents(["src/a.ts"], []);
    expect(existsSync(path.join(cwd, "src/b.lua"))).toBe(false);
  });

  test("applyEvents prunes stale module output when a helper becomes a script component", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", "export const a = 1;\n");

    const session = createBuildSession({ cwd });
    session.buildAll();
    expect(existsSync(path.join(cwd, "src/main.lua"))).toBe(true);

    writeIn(
      cwd,
      "src/main.ts",
      'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({});\n',
    );
    const result = session.applyEvents(["src/main.ts"], []);

    expect(result.written).toEqual(["src/main.ts.script"]);
    expect(existsSync(path.join(cwd, "src/main.ts.script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/main.lua"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/main.lua.map"))).toBe(false);
  });

  test("applyEvents prunes stale component output when a gui script becomes a helper", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(
      cwd,
      "src/hud.ts",
      'import { defineGuiScript } from "@defold-typescript/types";\nexport default defineGuiScript({});\n',
    );

    const session = createBuildSession({ cwd });
    session.buildAll();
    expect(existsSync(path.join(cwd, "src/hud.ts.gui_script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/hud.ts.gui_script.map"))).toBe(true);

    writeIn(cwd, "src/hud.ts", "export const hud = 1;\n");
    const result = session.applyEvents(["src/hud.ts"], []);

    expect(result.written).toEqual(["src/hud.lua"]);
    expect(existsSync(path.join(cwd, "src/hud.lua"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/hud.ts.gui_script"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/hud.ts.gui_script.map"))).toBe(false);
  });

  test("applyEvents ignores a non-source changed key without writing or throwing", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", MAIN_NO_IMPORT);

    const session = createBuildSession({ cwd });
    session.buildAll();

    const result = session.applyEvents(["src/main.ts.script"], []);
    expect(result.written).toEqual([]);
  });

  test("applyEvents emits the changed source while dropping a non-source removed key", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", MAIN_NO_IMPORT);

    const session = createBuildSession({ cwd });
    session.buildAll();

    writeIn(cwd, "src/main.ts", `${MAIN_NO_IMPORT}export const extra = 2;\n`);
    const result = session.applyEvents(["src/main.ts"], ["src/old.ts.script"]);

    expect(result.written).toEqual(["src/main.lua", "src/main.ts.script"]);
    // The re-emitted export lives in the companion now, which is where the
    // rebuild has to land for the script's require to see the new value.
    expect(readFileSync(path.join(cwd, "src/main.lua"), "utf8")).toContain("2");
  });

  test("a type error in a changed file throws the build-shaped error and the session stays usable", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", MAIN_NO_IMPORT);

    const session = createBuildSession({ cwd });
    session.buildAll();

    writeIn(cwd, "src/main.ts", 'const x: number = "oops";\n');
    expect(() => session.applyEvents(["src/main.ts"], [])).toThrow(/defold-typescript build/);

    writeIn(cwd, "src/main.ts", MAIN_NO_IMPORT.replace("vector3(0, 0, 0)", "vector3(1, 0, 0)"));
    const result = session.applyEvents(["src/main.ts"], []);
    expect(result.written).toEqual(["src/main.ts.script"]);
  });

  const SRC_BUILD_TSCONFIG = JSON.stringify({
    compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir: "src/build" },
    include: ["src/**/*.ts"],
  });

  test("a source inside outDir fails every rebuild until it leaves", () => {
    writeIn(cwd, "tsconfig.json", SRC_BUILD_TSCONFIG);
    writeIn(cwd, "src/main.ts", MAIN_NO_IMPORT);
    const session = createBuildSession({ cwd });
    session.buildAll();

    writeIn(cwd, "src/build/extra.ts", MAIN_NO_IMPORT);
    expect(failedFiles(() => session.applyEvents(["src/build/extra.ts"], []))).toEqual([
      "src/build/extra.ts",
    ]);

    writeIn(cwd, "src/main.ts", MAIN_NO_IMPORT.replace("vector3(0, 0, 0)", "vector3(1, 0, 0)"));
    expect(failedFiles(() => session.applyEvents(["src/main.ts"], []))).toEqual([
      "src/build/extra.ts",
    ]);

    rmSync(path.join(cwd, "src/build/extra.ts"));
    expect(() => session.applyEvents([], ["src/build/extra.ts"])).not.toThrow();
  });

  test("buildAll fails naming a source already inside outDir", () => {
    writeIn(cwd, "tsconfig.json", SRC_BUILD_TSCONFIG);
    writeIn(cwd, "src/main.ts", MAIN_NO_IMPORT);
    writeIn(cwd, "src/build/extra.ts", MAIN_NO_IMPORT);

    expect(failedFiles(() => createBuildSession({ cwd }).buildAll())).toEqual([
      "src/build/extra.ts",
    ]);
  });

  test("buildAll prunes a stale module output when a source is now a render-script (watch-startup repro)", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", "export const a = 1;\n");
    createBuildSession({ cwd }).buildAll();
    expect(existsSync(path.join(cwd, "src/main.lua"))).toBe(true);

    writeIn(
      cwd,
      "src/main.ts",
      'import { defineRenderScript } from "@defold-typescript/types";\nexport default defineRenderScript({});\n',
    );
    const result = createBuildSession({ cwd }).buildAll();

    expect(result.written).toContain("src/main.ts.render_script");
    expect(existsSync(path.join(cwd, "src/main.ts.render_script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/main.lua"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/main.lua.map"))).toBe(false);
  });

  test("buildAll returns the same orphan warnings as runBuild, and applyEvents runs no orphan scan", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", MAIN_NO_IMPORT);
    writeIn(cwd, "src/old.lua", `return 1\n${GENERATED_BANNER}\n`);

    const sessionResult = createBuildSession({ cwd }).buildAll();
    const referenceResult = runBuild({ cwd });

    expect(sessionResult.warnings).toEqual(referenceResult.warnings);
    expect(sessionResult.warnings.some((w) => w.includes("src/old.lua"))).toBe(true);

    const session = createBuildSession({ cwd });
    session.buildAll();
    writeIn(cwd, "src/main.ts", `${MAIN_NO_IMPORT}export const extra = 1;\n`);
    const incremental = session.applyEvents(["src/main.ts"], []);
    expect(incremental.warnings).toEqual([]);
  });
  const postToSource = (fragment: string): string =>
    `import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() { msg.post("#${fragment}", "hello"); } });\n`;

  function universe(...ids: string[]): SceneComponentIndex {
    return { ids: new Set(ids), incomplete: [] };
  }

  test("applyEvents reports a fragment that a source edit broke", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", postToSource("sprite"));

    const session = createBuildSession({ cwd, sceneIndex: () => universe("sprite") });
    const first = session.buildAll();
    expect(first.warnings).toEqual([]);
    const mainOutput = first.written.find((rel) => rel.includes("main"));

    writeIn(cwd, "src/main.ts", postToSource("nobody"));
    const rebuilt = session.applyEvents(["src/main.ts"], []);

    expect(rebuilt.warnings.some((w) => w.includes("nobody"))).toBe(true);
    expect(rebuilt.warnings.some((w) => w.includes("src/main.ts"))).toBe(true);
    expect(rebuilt.written).toContain(mainOutput as string);
  });

  test("applyEvents reports a fragment broken in a file it was not handed", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/a.ts", postToSource("nobody"));
    writeIn(cwd, "src/b.ts", "export const b = 1;\n");

    const session = createBuildSession({ cwd, sceneIndex: () => universe("sprite") });
    expect(session.buildAll().warnings.some((w) => w.includes("src/a.ts"))).toBe(true);

    writeIn(cwd, "src/b.ts", "export const b = 2;\n");
    const rebuilt = session.applyEvents(["src/b.ts"], []);

    expect(rebuilt.warnings.some((w) => w.includes("src/a.ts") && w.includes("nobody"))).toBe(true);
  });

  test("applyEvents stops reporting once the scene declares the component", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", postToSource("nobody"));

    let ids = new Set<string>(["sprite"]);
    const session = createBuildSession({
      cwd,
      sceneIndex: () => ({ ids, incomplete: [] }),
    });
    expect(session.buildAll().warnings.some((w) => w.includes("nobody"))).toBe(true);

    ids = new Set<string>(["sprite", "nobody"]);
    writeIn(cwd, "src/main.ts", `${postToSource("nobody")}export const touched = 1;\n`);
    const rebuilt = session.applyEvents(["src/main.ts"], []);

    expect(rebuilt.warnings).toEqual([]);
  });

  test("rescanReachability reports a fragment the index stopped declaring", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", postToSource("sprite"));

    let ids = new Set<string>(["sprite"]);
    const session = createBuildSession({
      cwd,
      sceneIndex: () => ({ ids, incomplete: [] }),
    });
    expect(session.buildAll().warnings).toEqual([]);

    ids = new Set<string>();
    const rescanned = session.rescanReachability();

    expect(rescanned.warnings.some((w) => w.includes("sprite"))).toBe(true);
    expect(rescanned.warnings.some((w) => w.includes("src/main.ts"))).toBe(true);
    expect(rescanned.unreachableAddresses).toEqual([
      {
        file: "src/main.ts",
        fragment: "sprite",
        message: expect.stringContaining("sprite") as unknown as string,
      },
    ]);
  });

  test("rescanReachability clears a finding once the index declares the component again", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", postToSource("sprite"));

    let ids = new Set<string>();
    const session = createBuildSession({
      cwd,
      sceneIndex: () => ({ ids, incomplete: [] }),
    });
    session.buildAll();
    expect(session.rescanReachability().warnings.some((w) => w.includes("sprite"))).toBe(true);

    ids = new Set<string>(["sprite"]);
    const cleared = session.rescanReachability();

    expect(cleared.warnings).toEqual([]);
    expect(cleared.unreachableAddresses).toEqual([]);
  });

  test("rescanReachability writes no outputs", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", postToSource("sprite"));

    let ids = new Set<string>(["sprite"]);
    const session = createBuildSession({
      cwd,
      sceneIndex: () => ({ ids, incomplete: [] }),
    });
    const built = session.buildAll();
    const mainOutput = built.written.find((rel) => rel.includes("main")) as string;
    expect(mainOutput).toBeDefined();

    rmSync(path.join(cwd, mainOutput));
    ids = new Set<string>();
    const rescanned = session.rescanReachability();

    expect(rescanned.warnings.some((w) => w.includes("sprite"))).toBe(true);
    expect(existsSync(path.join(cwd, mainOutput))).toBe(false);
  });

  test("every pass reports a component literal naming no fragment, with no scene options", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/main.ts", 'factory.create("/spawner");\n');
    writeIn(cwd, "src/b.ts", "export const b = 1;\n");
    const expected = [
      {
        file: "src/main.ts",
        call: "factory.create",
        address: "/spawner",
        message: expect.stringContaining("/spawner") as unknown as string,
      },
    ];

    const session = createBuildSession({ cwd });
    const built = session.buildAll();
    expect(built.missingFragmentAddresses).toEqual(expected);
    expect(built.warnings).toContain(`src/main.ts: ${built.missingFragmentAddresses[0]?.message}`);

    writeIn(cwd, "src/b.ts", "export const b = 2;\n");
    const rebuilt = session.applyEvents(["src/b.ts"], []);
    expect(rebuilt.missingFragmentAddresses).toEqual(expected);
    expect(rebuilt.warnings.some((w) => w.includes("/spawner"))).toBe(true);

    const rescanned = session.rescanReachability();
    expect(rescanned.missingFragmentAddresses).toEqual(expected);
    expect(rescanned.warnings.some((w) => w.includes("/spawner"))).toBe(true);
  });
  describe("unresolvable requires", () => {
    const SHARED_SCRIPT =
      'import { defineScript } from "@defold-typescript/types";\nexport const shared = 7;\nexport default defineScript({ init() {} });\n';
    const IMPORTER_VALUE =
      'import { defineScript } from "@defold-typescript/types";\nimport { shared } from "./shared";\nexport default defineScript({ init() { print(shared); } });\n';
    const IMPORTER_TYPE_ONLY =
      'import { defineScript } from "@defold-typescript/types";\nimport type { Shared } from "./shared";\nexport default defineScript({ init() { const s: Shared = 1; print(s); } });\n';

    const OUTDIR_TSCONFIG = JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          strict: true,
          outDir: "out/lua",
        },
        include: ["src/**/*.ts"],
      },
      null,
      2,
    );
    const SHARED_MODULE = "export type Shared = number;\nexport const shared = 7;\n";

    // The edited file is the importer and the target is never touched, so a
    // rewrite that reached the right path proves the rebuild keys off the
    // whole-program inventory rather than the event batch.
    test("a value import of an untouched source requires its written path on the rebuild that introduces it", () => {
      writeIn(cwd, "tsconfig.json", OUTDIR_TSCONFIG);
      writeIn(cwd, "src/shared.ts", SHARED_MODULE);
      writeIn(cwd, "src/importer.ts", IMPORTER_TYPE_ONLY);

      const session = createBuildSession({ cwd });
      expect(session.buildAll().written).toContain("out/lua/importer.ts.script");

      writeIn(cwd, "src/importer.ts", IMPORTER_VALUE);
      const rebuilt = session.applyEvents(["src/importer.ts"], []);

      const targetRel = computeOutputRel("src/shared.ts", OUTDIR_CONFIG, "module");
      expect(rebuilt.written).toContain("out/lua/importer.ts.script");
      expect(existsSync(path.join(cwd, targetRel))).toBe(true);

      const importer = readFileSync(path.join(cwd, "out/lua/importer.ts.script"), "utf8");
      expect(importer).toContain(`require("${requirePathForRel(targetRel)}")`);
      expect(importer).not.toContain('require("src.shared")');
    });

    // `applyEvents` is its own write path: an implementation could rewrite
    // companions and runtimes in `runBuild` alone and stay green everywhere the
    // resolution check looks, which is neither of these chunk kinds.
    test("a rebuild rewrites the companion and the timers runtime it writes", () => {
      writeIn(cwd, "tsconfig.json", OUTDIR_TSCONFIG);
      writeIn(cwd, "src/shared.ts", SHARED_SCRIPT);
      writeIn(
        cwd,
        "src/importer.ts",
        [
          'import { defineScript } from "@defold-typescript/types";',
          'import { setTimeout } from "@defold-typescript/types/timers";',
          'import { shared } from "./shared";',
          "const ks = Object.keys({ a: 1 });",
          "export default defineScript({ init() { setTimeout(() => print(shared + ks.length), 1); } });",
          "",
        ].join("\n"),
      );

      const session = createBuildSession({ cwd });
      session.buildAll();

      writeIn(cwd, "src/shared.ts", SHARED_SCRIPT.replace("shared = 7", "shared = 8"));
      session.applyEvents(["src/shared.ts"], []);

      const companionRel = computeOutputRel("src/shared.ts", OUTDIR_CONFIG, "module");
      const componentRel = computeOutputRel("src/shared.ts", OUTDIR_CONFIG, "script");
      const bundleRel = lualibBundleRel(OUTDIR_CONFIG);
      const runtimeRel = timersModuleRel(OUTDIR_CONFIG);
      for (const rel of [companionRel, componentRel, bundleRel, runtimeRel]) {
        expect(existsSync(path.join(cwd, rel))).toBe(true);
      }

      expect(readFileSync(path.join(cwd, componentRel), "utf8")).toContain(
        `require("${requirePathForRel(companionRel)}")`,
      );
      const runtime = readFileSync(path.join(cwd, runtimeRel), "utf8");
      expect(runtime).toContain(`require("${requirePathForRel(bundleRel)}")`);
      expect(runtime).not.toContain('require("lualib_bundle")');
    });

    // The case above writes `Object.keys` into the importer, so it emits the
    // bundle whether or not the timers lowering registers anything. Here the
    // timers import is the only thing that can pull it in.
    test("a timers-only source writes and relocates the bundle on both write paths", () => {
      writeIn(cwd, "tsconfig.json", OUTDIR_TSCONFIG);
      writeIn(
        cwd,
        "src/main.ts",
        'import { setTimeout } from "@defold-typescript/types/timers";\nsetTimeout(() => print(1), 250);\n',
      );

      const bundleRel = lualibBundleRel(OUTDIR_CONFIG);
      const runtimeRel = timersModuleRel(OUTDIR_CONFIG);
      const expectRelocated = (): void => {
        expect(existsSync(path.join(cwd, bundleRel))).toBe(true);
        const runtime = readFileSync(path.join(cwd, runtimeRel), "utf8");
        expect(runtime).toContain(`require("${requirePathForRel(bundleRel)}")`);
        expect(runtime).not.toContain('require("lualib_bundle")');
      };

      const session = createBuildSession({ cwd });
      session.buildAll();
      expectRelocated();

      writeIn(
        cwd,
        "src/main.ts",
        'import { setTimeout } from "@defold-typescript/types/timers";\nsetTimeout(() => print(2), 500);\n',
      );
      session.applyEvents(["src/main.ts"], []);
      expectRelocated();
    });

    test("a require satisfied by an untouched module output stays resolved", () => {
      writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
      writeIn(cwd, "src/util.ts", UTIL);
      writeIn(cwd, "src/main.ts", MAIN);

      const session = createBuildSession({ cwd });
      session.buildAll();

      writeIn(cwd, "src/main.ts", MAIN.replace("clamp(42, 0, 100);", "clamp(1, 0, 2);"));
      const rebuilt = session.applyEvents(["src/main.ts"], []);

      expect(rebuilt.written).toContain("src/main.ts.script");
    });

    test("buildAll resolves a script-to-script value import through the companion", () => {
      writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
      writeIn(cwd, "src/shared.ts", SHARED_SCRIPT);
      writeIn(cwd, "src/importer.ts", IMPORTER_VALUE);

      const session = createBuildSession({ cwd });
      const result = session.buildAll();

      expect(result.written).toContain("src/shared.lua");
      expect(existsSync(path.join(cwd, "src/importer.ts.script"))).toBe(true);
      expect(existsSync(path.join(cwd, "src/shared.ts.script"))).toBe(true);
    });
  });

  describe("companion closure violations", () => {
    const SPLITTABLE = [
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
      "  },",
      "});",
      "",
    ].join("\n");
    const UNSPLITTABLE = SPLITTABLE.replace(
      "    increment();",
      "    increment();\n    print(count);",
    );

    test("an edit that introduces a violation surfaces it, and reverting clears it", () => {
      writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
      writeIn(cwd, "src/door.ts", SPLITTABLE);

      const session = createBuildSession({ cwd });
      expect(session.buildAll().written).toContain("src/door.ts.script");
      const scriptLua = readFileSync(path.join(cwd, "src/door.ts.script"), "utf8");

      writeIn(cwd, "src/door.ts", UNSPLITTABLE);
      let thrown: unknown;
      try {
        session.applyEvents(["src/door.ts"], []);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(BuildFailureError);
      const entries = (thrown as BuildFailureError).entries;
      expect(entries).toHaveLength(1);
      expect(entries[0]?.file).toBe("src/door.ts");
      expect(entries[0]?.message).toContain("count");

      // The failed rebuild wrote nothing, so the reverted source's output is
      // already on disk and the clean rebuild has nothing to change.
      writeIn(cwd, "src/door.ts", SPLITTABLE);
      expect(session.applyEvents(["src/door.ts"], []).written).toEqual([]);
      expect(readFileSync(path.join(cwd, "src/door.ts.script"), "utf8")).toBe(scriptLua);
    });
  });
});

describe("createBuildSession (companion module emit)", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-session-companion-"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  const DOOR =
    'import { defineScript } from "@defold-typescript/types";\n' +
    "export const DOOR_SPEED = 3;\n" +
    "export default defineScript({ init() { print(DOOR_SPEED); } });\n";
  const DOOR_NO_EXPORT =
    'import { defineScript } from "@defold-typescript/types";\n' +
    "export default defineScript({ init() {} });\n";

  test("a watch rebuild keeps the live companion, then deletes it when the last export goes", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/door.ts", DOOR);

    const session = createBuildSession({ cwd });
    expect(session.buildAll().written).toContain("src/door.lua");

    // A rebuild that changes nothing about the exports must not prune the
    // companion it just wrote — the module path is one of the source's own
    // alternative outputs.
    writeIn(cwd, "src/door.ts", DOOR.replace("= 3;", "= 4;"));
    expect(session.applyEvents(["src/door.ts"], []).written).toContain("src/door.lua");
    expect(readFileSync(path.join(cwd, "src/door.lua"), "utf8")).toContain("4");

    writeIn(cwd, "src/door.ts", DOOR_NO_EXPORT);
    const rebuilt = session.applyEvents(["src/door.ts"], []);

    expect(rebuilt.written).toEqual(["src/door.ts.script"]);
    expect(existsSync(path.join(cwd, "src/door.lua"))).toBe(false);
  });
});

describe("createBuildSession (locals renamed off a runtime global)", () => {
  const PLAIN =
    'export function f(n: number): number {\n  return n + (string.find("a", "a")[1] ?? 0);\n}\n';
  const SHADOWING = PLAIN.replaceAll("n:", "select:").replace("return n", "return select");

  test("a rebuild renames exactly as a fresh build of the same files does", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/util.ts", PLAIN);
    const session = createBuildSession({ cwd });
    session.buildAll();

    for (const source of [SHADOWING, PLAIN, SHADOWING]) {
      writeIn(cwd, "src/util.ts", source);
      const rebuilt = session.applyEvents(["src/util.ts"], []);

      const fresh = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-session-fresh-"));
      try {
        writeIn(fresh, "tsconfig.json", DEFAULT_TSCONFIG);
        writeIn(fresh, "src/util.ts", source);
        runBuild({ cwd: fresh });
        expect(rebuilt.written).toEqual(["src/util.lua"]);
        for (const rel of ["src/util.lua", "src/util.lua.map"]) {
          expect(readFileSync(path.join(cwd, rel), "utf8")).toBe(
            readFileSync(path.join(fresh, rel), "utf8"),
          );
        }
      } finally {
        rmSync(fresh, { recursive: true, force: true });
      }
    }
    expect(readFileSync(path.join(cwd, "src/util.lua"), "utf8")).toContain("____select");
  });
});

describe("createBuildSession (text script properties)", () => {
  const GREETER =
    'import { defineScript } from "@defold-typescript/types";\n' +
    'defineScript({ properties: { greeting: "Hello" } });\n';

  test("the first build fails on a pre-1.13.2 target naming both versions", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/greeter.ts", GREETER);

    const session = createBuildSession({ cwd, defoldVersion: "1.13.1" });
    let thrown: unknown;
    try {
      session.buildAll();
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(BuildFailureError);
    const message = (thrown as BuildFailureError).message;
    expect(message).toContain("src/greeter.ts:2:40");
    expect(message).toContain("greeting");
    expect(message).toContain("1.13.2");
    expect(message).toContain("1.13.1");
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(false);
  });

  test("refuses the text property beside a failing source, and after it is fixed", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/broken.ts", 'export const n: number = "x";\n');
    writeIn(cwd, "src/greeter.ts", GREETER);
    writeIn(cwd, "src/util.ts", "export const one = 1;\n");

    const session = createBuildSession({ cwd, defoldVersion: "1.13.1" });
    const failedFiles = (run: () => unknown): string[] => {
      try {
        run();
      } catch (error) {
        expect(error).toBeInstanceOf(BuildFailureError);
        return [...new Set((error as BuildFailureError).entries.map((entry) => entry.file))];
      }
      throw new Error("expected the build to fail");
    };

    expect(failedFiles(() => session.buildAll()).sort()).toEqual([
      "src/broken.ts",
      "src/greeter.ts",
    ]);
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(false);

    writeIn(cwd, "src/broken.ts", "export const n: number = 1;\n");
    expect(failedFiles(() => session.applyEvents(["src/broken.ts"], []))).toEqual([
      "src/greeter.ts",
    ]);
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(false);
  });

  test("builds on a 1.13.2 target", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/greeter.ts", GREETER);

    const session = createBuildSession({ cwd, defoldVersion: "1.13.2" });
    expect(session.buildAll().written).toContain("src/greeter.ts.script");
  });
});

describe("createBuildSession — the incremental claim inventory", () => {
  // Two include roots collapsing under one `outDir` is the shape that puts two
  // sources on one output rel without either being renamed, so a rebuild of one
  // of them can reach the other's file.
  const SHARED_TSCONFIG = JSON.stringify(
    {
      compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir: "out" },
      include: ["src/**/*.ts", "vendor/**/*.ts"],
    },
    null,
    2,
  );
  const SHARED_SCRIPT =
    'import { defineScript } from "@defold-typescript/types";\n' +
    "const RATE = 1;\n" +
    "export default defineScript({ init() { print(RATE); } });\n";
  const EXPORTING_SCRIPT =
    'import { defineScript } from "@defold-typescript/types";\n' +
    "export const DOOR_SPEED = 3;\n" +
    "export default defineScript({ init() { print(DOOR_SPEED); } });\n";

  function scaffoldTwoRoots(): void {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "src/shared.ts", SHARED_SCRIPT);
    writeIn(cwd, "vendor/shared.ts", "export const VALUE = 2;\n");
  }

  test("a rebuild onto an untouched source's output fails and leaves it unchanged", () => {
    scaffoldTwoRoots();

    const session = createBuildSession({ cwd });
    expect(session.buildAll().written).toEqual(["out/shared.lua", "out/shared.ts.script"]);
    const vendorLua = readFileSync(path.join(cwd, "out/shared.lua"), "utf8");

    writeIn(cwd, "src/shared.ts", "export const VALUE = 99;\n");

    expect(() => session.applyEvents(["src/shared.ts"], [])).toThrow(/out\/shared\.lua/);
    expect(readFileSync(path.join(cwd, "out/shared.lua"), "utf8")).toBe(vendorLua);
  });

  test("the rebuild's failure names both sources", () => {
    scaffoldTwoRoots();

    const session = createBuildSession({ cwd });
    session.buildAll();
    writeIn(cwd, "src/shared.ts", "export const VALUE = 99;\n");

    expect(() => session.applyEvents(["src/shared.ts"], [])).toThrow(/src\/shared\.ts/);

    writeIn(cwd, "src/shared.ts", "export const VALUE = 98;\n");
    expect(() => session.applyEvents(["src/shared.ts"], [])).toThrow(/vendor\/shared\.ts/);
  });

  // Each root's `shared.ts` has the other's output among its other-kind rels, so
  // a prune that kept only the pruned source's own outputs would delete one of
  // them.
  test("a rebuild of an unrelated source leaves both roots' outputs in place", () => {
    scaffoldTwoRoots();
    writeIn(cwd, "src/other.ts", "export const other = 1;\n");

    const session = createBuildSession({ cwd });
    session.buildAll();

    writeIn(cwd, "src/other.ts", "export const other = 2;\n");
    session.applyEvents(["src/other.ts"], []);
    expect(existsSync(path.join(cwd, "out/shared.lua"))).toBe(true);
    expect(existsSync(path.join(cwd, "out/shared.ts.script"))).toBe(true);
  });

  const SHARED_GUI_SCRIPT = SHARED_SCRIPT.replaceAll("defineScript", "defineGuiScript");
  const FAILING_GUI_SCRIPT = SHARED_GUI_SCRIPT.replace(
    "const RATE = 1;",
    'const RATE: number = "one";',
  );

  // Each source has the other's output among the paths it could produce.
  function scaffoldVendorScript(): void {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "src/shared.ts", "export const VALUE = 2;\n");
    writeIn(cwd, "vendor/shared.ts", SHARED_SCRIPT);
  }

  function readModuleAndMap(): string[] {
    return ["out/shared.lua", "out/shared.lua.map"].map((rel) =>
      readFileSync(path.join(cwd, rel), "utf8"),
    );
  }

  function mappedSource(rel: string): string {
    const mapAbs = path.join(cwd, `${rel}.map`);
    const map = JSON.parse(readFileSync(mapAbs, "utf8"));
    // The Local Lua Debugger's rule: the map's folder, then `sourceRoot`, then the source.
    return path.resolve(path.dirname(mapAbs), map.sourceRoot || ".", map.sources[0]);
  }

  function expectOnDisk(rels: readonly string[]): void {
    for (const rel of rels) {
      expect({ rel, exists: existsSync(path.join(cwd, rel)) }).toEqual({ rel, exists: true });
    }
  }

  function expectGone(rels: readonly string[]): void {
    for (const rel of rels) {
      expect({ rel, exists: existsSync(path.join(cwd, rel)) }).toEqual({ rel, exists: false });
    }
  }

  test("a kind switch in one root keeps the other root's module and drops its own script", () => {
    scaffoldVendorScript();

    const session = createBuildSession({ cwd });
    const built = session.buildAll();
    expect(built.written).toEqual(["out/shared.lua", "out/shared.ts.script"]);
    expectOnDisk([...built.written, ...built.written.map((rel) => `${rel}.map`)]);
    const moduleBytes = readModuleAndMap();

    writeIn(cwd, "vendor/shared.ts", SHARED_GUI_SCRIPT);
    const rebuilt = session.applyEvents(["vendor/shared.ts"], []);

    expect(rebuilt.written).toEqual(["out/shared.ts.gui_script"]);
    expectOnDisk(rebuilt.written);
    expect(readModuleAndMap()).toEqual(moduleBytes);
    expectGone(["out/shared.ts.script", "out/shared.ts.script.map"]);
  });

  test("removing one root's source leaves the other root's module untouched", () => {
    scaffoldVendorScript();

    const session = createBuildSession({ cwd });
    session.buildAll();
    const moduleBytes = readModuleAndMap();

    rmSync(path.join(cwd, "vendor/shared.ts"));
    const rebuilt = session.applyEvents([], ["vendor/shared.ts"]);

    expect(rebuilt.written).toEqual([]);
    expect(readModuleAndMap()).toEqual(moduleBytes);
    expectGone(["out/shared.ts.script", "out/shared.ts.script.map"]);
  });

  test("a source moved to the other root keeps its unchanged module and repoints its map", () => {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "vendor/shared.ts", "export const VALUE = 2;\n");

    const session = createBuildSession({ cwd });
    expect(session.buildAll().written).toEqual(["out/shared.lua"]);
    const luaBytes = readFileSync(path.join(cwd, "out/shared.lua"), "utf8");
    const luaMtime = pinMtime(cwd, "out/shared.lua");

    rmSync(path.join(cwd, "vendor/shared.ts"));
    writeIn(cwd, "src/shared.ts", "export const VALUE = 2;\n");

    expect(session.applyEvents(["src/shared.ts"], ["vendor/shared.ts"]).written).toEqual([]);
    expect(readFileSync(path.join(cwd, "out/shared.lua"), "utf8")).toBe(luaBytes);
    expect(statSync(path.join(cwd, "out/shared.lua")).mtimeMs).toBe(luaMtime);
    expect(mappedSource("out/shared.lua")).toBe(path.join(cwd, "src/shared.ts"));
  });

  test("a rebuild that stops before writing keeps a moved module, and the next one prunes the removed root's outputs", () => {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "vendor/shared.ts", "export const VALUE = 2;\n");
    writeIn(cwd, "vendor/gone.ts", "export const GONE = 1;\n");

    const session = createBuildSession({ cwd });
    expect(session.buildAll().written).toEqual(["out/gone.lua", "out/shared.lua"]);
    const luaMtime = pinMtime(cwd, "out/shared.lua");

    rmSync(path.join(cwd, "vendor/shared.ts"));
    rmSync(path.join(cwd, "vendor/gone.ts"));
    writeIn(cwd, "src/shared.ts", "export const VALUE = 2;\n");
    writeIn(cwd, "src/dup.ts", "export const A = 1;\n");
    writeIn(cwd, "vendor/dup.ts", "export const B = 1;\n");

    expect(
      failedFiles(() =>
        session.applyEvents(
          ["src/shared.ts", "src/dup.ts", "vendor/dup.ts"],
          ["vendor/shared.ts", "vendor/gone.ts"],
        ),
      ),
    ).toEqual(["vendor/dup.ts"]);
    expectOnDisk(["out/gone.lua", "out/gone.lua.map", "out/shared.lua", "out/shared.lua.map"]);
    expect(statSync(path.join(cwd, "out/shared.lua")).mtimeMs).toBe(luaMtime);
    expect(mappedSource("out/shared.lua")).toBe(path.join(cwd, "vendor/shared.ts"));

    rmSync(path.join(cwd, "vendor/dup.ts"));
    expect(session.applyEvents([], ["vendor/dup.ts"]).written).toEqual(["out/dup.lua"]);
    expectGone(["out/gone.lua", "out/gone.lua.map"]);
    expect(statSync(path.join(cwd, "out/shared.lua")).mtimeMs).toBe(luaMtime);
    expect(mappedSource("out/shared.lua")).toBe(path.join(cwd, "src/shared.ts"));
  });

  // `src/dup.ts` and `vendor/dup.ts` both plan `out/dup.lua`, so the batch that
  // adds them stops before writing and the removals in it wait for a later pass.
  function addCollidingModules(): void {
    writeIn(cwd, "src/dup.ts", "export const A = 1;\n");
    writeIn(cwd, "vendor/dup.ts", "export const B = 1;\n");
  }

  test("a retried removal keeps a hand-written replacement and prunes the generated files the removed sources left", () => {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "vendor/gone.ts", "export const GONE = 1;\n");
    writeIn(cwd, "vendor/stale.ts", "export const STALE = 1;\n");

    const session = createBuildSession({ cwd });
    expect(session.buildAll().written).toEqual(["out/gone.lua", "out/stale.lua"]);

    rmSync(path.join(cwd, "vendor/gone.ts"));
    rmSync(path.join(cwd, "vendor/stale.ts"));
    addCollidingModules();
    expect(
      failedFiles(() =>
        session.applyEvents(["src/dup.ts", "vendor/dup.ts"], ["vendor/gone.ts", "vendor/stale.ts"]),
      ),
    ).toEqual(["vendor/dup.ts"]);
    expectOnDisk(["out/gone.lua", "out/gone.lua.map", "out/stale.lua", "out/stale.lua.map"]);

    const handWritten = "return { hand = true }\n";
    writeIn(cwd, "out/gone.lua", handWritten);
    rmSync(path.join(cwd, "vendor/dup.ts"));
    expect(session.applyEvents([], ["vendor/dup.ts"]).written).toEqual(["out/dup.lua"]);
    expect(readFileSync(path.join(cwd, "out/gone.lua"), "utf8")).toBe(handWritten);
    expectGone(["out/gone.lua.map", "out/stale.lua", "out/stale.lua.map"]);
  });

  test("a retried removal keeps a hand-written replacement while a same-named script in the other root prunes its alternatives", () => {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "vendor/gone.ts", "export const GONE = 1;\n");

    const session = createBuildSession({ cwd });
    expect(session.buildAll().written).toEqual(["out/gone.lua"]);

    rmSync(path.join(cwd, "vendor/gone.ts"));
    addCollidingModules();
    expect(
      failedFiles(() => session.applyEvents(["src/dup.ts", "vendor/dup.ts"], ["vendor/gone.ts"])),
    ).toEqual(["vendor/dup.ts"]);
    expectOnDisk(["out/gone.lua", "out/gone.lua.map"]);

    const handWritten = "return { hand = true }\n";
    writeIn(cwd, "out/gone.lua", handWritten);
    rmSync(path.join(cwd, "vendor/dup.ts"));
    writeIn(cwd, "src/gone.ts", SHARED_SCRIPT);
    expect(session.applyEvents(["src/gone.ts"], ["vendor/dup.ts"]).written).toEqual([
      "out/dup.lua",
      "out/gone.ts.script",
    ]);
    expect(readFileSync(path.join(cwd, "out/gone.lua"), "utf8")).toBe(handWritten);
    expectGone(["out/gone.lua.map"]);
  });

  test("a retried removal keeps a hand-written replacement of a removed exporting script's companion", () => {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "vendor/gone.ts", EXPORTING_SCRIPT);

    const session = createBuildSession({ cwd });
    expect(session.buildAll().written).toEqual(["out/gone.lua", "out/gone.ts.script"]);

    rmSync(path.join(cwd, "vendor/gone.ts"));
    addCollidingModules();
    expect(
      failedFiles(() => session.applyEvents(["src/dup.ts", "vendor/dup.ts"], ["vendor/gone.ts"])),
    ).toEqual(["vendor/dup.ts"]);
    expectOnDisk(["out/gone.lua", "out/gone.ts.script", "out/gone.ts.script.map"]);

    const handWritten = "return { hand = true }\n";
    writeIn(cwd, "out/gone.lua", handWritten);
    rmSync(path.join(cwd, "vendor/dup.ts"));
    expect(session.applyEvents([], ["vendor/dup.ts"]).written).toEqual(["out/dup.lua"]);
    expect(readFileSync(path.join(cwd, "out/gone.lua"), "utf8")).toBe(handWritten);
    expectGone(["out/gone.ts.script", "out/gone.ts.script.map"]);
  });

  test("a removed source that returns failing keeps its last module and map while the other root writes its script", () => {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "vendor/shared.ts", "export const VALUE = 2;\n");

    const session = createBuildSession({ cwd });
    expect(session.buildAll().written).toEqual(["out/shared.lua"]);
    const moduleBytes = readModuleAndMap();

    rmSync(path.join(cwd, "vendor/shared.ts"));
    addCollidingModules();
    expect(
      failedFiles(() => session.applyEvents(["src/dup.ts", "vendor/dup.ts"], ["vendor/shared.ts"])),
    ).toEqual(["vendor/dup.ts"]);

    writeIn(cwd, "vendor/shared.ts", FAILING_GUI_SCRIPT);
    writeIn(cwd, "src/shared.ts", SHARED_SCRIPT);
    rmSync(path.join(cwd, "vendor/dup.ts"));
    expect(
      failedFiles(() =>
        session.applyEvents(["vendor/shared.ts", "src/shared.ts"], ["vendor/dup.ts"]),
      ),
    ).toEqual(["vendor/shared.ts"]);
    expect(readModuleAndMap()).toEqual(moduleBytes);
    expectOnDisk(["out/shared.ts.script", "out/dup.lua"]);

    writeIn(cwd, "vendor/shared.ts", SHARED_GUI_SCRIPT);
    expect(session.applyEvents(["vendor/shared.ts"], []).written).toEqual([
      "out/shared.ts.gui_script",
    ]);
    expectGone(["out/shared.lua", "out/shared.lua.map"]);
  });

  test("a kind switch beside a failing root keeps the failing root's module", () => {
    scaffoldVendorScript();

    const session = createBuildSession({ cwd });
    session.buildAll();
    const moduleBytes = readModuleAndMap();

    writeIn(cwd, "src/shared.ts", 'export const VALUE: number = "two";\n');
    writeIn(cwd, "vendor/shared.ts", SHARED_GUI_SCRIPT);

    expect(
      failedFiles(() => session.applyEvents(["src/shared.ts", "vendor/shared.ts"], [])),
    ).toEqual(["src/shared.ts"]);
    expect(readModuleAndMap()).toEqual(moduleBytes);
    expectOnDisk(["out/shared.ts.gui_script"]);
    expectGone(["out/shared.ts.script"]);
  });

  const RENDER_SCRIPT =
    'import { defineRenderScript } from "@defold-typescript/types";\nexport default defineRenderScript({});\n';

  test("buildAll keeps a failing root's last module while the other root's old script goes", () => {
    scaffoldVendorScript();
    createBuildSession({ cwd }).buildAll();
    const moduleBytes = readModuleAndMap();

    writeIn(cwd, "src/shared.ts", FAILING_GUI_SCRIPT);
    writeIn(cwd, "vendor/shared.ts", RENDER_SCRIPT);
    const session = createBuildSession({ cwd });

    expect(failedFiles(() => session.buildAll())).toEqual(["src/shared.ts"]);
    expect(readModuleAndMap()).toEqual(moduleBytes);
    expectGone(["out/shared.ts.script", "out/shared.ts.script.map"]);
    expectOnDisk(["out/shared.ts.render_script"]);
  });

  test("buildAll keeps a failing root's module and drops the other root's old output at its planned path", () => {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "src/shared.ts", "export const VALUE = 2;\n");
    writeIn(cwd, "vendor/shared.ts", SHARED_GUI_SCRIPT);
    expect(createBuildSession({ cwd }).buildAll().written).toEqual([
      "out/shared.lua",
      "out/shared.ts.gui_script",
    ]);
    const moduleBytes = readModuleAndMap();

    writeIn(cwd, "src/shared.ts", FAILING_GUI_SCRIPT);
    writeIn(cwd, "vendor/shared.ts", RENDER_SCRIPT);
    const session = createBuildSession({ cwd });

    expect(failedFiles(() => session.buildAll())).toEqual(["src/shared.ts"]);
    expect(readModuleAndMap()).toEqual(moduleBytes);
    expectGone(["out/shared.ts.gui_script", "out/shared.ts.gui_script.map"]);
    expectOnDisk(["out/shared.ts.render_script"]);
  });

  describe.skipIf(!TMP_FOLDS_CASE)("on a disk that ignores letter case", () => {
    test("buildAll keeps a module whose path another root's alternative spells in lower case", () => {
      writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
      writeIn(cwd, "src/Shared.ts", "export const VALUE = 2;\n");
      writeIn(cwd, "vendor/shared.ts", SHARED_SCRIPT);
      const outputsAndMaps = [
        "out/Shared.lua",
        "out/Shared.lua.map",
        "out/shared.ts.script",
        "out/shared.ts.script.map",
      ];

      const built = createBuildSession({ cwd }).buildAll();
      expect(built.written).toEqual(["out/Shared.lua", "out/shared.ts.script"]);
      expectOnDisk(outputsAndMaps);
      const bytes = outputsAndMaps.map((rel) => readFileSync(path.join(cwd, rel), "utf8"));
      const mtimes = outputsAndMaps.map((rel) => pinMtime(cwd, rel));

      expect(createBuildSession({ cwd }).buildAll().written).toEqual([]);
      expect(outputsAndMaps.map((rel) => readFileSync(path.join(cwd, rel), "utf8"))).toEqual(bytes);
      expect(outputsAndMaps.map((rel) => statSync(path.join(cwd, rel)).mtimeMs)).toEqual(mtimes);
    });

    test("a removed root's module goes after it took over a failing root's module under another spelling", () => {
      writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
      writeIn(cwd, "src/Shared.ts", "export const VALUE = 2;\n");

      const session = createBuildSession({ cwd });
      expect(session.buildAll().written).toEqual(["out/Shared.lua"]);

      writeIn(cwd, "src/Shared.ts", FAILING_GUI_SCRIPT);
      writeIn(cwd, "vendor/shared.ts", "export const VALUE = 3;\n");
      expect(
        failedFiles(() => session.applyEvents(["src/Shared.ts", "vendor/shared.ts"], [])),
      ).toEqual(["src/Shared.ts"]);

      rmSync(path.join(cwd, "vendor/shared.ts"));
      expect(failedFiles(() => session.applyEvents([], ["vendor/shared.ts"]))).toEqual([
        "src/Shared.ts",
      ]);
      expectGone(["out/Shared.lua", "out/Shared.lua.map"]);
    });
  });

  test("a failed kind switch keeps its last module while a removed root's script goes", () => {
    scaffoldVendorScript();

    const session = createBuildSession({ cwd });
    session.buildAll();
    const moduleBytes = readModuleAndMap();

    writeIn(cwd, "src/shared.ts", FAILING_GUI_SCRIPT);
    rmSync(path.join(cwd, "vendor/shared.ts"));

    expect(failedFiles(() => session.applyEvents(["src/shared.ts"], ["vendor/shared.ts"]))).toEqual(
      ["src/shared.ts"],
    );
    expect(readModuleAndMap()).toEqual(moduleBytes);
    expectGone([
      "out/shared.ts.script",
      "out/shared.ts.script.map",
      "out/shared.ts.gui_script",
      "out/shared.ts.gui_script.map",
    ]);

    writeIn(cwd, "src/shared.ts", SHARED_GUI_SCRIPT);
    expect(session.applyEvents(["src/shared.ts"], []).written).toEqual([
      "out/shared.ts.gui_script",
    ]);
    expectGone(["out/shared.lua", "out/shared.lua.map"]);
  });

  test("a removed root's module goes after it took over a failing root's companion", () => {
    writeIn(cwd, "tsconfig.json", SHARED_TSCONFIG);
    writeIn(cwd, "src/shared.ts", EXPORTING_SCRIPT);

    const session = createBuildSession({ cwd });
    expect(session.buildAll().written).toEqual(["out/shared.lua", "out/shared.ts.script"]);
    const scriptAndMap = ["out/shared.ts.script", "out/shared.ts.script.map"];
    const scriptBytes = scriptAndMap.map((rel) => readFileSync(path.join(cwd, rel), "utf8"));

    writeIn(cwd, "src/shared.ts", FAILING_GUI_SCRIPT);
    writeIn(cwd, "vendor/shared.ts", "export const VALUE = 3;\n");
    expect(
      failedFiles(() => session.applyEvents(["src/shared.ts", "vendor/shared.ts"], [])),
    ).toEqual(["src/shared.ts"]);
    expectOnDisk(["out/shared.lua", "out/shared.lua.map"]);

    rmSync(path.join(cwd, "vendor/shared.ts"));
    expect(failedFiles(() => session.applyEvents([], ["vendor/shared.ts"]))).toEqual([
      "src/shared.ts",
    ]);
    expectGone(["out/shared.lua", "out/shared.lua.map"]);
    expect(scriptAndMap.map((rel) => readFileSync(path.join(cwd, rel), "utf8"))).toEqual(
      scriptBytes,
    );
  });

  test("a valid rebuild still writes and reports only the changed source's outputs", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/door.ts", EXPORTING_SCRIPT);
    writeIn(cwd, "src/util.ts", UTIL);

    const session = createBuildSession({ cwd });
    session.buildAll();

    const utilLua = readFileSync(path.join(cwd, "src/util.lua"), "utf8");
    const utilMtime = statSync(path.join(cwd, "src/util.lua")).mtimeMs;
    const doorScript = readFileSync(path.join(cwd, "src/door.ts.script"), "utf8");

    writeIn(cwd, "src/door.ts", EXPORTING_SCRIPT.replace("= 3;", "= 7;"));
    const rebuilt = session.applyEvents(["src/door.ts"], []);

    // The rebuild claims and writes over the whole program, but an output whose
    // bytes did not change is left alone: `src/util.lua` is not rewritten and
    // stays out of `written`. The new value lands in the companion; the script
    // that requires it is re-emitted byte for byte, so it is not listed either.
    expect(rebuilt.written).toEqual(["src/door.lua"]);
    expect(readFileSync(path.join(cwd, "src/door.ts.script"), "utf8")).toBe(doorScript);
    expect(readFileSync(path.join(cwd, "src/util.lua"), "utf8")).toBe(utilLua);
    expect(statSync(path.join(cwd, "src/util.lua")).mtimeMs).toBe(utilMtime);
  });
});

describe("createBuildSession — a rebuild writes every changed emit", () => {
  const SPEED = "export const enum Speed { Slow = 1, Fast = 2 }\n";
  const SPEED_FAST_5 = "export const enum Speed { Slow = 1, Fast = 5 }\n";
  const SPEED_NO_FAST = "export const enum Speed { Slow = 1 }\n";
  const RUNNER = 'import { Speed } from "./speed";\nexport const pace = Speed.Fast;\n';
  const UNRELATED = "export const other = 1;\n";

  function scaffold(root: string, speed: string): void {
    writeIn(root, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(root, "src/speed.ts", speed);
    writeIn(root, "src/runner.ts", RUNNER);
    writeIn(root, "src/other.ts", UNRELATED);
  }

  function referenceRunnerLua(speed: string): string {
    scaffold(other, speed);
    runBuild({ cwd: other });
    return readFileSync(path.join(other, "src/runner.lua"), "utf8");
  }

  test("a rebuild writes an unsaved importer whose inlined enum value changed", () => {
    scaffold(cwd, SPEED);
    const expected = referenceRunnerLua(SPEED_FAST_5);
    const session = createBuildSession({ cwd });
    session.buildAll();
    expect(readFileSync(path.join(cwd, "src/runner.lua"), "utf8")).not.toBe(expected);
    const unrelatedLua = readFileSync(path.join(cwd, "src/other.lua"), "utf8");
    const unrelatedMtime = pinMtime(cwd, "src/other.lua");

    writeIn(cwd, "src/speed.ts", SPEED_FAST_5);
    const rebuilt = session.applyEvents(["src/speed.ts"], []);

    expect(readFileSync(path.join(cwd, "src/runner.lua"), "utf8")).toBe(expected);
    expect(rebuilt.written).toContain("src/runner.lua");
    expect(rebuilt.written).not.toContain("src/other.lua");
    expect(readFileSync(path.join(cwd, "src/other.lua"), "utf8")).toBe(unrelatedLua);
    expect(statSync(path.join(cwd, "src/other.lua")).mtimeMs).toBe(unrelatedMtime);
  });

  test("a rebuild writes an importer that failed and now passes with a new value", () => {
    scaffold(cwd, SPEED);
    const expected = referenceRunnerLua(SPEED_FAST_5);
    const session = createBuildSession({ cwd });
    session.buildAll();
    const unrelatedLua = readFileSync(path.join(cwd, "src/other.lua"), "utf8");
    const unrelatedMtime = pinMtime(cwd, "src/other.lua");

    writeIn(cwd, "src/speed.ts", SPEED_NO_FAST);
    expect(failedFiles(() => session.applyEvents(["src/speed.ts"], []))).toEqual(["src/runner.ts"]);

    writeIn(cwd, "src/speed.ts", SPEED_FAST_5);
    session.applyEvents(["src/speed.ts"], []);

    expect(readFileSync(path.join(cwd, "src/runner.lua"), "utf8")).toBe(expected);
    expect(readFileSync(path.join(cwd, "src/other.lua"), "utf8")).toBe(unrelatedLua);
    expect(statSync(path.join(cwd, "src/other.lua")).mtimeMs).toBe(unrelatedMtime);
  });

  test("a source that became a script while failing loses its module output once it passes unsaved", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/gate.ts", "export const gate = 1;\n");
    writeIn(cwd, "src/value.ts", "export const other = 1;\n");
    const session = createBuildSession({ cwd });
    session.buildAll();
    expect(existsSync(path.join(cwd, "src/gate.lua"))).toBe(true);

    writeIn(
      cwd,
      "src/gate.ts",
      'import { defineScript } from "@defold-typescript/types";\nimport { value } from "./value";\nexport default defineScript({ init() { print(value); } });\n',
    );
    expect(failedFiles(() => session.applyEvents(["src/gate.ts"], []))).toEqual(["src/gate.ts"]);

    writeIn(cwd, "src/value.ts", "export const value = 1;\n");
    session.applyEvents(["src/value.ts"], []);

    expect(existsSync(path.join(cwd, "src/gate.ts.script"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/gate.lua"))).toBe(false);
  });
});

describe("BuildSession.isOwnOutput", () => {
  const ROOT_TSCONFIG = JSON.stringify(
    {
      compilerOptions: { target: "ES2022", module: "ESNext", strict: true },
      include: ["main/**/*.ts", "lib/**/*.ts"],
    },
    null,
    2,
  );

  test("emitted Lua and maps are the session's, authored Lua and resources are not", () => {
    writeIn(cwd, "tsconfig.json", ROOT_TSCONFIG);
    writeIn(cwd, "main/hero.ts", MAIN_NO_IMPORT);
    writeIn(cwd, "lib/util.ts", UTIL);
    writeIn(cwd, "lib/other.lua", "return {}\n");
    writeIn(cwd, "main/main.collection", 'name: "main"\n');
    const session = createBuildSession({ cwd });
    session.buildAll();

    expect(session.isOwnOutput("main/hero.ts.script")).toBe(true);
    expect(session.isOwnOutput("main/hero.ts.script.map")).toBe(true);
    expect(session.isOwnOutput("lib/util.lua")).toBe(true);
    expect(session.isOwnOutput("lib/defold_typescript/lualib_bundle.lua")).toBe(true);
    expect(session.isOwnOutput("lib/other.lua")).toBe(false);
    expect(session.isOwnOutput("main/main.collection")).toBe(false);
  });

  test("a removed source's pruned outputs still read as the session's", () => {
    writeIn(cwd, "tsconfig.json", ROOT_TSCONFIG);
    writeIn(cwd, "main/hero.ts", MAIN_NO_IMPORT);
    writeIn(cwd, "lib/util.ts", UTIL);
    const session = createBuildSession({ cwd });
    session.buildAll();

    rmSync(path.join(cwd, "lib/util.ts"));
    session.applyEvents([], ["lib/util.ts"]);

    expect(session.isOwnOutput("lib/util.lua")).toBe(true);
    expect(session.isOwnOutput("lib/util.lua.map")).toBe(true);
  });

  test("the outDir relocates what reads as the session's", () => {
    writeIn(
      cwd,
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir: "out/lua" },
        include: ["src/**/*.ts"],
      }),
    );
    writeIn(cwd, "src/util.ts", UTIL);
    const session = createBuildSession({ cwd });
    session.buildAll();

    expect(session.isOwnOutput(computeOutputRel("src/util.ts", OUTDIR_CONFIG, "module"))).toBe(
      true,
    );
    expect(session.isOwnOutput(lualibBundleRel(OUTDIR_CONFIG))).toBe(true);
    expect(session.isOwnOutput(`${timersModuleRel(OUTDIR_CONFIG)}.map`)).toBe(true);
    expect(session.isOwnOutput("src/util.lua")).toBe(false);
  });

  const RUNTIME_SCRIPT = [
    'import { defineScript } from "@defold-typescript/types";',
    'import { defineMachine } from "@defold-typescript/types/hsm";',
    'import { sequence } from "@defold-typescript/types/hsm/async";',
    'import { messageEvents } from "@defold-typescript/types/hsm/defold";',
    'import { setTimeout } from "@defold-typescript/types/timers";',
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
    "    setTimeout(() => print(Object.keys({ a: 1 }).length), 250);",
    "  },",
    "  on_message(_self, message_id, message, sender) {",
    "    events.toEvent(message_id, message, sender);",
    "  },",
    "});",
    "",
  ].join("\n");

  test("the runtime folder under lib/ is the session's, while authored and stale Lua beside it is not", () => {
    writeIn(
      cwd,
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { strict: true },
        include: ["src/**/*.ts", "lib/**/*.ts"],
      }),
    );
    writeIn(cwd, "src/door.ts", RUNTIME_SCRIPT);
    writeIn(cwd, "lib/util.lua", "return {}\n");
    writeIn(cwd, "lib/stale.lua", `return {}\n${GENERATED_BANNER}\n`);
    const session = createBuildSession({ cwd });

    const result = session.buildAll();

    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("stale output lib/stale.lua ");
    const runtimeRels = builtinRuntimeRels(readBuildConfig(cwd));
    expect(runtimeRels.length).toBeGreaterThan(2);
    for (const rel of runtimeRels) {
      expect(rel.startsWith("lib/defold_typescript/")).toBe(true);
      expect(session.isOwnOutput(rel)).toBe(true);
    }
    expect(session.isOwnOutput("lib/util.lua")).toBe(false);
  });

  test("runtime-dir moves what reads as the session's runtime", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(
      cwd,
      "package.json",
      JSON.stringify({ "defold-typescript": { "runtime-dir": "vendor/rt" } }),
    );
    writeIn(cwd, "src/door.ts", RUNTIME_SCRIPT);
    const session = createBuildSession({ cwd });
    session.buildAll();

    expect(session.isOwnOutput("vendor/rt/timers.lua")).toBe(true);
    expect(session.isOwnOutput("lib/defold_typescript/timers.lua")).toBe(false);
  });

  test("buildAll removes the runtime files an earlier build wrote at the output root", () => {
    writeIn(cwd, "tsconfig.json", DEFAULT_TSCONFIG);
    writeIn(cwd, "src/door.ts", RUNTIME_SCRIPT);
    writeIn(cwd, "lualib_bundle.lua", `return {}\n${GENERATED_BANNER}\n`);
    writeIn(cwd, "defold_typescript_timers.lua", `return {}\n${GENERATED_BANNER}\n`);
    writeIn(cwd, "defold_typescript_hsm/index.lua", `return {}\n${GENERATED_BANNER}\n`);

    createBuildSession({ cwd }).buildAll();

    expect(existsSync(path.join(cwd, "lualib_bundle.lua"))).toBe(false);
    expect(existsSync(path.join(cwd, "defold_typescript_timers.lua"))).toBe(false);
    expect(existsSync(path.join(cwd, "defold_typescript_hsm"))).toBe(false);
    expect(existsSync(path.join(cwd, "lib/defold_typescript/hsm/index.lua"))).toBe(true);
  });
});

describe("createBuildSession with symlinked source folders", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), "defold-typescript-session-linked-")),
    );
    mkdirSync(path.join(tmp, "repo", ".git"), { recursive: true });
    writeIn(tmp, "repo/factory-core/src/save.ts", "export const saved = 1;\n");
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  function linkedProject(compilerOptions: Record<string, string>): string {
    const proj = path.join(tmp, "repo", "game");
    writeIn(
      proj,
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { target: "ES2022", module: "ESNext", strict: true, ...compilerOptions },
        include: ["src/**/*.ts"],
      }),
    );
    writeIn(proj, "src/main.ts", 'import { saved } from "./core/save";\nexport const s = saved;\n');
    linkDir("../../factory-core/src", path.join(proj, "src", "core"));
    return proj;
  }

  test("buildAll compiles a linked folder under outDir at its link path", () => {
    const proj = linkedProject({ outDir: "out" });
    const result = createBuildSession({ cwd: proj }).buildAll();
    expect(result.written).toContain("out/core/save.lua");
    expect(readFileSync(path.join(proj, "out", "main.lua"), "utf8")).toContain(
      'require("out.core.save")',
    );
  });

  test("buildAll without outDir refuses a linked source, naming the link and outDir", () => {
    const proj = linkedProject({});
    const build = () => createBuildSession({ cwd: proj }).buildAll();
    expect(build).toThrow(BuildFailureError);
    expect(build).toThrow(
      `src/core is a symbolic link to ${readlinkSync(path.join(proj, "src", "core"))}; output cannot be written next to its sources.`,
    );
    expect(existsSync(path.join(tmp, "repo", "factory-core", "src", "save.lua"))).toBe(false);
  });
});
