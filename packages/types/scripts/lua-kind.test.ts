import { describe, expect, test } from "bun:test";
import ts from "typescript";
import {
  type DeclaredFunction,
  type DeclaredRecord,
  declaredKinds,
  declaredMembers,
  declaredNamespaces,
  declaredRecord,
  declaredSignatures,
  declaredSlotTypes,
  readDeclaredSurface,
  surfaceProgram,
  UnmappedLuaKindError,
} from "./lua-kind";
import { loadApiTargets } from "./regen";

const DEFAULT_TARGET = loadApiTargets().find((target) => target.default === true);
if (!DEFAULT_TARGET) throw new Error("api-targets.json: no default target");

const program = surfaceProgram(DEFAULT_TARGET);
const surface = readDeclaredSurface(program, [
  "factory",
  "go",
  "gui",
  "msg",
  "render",
  "sprite",
  "sys",
  "types",
  "vmath",
]);

function declared(name: string): DeclaredFunction {
  const fn = surface.functions.get(name);
  if (!fn) throw new Error(`${name} is not declared on the default surface`);
  return fn;
}

function slot(name: string, index: number) {
  const found = declared(name).slots.find((candidate) => candidate.index === index);
  if (!found) throw new Error(`${name} declares no slot ${index}`);
  return { kinds: found.kinds, optional: found.optional };
}

describe("declared kinds on the default surface", () => {
  test("sprite.play_flipbook reads url, id, callback and options slots", () => {
    expect(slot("sprite.play_flipbook", 1)).toEqual({
      kinds: ["hash", "string", "url"],
      optional: false,
    });
    expect(slot("sprite.play_flipbook", 2)).toEqual({ kinds: ["hash", "string"], optional: false });
    expect(slot("sprite.play_flipbook", 3)).toEqual({ kinds: ["function"], optional: true });
    expect(slot("sprite.play_flipbook", 4)).toEqual({ kinds: ["table"], optional: true });
  });

  test("an alias of branded numeric constants resolves to number, beside its other members", () => {
    expect(slot("gui.animate", 4)).toEqual({ kinds: ["number", "vector"], optional: false });
  });

  test("overloads union per slot, and an overlay-declared options table is optional", () => {
    expect(slot("go.get", 3)).toEqual({ kinds: ["table"], optional: true });
    expect(declared("go.get").maxArgs).toBe(3);
  });

  test("the empty go.get<P>() call only applies a type argument, so it adds no Lua arity", () => {
    expect(declared("go.get").minArgs).toBe(2);
    expect(slot("go.get", 1).optional).toBe(false);
  });

  test("a function named after a keyword is read through its export alias", () => {
    expect(declared("go.delete").maxArgs).toBe(2);
    expect(slot("go.delete", 2)).toEqual({ kinds: ["boolean"], optional: true });
  });

  test("a slot absent from one overload is optional but accepts no nil", () => {
    const found = declared("vmath.vector").slots.find((candidate) => candidate.index === 1);
    expect(found).toMatchObject({ optional: true, acceptsNil: false });
  });

  test("a slot declared `?` accepts nil", () => {
    const found = declared("render.set_render_target").slots.find((s) => s.index === 1);
    expect(found).toMatchObject({ optional: true, acceptsNil: true });
  });

  test("a plain-table slot reads as a table, and the optional one accepts nil", () => {
    expect(slot("sys.save", 2)).toEqual({ kinds: ["table"], optional: false });
    expect(slot("factory.create", 4)).toEqual({ kinds: ["table"], optional: true });
    const properties = declared("factory.create").slots.find((s) => s.index === 4);
    expect(properties).toMatchObject({ acceptsNil: true });
  });

  test("a tuple rest parameter is its elements' fixed slots, not a variadic tail", () => {
    expect(declared("msg.post").minArgs).toBe(2);
    expect(declared("msg.post").maxArgs).toBe(3);
    expect(slot("msg.post", 3).optional).toBe(true);
  });

  test("a slot only a tuple requiring it holds, as in `...options: [] | [T]`, accepts no nil", () => {
    const set = declared("gui.set").slots.find((s) => s.index === 4);
    expect(set).toMatchObject({ optional: true, acceptsNil: false });
  });

  test("a slot accepts nil when any overload declares it `?`", () => {
    // The named `gui.get` overload declares `options?`; the mixed one holds it only in a tuple.
    const get = declared("gui.get").slots.find((s) => s.index === 3);
    expect(get).toMatchObject({ optional: true, acceptsNil: true });
  });

  test("a declared unknown maps to any", () => {
    expect(slot("types.is_hash", 1).kinds).toBe("any");
  });

  test("the declared surface has no unmapped type", () => {
    expect(surface.unmapped).toEqual([]);
  });
});

describe("declaredKinds", () => {
  const checker = program.getTypeChecker();

  test("an unmapped type is a named error, never a guess", () => {
    const bigint = checker.getBigIntType();
    expect(() => declaredKinds(bigint, checker)).toThrow(UnmappedLuaKindError);
  });

  test("undefined maps to nil, which is what marks a slot optional", () => {
    expect(declaredKinds(checker.getUndefinedType(), checker)).toEqual(["nil"]);
    expect(declaredKinds(checker.getNumberType(), checker)).toEqual(["number"]);
  });

  test("the program is built on the target's entry", () => {
    const entry = program.getRootFileNames()[0] ?? "";
    expect(entry.replaceAll("\\", "/").endsWith("packages/types/index.d.ts")).toBe(true);
    const source = program.getSourceFile(entry);
    if (!source) throw new Error(`entry not in program: ${entry}`);
    const diagnostics = [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source),
    ].map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
    expect(diagnostics).toEqual([]);
  });
});

describe("declaredRecord on the default surface", () => {
  const checker = program.getTypeChecker();
  const functions = declaredMembers(program, [
    "factory",
    "material",
    "physics",
    "resource",
    "sys",
    "timer",
  ]).functions;

  function slotTypes(fqn: string) {
    const symbol = functions.get(fqn);
    if (!symbol) throw new Error(`${fqn} is not declared on the default surface`);
    return declaredSlotTypes(
      declaredSignatures([checker.getTypeOfSymbol(symbol)], checker),
      checker,
    );
  }

  function record(types: readonly ts.Type[] | undefined, label: string): DeclaredRecord {
    if (!types) throw new Error(`${label} declares no such slot`);
    const unmapped: string[] = [];
    const found = declaredRecord(types, checker, unmapped, label);
    expect(unmapped).toEqual([]);
    if (!found) throw new Error(`${label} names no fields`);
    return found;
  }

  test("a returned interface reads each field's kind and optionality", () => {
    const info = record(slotTypes("sys.get_sys_info").returns.get(1), "sys.get_sys_info return1");
    expect(info.get("device_model")).toEqual({ kinds: ["string"], optional: false, record: null });
    expect(info.get("gmt_offset")).toEqual({ kinds: ["number"], optional: false, record: null });
  });

  test("a field one union member lacks is optional, one every member names is required", () => {
    const shape = record(slotTypes("physics.set_shape").params.get(3), "physics.set_shape 3");
    expect(shape.get("diameter")).toMatchObject({ kinds: ["number"], optional: true });
    expect(shape.get("height")).toMatchObject({ kinds: ["number"], optional: true });
    expect(shape.get("dimensions")).toMatchObject({ kinds: ["vector3"], optional: true });
    expect(shape.get("type")).toMatchObject({ kinds: ["number"], optional: false });
  });

  test("tuple elements and intersection members are read as the record they hold", () => {
    const atlas = record(
      slotTypes("resource.create_atlas").params.get(2),
      "resource.create_atlas 2",
    );
    expect(atlas.get("texture")).toEqual({
      kinds: ["hash", "string"],
      optional: false,
      record: null,
    });
    const animations = atlas.get("animations");
    expect(animations).toMatchObject({ kinds: ["table"], optional: false });
    expect(animations?.record?.get("id")).toEqual({
      kinds: ["string"],
      optional: false,
      record: null,
    });
    expect(animations?.record?.get("frames")).toMatchObject({ kinds: ["table"], optional: true });
    expect(animations?.record?.get("frame_start")).toMatchObject({
      kinds: ["number"],
      optional: true,
    });
    const geometries = atlas.get("geometries")?.record;
    expect(geometries?.get("vertices")).toMatchObject({ kinds: ["table"], optional: false });
    expect(geometries?.get("id")).toMatchObject({ kinds: ["string"], optional: true });
  });

  test("a keyed table is read as the record its values hold, with no TSTL brand as a field", () => {
    const textures = record(
      slotTypes("material.get_textures").returns.get(1),
      "material.get_textures return1",
    );
    expect(textures.get("handle")).toEqual({ kinds: ["userdata"], optional: false, record: null });
    expect(textures.get("path")).toMatchObject({ kinds: ["hash"], optional: true });
    expect([...textures.keys()].some((name) => name.startsWith("__"))).toBe(false);
  });

  test("a plain table's `__tstlIterable` brand is not a field", () => {
    const properties = slotTypes("factory.create").params.get(4) ?? [];
    const members = properties.flatMap((type) => (type.isUnion() ? type.types : [type]));
    const branded = members.filter((member) =>
      checker.getPropertiesOfType(member).some((property) => property.name === "__tstlIterable"),
    );
    expect(branded.length).toBeGreaterThan(0);
    expect(declaredRecord(properties, checker)).toBeNull();
  });

  test("an unknown callback parameter names no fields", () => {
    const callback = slotTypes("timer.delay").params.get(3);
    if (!callback) throw new Error("timer.delay declares no callback");
    const self = declaredSlotTypes(declaredSignatures(callback, checker), checker).params.get(1);
    expect(self?.map((type) => checker.typeToString(type))).toEqual(["unknown"]);
    expect(declaredRecord(self ?? [], checker)).toBeNull();
  });

  test("an index-signature table names no fields, and a function property is not a field", () => {
    const http = declaredMembers(program, ["http"]).functions.get("http.request");
    if (!http) throw new Error("http.request is not declared");
    const signatures = declaredSignatures([checker.getTypeOfSymbol(http)], checker);
    const slots = declaredSlotTypes(signatures, checker);
    expect(declaredRecord(slots.params.get(4) ?? [], checker)).toBeNull();
    const response = declaredSlotTypes(
      declaredSignatures(slots.params.get(3) ?? [], checker),
      checker,
    ).params.get(3);
    const fields = record(response, "http.request 3.arg3");
    expect(fields.get("headers")).toEqual({ kinds: ["table"], optional: true, record: null });
    expect(fields.get("status")).toMatchObject({ kinds: ["number"], optional: true });
    expect([...fields.keys()].some((name) => name.startsWith("__@"))).toBe(false);
  });
});

describe("declaredRecord on recursive types", () => {
  const fileName = "/recursive-types.ts";
  const source = [
    "type Children = Children[];",
    "type Tree = { name: string } | Tree[];",
    "type Grid = { cell: number } | [Grid, Grid];",
    "interface Leaf { value: number }",
    "interface Linked { children: (Linked | Leaf)[]; parent: Linked }",
    "export declare const children: Children;",
    "export declare const tree: Tree;",
    "export declare const grid: Grid;",
    "export declare const linked: Linked;",
  ].join("\n");
  const options: ts.CompilerOptions = { strict: true, noEmit: true };
  const host = ts.createCompilerHost(options);
  const isFixture = (name: string) => name.replaceAll("\\", "/").endsWith(fileName);
  const { fileExists, getSourceFile, readFile } = host;
  host.fileExists = (name) => isFixture(name) || fileExists.call(host, name);
  host.readFile = (name) => (isFixture(name) ? source : readFile.call(host, name));
  host.getSourceFile = (name, languageVersion, ...rest) =>
    isFixture(name)
      ? ts.createSourceFile(name, source, languageVersion)
      : getSourceFile.call(host, name, languageVersion, ...rest);
  const recursive = ts.createProgram([fileName], options, host);
  const checker = recursive.getTypeChecker();
  const file = recursive.getSourceFiles().find((candidate) => isFixture(candidate.fileName));
  if (!file) throw new Error(`${fileName} is not in the program`);

  function constantType(name: string): ts.Type {
    for (const statement of file?.statements ?? []) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
          const symbol = checker.getSymbolAtLocation(declaration.name);
          if (symbol) return checker.getTypeOfSymbol(symbol);
        }
      }
    }
    throw new Error(`${fileName} declares no ${name}`);
  }

  test("the fixture type-checks", () => {
    const diagnostics = [
      ...recursive.getSyntacticDiagnostics(file),
      ...recursive.getSemanticDiagnostics(file),
    ].map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
    expect(diagnostics).toEqual([]);
  });

  test("a type holding only itself names no fields", () => {
    expect(declaredRecord(constantType("children"), checker)).toBeNull();
  });

  test("a union of a record and an array of itself reads the record's fields", () => {
    expect(declaredRecord(constantType("tree"), checker)).toEqual(
      new Map([["name", { kinds: ["string"], optional: false, record: null }]]),
    );
  });

  test("a union of a record and a tuple of itself reads the record's fields", () => {
    expect(declaredRecord(constantType("grid"), checker)).toEqual(
      new Map([["cell", { kinds: ["number"], optional: false, record: null }]]),
    );
  });

  test("a field after a union naming the enclosing record still stops at that record", () => {
    expect(declaredRecord(constantType("linked"), checker)).toEqual(
      new Map([
        [
          "children",
          {
            kinds: ["table"],
            optional: false,
            record: new Map([
              ["children", { kinds: ["table"], optional: true, record: null }],
              ["parent", { kinds: ["table"], optional: true, record: null }],
              ["value", { kinds: ["number"], optional: true, record: null }],
            ]),
          },
        ],
        ["parent", { kinds: ["table"], optional: false, record: null }],
      ]),
    );
  });
});

// A program holding one in-memory declaration file whose text is `source`.
function declarationProgram(source: string): ts.Program {
  const fileName = "/ext.d.ts";
  const options: ts.CompilerOptions = { strict: true, noEmit: true, types: [] };
  const host = ts.createCompilerHost(options);
  const isFixture = (name: string) => name.replaceAll("\\", "/").endsWith(fileName);
  const { fileExists, getSourceFile, readFile } = host;
  host.fileExists = (name) => isFixture(name) || fileExists.call(host, name);
  host.readFile = (name) => (isFixture(name) ? source : readFile.call(host, name));
  host.getSourceFile = (name, languageVersion, ...rest) =>
    isFixture(name)
      ? ts.createSourceFile(name, source, languageVersion)
      : getSourceFile.call(host, name, languageVersion, ...rest);
  return ts.createProgram([fileName], options, host);
}

describe("declaredNamespaces", () => {
  test("names every runtime table a declaration defines, at any depth", () => {
    const program = declarationProgram(
      [
        'declare module "ext" {',
        "  function f(): void;",
        "  const K: number;",
        "  namespace a {",
        "    function g(): void;",
        "    namespace b { const C: number; }",
        "  }",
        "  namespace t { type T = number; }",
        "}",
      ].join("\n"),
    );
    expect(declaredNamespaces(program, ["ext", "missing"])).toEqual(["ext", "ext.a", "ext.a.b"]);
  });
});

describe("readDeclaredSurface on a string-named module", () => {
  const moduleSurface = readDeclaredSurface(
    declarationProgram(
      'declare module "ext" { function f(a: number, b?: string): boolean; const K: number; }',
    ),
    ["ext"],
  );

  test("reads the module's functions and constants under its name", () => {
    expect(moduleSurface.functions.get("ext.f")).toEqual({
      name: "ext.f",
      minArgs: 1,
      maxArgs: 2,
      slots: [
        { index: 1, kinds: ["number"], optional: false, acceptsNil: false, fields: null },
        { index: 2, kinds: ["string"], optional: true, acceptsNil: true, fields: null },
      ],
      returnCounts: [1],
      returnSlots: [["boolean"]],
      returnNil: [false],
    });
    expect([...moduleSurface.functions.keys()]).toEqual(["ext.f"]);
    expect([...moduleSurface.constants]).toEqual(["ext.K"]);
    expect(moduleSurface.unmapped).toEqual([]);
  });
});

describe("readDeclaredSurface intersection fields", () => {
  const surface = readDeclaredSurface(
    declarationProgram(
      [
        'declare module "ext" {',
        "  const key: unique symbol;",
        "  function record(o: ({ a: number } | { b: string }) & { c?: boolean }): void;",
        "  function branded(o: { a: number } & ((number & { __brand: 1 }) | { b: string })): void;",
        "  function keyed(o: { a: number } & { [key]: number; __tstlIterable: true }): void;",
        "  function list(o: number[] & { n: number }): void;",
        "  function tuple(o: [number] & { n: number }): void;",
        "  function constrained<T extends readonly number[]>(o: T & { tag: string }): void;",
        "  function chained<T extends number[], U extends T>(o: U & { tag: string }): void;",
        "  function mixed<T extends number[] | { a: number }>(o: T & { tag: string }): void;",
        "  function intersected<T extends number[] & { n: number }>(o: T & { tag: string }): void;",
        "  function alternative<T extends readonly number[]>(o: (T | { b: string }) & { tag: string }): void;",
        '  function indexed<H extends { list: number[] }>(o: H["list"] & { tag: string }): void;',
        "  function conditional<T>(o: (T extends string ? number[] : string[]) & { tag: string }): void;",
        "}",
      ].join("\n"),
    ),
    ["ext"],
  );
  const fields = (name: string) => surface.functions.get(`ext.${name}`)?.slots[0]?.fields;

  test("a table intersection names the keys of every alternative and the shared record", () => {
    expect(fields("record")).toEqual(["a", "b", "c"]);
  });

  test("a branded primitive alternative names no keys", () => {
    expect(fields("branded")).toEqual(["a", "b"]);
  });

  test("symbol and TSTL brand keys are not fields", () => {
    expect(fields("keyed")).toEqual(["a"]);
  });

  test("an array or tuple intersection names no keys", () => {
    expect(fields("list")).toBeNull();
    expect(fields("tuple")).toBeNull();
  });

  test("an array-constrained type parameter intersection names no keys", () => {
    expect(fields("constrained")).toBeNull();
    expect(fields("chained")).toBeNull();
    expect(fields("mixed")).toBeNull();
    expect(fields("intersected")).toBeNull();
  });

  test("an indexed access or conditional part that can be an array names no keys", () => {
    expect(fields("indexed")).toBeNull();
    expect(fields("conditional")).toBeNull();
  });

  test("a plain table alternative beside an array-constrained one keeps its keys", () => {
    expect(fields("alternative")).toEqual(["b", "tag"]);
  });
});

describe("readDeclaredSurface return nil", () => {
  const surface = readDeclaredSurface(
    declarationProgram(
      [
        "type LuaMultiReturn<T extends unknown[]> = T & { readonly __multi: true };",
        'declare module "ext" {',
        "  function pair(): LuaMultiReturn<[boolean, number | undefined]>;",
        "  function maybe(): string | undefined;",
        "  function always(): number;",
        "  function either(a: number): LuaMultiReturn<[boolean | undefined, number]>;",
        "  function either(a: string): LuaMultiReturn<[boolean, number | undefined]>;",
        "}",
      ].join("\n"),
    ),
    ["ext"],
  );
  const read = (name: string) => {
    const found = surface.functions.get(`ext.${name}`);
    if (!found) throw new Error(`ext.${name} is not declared`);
    return found;
  };

  test("marks each return position whose type has a nil member", () => {
    expect(read("pair").returnNil).toEqual([false, true]);
    expect(read("maybe").returnNil).toEqual([true]);
    expect(read("always").returnNil).toEqual([false]);
    expect(surface.unmapped).toEqual([]);
  });

  test("a position is nil when either overload's type there has a nil member", () => {
    expect(read("either").returnNil).toEqual([true, true]);
  });

  test("returnSlots stays nil-free beside it", () => {
    expect(read("pair").returnSlots).toEqual([["boolean"], ["number"]]);
    expect(read("maybe").returnSlots).toEqual([["string"]]);
    expect(read("either").returnSlots).toEqual([["boolean"], ["number"]]);
  });
});
