import { describe, expect, test } from "bun:test";
import ts from "typescript";
import {
  type DeclaredFunction,
  declaredKinds,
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
