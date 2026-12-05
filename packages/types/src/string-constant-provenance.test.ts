import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import apiTargets from "../api-targets.json" with { type: "json" };
import { STRING_CONSTANTS, type StringConstantSource } from "./emit-dts";

const PKG = resolve(import.meta.dir, "..");

// Why `text`, a vendored binding file's contents, no longer shows `source`
// registering its constant as a string.
function sourceProblems(text: string, source: StringConstantSource): string[] {
  const problems: string[] = [];
  if ("push" in source) {
    if (!/^lua_push(?:string|literal)\(/.test(source.push)) {
      problems.push(`${source.push} pushes no string`);
    }
    if (!text.includes(source.push)) {
      problems.push(`${source.binding} no longer calls ${source.push}`);
    }
    return problems;
  }
  const definition = new RegExp(`#define ${source.macro}\\([^)]*\\)\\s*\\\\\\s*lua_pushliteral`);
  if (!definition.test(text)) problems.push(`${source.macro} no longer pushes a literal`);
  if (!text.includes(source.call)) {
    problems.push(`${source.binding} no longer calls ${source.call}`);
  }
  return problems;
}

interface Target {
  readonly id: string;
  readonly fixturesDir: string;
}

// The targets whose engine bindings are vendored on disk.
const VENDORED = (apiTargets as { targets: readonly Target[] }).targets.filter((target) =>
  existsSync(join(PKG, target.fixturesDir, "engine-bindings")),
);

describe("STRING_CONSTANTS provenance", () => {
  test("the engine bindings are vendored for at least one target", () => {
    expect(VENDORED.length).toBeGreaterThan(0);
  });

  test("every vendored binding still registers each entry as a string", () => {
    const problems: string[] = [];
    for (const target of VENDORED) {
      for (const [fqn, source] of STRING_CONSTANTS) {
        const file = join(PKG, target.fixturesDir, "engine-bindings", source.binding);
        const text = existsSync(file) ? readFileSync(file, "utf8") : "";
        for (const problem of sourceProblems(text, source)) {
          problems.push(`${target.id} ${fqn}: ${problem}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  test("a direct entry holds only while its file makes the push, and only a string push", () => {
    const binding = "engine/script/src/luasocket/luasocket.c";
    const push = "lua_pushstring(L, LUASOCKET_VERSION)";
    const text = `    lua_pushstring(L, "_VERSION");\n    ${push};\n    lua_rawset(L, -3);\n`;
    expect(sourceProblems(text, { binding, push })).toEqual([]);
    expect(sourceProblems(text.replace(push, "lua_pushnil(L)"), { binding, push })).toEqual([
      `${binding} no longer calls ${push}`,
    ]);
    const number = "lua_pushnumber(L, LUASOCKET_VERSION)";
    expect(sourceProblems(text.replace(push, number), { binding, push: number })).toEqual([
      `${number} pushes no string`,
    ]);
  });
});
