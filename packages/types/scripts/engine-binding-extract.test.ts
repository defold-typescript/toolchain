import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  type BindingFunction,
  extractBindings,
  MAX_BRANCH_KEYS,
  mergeBindings,
  readBindingsForTarget,
  UNBOUND_NAMESPACES,
} from "./engine-binding-extract";
import { loadApiTargets, MODULE_MANIFEST } from "./regen";

const extraction = readBindingsForTarget("defold-1.13.1");

function binding(namespace: string, name: string): BindingFunction {
  const found = extraction.functions.filter((f) => f.namespace === namespace && f.name === name);
  expect(found).toHaveLength(1);
  return found[0] as BindingFunction;
}

function slot(fn: BindingFunction, index: number) {
  return fn.slots.find((s) => s.index === index);
}

function variant(namespace: string, name: string, file: string): BindingFunction {
  const found = extraction.functions.find(
    (f) => f.namespace === namespace && f.name === name && f.file.endsWith(file),
  );
  if (!found) throw new Error(`${namespace}.${name} is not bound in ${file}`);
  return found;
}

describe("registration", () => {
  test("reads a module's register table", () => {
    const sprite = extraction.functions.filter((f) => f.namespace === "sprite").map((f) => f.name);
    expect(sprite).toContain("play_flipbook");
    expect(sprite).toContain("set_hflip");
  });

  test("names a nested table after the field it is stored under", () => {
    const getPosition = extraction.functions.filter(
      (f) => f.namespace === "b2d.body" && f.name === "get_position",
    );
    expect(getPosition.map((f) => f.file).sort()).toEqual([
      "gamesys/src/gamesys/scripts/box2d/v2/script_box2d_body_v2.cpp",
      "gamesys/src/gamesys/scripts/box2d/v3/script_box2d_body_v3.cpp",
    ]);
    expect(
      extraction.functions.some((f) => f.namespace === "b2d" && f.name === "get_position"),
    ).toBe(false);
    expect(extraction.constants.get("b2d.body")).toContain("B2_DYNAMIC_BODY");
  });

  test("binds every engine namespace or names why it has no binding", () => {
    const bound = new Set(
      readBindingsForTarget(
        loadApiTargets().find((target) => target.default === true)?.id ?? "",
      ).functions.map((f) => f.namespace),
    );
    const missing = MODULE_MANIFEST.map((m) => m.namespace).filter(
      (ns) => !bound.has(ns) && !UNBOUND_NAMESPACES.has(ns),
    );
    expect(missing).toEqual([]);
    for (const ns of UNBOUND_NAMESPACES.keys()) expect(bound.has(ns)).toBe(false);
  });
});

// 1.13.2's bullet3d registers each sub-table inside a helper: behind a
// stack-neutral `dmScript::RegisterUserType`, through `lua_getfield` into an
// existing sub-table, and with constants set by a `SetIntegerConstant` helper.
describe("bullet3d registration idioms", () => {
  const current = readBindingsForTarget("defold-1.13.2");
  const names = (namespace: string) =>
    current.functions.filter((f) => f.namespace === namespace).map((f) => f.name);

  test("a sub-table registered after a stack-neutral helper keeps its namespace", () => {
    expect(names("bullet3d.shape")).toContain("get_shape");
    expect(names("bullet3d.constraint")).toContain("create_hinge");
  });

  test("functions registered into a sub-table fetched with lua_getfield bind there", () => {
    expect(names("bullet3d.collision_object")).toContain("get_shapes");
    expect(names("bullet3d.collision_object")).toContain("get_shape_count");
  });

  test("a metatable filled inside the helper binds nothing to the module", () => {
    expect(names("bullet3d").filter((name) => name.startsWith("__"))).toEqual([]);
  });

  test("a constant set through a helper with a literal name is registered", () => {
    expect(current.constants.get("bullet3d.shape")).toContain("SHAPE_TYPE_BOX");
    expect(current.constants.get("bullet3d.constraint")).toContain("CONSTRAINT_TYPE_HINGE");
    expect(current.constants.get("bullet3d.rigid_body")).toContain("BT_DISABLE_WORLD_GRAVITY");
  });
});

describe("slot kinds through helpers", () => {
  const get = binding("go", "get");

  test("go.get resolves its url slot through dmScript::ResolveURL", () => {
    expect(slot(get, 1)).toMatchObject({ kinds: ["hash", "string", "url"], optional: false });
  });

  test("go.get unions the lua_isstring branch with dmScript::CheckHash", () => {
    expect(slot(get, 2)).toMatchObject({ kinds: ["hash", "string"], optional: false });
  });

  test("go.get follows its options table into the property-options helpers", () => {
    const options = slot(get, 3);
    expect(options).toMatchObject({ kinds: ["table"], optional: true });
    expect(options?.fields).toEqual(["index", "key", "keys"]);
  });
});

describe("arity", () => {
  test("vmath.vector3 accepts the argument counts its lua_gettop branches name", () => {
    const vector3 = binding("vmath", "vector3");
    expect(vector3.arities).toEqual([0, 1, 3]);
    expect(vector3.minArgs).toBe(0);
    expect(vector3.maxArgs).toBe(3);
  });

  test("sprite.play_flipbook has two required and two optional slots", () => {
    const play = binding("sprite", "play_flipbook");
    expect(play.minArgs).toBe(2);
    expect(play.maxArgs).toBe(4);
    expect(slot(play, 1)).toMatchObject({ kinds: ["hash", "string", "url"], optional: false });
    expect(slot(play, 2)).toMatchObject({ kinds: ["hash", "string"], optional: false });
    expect(slot(play, 3)).toMatchObject({ kinds: ["function"], optional: true });
    expect(slot(play, 4)).toMatchObject({ kinds: ["table"], optional: true });
  });
});

describe("optionality", () => {
  test("a slot dmScript::ResolveURL alone reads may be omitted", () => {
    const getFov = binding("camera", "get_fov");
    expect(getFov.minArgs).toBe(0);
    expect(slot(getFov, 1)).toMatchObject({ optional: true });
  });

  test("a helper guarding its read with `index <= top && !lua_isnil` leaves the slot optional", () => {
    const screenToWorld = binding("camera", "screen_to_world");
    expect(screenToWorld.minArgs).toBe(1);
    expect(slot(screenToWorld, 2)).toMatchObject({ optional: true });
  });

  test("a helper comparing the top against the index it was handed leaves the slot optional", () => {
    const getPosition = binding("go", "get_position");
    expect(getPosition.minArgs).toBe(0);
    expect(getPosition.maxArgs).toBe(1);
  });

  test("lua_isnil admits nil but not an absent argument", () => {
    const moveAbove = binding("gui", "move_above");
    expect(slot(moveAbove, 2)).toMatchObject({ optional: true });
    expect(moveAbove.minArgs).toBe(2);
  });

  test("an error raised when a slot is nil, or when too few arguments came, makes it required", () => {
    expect(slot(binding("go", "exists"), 1)).toMatchObject({ optional: false });
    expect(binding("particlefx", "play").minArgs).toBe(1);
    expect(binding("json", "decode").minArgs).toBe(1);
  });

  test("a nonzero argument count guard reads slot 1 only when it is present", () => {
    expect(binding("go", "delete").minArgs).toBe(0);
  });

  test("statements after `if (lua_isnoneornil(L, i)) return fallback;` run only when the slot is present", () => {
    for (const file of ["script_box2d_world_v2.cpp", "script_box2d_world_v3.cpp"]) {
      const castRay = variant("b2d.world", "cast_ray", file);
      expect(castRay.minArgs).toBe(3);
      expect(slot(castRay, 4)).toMatchObject({ kinds: ["table"], optional: true });
      expect(slot(castRay, 5)).toMatchObject({ kinds: ["number"], optional: true });
    }
  });

  test("a slot read only behind a type probe of itself is skipped when absent", () => {
    const animate = binding("gui", "animate");
    expect(animate.minArgs).toBe(5);
    expect(slot(animate, 7)).toMatchObject({ kinds: ["function"], optional: true });
  });

  test("an error on the failed branch of a probe chain makes every probed slot required", () => {
    const colorMask = binding("render", "set_color_mask");
    expect(colorMask.minArgs).toBe(4);
    expect(colorMask.slots.map((s) => s.optional)).toEqual([false, false, false, false]);
  });

  test("dmScript::GetComponentFromLua refuses the calling script's own URL", () => {
    expect(slot(binding("factory", "get_status"), 1)).toMatchObject({
      kinds: ["string", "url"],
      optional: false,
    });
  });

  test("a component lookup refuses a hash even where dmScript::ResolveURL read the slot first", () => {
    expect(slot(binding("label", "get_text"), 1)).toMatchObject({ kinds: ["string", "url"] });
    // ResolveURL alone takes a hash: load posts to the proxy without a lookup.
    expect(slot(binding("collectionproxy", "load"), 1)).toMatchObject({
      kinds: ["hash", "string", "url"],
    });
  });

  test("a guarded read keeps its guard past the comma in a braced or scoped template argument list", () => {
    const dir = mkdtempSync(join(tmpdir(), "braced-template-"));
    try {
      writeFileSync(
        join(dir, "probe_script.cpp"),
        `template <typename A, typename B> struct Reader
        {
          static int Read(lua_State* L, int index) { return luaL_checkinteger(L, index); }
        };
        static int Probe_BracedElse(lua_State* L)
        {
          std::pair<int, int> range = lua_gettop(L) < 1 ? std::pair<int, int>{0, 100} : std::pair<int, int>{0, luaL_checkinteger(L, 1)};
          return 0;
        }
        static int Probe_BracedAfterAnd(lua_State* L)
        {
          bool ok = lua_gettop(L) >= 1 && std::pair<int, int>{0, luaL_checkinteger(L, 1)}.second > 0;
          return 0;
        }
        static int Probe_ScopedElse(lua_State* L)
        {
          int value = lua_gettop(L) < 1 ? 0 : Reader<int, int>::Read(L, 1);
          return 0;
        }
        static int Probe_ComparisonAfterOr(lua_State* L)
        {
          int a = 1, b = 2;
          bool x = (lua_gettop(L) < 1 || a < b, a > luaL_checkinteger(L, 1));
          return 0;
        }
        static const luaL_reg PROBE_FUNCTIONS[] = {
          {"braced_else", Probe_BracedElse},
          {"braced_after_and", Probe_BracedAfterAnd},
          {"scoped_else", Probe_ScopedElse},
          {"comparison_after_or", Probe_ComparisonAfterOr},
          {0, 0}
        };
        void ScriptProbeRegister(lua_State* L) {
          luaL_register(L, "probe", PROBE_FUNCTIONS);
          lua_pop(L, 1);
        }`,
      );
      const functions = new Map(extractBindings(dir).functions.map((f) => [f.name, f] as const));
      expect([...functions.keys()].sort()).toEqual([
        "braced_after_and",
        "braced_else",
        "comparison_after_or",
        "scoped_else",
      ]);
      for (const name of ["braced_else", "braced_after_and", "scoped_else"]) {
        const fn = functions.get(name) as BindingFunction;
        expect({ name, minArgs: fn.minArgs, maxArgs: fn.maxArgs }).toEqual({
          name,
          minArgs: 0,
          maxArgs: 1,
        });
        expect(slot(fn, 1)).toMatchObject({ kinds: ["number"], optional: true });
      }
      // `a < b, a > luaL_checkinteger(L, 1)` is two comparisons, so its comma
      // still separates operands and the `||` guard does not reach the read.
      const comparison = functions.get("comparison_after_or") as BindingFunction;
      expect(comparison.minArgs).toBe(1);
      expect(slot(comparison, 1)).toMatchObject({ kinds: ["number"], optional: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("reads through helpers and locals", () => {
  test("a binding that only forwards to another reads what that one reads", () => {
    const localCenter = variant("b2d.body", "get_local_center", "script_box2d_body_v3.cpp");
    expect(localCenter.minArgs).toBe(1);
    expect(slot(localCenter, 1)).toMatchObject({ kinds: ["userdata"], optional: false });
  });

  test("a local holding AbsIndex(L, n) names slot n", () => {
    const createChain = variant("b2d.body", "create_chain", "script_box2d_chain_v3.cpp");
    expect(createChain.minArgs).toBe(2);
    expect(slot(createChain, 2)?.fields).toContain("vertices");
  });

  test("a helper handed only out-pointers still reads the caller's literal slots", () => {
    const meshEnabled = binding("model", "get_mesh_enabled");
    expect(slot(meshEnabled, 1)).toMatchObject({ kinds: ["string", "url"] });
    expect(slot(meshEnabled, 2)).toMatchObject({ kinds: ["hash", "string"] });
  });

  test("a helper name shared by the Box2D v2 and v3 sources resolves within the caller's directory", () => {
    const v3 = variant("b2d.world", "cast_shape", "script_box2d_world_v3.cpp");
    const v2 = variant("b2d.world", "cast_shape", "script_box2d_world_v2.cpp");
    expect(slot(v3, 2)?.fields).toContain("center1");
    expect(slot(v2, 2)?.fields).not.toContain("center1");
  });

  test("an error message's arguments are not reads of the slot they name", () => {
    const depthMask = binding("render", "set_depth_mask");
    expect(depthMask.maxArgs).toBe(1);
    expect(slot(depthMask, 1)?.manual).toBeUndefined();
  });

  test("a local holding a probe's answer guards like the probe", () => {
    const dispatch = binding("render", "dispatch_compute");
    expect(dispatch.minArgs).toBe(3);
    expect(slot(dispatch, 4)).toMatchObject({ kinds: ["table"], optional: true });
  });

  test("an assigned condition guards the reads after its `&&`", () => {
    expect(slot(binding("gui", "is_enabled"), 2)).toMatchObject({ optional: true });
  });

  test("a table copied by lua_pushvalue stays readable across balanced pushes and pops", () => {
    expect(slot(binding("sprite", "play_flipbook"), 4)?.fields).toEqual(
      expect.arrayContaining(["offset", "playback_rate"]),
    );
  });

  test("a field named by a string argument to a helper, templated or not, is read", () => {
    expect(slot(binding("resource", "create_buffer"), 2)?.fields).toContain("transfer_ownership");
    const createChain = variant("b2d.body", "create_chain", "script_box2d_chain_v3.cpp");
    expect(slot(createChain, 2)?.fields).toEqual(expect.arrayContaining(["friction", "loop"]));
  });

  test("a probe that picks a branch names a kind the binding handles", () => {
    expect(slot(binding("go", "property"), 2)?.kinds).toEqual(
      expect.arrayContaining(["boolean", "hash", "number", "url"]),
    );
    expect(slot(binding("types", "is_hash"), 1)?.kinds).toEqual([]);
  });
});

describe("unchecked reads", () => {
  test("a slot read only through lua_toboolean raises on no kind", () => {
    expect(slot(binding("sprite", "set_hflip"), 2)?.unchecked).toBe(true);
  });

  test("a slot a raising check reads is checked", () => {
    expect(slot(binding("sprite", "set_hflip"), 1)?.unchecked).toBeUndefined();
    expect(slot(binding("sys", "set_engine_throttle"), 1)?.unchecked).toBeUndefined();
  });

  // 1.14.1's ResolveInstance probes the instance with dmScript::ToHash before
  // falling back to ResolveURL, inside its `lua_gettop(L) == instance_arg` guard.
  test("a ToHash probe reads a hash and keeps its caller's guard", () => {
    const fn = readBindingsForTarget("defold-1.14.1").functions.find(
      (f) => f.namespace === "go" && f.name === "get_position",
    );
    expect(fn?.minArgs).toBe(0);
    expect(slot(fn as BindingFunction, 1)).toMatchObject({
      kinds: ["hash", "string", "url"],
      optional: true,
    });
  });
});

describe("nil-raising slots", () => {
  const current = readBindingsForTarget("defold-1.14.0");

  function currentSlot(namespace: string, name: string, index: number) {
    const found = current.functions.filter((f) => f.namespace === namespace && f.name === name);
    expect(found).toHaveLength(1);
    return slot(found[0] as BindingFunction, index);
  }

  test.each([
    ["gui", "new_texture", 6, "gui_script.cpp:2276-2278: `top > 5` then luaL_checktype"],
    ["gui", "set_texture_data", 6, "gui_script.cpp:2406-2407: `top > 5` then luaL_checktype"],
    ["gui", "play_flipbook", 4, "gui_script.cpp:2120-2122: `top > 3` then luaL_checktype"],
    ["gui", "stop_particlefx", 2, "gui_script.cpp:4813-4814: `!lua_isnone` then luaL_checktype"],
    [
      "gui",
      "animate",
      6,
      "gui_script.cpp:1548-1562: `lua_isnumber` else `!lua_isnone` then luaL_typerror",
    ],
    [
      "render",
      "draw",
      2,
      "render_script.cpp:1930-1933: `lua_gettop(L) >= 2 && !has_options_table` then luaL_error",
    ],
    [
      "render",
      "set_render_target",
      2,
      "render_script.cpp:1440-1442: `lua_gettop(L) > 1` then luaL_checktype",
    ],
    [
      "resource",
      "get_text_metrics",
      3,
      "script_resource.cpp:3395-3398: `top >= 3` then luaL_checktype",
    ],
  ] as const)("%s.%s slot %d may be omitted but raises on nil (%s)", (namespace, name, index) => {
    expect(currentSlot(namespace, name, index)).toMatchObject({ optional: true, nilRaises: true });
  });

  test.each([
    ["render", "set_render_target", 1, "render_script.cpp:1431-1434: `!lua_isnil` keeps a default"],
    ["gui", "play_flipbook", 3, "gui_script.cpp:2109-2111: read only behind `lua_isfunction`"],
    ["gui", "animate", 7, "gui_script.cpp:1551-1553: read only behind `lua_isfunction`"],
    ["gui", "animate", 8, "gui_script.cpp:1566-1567: read only behind `lua_isnumber`"],
  ] as const)("%s.%s slot %d accepts nil (%s)", (namespace, name, index) => {
    const found = currentSlot(namespace, name, index);
    expect(found?.optional).toBe(true);
    expect(found?.nilRaises).toBeUndefined();
  });

  test("an omittable slot raises on nil only when nil reaches a raising read", () => {
    const dir = mkdtempSync(join(tmpdir(), "nil-raising-"));
    try {
      writeFileSync(
        join(dir, "probe_script.cpp"),
        `static int Probe_CountGuard(lua_State* L) {
          luaL_checknumber(L, 1);
          if (lua_gettop(L) > 1) luaL_checktype(L, 2, LUA_TTABLE);
          return 0;
        }
        static int Probe_TopAlias(lua_State* L) {
          int top = lua_gettop(L);
          luaL_checknumber(L, 1);
          if (top >= 2) {
            luaL_checknumber(L, 2);
          }
          return 0;
        }
        static int Probe_IsNone(lua_State* L) {
          luaL_checknumber(L, 1);
          if (!lua_isnone(L, 2)) luaL_checktype(L, 2, LUA_TTABLE);
          return 0;
        }
        static int Probe_IsNoneOrNil(lua_State* L) {
          luaL_checknumber(L, 1);
          if (!lua_isnoneornil(L, 2)) luaL_checktype(L, 2, LUA_TTABLE);
          return 0;
        }
        static int Probe_Opt(lua_State* L) {
          luaL_checknumber(L, 1);
          lua_Number value = luaL_optnumber(L, 2, 0);
          return 0;
        }
        static int Probe_Unchecked(lua_State* L) {
          int top = lua_gettop(L);
          luaL_checknumber(L, 1);
          bool flag = false;
          if (top > 1) flag = lua_toboolean(L, 2);
          return 0;
        }
        static int Probe_CountAndNil(lua_State* L) {
          luaL_checknumber(L, 1);
          if (lua_gettop(L) > 1 && !lua_isnil(L, 2)) luaL_checktype(L, 2, LUA_TTABLE);
          return 0;
        }
        static const luaL_reg PROBE_FUNCTIONS[] = {
          {"count_guard", Probe_CountGuard},
          {"top_alias", Probe_TopAlias},
          {"is_none", Probe_IsNone},
          {"is_none_or_nil", Probe_IsNoneOrNil},
          {"opt", Probe_Opt},
          {"unchecked", Probe_Unchecked},
          {"count_and_nil", Probe_CountAndNil},
          {0, 0}
        };
        void ScriptProbeRegister(lua_State* L) {
          luaL_register(L, "probe", PROBE_FUNCTIONS);
          lua_pop(L, 1);
        }`,
      );
      const second = new Map(
        extractBindings(dir).functions.map((f) => [f.name, slot(f, 2)] as const),
      );
      expect([...second.keys()].sort()).toEqual([
        "count_and_nil",
        "count_guard",
        "is_none",
        "is_none_or_nil",
        "opt",
        "top_alias",
        "unchecked",
      ]);
      for (const name of second.keys()) expect(second.get(name)?.optional).toBe(true);
      const marked = [...second].filter(([, s]) => s?.nilRaises).map(([name]) => name);
      expect(marked.sort()).toEqual(["count_guard", "is_none", "top_alias"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("computed indices", () => {
  const source = `static bool g_UseHertz = false;
    static int AbsIndex(lua_State* L, int index)
    {
        return index < 0 ? lua_gettop(L) + index + 1 : index;
    }
    static void ReadPair(lua_State* L, int index)
    {
        luaL_checknumber(L, index);
        luaL_checkstring(L, index + 1);
    }
    static void ReadFromBase(lua_State* L, int base)
    {
        int value_index = base + 1;
        int next_index = value_index + 1;
        luaL_checknumber(L, value_index);
        luaL_checknumber(L, next_index);
    }
    static int CheckDef(lua_State* L, int index)
    {
        if (lua_isnoneornil(L, index))
        {
            return 0;
        }
        luaL_checktype(L, index, LUA_TTABLE);
        return AbsIndex(L, index);
    }
    static void CheckVecField(lua_State* L, int table_index, int value_index)
    {
        luaL_checktype(L, table_index, LUA_TTABLE);
        dmScript::CheckVector3(L, value_index);
    }
    static void GetNum(lua_State* L, int t, const char* f)
    {
        lua_getfield(L, t, f);
        lua_pop(L, 1);
    }
    static void ReadAfter(lua_State* L, int offset)
    {
        luaL_checknumber(L, 1 + offset);
    }
    static int NextIndex(lua_State* L, int offset)
    {
        return 1 + offset;
    }
    static void ReadAround(lua_State* L, int offset)
    {
        luaL_checknumber(L, 1 + offset);
        luaL_checkstring(L, offset);
    }
    static void ReadFirst(lua_State* L, float* out)
    {
        luaL_checknumber(L, 1);
        if (out != 0)
        {
            int index = lua_gettop(L);
            luaL_checknumber(L, index);
        }
    }
    static Thing* ToThing(lua_State* L, int index)
    {
        return (Thing*)dmScript::ToUserType(L, index, TYPE_HASH_THING);
    }
    static Thing* CheckByBodyIndex(lua_State* L, int body_index, int shape_index_index)
    {
        Body* body = (Body*)dmScript::CheckUserType(L, body_index, TYPE_HASH_BODY, "Expected a body");
        return GetThing(body, luaL_checkinteger(L, shape_index_index));
    }
    static Thing* CheckThing(lua_State* L, int index)
    {
        Thing* thing = ToThing(L, index);
        if (thing)
        {
            if (!IsThingValid(thing))
            {
                luaL_error(L, "Invalid thing.");
                return 0;
            }
            return thing;
        }
        return CheckByBodyIndex(L, index, index + 1);
    }
    static int ValueIndex(lua_State* L, int index)
    {
        return index + (ToThing(L, index) ? 1 : 2);
    }
    static int Probe_SetValue(lua_State* L)
    {
        CheckThing(L, 1);
        luaL_checknumber(L, ValueIndex(L, 1));
        return 0;
    }
    static int Probe_GetFlag(lua_State* L)
    {
        CheckThing(L, 1);
        lua_pushboolean(L, 1);
        return 1;
    }
    static int Probe_EnableFlag(lua_State* L)
    {
        CheckThing(L, 1);
        lua_toboolean(L, ValueIndex(L, 1));
        return 0;
    }
    static int Probe_TwoProbes(lua_State* L)
    {
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
        }
        if (ToThing(L, 3))
        {
            luaL_checkstring(L, 4);
        }
        return 0;
    }
    static int Probe_CheckedProbe(lua_State* L)
    {
        Thing* thing = ToThing(L, 1);
        if (thing)
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        return luaL_error(L, "Expected a thing.");
    }
    static void RequireThing(lua_State* L, int index)
    {
        Thing* thing = ToThing(L, index);
        if (!thing)
        {
            luaL_error(L, "Expected a thing.");
            return;
        }
    }
    static int Probe_GuardedHelperRaise(lua_State* L)
    {
        if (ToThing(L, 1))
        {
            RequireThing(L, 1);
            luaL_checknumber(L, 2);
            return 0;
        }
        CheckByBodyIndex(L, 1, 2);
        luaL_checknumber(L, 3);
        return 0;
    }
    static int Probe_GuardedHelperTwin(lua_State* L)
    {
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        CheckByBodyIndex(L, 1, 2);
        luaL_checknumber(L, 3);
        return 0;
    }
    static int Probe_ExitBeforeHelper(lua_State* L)
    {
        if (!ToThing(L, 1))
        {
            CheckByBodyIndex(L, 1, 2);
            return 0;
        }
        else
        {
            luaL_checknumber(L, 2);
        }
        RequireThing(L, 1);
        luaL_checknumber(L, ValueIndex(L, 1));
        return 0;
    }
    static int Probe_ExitBeforeTwin(lua_State* L)
    {
        if (!ToThing(L, 1))
        {
            CheckByBodyIndex(L, 1, 2);
            return 0;
        }
        else
        {
            luaL_checknumber(L, 2);
        }
        luaL_checknumber(L, ValueIndex(L, 1));
        return 0;
    }
    static int Probe_HelperCheckedProbe(lua_State* L)
    {
        RequireThing(L, 1);
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        luaL_checkinteger(L, 2);
        luaL_checknumber(L, 3);
        return 0;
    }
    static int Probe_InlineCheckedProbe(lua_State* L)
    {
        Thing* thing = ToThing(L, 1);
        if (!thing)
        {
            return luaL_error(L, "Expected a thing.");
        }
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        luaL_checkinteger(L, 2);
        luaL_checknumber(L, 3);
        return 0;
    }
    static int RaiseUnlessThing(lua_State* L, int index)
    {
        if (!ToThing(L, index))
        {
            return luaL_error(L, "Expected a thing.");
        }
        return 0;
    }
    static bool g_Strict = false;
    static int Probe_ParenHelperRaise(lua_State* L)
    {
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        CheckByBodyIndex(L, 1, 2);
        luaL_checknumber(L, 3);
        return (g_Strict ? RaiseUnlessThing(L, 1) : 0);
    }
    static int Probe_BareHelperRaise(lua_State* L)
    {
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        CheckByBodyIndex(L, 1, 2);
        luaL_checknumber(L, 3);
        return g_Strict ? RaiseUnlessThing(L, 1) : 0;
    }
    static int Probe_ParenInlineRaise(lua_State* L)
    {
        int ok = (ToThing(L, 1) ? 1 : luaL_error(L, "Expected a thing."));
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        CheckByBodyIndex(L, 1, 2);
        luaL_checknumber(L, 3);
        return 0;
    }
    static int Probe_BareInlineRaise(lua_State* L)
    {
        int ok = ToThing(L, 1) ? 1 : luaL_error(L, "Expected a thing.");
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        CheckByBodyIndex(L, 1, 2);
        luaL_checknumber(L, 3);
        return 0;
    }
    static int Probe_ReturnHelperRaise(lua_State* L)
    {
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        luaL_checkinteger(L, 2);
        luaL_checknumber(L, 3);
        return RaiseUnlessThing(L, 1);
    }
    static int Probe_StatementHelperRaise(lua_State* L)
    {
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        luaL_checkinteger(L, 2);
        luaL_checknumber(L, 3);
        RaiseUnlessThing(L, 1);
        return 0;
    }
    static void RequireThingVia(lua_State* L, int index)
    {
        RequireThing(L, index);
    }
    static int Probe_ExitBeforeNestedHelper(lua_State* L)
    {
        if (!ToThing(L, 1))
        {
            CheckByBodyIndex(L, 1, 2);
            return 0;
        }
        else
        {
            luaL_checknumber(L, 2);
        }
        RequireThingVia(L, 1);
        luaL_checknumber(L, ValueIndex(L, 1));
        return 0;
    }
    static int g_ThingCount = 0;
    static void RequireThings(lua_State* L, int index, int count)
    {
        for (int i = 0; i < count; ++i)
        {
            if (!ToThing(L, index))
            {
                luaL_error(L, "Expected a thing.");
            }
        }
    }
    static int Probe_LoopedHelperRaise(lua_State* L)
    {
        RequireThings(L, 1, g_ThingCount);
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        CheckByBodyIndex(L, 1, 2);
        luaL_checknumber(L, 3);
        return 0;
    }
    static int Probe_LoopedHelperCall(lua_State* L)
    {
        for (int i = 0; i < g_ThingCount; ++i)
        {
            RequireThing(L, 1);
        }
        if (ToThing(L, 1))
        {
            luaL_checknumber(L, 2);
            return 0;
        }
        CheckByBodyIndex(L, 1, 2);
        luaL_checknumber(L, 3);
        return 0;
    }
    static int Probe_IndexPlusOne(lua_State* L)
    {
        ReadPair(L, 1);
        return 0;
    }
    static int Probe_LocalFromSum(lua_State* L)
    {
        ReadFromBase(L, 1);
        return 0;
    }
    static int Probe_HelperReturnedSlot(lua_State* L)
    {
        int def_index = CheckDef(L, 2);
        if (def_index != 0)
        {
            lua_getfield(L, def_index, "speed");
            lua_pop(L, 1);
        }
        return 0;
    }
    static int Probe_RelativeHelper(lua_State* L)
    {
        lua_getfield(L, 1, "axis");
        CheckVecField(L, 1, -1);
        lua_pop(L, 1);
        return 0;
    }
    static int Probe_TernaryField(lua_State* L)
    {
        luaL_checktype(L, 1, LUA_TTABLE);
        GetNum(L, 1, g_UseHertz ? "hertz" : "frequency");
        return 0;
    }
    static int Probe_CounterLoop(lua_State* L)
    {
        for (uint32_t i = 0; i < 3; ++i)
        {
            luaL_checknumber(L, 1+i);
        }
        return 0;
    }
    static int Probe_CounterLoopUnbounded(lua_State* L)
    {
        int n = lua_gettop(L);
        for (int i = 0; i < n; ++i)
        {
            luaL_checknumber(L, 1 + i);
        }
        return 0;
    }
    static int Probe_CounterLoopBreaks(lua_State* L)
    {
        for (int i = 0; i < 3; ++i)
        {
            if (lua_isnoneornil(L, 1 + i)) break;
            luaL_checknumber(L, 1 + i);
        }
        return 0;
    }
    static int Probe_CounterMutated(lua_State* L)
    {
        int first = 1;
        first++;
        luaL_checknumber(L, first);
        return 0;
    }
    static int Probe_CounterLocal(lua_State* L)
    {
        for (uint32_t i = 0; i < 2; ++i)
        {
            int slot = 1 + i;
            luaL_checknumber(L, slot);
        }
        return 0;
    }
    static int Probe_CounterHelper(lua_State* L)
    {
        for (uint32_t i = 0; i < 2; ++i)
        {
            ReadAfter(L, i);
        }
        return 0;
    }
    static int Probe_CounterHelperReturn(lua_State* L)
    {
        for (uint32_t i = 0; i < 2; ++i)
        {
            int slot = NextIndex(L, i);
            luaL_checknumber(L, slot);
        }
        return 0;
    }
    static void ReadSaved(lua_State* L, int index)
    {
        int slot = index + 1;
        for (int index = 0; index < 2; ++index)
        {
            luaL_checknumber(L, slot);
        }
    }
    static int Probe_CounterShadowed(lua_State* L)
    {
        ReadSaved(L, 2);
        return 0;
    }
    static int Probe_SiblingCounterLoops(lua_State* L)
    {
        for (uint32_t i = 0; i < 2; ++i)
        {
            int slot = 1 + i;
            luaL_checknumber(L, slot);
        }
        for (uint32_t i = 0; i < 2; ++i)
        {
            int next = 3 + i;
            luaL_checkstring(L, next);
        }
        return 0;
    }
    static int Probe_ZeroLocal(lua_State* L)
    {
        for (int i = 1; i <= 2; ++i)
        {
            int offset = i - 1;
            luaL_checknumber(L, 1 + offset);
        }
        return 0;
    }
    static int Probe_ZeroLocalHelper(lua_State* L)
    {
        for (int i = 1; i <= 2; ++i)
        {
            int offset = i - 1;
            ReadAfter(L, offset);
        }
        return 0;
    }
    static int Probe_ZeroOffset(lua_State* L)
    {
        if (lua_gettop(L) == 1)
        {
            ReadAround(L, 0);
            luaL_checkinteger(L, 0);
        }
        return 0;
    }
    static int Probe_ZeroPointer(lua_State* L)
    {
        ReadFirst(L, 0);
        return 0;
    }
    static const luaL_reg PROBE_FUNCTIONS[] = {
        {"index_plus_one", Probe_IndexPlusOne},
        {"local_from_sum", Probe_LocalFromSum},
        {"helper_returned_slot", Probe_HelperReturnedSlot},
        {"relative_helper", Probe_RelativeHelper},
        {"ternary_field", Probe_TernaryField},
        {"counter_loop", Probe_CounterLoop},
        {"counter_loop_unbounded", Probe_CounterLoopUnbounded},
        {"counter_loop_breaks", Probe_CounterLoopBreaks},
        {"counter_mutated", Probe_CounterMutated},
        {"counter_local", Probe_CounterLocal},
        {"counter_helper", Probe_CounterHelper},
        {"counter_helper_return", Probe_CounterHelperReturn},
        {"counter_shadowed", Probe_CounterShadowed},
        {"sibling_counter_loops", Probe_SiblingCounterLoops},
        {"zero_local", Probe_ZeroLocal},
        {"zero_local_helper", Probe_ZeroLocalHelper},
        {"zero_offset", Probe_ZeroOffset},
        {"zero_pointer", Probe_ZeroPointer},
        {"set_value", Probe_SetValue},
        {"get_flag", Probe_GetFlag},
        {"enable_flag", Probe_EnableFlag},
        {"two_probes", Probe_TwoProbes},
        {"checked_probe", Probe_CheckedProbe},
        {"guarded_helper_raise", Probe_GuardedHelperRaise},
        {"guarded_helper_twin", Probe_GuardedHelperTwin},
        {"exit_before_helper", Probe_ExitBeforeHelper},
        {"exit_before_twin", Probe_ExitBeforeTwin},
        {"helper_checked_probe", Probe_HelperCheckedProbe},
        {"inline_checked_probe", Probe_InlineCheckedProbe},
        {"return_helper_raise", Probe_ReturnHelperRaise},
        {"statement_helper_raise", Probe_StatementHelperRaise},
        {"exit_before_nested_helper", Probe_ExitBeforeNestedHelper},
        {"looped_helper_raise", Probe_LoopedHelperRaise},
        {"looped_helper_call", Probe_LoopedHelperCall},
        {"paren_helper_raise", Probe_ParenHelperRaise},
        {"bare_helper_raise", Probe_BareHelperRaise},
        {"paren_inline_raise", Probe_ParenInlineRaise},
        {"bare_inline_raise", Probe_BareInlineRaise},
        {0, 0}
    };
    void ScriptProbeRegister(lua_State* L)
    {
        luaL_register(L, "probe", PROBE_FUNCTIONS);
        lua_pop(L, 1);
    }`;

  const probes = (() => {
    const dir = mkdtempSync(join(tmpdir(), "computed-indices-"));
    try {
      writeFileSync(join(dir, "probe_script.cpp"), source);
      return new Map(extractBindings(dir).functions.map((f) => [f.name, f] as const));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();

  function probe(name: string): BindingFunction {
    const found = probes.get(name);
    if (!found) throw new Error(`probe.${name} was not extracted`);
    return found;
  }

  test("index_plus_one: a helper reads its index and the index after it", () => {
    const fn = probe("index_plus_one");
    expect(fn.manual).toEqual([]);
    expect(slot(fn, 1)).toMatchObject({ kinds: ["number"], optional: false });
    expect(slot(fn, 2)).toMatchObject({ kinds: ["string"], optional: false });
  });

  test("local_from_sum: a local is a sum of a parameter or an earlier local", () => {
    const fn = probe("local_from_sum");
    expect(fn.manual).toEqual([]);
    expect(slot(fn, 1)?.manual).toBe("no read of this slot");
    expect(slot(fn, 2)).toMatchObject({ kinds: ["number"], optional: false });
    expect(slot(fn, 3)).toMatchObject({ kinds: ["number"], optional: false });
  });

  test("helper_returned_slot: a local holds the slot a helper returns, 0 when absent", () => {
    const fn = probe("helper_returned_slot");
    expect(fn.manual).toEqual([]);
    const def = slot(fn, 2);
    expect(def?.optional).toBe(true);
    expect(def?.kinds).toContain("table");
    expect(def?.fields).toEqual(["speed"]);
  });

  test("relative_helper: a top-relative index handed to a helper reads no argument", () => {
    const fn = probe("relative_helper");
    expect(fn.manual).toEqual([]);
    expect(fn.slots.map((s) => s.index)).toEqual([1]);
    expect(slot(fn, 1)).toMatchObject({ kinds: ["table"], fields: ["axis"] });
  });

  test("ternary_field: a field name chosen by a ternary is read under both names", () => {
    expect(slot(probe("ternary_field"), 1)).toMatchObject({
      kinds: ["table"],
      fields: ["frequency", "hertz"],
    });
  });

  test("counter_loop: a literal-bound loop reads one slot per counter value", () => {
    const fn = probe("counter_loop");
    expect(fn.manual).toEqual([]);
    expect(fn.minArgs).toBe(3);
    expect(fn.maxArgs).toBe(3);
    expect(fn.slots).toEqual(
      [1, 2, 3].map((index) =>
        expect.objectContaining({
          index,
          kinds: ["number"],
          optional: false,
        }),
      ),
    );
  });

  test("counter_loop_unbounded: a loop with a non-literal bound guesses no slot", () => {
    const fn = probe("counter_loop_unbounded");
    expect(fn.manual).toContain("luaL_checknumber at a non-literal index");
    expect(fn.slots).toEqual([]);
  });

  test("a literal-bound loop that can leave early is not unrolled", () => {
    const fn = probe("counter_loop_breaks");
    expect(fn.manual).toContain("luaL_checknumber at a non-literal index");
    expect(slot(fn, 2)).toBeUndefined();
  });

  test("a local changed after its assignment holds no known slot", () => {
    expect(probe("counter_mutated").manual).toEqual(["luaL_checknumber at a non-literal index"]);
  });

  function requiredNumbers(indices: readonly number[]) {
    return indices.map((index) =>
      expect.objectContaining({ index, kinds: ["number"], optional: false }),
    );
  }

  test("counter_local: a local computed from a loop counter names one slot per iteration", () => {
    const fn = probe("counter_local");
    expect(fn.manual).toEqual([]);
    expect(fn.minArgs).toBe(2);
    expect(fn.maxArgs).toBe(2);
    expect(fn.slots).toEqual(requiredNumbers([1, 2]));
  });

  test("counter_helper: a helper handed the counter reads past it, 0 included", () => {
    const fn = probe("counter_helper");
    expect(fn.manual).toEqual([]);
    expect(fn.slots).toEqual(requiredNumbers([1, 2]));
  });

  test("counter_helper_return: a local holds what a helper handed the counter returns", () => {
    const fn = probe("counter_helper_return");
    expect(fn.manual).toEqual([]);
    expect(fn.minArgs).toBe(2);
    expect(fn.maxArgs).toBe(2);
    expect(fn.slots).toEqual(requiredNumbers([1, 2]));
  });

  test("counter_shadowed: a local assigned before a loop keeps the value its counter shadows", () => {
    const fn = probe("counter_shadowed");
    expect(fn.manual).toEqual([]);
    expect(slot(fn, 3)).toMatchObject({ kinds: ["number"], optional: false });
    expect(fn.slots.filter((s) => s.kinds.length > 0).map((s) => s.index)).toEqual([3]);
  });

  test("sibling_counter_loops: each loop's counter reaches only the locals inside it", () => {
    const fn = probe("sibling_counter_loops");
    expect(fn.manual).toEqual([]);
    expect(fn.slots).toEqual([
      ...requiredNumbers([1, 2]),
      ...[3, 4].map((index) =>
        expect.objectContaining({ index, kinds: ["string"], optional: false }),
      ),
    ]);
  });

  test("zero_local: a local that holds 0 offsets the index after it", () => {
    const fn = probe("zero_local");
    expect(fn.manual).toEqual([]);
    expect(fn.minArgs).toBe(2);
    expect(fn.maxArgs).toBe(2);
    expect(fn.slots).toEqual(requiredNumbers([1, 2]));
  });

  test("zero_local_helper: a local that holds 0 binds 0 to the helper it is handed to", () => {
    const fn = probe("zero_local_helper");
    expect(fn.manual).toEqual([]);
    expect(fn.slots).toEqual(requiredNumbers([1, 2]));
  });

  test("zero_offset: a 0 offset names no slot itself, but the index after it is slot 1", () => {
    const fn = probe("zero_offset");
    expect(fn.manual).toEqual([]);
    expect(fn.slots.map((s) => s.index)).toEqual([1]);
    expect(slot(fn, 1)).toMatchObject({ kinds: ["number"] });
  });

  test("zero_pointer: a helper handed only a null pointer reads the caller's literal slots", () => {
    const fn = probe("zero_pointer");
    expect(fn.manual).toEqual([]);
    expect(fn.slots).toEqual(requiredNumbers([1]));
  });

  describe("userdata probes", () => {
    test("set_value: a thing or a body and an index, then the value after either", () => {
      const fn = probe("set_value");
      expect(fn.manual).toEqual([]);
      expect(fn.minArgs).toBe(2);
      expect(fn.maxArgs).toBe(3);
      expect(fn.slots).toEqual([
        expect.objectContaining({ index: 1, kinds: ["userdata"], optional: false }),
        expect.objectContaining({ index: 2, kinds: ["number"], optional: false }),
        expect.objectContaining({ index: 3, kinds: ["number"], optional: true }),
      ]);
    });

    test("get_flag: the body form's index is an optional second argument", () => {
      const fn = probe("get_flag");
      expect(fn.manual).toEqual([]);
      expect(fn.minArgs).toBe(1);
      expect(fn.maxArgs).toBe(2);
      expect(slot(fn, 2)).toMatchObject({ kinds: ["number"], optional: true });
      expect(fn.returns.count).toBe(1);
    });

    test("enable_flag: a slot one form converts from any kind stays unchecked", () => {
      const fn = probe("enable_flag");
      expect(fn.manual).toEqual([]);
      expect(slot(fn, 1)?.unchecked).toBeUndefined();
      expect(slot(fn, 2)).toMatchObject({ kinds: ["boolean", "number"], unchecked: true });
      expect(slot(fn, 3)).toMatchObject({ kinds: ["boolean"], unchecked: true });
    });

    test("two_probes: probes of two arguments read nothing behind either", () => {
      const fn = probe("two_probes");
      expect(fn.manual).toContain("userdata probe of more than one argument");
      expect(slot(fn, 2)?.kinds ?? []).toEqual([]);
      expect(slot(fn, 4)?.kinds ?? []).toEqual([]);
    });

    test("checked_probe: a probe whose failure raises is a check, read as it is today", () => {
      expect(probe("checked_probe")).toEqual({
        namespace: "probe",
        name: "checked_probe",
        cFunction: "Probe_CheckedProbe",
        file: "probe_script.cpp",
        minArgs: 2,
        maxArgs: 2,
        slots: [
          { index: 1, kinds: [], optional: false, fields: [], manual: "no read of this slot" },
          { index: 2, kinds: ["number"], optional: false, fields: [] },
        ],
        returns: { count: 0, kinds: [] },
        manual: [],
      });
    });

    // The binding as its twin, which differs only by one call, would read it.
    const asTwin = (name: string, twin: string): BindingFunction => {
      const { name: twinName, cFunction } = probe(twin);
      return { ...probe(name), name: twinName, cFunction };
    };

    test("guarded_helper_raise: a helper's error only the yes form reaches splits the binding", () => {
      const fn = probe("guarded_helper_raise");
      expect(fn.manual).toEqual([]);
      expect(fn.minArgs).toBe(2);
      expect(fn.maxArgs).toBe(3);
      expect(slot(fn, 3)).toMatchObject({ kinds: ["number"], optional: true, nilKeyedBy: 1 });
      expect(asTwin("guarded_helper_raise", "guarded_helper_twin")).toEqual(
        probe("guarded_helper_twin"),
      );
    });

    test("exit_before_helper: a return the caller passed under the no answer keeps the helper's error from counting", () => {
      const fn = probe("exit_before_helper");
      expect(fn.manual).toEqual([]);
      expect(fn.maxArgs).toBe(3);
      expect(asTwin("exit_before_helper", "exit_before_twin")).toEqual(probe("exit_before_twin"));
    });

    test("helper_checked_probe: an error in a helper the binding always calls is still a check", () => {
      const fn = probe("helper_checked_probe");
      expect(asTwin("helper_checked_probe", "inline_checked_probe")).toEqual(
        probe("inline_checked_probe"),
      );
      expect(fn.slots.filter((s) => s.nilKeyedBy !== undefined)).toEqual([]);
    });

    test("return_helper_raise: a helper's error that a return value runs still makes the probe a check", () => {
      const fn = probe("return_helper_raise");
      expect(fn.manual).toEqual([]);
      expect(fn.minArgs).toBe(3);
      expect(fn.maxArgs).toBe(3);
      expect(slot(fn, 3)).toMatchObject({ optional: false });
      expect(fn.slots.filter((s) => s.nilKeyedBy !== undefined)).toEqual([]);
      expect(fn.returns.count).toBe("dynamic");
      expect({
        ...asTwin("return_helper_raise", "statement_helper_raise"),
        returns: probe("statement_helper_raise").returns,
      }).toEqual(probe("statement_helper_raise"));
    });

    test("exit_before_nested_helper: a return the binding passed under the no answer keeps an error two helpers deep from counting", () => {
      const fn = probe("exit_before_nested_helper");
      expect(fn.manual).toEqual([]);
      expect(fn.maxArgs).toBe(3);
      expect(asTwin("exit_before_nested_helper", "exit_before_twin")).toEqual(
        probe("exit_before_twin"),
      );
    });

    test("looped_helper_raise: an error inside a helper's loop that can run zero times splits the binding as if the call were absent", () => {
      const fn = probe("looped_helper_raise");
      expect(fn.manual).toEqual([]);
      expect(fn.minArgs).toBe(2);
      expect(fn.maxArgs).toBe(3);
      expect(slot(fn, 3)).toMatchObject({ kinds: ["number"], optional: true, nilKeyedBy: 1 });
      expect(asTwin("looped_helper_raise", "guarded_helper_twin")).toEqual(
        probe("guarded_helper_twin"),
      );
    });

    test("looped_helper_call: a helper's unconditional error called in the binding's own loop splits the binding as if the call were absent", () => {
      const fn = probe("looped_helper_call");
      expect(fn.manual).toEqual([]);
      expect(fn.minArgs).toBe(2);
      expect(fn.maxArgs).toBe(3);
      expect(slot(fn, 3)).toMatchObject({ kinds: ["number"], optional: true, nilKeyedBy: 1 });
      expect(asTwin("looped_helper_call", "guarded_helper_twin")).toEqual(
        probe("guarded_helper_twin"),
      );
    });

    test("paren_helper_raise: a raising helper that one arm of a parenthesized ternary calls splits the binding", () => {
      const fn = probe("paren_helper_raise");
      expect(fn.manual).toEqual([]);
      expect(fn.minArgs).toBe(2);
      expect(fn.maxArgs).toBe(3);
      expect(slot(fn, 3)).toMatchObject({ kinds: ["number"], optional: true, nilKeyedBy: 1 });
      expect(asTwin("paren_helper_raise", "bare_helper_raise")).toEqual(probe("bare_helper_raise"));
    });

    test("paren_inline_raise: an error in the arm a parenthesized probe ternary takes on the no answer still makes the probe a check", () => {
      const fn = probe("paren_inline_raise");
      expect(fn.minArgs).toBe(3);
      expect(fn.maxArgs).toBe(3);
      expect(slot(fn, 3)).toMatchObject({ optional: false });
      expect(fn.slots.filter((s) => s.nilKeyedBy !== undefined)).toEqual([]);
      expect(asTwin("paren_inline_raise", "bare_inline_raise")).toEqual(probe("bare_inline_raise"));
    });
  });

  describe("helper lookup", () => {
    const files: Record<string, string> = {
      "probe/probe_script.cpp": `static int Probe_HelperElsewhere(lua_State* L)
        {
            int value_index = ElsewhereIndex(L, 1);
            luaL_checknumber(L, value_index);
            return 0;
        }
        static int Probe_HelperSibling(lua_State* L)
        {
            int value_index = SiblingIndex(L, 1);
            luaL_checknumber(L, value_index);
            return 0;
        }
        static const luaL_reg PROBE_FUNCTIONS[] = {
            {"helper_elsewhere", Probe_HelperElsewhere},
            {"helper_sibling", Probe_HelperSibling},
            {0, 0}
        };
        void ScriptProbeRegister(lua_State* L)
        {
            luaL_register(L, "probe", PROBE_FUNCTIONS);
            lua_pop(L, 1);
        }`,
      "probe/probe_helpers.cpp": `static int SiblingIndex(lua_State* L, int index)
        {
            return index + 2;
        }`,
      "other/other_script.cpp": `static int ElsewhereIndex(lua_State* L, int index)
        {
            return index + 1;
        }`,
    };

    const found = (() => {
      const dir = mkdtempSync(join(tmpdir(), "helper-lookup-"));
      try {
        for (const [file, text] of Object.entries(files)) {
          mkdirSync(dirname(join(dir, file)), { recursive: true });
          writeFileSync(join(dir, file), text);
        }
        return new Map(extractBindings(dir).functions.map((f) => [f.name, f] as const));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    })();

    function lookup(name: string): BindingFunction {
      const fn = found.get(name);
      if (!fn) throw new Error(`probe.${name} was not extracted`);
      return fn;
    }

    test("helper_elsewhere: a helper defined only in another directory names no slot", () => {
      const fn = lookup("helper_elsewhere");
      expect(fn.manual).toContain("luaL_checknumber at a non-literal index");
      expect(slot(fn, 2)).toBeUndefined();
    });

    test("helper_sibling: a helper defined in the caller's directory names its slot", () => {
      const fn = lookup("helper_sibling");
      expect(fn.manual).toEqual([]);
      expect(slot(fn, 3)).toMatchObject({ kinds: ["number"], optional: false });
    });
  });

  describe("on the vendored defold-1.14.2 bindings", () => {
    const merged = mergeBindings(readBindingsForTarget("defold-1.14.2").functions);

    function current(namespace: string, name: string): BindingFunction {
      const found = merged.find((f) => f.namespace === namespace && f.name === name);
      if (!found) throw new Error(`${namespace}.${name} is not bound`);
      return found;
    }

    test("render.set_blend_func_separate reads four numbers in a loop", () => {
      const fn = current("render", "set_blend_func_separate");
      expect(fn.manual).toEqual([]);
      expect(fn.slots).toEqual(
        [1, 2, 3, 4].map((index) =>
          expect.objectContaining({
            index,
            kinds: ["number"],
            optional: false,
          }),
        ),
      );
    });

    test("b2d.joint.create_prismatic reads its definition table through def_index", () => {
      const fn = current("b2d.joint", "create_prismatic");
      expect(fn.manual).toEqual([]);
      const def = slot(fn, 3);
      expect(def?.optional).toBe(true);
      expect(def?.fields).toEqual(
        expect.arrayContaining(["enable_spring", "lower_translation", "frequency", "hertz"]),
      );
    });

    test("bullet3d.constraint.create_hinge2 reads its unit-vector fields", () => {
      const fn = current("bullet3d.constraint", "create_hinge2");
      expect(fn.manual).toEqual([]);
      expect(slot(fn, 3)?.fields).toEqual(expect.arrayContaining(["anchor", "axis1", "axis2"]));
    });

    test("b2d.shape.ray_cast takes a shape handle or a body and a shape index", () => {
      const fn = current("b2d.shape", "ray_cast");
      expect(fn.manual).toEqual([]);
      expect(fn.minArgs).toBe(3);
      expect(fn.maxArgs).toBe(5);
      expect(slot(fn, 2)?.kinds).toEqual(expect.arrayContaining(["number", "vector3"]));
    });

    test("b2d.chain.from_shape takes a shape handle or a body and a shape index", () => {
      const fn = current("b2d.chain", "from_shape");
      expect(fn.manual).toEqual([]);
      expect(fn.minArgs).toBe(1);
      expect(fn.maxArgs).toBe(2);
    });

    test("b2d.shape.enable_contact_events reads its flag unchecked in the shape form", () => {
      const fn = current("b2d.shape", "enable_contact_events");
      expect(fn.manual).toEqual([]);
      expect(slot(fn, 2)).toMatchObject({ kinds: ["boolean", "number"], unchecked: true });
    });

    test("bullet3d.rigid_body.is_valid: a probe that guards no read keeps its unchecked slot", () => {
      const fn = current("bullet3d.rigid_body", "is_valid");
      expect(fn.manual).toEqual([]);
      expect(fn.slots).toEqual([
        expect.objectContaining({ index: 1, kinds: ["userdata"], unchecked: true }),
      ]);
    });
  });
});

describe("older engine sources", () => {
  const older = readBindingsForTarget("defold-1.12.4");

  test("a callback created on dmScript::GetMainThread(L) is a read of the caller's slot", () => {
    const load = older.functions.find(
      (f) => f.namespace === "sys" && f.name === "load_buffer_async",
    );
    expect(load?.minArgs).toBe(2);
    expect(load?.slots.find((s) => s.index === 2)).toMatchObject({ kinds: ["function"] });
  });
});

describe("game-object instance checks", () => {
  const current = readBindingsForTarget("defold-1.14.0");

  function checksOf(namespace: string, name: string) {
    const found = current.functions.filter((f) => f.namespace === namespace && f.name === name);
    expect(found).toHaveLength(1);
    return (found[0] as BindingFunction).instanceChecks;
  }

  // gamesys_script.cpp:569-571: `dmGameSystem::CheckGoInstance` forwards to
  // `dmScript::CheckGOInstance`.
  test("sprite.play_flipbook reaches CheckGOInstance through the CheckGoInstance forwarder", () => {
    expect(checksOf("sprite", "play_flipbook")).toEqual(["CheckGOInstance"]);
  });

  // script_factory.cpp:80 passes six arguments, which name the dmScript overload
  // (gamesys_script.cpp:86); the 7-argument dmGameObject one checks no instance.
  test("factory.get_status reaches CheckGOInstance through the 6-argument GetComponentFromLua", () => {
    expect(checksOf("factory", "get_status")).toEqual(["CheckGOInstance"]);
  });

  test("go.get_position reaches ScriptInstance_Check through ResolveInstance", () => {
    expect(checksOf("go", "get_position")).toEqual(["ScriptInstance_Check"]);
  });

  test("an early `return luaL_error(...)` does not guard the go.exists check after it", () => {
    expect(checksOf("go", "exists")).toEqual(["ScriptInstance_Check"]);
  });

  // gameobject_script.cpp:2177-2186: a table argument returns early through
  // DeleteGOTable, which checks the instance before anything else.
  test("go.delete's early table return passes its own check first", () => {
    expect(checksOf("go", "delete")).toEqual(["ScriptInstance_Check"]);
  });

  test("functions that resolve no instance report none", () => {
    expect(checksOf("vmath", "vector3")).toBeUndefined();
    expect(checksOf("msg", "post")).toBeUndefined();
    expect(checksOf("render", "draw")).toBeUndefined();
    expect(checksOf("go", "property")).toBeUndefined();
  });

  test("a check counts only when unguarded and defined in the sink's own file", () => {
    const dir = mkdtempSync(join(tmpdir(), "instance-checks-"));
    try {
      const write = (file: string, source: string) => {
        mkdirSync(join(dir, dirname(file)), { recursive: true });
        writeFileSync(join(dir, file), source);
      };
      write(
        "gamesys/src/gamesys/gamesys_script.cpp",
        `namespace dmScript {
          dmGameObject::HGameObject CheckGOInstance(lua_State* L) { return 0; }
        }
        static bool g_Trace = false;
        static int LogLookup(lua_State* L) { return 0; }
        static int Probe_Always(lua_State* L) {
          dmScript::CheckGOInstance(L);
          return 0;
        }
        static int Probe_Guarded(lua_State* L) {
          if (lua_isfunction(L, 2)) {
            dmScript::CheckGOInstance(L);
          }
          return 0;
        }
        static int Probe_Escapes(lua_State* L) {
          if (lua_gettop(L) != 0) {
            if (lua_istable(L, 1)) {
              lua_pushnil(L);
              return 1;
            }
          }
          dmScript::CheckGOInstance(L);
          return 0;
        }
        static int Probe_RaisesFirst(lua_State* L) {
          if (lua_gettop(L) != 0) {
            if (lua_istable(L, 1)) {
              luaL_error(L, "no tables");
              return 0;
            }
          }
          dmScript::CheckGOInstance(L);
          return 0;
        }
        static int Probe_ParenRaises(lua_State* L) {
          if (lua_istable(L, 1)) {
            dmScript::CheckGOInstance(L);
          }
          return (lua_isnil(L, 2) ? luaL_error(L, "x") : 0);
        }
        static int Probe_CommaAfterAnd(lua_State* L) {
          (g_Trace && LogLookup(L), dmScript::CheckGOInstance(L));
          return 0;
        }
        static int Probe_CommaAfterTernary(lua_State* L) {
          (g_Trace ? LogLookup(L) : 0, dmScript::CheckGOInstance(L));
          return 0;
        }
        static int Probe_BareCommaAfterOr(lua_State* L) {
          g_Trace || LogLookup(L), dmScript::CheckGOInstance(L);
          return 0;
        }
        static int Probe_CommaInArm(lua_State* L) {
          (g_Trace ? LogLookup(L), dmScript::CheckGOInstance(L) : 0);
          return 0;
        }
        static const luaL_reg PROBE_FUNCTIONS[] = {
          {"always", Probe_Always},
          {"guarded", Probe_Guarded},
          {"escapes", Probe_Escapes},
          {"raises_first", Probe_RaisesFirst},
          {"paren_raises", Probe_ParenRaises},
          {"comma_after_and", Probe_CommaAfterAnd},
          {"comma_after_ternary", Probe_CommaAfterTernary},
          {"bare_comma_after_or", Probe_BareCommaAfterOr},
          {"comma_in_arm", Probe_CommaInArm},
          {0, 0}
        };
        void ScriptProbeRegister(lua_State* L) {
          luaL_register(L, "probe", PROBE_FUNCTIONS);
          lua_pop(L, 1);
        }`,
      );
      write(
        "other/src/other_script.cpp",
        `static int CheckGOInstance(lua_State* L) { return 0; }
        static int Decoy_Call(lua_State* L) {
          CheckGOInstance(L);
          return 0;
        }
        static const luaL_reg DECOY_FUNCTIONS[] = {
          {"call", Decoy_Call},
          {0, 0}
        };
        void ScriptDecoyRegister(lua_State* L) {
          luaL_register(L, "decoy", DECOY_FUNCTIONS);
          lua_pop(L, 1);
        }`,
      );
      const checks = new Map(
        extractBindings(dir).functions.map((f) => [`${f.namespace}.${f.name}`, f.instanceChecks]),
      );
      expect([...checks.keys()].sort()).toEqual([
        "decoy.call",
        "probe.always",
        "probe.bare_comma_after_or",
        "probe.comma_after_and",
        "probe.comma_after_ternary",
        "probe.comma_in_arm",
        "probe.escapes",
        "probe.guarded",
        "probe.paren_raises",
        "probe.raises_first",
      ]);
      expect(checks.get("probe.always")).toEqual(["CheckGOInstance"]);
      expect(checks.get("probe.guarded")).toBeUndefined();
      expect(checks.get("probe.escapes")).toBeUndefined();
      expect(checks.get("probe.raises_first")).toEqual(["CheckGOInstance"]);
      expect(checks.get("probe.paren_raises")).toBeUndefined();
      expect(checks.get("probe.comma_after_and")).toEqual(["CheckGOInstance"]);
      expect(checks.get("probe.comma_after_ternary")).toEqual(["CheckGOInstance"]);
      expect(checks.get("probe.bare_comma_after_or")).toEqual(["CheckGOInstance"]);
      expect(checks.get("probe.comma_in_arm")).toBeUndefined();
      expect(checks.get("decoy.call")).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("returns", () => {
  test("vmath.length pushes one number", () => {
    expect(binding("vmath", "length").returns).toEqual({ count: 1, kinds: [["number"]] });
  });

  test("go.get_position pushes one vector3", () => {
    expect(binding("go", "get_position").returns).toEqual({ count: 1, kinds: [["vector3"]] });
  });

  test("buffer.get_stream follows PushStream past its registry ref and metatable", () => {
    expect(binding("buffer", "get_stream").returns).toEqual({ count: 1, kinds: [["userdata"]] });
  });

  test("gui.get_node keeps the userdata its metatable is set on", () => {
    expect(binding("gui", "get_node").returns).toEqual({ count: 1, kinds: [["userdata"]] });
  });

  test("go.get leaves the value LuaPushVar pushes inside switch cases unresolved", () => {
    const { kinds, manual } = binding("go", "get").returns;
    expect(kinds[0]).toEqual([]);
    expect(manual?.find((m) => m.position === 1)?.reason).toContain("LuaPushVar");
  });

  test("a helper that declares its stack effect is not guessed at when it cannot be followed", () => {
    expect(binding("gui", "get_tree").returns).toEqual({ count: 1, kinds: [["table"]] });
  });

  test("a helper whose pushes under a branch are popped in the same branch stays balanced", () => {
    expect(binding("material", "get_textures").returns).toEqual({ count: 1, kinds: [["table"]] });
  });

  test("a helper pushing in both arms of an if never shifts its caller onto a wrong value", () => {
    expect(binding("material", "get_constants").returns).toEqual({
      count: 1,
      kinds: [["table"]],
    });
  });

  test("a helper pushing under a branch on every path leaves the position to its reason", () => {
    const { kinds, manual } = binding("material", "get_vertex_attributes").returns;
    expect(kinds).toEqual([[]]);
    expect(manual?.[0]?.reason).toContain("PushVertexAttributeValue");
  });

  test("a push inside a call's arguments lands beneath the call's own push", () => {
    expect(binding("b2d.shape", "is_sensor").returns).toEqual({ count: 1, kinds: [["boolean"]] });
  });

  const sortedKinds = (returns: BindingFunction["returns"]) =>
    returns.kinds.map((kinds) => [...kinds].sort());

  test("each branch's pushes land in their own return positions", () => {
    // With `c` these fill the cap exactly, so one more counted guard passes it.
    const flagReturns = Array.from(
      { length: MAX_BRANCH_KEYS - 1 },
      (_, i) => `if (flags & ${1 << i}) return 2;`,
    ).join("\n          ");
    const dir = mkdtempSync(join(tmpdir(), "branch-returns-"));
    try {
      writeFileSync(
        join(dir, "probe_script.cpp"),
        `static int Probe_IfElse(lua_State* L) {
          bool changed = luaL_checknumber(L, 1) > 0;
          int v = 1;
          lua_pushboolean(L, changed);
          if (changed) {
            lua_pushinteger(L, v);
          } else {
            lua_pushnil(L);
          }
          return 2;
        }
        static int Probe_EarlyReturn(lua_State* L) {
          bool ok = luaL_checknumber(L, 1) > 0;
          if (!ok) {
            lua_pushnil(L);
            lua_pushnil(L);
            return 2;
          }
          lua_pushinteger(L, 1);
          lua_pushinteger(L, 2);
          return 2;
        }
        static int Probe_Negated(lua_State* L) {
          bool c = luaL_checknumber(L, 1) > 0;
          lua_pushboolean(L, c);
          if (c) {
            lua_pushnumber(L, 1);
          }
          if (!c) {
            lua_pushnil(L);
          }
          return 2;
        }
        static int Probe_SwitchShared(lua_State* L) {
          int k = luaL_checknumber(L, 1);
          lua_pushstring(L, "below");
          if (k) {
            lua_pushboolean(L, 1);
            return 1;
          }
          switch (k) {
            case 0:
              lua_pushnumber(L, 0);
              break;
          }
          return 1;
        }
        static int Probe_UncountedGuards(lua_State* L) {
          bool c = luaL_checknumber(L, 1) > 0;
          int flags = luaL_checknumber(L, 2);
          int s = luaL_checknumber(L, 3);
          bool e = luaL_checknumber(L, 4) > 0;
          bool n = luaL_checknumber(L, 5) > 0;
          if (e) return luaL_error(L, "bad");
          lua_pushboolean(L, c);
          if (c) {
            lua_pushinteger(L, 1);
          } else {
            lua_pushnil(L);
          }
          if (n) {
            luaL_checknumber(L, 6);
          }
          ${flagReturns}
          switch (s) {
            case 0:
              return 2;
          }
          return 2;
        }
        static const luaL_reg PROBE_FUNCTIONS[] = {
          {"if_else", Probe_IfElse},
          {"early_return", Probe_EarlyReturn},
          {"negated", Probe_Negated},
          {"switch_shared", Probe_SwitchShared},
          {"uncounted_guards", Probe_UncountedGuards},
          {0, 0}
        };
        void ScriptProbeRegister(lua_State* L) {
          luaL_register(L, "probe", PROBE_FUNCTIONS);
          lua_pop(L, 1);
        }`,
      );
      const returns = new Map(extractBindings(dir).functions.map((f) => [f.name, f.returns]));
      expect([...returns.keys()].sort()).toEqual([
        "early_return",
        "if_else",
        "negated",
        "switch_shared",
        "uncounted_guards",
      ]);
      for (const name of ["early_return", "if_else", "negated", "uncounted_guards"]) {
        const found = returns.get(name) as BindingFunction["returns"];
        expect(found.count).toBe(2);
        expect(found.manual).toBeUndefined();
      }
      const switchShared = returns.get("switch_shared") as BindingFunction["returns"];
      expect(switchShared.count).toBe(1);
      expect(switchShared.manual).toBeUndefined();
      expect(sortedKinds(returns.get("if_else") as BindingFunction["returns"])).toEqual([
        ["boolean"],
        ["nil", "number"],
      ]);
      expect(sortedKinds(returns.get("early_return") as BindingFunction["returns"])).toEqual([
        ["nil", "number"],
        ["nil", "number"],
      ]);
      expect(sortedKinds(returns.get("negated") as BindingFunction["returns"])).toEqual([
        ["boolean"],
        ["nil", "number"],
      ]);
      expect(sortedKinds(switchShared)).toEqual([["boolean", "number"]]);
      expect(sortedKinds(returns.get("uncounted_guards") as BindingFunction["returns"])).toEqual([
        ["boolean"],
        ["nil", "number"],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The returns of each `Probe_<Name>` function in `source`, registered under
  // `probe` by the snake_case of its name.
  const probeReturns = (source: string, names: readonly string[]) => {
    const dir = mkdtempSync(join(tmpdir(), "raise-returns-"));
    try {
      const entries = names.map((name) => {
        const cName = name.replace(/(^|_)([a-z])/g, (_, __, c: string) => c.toUpperCase());
        return `{"${name}", Probe_${cName}},`;
      });
      writeFileSync(
        join(dir, "probe_script.cpp"),
        `${source}
        static const luaL_reg PROBE_FUNCTIONS[] = {
          ${entries.join("\n          ")}
          {0, 0}
        };
        void ScriptProbeRegister(lua_State* L) {
          luaL_register(L, "probe", PROBE_FUNCTIONS);
          lua_pop(L, 1);
        }`,
      );
      const returns = new Map(extractBindings(dir).functions.map((f) => [f.name, f.returns]));
      expect([...returns.keys()].sort()).toEqual([...names].sort());
      return (name: string) => {
        const found = returns.get(name) as BindingFunction["returns"];
        return { count: found.count, kinds: sortedKinds(found), manual: found.manual };
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  test("a statement-form raise ends the path that decides it", () => {
    const read = probeReturns(
      `static int Probe_ElseRaise(lua_State* L) {
          size_t n = 0;
          const char* s = luaL_checklstring(L, 1, &n);
          int r = luaL_checknumber(L, 2);
          if (r == 0) { lua_pushlstring(L, s, n); return 1; } else { luaL_error(L, "x"); return 0; }
        }
        static int Probe_RaiseThenFree(lua_State* L) {
          bool ok = luaL_checknumber(L, 1) > 0;
          char* m = Message(ok);
          if (!ok) { luaL_error(L, "%s", m); free(m); return 0; }
          lua_pushstring(L, m);
          return 1;
        }
        static int Probe_DeadTail(lua_State* L) {
          int r = luaL_checknumber(L, 1);
          if (r == 0) { lua_pushstring(L, "s"); return 1; } else { luaL_error(L, "x"); return 0; }
          assert(0);
          return 0;
        }`,
      ["else_raise", "raise_then_free", "dead_tail"],
    );
    for (const name of ["else_raise", "raise_then_free", "dead_tail"]) {
      expect(read(name)).toEqual({ count: 1, kinds: [["string"]], manual: undefined });
    }
  });

  test("a raise in one arm of a parenthesized ternary ends only the path that takes it", () => {
    const read = probeReturns(
      `static int Probe_ParenRaiseReturn(lua_State* L) {
          int n = luaL_checknumber(L, 1);
          if (n == 0) { lua_pushnil(L); return 1; }
          lua_pushnumber(L, n);
          return (n < 0 ? luaL_error(L, "x") : 1);
        }
        static int Probe_BareRaiseReturn(lua_State* L) {
          int n = luaL_checknumber(L, 1);
          if (n == 0) { lua_pushnil(L); return 1; }
          lua_pushnumber(L, n);
          return n < 0 ? luaL_error(L, "x") : 1;
        }
        static int Probe_GroupedRaiseValue(lua_State* L) {
          int n = luaL_checknumber(L, 1);
          int checked = 1 + (n < 0 ? luaL_error(L, "x") : n);
          lua_pushnumber(L, checked);
          return 1;
        }`,
      ["paren_raise_return", "bare_raise_return", "grouped_raise_value"],
    );
    expect(read("paren_raise_return")).toEqual(read("bare_raise_return"));
    expect(read("paren_raise_return").count).toBe("dynamic");
    expect(read("grouped_raise_value")).toEqual({
      count: 1,
      kinds: [["number"]],
      manual: undefined,
    });
  });

  test("a grouped && or || guards its right-hand call with the polarity it has without the parentheses", () => {
    const names = ["grouped_or_raise", "bare_or_raise", "grouped_and_raise", "bare_and_raise"];
    const prelude = `int n = luaL_checknumber(L, 1);
          bool ok = n > 0;
          if (ok) { lua_pushnumber(L, n); }`;
    const read = probeReturns(
      `static int Probe_GroupedOrRaise(lua_State* L) {
          ${prelude}
          bool checked = (ok || luaL_error(L, "x"));
          return 1;
        }
        static int Probe_BareOrRaise(lua_State* L) {
          ${prelude}
          bool checked = ok || luaL_error(L, "x");
          return 1;
        }
        static int Probe_GroupedAndRaise(lua_State* L) {
          ${prelude}
          bool checked = (!ok && luaL_error(L, "x"));
          return 1;
        }
        static int Probe_BareAndRaise(lua_State* L) {
          ${prelude}
          bool checked = !ok && luaL_error(L, "x");
          return 1;
        }`,
      names,
    );
    for (const name of names) {
      expect({ name, ...read(name) }).toEqual({
        name,
        count: 1,
        kinds: [["number"]],
        manual: undefined,
      });
    }
  });

  test("a comma inside template arguments separates no operands", () => {
    const read = probeReturns(
      `template <typename A, typename B> static void PushPair(lua_State* L, A a, B b) {
          lua_pushnumber(L, a);
          lua_pushnumber(L, b);
        }
        static int Probe_TemplatePair(lua_State* L) {
          int n = luaL_checknumber(L, 1);
          PushPair<int, int>(L, n, n);
          return 2;
        }`,
      ["template_pair"],
    );
    expect(read("template_pair")).toEqual({
      count: 2,
      kinds: [["number"], ["number"]],
      manual: undefined,
    });
  });

  test("a raise no path decides, or one inside a helper, never ends the walk", () => {
    const read = probeReturns(
      `static void CheckIndex(lua_State* L, int i) { if (lua_isnil(L, i)) { luaL_error(L, "x"); } }
        static int Probe_HelperRaise(lua_State* L) {
          CheckIndex(L, 1);
          lua_pushnumber(L, 1);
          return 1;
        }
        static int Probe_UndecidedRaise(lua_State* L) {
          int top = lua_gettop(L);
          const char* s = luaL_checkstring(L, 1);
          if (top == 0) { luaL_error(L, "x"); }
          lua_pushstring(L, s);
          return 1;
        }
        static int Probe_UndecidedOnPath(lua_State* L) {
          int top = lua_gettop(L);
          bool c = luaL_checknumber(L, 1) > 0;
          if (top == 0) { luaL_error(L, "x"); }
          if (c) { lua_pushstring(L, "s"); return 1; }
          lua_pushnumber(L, 2);
          return 1;
        }`,
      ["helper_raise", "undecided_raise", "undecided_on_path"],
    );
    expect(read("helper_raise")).toEqual({ count: 1, kinds: [["number"]], manual: undefined });
    expect(read("undecided_raise")).toEqual({ count: 1, kinds: [["string"]], manual: undefined });
    expect(read("undecided_on_path")).toEqual({
      count: 1,
      kinds: [["number", "string"]],
      manual: undefined,
    });
  });

  test("past the branch-key cap a guarded raise leaves the later returns counted", () => {
    const flagReturns = Array.from(
      { length: MAX_BRANCH_KEYS + 1 },
      (_, i) => `if (flags & ${1 << i}) { lua_pushboolean(L, 1); return 1; }`,
    ).join("\n          ");
    const read = probeReturns(
      `static int Probe_Unfiltered(lua_State* L) {
          int flags = luaL_checknumber(L, 1);
          bool bad = luaL_checknumber(L, 2) > 0;
          ${flagReturns}
          if (bad) { luaL_error(L, "x"); }
          lua_pushnumber(L, 1);
          return 1;
        }`,
      ["unfiltered"],
    );
    expect(read("unfiltered")).toEqual({
      count: 1,
      kinds: [["boolean", "number"]],
      manual: undefined,
    });
  });

  test("a return inside a for or while body leaves the path that skips the loop counted", () => {
    const read = probeReturns(
      `static int Probe_ContinueLookup(lua_State* L) {
          int id = luaL_checknumber(L, 1);
          for (int i = 0; i < g_Count; ++i) {
            if (g_Ids[i] != id) continue;
            lua_pushnumber(L, g_Values[i]);
            return 1;
          }
          lua_pushnil(L);
          return 1;
        }
        static int Probe_WhileFirst(lua_State* L) {
          Node* n = g_Head;
          while (n) {
            lua_pushnumber(L, n->value);
            return 1;
          }
          lua_pushnil(L);
          return 1;
        }
        static int Probe_GuardedLookup(lua_State* L) {
          int id = luaL_checknumber(L, 1);
          for (int i = 0; i < g_Count; ++i) {
            if (g_Ids[i] == id) {
              lua_pushnumber(L, g_Values[i]);
              return 1;
            }
          }
          lua_pushnil(L);
          return 1;
        }
        static int Probe_FirstOrTable(lua_State* L) {
          lua_newtable(L);
          for (int i = 0; i < g_Count; ++i) {
            lua_pushnumber(L, g_Values[i]);
            return 1;
          }
          return 1;
        }
        static int Probe_RaiseLoop(lua_State* L) {
          int n = luaL_checknumber(L, 1);
          for (int i = 0; i < n; ++i) {
            luaL_error(L, "x");
            return 0;
          }
          lua_pushnumber(L, n);
          return 1;
        }
        static int Probe_WhileWrappedCount(lua_State* L) {
          int n = lua_gettop(L);
          while ((n)) {
            lua_pushnumber(L, n);
            return 1;
          }
          lua_pushnil(L);
          return 1;
        }`,
      [
        "continue_lookup",
        "while_first",
        "guarded_lookup",
        "first_or_table",
        "raise_loop",
        "while_wrapped_count",
      ],
    );
    for (const name of [
      "continue_lookup",
      "while_first",
      "guarded_lookup",
      "while_wrapped_count",
    ]) {
      expect({ name, ...read(name) }).toEqual({
        name,
        count: 1,
        kinds: [["nil", "number"]],
        manual: undefined,
      });
    }
    expect(read("first_or_table")).toEqual({
      count: 1,
      kinds: [["number", "table"]],
      manual: undefined,
    });
    expect(read("raise_loop")).toEqual({ count: 1, kinds: [["number"]], manual: undefined });
  });

  test("a raise or return the loop body always reaches ends the walk", () => {
    const read = probeReturns(
      `static int Probe_GuardedRaiseLoop(lua_State* L) {
          int n = lua_gettop(L);
          for (int i = 0; i < n; ++i) {
            if (lua_isnil(L, i + 2)) {
              luaL_error(L, "x");
              return 0;
            }
          }
          lua_pushnumber(L, n);
          return 1;
        }
        static int Probe_ForEver(lua_State* L) {
          for (;;) {
            lua_pushnumber(L, 1);
            return 1;
          }
          lua_pushnil(L);
          return 1;
        }
        static int Probe_WhileTrue(lua_State* L) {
          while (1) {
            lua_pushnumber(L, 1);
            return 1;
          }
          lua_pushnil(L);
          return 1;
        }
        static int Probe_DoOnce(lua_State* L) {
          do {
            lua_pushnumber(L, 1);
            return 1;
          } while (0);
          lua_pushnil(L);
          return 1;
        }
        static int Probe_WhileWrappedTrue(lua_State* L) {
          while ((1)) {
            lua_pushnumber(L, 1);
            return 1;
          }
          lua_pushnil(L);
          return 1;
        }
        static int Probe_ForWrappedTrue(lua_State* L) {
          for (; ((true)) ;) {
            lua_pushnumber(L, 1);
            return 1;
          }
          lua_pushnil(L);
          return 1;
        }`,
      [
        "guarded_raise_loop",
        "for_ever",
        "while_true",
        "do_once",
        "while_wrapped_true",
        "for_wrapped_true",
      ],
    );
    for (const name of [
      "guarded_raise_loop",
      "for_ever",
      "while_true",
      "do_once",
      "while_wrapped_true",
      "for_wrapped_true",
    ]) {
      expect({ name, ...read(name) }).toEqual({
        name,
        count: 1,
        kinds: [["number"]],
        manual: undefined,
      });
    }
  });

  test("the vendored html5 and zlib bindings return their string or raise", () => {
    const latest = readBindingsForTarget("defold-1.14.2").functions;
    for (const [namespace, name] of [
      ["html5", "run"],
      ["zlib", "deflate"],
      ["zlib", "inflate"],
    ]) {
      const found = latest.filter((f) => f.namespace === namespace && f.name === name);
      expect(found).toHaveLength(1);
      const { count, kinds } = (found[0] as BindingFunction).returns;
      expect({ fn: `${namespace}.${name}`, count, kinds }).toEqual({
        fn: `${namespace}.${name}`,
        count: 1,
        kinds: [["string"]],
      });
    }
  });

  test("imgui's value-or-nil returns read per branch in the vendored C++", () => {
    const imgui = extractBindings(
      join(
        import.meta.dir,
        "..",
        "fixtures",
        "upstream-extensions",
        "github.com",
        "defold",
        "extension-imgui",
        "3.1.1",
        "imgui",
        "src",
      ),
    );
    const returnsOf = (name: string) => {
      const found = imgui.functions.filter((f) => f.namespace === "imgui" && f.name === name);
      expect(found).toHaveLength(1);
      return sortedKinds((found[0] as BindingFunction).returns);
    };
    expect(returnsOf("input_int")).toEqual([["boolean"], ["nil", "number"]]);
    expect(returnsOf("input_text")).toEqual([["boolean"], ["nil", "string"]]);
    expect(returnsOf("image_load")).toEqual([
      ["nil", "number"],
      ["nil", "number"],
      ["nil", "number"],
    ]);
  });

  test("a return position is empty exactly when a manual reason explains it", () => {
    const broken: string[] = [];
    for (const fn of extraction.functions) {
      const { kinds, manual = [] } = fn.returns;
      const id = `${fn.namespace}.${fn.name}@${fn.file}`;
      if (fn.returns.manual?.length === 0) broken.push(`${id} empty manual list`);
      kinds.forEach((position, i) => {
        const reasons = manual.filter((m) => m.position === i + 1);
        if ((position.length === 0) !== reasons.length > 0) broken.push(`${id} position ${i + 1}`);
      });
      for (const entry of manual) {
        if (entry.position < 1 || entry.position > kinds.length || entry.reason === "") {
          broken.push(`${id} manual ${JSON.stringify(entry)}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});

describe("constants", () => {
  test("reads constants a register function sets through macros", () => {
    expect(extraction.constants.get("go")).toContain("PLAYBACK_ONCE_FORWARD");
    expect(extraction.constants.get("gui")).toContain("EASING_LINEAR");
  });

  test("a nested table holding only constants is bound to its namespace", () => {
    expect(extraction.constants.get("b2d.shape")).toEqual(
      expect.arrayContaining(["SHAPE_TYPE_CHAIN", "SHAPE_TYPE_GRID"]),
    );
  });

  test("a constant both Box2D backends register keeps both binding files", () => {
    const files = extraction.constantFiles.get("b2d.body.B2_DYNAMIC_BODY") ?? [];
    expect(files.filter((file) => file.includes("/box2d/v2/"))).toHaveLength(1);
    expect(files.filter((file) => file.includes("/box2d/v3/"))).toHaveLength(1);
  });

  test("a constant one Box2D backend registers keeps only that backend's file", () => {
    const gear = extraction.constantFiles.get("b2d.joint.JOINT_TYPE_GEAR") ?? [];
    expect(gear).toHaveLength(1);
    expect(gear[0]).toContain("/box2d/v2/");
    const filter = extraction.constantFiles.get("b2d.joint.JOINT_TYPE_FILTER") ?? [];
    expect(filter).toHaveLength(1);
    expect(filter[0]).toContain("/box2d/v3/");
  });

  test("a constant set straight into a named namespace carries its file", () => {
    expect(extraction.constantFiles.get("go.PLAYBACK_ONCE_FORWARD")?.length).toBeGreaterThan(0);
  });
});

describe("manual", () => {
  test("go.set marks its value slot manual because it switches on lua_type", () => {
    expect(slot(binding("go", "set"), 3)?.manual).toBe("lua_type switch");
  });
});
