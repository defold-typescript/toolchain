import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ENGINE_CAVEAT_NOTES,
  memberCorrectionKey,
  type ParamTypeCorrection,
  PROPERTY_KEY_RANGES,
  type PropertyKeyRange,
  type ReturnTypeCorrection,
  type StructMemberAddition,
  type TableSlotCuration,
} from "../src/emit-dts";
import {
  type BindingPin,
  type CorrectionPins,
  type EngineSourcePin,
  pinEvidenceKey,
} from "../src/engine-pin";
import {
  bindingEvidenceFor,
  bindingPinHolds,
  bindingPinHoldsInSource,
  enginePinHolds,
  KEYED_NIL_SLOTS,
  type KeyedNilSlot,
  keyNilSlots,
  keyTargetNilSlots,
  nilRaisingSlotsOf,
  targetBindingOptions,
} from "./binding-pin";
import { COMPARED_TARGETS } from "./engine-binding-diff";
import {
  type BindingFunction,
  type BindingSlot,
  readBindingsForTarget,
} from "./engine-binding-extract";
import type { EnginePinnedTable } from "./engine-pinned-tables";
import {
  type ApiTarget,
  generateModuleDeclaration,
  loadApiTargets,
  loadTargetModules,
} from "./regen";
import { REPLACEMENT_TABLES } from "./replacement-pins";
import { bindingsDir, vendoredTargets } from "./sync-engine-bindings";

const TARGET = "defold-1.14.0";
const FACTORY = "gamesys/src/gamesys/scripts/script_factory.cpp";

const NIL_PUSH: BindingPin = {
  file: FACTORY,
  cFunction: "FactoryComp_Create",
  contains: "lua_pushnil(L);",
};

describe("bindingPinHolds", () => {
  test("holds when the function body contains the snippet", () => {
    expect(bindingPinHolds(TARGET, NIL_PUSH)).toBe(true);
  });

  test("reads the named function's body, not the rest of the file", () => {
    // FactoryComp_GetStatus pushes this; FactoryComp_Create never does.
    expect(
      bindingPinHolds(TARGET, { ...NIL_PUSH, contains: "lua_pushinteger(L, (int)status);" }),
    ).toBe(false);
  });

  test("lacks inverts the test", () => {
    expect(
      bindingPinHolds(TARGET, {
        file: FACTORY,
        cFunction: "FactoryComp_Create",
        lacks: "lua_pushnil(L);",
      }),
    ).toBe(false);
    expect(
      bindingPinHolds(TARGET, {
        file: FACTORY,
        cFunction: "FactoryComp_Create",
        lacks: "lua_pushinteger(L, (int)status);",
      }),
    ).toBe(true);
  });

  test("contains and lacks must both hold", () => {
    expect(
      bindingPinHolds(TARGET, { ...NIL_PUSH, lacks: "lua_pushinteger(L, (int)status);" }),
    ).toBe(true);
    expect(bindingPinHolds(TARGET, { ...NIL_PUSH, lacks: "dmScript::PushHash(L, id);" })).toBe(
      false,
    );
  });

  test("whitespace and comments in the snippet never decide it", () => {
    expect(
      bindingPinHolds(TARGET, {
        ...NIL_PUSH,
        contains: "else\n{ /* spawn failed */ lua_pushnil ( L ) ;   // nil\n}",
      }),
    ).toBe(true);
  });

  test("a snippet is matched token by token, not as a substring", () => {
    expect(bindingPinHolds(TARGET, { ...NIL_PUSH, contains: "pushnil(L);" })).toBe(false);
  });

  test("a file the target does not vendor throws, naming the pin", () => {
    expect(() =>
      bindingPinHolds(TARGET, { ...NIL_PUSH, file: "gamesys/src/gamesys/scripts/no_such.cpp" }),
    ).toThrow(/no_such\.cpp.*FactoryComp_Create|FactoryComp_Create.*no_such\.cpp/);
  });

  test("a C function the file does not define throws, naming the pin", () => {
    expect(() => bindingPinHolds(TARGET, { ...NIL_PUSH, cFunction: "FactoryComp_Spawn" })).toThrow(
      /FactoryComp_Spawn/,
    );
  });

  test("a C function defined more than once in the file throws as ambiguous", () => {
    expect(() =>
      bindingPinHolds(TARGET, {
        file: "script/src/script_json.cpp",
        cFunction: "LuaToJson",
        contains: "lua_cjson_encode",
      }),
    ).toThrow(/LuaToJson.*ambiguous|ambiguous.*LuaToJson/);
  });

  test("a pin with no snippet throws", () => {
    expect(() =>
      bindingPinHolds(TARGET, { file: FACTORY, cFunction: "FactoryComp_Create" }),
    ).toThrow(/FactoryComp_Create/);
  });

  test("a target with no vendored bindings throws", () => {
    expect(() => bindingPinHolds("defold-1.9.8", NIL_PUSH)).toThrow(/defold-1\.9\.8/);
  });

  const PROBE_SOURCE = "static int Probe(lua_State* L) { int a = 1; return a; }";
  const PROBE = { file: "probe.cpp", cFunction: "Probe" } as const;

  test("opensWith holds only for a run the body opens with", () => {
    expect(bindingPinHoldsInSource(PROBE_SOURCE, { ...PROBE, opensWith: "int a = 1;" })).toBe(true);
    expect(bindingPinHoldsInSource(PROBE_SOURCE, { ...PROBE, opensWith: "return a;" })).toBe(false);
  });

  test("contains still matches a run anywhere in the body", () => {
    expect(bindingPinHoldsInSource(PROBE_SOURCE, { ...PROBE, contains: "return a;" })).toBe(true);
  });

  test("formerContains holds the pin on a body that shows an older spelling of contains", () => {
    const pin = { ...PROBE, contains: "int b = 1;", formerContains: ["int a = 1;"] };
    expect(bindingPinHoldsInSource(PROBE_SOURCE, pin)).toBe(true);
    expect(bindingPinHoldsInSource(PROBE_SOURCE.replace("int a", "int b"), pin)).toBe(true);
    expect(bindingPinHoldsInSource(PROBE_SOURCE.replace("int a", "int c"), pin)).toBe(false);
    expect(bindingPinHoldsInSource(PROBE_SOURCE, { ...pin, lacks: "return a;" })).toBe(false);
  });

  test("formerContains without contains, or beside a guard, throws", () => {
    expect(() =>
      bindingPinHoldsInSource(PROBE_SOURCE, { ...PROBE, formerContains: ["int a = 1;"] }),
    ).toThrow(/Probe.*formerContains/);
    expect(() =>
      bindingPinHoldsInSource(PROBE_SOURCE, {
        ...PROBE,
        contains: "int b = 1;",
        formerContains: ["int a = 1;"],
        guard: "X",
      }),
    ).toThrow(/Probe.*formerContains/);
  });

  test("opensWith refuses a run a preprocessor conditional splits", () => {
    const conditional =
      "static int Probe(lua_State* L) { int a = 1;\n#ifdef X\n#else\nint b = 2;\n#endif\nreturn a; }";
    expect(
      bindingPinHoldsInSource(conditional, { ...PROBE, opensWith: "int a = 1; return a;" }),
    ).toBe(false);
    expect(
      bindingPinHoldsInSource(conditional, { ...PROBE, contains: "int a = 1; return a;" }),
    ).toBe(true);
    expect(bindingPinHoldsInSource(conditional, { ...PROBE, opensWith: "int a = 1;" })).toBe(true);
  });

  test("opensWith reads the vendored body with its conditionals marked", () => {
    const LUASOCKET = { file: "script/src/script_luasocket.cpp", cFunction: "InitializeLuasocket" };
    // The body opens with `#if !defined(DM_LUASOCKET_UNSUPPORTED)`, which only the marked read shows.
    expect(bindingPinHolds(TARGET, { ...LUASOCKET, contains: "luaopen_socket_core(L);" })).toBe(
      true,
    );
    expect(bindingPinHolds(TARGET, { ...LUASOCKET, opensWith: "luaopen_socket_core(L);" })).toBe(
      false,
    );
  });

  test("contains reads the vendored body without conditional markers", () => {
    const MARSHMALLOW = {
      file: "script/src/script_sys.cpp",
      cFunction: "IsAndroidMarshmallowOrAbove",
    };
    // The two returns sit on either side of `#endif`, so only a read with no marker between them matches.
    expect(
      bindingPinHolds(TARGET, {
        ...MARSHMALLOW,
        contains:
          "return android_get_device_api_level() >= android_marshmallow_api_level; return false;",
      }),
    ).toBe(true);
  });
});

function apiTarget(id: string): ApiTarget {
  const found = loadApiTargets().find((candidate) => candidate.id === id);
  if (!found) throw new Error(`api-targets.json: no target ${id}`);
  return found;
}

function defaultTarget(): ApiTarget {
  const found = loadApiTargets().find((candidate) => candidate.default === true);
  if (!found) throw new Error("api-targets.json: no default target");
  return found;
}

function vendoredBindingText(target: ApiTarget, file: string): string {
  return readFileSync(join(bindingsDir(target), "engine", file), "utf8");
}

const COMPUTE_BINDING = "gamesys/src/gamesys/scripts/script_compute.cpp";
const B2D_V2_FORMER_BODY = "gamesys/src/gamesys/scripts/box2d/script_box2d_body_defold.cpp";
const B2D_V2_VELOCITY = [
  "get_linear_velocity_from_local_point",
  "get_linear_velocity_from_world_point",
] as const;

function caveatBinding(key: string): BindingPin {
  const binding = ENGINE_CAVEAT_NOTES.get(key)?.binding;
  if (!binding) throw new Error(`ENGINE_CAVEAT_NOTES: ${key} has no binding pin`);
  return binding;
}

describe("guard pins", () => {
  test("the compute pin holds only while its registration sits inside its #ifdef guard", () => {
    const pin = caveatBinding("compute");
    const source = vendoredBindingText(defaultTarget(), COMPUTE_BINDING);
    expect(bindingPinHoldsInSource(source, pin)).toBe(true);

    const lines = source.split("\n");
    const open = lines.findIndex((line) =>
      /^\s*#\s*ifdef\s+DM_HAVE_PLATFORM_COMPUTE_SUPPORT\b/.test(line),
    );
    let close = -1;
    for (let i = lines.length - 1; i > open && close === -1; i--) {
      if (/^\s*#\s*endif\b/.test(lines[i] ?? "")) close = i;
    }
    expect(open).toBeGreaterThanOrEqual(0);
    expect(close).toBeGreaterThan(open);
    const unguarded = lines.filter((_, i) => i !== open && i !== close).join("\n");
    expect(bindingPinHoldsInSource(unguarded, pin)).toBe(false);
  });

  test("a guard pin holds only for the macro it names, not a prefix of it", () => {
    const pin = caveatBinding("compute");
    const target = defaultTarget().id;
    expect(bindingPinHolds(target, pin)).toBe(true);
    expect(bindingPinHolds(target, { ...pin, guard: "DM_HAVE_PLATFORM_COMPUTE" })).toBe(false);
  });

  test("a pin with a guard and no contains throws, naming the pin", () => {
    expect(() =>
      bindingPinHoldsInSource("static int Probe(lua_State* L) { return 0; }", {
        file: "probe.cpp",
        cFunction: "Probe",
        lacks: "return 1;",
        guard: "PROBE_SUPPORT",
      }),
    ).toThrow(/probe\.cpp:Probe/);
  });
});

function slot(index: number, extra: Partial<BindingSlot> = {}): BindingSlot {
  return { index, kinds: ["number"], optional: false, fields: [], ...extra };
}

function bound(name: string, slots: BindingSlot[]): BindingFunction {
  return {
    namespace: "ns",
    name,
    cFunction: `Ns_${name}`,
    file: "ns.cpp",
    minArgs: 1,
    maxArgs: slots.length,
    slots,
    returns: { count: 0, kinds: [] },
    manual: [],
  };
}

function table(
  name: string,
  ...entries: readonly (readonly [string, CorrectionPins])[]
): EnginePinnedTable {
  return { name, entries };
}

describe("bindingEvidenceFor", () => {
  const meshCase: readonly [string, ReturnTypeCorrection] = [
    "bullet3d.shape.get_shape",
    {
      ts: "unknown",
      upstream: ["bullet3d.shape.definition"],
      reason: "",
      binding: {
        file: "gamesys/src/gamesys/scripts/bullet3d/script_bullet3d_shape.cpp",
        cFunction: "Shape_GetShape",
        contains: "case GIMPACT_SHAPE_PROXYTYPE: break;",
      },
    },
  ];

  test("a return correction's pin is evidence where the target's binding shows it", () => {
    expect([
      ...bindingEvidenceFor(
        apiTarget("defold-1.14.0"),
        [table("RETURN_TYPE_CORRECTIONS", meshCase)],
        [],
        [],
      ),
    ]).toEqual(["RETURN_TYPE_CORRECTIONS:bullet3d.shape.get_shape"]);
  });

  test("a release that does not ship the pinned file shows no evidence", () => {
    expect([
      ...bindingEvidenceFor(
        apiTarget("defold-1.13.1"),
        [table("RETURN_TYPE_CORRECTIONS", meshCase)],
        [],
        [],
      ),
    ]).toEqual([]);
  });

  test("a release that predates the pinned function shows no evidence", () => {
    const blendCase: readonly [string, ParamTypeCorrection] = [
      "render.set_blend_func_separate:param:source_factor_color",
      {
        adds: "graphics.BlendFactor",
        upstream: ["number"],
        reason: "",
        binding: {
          file: "render/src/render/render_script.cpp",
          cFunction: "RenderScript_SetBlendFuncSeparate",
          contains: "if (!CheckBlendFactor(factors[f]))",
        },
      },
    ];
    expect([
      ...bindingEvidenceFor(
        apiTarget("defold-1.12.4"),
        [table("PARAM_TYPE_CORRECTIONS", blendCase)],
        [],
        [],
      ),
    ]).toEqual([]);
    expect([
      ...bindingEvidenceFor(
        apiTarget("defold-1.13.0"),
        [table("PARAM_TYPE_CORRECTIONS", blendCase)],
        [],
        [],
      ),
    ]).toEqual(["PARAM_TYPE_CORRECTIONS:render.set_blend_func_separate:param:source_factor_color"]);
  });

  test("a struct member addition is evidence only where its binding file and function exist", () => {
    const key = memberCorrectionKey(
      "bullet3d.constraint.generic_6dof_params",
      "use_linear_reference_frame_a",
    );
    const addition: readonly [string, StructMemberAddition] = [
      key,
      {
        member: { type: "nil", isOptional: true, doc: "" },
        binding: {
          file: "gamesys/src/gamesys/scripts/bullet3d/script_bullet3d_constraint.cpp",
          cFunction: "Constraint_CreateGeneric6Dof",
          contains:
            'RejectIneffectiveField(L, 3, "use_linear_reference_frame_a", "generic 6-DOF");',
        },
      },
    ];
    expect([...bindingEvidenceFor(apiTarget("defold-1.14.2"), [], [addition], [])]).toEqual([
      pinEvidenceKey("STRUCT_MEMBER_ADDITIONS", key),
    ]);
    expect([...bindingEvidenceFor(apiTarget("defold-1.13.1"), [], [addition], [])]).toEqual([]);
  });

  test("a holding param pin is evidence under its table's ledger line, never the bare key", () => {
    const evidence = bindingEvidenceFor(apiTarget("defold-1.14.0"));
    const key = "go.animate:param:playback";
    expect(evidence.has(pinEvidenceKey("PARAM_TYPE_CORRECTIONS", key))).toBe(true);
    expect(evidence.has(key)).toBe(false);
    expect([...evidence].filter((line) => !line.includes(":"))).toEqual([]);
  });

  test("an engine-pinned key range is evidence on every vendored target", () => {
    for (const target of vendoredTargets()) {
      expect({
        target: target.id,
        has: bindingEvidenceFor(target).has(TEXTURE_RANGE_LINE),
      }).toEqual({
        target: target.id,
        has: true,
      });
    }
    expect(bindingEvidenceFor(apiTarget("defold-1.9.8")).has(TEXTURE_RANGE_LINE)).toBe(false);
  });

  test("every vendored target carries anchor and playback correction evidence", () => {
    const keys = [
      "PARAM_TYPE_CORRECTIONS:gui.set_xanchor:param:anchor",
      "PARAM_TYPE_CORRECTIONS:gui.set_yanchor:param:anchor",
      "RETURN_TYPE_CORRECTIONS:gui.get_xanchor",
      "RETURN_TYPE_CORRECTIONS:gui.get_yanchor",
      "PARAM_TYPE_CORRECTIONS:go.animate:param:playback",
      "TABLE_FIELD_TYPE_OVERRIDES:resource.create_atlas:param:table:animations[].playback",
      "TABLE_FIELD_TYPE_OVERRIDES:resource.set_atlas:param:table:animations[].playback",
      "TABLE_FIELD_TYPE_OVERRIDES:resource.get_atlas:return:data:animations[].playback",
    ];
    for (const target of vendoredTargets()) {
      const evidence = bindingEvidenceFor(target);
      expect({ target: target.id, keys: keys.filter((key) => evidence.has(key)) }).toEqual({
        target: target.id,
        keys,
      });
    }
    const refDoc = loadApiTargets().find((candidate) => (candidate.source ?? null) !== null);
    if (!refDoc) throw new Error("api-targets.json: no ref-doc target");
    expect(keys.filter((key) => bindingEvidenceFor(refDoc).has(key))).toEqual([]);
  });

  test("a table slot curation is evidence where its binding pin, or every engine pin, holds", () => {
    const key = "collectionfactory.create:param:properties";
    const line = pinEvidenceKey("TABLE_SLOT_CURATIONS", key);
    const evidenceOf = (curation: TableSlotCuration): string[] => [
      ...bindingEvidenceFor(
        apiTarget("defold-1.14.0"),
        [table("TABLE_SLOT_CURATIONS", [key, curation])],
        [],
        [],
      ),
    ];
    const bound: TableSlotCuration = {
      kind: "verbatim",
      ts: "PlainTable",
      binding: {
        file: "gamesys/src/gamesys/scripts/script_collection_factory.cpp",
        cFunction: "CollectionFactoryComp_Create",
        contains: "dmhash_t instance_id = dmScript::CheckHash(L, -2);",
      },
    };
    expect(evidenceOf(bound)).toEqual([line]);
    const engine = MODEL_PINS.slice(0, 2);
    expect(evidenceOf({ kind: "verbatim", ts: "PlainTable", engine })).toEqual([line]);
    const oneFails = [...engine, { ...RENDER_H_PIN, contains: RENDER_H_PIN_AT_8 }];
    expect(evidenceOf({ kind: "verbatim", ts: "PlainTable", engine: oneFails })).toEqual([]);
    expect(evidenceOf({ kind: "verbatim", ts: "PlainTable" })).toEqual([]);
  });

  test("a key range whose pin does not hold is no evidence", () => {
    const falsified: readonly [string, PropertyKeyRange] = [
      "model.textureN",
      {
        ...MODEL_TEXTURE_RANGE,
        engine: { last: 15, pins: [{ ...RENDER_H_PIN, contains: RENDER_H_PIN_AT_8 }] },
      },
    ];
    expect([...bindingEvidenceFor(apiTarget("defold-1.14.0"), [], [], [falsified])]).toEqual([]);
  });
});

describe("engine-pinned correction tables", () => {
  const evidence = bindingEvidenceFor(defaultTarget());

  test("every engine caveat note holds on the default target", () => {
    const lines = [...ENGINE_CAVEAT_NOTES.keys()].map((key) =>
      pinEvidenceKey("ENGINE_CAVEAT_NOTES", key),
    );
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => !evidence.has(line))).toEqual([]);
  });

  test.each(["defold-1.12.4", defaultTarget().id])(
    "%s: both Box2D v2 velocity hovers carry the engine caveat note",
    (id) => {
      const target = apiTarget(id);
      const entry = loadTargetModules(target).find((module) => module.namespace === "b2d.body");
      if (!entry) throw new Error(`${id}: no b2d.body module`);
      const { contents } = generateModuleDeclaration(entry, targetBindingOptions(target));
      for (const name of B2D_V2_VELOCITY) {
        const note = ENGINE_CAVEAT_NOTES.get(`b2d.body.${name}`)?.note;
        if (!note) throw new Error(`ENGINE_CAVEAT_NOTES: b2d.body.${name} has no note`);
        const at = contents.indexOf(`function ${name}(`);
        expect(at).toBeGreaterThan(-1);
        expect(contents.slice(contents.lastIndexOf("/**", at), at)).toContain(note);
      }
    },
  );

  test.each(B2D_V2_VELOCITY)(
    "1.12.4: the %s pin rests on its own function's body-slot point read",
    (name) => {
      const cFunction = readBindingsForTarget("defold-1.12.4").functions.find(
        (fn) => fn.namespace === "b2d.body" && fn.name === name && fn.file === B2D_V2_FORMER_BODY,
      )?.cFunction;
      if (!cFunction)
        throw new Error(`defold-1.12.4: no b2d.body.${name} in ${B2D_V2_FORMER_BODY}`);
      const source = vendoredBindingText(apiTarget("defold-1.12.4"), B2D_V2_FORMER_BODY);
      const header = source.indexOf(`static int ${cFunction}(`);
      expect(header).toBeGreaterThan(-1);
      const bodySlotRead = "CheckVec2(L, 1, GetPhysicsScale())";
      const at = source.indexOf(bodySlotRead, header);
      expect(at).toBeGreaterThan(-1);
      const fixed = `${source.slice(0, at)}CheckVec2(L, 2, GetPhysicsScale())${source.slice(at + bodySlotRead.length)}`;
      expect(fixed).not.toBe(source);

      const own = caveatBinding(`b2d.body.${name}`);
      const other = caveatBinding(
        `b2d.body.${B2D_V2_VELOCITY.find((candidate) => candidate !== name)}`,
      );
      expect(bindingPinHoldsInSource(source, own)).toBe(true);
      expect(bindingPinHoldsInSource(source, other)).toBe(true);
      expect(bindingPinHoldsInSource(fixed, own)).toBe(false);
      expect(bindingPinHoldsInSource(fixed, other)).toBe(true);
    },
  );

  test.each([
    "PROPERTY_TYPE_CORRECTIONS",
    "ENGINE_SLOT_RULES",
    "LIST_FIELD_CORRECTIONS",
    "CALLBACK_SIGNATURE_CURATIONS",
    "TYPEDEF_ALIAS_CORRECTIONS",
    "RETURN_TYPE_OVERRIDES",
    "NESTED_FIELD_CURATIONS",
    "MESSAGE_FIELD_CORRECTIONS",
    "MESSAGE_FIELD_CONSTANT_GROUPS",
    "MESSAGE_ENGINE_CORRECTIONS",
  ])("%s: each engine-pinned entry the ledger registers is evidence where it holds", (name) => {
    const table = REPLACEMENT_TABLES.find((candidate) => candidate.name === name);
    if (!table) throw new Error(`${name} is not registered`);
    const lines = [...table.entries]
      .filter(([, entry]) => table.pinsOf(entry).some((kind) => kind !== "refDoc"))
      .map(([key]) => pinEvidenceKey(name, key));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => !evidence.has(line))).toEqual([]);
  });
});

const MODEL_TEXTURE_RANGE = PROPERTY_KEY_RANGES.get("model.textureN") as PropertyKeyRange;
const TEXTURE_RANGE_LINE = pinEvidenceKey("PROPERTY_KEY_RANGES", "model.textureN");
const MODEL_PINS: readonly EngineSourcePin[] = MODEL_TEXTURE_RANGE.engine?.pins ?? [];
const RENDER_H_PIN = MODEL_PINS.find(
  (pin) => pin.file === "render/src/dmsdk/render/render.h",
) as EngineSourcePin;
const RENDER_H_PIN_AT_8 = "static const uint32_t MAX_TEXTURE_COUNT = 8;";

describe("enginePinHolds", () => {
  test("each model texture pin holds on the 1.14.0 engine source", () => {
    expect(MODEL_PINS.length).toBe(4);
    for (const pin of MODEL_PINS) {
      expect({ pin, holds: enginePinHolds(TARGET, pin) }).toEqual({ pin, holds: true });
    }
  });

  test("a pin the source contradicts does not hold", () => {
    expect(enginePinHolds(TARGET, { ...RENDER_H_PIN, contains: RENDER_H_PIN_AT_8 })).toBe(false);
  });

  test("a pin on a function's body is not matched in the rest of the file", () => {
    expect(
      enginePinHolds(TARGET, {
        file: "gamesys/src/gamesys/components/comp_model.cpp",
        cFunction: "CompModelGetProperty",
        contains: "static int32_t FindNextFreeTextureSlot(dmRender::RenderObject* ro)",
      }),
    ).toBe(false);
  });

  test("a file the target does not vendor throws, naming the file", () => {
    expect(() =>
      enginePinHolds(TARGET, { ...RENDER_H_PIN, file: "render/src/dmsdk/render/no_such.h" }),
    ).toThrow(/no_such\.h/);
  });

  test("a C function the file does not define throws, naming it", () => {
    expect(() =>
      enginePinHolds(TARGET, {
        file: "gamesys/src/gamesys/components/comp_model.cpp",
        cFunction: "CompModelNoSuchProperty",
        contains: "params.m_PropertyId",
      }),
    ).toThrow(/CompModelNoSuchProperty/);
  });
});

describe("nil-raising slots", () => {
  test("a vendored target lists each omittable slot whose explicit nil raises", () => {
    const slots = targetBindingOptions(apiTarget(TARGET)).nilRaisingSlots;
    // gui_script.cpp:2276-2279 and :1548-1563, render_script.cpp:1931-1934.
    expect(slots?.get("gui.new_texture")).toEqual([6]);
    expect(slots?.get("gui.animate")).toEqual([6]);
    expect(slots?.get("render.draw")).toEqual([2]);
    // render_script.cpp:1431-1435 defaults a nil target; only the options raise.
    expect(slots?.get("render.set_render_target")).toEqual([2]);
  });

  test("a target with no vendored bindings carries none", () => {
    const refDoc = loadApiTargets().find((candidate) => (candidate.source ?? null) !== null);
    if (!refDoc) throw new Error("api-targets.json: no ref-doc target");
    expect(targetBindingOptions(refDoc).nilRaisingSlots).toBeUndefined();
  });

  test("a slot is listed only when every binding of the function raises there", () => {
    const raising = bound("f", [slot(1), slot(2, { optional: true, nilRaises: true })]);
    const accepting = bound("f", [slot(1), slot(2, { optional: true })]);
    expect([...nilRaisingSlotsOf([raising, raising])]).toEqual([["ns.f", [2]]]);
    expect([...nilRaisingSlotsOf([raising, accepting])]).toEqual([]);
  });

  test("several slots of one function are listed in ascending order", () => {
    const fn = bound("g", [
      slot(1),
      slot(3, { optional: true, nilRaises: true }),
      slot(2, { optional: true, nilRaises: true }),
    ]);
    expect([...nilRaisingSlotsOf([fn])]).toEqual([["ns.g", [2, 3]]]);
  });
});

describe("keyNilSlots", () => {
  const ENTRY: KeyedNilSlot = {
    keyedBy: 2,
    reason: "the binding returns before it reads argument 3 for some keys",
    binding: { file: "gui/src/gui_script.cpp", cFunction: "LuaGet", contains: "lua_gettop(L)" },
  };
  const ENTRIES = new Map([["gui.get:3", ENTRY]]);
  const guiGet: BindingFunction = {
    ...bound("get", [slot(1), slot(2), slot(3, { optional: true, nilRaises: true })]),
    namespace: "gui",
  };

  test("a slot whose pin holds is keyed by its argument and no longer raises", () => {
    const [keyed] = keyNilSlots([guiGet], () => true, ENTRIES);
    expect(keyed?.slots[2]).toEqual({
      index: 3,
      kinds: ["number"],
      optional: true,
      fields: [],
      nilKeyedBy: 2,
    });
    expect(keyed?.slots[0]).toEqual(guiGet.slots[0] as BindingSlot);
    expect(keyed?.slots[1]).toEqual(guiGet.slots[1] as BindingSlot);
  });

  test("a slot whose pin does not hold keeps its nil handling", () => {
    const [kept] = keyNilSlots([guiGet], () => false, ENTRIES);
    expect(kept?.slots[2]).toEqual(guiGet.slots[2] as BindingSlot);
  });

  test.each(COMPARED_TARGETS.map((target) => target.id))(
    "%s keys gui.get's options by the property and leaves gui.set's raising",
    (targetId) => {
      const functions = keyTargetNilSlots(targetId, readBindingsForTarget(targetId).functions);
      const slotOf = (name: string, index: number) =>
        functions
          .find((fn) => fn.namespace === "gui" && fn.name === name)
          ?.slots.find((candidate) => candidate.index === index);
      expect(slotOf("get", 3)?.nilKeyedBy).toBe(2);
      expect(slotOf("get", 3)?.nilRaises).toBeUndefined();
      expect(slotOf("set", 4)?.nilRaises).toBe(true);
      expect(slotOf("set", 4)?.nilKeyedBy).toBeUndefined();
    },
  );

  test("the gui.get pin holds only while its run opens LuaGet's body", () => {
    const pin = KEYED_NIL_SLOTS.get("gui.get:3")?.binding;
    if (!pin) throw new Error("KEYED_NIL_SLOTS: no gui.get:3 entry");
    const source = vendoredBindingText(defaultTarget(), pin.file);
    expect(bindingPinHoldsInSource(source, pin)).toBe(true);

    const header = /static int LuaGet\(lua_State\* L\)\s*\{/g;
    expect(source.match(header)).toHaveLength(1);
    const readsSlotFirst = source.replace(
      header,
      (opening) => `${opening}\n    if (lua_gettop(L) >= 3) { luaL_checktype(L, 3, LUA_TTABLE); }`,
    );
    expect(bindingPinHoldsInSource(readsSlotFirst, pin)).toBe(false);
    const run = pin.opensWith;
    if (run === undefined) throw new Error("KEYED_NIL_SLOTS: gui.get:3 pin has no opensWith");
    expect(
      bindingPinHoldsInSource(readsSlotFirst, {
        file: pin.file,
        cFunction: pin.cFunction,
        contains: run,
      }),
    ).toBe(true);
  });

  test("the gui.get pin refuses a conditional before or inside its run", () => {
    const pin = KEYED_NIL_SLOTS.get("gui.get:3")?.binding;
    if (!pin) throw new Error("KEYED_NIL_SLOTS: no gui.get:3 entry");
    const run = pin.opensWith;
    if (run === undefined) throw new Error("KEYED_NIL_SLOTS: gui.get:3 pin has no opensWith");
    const source = vendoredBindingText(defaultTarget(), pin.file);
    const conditional =
      "\n#if defined(DM_PLATFORM_WEB)\n#else\n    if (lua_gettop(L) >= 3) { luaL_checktype(L, 3, LUA_TTABLE); }\n#endif\n";
    const insertAfter = (at: RegExp): string => {
      expect(source.match(at)).toHaveLength(1);
      return source.replace(at, (opening) => `${opening}${conditional}`);
    };
    const before = insertAfter(/static int LuaGet\(lua_State\* L\)\s*\{/g);
    const inside = insertAfter(
      /static int LuaGet\(lua_State\* L\)\s*\{\s*DM_LUA_STACK_CHECK\(L, 1\);/g,
    );
    for (const changed of [before, inside]) {
      expect(bindingPinHoldsInSource(changed, pin)).toBe(false);
      expect(
        bindingPinHoldsInSource(changed, {
          file: pin.file,
          cFunction: pin.cFunction,
          contains: run,
        }),
      ).toBe(true);
    }
  });

  test("the gui.get pin refuses a conditional whose directive name touches a block comment or a parenthesis", () => {
    const pin = KEYED_NIL_SLOTS.get("gui.get:3")?.binding;
    if (!pin) throw new Error("KEYED_NIL_SLOTS: no gui.get:3 entry");
    const run = pin.opensWith;
    if (run === undefined) throw new Error("KEYED_NIL_SLOTS: gui.get:3 pin has no opensWith");
    const source = vendoredBindingText(defaultTarget(), pin.file);
    const replaceOnce = (text: string, at: RegExp, insert: string): string => {
      expect(text.match(at)).toHaveLength(1);
      return text.replace(at, (matched) => `${matched}${insert}`);
    };
    const elseArm = "if (lua_gettop(L) >= 3) { luaL_checktype(L, 3, LUA_TTABLE); }";
    for (const opening of [
      "#if defined(DM_PLATFORM_WEB)",
      "#if/**/defined(DM_PLATFORM_WEB)",
      "#ifdef/**/DM_PLATFORM_WEB",
      "#if(defined(DM_PLATFORM_WEB))",
    ]) {
      const opened = replaceOnce(
        source,
        /static int LuaGet\(lua_State\* L\)\s*\{/g,
        `\n${opening}\n`,
      );
      const changed = replaceOnce(
        opened,
        /dmGameObject::LuaToPropertyOptions\(L, 3, &options_result\);\s*\}/g,
        `\n#else\n    ${elseArm}\n${run}\n#endif\n`,
      );
      expect({ opening, holds: bindingPinHoldsInSource(changed, pin) }).toEqual({
        opening,
        holds: false,
      });
      expect({
        opening,
        holds: bindingPinHoldsInSource(changed, {
          file: pin.file,
          cFunction: pin.cFunction,
          contains: run,
        }),
      }).toEqual({ opening, holds: true });
      // The read drops the `#else` arm only when the opening line starts a group.
      expect({
        opening,
        holds: bindingPinHoldsInSource(changed, {
          file: pin.file,
          cFunction: pin.cFunction,
          lacks: elseArm,
        }),
      }).toEqual({ opening, holds: true });
    }
  });
});
