import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DEFAULT_INCLUDE } from "@defold-typescript/transpiler";
import { SCRIPT_HOOK_NAMES } from "@defold-typescript/types";
import * as ts from "typescript";
import { runBuild } from "./build";
import { GENERATED_BANNER } from "./build-output";
import {
  DEBUG_LAUNCHER_REL,
  DEBUG_LAUNCHER_SOURCE,
  debugLaunchConfig,
  debugLauncherChecksum,
} from "./debug-launcher";
import { CURRENT_STABLE_DEFOLD_VERSION } from "./defold-version";
import {
  authoredLuaUnder,
  BIOME_JSON_CONTENT,
  BIOME_SCHEMA,
  BIOME_VERSION,
  BUN_TYPES_VERSION,
  biomeIncludesFromInclude,
  LUA_TYPES_SPEC,
  resolveStarterTarget,
  runInit,
  SCAFFOLD_DEV_DEPS,
  sourceRootsFromInclude,
  TYPESCRIPT_SPEC,
  VSCODE_SNIPPETS_CONTENT,
} from "./init";
import {
  AGENTS_BLOCK_END,
  AGENTS_BLOCK_START,
  renderAgentsBlock,
  renderClaudeBlock,
} from "./init-agents";
import { parseJsoncObject } from "./jsonc-file";
import { toPosixSeparators } from "./materialize";
import { MISE_TASKS_TOML } from "./mise-scaffold";
import { SCENE_ADDRESSES_DECLARATION } from "./scene-types-command";
import { reconcileManagedList } from "./vscode-json";

// biome-ignore lint/suspicious/noTemplateCurlyInString: TypeScript's own config placeholder, written literally
const CONFIG_DIR = "${configDir}";

const CLI_VERSION = (
  JSON.parse(readFileSync(path.join(import.meta.dir, "..", "package.json"), "utf8")) as {
    version: string;
  }
).version;
const TYPES_SPEC = `^${CLI_VERSION}`;
const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..");
const DEFOLD_ARTIFACT_IGNORE_LINES = [
  "/build",
  "/.internal",
  "/.editor_settings",
  "builtins/",
  ".DS_Store",
  "Thumbs.db",
];
const RUNTIME_FOLDER_IGNORE_LINES = ["/lib/defold_typescript/"];
const PRE_DEFOLD_ARTIFACT_GITIGNORE = [
  "node_modules",
  ".vscode/dmengine*",
  "src/**/*.ts.script",
  "src/**/*.ts.script.map",
  "src/**/*.ts.gui_script",
  "src/**/*.ts.gui_script.map",
  "src/**/*.ts.render_script",
  "src/**/*.ts.render_script.map",
  "src/**/*.lua",
  "src/**/*.lua.map",
].join("\n");

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-init-"));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

function touch(rel: string, contents = ""): void {
  writeFileSync(path.join(cwd, rel), contents);
}

describe("runInit (add-TS mode)", () => {
  test("writes src/main.ts, tsconfig.json, and package.json when game.project exists", () => {
    touch("game.project", "[project]\ntitle = test\n");

    const result = runInit({ cwd });

    expect(result.written.sort()).toEqual(
      [
        "AGENTS.md",
        "CLAUDE.md",
        ".gitignore",
        ".gitattributes",
        ".defignore",
        ".vscode/defold-typescript.code-snippets",
        ".vscode/extensions.json",
        ".vscode/settings.json",
        ".vscode/tasks.json",
        "biome.json",
        "mise.toml",
        "package.json",
        "src/main.ts",
        "src/test/env.d.ts",
        "src/test/tsconfig.json",
        "tsconfig.json",
      ].sort(),
    );
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(true);
    expect(existsSync(path.join(cwd, "tsconfig.json"))).toBe(true);
    expect(existsSync(path.join(cwd, "package.json"))).toBe(true);
    expect(existsSync(path.join(cwd, ".gitignore"))).toBe(true);
  });

  // The old "throws and writes nothing when game.project is missing" case
  // is superseded by new-project mode below; an empty tempdir now succeeds.

  test("refuses on existing tsconfig.json and writes nothing else", () => {
    touch("game.project", "[project]\n");
    touch("tsconfig.json", "{}\n");

    expect(() => runInit({ cwd })).toThrow(/tsconfig\.json/);
    expect(() => runInit({ cwd })).toThrow(/defold-typescript init/);
    expect(() => runInit({ cwd })).toThrow(/--force/);
    expect(() => runInit({ cwd })).not.toThrow(/not yet implemented/);

    expect(existsSync(path.join(cwd, "src"))).toBe(false);
    expect(existsSync(path.join(cwd, "package.json"))).toBe(false);
  });

  test("force overwrites a conflicting tsconfig.json with the scaffold config", () => {
    touch("game.project", "[project]\n");
    touch("tsconfig.json", "{}\n");

    const result = runInit({ cwd, force: true });

    expect(result.written.sort()).toEqual(
      [
        "AGENTS.md",
        "CLAUDE.md",
        ".gitignore",
        ".gitattributes",
        ".defignore",
        ".vscode/defold-typescript.code-snippets",
        ".vscode/extensions.json",
        ".vscode/settings.json",
        ".vscode/tasks.json",
        "biome.json",
        "mise.toml",
        "package.json",
        "src/main.ts",
        "src/test/env.d.ts",
        "src/test/tsconfig.json",
        "tsconfig.json",
      ].sort(),
    );
    const tsconfig = JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8"));
    expect(tsconfig.compilerOptions.types).toContain("@defold-typescript/types");
  });

  test("preserves a pre-existing user src/main.ts on plain init", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    const sentinel = "// user code\n";
    writeFileSync(path.join(cwd, "src", "main.ts"), sentinel);

    const result = runInit({ cwd });

    expect(readFileSync(path.join(cwd, "src", "main.ts"), "utf8")).toBe(sentinel);
    expect(result.written).not.toContain("src/main.ts");
  });

  test("preserves a user-edited src/main.ts under --force while still refreshing managed config", () => {
    touch("game.project", "[project]\n");
    runInit({ cwd });

    const sentinel = "// user code\n";
    writeFileSync(path.join(cwd, "src", "main.ts"), sentinel);
    writeFileSync(path.join(cwd, "tsconfig.json"), "{}\n");

    const result = runInit({ cwd, force: true });

    expect(readFileSync(path.join(cwd, "src", "main.ts"), "utf8")).toBe(sentinel);
    expect(result.written).not.toContain("src/main.ts");
    const tsconfig = JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8"));
    expect(tsconfig.compilerOptions.types).toContain("@defold-typescript/types");
  });

  test("proceeds past a stray defold-typescript.config.* and leaves it untouched", () => {
    touch("game.project", "[project]\n");
    const sentinel = "// stray config\n";
    touch("defold-typescript.config.ts", sentinel);

    const result = runInit({ cwd });

    expect(result.written).toContain("tsconfig.json");
    expect(readFileSync(path.join(cwd, "defold-typescript.config.ts"), "utf8")).toBe(sentinel);
  });

  test("merges devDependencies into an existing package.json without touching other keys", () => {
    touch("game.project", "[project]\n");
    const original = {
      name: "user-project",
      version: "1.2.3",
      scripts: { test: "echo hi" },
      devDependencies: { "some-other-dep": "^1.0.0" },
      keywords: ["defold"],
    };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });

    const merged = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(merged.name).toBe("user-project");
    expect(merged.version).toBe("1.2.3");
    expect(merged.scripts).toEqual({ test: "echo hi" });
    expect(merged.keywords).toEqual(["defold"]);
    expect(merged.devDependencies).toEqual({
      "some-other-dep": "^1.0.0",
      "@defold-typescript/types": TYPES_SPEC,
      "@defold-typescript/cli": TYPES_SPEC,
      "@defold-typescript/tstl-plugin": TYPES_SPEC,
      "@defold-typescript/docs": TYPES_SPEC,
      "@biomejs/biome": BIOME_VERSION,
      "bun-types": BUN_TYPES_VERSION,
      "lua-types": LUA_TYPES_SPEC,
      typescript: TYPESCRIPT_SPEC,
    });
  });

  test("pins @defold-typescript/types and the CLI to the published version and omits the transpiler", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg.devDependencies["@defold-typescript/types"]).toBe(TYPES_SPEC);
    expect(pkg.devDependencies["@defold-typescript/types"]).not.toBe("workspace:*");
    expect(pkg.devDependencies["@defold-typescript/cli"]).toBe(TYPES_SPEC);
    expect(pkg.devDependencies["@defold-typescript/cli"]).not.toBe("workspace:*");
    expect(pkg.devDependencies["@defold-typescript/transpiler"]).toBeUndefined();
  });

  test("scaffold's bun-types pin is exact and stays in lockstep with the repo's own", () => {
    const rootPkg = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
      devDependencies: Record<string, string>;
    };
    expect(SCAFFOLD_DEV_DEPS["bun-types"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(SCAFFOLD_DEV_DEPS["bun-types"]).toBe(rootPkg.devDependencies["bun-types"]);
    expect(SCAFFOLD_DEV_DEPS).not.toHaveProperty("@types/bun");
  });

  test("init and --force keep a project's own bun-types and @types/bun entries", () => {
    touch("game.project", "[project]\n");
    const original = {
      name: "user-project",
      version: "1.2.3",
      devDependencies: { "bun-types": "1.3.0", "@types/bun": "latest" },
    };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });
    const plain = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(plain.devDependencies["bun-types"]).toBe("1.3.0");
    expect(plain.devDependencies["@types/bun"]).toBe("latest");

    runInit({ cwd, force: true });
    const forced = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(forced.devDependencies["bun-types"]).toBe("1.3.0");
    expect(forced.devDependencies["@types/bun"]).toBe("latest");
  });

  test("scaffold declares lua-types so the editor's `types` entrypoint surfaces the Lua stdlib globals", () => {
    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    const spec = pkg.devDependencies["lua-types"];
    expect(typeof spec).toBe("string");
    expect(spec.length).toBeGreaterThan(0);
  });

  test("scaffold's lua-types pin stays in lockstep with @defold-typescript/types", () => {
    const typesPkg = JSON.parse(
      readFileSync(path.join(REPO_ROOT, "packages", "types", "package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(SCAFFOLD_DEV_DEPS["lua-types"]).toBe(typesPkg.dependencies["lua-types"]);
  });

  function seedLuaTypes(spec: string): void {
    touch("game.project", "[project]\n");
    touch(
      "package.json",
      `${JSON.stringify({ name: "user-project", devDependencies: { "lua-types": spec } }, null, 2)}\n`,
    );
  }

  function luaTypesAfterInit(force: boolean): string {
    runInit({ cwd, force });
    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8")) as {
      devDependencies: Record<string, string>;
    };
    return pkg.devDependencies["lua-types"] as string;
  }

  // The ranges released scaffolds wrote: `^2.13.1` from v0.16.2, `^2.14.1` from
  // v0.66.0.
  for (const released of ["^2.13.1", "^2.14.1"]) {
    test(`--force moves the scaffold-written lua-types range ${released} forward`, () => {
      seedLuaTypes(released);
      expect(luaTypesAfterInit(true)).toBe(LUA_TYPES_SPEC);
    });
  }

  test("without --force a scaffold-written lua-types range stays", () => {
    seedLuaTypes("^2.14.1");
    expect(luaTypesAfterInit(false)).toBe("^2.14.1");
  });

  test("--force leaves a lua-types pin the user chose", () => {
    seedLuaTypes("2.14.1");
    expect(luaTypesAfterInit(true)).toBe("2.14.1");
  });

  test("scaffold pins typescript to the concrete version tstl's peer requires", () => {
    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg.devDependencies.typescript).toBe("6.0.2");
  });

  test("scaffold's typescript pin is not the native port and not an unbounded range", () => {
    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    const spec = pkg.devDependencies.typescript as string;
    expect(spec.startsWith("7")).toBe(false);
    expect(/[>*]|latest/.test(spec)).toBe(false);
  });

  test("--force migrates a project stuck on an unbounded typescript range", () => {
    touch("game.project", "[project]\n");
    const original = {
      name: "user-project",
      version: "1.2.3",
      devDependencies: { typescript: ">=5.0.0" },
    };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd, force: true });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg.devDependencies.typescript).toBe(TYPESCRIPT_SPEC);
  });

  test("--force adds a typescript pin to a project that declares none", () => {
    touch("game.project", "[project]\n");
    const original = { name: "user-project", version: "1.2.3", devDependencies: {} };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd, force: true });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg.devDependencies.typescript).toBe(TYPESCRIPT_SPEC);
  });

  test("plain init leaves a user's concrete typescript pin untouched", () => {
    touch("game.project", "[project]\n");
    const original = {
      name: "user-project",
      version: "1.2.3",
      devDependencies: { typescript: "6.0.2" },
    };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg.devDependencies.typescript).toBe("6.0.2");
  });

  test("scaffold's typescript pin stays in lockstep with @defold-typescript/types", () => {
    const typesPkg = JSON.parse(
      readFileSync(path.join(REPO_ROOT, "packages", "types", "package.json"), "utf8"),
    ) as { devDependencies: Record<string, string> };
    expect(SCAFFOLD_DEV_DEPS.typescript).toBe(typesPkg.devDependencies.typescript);
  });

  test("seeds the defold-target pin with current-stable in a fresh package.json", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg["defold-typescript"]).toEqual({
      "defold-target": CURRENT_STABLE_DEFOLD_VERSION,
    });
  });

  test("augments an existing package.json with the pin without clobbering other keys", () => {
    touch("game.project", "[project]\n");
    const original = { name: "user-project", version: "1.2.3", keywords: ["defold"] };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg.name).toBe("user-project");
    expect(pkg.keywords).toEqual(["defold"]);
    expect(pkg["defold-typescript"]).toEqual({
      "defold-target": CURRENT_STABLE_DEFOLD_VERSION,
    });
  });

  test("does not overwrite an existing defold-target pin", () => {
    touch("game.project", "[project]\n");
    const original = { name: "user-project", "defold-typescript": { "defold-target": "1.9.8" } };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg["defold-typescript"]).toEqual({ "defold-target": "1.9.8" });
  });

  test("migrates a legacy defold-version key, preserving its value", () => {
    touch("game.project", "[project]\n");
    const original = { name: "user-project", "defold-typescript": { "defold-version": "1.12.4" } };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    const result = runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg["defold-typescript"]).toEqual({ "defold-target": "1.12.4" });
    const warning = result.warnings.find((w) => w.includes("defold-version"));
    expect(warning).toBeDefined();
    expect(warning).toContain("defold-target");
  });

  test("migrates a legacy channel key, preserving its value", () => {
    touch("game.project", "[project]\n");
    const original = { name: "user-project", "defold-typescript": { channel: "beta" } };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg["defold-typescript"]).toEqual({ "defold-target": "beta" });
  });

  test("seeds a pin into a present-but-pinless namespace, leaving extensions untouched", () => {
    touch("game.project", "[project]\n");
    const extensions = { "https://github.com/defold/extension-websocket": "3.1.0" };
    const original = { name: "user-project", "defold-typescript": { extensions } };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg["defold-typescript"]).toEqual({
      extensions,
      "defold-target": CURRENT_STABLE_DEFOLD_VERSION,
    });
  });

  test("an explicit defold-target wins over a legacy key, which is dropped", () => {
    touch("game.project", "[project]\n");
    const original = {
      name: "user-project",
      "defold-typescript": { "defold-target": "1.9.8", "defold-version": "1.12.4" },
    };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });

    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(pkg["defold-typescript"]).toEqual({ "defold-target": "1.9.8" });
  });

  test("migration is idempotent: a second run leaves the file byte-identical", () => {
    touch("game.project", "[project]\n");
    const original = { name: "user-project", "defold-typescript": { "defold-version": "1.12.4" } };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });
    const migrated = readFileSync(path.join(cwd, "package.json"), "utf8");
    const second = runInit({ cwd, force: true });

    expect(readFileSync(path.join(cwd, "package.json"), "utf8")).toBe(migrated);
    expect(second.warnings).toEqual([]);
  });

  test("emitted tsconfig.json references @defold-typescript/types and main.ts uses defineScript", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const tsconfig = JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8"));
    expect(tsconfig.compilerOptions.types).toContain("@defold-typescript/types");
    expect(tsconfig.compilerOptions.outDir).toBeUndefined();

    const main = readFileSync(path.join(cwd, "src", "main.ts"), "utf8");
    expect(main).toContain('import { defineScript } from "@defold-typescript/types";');
    expect(main).toContain("export default defineScript({");
    expect(main).not.toContain("export function init");
  });

  test("scaffolded .gitignore ignores generated component output wherever it lands", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^\*\*\/\*\.ts\.script$/m);
    expect(gitignore).toMatch(/^\*\*\/\*\.ts\.script\.map$/m);
  });

  test("scaffolded .gitignore ignores node_modules", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^node_modules$/m);
  });

  test("scaffolded .gitignore ignores the engine binary the debug launcher downloads", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^\.vscode\/dmengine\*$/m);
  });

  test("new-project .gitignore ignores Defold editor and build artifacts", () => {
    runInit({ cwd });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    for (const line of DEFOLD_ARTIFACT_IGNORE_LINES) {
      expect(gitignore).toMatch(new RegExp(`^${line.replaceAll(".", "\\.")}$`, "m"));
    }
  });

  test("new-project .gitignore ignores the runtime folder", () => {
    runInit({ cwd });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    for (const line of RUNTIME_FOLDER_IGNORE_LINES) {
      expect(gitignore).toMatch(new RegExp(`^${line.replaceAll(".", "\\.")}$`, "m"));
    }
  });

  // Judged by git's own matcher rather than by reading the lines back. A commit
  // hook exports `GIT_DIR`, which would point every spawned git at this repo.
  function gitIgnores(rel: string): boolean {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
    );
    const init = spawnSync("git", ["init", "-q"], { cwd, env });
    expect(init.status).toBe(0);
    const check = spawnSync("git", ["check-ignore", "-q", "--", rel], { cwd, env });
    expect([0, 1]).toContain(check.status ?? -1);
    return check.status === 0;
  }

  test("the .gitignore init writes ignores the runtime folder and nothing else under lib/", () => {
    runInit({ cwd });

    expect(gitIgnores("lib/defold_typescript/lualib_bundle.lua")).toBe(true);
    expect(gitIgnores("lib/defold_typescript/hsm/index.lua")).toBe(true);
    expect(gitIgnores("lib/util.lua")).toBe(false);
  });

  test("the .gitignore init writes follows a runtime-dir package.json already sets", () => {
    touch("game.project", "[project]\n");
    touch(
      "package.json",
      JSON.stringify({ name: "game", "defold-typescript": { "runtime-dir": "vendor/rt" } }),
    );

    runInit({ cwd });

    expect(gitIgnores("vendor/rt/timers.lua")).toBe(true);
  });

  test("init --force backfills Defold and runtime folder ignore lines", () => {
    touch("game.project", "[project]\n");
    touch(".gitignore", `${PRE_DEFOLD_ARTIFACT_GITIGNORE}\n`);

    runInit({ cwd, force: true });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    for (const line of [...DEFOLD_ARTIFACT_IGNORE_LINES, ...RUNTIME_FOLDER_IGNORE_LINES]) {
      expect(gitignore).toContain(line);
    }
    expect(gitignore).toContain("node_modules");
    expect(gitignore).toContain(".vscode/dmengine*");
  });

  test("gitignore backfill is idempotent for Defold and runtime folder lines", () => {
    runInit({ cwd });
    const afterFirst = readFileSync(path.join(cwd, ".gitignore"), "utf8");

    const second = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-init-rerun-"));
    try {
      writeFileSync(path.join(second, "game.project"), "[project]\n");
      writeFileSync(path.join(second, ".gitignore"), afterFirst);
      runInit({ cwd: second });
      const afterSecond = readFileSync(path.join(second, ".gitignore"), "utf8");
      const lines = afterSecond.trim().split("\n");
      for (const line of [...DEFOLD_ARTIFACT_IGNORE_LINES, ...RUNTIME_FOLDER_IGNORE_LINES]) {
        expect(lines.filter((candidate) => candidate === line)).toHaveLength(1);
      }
    } finally {
      rmSync(second, { recursive: true, force: true });
    }
  });

  test("new-project .gitignore uses Defold's exact editor lines (no trailing slash)", () => {
    runInit({ cwd });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^\/build$/m);
    expect(gitignore).toMatch(/^\/\.internal$/m);
    expect(gitignore).not.toMatch(/^\/build\/$/m);
    expect(gitignore).not.toMatch(/^\/\.internal\/$/m);
  });

  test("re-init over an editor-canonical .gitignore appends no duplicate", () => {
    touch("game.project", "[project]\n");
    touch(".gitignore", `${PRE_DEFOLD_ARTIFACT_GITIGNORE}\n/build\n/.internal\n`);

    runInit({ cwd });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    const lines = gitignore.split("\n");
    expect(lines.filter((line) => line.trim() === "/build")).toHaveLength(1);
    expect(lines.filter((line) => line.trim() === "/.internal")).toHaveLength(1);
  });

  test("new-project .gitignore ignores Thumbs.db", () => {
    runInit({ cwd });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^Thumbs\.db$/m);
  });

  const EDITOR_GITATTRIBUTES = `# Defold Protocol Buffer Text Files (https://github.com/github/linguist/issues/5091)
*.animationset linguist-language=JSON5
*.atlas linguist-language=JSON5
*.camera linguist-language=JSON5
*.collection linguist-language=JSON5
*.collectionfactory linguist-language=JSON5
*.collectionproxy linguist-language=JSON5
*.collisionobject linguist-language=JSON5
*.cubemap linguist-language=JSON5
*.display_profiles linguist-language=JSON5
*.factory linguist-language=JSON5
*.font linguist-language=JSON5
*.gamepads linguist-language=JSON5
*.go linguist-language=JSON5
*.gui linguist-language=JSON5
*.input_binding linguist-language=JSON5
*.label linguist-language=JSON5
*.material linguist-language=JSON5
*.mesh linguist-language=JSON5
*.model linguist-language=JSON5
*.particlefx linguist-language=JSON5
*.render linguist-language=JSON5
*.sound linguist-language=JSON5
*.sprite linguist-language=JSON5
*.spinemodel linguist-language=JSON5
*.spinescene linguist-language=JSON5
*.texture_profiles linguist-language=JSON5
*.tilemap linguist-language=JSON5
*.tilesource linguist-language=JSON5

# Defold JSON Files
*.buffer linguist-language=JSON

# Defold GLSL Shaders
*.fp linguist-language=GLSL
*.vp linguist-language=GLSL

# Defold Lua Files
*.editor_script linguist-language=Lua
*.render_script linguist-language=Lua
*.script linguist-language=Lua
*.gui_script linguist-language=Lua
`;

  test("new-project .gitattributes carries Defold's linguist overrides", () => {
    runInit({ cwd });

    const gitattributes = readFileSync(path.join(cwd, ".gitattributes"), "utf8");
    expect(gitattributes).toMatch(/^\*\.collection linguist-language=JSON5$/m);
    expect(gitattributes).toMatch(/^\*\.script linguist-language=Lua$/m);
    expect(gitattributes).toMatch(/^\*\.fp linguist-language=GLSL$/m);
    expect(gitattributes).toMatch(/^\*\.buffer linguist-language=JSON$/m);
  });

  test("re-init over an editor-identical .gitattributes appends nothing", () => {
    touch("game.project", "[project]\n");
    touch(".gitattributes", EDITOR_GITATTRIBUTES);

    runInit({ cwd });

    const gitattributes = readFileSync(path.join(cwd, ".gitattributes"), "utf8");
    expect(gitattributes).toBe(EDITOR_GITATTRIBUTES);
  });

  test(".gitattributes merge backfills missing rules onto a partial file", () => {
    touch("game.project", "[project]\n");
    touch(".gitattributes", "*.go linguist-language=JSON5\n");

    runInit({ cwd });

    const gitattributes = readFileSync(path.join(cwd, ".gitattributes"), "utf8");
    expect(gitattributes).toMatch(/^\*\.script linguist-language=Lua$/m);
    const goLines = gitattributes
      .split("\n")
      .filter((line) => line.trim() === "*.go linguist-language=JSON5");
    expect(goLines).toHaveLength(1);
  });

  test("new-project .defignore excludes the tooling and generated-type dirs", () => {
    runInit({ cwd });

    const defignore = readFileSync(path.join(cwd, ".defignore"), "utf8");
    expect(defignore.split("\n").filter((line) => line.trim() !== "")).toEqual([
      "/node_modules",
      "/.defold-types",
      "/.vscode",
    ]);
  });

  test("add-TS mode writes the same .defignore over an existing game.project", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const defignore = readFileSync(path.join(cwd, ".defignore"), "utf8");
    expect(defignore.split("\n").filter((line) => line.trim() !== "")).toEqual([
      "/node_modules",
      "/.defold-types",
      "/.vscode",
    ]);
  });

  test(".defignore merge preserves a user line and adds the managed lines once", () => {
    touch("game.project", "[project]\n");
    touch(".defignore", "/my/asset.go\n");

    runInit({ cwd });

    const lines = readFileSync(path.join(cwd, ".defignore"), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "");
    expect(lines).toContain("/my/asset.go");
    for (const managed of ["/node_modules", "/.defold-types", "/.vscode"]) {
      expect(lines.filter((line) => line === managed)).toHaveLength(1);
    }
  });

  test("re-init over a complete .defignore appends nothing", () => {
    touch("game.project", "[project]\n");
    const complete = "/node_modules\n/.defold-types\n/.vscode\n";
    touch(".defignore", complete);

    runInit({ cwd });

    const defignore = readFileSync(path.join(cwd, ".defignore"), "utf8");
    expect(defignore).toBe(complete);
  });

  test("scaffolded .gitignore and biome.json exclude the gui/render-script suffixes too", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    for (const suffix of ["gui_script", "render_script"]) {
      expect(gitignore).toMatch(new RegExp(`^\\*\\*/\\*\\.ts\\.${suffix}$`, "m"));
      expect(gitignore).toMatch(new RegExp(`^\\*\\*/\\*\\.ts\\.${suffix}\\.map$`, "m"));
    }

    const biome = JSON.parse(readFileSync(path.join(cwd, "biome.json"), "utf8")) as {
      files: { includes: string[] };
    };
    expect(biome.files.includes).toContain("!**/*.ts.gui_script");
    expect(biome.files.includes).toContain("!**/*.ts.render_script");
  });

  test("appends ignore lines to an existing .gitignore without clobbering, idempotently", () => {
    touch("game.project", "[project]\n");
    touch(".gitignore", "node_modules\n*.log\n");

    runInit({ cwd });
    const afterFirst = readFileSync(path.join(cwd, ".gitignore"), "utf8");
    expect(afterFirst).toContain("node_modules");
    expect(afterFirst).toContain("*.log");
    expect(afterFirst).toMatch(/^\*\*\/\*\.ts\.script$/m);
    expect(afterFirst).toMatch(/^\*\*\/\*\.ts\.script\.map$/m);

    // A second run must not duplicate the ignore lines.
    const second = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-init-rerun-"));
    try {
      writeFileSync(path.join(second, "game.project"), "[project]\n");
      writeFileSync(path.join(second, ".gitignore"), afterFirst);
      runInit({ cwd: second });
      const afterSecond = readFileSync(path.join(second, ".gitignore"), "utf8");
      expect(afterSecond).toBe(afterFirst);
    } finally {
      rmSync(second, { recursive: true, force: true });
    }
  });
});

describe("runInit (repairs stale managed devDeps)", () => {
  function devDepsAfterInit(
    devDependencies: Record<string, string>,
    force = false,
  ): Record<string, string> {
    touch("game.project", "[project]\n");
    const original = { name: "user-project", version: "1.2.3", devDependencies };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);
    runInit({ cwd, force });
    return JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8")).devDependencies;
  }

  test("removes a stale transpiler workspace dep, leaving other deps and a concrete types pin", () => {
    const devDeps = devDepsAfterInit({
      "@defold-typescript/transpiler": "workspace:*",
      "@defold-typescript/types": "^0.2.0",
      "some-dep": "^1.0.0",
    });

    expect(devDeps["@defold-typescript/transpiler"]).toBeUndefined();
    expect(devDeps["@defold-typescript/types"]).toBe("^0.2.0");
    expect(devDeps["some-dep"]).toBe("^1.0.0");
  });

  test("rewrites a workspace:* types pin to the published CLI version", () => {
    const devDeps = devDepsAfterInit({ "@defold-typescript/types": "workspace:*" });

    expect(devDeps["@defold-typescript/types"]).toBe(TYPES_SPEC);
    expect(devDeps["@defold-typescript/types"]).not.toBe("workspace:*");
  });

  test("leaves a concrete user-chosen types pin untouched", () => {
    const devDeps = devDepsAfterInit({ "@defold-typescript/types": "0.1.0" });

    expect(devDeps["@defold-typescript/types"]).toBe("0.1.0");
  });

  test("--force rewrites a stale concrete types pin to the published CLI version", () => {
    const devDeps = devDepsAfterInit({ "@defold-typescript/types": "^0.0.1" }, true);

    expect(devDeps["@defold-typescript/types"]).toBe(TYPES_SPEC);
  });

  test("--force still deletes a stale transpiler dep", () => {
    const devDeps = devDepsAfterInit(
      { "@defold-typescript/transpiler": "workspace:*", "@defold-typescript/types": "^0.0.1" },
      true,
    );

    expect(devDeps["@defold-typescript/transpiler"]).toBeUndefined();
  });

  test("rewrites a workspace:* CLI pin to the published CLI version", () => {
    const devDeps = devDepsAfterInit({ "@defold-typescript/cli": "workspace:*" });

    expect(devDeps["@defold-typescript/cli"]).toBe(TYPES_SPEC);
    expect(devDeps["@defold-typescript/cli"]).not.toBe("workspace:*");
  });

  test("leaves a concrete user-chosen CLI pin untouched", () => {
    const devDeps = devDepsAfterInit({ "@defold-typescript/cli": "0.1.0" });

    expect(devDeps["@defold-typescript/cli"]).toBe("0.1.0");
  });

  test("--force rewrites a stale concrete CLI pin to the published CLI version", () => {
    const devDeps = devDepsAfterInit({ "@defold-typescript/cli": "^0.0.1" }, true);

    expect(devDeps["@defold-typescript/cli"]).toBe(TYPES_SPEC);
  });

  test("rewrites a workspace:* docs pin to the published CLI version", () => {
    const devDeps = devDepsAfterInit({ "@defold-typescript/docs": "workspace:*" });

    expect(devDeps["@defold-typescript/docs"]).toBe(TYPES_SPEC);
  });

  test("--force rewrites a stale concrete docs pin to the published version", () => {
    const devDeps = devDepsAfterInit({ "@defold-typescript/docs": "^0.0.1" }, true);

    expect(devDeps["@defold-typescript/docs"]).toBe(TYPES_SPEC);
  });

  test("--force does not overwrite a user's third-party pin or other deps", () => {
    const devDeps = devDepsAfterInit(
      {
        "@defold-typescript/types": "^0.0.1",
        "@biomejs/biome": "^2.0.0",
        "some-dep": "^1.0.0",
      },
      true,
    );

    expect(devDeps["@biomejs/biome"]).toBe("^2.0.0");
    expect(devDeps["some-dep"]).toBe("^1.0.0");
  });
});

describe("scaffolded deps satisfy the managed mise tasks", () => {
  test("the package providing the defold-typescript bin is a scaffolded devDependency", () => {
    // The managed `defold-typescript:build`/`:watch` tasks run
    // `bunx @defold-typescript/cli`. Inside an installed project bunx resolves
    // the pinned local bin from `@defold-typescript/cli`, so the scaffold must
    // always install it — guard against the dep ever dropping.
    expect(MISE_TASKS_TOML).toContain("bunx @defold-typescript/cli");
    expect(SCAFFOLD_DEV_DEPS).toHaveProperty("@defold-typescript/cli");
  });
});

describe("runInit (scaffolds the tstl language-service plugin)", () => {
  const PLUGIN = "@defold-typescript/tstl-plugin";

  function tsconfigPlugins(dir: string): Array<{ name: string }> {
    return JSON.parse(readFileSync(path.join(dir, "tsconfig.json"), "utf8")).compilerOptions
      .plugins;
  }

  function devDeps(dir: string): Record<string, string> {
    return JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).devDependencies;
  }

  test("new-project init wires the plugin into tsconfig plugins and the devDep", () => {
    runInit({ cwd });

    expect(tsconfigPlugins(cwd)).toContainEqual({ name: PLUGIN });
    expect(devDeps(cwd)[PLUGIN]).toBe(TYPES_SPEC);
    expect(devDeps(cwd)[PLUGIN]).not.toBe("workspace:*");
  });

  test("add-TS mode wires the plugin into tsconfig plugins and the merged devDep", () => {
    touch("game.project", "[project]\n");
    const original = { name: "user-project", version: "1.2.3", devDependencies: {} };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd });

    expect(tsconfigPlugins(cwd)).toContainEqual({ name: PLUGIN });
    expect(devDeps(cwd)[PLUGIN]).toBe(TYPES_SPEC);
  });

  test("--force rewrites a stale workspace:* plugin pin to the published CLI version", () => {
    touch("game.project", "[project]\n");
    const original = {
      name: "user-project",
      version: "1.2.3",
      devDependencies: { [PLUGIN]: "workspace:*" },
    };
    touch("package.json", `${JSON.stringify(original, null, 2)}\n`);

    runInit({ cwd, force: true });

    expect(devDeps(cwd)[PLUGIN]).toBe(TYPES_SPEC);
    expect(devDeps(cwd)[PLUGIN]).not.toBe("workspace:*");
  });
});

describe("runInit (agent contract)", () => {
  test("fresh new-project init writes AGENTS.md with the managed block and CLAUDE.md", () => {
    const result = runInit({ cwd });

    expect(result.written).toContain("AGENTS.md");
    expect(result.written).toContain("CLAUDE.md");

    const agents = readFileSync(path.join(cwd, "AGENTS.md"), "utf8");
    expect(agents).toContain(AGENTS_BLOCK_START);
    expect(agents).toContain(AGENTS_BLOCK_END);
    expect(agents).toContain(renderAgentsBlock());

    expect(readFileSync(path.join(cwd, "CLAUDE.md"), "utf8")).toBe(`${renderClaudeBlock()}\n`);
  });

  test("add-to-existing init (a directory with game.project) also writes the contract", () => {
    touch("game.project", "[project]\n");

    const result = runInit({ cwd });

    expect(result.written).toContain("AGENTS.md");
    expect(result.written).toContain("CLAUDE.md");

    const agents = readFileSync(path.join(cwd, "AGENTS.md"), "utf8");
    expect(agents).toContain(AGENTS_BLOCK_START);
    expect(agents).toContain(renderAgentsBlock());
    expect(readFileSync(path.join(cwd, "CLAUDE.md"), "utf8")).toBe(`${renderClaudeBlock()}\n`);
  });

  test("plain init leaves an already-present AGENTS.md untouched; only --force re-syncs it", () => {
    touch("game.project", "[project]\n");
    const sentinel = "# my agents\n\nhand-written, no managed block\n";
    touch("AGENTS.md", sentinel);

    const result = runInit({ cwd });

    expect(readFileSync(path.join(cwd, "AGENTS.md"), "utf8")).toBe(sentinel);
    expect(result.written).not.toContain("AGENTS.md");

    const forced = runInit({ cwd, force: true });

    const after = readFileSync(path.join(cwd, "AGENTS.md"), "utf8");
    expect(after).toContain("hand-written, no managed block");
    expect(after).toContain(renderAgentsBlock());
    expect(forced.written).toContain("AGENTS.md");
  });

  test("force re-init is byte-idempotent in the managed block", () => {
    touch("game.project", "[project]\n");
    runInit({ cwd });
    const first = readFileSync(path.join(cwd, "AGENTS.md"), "utf8");

    runInit({ cwd, force: true });
    expect(readFileSync(path.join(cwd, "AGENTS.md"), "utf8")).toBe(first);

    runInit({ cwd, force: true });
    expect(readFileSync(path.join(cwd, "AGENTS.md"), "utf8")).toBe(first);
  });

  test("re-init preserves user content added outside the markers", () => {
    touch("game.project", "[project]\n");
    runInit({ cwd });

    const agentsPath = path.join(cwd, "AGENTS.md");
    const withNotes = `# My notes\n\nkeep me\n\n${readFileSync(agentsPath, "utf8")}\ntrailing note\n`;
    writeFileSync(agentsPath, withNotes);

    runInit({ cwd, force: true });

    const after = readFileSync(agentsPath, "utf8");
    expect(after).toContain("# My notes");
    expect(after).toContain("keep me");
    expect(after).toContain("trailing note");
    expect(after).toContain(renderAgentsBlock());
  });
});

describe("runInit test config", () => {
  const TEST_TSCONFIG = path.join("src", "test", "tsconfig.json");
  const TEST_ENV = path.join("src", "test", "env.d.ts");

  function readCwd(rel: string): string {
    return readFileSync(path.join(cwd, rel), "utf8");
  }

  function readRootExclude(): unknown {
    return (JSON.parse(readCwd("tsconfig.json")) as { exclude?: unknown }).exclude;
  }

  function setRootExclude(exclude: readonly string[]): void {
    const config = JSON.parse(readCwd("tsconfig.json")) as Record<string, unknown>;
    config.exclude = exclude;
    writeFileSync(path.join(cwd, "tsconfig.json"), `${JSON.stringify(config, null, 2)}\n`);
  }

  test("an existing project's test config rebases its include and exclude", () => {
    touch("game.project", "[project]\n");
    touch(
      "tsconfig.json",
      `${JSON.stringify({ include: ["game/**/*.ts"], exclude: ["game/wip"] })}\n`,
    );

    runInit({ cwd, force: true });

    expect(JSON.parse(readCwd(TEST_TSCONFIG))).toEqual({
      extends: "../../tsconfig.json",
      compilerOptions: { noEmit: true, outDir: null, resolveJsonModule: true, plugins: [] },
      include: ["**/*.ts", "../../game/**/*.ts", "../../.defold-types/scene-addresses.d.ts"],
      exclude: ["../../game/wip"],
    });
    expect(readRootExclude()).toEqual(["game/wip", "src/test"]);
    expect(readCwd(TEST_ENV)).toBe('/// <reference types="bun-types" />\n');
  });

  test.each(["src/test", "./src/test", "src/test/", "./src/test/", "src\\test"])(
    "a root exclude naming the test folder as %s gets no second entry",
    (spelling) => {
      touch("game.project", "[project]\n");
      touch(
        "tsconfig.json",
        `${JSON.stringify({ exclude: ["game/wip", "src/test/fixtures", spelling] })}\n`,
      );

      runInit({ cwd, force: true });

      expect(readRootExclude()).toEqual(["game/wip", "src/test/fixtures", spelling]);
      expect(JSON.parse(readCwd(TEST_TSCONFIG)).exclude).toEqual([
        "../../game/wip",
        "../../src/test/fixtures",
      ]);
    },
  );

  test("init --force keeps a hand-made env.d.ts, reconciles the config and adds the pair when missing", () => {
    touch("game.project", "[project]\n");
    runInit({ cwd });
    const customConfig = '{ "extends": "../../tsconfig.json", "include": ["custom/**/*.ts"] }\n';
    const customEnv = "// custom test environment\n";
    writeFileSync(path.join(cwd, TEST_TSCONFIG), customConfig);
    writeFileSync(path.join(cwd, TEST_ENV), customEnv);
    setRootExclude(["other"]);

    const result = runInit({ cwd, force: true });

    expect(readCwd(TEST_ENV)).toBe(customEnv);
    expect(result.written).not.toContain("src/test/env.d.ts");
    expect(readRootExclude()).toEqual(["other", "src/test"]);
    expect(result.written).toContain("src/test/tsconfig.json");
    expect(result.operations.find((op) => op.target === "src/test/tsconfig.json")?.status).toBe(
      "merged",
    );
    expect(JSON.parse(readCwd(TEST_TSCONFIG)).include).toEqual([
      "**/*.ts",
      "../../src/**/*.ts",
      "../../.defold-types/scene-addresses.d.ts",
    ]);

    rmSync(path.join(cwd, "src", "test"), { recursive: true, force: true });
    runInit({ cwd, force: true });

    expect(existsSync(path.join(cwd, TEST_TSCONFIG))).toBe(true);
    expect(existsSync(path.join(cwd, TEST_ENV))).toBe(true);
    expect(readRootExclude()).toEqual(["other", "src/test"]);
  });

  function absoluteEntry(folder: string): string {
    return `${toPosixSeparators(path.join(cwd, folder))}/**/*.ts`;
  }

  test("an absolute include entry stays absolute in the test config", () => {
    touch("game.project", "[project]\n");
    const absoluteSrc = absoluteEntry("src");
    touch("tsconfig.json", `${JSON.stringify({ include: ["src", absoluteSrc] })}\n`);

    runInit({ cwd, force: true });

    expect(readCwd(TEST_ENV)).toBe('/// <reference types="bun-types" />\n');
    expect(JSON.parse(readCwd(TEST_TSCONFIG)).include).toEqual([
      "**/*.ts",
      "../../src",
      absoluteSrc,
      "../../.defold-types/scene-addresses.d.ts",
    ]);
  });
});

describe("runInit (new-project mode)", () => {
  const NEW_PROJECT_FILES = [
    "game.project",
    "main/main.collection",
    "input/game.input_binding",
    "src/main.ts",
    "src/test/env.d.ts",
    "src/test/tsconfig.json",
    "tsconfig.json",
    "package.json",
    ".gitignore",
    ".gitattributes",
    ".defignore",
    "biome.json",
    ".vscode/extensions.json",
    ".vscode/settings.json",
    ".vscode/defold-typescript.code-snippets",
    ".vscode/tasks.json",
    "mise.toml",
    "AGENTS.md",
    "CLAUDE.md",
  ];

  test("missing target directory: creates the directory and writes the scaffold files", () => {
    const target = path.join(cwd, "fresh-project");
    expect(existsSync(target)).toBe(false);

    const result = runInit({ cwd: target });

    expect(result.written.sort()).toEqual([...NEW_PROJECT_FILES].sort());
    for (const rel of NEW_PROJECT_FILES) {
      expect(existsSync(path.join(target, rel))).toBe(true);
    }
  });

  test("empty existing directory: writes the same scaffold files in place", () => {
    const result = runInit({ cwd });

    expect(result.written.sort()).toEqual([...NEW_PROJECT_FILES].sort());
    for (const rel of NEW_PROJECT_FILES) {
      expect(existsSync(path.join(cwd, rel))).toBe(true);
    }
  });

  const gameProjectSection = (content: string, name: string): string => {
    const start = content.indexOf(`[${name}]`);
    if (start === -1) return "";
    const rest = content.slice(start + name.length + 2);
    const nextHeader = rest.search(/\n\[/);
    return nextHeader === -1 ? rest : rest.slice(0, nextHeader);
  };

  test("emitted game.project has [project] and title", () => {
    runInit({ cwd });
    const content = readFileSync(path.join(cwd, "game.project"), "utf8");
    expect(content).toMatch(/\[project\]/);
    expect(content).toMatch(new RegExp(`title\\s*=\\s*${path.basename(cwd)}`));
  });

  test("game.project puts main_collection under [bootstrap], not [project]", () => {
    runInit({ cwd });
    const content = readFileSync(path.join(cwd, "game.project"), "utf8");
    expect(content).toMatch(/\[bootstrap\]/);
    expect(gameProjectSection(content, "bootstrap")).toMatch(
      /main_collection\s*=\s*\/main\/main\.collectionc/,
    );
    expect(gameProjectSection(content, "project")).not.toContain("main_collection");
  });

  test("game.project declares the input binding under [input]", () => {
    runInit({ cwd });
    const content = readFileSync(path.join(cwd, "game.project"), "utf8");
    expect(content).toMatch(/\[input\]/);
    expect(gameProjectSection(content, "input")).toMatch(
      /game_binding\s*=\s*\/input\/game\.input_bindingc/,
    );
  });

  test("scaffolds input/game.input_binding as a valid empty binding", () => {
    const result = runInit({ cwd });
    expect(result.written).toContain("input/game.input_binding");
    const bindingPath = path.join(cwd, "input", "game.input_binding");
    expect(existsSync(bindingPath)).toBe(true);
    const content = readFileSync(bindingPath, "utf8");
    expect(content).not.toContain("key_trigger");
  });

  test("emitted main/main.collection points at the TypeScript build artifact only", () => {
    runInit({ cwd });
    const content = readFileSync(path.join(cwd, "main", "main.collection"), "utf8");
    expect(content).toMatch(/name:\s*"main"/);
    expect(content).toContain("/src/main.ts.script");
    expect(content).not.toContain("/main/main.script");
    expect(existsSync(path.join(cwd, "main", "main.script"))).toBe(false);
  });

  test("new-project init followed by build writes the collection's referenced script", () => {
    runInit({ cwd });

    const result = runBuild({ cwd });

    expect(result.written).toContain("src/main.ts.script");
    expect(existsSync(path.join(cwd, "src", "main.ts.script"))).toBe(true);
    const collection = readFileSync(path.join(cwd, "main", "main.collection"), "utf8");
    expect(collection).toContain("/src/main.ts.script");
  });

  test("scaffolds mise.toml with the managed tasks", () => {
    runInit({ cwd });
    const content = readFileSync(path.join(cwd, "mise.toml"), "utf8");
    expect(content).toContain('[tasks."defold-typescript:build"]');
    expect(content).toContain('[tasks."defold-typescript:watch"]');
    expect(content).toContain('[tasks."defold-typescript:upgrade"]');
    expect(content).toContain('[tasks."defold-typescript:init-agents"]');
  });

  test("merges into an existing user mise.toml additively, preserving user content", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(path.join(cwd, "mise.toml"), '[tools]\nbun = "1.3"\n');

    runInit({ cwd, force: true });

    const content = readFileSync(path.join(cwd, "mise.toml"), "utf8");
    expect(content).toContain('[tools]\nbun = "1.3"');
    expect(content).toContain('[tasks."defold-typescript:build"]');
  });

  test("non-empty directory without game.project: refuses with --force message, writes nothing", () => {
    writeFileSync(path.join(cwd, "README.md"), "hello\n");
    const before = readdirSync(cwd).sort();

    expect(() => runInit({ cwd })).toThrow(/--force/);
    expect(() => runInit({ cwd })).not.toThrow(/not yet implemented/);

    expect(readdirSync(cwd).sort()).toEqual(before);
    expect(existsSync(path.join(cwd, "game.project"))).toBe(false);
    expect(existsSync(path.join(cwd, "src"))).toBe(false);
    expect(existsSync(path.join(cwd, "tsconfig.json"))).toBe(false);
    expect(existsSync(path.join(cwd, "main"))).toBe(false);
  });

  test("force synthesizes into a non-empty directory, leaving stray files untouched", () => {
    writeFileSync(path.join(cwd, "README.md"), "hello\n");

    const result = runInit({ cwd, force: true });

    expect(result.written.sort()).toEqual([...NEW_PROJECT_FILES].sort());
    for (const rel of NEW_PROJECT_FILES) {
      expect(existsSync(path.join(cwd, rel))).toBe(true);
    }
    expect(readFileSync(path.join(cwd, "README.md"), "utf8")).toBe("hello\n");
  });

  test("shared-helper proof: TS surface matches add-TS mode byte-for-byte", () => {
    // Add-TS mode in a sibling tempdir.
    const addTsDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-init-addts-"));
    try {
      writeFileSync(path.join(addTsDir, "game.project"), "[project]\n");
      mkdirSync(path.join(addTsDir, "main"), { recursive: true });
      writeFileSync(path.join(addTsDir, "main", "main.script"), "");
      runInit({ cwd: addTsDir });
      runInit({ cwd });

      const addMain = readFileSync(path.join(addTsDir, "src", "main.ts"), "utf8");
      const newMain = readFileSync(path.join(cwd, "src", "main.ts"), "utf8");
      expect(newMain).toBe(addMain);

      const addTsconfig = JSON.parse(readFileSync(path.join(addTsDir, "tsconfig.json"), "utf8"));
      const newTsconfig = JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8"));
      expect(newTsconfig).toEqual(addTsconfig);

      const addPkg = JSON.parse(readFileSync(path.join(addTsDir, "package.json"), "utf8"));
      const newPkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
      // basename(cwd) differs between the two tempdirs; compare everything else.
      delete addPkg.name;
      delete newPkg.name;
      expect(newPkg).toEqual(addPkg);
    } finally {
      rmSync(addTsDir, { recursive: true, force: true });
    }
  });
});

describe("runInit (full-surface entrypoint)", () => {
  function tsconfigTypes(dir: string): string[] {
    return JSON.parse(readFileSync(path.join(dir, "tsconfig.json"), "utf8")).compilerOptions.types;
  }

  test("new-project synthesis scaffolds the full-surface entrypoint", () => {
    const result = runInit({ cwd });

    expect(tsconfigTypes(cwd)).toEqual(["@defold-typescript/types"]);
    expect("scriptKind" in result).toBe(false);
  });

  test("a single-kind *.gui_script project still scaffolds the full surface", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, "ui"), { recursive: true });
    writeFileSync(path.join(cwd, "ui", "hud.gui_script"), "");

    runInit({ cwd });

    expect(tsconfigTypes(cwd)).toEqual(["@defold-typescript/types"]);
  });

  test("a mixed-kind project scaffolds the full surface", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, "main"), { recursive: true });
    writeFileSync(path.join(cwd, "main", "main.script"), "");
    mkdirSync(path.join(cwd, "ui"), { recursive: true });
    writeFileSync(path.join(cwd, "ui", "hud.gui_script"), "");

    runInit({ cwd });

    expect(tsconfigTypes(cwd)).toEqual(["@defold-typescript/types"]);
  });

  test("a kindless project scaffolds the full surface", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    expect(tsconfigTypes(cwd)).toEqual(["@defold-typescript/types"]);
  });
});

describe("runInit (biome scaffold)", () => {
  test("new-project mode writes a biome.json with a linter block and lists it", () => {
    const result = runInit({ cwd });

    expect(result.written).toContain("biome.json");
    const biome = JSON.parse(readFileSync(path.join(cwd, "biome.json"), "utf8"));
    expect(biome.linter).toBeDefined();
  });

  test("scaffolded biome.json uses preset recommended and turns noDoubleEquals off", () => {
    runInit({ cwd });

    const biome = JSON.parse(readFileSync(path.join(cwd, "biome.json"), "utf8")) as {
      linter: {
        rules: { preset?: string; recommended?: boolean; suspicious: { noDoubleEquals: string } };
      };
    };
    expect(biome.linter.rules.preset).toBe("recommended");
    expect(biome.linter.rules.recommended).toBeUndefined();
    expect(biome.linter.rules.suspicious.noDoubleEquals).toBe("off");
  });

  test("add-TS mode writes a biome.json and lists it", () => {
    touch("game.project", "[project]\n");

    const result = runInit({ cwd });

    expect(result.written).toContain("biome.json");
    expect(existsSync(path.join(cwd, "biome.json"))).toBe(true);
  });

  test("both modes add @biomejs/biome to package.json devDependencies", () => {
    touch("game.project", "[project]\n");
    runInit({ cwd });
    const addTsPkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    expect(addTsPkg.devDependencies["@biomejs/biome"]).toBeDefined();

    const fresh = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-init-biome-"));
    try {
      runInit({ cwd: fresh });
      const newPkg = JSON.parse(readFileSync(path.join(fresh, "package.json"), "utf8"));
      expect(newPkg.devDependencies["@biomejs/biome"]).toBeDefined();
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  test("an existing biome.json is left untouched and is not re-listed", () => {
    touch("game.project", "[project]\n");
    const sentinel = '{ "sentinel": true }\n';
    touch("biome.json", sentinel);

    const result = runInit({ cwd });

    expect(readFileSync(path.join(cwd, "biome.json"), "utf8")).toBe(sentinel);
    expect(result.written).not.toContain("biome.json");
  });

  test("force migrates an existing deprecated recommended:true to preset, preserving custom keys", () => {
    touch("game.project", "[project]\n");
    touch(
      "biome.json",
      `${JSON.stringify(
        {
          $schema: "https://biomejs.dev/schemas/2.0.0/schema.json",
          files: { includes: ["src/**/*.ts", "custom/**/*.ts"] },
          linter: {
            enabled: true,
            rules: {
              recommended: true,
              style: { useConst: "error" },
            },
          },
        },
        null,
        2,
      )}\n`,
    );

    const result = runInit({ cwd, force: true });

    const biome = JSON.parse(readFileSync(path.join(cwd, "biome.json"), "utf8")) as {
      $schema: string;
      files: { includes: string[] };
      linter: { rules: { preset?: string; recommended?: boolean; style?: { useConst?: string } } };
    };
    expect(biome.linter.rules.preset).toBe("recommended");
    expect(biome.linter.rules.recommended).toBeUndefined();
    expect(biome.files.includes).toContain("custom/**/*.ts");
    expect(biome.linter.rules.style?.useConst).toBe("error");
    expect(biome.$schema).toBe(BIOME_JSON_CONTENT.$schema);
    expect(result.written).toContain("biome.json");
  });

  test("force migrates an existing recommended:false to preset none", () => {
    touch("game.project", "[project]\n");
    touch(
      "biome.json",
      `${JSON.stringify({ linter: { rules: { recommended: false } } }, null, 2)}\n`,
    );

    const result = runInit({ cwd, force: true });

    const biome = JSON.parse(readFileSync(path.join(cwd, "biome.json"), "utf8")) as {
      linter: { rules: { preset?: string; recommended?: boolean } };
    };
    expect(biome.linter.rules.preset).toBe("none");
    expect(biome.linter.rules.recommended).toBeUndefined();
    expect(result.written).toContain("biome.json");
  });

  test("force on a biome.json already using preset is an idempotent no-op", () => {
    touch("game.project", "[project]\n");
    const existing = `${JSON.stringify(
      { linter: { rules: { preset: "recommended" } } },
      null,
      2,
    )}\n`;
    touch("biome.json", existing);

    const result = runInit({ cwd, force: true });

    expect(readFileSync(path.join(cwd, "biome.json"), "utf8")).toBe(existing);
    expect(result.written).not.toContain("biome.json");
  });

  test("force on a non-JSON biome.json leaves it byte-identical and does not throw", () => {
    touch("game.project", "[project]\n");
    const jsonc =
      '{\n  // hand-edited config\n  "linter": { "rules": { "recommended": true } }\n}\n';
    touch("biome.json", jsonc);

    let result: ReturnType<typeof runInit> | undefined;
    expect(() => {
      result = runInit({ cwd, force: true });
    }).not.toThrow();

    expect(readFileSync(path.join(cwd, "biome.json"), "utf8")).toBe(jsonc);
    expect(result?.written).not.toContain("biome.json");
  });
});

describe("runInit --force brings a released biome scaffold forward", () => {
  // `BIOME_JSON_CONTENT` as v0.62.0 wrote it (`git show v0.62.0:packages/cli/src/init.ts`).
  const RELEASED_INCLUDES = [
    "src/**/*.ts",
    "!**/dist",
    "!**/node_modules",
    "!**/*.ts.script",
    "!**/*.ts.gui_script",
    "!**/*.ts.render_script",
    "!.defold-types/**",
  ];

  function releasedBiomeJson(schemaVersion: string, extraIncludes: string[] = []): unknown {
    return {
      $schema: `https://biomejs.dev/schemas/${schemaVersion}/schema.json`,
      files: { includes: [...RELEASED_INCLUDES, ...extraIncludes] },
      formatter: { enabled: true, indentStyle: "space", indentWidth: 2, lineWidth: 100 },
      linter: {
        enabled: true,
        rules: {
          preset: "recommended",
          suspicious: { noDoubleEquals: "off" },
          style: { useImportType: "error", useNodejsImportProtocol: "error" },
          correctness: { noUnusedImports: "error", noUnusedVariables: "warn" },
        },
      },
      javascript: {
        formatter: {
          quoteStyle: "double",
          semicolons: "always",
          trailingCommas: "all",
          arrowParentheses: "always",
        },
      },
    };
  }

  function seed(biome: unknown, biomeDep: string): void {
    touch("game.project", "[project]\n");
    touch("biome.json", `${JSON.stringify(biome, null, 2)}\n`);
    touch(
      "package.json",
      `${JSON.stringify(
        { name: "user-project", version: "1.2.3", devDependencies: { "@biomejs/biome": biomeDep } },
        null,
        2,
      )}\n`,
    );
  }

  function readBack(): {
    biome: { $schema: string; files: { includes: string[] } };
    devDeps: Record<string, string>;
  } {
    return {
      biome: JSON.parse(readFileSync(path.join(cwd, "biome.json"), "utf8")),
      devDeps: JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8")).devDependencies,
    };
  }

  // Released 2.4.15 scaffolds also carry `recommended`, whose migration already
  // rewrites the schema; grafting 2.4.15 onto the preset shape is the case where
  // a user migrated that key by hand.
  for (const [schemaVersion, biomeDep] of [
    ["2.5.1", "^2.5.0"],
    ["2.4.15", "^2.2.0"],
  ] as const) {
    test(`schema ${schemaVersion} and ${biomeDep} move to the current Biome, keeping a user include`, () => {
      seed(releasedBiomeJson(schemaVersion, ["custom/**/*.ts"]), biomeDep);

      const result = runInit({ cwd, force: true });

      const { biome, devDeps } = readBack();
      expect(biome.$schema).toBe(BIOME_SCHEMA);
      expect(biome.files.includes).toEqual([
        "src/**/*.ts",
        "!**/dist",
        "!**/node_modules",
        "!**/*.ts.script",
        "!**/*.ts.gui_script",
        "!**/*.ts.render_script",
        "!.defold-types",
        "custom/**/*.ts",
      ]);
      expect(devDeps["@biomejs/biome"]).toBe(BIOME_VERSION);
      expect(result.written).toContain("biome.json");

      const again = runInit({ cwd, force: true });
      expect(again.written).not.toContain("biome.json");
    });
  }

  test("a user's own Biome pin and schema stay under --force", () => {
    seed(releasedBiomeJson("2.3.0"), "^2.0.0");

    runInit({ cwd, force: true });

    const { biome, devDeps } = readBack();
    expect(biome.$schema).toBe("https://biomejs.dev/schemas/2.3.0/schema.json");
    expect(devDeps["@biomejs/biome"]).toBe("^2.0.0");
  });

  // 2.6.0 sits in neither retired list and below every later `BIOME_VERSION`, so
  // only the exact-pin-and-matching-schema rule can move it.
  test("an older exact pin and the schema naming it move to the current Biome together", () => {
    seed(releasedBiomeJson("2.6.0"), "2.6.0");

    runInit({ cwd, force: true });

    const { biome, devDeps } = readBack();
    expect(biome.$schema).toBe(BIOME_SCHEMA);
    expect(devDeps["@biomejs/biome"]).toBe(BIOME_VERSION);

    const again = runInit({ cwd, force: true });
    expect(again.written).not.toContain("biome.json");
  });

  test("a newer, mismatched or commented exact pair stays under --force", () => {
    const newer = `${Number(BIOME_VERSION.split(".")[0]) + 1}.0.0`;
    const cases: { label: string; pin: string; biomeRaw: string }[] = [
      {
        label: "newer pair",
        pin: newer,
        biomeRaw: `${JSON.stringify(releasedBiomeJson(newer), null, 2)}\n`,
      },
      {
        label: "mismatched pair",
        pin: "2.6.0",
        biomeRaw: `${JSON.stringify(releasedBiomeJson("2.5.2"), null, 2)}\n`,
      },
      {
        label: "commented biome.json",
        pin: "2.6.0",
        biomeRaw: `// the user's note\n${JSON.stringify(releasedBiomeJson("2.6.0"), null, 2)}\n`,
      },
    ];

    for (const { label, pin, biomeRaw } of cases) {
      rmSync(cwd, { recursive: true, force: true });
      cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-init-"));
      touch("game.project", "[project]\n");
      touch("biome.json", biomeRaw);
      touch(
        "package.json",
        `${JSON.stringify({ name: "user-project", devDependencies: { "@biomejs/biome": pin } })}\n`,
      );
      const schemaBefore = biomeRaw.startsWith("//")
        ? undefined
        : (JSON.parse(biomeRaw) as { $schema: string }).$schema;

      runInit({ cwd, force: true });

      const raw = readFileSync(path.join(cwd, "biome.json"), "utf8");
      if (schemaBefore === undefined) {
        expect(raw, label).toBe(biomeRaw);
      } else {
        expect((JSON.parse(raw) as { $schema: string }).$schema, label).toBe(schemaBefore);
      }
      const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8")) as {
        devDependencies: Record<string, string>;
      };
      expect(pkg.devDependencies["@biomejs/biome"], label).toBe(pin);
    }
  });

  test("without --force a released biome.json and pin stay untouched", () => {
    seed(releasedBiomeJson("2.5.1"), "^2.5.0");
    const before = readFileSync(path.join(cwd, "biome.json"), "utf8");

    const result = runInit({ cwd });

    expect(readFileSync(path.join(cwd, "biome.json"), "utf8")).toBe(before);
    expect(result.written).not.toContain("biome.json");
    expect(readBack().devDeps["@biomejs/biome"]).toBe("^2.5.0");
  });
});

describe("runInit (.vscode editor config)", () => {
  function readJson(rel: string): Record<string, unknown> {
    return parseJsoncObject(readFileSync(path.join(cwd, rel), "utf8"), rel);
  }

  test("new-project mode recommends no extension of its own and marks Luau LSP unwanted", () => {
    runInit({ cwd });

    const ext = readJson(".vscode/extensions.json");
    expect(ext.recommendations).toEqual([]);
    expect(ext.recommendations).not.toContain("astronachos.defold");
    expect(ext.recommendations).not.toContain("sumneko.lua");
    expect(ext.unwantedRecommendations).toContain("johnnymorganz.luau-lsp");
  });

  test("new-project mode ignores the generated Lua dir in settings.json", () => {
    runInit({ cwd });

    const settings = readJson(".vscode/settings.json");
    expect(settings["Lua.workspace.ignoreDir"]).toContain("src");
  });

  test("add-TS mode also writes both .vscode files", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    expect(existsSync(path.join(cwd, ".vscode", "extensions.json"))).toBe(true);
    expect(existsSync(path.join(cwd, ".vscode", "settings.json"))).toBe(true);
  });

  test("merges into an existing extensions.json, preserving user entries and keys", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    touch(
      ".vscode/extensions.json",
      `${JSON.stringify(
        { recommendations: ["dbaeumer.vscode-eslint"], someOtherKey: 42 },
        null,
        2,
      )}\n`,
    );

    const result = runInit({ cwd });

    const ext = readJson(".vscode/extensions.json");
    expect(ext.recommendations).toContain("dbaeumer.vscode-eslint");
    expect(ext.recommendations).not.toContain("astronachos.defold");
    expect(ext.recommendations).not.toContain("sumneko.lua");
    expect(ext.someOtherKey).toBe(42);
    const recs = ext.recommendations as string[];
    expect(recs.length).toBe(new Set(recs).size);
    expect(result.written).not.toContain(".vscode/extensions.json");
  });

  test("prunes dropped managed recommendations from an existing extensions.json", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    touch(
      ".vscode/extensions.json",
      `${JSON.stringify(
        {
          recommendations: [
            "sumneko.lua",
            "astronachos.defold",
            "tomblind.local-lua-debugger-vscode",
          ],
        },
        null,
        2,
      )}\n`,
    );

    runInit({ cwd });

    const ext = readJson(".vscode/extensions.json");
    expect(ext.recommendations).toEqual(["tomblind.local-lua-debugger-vscode"]);
  });

  test("preserves consumer recommendations while pruning dropped managed entries", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    touch(
      ".vscode/extensions.json",
      `${JSON.stringify(
        { recommendations: ["dbaeumer.vscode-eslint", "sumneko.lua"] },
        null,
        2,
      )}\n`,
    );

    runInit({ cwd });

    const ext = readJson(".vscode/extensions.json");
    expect(ext.recommendations).toEqual(["dbaeumer.vscode-eslint"]);
  });

  test("leaves an already-canonical extensions.json unchanged", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const canonical = `${JSON.stringify(
      {
        recommendations: ["tomblind.local-lua-debugger-vscode"],
        unwantedRecommendations: ["johnnymorganz.luau-lsp"],
      },
      null,
      2,
    )}\n`;
    touch(".vscode/extensions.json", canonical);

    const result = runInit({ cwd });

    expect(readFileSync(path.join(cwd, ".vscode", "extensions.json"), "utf8")).toBe(canonical);
    expect(result.written).not.toContain(".vscode/extensions.json");
  });

  test("reconciles unwanted recommendations without pruning consumer entries", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    touch(
      ".vscode/extensions.json",
      `${JSON.stringify(
        { unwantedRecommendations: ["user.unwanted-extension", "johnnymorganz.luau-lsp"] },
        null,
        2,
      )}\n`,
    );

    runInit({ cwd });

    const ext = readJson(".vscode/extensions.json");
    expect(ext.unwantedRecommendations).toEqual([
      "user.unwanted-extension",
      "johnnymorganz.luau-lsp",
    ]);
  });

  test("reconcileManagedList prunes historical entries and appends canonical entries", () => {
    expect(
      reconcileManagedList(
        ["user.entry", "old.managed", "kept.managed", "user.entry"],
        ["old.managed", "kept.managed"],
        ["kept.managed", "new.managed"],
      ),
    ).toEqual(["user.entry", "kept.managed", "new.managed"]);
    expect(reconcileManagedList("garbage", ["old.managed"], ["new.managed"])).toEqual([
      "new.managed",
    ]);
  });

  test("merges into a JSONC settings.json with comments, keeping unrelated settings", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    touch(".vscode/settings.json", '{\n  // user preference\n  "editor.tabSize": 4,\n}\n');

    expect(() => runInit({ cwd })).not.toThrow();

    const settings = readJson(".vscode/settings.json");
    expect(settings["editor.tabSize"]).toBe(4);
    expect(settings["Lua.workspace.ignoreDir"]).toContain("src");
  });

  test("does not add a second src entry when ignoreDir already lists it", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    touch(
      ".vscode/settings.json",
      `${JSON.stringify({ "Lua.workspace.ignoreDir": ["src", "build"] }, null, 2)}\n`,
    );

    runInit({ cwd });

    const dirs = readJson(".vscode/settings.json")["Lua.workspace.ignoreDir"] as string[];
    expect(dirs.filter((d) => d === "src").length).toBe(1);
    expect(dirs).toContain("build");
  });

  test("leaves an unparseable extensions.json untouched", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const garbage = "this is not json at all {{{\n";
    touch(".vscode/extensions.json", garbage);

    runInit({ cwd });

    expect(readFileSync(path.join(cwd, ".vscode", "extensions.json"), "utf8")).toBe(garbage);
  });
});

describe("runInit (.vscode debugger launch scaffold)", () => {
  function readJson(rel: string): Record<string, unknown> {
    return JSON.parse(readFileSync(path.join(cwd, rel), "utf8"));
  }

  test("add-TS mode recommends no debugger extension of its own", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const ext = readJson(".vscode/extensions.json");
    expect(ext.recommendations).toEqual([]);
    expect(ext.unwantedRecommendations).toContain("johnnymorganz.luau-lsp");
  });

  test("--force keeps the debugger recommendation setup-debug added", () => {
    touch("game.project", "[project]\n");
    runInit({ cwd });
    const ext = readJson(".vscode/extensions.json");
    ext.recommendations = ["tomblind.local-lua-debugger-vscode"];
    touch(".vscode/extensions.json", `${JSON.stringify(ext, null, 2)}\n`);

    runInit({ cwd, force: true });

    expect(readJson(".vscode/extensions.json").recommendations).toContain(
      "tomblind.local-lua-debugger-vscode",
    );
  });

  test("neither mode scaffolds launch.json or defold-debug.ts", () => {
    touch("game.project", "[project]\n");
    const result = runInit({ cwd });

    expect(result.written).not.toContain(".vscode/launch.json");
    expect(result.written).not.toContain(".vscode/defold-debug.ts");
    expect(existsSync(path.join(cwd, ".vscode", "launch.json"))).toBe(false);
    expect(existsSync(path.join(cwd, ".vscode", "defold-debug.ts"))).toBe(false);

    const fresh = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-init-debug-"));
    try {
      const freshResult = runInit({ cwd: fresh });
      expect(freshResult.written).not.toContain(".vscode/launch.json");
      expect(freshResult.written).not.toContain(".vscode/defold-debug.ts");
      expect(existsSync(path.join(fresh, ".vscode", "launch.json"))).toBe(false);
      expect(existsSync(path.join(fresh, ".vscode", "defold-debug.ts"))).toBe(false);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  test("--force creates neither file on a project that has no launch.json", () => {
    touch("game.project", "[project]\n");
    runInit({ cwd });

    const result = runInit({ cwd, force: true });

    expect(result.written).not.toContain(".vscode/launch.json");
    expect(result.written).not.toContain(".vscode/defold-debug.ts");
    expect(existsSync(path.join(cwd, ".vscode", "launch.json"))).toBe(false);
    expect(existsSync(path.join(cwd, ".vscode", "defold-debug.ts"))).toBe(false);
  });

  test("--force refreshes a released markerless launcher with CRLF", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const released = readFileSync(
      path.join(import.meta.dir, "__snapshots__", "debug-launchers", "v0.52.0.txt"),
      "utf8",
    ).replaceAll("\n", "\r\n");
    touch(DEBUG_LAUNCHER_REL, released);

    const result = runInit({ cwd, force: true });

    expect(readFileSync(path.join(cwd, DEBUG_LAUNCHER_REL), "utf8")).toBe(DEBUG_LAUNCHER_SOURCE);
    expect(result.written).toContain(DEBUG_LAUNCHER_REL);
    expect(result.warnings).toEqual([]);
  });

  test("--force refreshes a valid older marked launcher", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const [, ...bodyLines] = DEBUG_LAUNCHER_SOURCE.split("\n");
    const olderBody = bodyLines.join("\n").replace("Bun.spawn", "Bun.spawnSync");
    const olderMarked =
      `// defold-typescript:generated-debug-launcher sha256=${debugLauncherChecksum(olderBody)}\n` +
      olderBody;
    touch(DEBUG_LAUNCHER_REL, olderMarked);

    const result = runInit({ cwd, force: true });

    expect(readFileSync(path.join(cwd, DEBUG_LAUNCHER_REL), "utf8")).toBe(DEBUG_LAUNCHER_SOURCE);
    expect(result.written).toContain(DEBUG_LAUNCHER_REL);
    expect(result.warnings).toEqual([]);
  });

  test("--force leaves the current marked launcher byte-identical", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    touch(DEBUG_LAUNCHER_REL, DEBUG_LAUNCHER_SOURCE);

    const result = runInit({ cwd, force: true });

    expect(readFileSync(path.join(cwd, DEBUG_LAUNCHER_REL), "utf8")).toBe(DEBUG_LAUNCHER_SOURCE);
    expect(result.written).not.toContain(DEBUG_LAUNCHER_REL);
    expect(result.warnings).toEqual([]);
  });

  for (const [name, source] of [
    ["an edited markerless launcher", 'console.log("custom launcher");\n'],
    [
      "a marked launcher with an edited body",
      DEBUG_LAUNCHER_SOURCE.replace("Bun.spawn", "Bun.spawm"),
    ],
  ] as const) {
    test(`--force preserves ${name} and explains the skip`, () => {
      touch("game.project", "[project]\n");
      mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
      touch(DEBUG_LAUNCHER_REL, source);

      const result = runInit({ cwd, force: true });

      expect(readFileSync(path.join(cwd, DEBUG_LAUNCHER_REL), "utf8")).toBe(source);
      expect(result.written).not.toContain(DEBUG_LAUNCHER_REL);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain(DEBUG_LAUNCHER_REL);
      expect(result.warnings[0]).toContain("normalized-content checksum");
      expect(result.warnings[0]).toContain("was preserved");
      expect(result.warnings[0]).toContain("defold-typescript setup-debug");
    });
  }

  test("adds no configuration to a launch.json holding only the user's own", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const userConfig = { name: "My Launcher", type: "node", request: "launch" };
    const seeded = { version: "0.2.0", configurations: [userConfig] };
    touch(".vscode/launch.json", `${JSON.stringify(seeded, null, 2)}\n`);

    const result = runInit({ cwd, force: true });

    const configs = readJson(".vscode/launch.json").configurations as Array<
      Record<string, unknown>
    >;
    expect(configs).toEqual([userConfig]);
    expect(result.written).not.toContain(".vscode/launch.json");
  });

  const RELEASED_LAUNCH_SPELLING = {
    name: "Defold: Debug (TypeScript)",
    type: "lua-local",
    request: "launch",
    program: { command: "bun" },
    scriptFiles: ["src/**/*.ts.script"],
    scriptRoots: [".", "src"],
  };

  function seedStaleLaunch(extra: Record<string, unknown> = {}): void {
    touch("game.project", "[project]\n");
    touch(
      "tsconfig.json",
      `${JSON.stringify(
        { compilerOptions: { outDir: "dist" }, include: ["game/**/*.ts"] },
        null,
        2,
      )}\n`,
    );
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    touch(
      ".vscode/launch.json",
      `${JSON.stringify(
        {
          version: "0.2.0",
          configurations: [{ ...RELEASED_LAUNCH_SPELLING, ...extra }],
        },
        null,
        2,
      )}\n`,
    );
  }

  function ourLaunchConfig(): Record<string, unknown> {
    const configs = readJson(".vscode/launch.json").configurations as Array<
      Record<string, unknown>
    >;
    const ours = configs.find((c) => c.name === "Defold: Debug (TypeScript)");
    expect(ours).toBeDefined();
    return ours as Record<string, unknown>;
  }

  test("rewrites stale scriptFiles/scriptRoots to the values the configuration derives", () => {
    seedStaleLaunch();

    const result = runInit({ cwd, force: true });

    const derived = debugLaunchConfig({
      outDir: "dist",
      include: ["game/**/*.ts", SCENE_ADDRESSES_DECLARATION],
    });
    const ours = ourLaunchConfig();
    expect(ours.scriptFiles).toEqual(derived.scriptFiles);
    expect(ours.scriptRoots).toEqual(derived.scriptRoots);
    expect(ours.scriptRoots).toContain("game");
    expect(result.written).toContain(".vscode/launch.json");
    expect(existsSync(path.join(cwd, ".vscode", "defold-debug.ts"))).toBe(false);
  });

  test("the rewrite keeps user-added keys on our config and a user's own configuration", () => {
    seedStaleLaunch({ stopOnEntry: true, myField: "mine" });
    const userConfig = { name: "My Launcher", type: "node", request: "launch", verbose: true };
    const launch = readJson(".vscode/launch.json");
    (launch.configurations as unknown[]).push(userConfig);
    touch(".vscode/launch.json", `${JSON.stringify(launch, null, 2)}\n`);

    runInit({ cwd, force: true });

    const ours = ourLaunchConfig();
    expect(ours.stopOnEntry).toBe(true);
    expect(ours.myField).toBe("mine");
    const configs = readJson(".vscode/launch.json").configurations as Array<
      Record<string, unknown>
    >;
    expect(configs.find((c) => c.name === "My Launcher")).toEqual(userConfig);
  });

  test("a launch.json already carrying the derived fields reports no write", () => {
    seedStaleLaunch();
    runInit({ cwd, force: true });
    const launchPath = path.join(cwd, ".vscode", "launch.json");
    const annotated = JSON.stringify(readJson(".vscode/launch.json"), null, 4).replace(
      "{\n",
      "{\n    // the debug launcher, annotated by hand\n",
    );
    touch(".vscode/launch.json", `${annotated}\n`);
    const launchBytes = readFileSync(launchPath, "utf8");

    const second = runInit({ cwd, force: true });

    expect(second.written).not.toContain(".vscode/launch.json");
    expect(readFileSync(launchPath, "utf8")).toBe(launchBytes);
  });

  test("refuses an already-scaffolded project without --force and leaves launch.json alone", () => {
    seedStaleLaunch();

    expect(() => runInit({ cwd })).toThrow(/tsconfig\.json.*--force/s);

    const ours = ourLaunchConfig();
    expect(ours.scriptFiles).toEqual(RELEASED_LAUNCH_SPELLING.scriptFiles);
    expect(ours.scriptRoots).toEqual(RELEASED_LAUNCH_SPELLING.scriptRoots);
  });
});

describe("runInit (.vscode script snippets)", () => {
  const SNIPPETS_REL = ".vscode/defold-typescript.code-snippets";

  interface Snippet {
    scope: string;
    prefix: string;
    body: string[];
    description?: string;
  }

  function readSnippets(): Record<string, Snippet> {
    return JSON.parse(readFileSync(path.join(cwd, SNIPPETS_REL), "utf8"));
  }

  function snippetOf(snippets: Record<string, Snippet>, key: string): Snippet {
    const snippet = snippets[key];
    if (!snippet) {
      throw new Error(`missing snippet: ${key}`);
    }
    return snippet;
  }

  const EXPECTED_KEYS = [
    "Defold script (inferred self)",
    "Defold script (typed self)",
    "Defold GUI script (inferred self)",
    "Defold GUI script (typed self)",
    "Defold render script (inferred self)",
    "Defold render script (typed self)",
  ];

  test("new-project mode writes a snippet file with exactly the six expected keys", () => {
    runInit({ cwd });

    expect(existsSync(path.join(cwd, SNIPPETS_REL))).toBe(true);
    const snippets = readSnippets();
    expect(Object.keys(snippets).sort()).toEqual([...EXPECTED_KEYS].sort());
  });

  test("add-TS mode also writes the snippet file", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    expect(existsSync(path.join(cwd, SNIPPETS_REL))).toBe(true);
    expect(Object.keys(readSnippets()).sort()).toEqual([...EXPECTED_KEYS].sort());
  });

  test("inline snippets call the bare factory with no <Self> argument", () => {
    runInit({ cwd });
    const snippets = readSnippets();

    const inline = (key: string) => snippetOf(snippets, key).body.join("\n");
    expect(inline("Defold script (inferred self)")).toContain("defineScript(");
    expect(inline("Defold GUI script (inferred self)")).toContain("defineGuiScript(");
    expect(inline("Defold render script (inferred self)")).toContain("defineRenderScript(");
    for (const key of [
      "Defold script (inferred self)",
      "Defold GUI script (inferred self)",
      "Defold render script (inferred self)",
    ]) {
      expect(inline(key)).not.toContain("<Self>");
    }
  });

  test("typed snippets declare a Self type and parameterize the factory with it", () => {
    runInit({ cwd });
    const snippets = readSnippets();

    const typed = (key: string) => snippetOf(snippets, key).body.join("\n");
    expect(typed("Defold script (typed self)")).toContain("type Self");
    expect(typed("Defold script (typed self)")).toContain("defineScript<Self>");
    expect(typed("Defold GUI script (typed self)")).toContain("defineGuiScript<Self>");
    expect(typed("Defold render script (typed self)")).toContain("defineRenderScript<Self>");
  });

  test("every snippet's init takes `self` (the property channel) so users see it is available", () => {
    runInit({ cwd });
    const snippets = readSnippets();

    for (const key of EXPECTED_KEYS) {
      const body = snippetOf(snippets, key).body.join("\n");
      // Anchored on the indented `init(` opener so a comment that happens to
      // mention `init` (e.g. the learn-more line) does not satisfy it. The
      // typed variant adds a `: Self` return annotation between `self` and
      // `{`, so the body matcher only pins the parameter list.
      expect(body).toMatch(/^ {2}init\(self\)/m);
    }
  });

  test("typed snippets annotate init's return as Self, pinning the typed return the factory checks against", () => {
    runInit({ cwd });
    const snippets = readSnippets();

    for (const key of [
      "Defold script (typed self)",
      "Defold GUI script (typed self)",
      "Defold render script (typed self)",
    ]) {
      const body = snippetOf(snippets, key).body.join("\n");
      expect(body).toMatch(/^ {2}init\(self\): Self \{/m);
    }

    for (const key of [
      "Defold script (inferred self)",
      "Defold GUI script (inferred self)",
      "Defold render script (inferred self)",
    ]) {
      const body = snippetOf(snippets, key).body.join("\n");
      // The inferred variant lets the return type be solved from the literal,
      // so the explicit `: Self` annotation would be a lie and must not appear.
      expect(body).not.toMatch(/^ {2}init\(self\): /m);
    }
  });

  test("render snippets keep on_message but omit on_input", () => {
    runInit({ cwd });
    const snippets = readSnippets();

    for (const key of [
      "Defold render script (inferred self)",
      "Defold render script (typed self)",
    ]) {
      const body = snippetOf(snippets, key).body.join("\n");
      expect(body).toContain("on_message");
      expect(body).not.toContain("on_input");
    }
  });

  test("every snippet imports its factory on the first line and scopes to typescript", () => {
    runInit({ cwd });
    const snippets = readSnippets();

    const factoryFor: Record<string, string> = {
      "Defold script (inferred self)": "defineScript",
      "Defold script (typed self)": "defineScript",
      "Defold GUI script (inferred self)": "defineGuiScript",
      "Defold GUI script (typed self)": "defineGuiScript",
      "Defold render script (inferred self)": "defineRenderScript",
      "Defold render script (typed self)": "defineRenderScript",
    };

    for (const [key, factory] of Object.entries(factoryFor)) {
      const snippet = snippetOf(snippets, key);
      expect(snippet.scope).toBe("typescript");
      expect(snippet.body[0]).toBe(`import { ${factory} } from "@defold-typescript/types";`);
    }
  });

  test("merges into an existing snippet file, preserving user keys and never clobbering ours", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const userSnippet = {
      scope: "typescript",
      prefix: "my-thing",
      body: ["// user snippet"],
    };
    touch(
      SNIPPETS_REL,
      `${JSON.stringify(
        {
          "My snippet": userSnippet,
          "Defold script (inferred self)": userSnippet,
        },
        null,
        2,
      )}\n`,
    );

    const result = runInit({ cwd });

    const snippets = readSnippets();
    expect(snippets["My snippet"]).toEqual(userSnippet);
    expect(snippets["Defold script (inferred self)"]).toEqual(userSnippet);
    expect(Object.keys(snippets).sort()).toEqual([...EXPECTED_KEYS, "My snippet"].sort());
    expect(result.written).not.toContain(SNIPPETS_REL);
  });

  test("leaves an unparseable snippet file untouched", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const garbage = "definitely not json {{{\n";
    touch(SNIPPETS_REL, garbage);

    runInit({ cwd });

    expect(readFileSync(path.join(cwd, SNIPPETS_REL), "utf8")).toBe(garbage);
  });

  test("--force refreshes a stale owned key to its canonical prefix", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const key = "Defold script (inferred self)";
    const canonical = VSCODE_SNIPPETS_CONTENT[key];
    if (!canonical) {
      throw new Error(`missing canonical snippet: ${key}`);
    }
    const stale = { ...canonical, prefix: "defold-script" };
    touch(SNIPPETS_REL, `${JSON.stringify({ [key]: stale }, null, 2)}\n`);

    const result = runInit({ cwd, force: true });

    const snippets = readSnippets();
    expect(snippetOf(snippets, key).prefix).toBe(canonical.prefix);
    expect(canonical.prefix).toBe("def-ts-defineScript-inferred-self");
    expect(result.written).toContain(SNIPPETS_REL);
  });

  test("--force preserves a user's own snippet key while refreshing owned keys", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const staleKey = "Defold script (inferred self)";
    const stale = { ...VSCODE_SNIPPETS_CONTENT[staleKey], prefix: "defold-script" };
    const userSnippet = {
      scope: "typescript",
      prefix: "my-thing",
      body: ["// user snippet"],
    };
    touch(
      SNIPPETS_REL,
      `${JSON.stringify({ "My snippet": userSnippet, [staleKey]: stale }, null, 2)}\n`,
    );

    runInit({ cwd, force: true });

    const snippets = readSnippets();
    expect(snippets["My snippet"]).toEqual(userSnippet);
    for (const key of EXPECTED_KEYS) {
      expect(snippets[key]).toEqual(VSCODE_SNIPPETS_CONTENT[key] as unknown as Snippet);
    }
  });

  test("--force is idempotent on an already-canonical snippet file", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    touch(SNIPPETS_REL, `${JSON.stringify(VSCODE_SNIPPETS_CONTENT, null, 2)}\n`);
    const before = readFileSync(path.join(cwd, SNIPPETS_REL), "utf8");

    const result = runInit({ cwd, force: true });

    expect(readFileSync(path.join(cwd, SNIPPETS_REL), "utf8")).toBe(before);
    expect(result.written).not.toContain(SNIPPETS_REL);
  });

  test("--force leaves an unparseable snippet file untouched", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const garbage = "definitely not json {{{\n";
    touch(SNIPPETS_REL, garbage);

    expect(() => runInit({ cwd, force: true })).not.toThrow();

    expect(readFileSync(path.join(cwd, SNIPPETS_REL), "utf8")).toBe(garbage);
  });

  test("script snippets emit every lifecycle hook; gui omits fixed/late_update; render emits only the hooks the engine calls", () => {
    runInit({ cwd });
    const snippets = readSnippets();

    for (const key of ["Defold script (inferred self)", "Defold script (typed self)"]) {
      const body = snippetOf(snippets, key).body.join("\n");
      for (const hook of SCRIPT_HOOK_NAMES) {
        expect(body).toContain(`${hook}(`);
      }
    }

    const guiOmitted = new Set(["fixed_update", "late_update"]);
    for (const key of ["Defold GUI script (inferred self)", "Defold GUI script (typed self)"]) {
      const body = snippetOf(snippets, key).body.join("\n");
      for (const hook of SCRIPT_HOOK_NAMES) {
        if (guiOmitted.has(hook)) {
          expect(body).not.toContain(`${hook}(`);
        } else {
          expect(body).toContain(`${hook}(`);
        }
      }
      expect(body).toContain("on_input(");
    }

    const renderOmitted = new Set(["on_input", "final", "fixed_update", "late_update"]);
    for (const key of [
      "Defold render script (inferred self)",
      "Defold render script (typed self)",
    ]) {
      const body = snippetOf(snippets, key).body.join("\n");
      for (const hook of SCRIPT_HOOK_NAMES) {
        if (renderOmitted.has(hook)) {
          expect(body).not.toContain(`${hook}(`);
        } else {
          expect(body).toContain(`${hook}(`);
        }
      }
    }
  });

  test("gui snippets omit fixed_update and late_update but keep on_input", () => {
    runInit({ cwd });
    const snippets = readSnippets();

    for (const key of ["Defold GUI script (inferred self)", "Defold GUI script (typed self)"]) {
      const body = snippetOf(snippets, key).body.join("\n");
      expect(body).not.toContain("fixed_update(");
      expect(body).not.toContain("late_update(");
      expect(body).toContain("on_input(");
    }
  });

  test("every emitted hook is preceded by a learn-more comment", () => {
    runInit({ cwd });
    const snippets = readSnippets();
    const hookNames: readonly string[] = SCRIPT_HOOK_NAMES;

    for (const key of EXPECTED_KEYS) {
      const lines = snippetOf(snippets, key).body;
      lines.forEach((line, i) => {
        const name = line.match(/^ {2}(\w+)\(/)?.[1];
        if (name && hookNames.includes(name)) {
          expect(lines[i - 1]?.trim().startsWith("//")).toBe(true);
        }
      });
    }
  });
});

describe("runInit (scaffolds .vscode/tasks.json build/watch tasks)", () => {
  function readTasks(dir: string): Record<string, unknown> {
    return parseJsoncObject(
      readFileSync(path.join(dir, ".vscode", "tasks.json"), "utf8"),
      "tasks.json",
    );
  }

  function labelsOf(tasks: Record<string, unknown>): string[] {
    return (tasks.tasks as Record<string, unknown>[]).map((t) => String(t.label));
  }

  test("a fresh new-project init writes both managed tasks and the problem matcher", () => {
    runInit({ cwd });
    const tasks = readTasks(cwd);
    expect(labelsOf(tasks)).toEqual(
      expect.arrayContaining(["defold-typescript: build", "defold-typescript: watch"]),
    );
    const build = (tasks.tasks as Record<string, unknown>[]).find(
      (t) => t.label === "defold-typescript: build",
    );
    const matcher = (build as Record<string, unknown>).problemMatcher as Record<string, unknown>;
    expect((matcher.pattern as Record<string, unknown>).regexp).toBeTruthy();
  });

  test("preserves an existing user deploy task and merges in the managed tasks", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    writeFileSync(
      path.join(cwd, ".vscode", "tasks.json"),
      '{\n  // user task\n  "version": "2.0.0",\n  "tasks": [{ "label": "deploy" }]\n}\n',
    );
    runInit({ cwd });
    const labels = labelsOf(readTasks(cwd));
    expect(labels).toContain("deploy");
    expect(labels).toContain("defold-typescript: build");
    expect(labels).toContain("defold-typescript: watch");
  });

  test("a second init does not duplicate the managed tasks", () => {
    runInit({ cwd });
    runInit({ cwd, force: true });
    const labels = labelsOf(readTasks(cwd));
    expect(labels.filter((l) => l === "defold-typescript: build")).toHaveLength(1);
    expect(labels.filter((l) => l === "defold-typescript: watch")).toHaveLength(1);
  });
});

describe("runInit (skips user-authored entry files)", () => {
  const write = (rel: string, contents = ""): void => {
    const abs = path.join(cwd, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, contents);
  };
  const REF_COLLECTION = 'embedded_instances {\n  component: "/src/main.ts.script"\n}\n';
  const NONREF_COLLECTION = 'embedded_instances {\n  component: "/main/logic.script"\n}\n';

  test("(a) new-project both signals under --force skips both entry files, keeps user files", () => {
    write("src/foo.ts", "// user script\n");
    write("levels/level.collection", 'name: "level"\n');

    const result = runInit({ cwd, force: true });

    expect(result.written).not.toContain("main/main.collection");
    expect(result.written).not.toContain("src/main.ts");
    expect(existsSync(path.join(cwd, "main", "main.collection"))).toBe(false);
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(false);
    expect(readFileSync(path.join(cwd, "src", "foo.ts"), "utf8")).toBe("// user script\n");
    expect(readFileSync(path.join(cwd, "levels", "level.collection"), "utf8")).toBe(
      'name: "level"\n',
    );
    // game.project is still synthesized; only the entry files are skipped.
    expect(result.written).toContain("game.project");
  });

  test("(b) new-project with a single signal under --force still writes both entry files", () => {
    // only a *.collection present
    write("levels/level.collection", 'name: "level"\n');
    const collOnly = runInit({ cwd, force: true });
    expect(collOnly.written).toContain("main/main.collection");
    expect(collOnly.written).toContain("src/main.ts");
    expect(existsSync(path.join(cwd, "main", "main.collection"))).toBe(true);
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(true);

    // only a *.ts present, in a fresh tempdir
    const tsOnlyDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-init-tsonly-"));
    try {
      writeFileSync(path.join(tsOnlyDir, "foo.ts"), "// user\n");
      const tsOnly = runInit({ cwd: tsOnlyDir, force: true });
      expect(tsOnly.written).toContain("main/main.collection");
      expect(tsOnly.written).toContain("src/main.ts");
      expect(existsSync(path.join(tsOnlyDir, "main", "main.collection"))).toBe(true);
      expect(existsSync(path.join(tsOnlyDir, "src", "main.ts"))).toBe(true);
    } finally {
      rmSync(tsOnlyDir, { recursive: true, force: true });
    }
  });

  test("(c) new-project with neither signal writes both entry files (greenfield)", () => {
    const result = runInit({ cwd });

    expect(result.written).toContain("main/main.collection");
    expect(result.written).toContain("src/main.ts");
    expect(existsSync(path.join(cwd, "main", "main.collection"))).toBe(true);
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(true);
  });

  test("(g) --force is not a clobber signal: both signals still skip, user files byte-identical", () => {
    const userTs = "// user main\nprint(1)\n";
    const userColl = 'name: "level"\n';
    write("src/main.ts", userTs);
    write("levels/level.collection", userColl);

    const result = runInit({ cwd, force: true });

    expect(result.written).not.toContain("main/main.collection");
    expect(result.written).not.toContain("src/main.ts");
    expect(readFileSync(path.join(cwd, "src", "main.ts"), "utf8")).toBe(userTs);
    expect(readFileSync(path.join(cwd, "levels", "level.collection"), "utf8")).toBe(userColl);
    expect(existsSync(path.join(cwd, "main", "main.collection"))).toBe(false);
  });

  test("(d) existing greenfield-scaffold shape writes src/main.ts", () => {
    write("game.project", "[project]\n");
    write("main/main.collection", REF_COLLECTION);

    const result = runInit({ cwd });

    expect(result.written).toContain("src/main.ts");
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(true);
    expect(readFileSync(path.join(cwd, "src", "main.ts"), "utf8")).toContain("defineScript");
  });

  test("(e) existing collection not referencing our script: src/main.ts not written", () => {
    write("game.project", "[project]\n");
    write("main/main.collection", NONREF_COLLECTION);

    const result = runInit({ cwd });

    expect(result.written).not.toContain("src/main.ts");
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(false);
    // managed config is still refreshed.
    expect(result.written).toContain("tsconfig.json");
  });

  test("(f) existing greenfield collection but an extra *.collection: src/main.ts not written", () => {
    write("game.project", "[project]\n");
    write("main/main.collection", REF_COLLECTION);
    write("levels/level.collection", 'name: "level"\n');

    const result = runInit({ cwd });

    expect(result.written).not.toContain("src/main.ts");
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(false);
  });

  test("(h) --force refreshes managed config yet preserves the anti-clobber carve-out", () => {
    write("game.project", "[project]\n");
    write("main/main.collection", REF_COLLECTION);
    write("levels/level.collection", 'name: "level"\n');

    const result = runInit({ cwd, force: true });

    expect(result.written).not.toContain("src/main.ts");
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(false);
    expect(result.written).toContain("tsconfig.json");
  });
});

describe("runInit (merges an existing tsconfig)", () => {
  const PLUGIN = "@defold-typescript/tstl-plugin";

  // Mirrors what `resolve` leaves on disk: additive `typeRoots`/`types` and a
  // pinned engine surface that `init --force` must not clobber.
  const RESOLVE_SHAPED = {
    compilerOptions: {
      strict: false,
      typeRoots: [".defold-types"],
      types: ["defold-1.12.4", "extensions", "libraries"],
      plugins: [{ name: "user-plugin" }],
    },
    include: ["game/**/*.ts"],
  };

  function seedExistingTsconfig(tsconfig: unknown): void {
    touch("game.project", "[project]\n");
    touch("tsconfig.json", `${JSON.stringify(tsconfig, null, 2)}\n`);
  }

  function seedUserAuthoredSources(): void {
    mkdirSync(path.join(cwd, "game"), { recursive: true });
    writeFileSync(path.join(cwd, "game", "world.collection"), 'name: "world"\n');
    writeFileSync(path.join(cwd, "game", "player.ts"), "// user code\n");
  }

  function readTsconfig(): {
    compilerOptions: {
      strict?: boolean;
      noEmit?: boolean;
      typeRoots?: string[];
      types?: string[];
      plugins?: Array<{ name: string }>;
    };
    include?: string[];
    exclude?: string[];
  } {
    return JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8"));
  }

  test("preserves typeRoots from an existing tsconfig", () => {
    seedExistingTsconfig(RESOLVE_SHAPED);
    runInit({ cwd, force: true });
    expect(readTsconfig().compilerOptions.typeRoots).toEqual([".defold-types"]);
  });

  test("preserves an existing types array verbatim and does not re-add the default entrypoint", () => {
    seedExistingTsconfig(RESOLVE_SHAPED);
    runInit({ cwd, force: true });
    expect(readTsconfig().compilerOptions.types).toEqual([
      "defold-1.12.4",
      "extensions",
      "libraries",
    ]);
  });

  test("unions the tstl-plugin into existing plugins exactly once", () => {
    seedExistingTsconfig(RESOLVE_SHAPED);
    runInit({ cwd, force: true });
    const plugins = readTsconfig().compilerOptions.plugins ?? [];
    expect(plugins).toContainEqual({ name: "user-plugin" });
    expect(plugins.filter((p) => p.name === PLUGIN)).toHaveLength(1);
  });

  test("preserves a user base-option override", () => {
    seedExistingTsconfig(RESOLVE_SHAPED);
    runInit({ cwd, force: true });
    expect(readTsconfig().compilerOptions.strict).toBe(false);
  });

  test("adds noEmit to an existing tsconfig that sets none", () => {
    seedExistingTsconfig(RESOLVE_SHAPED);
    runInit({ cwd, force: true });
    expect(readTsconfig().compilerOptions.noEmit).toBe(true);
  });

  test("preserves a user noEmit override", () => {
    seedExistingTsconfig({
      ...RESOLVE_SHAPED,
      compilerOptions: { ...RESOLVE_SHAPED.compilerOptions, noEmit: false },
    });
    runInit({ cwd, force: true });
    expect(readTsconfig().compilerOptions.noEmit).toBe(false);
  });

  test("preserves an existing include and appends the scene-address declaration", () => {
    seedExistingTsconfig(RESOLVE_SHAPED);
    runInit({ cwd, force: true });
    expect(readTsconfig().include).toEqual(["game/**/*.ts", SCENE_ADDRESSES_DECLARATION]);
  });

  test("appends the declaration after a hand-edited include, preserving every user pattern", () => {
    seedExistingTsconfig({
      compilerOptions: { types: ["defold-1.12.4"] },
      include: ["src/**/*.ts", "shared/**/*.ts"],
    });

    runInit({ cwd, force: true });

    expect(readTsconfig().include).toEqual([
      "src/**/*.ts",
      "shared/**/*.ts",
      SCENE_ADDRESSES_DECLARATION,
    ]);
  });

  test("does not duplicate the declaration when the include already carries it", () => {
    seedExistingTsconfig({
      compilerOptions: { types: ["defold-1.12.4"] },
      include: ["src/**/*.ts", SCENE_ADDRESSES_DECLARATION],
    });

    runInit({ cwd, force: true });

    expect(readTsconfig().include).toEqual(["src/**/*.ts", SCENE_ADDRESSES_DECLARATION]);
  });

  test("never adds src/main.ts to exclude for a user-authored project; preserves user exclude", () => {
    seedExistingTsconfig({
      compilerOptions: { types: ["defold-1.12.4"] },
      include: ["game/**/*.ts"],
      exclude: ["dist"],
    });
    seedUserAuthoredSources();

    runInit({ cwd, force: true });

    const exclude = readTsconfig().exclude ?? [];
    expect(exclude).toContain("dist");
    expect(exclude).not.toContain("src/main.ts");
  });

  test("self-heals a tool-added src/main.ts exclude when it was the sole entry, leaving the test folder", () => {
    seedExistingTsconfig({
      compilerOptions: { types: ["defold-1.12.4"] },
      include: ["src/**/*.ts"],
      exclude: ["src/main.ts"],
    });

    runInit({ cwd, force: true });

    expect(readTsconfig().exclude).toEqual(["src/test"]);
  });

  test("self-heals a tool-added src/main.ts exclude while preserving sibling excludes", () => {
    seedExistingTsconfig({
      compilerOptions: { types: ["defold-1.12.4"] },
      include: ["src/**/*.ts"],
      exclude: ["dist", "src/main.ts"],
    });

    runInit({ cwd, force: true });

    expect(readTsconfig().exclude).toEqual(["dist", "src/test"]);
  });

  test("keeps a collection-wired src/main.ts in the program (never excluded)", () => {
    seedExistingTsconfig({
      compilerOptions: { types: ["defold-1.12.4"] },
      include: ["src/**/*.ts"],
    });
    mkdirSync(path.join(cwd, "main"), { recursive: true });
    writeFileSync(
      path.join(cwd, "main", "main.collection"),
      'components {\n  id: "main"\n  component: "/src/main.ts.script"\n}\n',
    );
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src", "main.ts"), "// entry\n");
    writeFileSync(path.join(cwd, "src", "helper.ts"), "// sibling\n");

    runInit({ cwd, force: true });

    const exclude = readTsconfig().exclude ?? [];
    expect(exclude).not.toContain("src/main.ts");
  });

  test("fresh directory still writes the managed defaults and excludes only src/test", () => {
    touch("game.project", "[project]\n");
    runInit({ cwd });
    const tsconfig = readTsconfig();
    expect(tsconfig.compilerOptions.types).toEqual(["@defold-typescript/types"]);
    expect(tsconfig.compilerOptions.plugins).toContainEqual({ name: PLUGIN });
    expect(tsconfig.include).toEqual(["src/**/*.ts", SCENE_ADDRESSES_DECLARATION]);
    expect(tsconfig.exclude).toEqual(["src/test"]);
  });

  test("reports the resolved starter as skipped with a reason for a user-authored project", () => {
    seedExistingTsconfig({ compilerOptions: {}, include: ["game/**/*.ts"] });
    seedUserAuthoredSources();

    const result = runInit({ cwd, force: true });

    const op = result.operations.find((o) => o.target === "game/main.ts");
    expect(op?.status).toBe("skipped");
    expect((op?.detail ?? "").length).toBeGreaterThan(0);
  });

  test("reports the tsconfig as merged when one already exists", () => {
    seedExistingTsconfig(RESOLVE_SHAPED);
    const result = runInit({ cwd, force: true });
    const op = result.operations.find((o) => o.target === "tsconfig.json");
    expect(op?.status).toBe("merged");
  });

  test("reports the tsconfig as written for a fresh scaffold", () => {
    const result = runInit({ cwd });
    const op = result.operations.find((o) => o.target === "tsconfig.json");
    expect(op?.status).toBe("written");
  });
});

describe("runInit Bun checks", () => {
  const GUIDE = "node_modules/@defold-typescript/docs/guide/testing.md";

  // Versions one patch either side of the CLI's own pin, so the cases keep
  // their meaning across every later bump of it.
  function patchedBy(delta: number): string {
    const [major, minor, patch] = BUN_TYPES_VERSION.split(".").map(Number) as [
      number,
      number,
      number,
    ];
    return `${major}.${minor}.${patch + delta}`;
  }
  const OLDER = patchedBy(-1);
  const NEWER = patchedBy(1);

  function seed(pin: string): void {
    touch("game.project", "[project]\n");
    touch(
      "package.json",
      `${JSON.stringify({ name: "game", devDependencies: { "bun-types": pin } }, null, 2)}\n`,
    );
  }

  function bunWarnings(installedBun: string | null): string[] {
    const { warnings } = runInit({ cwd, force: true, installedBun });
    const found = warnings.filter((warning) => warning.startsWith("Bun"));
    for (const warning of found) {
      expect(warning.endsWith(GUIDE)).toBe(true);
    }
    return found;
  }

  function projectPin(): string {
    return JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8")).devDependencies[
      "bun-types"
    ];
  }

  test("an installed Bun older than the pin is named in one warning", () => {
    seed(OLDER);
    const [warning, ...rest] = bunWarnings(OLDER);
    expect(rest).toEqual([]);
    expect(warning).toContain(OLDER);
    expect(warning).toContain(BUN_TYPES_VERSION);
    expect(warning).toContain("bun upgrade");
    expect(warning).not.toContain("pins");
  });

  test("a bun-types pin that differs from the installed Bun is named, and the pin stays", () => {
    seed(OLDER);
    const [warning, ...rest] = bunWarnings(BUN_TYPES_VERSION);
    expect(rest).toEqual([]);
    expect(warning).toContain(`pins bun-types ${OLDER}`);
    expect(warning).not.toContain("bun upgrade");
    expect(projectPin()).toBe(OLDER);
  });

  test("a newer Bun with an older pin is named for the pin only", () => {
    seed(BUN_TYPES_VERSION);
    const [warning, ...rest] = bunWarnings(NEWER);
    expect(rest).toEqual([]);
    expect(warning).toContain(`pins bun-types ${BUN_TYPES_VERSION}`);
    expect(warning).toContain(NEWER);
    expect(warning).not.toContain("bun upgrade");
    expect(warning).not.toContain("older");
  });

  test("a newer Bun with a matching pin raises no warning", () => {
    seed(NEWER);
    expect(bunWarnings(NEWER)).toEqual([]);
  });

  test.each(["^1.4.0", "latest"])("a %s pin skips the pin check", (pin) => {
    seed(pin);
    expect(bunWarnings(NEWER)).toEqual([]);
    expect(projectPin()).toBe(pin);
  });

  test("no Bun installed raises no Bun warning", () => {
    seed(OLDER);
    expect(bunWarnings(null)).toEqual([]);
  });

  test("a test/ or tests/ folder holding Bun tests is named once", () => {
    touch("game.project", "[project]\n");
    mkdirSync(path.join(cwd, "test"));
    mkdirSync(path.join(cwd, "scripts"));
    touch("test/helpers.ts", "export {};\n");
    touch("scripts/pack.test.ts", "export {};\n");
    const folderWarnings = (): string[] =>
      runInit({ cwd, force: true, installedBun: null }).warnings.filter((warning) =>
        warning.startsWith("test/"),
      );

    expect(folderWarnings()).toEqual([]);

    touch("test/a.test.ts", "export {};\n");
    mkdirSync(path.join(cwd, "tests", "x"), { recursive: true });
    touch("tests/x/y_spec.ts", "export {};\n");
    const [warning, ...rest] = folderWarnings();
    expect(rest).toEqual([]);
    expect(warning).toContain("tests/");
    expect(warning).toContain("src/test/");
    expect(warning?.endsWith(GUIDE)).toBe(true);
  });
});

describe("runInit (configs with comments and inherited settings)", () => {
  const PLUGIN = "@defold-typescript/tstl-plugin";

  function write(rel: string, contents: string | object, root = cwd): void {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(
      full,
      typeof contents === "string" ? contents : `${JSON.stringify(contents, null, 2)}\n`,
    );
  }

  function read(rel: string): string {
    return readFileSync(path.join(cwd, rel), "utf8");
  }

  // TypeScript's own reading of the root, with the real `readDirectory`, is the
  // judge of what a merged config selects and sets.
  function parsedRoot(root = cwd): ts.ParsedCommandLine {
    const parsed = ts.getParsedCommandLineOfConfigFile(
      path.join(root, "tsconfig.json"),
      {},
      { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
    );
    if (parsed === undefined) {
      throw new Error("tsconfig.json did not parse");
    }
    return parsed;
  }

  function selected(root = cwd): string[] {
    return parsedRoot(root).fileNames.map((file) => toPosixSeparators(path.relative(root, file)));
  }

  test("a root tsconfig with a comment keeps it, its trailing comma, extends, references and files", () => {
    touch("game.project", "[project]\n");
    write("base.json", { compilerOptions: { strict: true } });
    write(
      "tsconfig.json",
      [
        "// project config",
        "{",
        '  "extends": "./base.json",',
        '  "references": [{ "path": "./tools" }],',
        '  "files": ["types/extra.d.ts"],',
        '  "compilerOptions": { "strict": true },',
        '  "include": ["src/**/*.ts"],',
        "}",
        "",
      ].join("\n"),
    );

    runInit({ cwd, force: true });

    const text = read("tsconfig.json");
    expect(text.startsWith("// project config\n{\n")).toBe(true);
    expect(text).toMatch(/,\n\}\n$/);
    const own = parseJsoncObject(text, "tsconfig.json");
    expect(own.extends).toBe("./base.json");
    expect(own.references).toEqual([{ path: "./tools" }]);
    expect(own.files).toEqual(["types/extra.d.ts"]);
    expect(own.include).toEqual(["src/**/*.ts", SCENE_ADDRESSES_DECLARATION]);
  });

  test("inherited include and exclude survive init --force", () => {
    touch("game.project", "[project]\n");
    write("base.json", { include: ["game/**/*.ts"], exclude: ["game/wip"] });
    write("tsconfig.json", { extends: "./base.json" });
    write("game/main.ts", "export {};\n");
    write("game/wip/x.ts", "export {};\n");

    const result = runInit({ cwd, force: true });

    const files = selected();
    expect(files).toContain("game/main.ts");
    expect(files).not.toContain("game/wip/x.ts");
    expect(files).not.toContain("src/test/env.d.ts");
    expect(result.operations.map((op) => op.target)).toContain("game/main.ts");
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(false);
  });

  test("inherited compiler options survive init --force", () => {
    touch("game.project", "[project]\n");
    write("base.json", {
      compilerOptions: { strict: false, target: "ES2020", plugins: [{ name: "user-plugin" }] },
    });
    write("tsconfig.json", { extends: "./base.json" });

    runInit({ cwd, force: true });

    const { options } = parsedRoot();
    expect(options.strict).toBe(false);
    expect(options.target).toBe(ts.ScriptTarget.ES2020);
    expect((options.plugins as Array<{ name: string }>).map((p) => p.name)).toEqual([
      "user-plugin",
      PLUGIN,
    ]);
    const own = parseJsoncObject(read("tsconfig.json"), "tsconfig.json") as {
      compilerOptions: Record<string, unknown>;
    };
    expect(own.compilerOptions).not.toHaveProperty("strict");
    expect(own.compilerOptions).not.toHaveProperty("target");
  });

  test("upgrade refreshes the debug launch config from an inherited outDir", () => {
    touch("game.project", "[project]\n");
    write("base.json", { compilerOptions: { outDir: "out" } });
    write("tsconfig.json", { extends: "./base.json" });
    write(".vscode/launch.json", {
      version: "0.2.0",
      configurations: [debugLaunchConfig({ outDir: undefined, include: [...DEFAULT_INCLUDE] })],
    });

    runInit({ cwd, force: true });

    const launch = JSON.parse(read(".vscode/launch.json")) as {
      configurations: Array<{ scriptFiles: string[] }>;
    };
    const expected = debugLaunchConfig({
      outDir: "out",
      include: [...DEFAULT_INCLUDE, SCENE_ADDRESSES_DECLARATION],
    });
    expect(launch.configurations[0]?.scriptFiles).toEqual(expected.scriptFiles);
    expect(expected.scriptFiles.every((pattern) => pattern.startsWith("out/"))).toBe(true);
  });

  test(`a ${CONFIG_DIR} include wires the same starter`, () => {
    const control = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-init-control-"));
    try {
      for (const [root, include] of [
        [cwd, `${CONFIG_DIR}/src/**/*.ts`],
        [control, "src/**/*.ts"],
      ] as const) {
        write("game.project", "[project]\n", root);
        write("tsconfig.json", { include: [include] }, root);
        runInit({ cwd: root, force: true });
      }
      expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(true);
      expect(existsSync(path.join(control, "src", "main.ts"))).toBe(true);
      expect(readdirSync(cwd)).not.toContain(CONFIG_DIR);
      expect(selected()).toEqual(selected(control));
    } finally {
      rmSync(control, { recursive: true, force: true });
    }
  });

  test("a comment inside or above an untouched user task survives adding the managed tasks", () => {
    touch("game.project", "[project]\n");
    const userTask = [
      "    // my lint task",
      "    {",
      '      "label": "lint", // run biome',
      '      "type": "shell",',
      '      "command": "bunx biome check"',
      "    }",
    ].join("\n");
    write(".vscode/tasks.json", `{\n  "version": "2.0.0",\n  "tasks": [\n${userTask}\n  ]\n}\n`);

    runInit({ cwd, force: true });

    const text = read(".vscode/tasks.json");
    expect(text).toContain(userTask);
    const labels = (
      parseJsoncObject(text, "tasks.json") as { tasks: Array<{ label: string }> }
    ).tasks.map((task) => task.label);
    expect(labels[0]).toBe("lint");
    expect(labels.length).toBeGreaterThan(1);
  });

  test("a commented settings.json keeps its comment through the merge", () => {
    touch("game.project", "[project]\n");
    write(".vscode/settings.json", '{\n  // editor font\n  "editor.fontSize": 14\n}\n');

    runInit({ cwd, force: true });

    const text = read(".vscode/settings.json");
    expect(text).toContain('  // editor font\n  "editor.fontSize": 14');
    expect(parseJsoncObject(text, "settings.json")["Lua.workspace.ignoreDir"]).toEqual(["src"]);
  });
});

// Quoted from `git show v0.36.0:packages/cli/src/init.ts` — the gitignore globs
// at `:50`-`:57`, the Biome includes at `:124` and `:130`-`:131`, and
// `Lua.workspace.ignoreDir` at `:180`. It is a snapshot of a released tag, so a
// real upgraded project carries exactly these lines on disk.
//
// Never edit it to match production. Production may grow past this set; it may
// not shrink below it, and noticing that shrink is the whole point of the
// literal standing apart from `RETIRED_MANAGED_ENTRIES`.
const V0_36_MANAGED_ENTRIES = {
  gitignore: [
    "src/**/*.ts.script",
    "src/**/*.ts.script.map",
    "src/**/*.ts.gui_script",
    "src/**/*.ts.gui_script.map",
    "src/**/*.ts.render_script",
    "src/**/*.ts.render_script.map",
    "src/**/*.lua",
    "src/**/*.lua.map",
  ],
  biomeIncludes: ["src/**/*.ts", "!src/**/*.lua", "!src/**/*.lua.map"],
  ignoreDir: ["src"],
} as const;

describe("managed scaffold rules derived from tsconfig include", () => {
  function readJson(rel: string): Record<string, unknown> {
    return parseJsoncObject(readFileSync(path.join(cwd, rel), "utf8"), rel);
  }

  function seed(rel: string, contents: string): void {
    mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true });
    writeFileSync(path.join(cwd, rel), contents);
  }

  // The v0.36.0 managed forms verbatim, as a project upgraded from that tag
  // still carries them on disk.
  function seedReleasedProject(): void {
    touch("game.project", "[project]\n");
    seed(
      "tsconfig.json",
      `${JSON.stringify({ compilerOptions: {}, include: ["game/**/*.ts"] })}\n`,
    );
    seed("game/main.ts", "// entry\n");
    seed(".gitignore", `${[...V0_36_MANAGED_ENTRIES.gitignore, "/dist"].join("\n")}\n`);
    seed(
      "biome.json",
      `${JSON.stringify(
        {
          $schema: BIOME_JSON_CONTENT.$schema,
          files: { includes: [...V0_36_MANAGED_ENTRIES.biomeIncludes, "custom/**/*.ts"] },
          linter: { rules: { preset: "recommended", style: { useConst: "error" } } },
        },
        null,
        2,
      )}\n`,
    );
    seed(
      ".vscode/settings.json",
      `${JSON.stringify(
        {
          "Lua.workspace.ignoreDir": [...V0_36_MANAGED_ENTRIES.ignoreDir, "build"],
          "editor.tabSize": 4,
        },
        null,
        2,
      )}\n`,
    );
  }

  test("a fresh scaffold ignores component output by suffix and every .lua.map, but not plain Lua", () => {
    touch("game.project", "[project]\n");

    runInit({ cwd });

    const lines = readFileSync(path.join(cwd, ".gitignore"), "utf8").split("\n");
    for (const suffix of [
      ".ts.script",
      ".ts.script.map",
      ".ts.gui_script",
      ".ts.gui_script.map",
      ".ts.render_script",
      ".ts.render_script.map",
      ".ts.editor_script",
      ".ts.editor_script.map",
    ]) {
      expect(lines).toContain(`**/*${suffix}`);
    }
    expect(lines.filter((line) => line.startsWith("src/"))).toEqual([]);
    expect(lines).toContain("**/*.lua.map");
    expect(lines.filter((line) => /^\*\*\/\*\.lua$/.test(line))).toEqual([]);
  });

  test("a plain re-init appends the editor-script and lua.map rules to an existing managed .gitignore", () => {
    touch("game.project", "[project]\n");
    // The managed lines a v0.62.0 scaffold wrote, quoted from that tag, plus one
    // line of the user's own.
    const seeded = [
      "node_modules",
      ".vscode/dmengine*",
      "**/*.ts.script",
      "**/*.ts.script.map",
      "**/*.ts.gui_script",
      "**/*.ts.gui_script.map",
      "**/*.ts.render_script",
      "**/*.ts.render_script.map",
      "/build",
      "/.internal",
      "/.editor_settings",
      "builtins/",
      ".DS_Store",
      "Thumbs.db",
      "/lib/defold_typescript/",
      "/dist",
    ];
    seed(".gitignore", `${seeded.join("\n")}\n`);

    runInit({ cwd });

    expect(readFileSync(path.join(cwd, ".gitignore"), "utf8")).toBe(
      `${[...seeded, "**/*.ts.editor_script", "**/*.ts.editor_script.map", "**/*.lua.map"].join("\n")}\n`,
    );
  });

  test("a re-init retires the released src-shaped rules and keeps everything else", () => {
    seedReleasedProject();

    runInit({ cwd, force: true });

    const gitignore = readFileSync(path.join(cwd, ".gitignore"), "utf8").split("\n");
    for (const line of V0_36_MANAGED_ENTRIES.gitignore) {
      expect(gitignore).not.toContain(line);
    }
    expect(gitignore).toContain("**/*.ts.script");
    expect(gitignore).toContain("/dist");

    const biome = readJson("biome.json") as {
      files: { includes: string[] };
      linter: { rules: { style?: { useConst?: string } } };
    };
    for (const entry of V0_36_MANAGED_ENTRIES.biomeIncludes) {
      expect(biome.files.includes).not.toContain(entry);
    }
    expect(biome.files.includes).toContain("game/**/*.ts");
    expect(biome.files.includes).toContain("custom/**/*.ts");
    expect(biome.linter.rules.style?.useConst).toBe("error");

    const settings = readJson(".vscode/settings.json");
    expect(settings["Lua.workspace.ignoreDir"]).toEqual(["build", "game"]);
    expect(settings["editor.tabSize"]).toBe(4);
  });

  test("a partial released set is the user's own and is left alone", () => {
    touch("game.project", "[project]\n");
    seed(
      "tsconfig.json",
      `${JSON.stringify({ compilerOptions: {}, include: ["game/**/*.ts"] })}\n`,
    );
    seed("game/main.ts", "// entry\n");
    seed(".gitignore", "src/**/*.lua\n");

    runInit({ cwd, force: true });

    expect(readFileSync(path.join(cwd, ".gitignore"), "utf8").split("\n")).toContain(
      "src/**/*.lua",
    );
  });

  test("a biome include holding the complete retired set plus a user pattern still migrates", () => {
    seedReleasedProject();

    runInit({ cwd, force: true });

    const biome = readJson("biome.json") as { files: { includes: string[] } };
    expect(biome.files.includes).toContain("custom/**/*.ts");
    expect(biome.files.includes).not.toContain("src/**/*.ts");
  });

  test("a biome.json carrying comments is reported and left byte-identical", () => {
    seedReleasedProject();
    const jsonc = `{\n  // hand-edited\n  "files": { "includes": ${JSON.stringify(V0_36_MANAGED_ENTRIES.biomeIncludes)} }\n}\n`;
    seed("biome.json", jsonc);
    seed(
      ".vscode/settings.json",
      `{\n  // hand-edited\n  "Lua.workspace.ignoreDir": ["src", "build"]\n}\n`,
    );

    const result = runInit({ cwd, force: true });

    expect(readFileSync(path.join(cwd, "biome.json"), "utf8")).toBe(jsonc);
    expect(result.warnings.some((w) => w.includes("biome.json"))).toBe(true);
    expect(readJson(".vscode/settings.json")["Lua.workspace.ignoreDir"]).toEqual(["build", "game"]);
  });

  test("a second re-init on the migrated project changes no byte", () => {
    seedReleasedProject();
    runInit({ cwd, force: true });
    const after = [".gitignore", "biome.json", ".vscode/settings.json"].map((rel) =>
      readFileSync(path.join(cwd, rel), "utf8"),
    );

    runInit({ cwd, force: true });

    expect(
      [".gitignore", "biome.json", ".vscode/settings.json"].map((rel) =>
        readFileSync(path.join(cwd, rel), "utf8"),
      ),
    ).toEqual(after);
  });

  test("a folder is claimed only when it holds no authored Lua", () => {
    touch("game.project", "[project]\n");
    seed(
      "tsconfig.json",
      `${JSON.stringify({ compilerOptions: {}, include: ["game/**/*.ts"] })}\n`,
    );
    seed("game/main.ts", "// entry\n");
    seed("game/helper.lua", "return {}\n");

    runInit({ cwd, force: true });

    expect(authoredLuaUnder(cwd, "game")).toBe(path.join("game", "helper.lua"));
    expect(readJson(".vscode/settings.json")["Lua.workspace.ignoreDir"]).toBeUndefined();

    writeFileSync(path.join(cwd, "game", "helper.lua"), `return {}\n${GENERATED_BANNER}\n`);
    rmSync(path.join(cwd, ".vscode", "settings.json"));

    runInit({ cwd, force: true });

    expect(authoredLuaUnder(cwd, "game")).toBeUndefined();
    expect(readJson(".vscode/settings.json")["Lua.workspace.ignoreDir"]).toEqual(["game"]);
  });

  test("sourceRootsFromInclude keeps wildcard roots under cwd, in include order", () => {
    expect(sourceRootsFromInclude(["src/**/*.ts", SCENE_ADDRESSES_DECLARATION])).toEqual(["src"]);
    expect(sourceRootsFromInclude(["game/**/*.ts", "shared/**/*.ts"])).toEqual(["game", "shared"]);
    expect(sourceRootsFromInclude(["game/**/*.ts", "game/**/*.tsx"])).toEqual(["game"]);
  });

  test("sourceRootsFromInclude keeps a root whose name merely begins with two periods", () => {
    expect(sourceRootsFromInclude(["..local/**/*.ts"])).toEqual(["..local"]);
    expect(sourceRootsFromInclude(["../shared/**/*.ts", "..local/**/*.ts"])).toEqual(["..local"]);
  });

  test("sourceRootsFromInclude rejects the project root, escapes, and absolute spellings", () => {
    for (const entry of [
      "**/*.ts",
      "./**/*.ts",
      "foo/../**/*.ts",
      "game/entry.ts",
      "../shared/**/*.ts",
      "/abs/**/*.ts",
      "C:\\proj\\**\\*.ts",
      "\\\\server\\share\\**\\*.ts",
      "..\\shared\\**\\*.ts",
    ]) {
      expect(sourceRootsFromInclude([entry])).toEqual([]);
    }
  });

  test("biomeIncludesFromInclude covers what the compiler reads, never empty", () => {
    expect(biomeIncludesFromInclude(["**/*.ts"])).toContain("**/*.ts");
    expect(biomeIncludesFromInclude(["game/entry.ts"])).toContain("game/entry.ts");
    expect(biomeIncludesFromInclude(["game/**/*.ts"])).toContain("!.defold-types");
    expect(biomeIncludesFromInclude(["game/**/*.ts"])).not.toContain("!.defold-types/**");
    for (const include of [["**/*.ts"], ["game/entry.ts"]]) {
      expect(sourceRootsFromInclude(include)).toEqual([]);
      expect(biomeIncludesFromInclude(include).length).toBeGreaterThan(0);
    }
  });
});

describe("resolveStarterTarget (the starter follows the configured include)", () => {
  test("the default include yields the src starter and the script the build emits", () => {
    expect(resolveStarterTarget({ outDir: undefined, include: [...DEFAULT_INCLUDE] })).toEqual({
      sourceRel: "src/main.ts",
      outputRel: "src/main.ts.script",
      componentPath: "/src/main.ts.script",
    });
  });

  test("a non-src include root moves the starter and its component path together", () => {
    expect(resolveStarterTarget({ outDir: undefined, include: ["game/**/*.ts"] })).toEqual({
      sourceRel: "game/main.ts",
      outputRel: "game/main.ts.script",
      componentPath: "/game/main.ts.script",
    });
  });

  test("the winner is include order, not sort order", () => {
    expect(
      resolveStarterTarget({ outDir: undefined, include: ["lib/**/*.ts", "app/**/*.ts"] }),
    ).toEqual({
      sourceRel: "lib/main.ts",
      outputRel: "lib/main.ts.script",
      componentPath: "/lib/main.ts.script",
    });
  });

  test("outDir relocates the output while the source stays under the include base", () => {
    expect(resolveStarterTarget({ outDir: "out", include: [...DEFAULT_INCLUDE] })).toEqual({
      sourceRel: "src/main.ts",
      outputRel: "out/main.ts.script",
      componentPath: "/out/main.ts.script",
    });
    expect(resolveStarterTarget({ outDir: "out", include: ["game/**/*.ts"] })).toEqual({
      sourceRel: "game/main.ts",
      outputRel: "out/main.ts.script",
      componentPath: "/out/main.ts.script",
    });
  });

  test("an exact-file include resolves exactly when it names the starter itself", () => {
    expect(resolveStarterTarget({ outDir: undefined, include: ["src/main.ts"] })).toEqual({
      sourceRel: "src/main.ts",
      outputRel: "src/main.ts.script",
      componentPath: "/src/main.ts.script",
    });
    expect(resolveStarterTarget({ outDir: undefined, include: ["main.ts"] })).toEqual({
      sourceRel: "main.ts",
      outputRel: "main.ts.script",
      componentPath: "/main.ts.script",
    });
  });

  test("an include reaching no writable starter path resolves to nothing", () => {
    for (const include of [
      ["foo/bar.ts"],
      [SCENE_ADDRESSES_DECLARATION],
      ["../shared/**/*.ts"],
      ["/abs/**/*.ts"],
      ["C:\\proj\\**\\*.ts"],
      ["foo/../**/*.md"],
    ]) {
      expect(resolveStarterTarget({ outDir: undefined, include })).toBeUndefined();
    }
  });

  test("a whole-project include seeds the starter at the project root", () => {
    expect(resolveStarterTarget({ outDir: undefined, include: ["**/*.ts"] })).toEqual({
      sourceRel: "main.ts",
      outputRel: "main.ts.script",
      componentPath: "/main.ts.script",
    });
  });

  test("a backslash-spelled include resolves the same as its posix spelling", () => {
    expect(resolveStarterTarget({ outDir: undefined, include: ["src\\**\\*.ts"] })).toEqual(
      resolveStarterTarget({ outDir: undefined, include: ["src/**/*.ts"] }),
    );
  });
});

describe("runInit (starter sites read the resolved target)", () => {
  function seedTsconfig(include: string[], compilerOptions: Record<string, unknown> = {}): void {
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      `${JSON.stringify({ compilerOptions, include })}\n`,
    );
  }

  function componentPathOf(collection: string): string {
    const match = collection.match(/component:\s*\\"([^\\]+)\\"/);
    if (match?.[1] === undefined) {
      throw new Error(`collection declares no component:\n${collection}`);
    }
    return match[1];
  }

  function readCollection(): string {
    return readFileSync(path.join(cwd, "main", "main.collection"), "utf8");
  }

  function collectionReferencing(componentPath: string): string {
    return (
      'name: "main"\nembedded_instances {\n  id: "main"\n' +
      `  data: "components {\\n  id: \\"main\\"\\n  component: \\"${componentPath}\\"\\n}\\n"\n}\n`
    );
  }

  test("a non-src include root builds to exactly the collection's component path", () => {
    seedTsconfig(["game/**/*.ts"]);

    runInit({ cwd, force: true });
    const result = runBuild({ cwd });

    const outputRel = componentPathOf(readCollection()).slice(1);
    expect(result.written).toContain(outputRel);
    expect(existsSync(path.join(cwd, outputRel))).toBe(true);
  });

  test("a configured outDir moves the collection's path and the emitted script together", () => {
    seedTsconfig(["game/**/*.ts"], { outDir: "out" });

    runInit({ cwd, force: true });
    const result = runBuild({ cwd });

    const outputRel = componentPathOf(readCollection()).slice(1);
    expect(result.written).toContain(outputRel);
    expect(existsSync(path.join(cwd, outputRel))).toBe(true);
  });

  test("an include reaching no writable starter path is reported, not scaffolded", () => {
    seedTsconfig(["foo/bar.ts"]);

    const result = runInit({ cwd, force: true });

    expect(result.written.some((rel) => rel.endsWith("main.ts"))).toBe(false);
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(false);
    expect(existsSync(path.join(cwd, "foo", "main.ts"))).toBe(false);
    expect(result.warnings.some((warning) => warning.includes("foo/bar.ts"))).toBe(true);
    const skipped = result.operations.find(
      (op) => op.status === "skipped" && op.detail?.includes("foo/bar.ts"),
    );
    expect(skipped).toBeDefined();
    expect(readCollection()).not.toContain("component:");
  });

  test("the exclude prune follows the include root and leaves unrelated excludes", () => {
    touch("game.project", "[project]\n");
    seedTsconfig(["game/**/*.ts"]);
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      `${JSON.stringify({ compilerOptions: {}, include: ["game/**/*.ts"], exclude: ["game/main.ts", "vendor/**"] })}\n`,
    );

    runInit({ cwd, force: true });

    const tsconfig = JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8")) as {
      exclude?: string[];
    };
    expect(tsconfig.exclude).toEqual(["vendor/**", "src/test"]);
  });

  test("greenfield detection recognizes a project laid out under another root", () => {
    touch("game.project", "[project]\n");
    seedTsconfig(["game/**/*.ts"]);
    mkdirSync(path.join(cwd, "main"), { recursive: true });
    writeFileSync(
      path.join(cwd, "main", "main.collection"),
      collectionReferencing("/game/main.ts.script"),
    );

    const result = runInit({ cwd, force: true });

    expect(result.written).toContain("game/main.ts");
    expect(existsSync(path.join(cwd, "game", "main.ts"))).toBe(true);
  });
});
