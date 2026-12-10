import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { changedEvidence, type Mismatch } from "../../types/scripts/engine-binding-diff";
import type {
  BindingExtraction,
  BindingFunction,
} from "../../types/scripts/engine-binding-extract";
import { readVerdicts, type Verdict } from "../../types/scripts/engine-binding-verdicts";
import type { DeclaredFunction } from "../../types/scripts/lua-kind";
import {
  EXTENSION_BINDING_VERDICTS_FILE,
  oracleFindings,
  readEmittedSurface,
  returnCountMismatches,
  returnKindMismatches,
  returnNilMismatches,
  seedExtensionVerdicts,
  sourceMismatches,
} from "./extension-binding-oracle";

const EMIT_TIMEOUT = 60_000;
const WRITE_COMMAND = "bun packages/cli/scripts/extension-binding-oracle.ts --write";

const IMGUI_KEY = "github.com/defold/extension-imgui@0.0.0";

// A `.script_api` whose one root entry is `name`, typed `type`, documenting
// `text` and then the `members` lines.
function scriptApiEntry(name: string, type: string, members: readonly string[] = []): string[] {
  return [
    `- name: ${name}`,
    `  type: ${type}`,
    `  desc: ${name}`,
    "  members:",
    "  - name: text",
    "    type: function",
    "    desc: Draws text.",
    ...members,
  ];
}

// C++ that defines `Imgui_Text` and the `definitions`, registers `methods`
// under `imgui`, and runs the `registrations` while that table is on the stack.
function registeringCpp(
  methods: readonly string[],
  definitions: readonly string[] = [],
  registrations: readonly string[] = [],
): string[] {
  return [
    "static int Imgui_Text(lua_State* L) { return 0; }",
    ...definitions,
    "static const luaL_reg Module_methods[] = {",
    ...methods,
    "  {0, 0}",
    "};",
    "static void LuaInit(lua_State* L) {",
    '  luaL_register(L, "imgui", Module_methods);',
    ...registrations,
    "  lua_pop(L, 1);",
    "}",
  ];
}

// A `flags` member of type `flagsType` documenting `get(id: number): number`.
function flagsMember(flagsType: string): string[] {
  return [
    "  - name: flags",
    `    type: ${flagsType}`,
    "    desc: Flags.",
    "    members:",
    "    - name: get",
    "      type: function",
    "      desc: Reads a flag.",
    "      parameters:",
    "      - name: id",
    "        type: number",
    "      returns:",
    "      - name: value",
    "        type: number",
  ];
}

// `Imgui_FlagsGet`, which reads one number and returns two, in `Flags_methods`.
const FLAGS_DEFINITIONS = [
  "static int Imgui_FlagsGet(lua_State* L) {",
  "  lua_Number id = luaL_checknumber(L, 1);",
  "  lua_pushnumber(L, id);",
  "  lua_pushnumber(L, id);",
  "  return 2;",
  "}",
  "static const luaL_reg Flags_methods[] = {",
  '  {"get", Imgui_FlagsGet},',
  "  {0, 0}",
  "};",
];

// Sets a new table holding `Flags_methods` as the `flags` field of `imgui`.
const FLAGS_REGISTRATIONS = [
  "  lua_newtable(L);",
  "  luaL_register(L, 0, Flags_methods);",
  '  lua_setfield(L, -2, "flags");',
];

// `oracleFindings` over a vendored root holding one imgui ref, `IMGUI_KEY`,
// whose `.script_api` and registering C++ hold the given lines.
async function findingsOver(
  scriptApiLines: readonly string[],
  cppLines: readonly string[],
): Promise<Map<string, Mismatch>> {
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
        [IMGUI_KEY]: { scriptApi, registration, sha256: { [scriptApi]: "0", [registration]: "0" } },
      }),
    );
    write(scriptApi, scriptApiLines.join("\n"));
    write(registration, cppLines.join("\n"));
    return await oracleFindings(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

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

function declared(
  returnSlots: DeclaredFunction["returnSlots"],
  returnNil: DeclaredFunction["returnNil"] = returnSlots.map(() => false),
): DeclaredFunction {
  return {
    name: "ext.fn",
    minArgs: 0,
    maxArgs: 0,
    slots: [],
    returnCounts: [returnSlots.length],
    returnSlots,
    returnNil,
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

describe("returnNilMismatches", () => {
  test("a nil the binding pushes and the declaration omits is a finding", () => {
    expect(
      returnNilMismatches(
        binding({ count: 2, kinds: [["boolean"], ["number", "nil"]] }),
        declared([["boolean"], ["number"]]),
      ),
    ).toEqual([
      { name: "ext.fn", rule: "return-nil", slot: "2", extracted: "nil", declared: "non-nil" },
    ]);
  });

  test("a nil the declaration gives and the binding never pushes is a finding", () => {
    expect(
      returnNilMismatches(
        binding({ count: 2, kinds: [["boolean"], ["number"]] }),
        declared([["boolean"], ["number"]], [true, false]),
      ),
    ).toEqual([
      { name: "ext.fn", rule: "return-nil", slot: "1", extracted: "non-nil", declared: "nil" },
    ]);
  });

  test("agreement reports nothing", () => {
    expect(
      returnNilMismatches(
        binding({ count: 2, kinds: [["boolean"], ["nil", "string"]] }),
        declared([["boolean"], ["string"]], [false, true]),
      ),
    ).toEqual([]);
  });

  test("a position the extractor leaves manual, or the declaration leaves any, reports nothing", () => {
    expect(
      returnNilMismatches(
        binding({
          count: 2,
          kinds: [[], ["nil", "number"]],
          manual: [{ position: 1, reason: "helper Push pushes under a branch" }],
        }),
        declared([["number"], "any"], [true, false]),
      ),
    ).toEqual([]);
  });

  test("a dynamic count, and a position past the declared returns, report nothing", () => {
    expect(
      returnNilMismatches(
        binding({ count: "dynamic", kinds: [["nil", "number"]] }),
        declared([["number"]]),
      ),
    ).toEqual([]);
    expect(
      returnNilMismatches(
        binding({ count: 2, kinds: [["number"], ["nil", "number"]] }),
        declared([["number"]]),
      ),
    ).toEqual([]);
  });
});

describe("oracleFindings compares return nil", () => {
  // `input_text` returning `changed: boolean` and then `text` typed `textType`.
  const inputText = (textType: string) =>
    scriptApiEntry("imgui", "table", [
      "  - name: input_text",
      "    type: function",
      "    desc: Edits text.",
      "    returns:",
      "    - name: changed",
      "      type: boolean",
      "    - name: text",
      `      type: ${textType}`,
    ]);
  const inputTextCpp = registeringCpp(
    ['  {"text", Imgui_Text},', '  {"input_text", Imgui_InputText},'],
    [
      "static int Imgui_InputText(lua_State* L) {",
      "  bool changed = Imgui_Changed();",
      "  lua_pushboolean(L, changed);",
      "  if (changed) {",
      '    lua_pushstring(L, "text");',
      "  } else {",
      "    lua_pushnil(L);",
      "  }",
      "  return 2;",
      "}",
    ],
  );

  test(
    "a nil one branch pushes, which the declaration omits, is a return-nil finding",
    async () => {
      const findings = await findingsOver(inputText("string"), inputTextCpp);
      expect([...findings.keys()]).toEqual([`${IMGUI_KEY}:imgui.input_text:return-nil:2`]);
    },
    EMIT_TIMEOUT,
  );

  test(
    "documenting the value as string or nil reports nothing",
    async () => {
      const findings = await findingsOver(inputText("[string, nil]"), inputTextCpp);
      expect([...findings]).toEqual([]);
    },
    EMIT_TIMEOUT,
  );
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
});

describe("oracleFindings refuses a ref it cannot compare", () => {
  test(
    "a binding table naming a C function it never defines throws naming the source",
    async () => {
      await expect(
        findingsOver(
          scriptApiEntry("imgui", "table"),
          registeringCpp(['  {"text", Imgui_Text},', '  {"missing", Imgui_Missing},']),
        ),
      ).rejects.toThrow(
        /github\.com\/defold\/extension-imgui@0\.0\.0.*imgui\.missing -> Imgui_Missing not defined/s,
      );
    },
    EMIT_TIMEOUT,
  );

  test(
    "a registered namespace whose .script_api entry is not a table throws naming it",
    async () => {
      await expect(
        findingsOver(
          scriptApiEntry("imgui", "module"),
          registeringCpp(['  {"text", Imgui_Text},']),
        ),
      ).rejects.toThrow(
        /github\.com\/defold\/extension-imgui@0\.0\.0: \S+imgui\.script_api declares no table for imgui, which its C\+\+ registers/,
      );
    },
    EMIT_TIMEOUT,
  );

  test(
    "a registered namespace the .script_api names no table for throws naming it",
    async () => {
      await expect(
        findingsOver(
          scriptApiEntry("imgui_ext", "table"),
          registeringCpp(['  {"text", Imgui_Text},']),
        ),
      ).rejects.toThrow(
        /github\.com\/defold\/extension-imgui@0\.0\.0: \S+imgui\.script_api declares no table for imgui, which its C\+\+ registers/,
      );
    },
    EMIT_TIMEOUT,
  );

  test(
    "a registered subtable the .script_api documents as a scalar throws naming it",
    async () => {
      await expect(
        findingsOver(
          scriptApiEntry("imgui", "table", flagsMember("number")),
          registeringCpp(['  {"text", Imgui_Text},'], FLAGS_DEFINITIONS, FLAGS_REGISTRATIONS),
        ),
      ).rejects.toThrow(
        /github\.com\/defold\/extension-imgui@0\.0\.0: \S+imgui\.script_api declares no table for imgui\.flags, which its C\+\+ registers/,
      );
    },
    EMIT_TIMEOUT,
  );

  test(
    "C++ that registers no namespace throws naming the source",
    async () => {
      await expect(
        findingsOver(scriptApiEntry("imgui", "module"), [
          "static int Imgui_Text(lua_State* L) { return 0; }",
        ]),
      ).rejects.toThrow(
        /github\.com\/defold\/extension-imgui@0\.0\.0: the C\+\+ under \S+ registers no namespace/,
      );
    },
    EMIT_TIMEOUT,
  );
});

describe("oracleFindings compares a declared subtable", () => {
  test(
    "a subtable both sides define diffs its members",
    async () => {
      const findings = await findingsOver(
        scriptApiEntry("imgui", "table", flagsMember("table")),
        registeringCpp(['  {"text", Imgui_Text},'], FLAGS_DEFINITIONS, FLAGS_REGISTRATIONS),
      );
      expect([...findings]).toEqual([
        [
          `${IMGUI_KEY}:imgui.flags.get:return-count`,
          { name: "imgui.flags.get", rule: "return-count", extracted: "2", declared: "1" },
        ],
      ]);
    },
    EMIT_TIMEOUT,
  );

  test(
    "a documented subtable the C++ never registers reports each function unbound",
    async () => {
      const findings = await findingsOver(
        scriptApiEntry("imgui", "table", flagsMember("table")),
        registeringCpp(['  {"text", Imgui_Text},']),
      );
      expect([...findings]).toEqual([
        [
          `${IMGUI_KEY}:imgui.flags.get:missing-binding`,
          {
            name: "imgui.flags.get",
            rule: "missing-binding",
            extracted: "absent",
            declared: "declared",
          },
        ],
      ]);
    },
    EMIT_TIMEOUT,
  );
});

describe("return counts across signatures", () => {
  const bound = (
    maxArgs: number,
    slots: BindingFunction["slots"],
    returns: BindingFunction["returns"],
  ): BindingExtraction => ({
    functions: [
      {
        namespace: "ext",
        name: "f",
        cFunction: "Ext_F",
        file: "ext.cpp",
        minArgs: 0,
        maxArgs,
        slots,
        returns,
        manual: [],
      },
    ],
    constants: new Map(),
    constantFiles: new Map(),
    unresolved: [],
  });
  const twoNumbers: BindingFunction["returns"] = { count: 2, kinds: [["number"], ["number"]] };

  test(
    "one signature returning fewer values is a finding though another agrees",
    () => {
      const surface = readEmittedSurface([
        {
          namespace: "ext",
          contents: [
            'declare module "ext" {',
            "  function f(): LuaMultiReturn<[number, number]>;",
            "  function f(id: number): number;",
            "}",
          ].join("\n"),
        },
      ]);
      const bindings = bound(
        1,
        [{ index: 1, kinds: ["number"], optional: true, fields: [] }],
        twoNumbers,
      );
      expect(sourceMismatches(bindings, surface, ["ext"])).toEqual([
        { name: "ext.f", rule: "return-count", extracted: "2", declared: "2|1" },
      ]);
    },
    EMIT_TIMEOUT,
  );

  test(
    "a single signature's wrong count is one finding with the engine diff's evidence",
    () => {
      const surface = readEmittedSurface([
        { namespace: "ext", contents: 'declare module "ext" { function f(): number; }' },
      ]);
      expect(sourceMismatches(bound(0, [], twoNumbers), surface, ["ext"])).toEqual([
        { name: "ext.f", rule: "return-count", extracted: "2", declared: "1" },
      ]);
    },
    EMIT_TIMEOUT,
  );

  test("a dynamic count, and a variadic signature beside an agreeing one, report nothing", () => {
    expect(
      returnCountMismatches(binding({ count: "dynamic", kinds: [["number"]] }), declared([])),
    ).toEqual([]);
    expect(
      returnCountMismatches(binding(twoNumbers), {
        ...declared([["number"], ["number"]]),
        returnCounts: [2, "variadic"],
      }),
    ).toEqual([]);
  });

  test("a declaration with no signature reports the bound count", () => {
    expect(
      returnCountMismatches(binding(twoNumbers), {
        ...declared([]),
        returnCounts: [],
      }),
    ).toEqual([{ name: "ext.fn", rule: "return-count", extracted: "2", declared: "" }]);
  });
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

  test(
    "records no open verdict",
    async () => {
      // Every finding is corrected in SCRIPT_API_CORRECTIONS or accepted with a
      // reason quoting the C++; a new finding seeds as open and reds here.
      const current = await findings;
      const open = [
        ...[...current]
          .filter(([key]) => (verdicts[key]?.verdict ?? "open") === "open")
          .map(([key, m]) => `${key} ${evidence(m)}`),
        ...Object.entries(verdicts)
          .filter(([key, v]) => v.verdict === "open" && !current.has(key))
          .map(([key, v]) => `${key} (extracted ${v.extracted}, declared ${v.declared})`),
      ];
      if (open.length > 0) {
        throw new Error(
          `correct these in SCRIPT_API_CORRECTIONS, or accept them quoting the C++:\n${open.join("\n")}`,
        );
      }
    },
    EMIT_TIMEOUT,
  );

  test(
    "declares no slot whose explicit nil raises as taking nil",
    async () => {
      // Such a slot is left out of one call and required in the next; a `?`
      // would let TSTL pass the nil the C++ raises on.
      const nilRaising = [
        ...new Set([...(await findings).keys(), ...Object.keys(verdicts)]),
      ].filter((key) => key.includes(":nil-raises:"));
      expect(nilRaising).toEqual([]);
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
