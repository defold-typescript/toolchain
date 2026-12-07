import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE_DATA_DIR } from "../library-data-fixture";
import {
  parseNativeMethodTables,
  parseNativeRegistration,
  parsePlainTableCalls,
  parseRegistrationConditions,
  parseRegistrationEntries,
} from "./parse-native-registration";

function vendored(path: string) {
  return parseNativeRegistration(readFileSync(join(FIXTURE_DATA_DIR, path), "utf8"), path);
}

describe("parseNativeRegistration over a vendored registering file", () => {
  test("stamp: its two registered functions, with no methods or constants", () => {
    const surface = vendored(
      "github.com/example/fixture-native/source/upstream/stamp/src/extension.cpp",
    );
    expect(surface).toEqual({
      moduleName: "stamp",
      functions: ["at", "issue"],
      methods: {},
      constants: [],
    });
  });

  test("a SETCONSTANT macro defined across continuation lines after the call reads only its uses, the commented-out entry and the #else stub skipped", () => {
    const source = [
      '#define LIB_NAME "Grove"',
      '#define MODULE_NAME "grove"',
      "#if defined(DM_PLATFORM_ANDROID)",
      "// Functions exposed to Lua",
      "static const luaL_reg Module_methods[] = {",
      '    // {"init", Init},',
      "",
      "    // Plot Operations",
      '    { "plant", Plant },',
      '    { "uproot", Uproot },',
      "",
      "    // Harvest Operations",
      '    { "harvest_sorted", HarvestSorted },',
      "",
      "    { 0, 0 }",
      "};",
      "",
      "static void LuaInit(lua_State* L)",
      "{",
      "    int top = lua_gettop(L);",
      "",
      "    // Register lua names",
      "    luaL_register(L, MODULE_NAME, Module_methods);",
      "",
      "#define SETCONSTANT(name) \\",
      "    lua_pushnumber(L, (lua_Number)grove::name); \\",
      "    lua_setfield(L, -2, #name);",
      "",
      "    SETCONSTANT(SEASON_SPRING);",
      "    SETCONSTANT(SEASON_AUTUMN);",
      "    SETCONSTANT(SEASON_WINTER);",
      "#undef SETCONSTANT",
      "",
      "    lua_pop(L, 1);",
      "    assert(top == lua_gettop(L));",
      "}",
      "#else",
      "",
      "static void LuaInit(lua_State* L) {}",
      "",
      "#endif",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp")).toEqual({
      moduleName: "grove",
      functions: ["harvest_sorted", "plant", "uproot"],
      methods: {},
      constants: ["SEASON_AUTUMN", "SEASON_SPRING", "SEASON_WINTER"],
    });
  });
});

describe("parseNativeRegistration over the other spellings native extensions use", () => {
  test("luaL_Reg with a {NULL, NULL} terminator", () => {
    const source = [
      '#define MODULE_NAME "mod"',
      "static const luaL_Reg Module_methods[] = {",
      '  {"beta", Beta},',
      '  {"alpha", Alpha},',
      "  {NULL, NULL}",
      "};",
      "static void LuaInit(lua_State* L) {",
      "  luaL_register(L, MODULE_NAME, Module_methods);",
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp")).toEqual({
      moduleName: "mod",
      functions: ["alpha", "beta"],
      methods: {},
      constants: [],
    });
  });

  test("a literal module name reads the table the third argument names, not another one", () => {
    const source = [
      "static const luaL_reg unrelated[] = {",
      '  {"decoy", Decoy},',
      "  {0, 0}",
      "};",
      "static const luaL_reg methods[] = {",
      '  {"real", Real},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", methods);',
      "}",
    ].join("\n");
    const surface = parseNativeRegistration(source, "inline.cpp");
    expect(surface.moduleName).toBe("mod");
    expect(surface.functions).toEqual(["real"]);
  });

  test("a lua_setfield constant in the registering function is read", () => {
    const source = [
      "static const luaL_reg methods[] = {",
      '  {"f", F},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", methods);',
      "  lua_pushnumber(L, 16);",
      '  lua_setfield(L, -2, "MAX");',
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").constants).toEqual(["MAX"]);
  });

  test("constants are scoped from the call to the end of the registering function, not its nearest block or namespace", () => {
    const source = [
      "namespace dmExt {",
      "static int Query(lua_State* L) {",
      '  lua_setfield(L, -2, "id");',
      "  return 1;",
      "}",
      "static const luaL_reg methods[] = {",
      '  {"query", Query},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      "  SETCONSTANT(BEFORE);",
      "  if (L) {",
      '    luaL_register(L, "mod", methods);',
      "  }",
      "  SETCONSTANT(AFTER);",
      "}",
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").constants).toEqual(["AFTER"]);
  });

  test("a lua_setfield building a result table in another function is not a constant", () => {
    const source = [
      "static int Query(lua_State* L) {",
      "  lua_newtable(L);",
      "  lua_pushnumber(L, 1);",
      '  lua_setfield(L, -2, "id");',
      "  return 1;",
      "}",
      "static const luaL_reg methods[] = {",
      '  {"query", Query},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", methods);',
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").constants).toEqual([]);
  });

  test("block- and line-commented entries are not registered", () => {
    const source = [
      "static const luaL_reg methods[] = {",
      '  /* {"x", X}, */',
      '  // {"y", Y},',
      '  {"z", Z},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", methods); // {"w", W}',
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").functions).toEqual(["z"]);
  });

  test("a comment marker inside a string literal does not swallow the rest of the line", () => {
    const source = [
      "static const luaL_reg methods[] = {",
      '  {"a", A}, {"b", B},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "http://mod", methods);',
      "}",
    ].join("\n");
    const surface = parseNativeRegistration(source, "inline.cpp");
    expect(surface.moduleName).toBe("http://mod");
    expect(surface.functions).toEqual(["a", "b"]);
  });

  test("a block-commented stale #define after the live one does not override it", () => {
    const source = [
      '#define MODULE_NAME "live"',
      "/*",
      '#define MODULE_NAME "stale"',
      "*/",
      "static const luaL_reg methods[] = {",
      '  {"f", F},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      "  luaL_register(L, MODULE_NAME, methods);",
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").moduleName).toBe("live");
  });
});

describe("parseNativeRegistration over the luaL_openlib spelling", () => {
  function openlibSource(nameArgument: string, body: string[] = []): string {
    return [
      "dmExtension::Result Initialize(dmExtension::Params* params) {",
      "  lua_State* L = params->m_L;",
      "  const luaL_Reg lua_functions[] = {",
      '    {"path_for_file", PathForFile},',
      "    {NULL, NULL}",
      "  };",
      `  luaL_openlib(L, ${nameArgument}, lua_functions, 1);`,
      ...body.map((line) => `  ${line}`),
      "  return dmExtension::RESULT_OK;",
      "}",
    ].join("\n");
  }

  const NAME_HEADER = [
    "#define EXTENSION_NAME directories",
    "#define STRINGIFY(s) #s",
    "#define STRINGIFY_EXPANDED(s) STRINGIFY(s)",
    "#define EXTENSION_NAME_STRING STRINGIFY_EXPANDED(EXTENSION_NAME)",
  ];

  test("a named luaL_openlib call over a const luaL_Reg table reads as the registered module", () => {
    const surface = parseNativeRegistration(openlibSource('"directories"'), "inline.cpp");
    expect(surface.moduleName).toBe("directories");
    expect(surface.functions).toEqual(["path_for_file"]);
    expect(surface.methods).toEqual({});
  });

  test("constants after the luaL_openlib call are read, nested-table rules unchanged", () => {
    const source = openlibSource('"directories"', [
      "lua_pushnumber(L, 0);",
      'lua_setfield(L, -2, "caches");',
      "lua_newtable(L);",
      "lua_pushnumber(L, 1);",
      'lua_setfield(L, -2, "inner");',
      'lua_setfield(L, -2, "outer");',
    ]);
    expect(parseNativeRegistration(source, "inline.cpp").constants).toEqual([
      "caches",
      "outer.inner",
    ]);
  });

  test("with header text prepended, EXTENSION_NAME_STRING resolves through the stringify chain", () => {
    const source = [...NAME_HEADER, openlibSource("EXTENSION_NAME_STRING")].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").moduleName).toBe("directories");
  });

  test("the chain without a #define for the stringified token throws naming the file", () => {
    const source = [...NAME_HEADER.slice(1), openlibSource("EXTENSION_NAME_STRING")].join("\n");
    expect(() => parseNativeRegistration(source, "inline.cpp")).toThrow(
      /inline\.cpp.*EXTENSION_NAME/s,
    );
  });

  test("a nameless luaL_openlib call still reads as a method table", () => {
    const source = [
      "void InitMeta(lua_State* L) {",
      "  const luaL_Reg methods[] = {",
      '    {"find", Find},',
      '    {"__gc", Destroy},',
      "    {NULL, NULL}",
      "  };",
      '  luaL_newmetatable(L, "ext.Thing");',
      "  luaL_openlib(L, 0, methods, 0);",
      "}",
    ].join("\n");
    expect(parseNativeMethodTables(source, "inline.cpp")).toEqual({ "ext.Thing": ["find"] });
  });

  test("a source with no call of either spelling throws naming the file and both spellings", () => {
    const thrown = () => parseNativeRegistration('static const char* x = "y";', "ext/none.cpp");
    expect(thrown).toThrow(/ext\/none\.cpp/);
    expect(thrown).toThrow(/luaL_openlib/);
  });
});

describe("parseNativeRegistration over a userdata method table", () => {
  function methodTableSource(nameArgument: string): string {
    return [
      '#define MODULE_NAME "jps"',
      "static const luaL_reg Module_methods[] = {",
      '  {"create_grid", CreateGrid},',
      "  {0, 0}",
      "};",
      "static const luaL_reg Grid_methods[] = {",
      '  {"is_walkable", IsWalkable},',
      '  {"find_path", FindPath},',
      '  {"__gc", GridGC},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_newmetatable(L, "jps.Grid");',
      "  lua_pushvalue(L, -1);",
      '  lua_setfield(L, -2, "__index");',
      `  luaL_register(L, ${nameArgument}, Grid_methods);`,
      "  lua_pop(L, 1);",
      "  luaL_register(L, MODULE_NAME, Module_methods);",
      "  SETCONSTANT(MAX_SIZE);",
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
  }

  test("a nameless call is read as methods, with metamethods dropped, beside the named module", () => {
    expect(parseNativeRegistration(methodTableSource("0"), "inline.cpp")).toEqual({
      moduleName: "jps",
      functions: ["create_grid"],
      methods: { "jps.Grid": ["find_path", "is_walkable"] },
      constants: ["MAX_SIZE"],
    });
  });

  test("NULL as the name argument reads the same as 0", () => {
    expect(parseNativeRegistration(methodTableSource("NULL"), "inline.cpp")).toEqual(
      parseNativeRegistration(methodTableSource("0"), "inline.cpp"),
    );
  });

  test("a metatable field set before the named call is not a constant", () => {
    const surface = parseNativeRegistration(methodTableSource("0"), "inline.cpp");
    expect(surface.constants).not.toContain("__index");
    expect(surface.constants).toEqual(["MAX_SIZE"]);
  });
});

describe("a nameless luaL_register call is keyed by the metatable it fills", () => {
  const MODULE = [
    "static const luaL_reg Module_methods[] = {",
    '  {"create", Create},',
    "  {0, 0}",
    "};",
  ];

  test("a #define'd metatable name inside an if block, metamethods and repeats dropped", () => {
    const source = [
      '#define META_NAME "Box2d::BodyClass"',
      ...MODULE,
      "void BodyInitMetaTable(lua_State *L) {",
      "  if (luaL_newmetatable(L, META_NAME)) {",
      "    static const luaL_Reg functions[] =",
      "    {",
      '      {"GetType", GetType},',
      '      {"ApplyForce", ApplyForce},',
      '      {"GetType", GetType},',
      '      {"__gc", Destroy},',
      '      {"__tostring", ToString},',
      "      {0, 0}",
      "    };",
      "    luaL_register (L, NULL,functions);",
      "  }",
      '  luaL_register(L, "mod", Module_methods);',
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").methods).toEqual({
      "Box2d::BodyClass": ["ApplyForce", "GetType"],
    });
  });

  test("a metatable named by a static const char* resolves to its string", () => {
    const source = [
      'static const char* GRID_MT = "jps.Grid";',
      ...MODULE,
      "static const luaL_reg Grid_methods[] = {",
      '  {"find_path", FindPath},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      "  luaL_newmetatable(L, GRID_MT);",
      "  luaL_register(L, 0, Grid_methods);",
      "  lua_pop(L, 1);",
      '  luaL_register(L, "mod", Module_methods);',
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").methods).toEqual({
      "jps.Grid": ["find_path"],
    });
  });

  test("each nameless call reads the nearest luaL_newmetatable before it", () => {
    const source = [
      ...MODULE,
      "static const luaL_reg a_methods[] = {",
      '  {"Get", GetA},',
      "  {0, 0}",
      "};",
      "static const luaL_reg b_methods[] = {",
      '  {"Set", SetB},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_newmetatable(L, "B");',
      "  luaL_register(L, 0, b_methods);",
      "  lua_pop(L, 1);",
      '  luaL_newmetatable(L, "A");',
      "  luaL_register(L, 0, a_methods);",
      "  lua_pop(L, 1);",
      '  luaL_register(L, "mod", Module_methods);',
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").methods).toEqual({
      A: ["Get"],
      B: ["Set"],
    });
  });

  test("a nameless call with no table opened before it in its function throws naming the file, table and all three openers", () => {
    const source = [
      ...MODULE,
      "static const luaL_reg Grid_methods[] = {",
      '  {"find_path", FindPath},',
      "  {0, 0}",
      "};",
      "static void MakeMeta(lua_State* L) {",
      '  luaL_newmetatable(L, "elsewhere");',
      "  lua_newtable(L);",
      "  lua_createtable(L, 0, 1);",
      "}",
      "static void LuaInit(lua_State* L) {",
      "  luaL_register(L, 0, Grid_methods);",
      '  luaL_register(L, "mod", Module_methods);',
      "}",
    ].join("\n");
    const thrown = () => parseNativeRegistration(source, "ext/orphan.cpp");
    expect(thrown).toThrow(/ext\/orphan\.cpp.*Grid_methods/s);
    expect(thrown).toThrow(/luaL_newmetatable/);
    expect(thrown).toThrow(/lua_newtable/);
    expect(thrown).toThrow(/lua_createtable/);
  });

  test("a metatable-name identifier with no string behind it throws naming the file", () => {
    const source = [
      ...MODULE,
      "static const luaL_reg Grid_methods[] = {",
      '  {"find_path", FindPath},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      "  luaL_newmetatable(L, UNKNOWN_MT);",
      "  luaL_register(L, 0, Grid_methods);",
      '  luaL_register(L, "mod", Module_methods);',
      "}",
    ].join("\n");
    expect(() => parseNativeRegistration(source, "ext/unknown.cpp")).toThrow(
      /ext\/unknown\.cpp.*UNKNOWN_MT/s,
    );
  });
});

describe("a nameless luaL_register call into a plain table is keyed by the function that builds it", () => {
  const MODULE = [
    "static const luaL_reg Module_methods[] = {",
    '  {"init", Init},',
    "  {0, 0}",
    "};",
  ];

  test("each building function's own f is read, keyed `<function>()`", () => {
    const source = [
      "static int CreateCrowd(lua_State* L) {",
      "  lua_newtable(L);",
      '  lua_pushstring(L, "instance");',
      "  lua_pushlightuserdata(L, instance);",
      "  lua_settable(L, -3);",
      "  static const luaL_Reg f[] =",
      "  {",
      '    {"add_agent", AddAgent},',
      '    {"update", Update},',
      "    {0, 0}",
      "  };",
      "  luaL_register(L, NULL, f);",
      "  return 1;",
      "}",
      "static int Init(lua_State* L)",
      "{",
      "  lua_newtable(L);",
      "  static const luaL_Reg f[] =",
      "  {",
      '    {"find_path", FindPath},',
      '    {"delete", Delete},',
      "    {0, 0}",
      "  };",
      "  luaL_register(L, NULL, f);",
      "  return 1;",
      "}",
      ...MODULE,
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", Module_methods);',
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").methods).toEqual({
      "CreateCrowd()": ["add_agent", "update"],
      "Init()": ["delete", "find_path"],
    });
  });

  test("the nearest opener before the call keys it, metatable or plain table", () => {
    const source = [
      "static const luaL_reg a_methods[] = {",
      '  {"Get", GetA},',
      "  {0, 0}",
      "};",
      "static const luaL_reg b_methods[] = {",
      '  {"Set", SetB},',
      "  {0, 0}",
      "};",
      ...MODULE,
      "static void Build(lua_State* L) {",
      '  luaL_newmetatable(L, "Meta");',
      "  lua_createtable(L, 0, 1);",
      "  luaL_register(L, 0, a_methods);",
      "  lua_pop(L, 1);",
      "  lua_newtable(L);",
      '  luaL_newmetatable(L, "Later");',
      "  luaL_register(L, 0, b_methods);",
      "}",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", Module_methods);',
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").methods).toEqual({
      "Build()": ["Get"],
      Later: ["Set"],
    });
  });
});

describe("parseNativeMethodTables over a file that only fills metatables", () => {
  function methodOnlySource(extra = ""): string {
    return [
      '#define META_NAME "Box2d::WorldClass"',
      "void WorldInitMetaTable(lua_State *L) {",
      "  luaL_Reg functions[] = {",
      '    {"Step", Step},',
      '    {"CreateBody", CreateBody},',
      '    {"__gc", Destroy},',
      "    { 0, 0 }",
      "  };",
      "  luaL_newmetatable(L, META_NAME);",
      "  luaL_register (L, NULL,functions);",
      "  lua_pushvalue(L, -1);",
      '  lua_setfield(L, -1, "__index");',
      "  lua_pop(L, 1);",
      extra,
      "}",
    ].join("\n");
  }

  test("returns each metatable's methods", () => {
    expect(parseNativeMethodTables(methodOnlySource(), "world.cpp")).toEqual({
      "Box2d::WorldClass": ["CreateBody", "Step"],
    });
  });

  test("a file that makes a named call throws, pointing it at upstreamSource", () => {
    const source = [
      "static const luaL_reg Module_methods[] = {",
      '  {"create", Create},',
      "  {0, 0}",
      "};",
      methodOnlySource('  luaL_register(L, "mod", Module_methods);'),
    ].join("\n");
    expect(() => parseNativeMethodTables(source, "ext/module.cpp")).toThrow(
      /ext\/module\.cpp.*upstreamSource/s,
    );
  });

  test("a file with neither a luaL_register call nor a ::push table throws naming the file and both shapes", () => {
    const thrown = () => parseNativeMethodTables('static const char* x = "y";', "ext/none.cpp");
    expect(thrown).toThrow(/ext\/none\.cpp/);
    expect(thrown).toThrow(/luaL_register/);
    expect(thrown).toThrow(/::push/);
  });
});

describe("parseNativeMethodTables over objects a <Class>::push builds as plain tables", () => {
  const sourcePush = [
    "int LuaSource::play(lua_State *L) { return 0; }",
    "void LuaSource::push(lua_State *L) {",
    "  lua_createtable(L, 0, 1);",
    "  lua_pushlightuserdata(L, this);",
    '  lua_setfield(L, -2, "__userdata");',
    "  lua_pushcfunction(L, play);",
    '  lua_setfield(L, -2, "play");',
    "  lua_pushnumber(L, 1);",
    '  lua_setfield(L, -2, "id");',
    "  lua_pushcfunction(L, stop);",
    '  lua_setfield(L, -2, "stop");',
    "  lua_createtable(L, 0, 2);",
    "  lua_pushcfunction(L, index);",
    '  lua_setfield(L, -2, "__index");',
    "  lua_pushcfunction(L, newindex);",
    '  lua_setfield(L, -2, "__newindex");',
    "  lua_setmetatable(L, -2);",
    "}",
  ].join("\n");

  test("the object's cfunction fields read as its methods, keyed `<Class>::push()`, internal and data fields and the metatable's own fields dropped", () => {
    expect(parseNativeMethodTables(sourcePush, "LuaSource.cpp")).toEqual({
      "LuaSource::push()": ["play", "stop"],
    });
  });

  test("a push body that only sets a metatable reads as a type with no methods", () => {
    const source = [
      "void LuaListener::push(lua_State *L) {",
      "  lua_createtable(L, 0, 1);",
      "  lua_createtable(L, 0, 2);",
      "  lua_pushcfunction(L, index);",
      '  lua_setfield(L, -2, "__index");',
      "  lua_setmetatable(L, -2);",
      "}",
    ].join("\n");
    expect(parseNativeMethodTables(source, "LuaListener.cpp")).toEqual({
      "LuaListener::push()": [],
    });
  });

  test("a module file's ::push tables read beside its metatables", () => {
    const source = [
      "static const luaL_reg methods[] = {",
      '  {"new_source", NewSource},',
      "  {0, 0}",
      "};",
      sourcePush,
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", methods);',
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parseNativeRegistration(source, "inline.cpp").methods).toEqual({
      "LuaSource::push()": ["play", "stop"],
    });
  });
});

describe("constants set in a nested table read as dotted names", () => {
  function moduleWith(body: string[]): string {
    return [
      "static const luaL_reg methods[] = {",
      '  {"f", F},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", methods);',
      ...body.map((line) => `  ${line}`),
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
  }

  test("a table's keys read under its name, and the name itself is not a constant", () => {
    const source = moduleWith([
      "lua_newtable(L);",
      "lua_pushnumber(L, 0);",
      'lua_setfield(L, -2, "e_circle");',
      "lua_pushnumber(L, 1);",
      'lua_setfield(L, -2, "e_edge");',
      'lua_setfield(L, -2, "b2Shape");',
    ]);
    expect(parseNativeRegistration(source, "inline.cpp").constants).toEqual([
      "b2Shape.e_circle",
      "b2Shape.e_edge",
    ]);
  });

  test("two levels of tables read as a.b.c, beside a flat constant", () => {
    const source = moduleWith([
      "lua_pushnumber(L, 7);",
      'lua_setfield(L, -2, "FLAT");',
      "lua_createtable(L, 0, 1);",
      "lua_newtable(L);",
      "lua_pushinteger(L, 3);",
      'lua_setfield(L, -2, "c");',
      'lua_setfield(L, -2, "b");',
      'lua_setfield(L, -2, "a");',
    ]);
    expect(parseNativeRegistration(source, "inline.cpp").constants).toEqual(["FLAT", "a.b.c"]);
  });

  test("a SETCONSTANT inside an open table reads under that table", () => {
    const source = moduleWith([
      "SETCONSTANT(TOP);",
      "lua_newtable(L);",
      "SETCONSTANT(X);",
      'lua_setfield(L, -2, "T");',
    ]);
    expect(parseNativeRegistration(source, "inline.cpp").constants).toEqual(["T.X", "TOP"]);
  });

  test("a table still open at the end of the registering function throws naming the file", () => {
    const source = moduleWith([
      "lua_newtable(L);",
      "lua_pushnumber(L, 0);",
      'lua_setfield(L, -2, "k");',
    ]);
    expect(() => parseNativeRegistration(source, "ext/open.cpp")).toThrow(/ext\/open\.cpp/);
  });
});

describe("a module metatable and custom-pushed fields after the register call", () => {
  function moduleWith(body: string[]): string {
    return [
      "int mod_index(lua_State *L) {",
      "  const char *key = lua_tostring(L, 2);",
      "  switch (hash_string(key)) {",
      "    case HASH_doppler_factor:",
      "      lua_pushnumber(L, 1);",
      "      break;",
      "    case HASH_speed_of_sound:",
      "      lua_pushnumber(L, 2);",
      "      break;",
      "  }",
      "  return 1;",
      "}",
      "int mod_newindex(lua_State *L) {",
      "  switch (hash_string(lua_tostring(L, 2))) {",
      "    case HASH_write_only:",
      "      break;",
      "  }",
      "  return 0;",
      "}",
      "int mod_plain(lua_State *L) { return 0; }",
      "static const luaL_reg methods[] = {",
      '  {"init", Init},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", methods);',
      ...body.map((line) => `  ${line}`),
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
  }

  const metatable = (index: string) => [
    "lua_createtable(L, 0, 2);",
    index,
    'lua_setfield(L, -2, "__index");',
    "lua_pushcfunction(L, mod_newindex);",
    'lua_setfield(L, -2, "__newindex");',
    "lua_setmetatable(L, -2);",
  ];

  test("the __index cfunction's case HASH_ labels read as module fields, and the metatable's own keys do not", () => {
    const source = moduleWith(metatable("lua_pushcfunction(L, mod_index);"));
    expect(parseNativeRegistration(source, "inline.cpp").constants).toEqual([
      "doppler_factor",
      "speed_of_sound",
    ]);
  });

  test("the same table with no lua_setmetatable is left open and throws naming the file", () => {
    const source = moduleWith(
      metatable("lua_pushcfunction(L, mod_index);").filter(
        (line) => !line.startsWith("lua_setmetatable"),
      ),
    );
    expect(() => parseNativeRegistration(source, "ext/meta.cpp")).toThrow(/ext\/meta\.cpp/);
  });

  test("an __index the reader cannot read fields from throws naming the file", () => {
    for (const index of ["lua_pushcfunction(L, mod_plain);", "lua_pushvalue(L, -1);"]) {
      const source = moduleWith(metatable(index));
      expect(() => parseNativeRegistration(source, "ext/index.cpp")).toThrow(
        /ext\/index\.cpp.*__index/s,
      );
    }
  });

  test("a value pushed by ->push(L) or <Class>::push(L) is stored under the lua_setfield after it", () => {
    const source = moduleWith([
      "LuaListener::getInstance()->push(L);",
      'lua_setfield(L, -2, "listener");',
      "Registry::push(L);",
      'lua_setfield(L, -2, "registry");',
    ]);
    expect(parseNativeRegistration(source, "inline.cpp").constants).toEqual([
      "listener",
      "registry",
    ]);
  });

  test("a lua_setfield into the module with nothing pushed since the register call throws naming the file", () => {
    const source = moduleWith(['lua_setfield(L, -2, "listener");']);
    expect(() => parseNativeRegistration(source, "ext/bare.cpp")).toThrow(
      /ext\/bare\.cpp.*listener/s,
    );
  });
});

describe("parseNativeRegistration refuses what it cannot read", () => {
  test("two named luaL_register calls throw naming the file", () => {
    const source = [
      "static const luaL_reg methods[] = {",
      '  {"f", F},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "one", methods);',
      '  luaL_register(L, "two", methods);',
      "}",
    ].join("\n");
    expect(() => parseNativeRegistration(source, "ext/two.cpp")).toThrow(/ext\/two\.cpp/);
  });

  test("a file whose only luaL_register call is nameless throws naming the file", () => {
    const source = [
      "static const luaL_reg Grid_methods[] = {",
      '  {"find_path", FindPath},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      "  luaL_register(L, 0, Grid_methods);",
      "}",
    ].join("\n");
    expect(() => parseNativeRegistration(source, "ext/nameless.cpp")).toThrow(/ext\/nameless\.cpp/);
  });

  test("a source with no luaL_register call throws naming the file", () => {
    expect(() => parseNativeRegistration('static const char* x = "y";', "ext/none.cpp")).toThrow(
      /ext\/none\.cpp/,
    );
  });

  test("a table the call names but the file does not define throws naming the file", () => {
    const source = [
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "mod", missing);',
      "}",
    ].join("\n");
    expect(() => parseNativeRegistration(source, "ext/missing.cpp")).toThrow(/ext\/missing\.cpp/);
  });

  test("a module-name identifier with no #define throws naming the file", () => {
    const source = [
      "static const luaL_reg methods[] = {",
      '  {"f", F},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      "  luaL_register(L, UNDEFINED_NAME, methods);",
      "}",
    ].join("\n");
    expect(() => parseNativeRegistration(source, "ext/name.cpp")).toThrow(/ext\/name\.cpp/);
  });

  test("a module-name identifier defined only inside a comment throws naming the file", () => {
    const source = [
      "/*",
      '#define MODULE_NAME "stale"',
      "*/",
      "static const luaL_reg methods[] = {",
      '  {"f", F},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      "  luaL_register(L, MODULE_NAME, methods);",
      "}",
    ].join("\n");
    expect(() => parseNativeRegistration(source, "inline.cpp")).toThrow(/inline\.cpp.*MODULE_NAME/);
  });
});

describe("parseRegistrationConditions reads the guard an entry carries beyond its table's", () => {
  function moduleSource(entries: string[], tableGuard?: string): string {
    return [
      '#define MODULE_NAME "mod"',
      ...(tableGuard === undefined ? [] : [tableGuard]),
      "static const luaL_reg Module_methods[] = {",
      ...entries,
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      "  luaL_register(L, MODULE_NAME, Module_methods);",
      "  lua_pop(L, 1);",
      "}",
      ...(tableGuard === undefined
        ? []
        : ["#else", "static void LuaInit(lua_State* L) {}", "#endif"]),
    ].join("\n");
  }

  test("an entry guarded inside a file-wide guard reads its own guard, and the unguarded entries none", () => {
    const source = moduleSource(
      [
        '  {"log", Log},',
        "#if defined(DM_PLATFORM_ANDROID)",
        '  {"test_java_crash", TestJavaCrash},',
        "#endif",
        '  {"test_native_crash", TestNativeCrash},',
      ],
      "#if defined(DM_FIREBASE_CRASHLYTICS_SUPPORTED)",
    );
    expect(parseRegistrationConditions(source, "inline.cpp")).toEqual({
      mod: { test_java_crash: "defined(DM_PLATFORM_ANDROID)" },
    });
  });

  test("a table and its call wholly inside one platform guard read no condition", () => {
    const source = [
      "#if defined(DM_PLATFORM_IOS)",
      "static const luaL_reg Module_methods[] = {",
      '  {"set_badge_count", SetBadgeCount},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "push", Module_methods);',
      "}",
      "#endif",
    ].join("\n");
    expect(parseRegistrationConditions(source, "inline.cpp")).toEqual({});
  });

  test("a guard is read at the table's declaration, not at the call that registers it", () => {
    const source = [
      "#if defined(DM_PLATFORM_IOS)",
      "static const luaL_reg Module_methods[] = {",
      '  {"set_badge_count", SetBadgeCount},',
      "  {0, 0}",
      "};",
      "#endif",
      "static void LuaInit(lua_State* L) {",
      '  luaL_register(L, "push", Module_methods);',
      "}",
    ].join("\n");
    expect(parseRegistrationConditions(source, "inline.cpp")).toEqual({});
  });

  test("each directive spelling renders as the condition its branch holds under", () => {
    const source = moduleSource([
      "#ifdef X",
      '  {"a", A},',
      "#endif",
      "#ifndef X",
      '  {"b", B},',
      "#endif",
      "#if X",
      '  {"c", C},',
      "#elif Y",
      '  {"d", D},',
      "#else",
      '  {"e", E},',
      "#endif",
      "#if X",
      '  {"f", F},',
      "#else",
      '  {"g", G},',
      "#endif",
      "#if defined(P)",
      "#  if   defined(Q)",
      '  {"h", H},',
      "#  endif",
      "#endif",
      "#ifdef X",
      "#elifdef Y",
      '  {"i", I},',
      "#elifndef Z",
      '  {"j", J},',
      "#endif",
      "#if   defined(A)  ||   \\",
      "      defined(B)",
      "#if C",
      '  {"k", K},',
      "#endif",
      "#endif",
    ]);
    expect(parseRegistrationConditions(source, "inline.cpp")).toEqual({
      mod: {
        a: "defined(X)",
        b: "!defined(X)",
        c: "X",
        d: "!(X) && Y",
        e: "!(X) && !(Y)",
        f: "X",
        g: "!(X)",
        h: "defined(P) && defined(Q)",
        i: "!defined(X) && defined(Y)",
        j: "!defined(X) && !defined(Y) && !defined(Z)",
        k: "(defined(A) || defined(B)) && C",
      },
    });
  });

  test("a name an unguarded entry registers reads unguarded; one only guarded entries register joins their guards in source order", () => {
    const source = moduleSource([
      '  {"a", A},',
      "#if defined(DM_PLATFORM_ANDROID)",
      '  {"a", AndroidA},',
      '  {"b", AndroidB},',
      "#endif",
      "#if defined(DM_PLATFORM_IOS)",
      '  {"b", IosB},',
      "#endif",
    ]);
    expect(parseRegistrationConditions(source, "inline.cpp")).toEqual({
      mod: { b: "defined(DM_PLATFORM_ANDROID) || defined(DM_PLATFORM_IOS)" },
    });
  });

  test("a guarded entry of a metatable call is keyed by its metatable, metamethods dropped, and a plain-table call is left to parsePlainTableCalls", () => {
    const source = [
      "static const luaL_reg Meta_methods[] = {",
      '  {"get", Get},',
      "#if defined(DM_PLATFORM_ANDROID)",
      '  {"vibrate", Vibrate},',
      '  {"__gc", Gc},',
      "#endif",
      "  {0, 0}",
      "};",
      "static const luaL_reg Module_methods[] = {",
      '  {"log", Log},',
      "#if defined(DM_PLATFORM_ANDROID)",
      '  {"test_java_crash", TestJavaCrash},',
      "#endif",
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  luaL_newmetatable(L, "Meta");',
      "  luaL_register(L, NULL, Meta_methods);",
      "  lua_pop(L, 1);",
      '  lua_getglobal(L, "fb");',
      '  lua_pushstring(L, "crash");',
      "  lua_newtable(L);",
      "  luaL_register(L, NULL, Module_methods);",
      "  lua_settable(L, -3);",
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parseRegistrationConditions(source, "inline.cpp")).toEqual({
      Meta: { vibrate: "defined(DM_PLATFORM_ANDROID)" },
    });
  });

  test("a #endif continuing a #define body is part of the define, not a directive", () => {
    const source = moduleSource([
      "#define QUOTE(endif) \\",
      "#endif",
      "#if defined(DM_PLATFORM_ANDROID)",
      '  {"a", A},',
      "#endif",
    ]);
    expect(parseRegistrationConditions(source, "inline.cpp")).toEqual({
      mod: { a: "defined(DM_PLATFORM_ANDROID)" },
    });
  });

  test.each([
    ["an #endif", ["#endif"], 4],
    ["an #else", ["#else"], 4],
    ["an #elif", ["#elif X"], 4],
  ])("%s with no open #if throws naming the file and the line", (_, lines, line) => {
    const source = moduleSource(['  {"a", A},', ...lines]);
    expect(() => parseRegistrationConditions(source, "ext/guarded.cpp")).toThrow(
      new RegExp(`ext/guarded\\.cpp:${line}\\b`),
    );
  });

  test("an #else after an #else throws naming the file and the line", () => {
    const source = moduleSource(["#if X", '  {"a", A},', "#else", "#else", "#endif"]);
    expect(() => parseRegistrationConditions(source, "ext/guarded.cpp")).toThrow(
      /ext\/guarded\.cpp:6\b/,
    );
  });

  test("an #if left open at the end of the file throws naming the file and the line it opened", () => {
    const source = moduleSource(["#if X", '  {"a", A},']);
    expect(() => parseRegistrationConditions(source, "ext/guarded.cpp")).toThrow(
      /ext\/guarded\.cpp:3\b/,
    );
  });
});

describe("parsePlainTableCalls reads each nameless plain-table call: its store, functions and guards", () => {
  const TABLES = [
    "static const luaL_reg Crash_methods[] = {",
    '  {"log", Log},',
    "  {0, 0}",
    "};",
    "static const luaL_reg Perf_methods[] = {",
    '  {"trace", Trace},',
    "  {0, 0}",
    "};",
  ];
  const keyBefore = (field: string, table: string) => [
    `  lua_pushstring(L, "${field}");`,
    "  lua_newtable(L);",
    `  luaL_register(L, NULL, ${table});`,
    "  lua_settable(L, -3);",
  ];

  test("a table keyed by the string pushed before it is installed under the last global fetched before it", () => {
    const source = [
      ...TABLES,
      "static void LuaInit(lua_State* L) {",
      '  lua_getglobal(L, "unrelated");',
      "  lua_pop(L, 1);",
      '  lua_getglobal(L, "fb");',
      "  if (lua_isnil(L, -1)) {",
      "    lua_pop(L, 1);",
      '    lua_pushstring(L, "fb");',
      "    lua_newtable(L);",
      "    lua_settable(L, LUA_GLOBALSINDEX);",
      '    lua_getglobal(L, "fb");',
      "  }",
      ...keyBefore("crash", "Crash_methods"),
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parsePlainTableCalls(source, "inline.cpp")).toEqual({
      "LuaInit()": [
        {
          install: { field: "crash", parent: "fb" },
          functions: ["log"],
          conditions: {},
          entries: [{ name: "log", text: '{"log", Log}' }],
        },
      ],
    });
  });

  test("a second such table in the same function adds a second record, in source order", () => {
    const source = [
      ...TABLES,
      "static void LuaInit(lua_State* L) {",
      '  lua_getglobal(L, "fb");',
      ...keyBefore("perf", "Perf_methods"),
      ...keyBefore("crash", "Crash_methods"),
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parsePlainTableCalls(source, "inline.cpp")).toEqual({
      "LuaInit()": [
        {
          install: { field: "perf", parent: "fb" },
          functions: ["trace"],
          conditions: {},
          entries: [{ name: "trace", text: '{"trace", Trace}' }],
        },
        {
          install: { field: "crash", parent: "fb" },
          functions: ["log"],
          conditions: {},
          entries: [{ name: "log", text: '{"log", Log}' }],
        },
      ],
    });
  });

  test("a key-before table stored with lua_rawset(L, -3) reads its install", () => {
    const source = [
      ...TABLES,
      "static void LuaInit(lua_State* L) {",
      '  lua_getglobal(L, "fb");',
      '  lua_pushstring(L, "crash");',
      "  lua_newtable(L);",
      "  luaL_register(L, NULL, Crash_methods);",
      "  lua_rawset(L, -3);",
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parsePlainTableCalls(source, "inline.cpp")).toEqual({
      "LuaInit()": [
        {
          install: { field: "crash", parent: "fb" },
          functions: ["log"],
          conditions: {},
          entries: [{ name: "log", text: '{"log", Log}' }],
        },
      ],
    });
  });

  test("two tables filled in one function keep their own functions and guards", () => {
    const source = [
      "static const luaL_reg Hint_methods[] = {",
      "#if defined(HINT)",
      '  {"init", HintInit},',
      "#endif",
      '  {"update", HintUpdate},',
      "  {0, 0}",
      "};",
      "static const luaL_reg Thermal_methods[] = {",
      '  {"init", ThermalInit},',
      '  {"status", ThermalStatus},',
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  lua_getglobal(L, "fb");',
      ...keyBefore("hint", "Hint_methods"),
      ...keyBefore("thermal", "Thermal_methods"),
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parsePlainTableCalls(source, "inline.cpp")).toEqual({
      "LuaInit()": [
        {
          install: { field: "hint", parent: "fb" },
          functions: ["init", "update"],
          conditions: { init: "defined(HINT)" },
          entries: [
            { name: "init", text: '{"init", HintInit}' },
            { name: "update", text: '{"update", HintUpdate}' },
          ],
        },
        {
          install: { field: "thermal", parent: "fb" },
          functions: ["init", "status"],
          conditions: {},
          entries: [
            { name: "init", text: '{"init", ThermalInit}' },
            { name: "status", text: '{"status", ThermalStatus}' },
          ],
        },
      ],
    });
  });

  test("a guarded entry reads its guard, and a metamethod is neither a function nor guarded", () => {
    const source = [
      "static const luaL_reg Module_methods[] = {",
      '  {"log", Log},',
      "#if defined(DM_PLATFORM_ANDROID)",
      '  {"test_java_crash", TestJavaCrash},',
      '  {"__gc", Gc},',
      "#endif",
      "  {0, 0}",
      "};",
      "static void LuaInit(lua_State* L) {",
      '  lua_getglobal(L, "fb");',
      ...keyBefore("crash", "Module_methods"),
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parsePlainTableCalls(source, "inline.cpp")).toEqual({
      "LuaInit()": [
        {
          install: { field: "crash", parent: "fb" },
          functions: ["log", "test_java_crash"],
          conditions: { test_java_crash: "defined(DM_PLATFORM_ANDROID)" },
          entries: [
            { name: "log", text: '{"log", Log}' },
            { name: "test_java_crash", text: '{"test_java_crash", TestJavaCrash}' },
            { name: "__gc", text: '{"__gc", Gc}' },
          ],
        },
      ],
    });
  });

  test("helper calls and a SETCONSTANT macro between the call and its store do not end the walk", () => {
    const source = [
      ...TABLES,
      "static void lua_setfieldstringint(lua_State* L, const char* key, uint32_t value) {",
      "  lua_pushinteger(L, value);",
      "  lua_setfield(L, -2, key);",
      "}",
      "static void LuaInit(lua_State* L) {",
      '  lua_getglobal(L, "fb");',
      '  lua_pushstring(L, "perf");',
      "  lua_newtable(L);",
      "  luaL_register(L, NULL, Perf_methods);",
      '  lua_setfieldstringint(L, "K", 0);',
      '  lua_pushtablestringstring(L, "EVENT", kEvent);',
      "  #define SETCONSTANT(name) \\",
      "  lua_pushnumber(L, (lua_Number) name); \\",
      "  lua_setfield(L, -2, #name);",
      "  SETCONSTANT(K)",
      "  #undef SETCONSTANT",
      "  lua_settable(L, -3);",
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parsePlainTableCalls(source, "inline.cpp")).toEqual({
      "LuaInit()": [
        {
          install: { field: "perf", parent: "fb" },
          functions: ["trace"],
          conditions: {},
          entries: [{ name: "trace", text: '{"trace", Trace}' }],
        },
      ],
    });
  });

  const setfieldAfter = [
    "  lua_newtable(L);",
    "  luaL_register(L, 0, Perf_methods);",
    '  lua_setfield(L, -2, "svc");',
  ];

  test("a table set into the module a named call opened is installed under that module", () => {
    const source = [
      ...TABLES,
      '#define MODULE_NAME "m"',
      "static void Register(lua_State* L) {",
      "  luaL_register(L, MODULE_NAME, Crash_methods);",
      "  lua_pushnumber(L, 0);",
      '  lua_setfield(L, -2, "BLEND_ALPHA");',
      ...setfieldAfter,
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parsePlainTableCalls(source, "inline.cpp")).toEqual({
      "Register()": [
        {
          install: { field: "svc", parent: "m" },
          functions: ["trace"],
          conditions: {},
          entries: [{ name: "trace", text: '{"trace", Trace}' }],
        },
      ],
    });
  });

  test("a table set into whatever its caller left on the stack has no parent", () => {
    const source = [
      ...TABLES,
      "void Register(struct lua_State* L, Factory factory) {",
      ...setfieldAfter,
      "}",
    ].join("\n");
    expect(parsePlainTableCalls(source, "inline.cpp")).toEqual({
      "Register()": [
        {
          install: { field: "svc" },
          functions: ["trace"],
          conditions: {},
          entries: [{ name: "trace", text: '{"trace", Trace}' }],
        },
      ],
    });
  });

  test.each([
    [
      "a value pushed between the call and the lua_setfield",
      [
        "  lua_newtable(L);",
        "  luaL_register(L, 0, Perf_methods);",
        "  lua_pushnumber(L, 1);",
        '  lua_setfield(L, -2, "svc");',
      ],
      "lua_pushnumber(L, 1)",
    ],
    [
      "a table set as a global with no key pushed",
      ["  lua_newtable(L);", "  luaL_register(L, 0, Perf_methods);", '  lua_setglobal(L, "svc");'],
      'lua_setglobal(L, "svc")',
    ],
    [
      "a key pushed, then the table set as a global",
      [...keyBefore("crash", "Perf_methods").slice(0, 3), '  lua_setglobal(L, "crash");'],
      'lua_setglobal(L, "crash")',
    ],
    [
      "a key pushed, then the table set as a field of the table below it",
      [...keyBefore("crash", "Perf_methods").slice(0, 3), '  lua_setfield(L, -2, "crash");'],
      'lua_setfield(L, -2, "crash")',
    ],
    [
      "no key pushed, then the table stored under the key below it",
      ["  lua_newtable(L);", "  luaL_register(L, 0, Perf_methods);", "  lua_settable(L, -3);"],
      "lua_settable(L, -3)",
    ],
    [
      "a key pushed and no store before the function ends",
      keyBefore("crash", "Perf_methods").slice(0, 3),
      "the end of the function",
    ],
  ])(
    "a plain table whose store cannot be verified (%s) throws naming the file, the key and what ends the walk",
    (_, body, ends) => {
      const source = [...TABLES, "static void Register(lua_State* L) {", ...body, "}"].join("\n");
      const read = () => parsePlainTableCalls(source, "ext/nested.cpp");
      for (const part of ["ext/nested.cpp", "Register()", ends]) expect(read).toThrow(part);
    },
  );

  test("a metatable-keyed nameless call and a <Class>::push() table yield no record", () => {
    const source = [
      ...TABLES,
      "static void Build(lua_State* L) {",
      '  luaL_newmetatable(L, "Meta");',
      "  luaL_register(L, 0, Perf_methods);",
      "  lua_pop(L, 1);",
      "}",
      "void Thing::push(lua_State* L) {",
      "  lua_newtable(L);",
      "  lua_pushcfunction(L, Go);",
      '  lua_setfield(L, -2, "go");',
      "}",
    ].join("\n");
    expect(parsePlainTableCalls(source, "inline.cpp")).toEqual({});
  });
});

describe("parseRegistrationEntries reads each registered table's luaL_reg entries as written", () => {
  test("a named module and a metatable keep each entry's text, padding and metamethods included, in source order; a plain table and a push table are absent", () => {
    const source = [
      "static const luaL_reg Module_methods[] = {",
      '  {"a", A},',
      '  { "b", B },',
      "  {0, 0}",
      "};",
      "static const luaL_reg Meta_methods[] = {",
      '  {"__gc", Gc},',
      '  {"get", Get},',
      "  {0, 0}",
      "};",
      "static const luaL_reg Plain_methods[] = {",
      '  {"plain", Plain},',
      "  {0, 0}",
      "};",
      "static void Register(lua_State* L) {",
      '  luaL_register(L, "m", Module_methods);',
      "  lua_pop(L, 1);",
      '  luaL_newmetatable(L, "Meta");',
      "  luaL_register(L, 0, Meta_methods);",
      "  lua_pop(L, 1);",
      "}",
      "static void Build(lua_State* L) {",
      "  lua_newtable(L);",
      "  luaL_register(L, 0, Plain_methods);",
      '  lua_setfield(L, -2, "plain");',
      "}",
      "void Thing::push(lua_State* L) {",
      "  lua_newtable(L);",
      "  lua_pushcfunction(L, Go);",
      '  lua_setfield(L, -2, "go");',
      "}",
    ].join("\n");
    expect(parseRegistrationEntries(source, "inline.cpp")).toEqual({
      m: [
        { name: "a", text: '{"a", A}' },
        { name: "b", text: '{ "b", B }' },
      ],
      Meta: [
        { name: "__gc", text: '{"__gc", Gc}' },
        { name: "get", text: '{"get", Get}' },
      ],
    });
  });

  test("several calls into one metatable read as one list, in source order, a repeated entry kept", () => {
    const source = [
      "static const luaL_reg First_methods[] = {",
      '  {"first", First},',
      '  {"shared", Shared},',
      "  {0, 0}",
      "};",
      "static const luaL_reg Second_methods[] = {",
      '  {"second", Second},',
      '  {"shared", Shared},',
      "  {0, 0}",
      "};",
      "static void RegisterFirst(lua_State* L) {",
      '  luaL_newmetatable(L, "Meta");',
      "  luaL_register(L, 0, First_methods);",
      "  lua_pop(L, 1);",
      "}",
      "static void RegisterSecond(lua_State* L) {",
      '  luaL_newmetatable(L, "Meta");',
      "  luaL_register(L, 0, Second_methods);",
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parseRegistrationEntries(source, "inline.cpp")).toEqual({
      Meta: [
        { name: "first", text: '{"first", First}' },
        { name: "shared", text: '{"shared", Shared}' },
        { name: "second", text: '{"second", Second}' },
        { name: "shared", text: '{"shared", Shared}' },
      ],
    });
  });

  test("an entry's text keeps repeated spaces and LF and CRLF line breaks inside its braces", () => {
    const source = [
      "static const luaL_reg Module_methods[] = {",
      '  {"wide",   Wide},',
      '  {"split",',
      "      Split},",
      '  {"crlf",\r',
      "      Crlf},",
      "  {0, 0}",
      "};",
      "static void Register(lua_State* L) {",
      '  luaL_register(L, "m", Module_methods);',
      "  lua_pop(L, 1);",
      "}",
    ].join("\n");
    expect(parseRegistrationEntries(source, "inline.cpp")).toEqual({
      m: [
        { name: "wide", text: '{"wide",   Wide}' },
        { name: "split", text: '{"split",\n      Split}' },
        { name: "crlf", text: '{"crlf",\r\n      Crlf}' },
      ],
    });
  });
});
