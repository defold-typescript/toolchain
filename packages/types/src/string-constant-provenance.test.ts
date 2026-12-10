import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import apiTargets from "../api-targets.json" with { type: "json" };
import { cTokenKeys } from "../scripts/engine-binding-extract";
import { STRING_CONSTANTS, type StringConstantSource } from "./emit-dts";

const PKG = resolve(import.meta.dir, "..");

function containsRun(tokens: readonly string[], run: readonly string[]): boolean {
  for (let start = 0; start + run.length <= tokens.length; start++) {
    if (run.every((token, offset) => tokens[start + offset] === token)) return true;
  }
  return false;
}

// Why `text`, a vendored binding file's contents, no longer shows `source`
// registering `fqn` as a string. A direct entry must push the member name as the
// key, make its push, then store the pair in the table below them. It is read from
// the comment-stripped token stream, so a registration that exists only inside a
// comment does not count; the macro form still reads raw text.
function sourceProblems(text: string, source: StringConstantSource, fqn: string): string[] {
  const problems: string[] = [];
  if ("push" in source) {
    if (!/^lua_push(?:string|literal)\(/.test(source.push)) {
      problems.push(`${source.push} pushes no string`);
    }
    const tokens = cTokenKeys(text);
    if (!containsRun(tokens, cTokenKeys(source.push))) {
      problems.push(`${source.binding} no longer calls ${source.push}`);
      return problems;
    }
    const name = fqn.slice(fqn.lastIndexOf(".") + 1);
    const stored = ["lua_pushliteral", "lua_pushstring"].some((keyPush) =>
      ["lua_rawset", "lua_settable"].some((write) =>
        containsRun(
          tokens,
          cTokenKeys(`${keyPush}(L, "${name}"); ${source.push}; ${write}(L, -3);`),
        ),
      ),
    );
    if (!stored) {
      problems.push(`${source.binding} no longer stores ${source.push} under "${name}"`);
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
  readonly modules: readonly { readonly namespace: string; readonly fixture: string }[];
}

// The targets whose engine bindings are vendored on disk.
const VENDORED = (apiTargets as { targets: readonly Target[] }).targets.filter((target) =>
  existsSync(join(PKG, target.fixturesDir, "engine-bindings")),
);

interface RefDocElement {
  readonly type?: string;
  readonly name?: string;
  readonly members?: readonly { readonly name?: string }[];
}

// Whether the target's reference for `fqn`'s namespace documents it, as an
// element or as a member of an `ENUM` element. A release older than the constant
// never registers it, so its bindings are not asked to.
function documents(target: Target, fqn: string): boolean {
  const namespace = fqn.slice(0, fqn.lastIndexOf("."));
  const module = target.modules.find((candidate) => candidate.namespace === namespace);
  if (module === undefined) return false;
  const path = join(PKG, target.fixturesDir, module.fixture);
  if (!existsSync(path)) return false;
  const doc = JSON.parse(readFileSync(path, "utf8")) as { elements?: readonly RefDocElement[] };
  return (doc.elements ?? []).some(
    (element) =>
      element.name === fqn ||
      (element.type === "ENUM" && (element.members ?? []).some((member) => member.name === fqn)),
  );
}

// Each `<target> <fqn>` pair the provenance check reads a binding for.
const CHECKED = VENDORED.flatMap((target) =>
  [...STRING_CONSTANTS.keys()]
    .filter((fqn) => documents(target, fqn))
    .map((fqn) => ({ target, fqn, key: `${target.id} ${fqn}` })),
);

describe("STRING_CONSTANTS provenance", () => {
  test("the engine bindings are vendored for at least one target", () => {
    expect(VENDORED.length).toBeGreaterThan(0);
  });

  test("every vendored binding still registers each entry it documents as a string", () => {
    const problems: string[] = [];
    for (const { target, fqn } of CHECKED) {
      const source = STRING_CONSTANTS.get(fqn) as StringConstantSource;
      const file = join(PKG, target.fixturesDir, "engine-bindings", source.binding);
      const text = existsSync(file) ? readFileSync(file, "utf8") : "";
      for (const problem of sourceProblems(text, source, fqn)) {
        problems.push(`${target.id} ${fqn}: ${problem}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test("an entry is checked on exactly the vendored targets whose reference documents it", () => {
    const keys = CHECKED.map(({ key }) => key);
    expect(keys).toContain("defold-1.14.2 gui.PROP_ARC_ANGLE");
    expect(keys).not.toContain("defold-1.14.1 gui.PROP_ARC_ANGLE");
    const arc = new Set(["gui.PROP_ARC_RADIUS", "gui.PROP_ARC_ANGLE"]);
    const skipped = [...STRING_CONSTANTS.keys()]
      .filter((fqn) => !arc.has(fqn))
      .flatMap((fqn) =>
        VENDORED.filter((target) => !keys.includes(`${target.id} ${fqn}`)).map(
          (target) => `${target.id} ${fqn}`,
        ),
      );
    expect(skipped).toEqual([]);
    const unchecked = [...STRING_CONSTANTS.keys()].filter(
      (fqn) => !CHECKED.some((pair) => pair.fqn === fqn),
    );
    expect(unchecked).toEqual([]);
  });

  test("a direct entry holds only while its file stores a string push under the entry's key", () => {
    const fqn = "socket._VERSION";
    const binding = "engine/script/src/luasocket/luasocket.c";
    const push = "lua_pushstring(L, LUASOCKET_VERSION)";
    const text = `    lua_pushstring(L, "_VERSION");\n    ${push};\n    lua_rawset(L, -3);\n`;
    expect(sourceProblems(text, { binding, push }, fqn)).toEqual([]);
    expect(sourceProblems(text.replace(push, "lua_pushnil(L)"), { binding, push }, fqn)).toEqual([
      `${binding} no longer calls ${push}`,
    ]);
    const number = "lua_pushnumber(L, LUASOCKET_VERSION)";
    expect(sourceProblems(text.replace(push, number), { binding, push: number }, fqn)).toEqual([
      `${number} pushes no string`,
    ]);
    for (const broken of [
      text.replace('"_VERSION"', '"VERSION"'),
      text.replace("    lua_rawset(L, -3);\n", ""),
    ]) {
      const problems = sourceProblems(broken, { binding, push }, fqn);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('"_VERSION"');
      expect(problems[0]).toContain(push);
    }
    for (const commented of [
      `/*\n${text}*/\n`,
      `// lua_pushstring(L, "_VERSION"); ${push}; lua_rawset(L, -3);\n`,
    ]) {
      expect(sourceProblems(commented, { binding, push }, fqn)).toEqual([
        `${binding} no longer calls ${push}`,
      ]);
    }
    expect(sourceProblems(`/*\n${text}*/\n    ${push};\n`, { binding, push }, fqn)).toEqual([
      `${binding} no longer stores ${push} under "_VERSION"`,
    ]);
    const alternate = `lua_pushliteral(L, /* key */ "_VERSION");\n/* value */\n${push};\nlua_settable(L, -3);\n`;
    expect(sourceProblems(alternate, { binding, push }, fqn)).toEqual([]);
    expect(sourceProblems(`/\\\n*\n${text}*/\n`, { binding, push }, fqn)).toEqual([
      `${binding} no longer calls ${push}`,
    ]);
    expect(sourceProblems(`/*\n${text}*\\\n/\n${text}`, { binding, push }, fqn)).toEqual([]);
  });
});
