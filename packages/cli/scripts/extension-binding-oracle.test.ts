import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { changedEvidence, type Mismatch } from "../../types/scripts/engine-binding-diff";
import type { BindingFunction } from "../../types/scripts/engine-binding-extract";
import { readVerdicts, type Verdict } from "../../types/scripts/engine-binding-verdicts";
import type { DeclaredFunction } from "../../types/scripts/lua-kind";
import {
  EXTENSION_BINDING_VERDICTS_FILE,
  oracleFindings,
  readEmittedSurface,
  returnKindMismatches,
  seedExtensionVerdicts,
} from "./extension-binding-oracle";

const EMIT_TIMEOUT = 60_000;
const WRITE_COMMAND = "bun packages/cli/scripts/extension-binding-oracle.ts --write";

function binding(returns: BindingFunction["returns"]): BindingFunction {
  return {
    namespace: "ext",
    name: "fn",
    cFunction: "Ext_Fn",
    file: "ext.cpp",
    minArgs: 0,
    maxArgs: 0,
    slots: [],
    returns,
    manual: [],
  };
}

function declared(returnSlots: DeclaredFunction["returnSlots"]): DeclaredFunction {
  return {
    name: "ext.fn",
    minArgs: 0,
    maxArgs: 0,
    slots: [],
    returnCounts: [returnSlots.length],
    returnSlots,
  };
}

function evidence(m: Mismatch): string {
  return `(extracted ${m.extracted}, declared ${m.declared})`;
}

describe("returnKindMismatches", () => {
  test("a position whose kinds agree once nil is removed reports nothing", () => {
    expect(
      returnKindMismatches(
        binding({ count: 2, kinds: [["boolean"], ["number", "nil"]] }),
        declared([["boolean"], ["number"]]),
      ),
    ).toEqual([]);
  });

  test("a position the declaration leaves any reports return-kind at that slot", () => {
    expect(
      returnKindMismatches(
        binding({ count: 2, kinds: [["boolean"], ["number", "nil"]] }),
        declared([["boolean"], "any"]),
      ),
    ).toEqual([
      { name: "ext.fn", rule: "return-kind", slot: "2", extracted: "number", declared: "any" },
    ]);
  });

  test("a position whose kinds differ reports both sides", () => {
    expect(
      returnKindMismatches(
        binding({ count: 1, kinds: [["number"]] }),
        declared([["boolean", "string"]]),
      ),
    ).toEqual([
      {
        name: "ext.fn",
        rule: "return-kind",
        slot: "1",
        extracted: "number",
        declared: "boolean|string",
      },
    ]);
  });

  test("a position read only as nil, and a dynamic count, report nothing", () => {
    expect(
      returnKindMismatches(
        binding({ count: 2, kinds: [["boolean"], ["nil"]] }),
        declared([["boolean"], ["string"]]),
      ),
    ).toEqual([]);
    expect(
      returnKindMismatches(binding({ count: "dynamic", kinds: [["number"]] }), declared(["any"])),
    ).toEqual([]);
  });
});

describe("readEmittedSurface refuses what it cannot read", () => {
  test("a type that does not resolve throws with the first diagnostic", () => {
    const contents = 'declare module "ext" { function f(items: NoSuchType): void; }';
    expect(() => readEmittedSurface([{ namespace: "ext", contents }])).toThrow(
      /ext\.d\.ts.*Cannot find name 'NoSuchType'/,
    );
  });

  test("an import that does not resolve throws with the first diagnostic", () => {
    const contents = [
      'import type { Hash } from "../src/no-such-core-types";',
      "declare global {",
      "  namespace ext {",
      "    function f(h: Hash): void;",
      "  }",
      "}",
      "export {};",
    ].join("\n");
    expect(() => readEmittedSurface([{ namespace: "ext", contents }])).toThrow(
      /ext\.d\.ts.*no-such-core-types/,
    );
  });

  test("a declared type with no Lua kind throws naming the slot", () => {
    const contents = 'declare module "ext" { function f(key: symbol): void; }';
    expect(() => readEmittedSurface([{ namespace: "ext", contents }])).toThrow(
      /ext\.f slot 1: symbol/,
    );
  });

  test(
    "a binding table naming a C function it never defines throws naming the source",
    async () => {
      const key = "github.com/defold/extension-imgui@0.0.0";
      const base = "github.com/defold/extension-imgui/0.0.0/imgui";
      const scriptApi = `${base}/api/imgui.script_api`;
      const registration = `${base}/src/extension_imgui.cpp`;
      const root = mkdtempSync(join(tmpdir(), "extension-oracle-"));
      try {
        const write = (path: string, text: string) => {
          mkdirSync(dirname(join(root, path)), { recursive: true });
          writeFileSync(join(root, path), text);
        };
        write(
          "sources.json",
          JSON.stringify({
            [key]: { scriptApi, registration, sha256: { [scriptApi]: "0", [registration]: "0" } },
          }),
        );
        write(
          scriptApi,
          [
            "- name: imgui",
            "  type: table",
            "  desc: imgui",
            "  members:",
            "  - name: text",
            "    type: function",
            "    desc: Draws text.",
          ].join("\n"),
        );
        write(
          registration,
          [
            "static int Imgui_Text(lua_State* L) { return 0; }",
            "static const luaL_reg Module_methods[] = {",
            '  {"text", Imgui_Text},',
            '  {"missing", Imgui_Missing},',
            "  {0, 0}",
            "};",
            "static void LuaInit(lua_State* L) {",
            '  luaL_register(L, "imgui", Module_methods);',
            "  lua_pop(L, 1);",
            "}",
          ].join("\n"),
        );
        await expect(oracleFindings(root)).rejects.toThrow(
          /github\.com\/defold\/extension-imgui@0\.0\.0.*imgui\.missing -> Imgui_Missing not defined/s,
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    EMIT_TIMEOUT,
  );
});

describe("seedExtensionVerdicts", () => {
  const finding = (extracted: string): Mismatch => ({
    name: "imgui.f",
    rule: "return-kind",
    slot: "1",
    extracted,
    declared: "any",
  });
  const accepted: Verdict = {
    verdict: "accepted",
    reason: "lua_pushboolean(L, changed);",
    extracted: "number",
    declared: "any",
  };

  test("keeps a judged verdict whose evidence holds and records a new finding open", () => {
    expect(
      seedExtensionVerdicts(
        new Map([
          ["s@1:imgui.f:return-kind:1", finding("number")],
          [
            "s@1:imgui.g:arity",
            { name: "imgui.g", rule: "arity", extracted: "1..1", declared: "0..0" },
          ],
        ]),
        { "s@1:imgui.f:return-kind:1": accepted },
      ),
    ).toEqual({
      "s@1:imgui.f:return-kind:1": accepted,
      "s@1:imgui.g:arity": { verdict: "open", extracted: "1..1", declared: "0..0" },
    });
  });

  test("reopens a judged verdict whose evidence moved and drops one whose finding is gone", () => {
    expect(
      seedExtensionVerdicts(new Map([["s@1:imgui.f:return-kind:1", finding("string")]]), {
        "s@1:imgui.f:return-kind:1": accepted,
        "s@1:imgui.h:arity": { verdict: "open", extracted: "1..1", declared: "0..0" },
      }),
    ).toEqual({
      "s@1:imgui.f:return-kind:1": { verdict: "open", extracted: "string", declared: "any" },
    });
  });
});

describe("imgui binding verdict gate", () => {
  const findings = oracleFindings();
  const verdicts = readVerdicts(EXTENSION_BINDING_VERDICTS_FILE);

  test(
    "every finding at each vendored imgui ref has a verdict",
    async () => {
      const missing = [...(await findings)]
        .filter(([key]) => !(key in verdicts))
        .map(([key, m]) => `${key} ${evidence(m)}`);
      if (missing.length > 0) {
        throw new Error(
          `run \`${WRITE_COMMAND}\` and judge each new finding:\n${missing.join("\n")}`,
        );
      }
    },
    EMIT_TIMEOUT,
  );

  test(
    "every verdict still has its finding",
    async () => {
      const current = await findings;
      const stale = Object.keys(verdicts).filter((key) => !current.has(key));
      if (stale.length > 0) {
        throw new Error(`the finding is gone; delete the verdict:\n${stale.join("\n")}`);
      }
    },
    EMIT_TIMEOUT,
  );

  test(
    "every verdict still carries the evidence it was judged on",
    async () => {
      const changed = changedEvidence(verdicts, await findings);
      if (changed.length > 0) {
        throw new Error(`re-triage these changed findings:\n${changed.join("\n")}`);
      }
    },
    EMIT_TIMEOUT,
  );

  test("accepted and manual verdicts name a reason", () => {
    const bare = Object.entries(verdicts)
      .filter(([, v]) => v.verdict !== "open" && !(v.reason ?? "").trim())
      .map(([key]) => key);
    expect(bare).toEqual([]);
  });
});
