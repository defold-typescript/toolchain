import { describe, expect, test } from "bun:test";
import { lauxlib, lua, lualib } from "lua-wasm-bindings/dist/lua.51";
import { COMPANION_INTERNAL_FIELD } from "./companion-closure";
import { DEBUG_MANAGED_BLOCK } from "./debug-bootstrap";
import { findEmittedRequires } from "./emitted-requires";
import { scanEmittedRequires } from "./lua-require-scan";
import { requirePathForRel } from "./output-paths";
import type { TranspileProjectResult } from "./project-output";
import { runCallback } from "./run-emitted-script.test-support";
import { createTranspileSession } from "./session";

const FACTORY_IMPORT = 'import { defineScript } from "@defold-typescript/types";';

function lines(...rows: readonly string[]): string {
  return `${rows.join("\n")}\n`;
}

// Through the session rather than a hand-assembled plugin list, so every case
// runs in the pipeline the build runs, alongside the lifecycle erasure whose
// output the split has to survive.
function emit(files: Readonly<Record<string, string>>): TranspileProjectResult {
  const session = createTranspileSession();
  const result = session.update(files);
  expect(result.diagnostics.filter((d) => d.category !== "warning")).toEqual([]);
  return result;
}

function chunkFor(result: TranspileProjectResult, rel: string): string {
  const lua = result.lua[rel];
  expect(lua).toBeString();
  return lua as string;
}

function companionFor(result: TranspileProjectResult, rel: string): string {
  const companion = result.companions?.[rel];
  expect(companion).toBeString();
  return companion as string;
}

// How many times a name is bound or assigned at all — the question "is this
// member defined twice" reduces to, and the one a redeclaration bug moves.
function definitionCount(lua: string, member: string): number {
  const patterns = [
    new RegExp(String.raw`\blocal\s+${member}\s*=`, "g"),
    new RegExp(String.raw`\blocal\s+function\s+${member}\b`, "g"),
    new RegExp(String.raw`\bfunction\s+${member}\s*\(`, "g"),
    new RegExp(String.raw`____exports\.${member}\s*=`, "g"),
  ];
  return patterns.reduce((total, re) => total + (lua.match(re)?.length ?? 0), 0);
}

const DOOR = lines(
  FACTORY_IMPORT,
  "",
  "const RATE = 2;",
  "export const DOOR_SPEED = 3 * RATE;",
  "export const state = { open: false };",
  "",
  "defineScript({",
  "  init() {",
  "    state.open = true;",
  "    print(DOOR_SPEED + RATE);",
  "  },",
  "});",
);

describe("companion emit — the two chunks", () => {
  test("a script-kind source with a non-empty closure produces a companion and a script", () => {
    const result = emit({ "game/doors/door.ts": DOOR });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    // The companion is a module: it opens the exports table and returns it.
    expect(companion).toContain("____exports.DOOR_SPEED =");
    expect(companion).toContain("____exports.state =");
    expect(companion).toMatch(/return\s+____exports\s*$/m);

    // The script reaches that table through a require of the companion's path.
    expect(findEmittedRequires(script)).toContain("game.doors.door");
    expect(script).toContain('require("game.doors.door")');
  });

  test("the script declares no closure member a second time", () => {
    const result = emit({ "game/doors/door.ts": DOOR });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    for (const member of ["DOOR_SPEED", "state"]) {
      expect(definitionCount(companion, member)).toBe(1);
      expect(definitionCount(script, member)).toBe(0);
    }
    // The initializers themselves live in the companion alone.
    expect(companion).toContain("3 * RATE");
    expect(script).not.toContain("3 * RATE");
    expect(script).not.toContain("{open = false}");
  });

  test("a mutable exported object is the script's own required table, not a fresh one", () => {
    const result = emit({ "game/doors/door.ts": DOOR });
    const script = chunkFor(result, "game/doors/door.ts");

    // The hook mutates the required module's field rather than a local copy.
    expect(script).toContain("____exports.state.open = true");
    expect(script).toMatch(/local\s+____exports\s*=\s*require\("game\.doors\.door"\)/);
  });

  test("a private closure member reaches the script off the reserved internals field", () => {
    const result = emit({ "game/doors/door.ts": DOOR });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    expect(companion).toContain(`____exports.${COMPANION_INTERNAL_FIELD}`);
    expect(companion).toContain("local RATE = 2");
    expect(script).toContain(`____exports.${COMPANION_INTERNAL_FIELD}.RATE`);
    expect(script).not.toContain("local RATE = 2");
  });

  test("a runtime import above the earliest closure member still loads first", () => {
    const result = emit({
      "game/lib/log.ts": "export function log(message: string): void {\n  print(message);\n}\n",
      "game/doors/door.ts": lines(
        FACTORY_IMPORT,
        'import { log } from "../lib/log";',
        "",
        "export const DOOR_SPEED = 3;",
        "",
        "defineScript({",
        "  init() {",
        "    log('opened');",
        "  },",
        "});",
      ),
    });
    const script = chunkFor(result, "game/doors/door.ts");

    const requires = findEmittedRequires(script);
    expect(requires).toEqual(["game.lib.log", "game.doors.door"]);
  });

  test("a dotted source name is canonicalized the same way the require check reads it", () => {
    const result = emit({
      "src/foo.bar.ts": lines(
        FACTORY_IMPORT,
        "",
        "export const VALUE = 1;",
        "",
        "defineScript({",
        "  init() {",
        "    print(VALUE);",
        "  },",
        "});",
      ),
    });
    const script = chunkFor(result, "src/foo.bar.ts");

    expect(script).toContain('require("src.foo_bar")');
  });
});

describe("companion emit — every name a chunk reads is bound in that chunk", () => {
  for (const [spelling, clause] of [
    ["aliased", "export { value as speed };"],
    ["plain", "export { value };"],
  ] as const) {
    const exported = spelling === "aliased" ? "speed" : "value";

    test(`an ${spelling} export declaration is assigned in the companion, not the script`, () => {
      const result = emit({
        "game/doors/door.ts": lines(
          FACTORY_IMPORT,
          "",
          "const value = 1;",
          clause,
          "",
          "defineScript({",
          "  init() {",
          '    print("hi");',
          "  },",
          "});",
        ),
      });
      const script = chunkFor(result, "game/doors/door.ts");
      const companion = companionFor(result, "game/doors/door.ts");

      expect(companion).toContain(`____exports.${exported} =`);
      expect(companion).toContain("local value = 1");
      expect(script).not.toContain(`____exports.${exported} =`);
      expect(definitionCount(script, "value")).toBe(0);
      expect(script).not.toMatch(/(^|[^.\w])value\b/m);
    });
  }

  test("a re-export is carried by the companion's table", () => {
    const result = emit({
      "game/lib/rates.ts": "export const x = 7;\n",
      "game/doors/door.ts": lines(
        FACTORY_IMPORT,
        'export { x } from "../lib/rates";',
        "",
        "export const DOOR_SPEED = 3;",
        "",
        "defineScript({",
        "  init() {",
        '    print("hi");',
        "  },",
        "});",
      ),
    });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    expect(companion).toContain("____exports.x");
    expect(findEmittedRequires(companion)).toContain("game.lib.rates");
    expect(script).not.toContain("____exports.x =");
  });

  test("a module both imported and re-exported leaves the script its own binding", () => {
    const result = emit({
      "game/lib/rates.ts": "export const x = 7;\nexport const y = 9;\n",
      "game/doors/door.ts": lines(
        FACTORY_IMPORT,
        'import { y } from "../lib/rates";',
        'export { x } from "../lib/rates";',
        "",
        "export const DOOR_SPEED = 3;",
        "",
        "defineScript({",
        "  init() {",
        "    print(y);",
        "  },",
        "});",
      ),
    });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    expect(findEmittedRequires(script)).toContain("game.lib.rates");
    expect(definitionCount(script, "y")).toBe(1);
    expect(companion).toContain("____exports.x");
    expect(findEmittedRequires(companion)).toContain("game.lib.rates");
  });

  test("a private sibling of a multi-binding declaration is bound once, in the companion", () => {
    const result = emit({
      "game/doors/door.ts": lines(
        FACTORY_IMPORT,
        "",
        "const a = 1, b = 2;",
        "export function speed(): number {",
        "  return a;",
        "}",
        "",
        "defineScript({",
        "  init() {",
        "    print(b);",
        "  },",
        "});",
      ),
    });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    // Bound once where its initializer runs; the script only re-reads it off
    // the reserved field, the way any other private member reaches the script.
    expect(definitionCount(companion, "b")).toBe(1);
    expect(companion).toContain("local b = 2");
    expect(script).not.toContain("local b = 2");
    expect(script).toContain(`____exports.${COMPANION_INTERNAL_FIELD}.b`);
  });

  test("a named import the closure depends on is copied into the companion", () => {
    const result = emit({
      "game/lib/rates.ts": "export const x = 7;\n",
      "game/doors/door.ts": lines(
        FACTORY_IMPORT,
        'import { x } from "../lib/rates";',
        "",
        "export const wrapped = x + 1;",
        "",
        "defineScript({",
        "  init() {",
        '    print("hi");',
        "  },",
        "});",
      ),
    });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    expect(findEmittedRequires(companion)).toContain("game.lib.rates");
    expect(definitionCount(companion, "x")).toBe(1);
    expect(companion).toContain("____exports.wrapped = x + 1");

    // The script keeps the binding it already had, and its require order stands.
    expect(findEmittedRequires(script)).toEqual(["game.lib.rates", "game.doors.door"]);
    expect(definitionCount(script, "x")).toBe(1);
  });

  test("a namespace import the closure depends on is copied the same way", () => {
    const result = emit({
      "game/lib/rates.ts": "export const x = 7;\n",
      "game/doors/door.ts": lines(
        FACTORY_IMPORT,
        'import * as rates from "../lib/rates";',
        "",
        "export const wrapped = rates.x + 1;",
        "",
        "defineScript({",
        "  init() {",
        '    print("hi");',
        "  },",
        "});",
      ),
    });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    expect(findEmittedRequires(companion)).toContain("game.lib.rates");
    expect(companion).toContain("____exports.wrapped =");
    expect(findEmittedRequires(script)).toEqual(["game.lib.rates", "game.doors.door"]);
  });
});

describe("companion emit — only genuinely free names pull a declaration across", () => {
  const BOOT = lines("export function warm(): number {", '  print("warming");', "  return 7;", "}");

  // The effectful declaration sits below the exported one on purpose: above it
  // the initialization-order rule declines the split and nothing is emitted.
  function doorShadowing(...body: readonly string[]): string {
    return lines(
      FACTORY_IMPORT,
      'import { warm } from "../lib/boot";',
      "",
      ...body,
      "",
      "const gain = warm();",
      "",
      "defineScript({",
      "  init() {",
      "    print(gain);",
      "  },",
      "});",
    );
  }

  for (const [spelling, body] of [
    ["a parameter", ["export function bump(gain: number): number {", "  return gain + 1;", "}"]],
    [
      "a local inside the body",
      [
        "export function bump(n: number): number {",
        "  const gain = n * 2;",
        "  return gain + 1;",
        "}",
      ],
    ],
    [
      "a loop variable",
      [
        "export function bump(values: number[]): number {",
        "  let total = 0;",
        "  for (const gain of values) {",
        "    total += gain;",
        "  }",
        "  return total;",
        "}",
      ],
    ],
  ] as const) {
    test(`${spelling} shadowing a script-side declaration does not copy it across`, () => {
      const result = emit({
        "game/lib/boot.ts": BOOT,
        "game/doors/door.ts": doorShadowing(...body),
      });
      const script = chunkFor(result, "game/doors/door.ts");
      const companion = companionFor(result, "game/doors/door.ts");

      expect(companion).toContain("function ____exports.bump(");
      expect(companion).not.toContain("warm");
      expect(findEmittedRequires(companion)).toEqual([]);

      // The effect stays where the source put it, and runs once.
      expect(definitionCount(script, "gain")).toBe(1);
      expect(script).toContain("warm(");
      expect(findEmittedRequires(script)).toEqual(["game.lib.boot", "game.doors.door"]);
    });
  }

  test("a nested recursive local function shadowing a script-side declaration does not copy it across", () => {
    const result = emit({
      "game/lib/boot.ts": BOOT,
      "game/doors/door.ts": doorShadowing(
        "export function bump(n: number): number {",
        "  function gain(k: number): number {",
        "    return k <= 0 ? 0 : k + gain(k - 1);",
        "  }",
        "  return gain(n);",
        "}",
      ),
    });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    expect(companion).toContain("function ____exports.bump(");
    expect(companion).toContain("local function gain(");
    expect(companion).not.toContain("warm");
    expect(findEmittedRequires(companion)).toEqual([]);

    expect(definitionCount(script, "gain")).toBe(1);
    expect(script).toContain("warm(");
    expect(findEmittedRequires(script)).toEqual(["game.lib.boot", "game.doors.door"]);
  });

  // `importBindings` alone seeds `warm` here, so this is a copy-and-resolve
  // case: it proves the prelude survives a deeper shadow, not that a free-name
  // read found it.
  test("an import the closure needs is copied with its resolved require even when a nested scope shadows it", () => {
    const result = emit({
      "game/lib/boot.ts": BOOT,
      "game/doors/door.ts": lines(
        FACTORY_IMPORT,
        'import { warm } from "../lib/boot";',
        "",
        "export const seed = warm();",
        "export function bump(warm: number): number {",
        "  return warm + 1;",
        "}",
        "",
        "defineScript({",
        "  init() {",
        "    print(seed);",
        "  },",
        "});",
      ),
    });
    const script = chunkFor(result, "game/doors/door.ts");
    const companion = companionFor(result, "game/doors/door.ts");

    expect(findEmittedRequires(companion)).toContain("game.lib.boot");
    expect(definitionCount(companion, "warm")).toBe(1);
    expect(companion).toContain("____exports.seed =");

    expect(definitionCount(script, "warm")).toBe(1);
    expect(script).toContain("____exports.seed");
  });
});

describe("companion emit — a runtime module the toolchain ships is required by its flat name", () => {
  const SCRIPT_TAIL = ["", "defineScript({", "  init() {", '    print("hi");', "  },", "});"];

  const requiresOf = (lua: string): string[] => scanEmittedRequires(lua).map(({ path }) => path);

  test("an hsm import the closure depends on", () => {
    const result = emit({
      "game/enemies/slime.ts": lines(
        FACTORY_IMPORT,
        'import { defineMachine } from "@defold-typescript/types/hsm";',
        "",
        'export const slime = defineMachine<object, { type: "SEE" }>()({',
        '  initial: "/idle",',
        '  states: { idle: { on: { SEE: "/attack" } }, attack: {} },',
        "});",
        ...SCRIPT_TAIL,
      ),
    });
    const script = chunkFor(result, "game/enemies/slime.ts");
    const companion = companionFor(result, "game/enemies/slime.ts");

    expect(requiresOf(companion)).toContain("defold_typescript_hsm.index");
    expect(findEmittedRequires(companion)).toEqual([]);
    expect(findEmittedRequires(script)).toEqual(["game.enemies.slime"]);
  });

  test("a timers import the closure depends on", () => {
    const result = emit({
      "game/enemies/slime.ts": lines(
        FACTORY_IMPORT,
        'import { wait } from "@defold-typescript/types/timers";',
        "",
        "export const pause = () => wait(1);",
        ...SCRIPT_TAIL,
      ),
    });
    const companion = companionFor(result, "game/enemies/slime.ts");

    expect(requiresOf(companion)).toContain("defold_typescript_timers");
    expect(findEmittedRequires(companion)).toEqual([]);
  });
});

describe("companion emit — sources that are left alone", () => {
  test("a script-kind source with an empty closure emits one chunk", () => {
    const source = lines(
      FACTORY_IMPORT,
      "",
      "const RATE = 2;",
      "",
      "defineScript({",
      "  init() {",
      "    print(RATE);",
      "  },",
      "});",
    );
    const result = emit({ "game/doors/door.ts": source });

    expect(result.companions?.["game/doors/door.ts"]).toBeUndefined();
    expect(chunkFor(result, "game/doors/door.ts")).toContain("local RATE = 2");
  });

  test("a module-kind source is untouched", () => {
    const result = emit({
      "game/lib/rates.ts": "export const RATE = 2;\nexport const DOUBLE = RATE * 2;\n",
    });

    expect(result.companions?.["game/lib/rates.ts"]).toBeUndefined();
    const lua = chunkFor(result, "game/lib/rates.ts");
    expect(lua).toContain("____exports.RATE = 2");
    expect(findEmittedRequires(lua)).toEqual([]);
  });
});

describe("companion emit — the setup-debug managed block", () => {
  const LUA_OK = 0;
  const ENTRY_REL = "game/main.ts";
  const SOURCES = {
    "game/lldebugger.debug.d.ts": lines(
      "/** @noResolution */",
      'declare module "lldebugger.debug" {',
      "  export function start(): void;",
      "}",
    ),
    [ENTRY_REL]: lines(
      DEBUG_MANAGED_BLOCK,
      "",
      FACTORY_IMPORT,
      "",
      "declare function record(tag: string): number;",
      'export const SPEED = record("companion");',
      "",
      "defineScript({",
      "  init() {",
      "    print(SPEED);",
      "  },",
      "});",
    ),
  };

  // Loads the script chunk the way the engine loads a component: every module it
  // requires is preloaded, and `record` logs the order top-level code runs in.
  function runScriptChunk(result: TranspileProjectResult, isDebug: boolean): string[] {
    const modules: Record<string, string> = {
      [requirePathForRel(ENTRY_REL)]: companionFor(result, ENTRY_REL),
      "lldebugger.debug": 'return { start = function() record("start") end }',
    };
    if (result.lualib !== undefined) {
      modules.lualib_bundle = result.lualib;
    }
    const L = lauxlib.luaL_newstate();
    try {
      lualib.luaL_openlibs(L);
      lua.lua_getglobal(L, "package");
      lua.lua_getfield(L, -1, "preload");
      for (const [module, source] of Object.entries(modules)) {
        const status = lauxlib.luaL_loadbuffer(L, source, Buffer.byteLength(source), `=${module}`);
        if (status !== LUA_OK) {
          throw new Error(`Lua failed to load ${module}: ${lua.lua_tostring(L, -1)}`);
        }
        lua.lua_setfield(L, -2, module);
      }
      lua.lua_settop(L, 0);
      const harness = [
        "____log = {}",
        "function record(tag) ____log[#____log + 1] = tag return #____log end",
        `sys = { get_engine_info = function() return { is_debug = ${isDebug} } end }`,
      ].join("\n");
      if (lauxlib.luaL_dostring(L, harness) !== LUA_OK) {
        throw new Error(`Lua harness failed: ${lua.lua_tostring(L, -1)}`);
      }
      const script = chunkFor(result, ENTRY_REL);
      const loaded = lauxlib.luaL_loadbuffer(L, script, Buffer.byteLength(script), "=script");
      if (loaded !== LUA_OK || lua.lua_pcall(L, 0, 0, 0) !== LUA_OK) {
        throw new Error(`Lua error in the script chunk: ${lua.lua_tostring(L, -1)}`);
      }
      if (lauxlib.luaL_dostring(L, 'return table.concat(____log, ",")') !== LUA_OK) {
        throw new Error(`Lua failed to read the log: ${lua.lua_tostring(L, -1)}`);
      }
      const log = lua.lua_tostring(L, -1);
      return log === "" ? [] : log.split(",");
    } finally {
      lua.lua_close(L);
    }
  }

  test("a debug engine starts the debugger before the companion's top-level code", () => {
    expect(runScriptChunk(emit(SOURCES), true)).toEqual(["start", "companion"]);
  });

  test("a release engine skips the debugger and still loads the companion", () => {
    expect(runScriptChunk(emit(SOURCES), false)).toEqual(["companion"]);
  });
});

describe("companion emit — locals renamed off a runtime global", () => {
  const SCRIPT_REL = "main/hero.ts";
  const RECORD = "declare function record(tag: number): void;";

  function runInit(result: TranspileProjectResult): string[] {
    return runCallback(result, SCRIPT_REL, "init", "init({}) record(tostring(go.A))", "go = {}");
  }

  test("the script, its companion and the closure table agree on a private `select` and `enum go`", () => {
    const result = emit({
      [SCRIPT_REL]: lines(
        FACTORY_IMPORT,
        RECORD,
        "",
        "const select = 2;",
        "enum go { A = 1 }",
        "export const SPEED = select * 10 + go.A;",
        "",
        "defineScript({",
        "  init() {",
        "    record(select);",
        "    record(go.A);",
        '    record(string.find("ab", "b")[1] ?? 0);',
        "  },",
        "});",
      ),
    });

    expect(runInit(result)).toEqual(["2", "1", "2", "nil"]);
    expect(chunkFor(result, SCRIPT_REL)).toMatchSnapshot();
    expect(companionFor(result, SCRIPT_REL)).toMatchSnapshot();
  });

  test("the companion's copied require prelude binds an import renamed off `select`", () => {
    const result = emit({
      "main/lib.ts": lines("export function helper(): number {", "  return 2;", "}"),
      [SCRIPT_REL]: lines(
        FACTORY_IMPORT,
        'import { helper as select } from "./lib";',
        RECORD,
        "",
        "export const SPEED = select() * 10;",
        "",
        "defineScript({",
        "  init() {",
        "    record(SPEED);",
        "    record(select());",
        '    record(string.find("ab", "b")[1] ?? 0);',
        "  },",
        "});",
      ),
    });

    expect(runInit(result)).toEqual(["20", "2", "2", "nil"]);
    expect(chunkFor(result, SCRIPT_REL)).toMatchSnapshot();
    expect(companionFor(result, SCRIPT_REL)).toMatchSnapshot();
  });
});
