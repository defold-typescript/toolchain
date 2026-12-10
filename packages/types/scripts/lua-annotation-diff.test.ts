import { describe, expect, test } from "bun:test";
import ts from "typescript";
import {
  NIL_CONSTANTS,
  OPTIONAL_SLOT_CORRECTIONS,
  PARAM_TYPE_CORRECTIONS,
  STRING_CONSTANTS,
} from "../src/emit-dts";
import type { LuaKind } from "./engine-binding-extract";
import {
  type AnnotationMismatch,
  annotationKinds,
  annotationMismatchKey,
  annotationVerdictProblems,
  correctionAgreement,
  diffAllAnnotated,
  diffAnnotated,
  diffAnnotatedField,
  diffAnnotatedRecord,
  readAnnotationVerdicts,
  type SlotCorrection,
  seedAnnotationVerdicts,
} from "./lua-annotation-diff";
import {
  type AnnotatedClass,
  type AnnotatedField,
  type AnnotatedFunction,
  type AnnotatedParam,
  type AnnotationModel,
  type AnnotationSurface,
  loadAnnotations,
  parseAnnotations,
} from "./lua-annotations";
import {
  type DeclaredField,
  type DeclaredFunction,
  type DeclaredKinds,
  type DeclaredRecord,
  type DeclaredSlot,
  declaredRecord,
  readDeclaredSurface,
  surfaceProgram,
} from "./lua-kind";
import { loadApiTargets } from "./regen";

const DEFAULT_TARGET = loadApiTargets().find((target) => target.default === true);
if (!DEFAULT_TARGET) throw new Error("api-targets.json: no default target");
const model = loadAnnotations(DEFAULT_TARGET);

const EMPTY_MODEL: AnnotationModel = {
  functions: new Map(),
  aliases: new Map(),
  enums: new Map(),
  classes: new Map(),
};

function generics(name: string) {
  const fn = model.functions.get(name);
  if (!fn) throw new Error(`${name} is not annotated`);
  return fn.generics;
}

describe("annotationKinds over the default target's annotations", () => {
  test("primitives map to Lua kinds, integer to number and quaternion to quat", () => {
    expect(annotationKinds(model, "runtime", ["integer"])).toEqual({
      kinds: ["number"],
      unmapped: [],
    });
    expect(annotationKinds(model, "runtime", ["quaternion"]).kinds).toEqual(["quat"]);
    expect(annotationKinds(model, "runtime", ["string", "nil"]).kinds).toEqual(["nil", "string"]);
    expect(annotationKinds(model, "runtime", ["hash", "url", "vector3"]).kinds).toEqual([
      "hash",
      "url",
      "vector3",
    ]);
  });

  test("functions and tables of every spelling", () => {
    expect(annotationKinds(model, "runtime", ["fun(a:number):string"]).kinds).toEqual(["function"]);
    expect(annotationKinds(model, "runtime", ["{ index?:integer }[]"]).kinds).toEqual(["table"]);
    expect(annotationKinds(model, "runtime", ["(string|hash)[]"]).kinds).toEqual(["table"]);
    expect(annotationKinds(model, "runtime", ["table<hash, vector3>"]).kinds).toEqual(["table"]);
  });

  test("an alias resolves to its members, an enum to its value type", () => {
    expect(annotationKinds(model, "runtime", ["gui.PIVOT"]).kinds).toEqual(["number"]);
    expect(annotationKinds(model, "runtime", ["render_target"]).kinds).toEqual(["number"]);
    expect(annotationKinds(model, "runtime", ["node"]).kinds).toEqual(["userdata"]);
    expect(annotationKinds(model, "editor", ["editor.command.location"]).kinds).toEqual(["string"]);
    expect(annotationKinds(model, "editor", ["defold_enum.editor.prefs.SCOPE"]).kinds).toEqual([
      "string",
    ]);
  });

  test("an enum whose constants may be absent keeps nil out of its kinds", () => {
    expect(annotationKinds(model, "runtime", ["graphics.BUFFER_TYPE"])).toEqual({
      kinds: ["number"],
      unmapped: [],
    });
  });

  test("a generic resolves to its constraint", () => {
    expect(annotationKinds(model, "runtime", ["T"], generics("runtime:vmath.clamp")).kinds).toEqual(
      ["number", "vector3", "vector4"],
    );
  });

  test("a class with fields is a table, one without is userdata", () => {
    expect(annotationKinds(model, "runtime", ["go.property_options"]).kinds).toEqual(["table"]);
    expect(annotationKinds(model, "runtime", ["message.go.enable"]).kinds).toEqual(["userdata"]);
    expect(annotationKinds(model, "runtime", ["socket_client"]).kinds).toEqual(["userdata"]);
  });

  test("any is never compared and an unknown name is unmapped, never guessed", () => {
    expect(annotationKinds(model, "runtime", ["string", "any"]).kinds).toBe("any");
    expect(annotationKinds(model, "runtime", ["no_such_type", "string"])).toEqual({
      kinds: ["string"],
      unmapped: ["no_such_type"],
    });
    expect(annotationKinds(model, "editor", ["go.property_options"]).unmapped).toEqual([
      "go.property_options",
    ]);
  });
});

function param(name: string, types: string[], overrides: Partial<AnnotatedParam> = {}) {
  return { name, types, optional: false, vararg: false, ...overrides };
}

function annotated(overrides: Partial<AnnotatedFunction> = {}): AnnotatedFunction {
  return {
    name: "test.fn",
    surface: "runtime",
    file: "test.lua",
    params: [param("a", ["number"])],
    returns: [],
    generics: [],
    overloads: [],
    ...overrides,
  };
}

function dslot(index: number, overrides: Partial<DeclaredSlot> = {}): DeclaredSlot {
  return {
    index,
    kinds: ["number"],
    optional: false,
    acceptsNil: false,
    fields: null,
    ...overrides,
  };
}

function declared(overrides: Partial<DeclaredFunction> = {}): DeclaredFunction {
  const slots = overrides.slots ?? [dslot(1)];
  return {
    name: "test.fn",
    minArgs: slots.filter((slot) => !slot.optional).length,
    maxArgs: slots.length,
    slots,
    returnCounts: [0],
    returnSlots: [],
    returnNil: [],
    ...overrides,
  };
}

function rules(found: AnnotationMismatch[]) {
  return found.map((m) => ({
    rule: m.rule,
    slot: m.slot,
    annotated: m.annotated,
    declared: m.declared,
  }));
}

describe("diffAnnotated", () => {
  test("agreeing shapes report nothing", () => {
    expect(diffAnnotated(annotated(), declared(), EMPTY_MODEL)).toEqual([]);
  });

  test("a param annotated nil alone is not compared by kind", () => {
    const found = diffAnnotated(
      annotated({ params: [param("a", ["nil"])] }),
      declared(),
      EMPTY_MODEL,
    );
    expect(
      found.filter((m) => m.rule === "too-loose" || m.rule === "too-narrow").map((m) => m.rule),
    ).toEqual([]);
  });

  test("a declared kind the annotation lacks is too loose; an annotated kind not declared is too narrow", () => {
    const loose = diffAnnotated(
      annotated(),
      declared({ slots: [dslot(1, { kinds: ["number", "string"] })] }),
      EMPTY_MODEL,
    );
    expect(rules(loose)).toEqual([
      { rule: "too-loose", slot: "1", annotated: "number", declared: "number|string" },
    ]);
    const narrow = diffAnnotated(
      annotated({ params: [param("a", ["number", "string"])] }),
      declared(),
      EMPTY_MODEL,
    );
    expect(rules(narrow)).toEqual([
      { rule: "too-narrow", slot: "1", annotated: "number|string", declared: "number" },
    ]);
  });

  test("optionality is compared from each side", () => {
    const optional = diffAnnotated(
      annotated({ params: [param("a", ["number"], { optional: true })] }),
      declared(),
      EMPTY_MODEL,
    );
    expect(rules(optional)).toEqual([
      { rule: "arity", slot: undefined, annotated: "0..1", declared: "1..1" },
      { rule: "optional-as-required", slot: "1", annotated: "optional", declared: "required" },
    ]);
    const required = diffAnnotated(
      annotated(),
      declared({ slots: [dslot(1, { optional: true })] }),
      EMPTY_MODEL,
    );
    expect(rules(required)).toEqual([
      { rule: "arity", slot: undefined, annotated: "1..1", declared: "0..1" },
      { rule: "required-as-optional", slot: "1", annotated: "required", declared: "optional" },
    ]);
  });

  test("a nil member makes an annotated slot optional", () => {
    const found = diffAnnotated(
      annotated({ params: [param("a", ["number", "nil"])] }),
      declared({ slots: [dslot(1, { optional: true })] }),
      EMPTY_MODEL,
    );
    expect(found).toEqual([]);
  });

  test("arity compares both bounds, by position and never by name", () => {
    const found = diffAnnotated(
      annotated({ params: [param("renamed", ["number"]), param("b", ["number"])] }),
      declared(),
      EMPTY_MODEL,
    );
    expect(rules(found)).toEqual([
      { rule: "arity", slot: undefined, annotated: "2..2", declared: "1..1" },
    ]);
  });

  test("overloads merge per slot before the compare", () => {
    const found = diffAnnotated(
      annotated({
        params: [param("a", ["number"])],
        overloads: [{ params: [param("a", ["string"]), param("b", ["boolean"])], returns: [] }],
      }),
      declared({
        minArgs: 1,
        maxArgs: 2,
        slots: [
          dslot(1, { kinds: ["number", "string"] }),
          dslot(2, { kinds: ["boolean"], optional: true }),
        ],
      }),
      EMPTY_MODEL,
    );
    expect(found).toEqual([]);
  });

  test("a return count outside every declared signature is a mismatch", () => {
    const found = diffAnnotated(
      annotated({ returns: [{ types: ["number"] }, { types: ["string"] }] }),
      declared({ returnCounts: [1] }),
      EMPTY_MODEL,
    );
    expect(rules(found)).toEqual([
      { rule: "return-count", slot: undefined, annotated: "2", declared: "1" },
    ]);
  });

  test("a function with no @return compares no returns", () => {
    expect(diffAnnotated(annotated(), declared({ returnCounts: [1] }), EMPTY_MODEL)).toEqual([]);
    const decode = model.functions.get("editor:json.decode");
    if (!decode) throw new Error("editor json.decode is not annotated");
    expect(decode.returns).toEqual([]);
  });

  test("a function on one side only", () => {
    expect(rules(diffAnnotated(undefined, declared(), EMPTY_MODEL))).toEqual([
      { rule: "missing-annotation", slot: undefined, annotated: "absent", declared: "declared" },
    ]);
    expect(rules(diffAnnotated(annotated(), undefined, EMPTY_MODEL))).toEqual([
      { rule: "missing-declaration", slot: undefined, annotated: "annotated", declared: "absent" },
    ]);
  });

  test("an unmapped annotated type is reported and its slot is not compared by kind", () => {
    const found = diffAnnotated(
      annotated({ params: [param("a", ["mystery"])] }),
      declared(),
      EMPTY_MODEL,
    );
    expect(rules(found)).toEqual([
      { rule: "unmapped", slot: "1", annotated: "mystery", declared: "number" },
    ]);
  });

  test("an any on either side is never compared by kind", () => {
    expect(
      diffAnnotated(annotated({ params: [param("a", ["any"])] }), declared(), EMPTY_MODEL),
    ).toEqual([]);
    expect(
      diffAnnotated(annotated(), declared({ slots: [dslot(1, { kinds: "any" })] }), EMPTY_MODEL),
    ).toEqual([]);
  });

  test("the key names surface, function, rule and slot", () => {
    const [mismatch] = diffAnnotated(
      annotated({ surface: "editor", params: [param("a", ["number", "string"])] }),
      declared(),
      EMPTY_MODEL,
    );
    if (!mismatch) throw new Error("expected a mismatch");
    expect(annotationMismatchKey(mismatch)).toBe("editor:test.fn:too-narrow:1");
  });
});

function field(name: string, types: string[]): AnnotatedField {
  return { name, types, optional: false };
}

describe("diffAnnotatedField", () => {
  test("a value annotated string against a declared number is too loose and too narrow", () => {
    const found = diffAnnotatedField(
      "socket._VERSION",
      field("_VERSION", ["string"]),
      ["number"],
      EMPTY_MODEL,
    );
    expect(rules(found)).toEqual([
      { rule: "too-loose", slot: "value", annotated: "string", declared: "number" },
      { rule: "too-narrow", slot: "value", annotated: "string", declared: "number" },
    ]);
    expect(found.map(annotationMismatchKey)).toEqual([
      "runtime:socket._VERSION:too-loose:value",
      "runtime:socket._VERSION:too-narrow:value",
    ]);
  });

  test("an agreeing value, an any, a function and a nested namespace report nothing", () => {
    expect(diffAnnotatedField("x.A", field("A", ["integer"]), ["number"], EMPTY_MODEL)).toEqual([]);
    expect(diffAnnotatedField("x.A", field("A", ["any"]), ["number"], EMPTY_MODEL)).toEqual([]);
    expect(diffAnnotatedField("x.A", field("A", ["string"]), "any", EMPTY_MODEL)).toEqual([]);
    expect(
      diffAnnotatedField("x.f", field("f", ["fun(a: number):string"]), ["number"], EMPTY_MODEL),
    ).toEqual([]);
    expect(diffAnnotatedField("x.f", field("f", ["fun()"]), undefined, EMPTY_MODEL)).toEqual([]);
    expect(
      diffAnnotatedField("x.dns", field("dns", ["defold_api.x.dns"]), undefined, EMPTY_MODEL),
    ).toEqual([]);
  });

  test("an annotated value with no declaration is a missing declaration", () => {
    const found = diffAnnotatedField(
      "x.A",
      field("A", ["string"]),
      undefined,
      EMPTY_MODEL,
      "editor",
    );
    expect(rules(found)).toEqual([
      { rule: "missing-declaration", slot: undefined, annotated: "annotated", declared: "absent" },
    ]);
    expect(found.map(annotationMismatchKey)).toEqual(["editor:x.A:missing-declaration"]);
  });

  test("a nil-only value compares as nil on either side; a nil member is otherwise dropped", () => {
    const both = (annotated: string, declared: string): ReturnType<typeof rules> => [
      { rule: "too-loose", slot: "value", annotated, declared },
      { rule: "too-narrow", slot: "value", annotated, declared },
    ];
    const cases: [string[], LuaKind[], ReturnType<typeof rules>][] = [
      [["nil"], ["number"], both("nil", "number")],
      [["number"], ["nil"], both("number", "nil")],
      [["nil"], ["nil"], []],
      [["nil"], ["nil", "number"], both("nil", "number")],
      [["number", "nil"], ["number"], []],
      [["number", "nil"], ["nil", "number"], []],
    ];
    for (const [annotatedTypes, declaredKinds, expected] of cases) {
      const found = diffAnnotatedField(
        "x.A",
        field("A", annotatedTypes),
        declaredKinds,
        EMPTY_MODEL,
      );
      expect({ annotatedTypes, declaredKinds, found: rules(found) }).toEqual({
        annotatedTypes,
        declaredKinds,
        found: expected,
      });
    }
  });
});

function vendoredClass(surface: AnnotationSurface, name: string): AnnotatedClass {
  const cls = model.classes.get(`${surface}:${name}`);
  if (!cls) throw new Error(`${name} is not annotated on the ${surface} surface`);
  return cls;
}

function dfield(
  kinds: DeclaredKinds,
  optional = false,
  record: DeclaredRecord | null = null,
): DeclaredField {
  return { kinds, optional, record };
}

function edited(
  fields: readonly (readonly [string, DeclaredField])[],
  change: (record: Map<string, DeclaredField>) => void = () => {},
): DeclaredRecord {
  const record = new Map(fields);
  change(record);
  return record;
}

const SYS_INFO = [
  ["device_model", dfield(["string"], true)],
  ["manufacturer", dfield(["string"], true)],
  ["system_name", dfield(["string"])],
  ["system_version", dfield(["string"])],
  ["api_version", dfield(["string"])],
  ["language", dfield(["string"])],
  ["device_language", dfield(["string"])],
  ["territory", dfield(["string"])],
  ["gmt_offset", dfield(["number"])],
  ["device_ident", dfield(["string"], true)],
  ["user_agent", dfield(["string"], true)],
] as const;

describe("diffAnnotatedRecord", () => {
  const info = vendoredClass("runtime", "sys.sys_info");
  const sysBase = { surface: "runtime", name: "sys.get_sys_info", slot: "return1" } as const;
  const sysDiff = (change?: (record: Map<string, DeclaredField>) => void) =>
    diffAnnotatedRecord(sysBase, [info], edited(SYS_INFO, change), model, "runtime");

  test("an agreeing record reports nothing", () => {
    expect(sysDiff()).toEqual([]);
  });

  test("a field annotated and not declared is a missing field", () => {
    const found = sysDiff((record) => record.delete("device_model"));
    expect(rules(found)).toEqual([
      {
        rule: "missing-field",
        slot: "return1.device_model",
        annotated: "string",
        declared: "absent",
      },
    ]);
    expect(found.map(annotationMismatchKey)).toEqual([
      "runtime:sys.get_sys_info:missing-field:return1.device_model",
    ]);
  });

  test("a field declared and not annotated is an undeclared field", () => {
    const found = sysDiff((record) => record.set("bytes_free", dfield(["number"], true)));
    expect(rules(found)).toEqual([
      {
        rule: "undeclared-field",
        slot: "return1.bytes_free",
        annotated: "absent",
        declared: "number",
      },
    ]);
  });

  test("optionality is compared from each side", () => {
    const found = sysDiff((record) => {
      record.set("device_model", dfield(["string"]));
      record.set("system_name", dfield(["string"], true));
    });
    expect(rules(found)).toEqual([
      {
        rule: "optional-as-required",
        slot: "return1.device_model",
        annotated: "optional",
        declared: "required",
      },
      {
        rule: "required-as-optional",
        slot: "return1.system_name",
        annotated: "required",
        declared: "optional",
      },
    ]);
  });

  test("a mismatch carries no parameter name, so no slot correction can seed it", () => {
    const found = sysDiff((record) => record.set("device_model", dfield(["string"])));
    expect(found.map((m) => m.param)).toEqual([undefined]);
  });

  test("a declaration naming no fields is an untyped record", () => {
    const found = diffAnnotatedRecord(sysBase, [info], null, model, "runtime");
    expect(rules(found)).toEqual([
      { rule: "untyped-record", slot: "return1", annotated: "sys.sys_info", declared: "no fields" },
    ]);
  });

  describe("a nested class", () => {
    const adapter = vendoredClass("runtime", "graphics.adapter_info");
    const limitNames = vendoredClass("runtime", "graphics.adapter_limits").fields.map(
      (f) => f.name,
    );
    const base = {
      surface: "runtime",
      name: "graphics.get_adapter_info",
      slot: "return1",
    } as const;
    const adapterRecord = (
      limits: DeclaredRecord,
      change?: (record: Map<string, DeclaredField>) => void,
    ) =>
      edited(
        [
          ["family", dfield(["string"])],
          ["version_major", dfield(["number"])],
          ["version_minor", dfield(["number"])],
          ["limits", dfield(["table"], false, limits)],
          ["extensions", dfield(["table"])],
          ["features", dfield(["table"])],
        ],
        change,
      );
    const limits = new Map(limitNames.map((name) => [name, dfield(["number"])]));

    test("recurses into the fields of a field both sides type as a record", () => {
      expect(limitNames).toContain("max_texture_size_2d");
      expect(diffAnnotatedRecord(base, [adapter], adapterRecord(limits), model, "runtime")).toEqual(
        [],
      );
      const dropped = new Map(limits);
      dropped.delete("max_texture_size_2d");
      const found = diffAnnotatedRecord(base, [adapter], adapterRecord(dropped), model, "runtime");
      expect(found.map(annotationMismatchKey)).toEqual([
        "runtime:graphics.get_adapter_info:missing-field:return1.limits.max_texture_size_2d",
      ]);
    });

    test("a field declared string against an annotated integer is too loose and too narrow", () => {
      const record = adapterRecord(limits, (r) => r.set("version_major", dfield(["string"])));
      expect(rules(diffAnnotatedRecord(base, [adapter], record, model, "runtime"))).toEqual([
        {
          rule: "too-loose",
          slot: "return1.version_major",
          annotated: "number",
          declared: "string",
        },
        {
          rule: "too-narrow",
          slot: "return1.version_major",
          annotated: "number",
          declared: "string",
        },
      ]);
    });
  });

  test("function fields, index fields and function-typed declared properties are not compared", () => {
    const options = vendoredClass("editor", "editor.command.options");
    expect(options.fields.map((f) => f.name)).toEqual(
      expect.arrayContaining(["active", "run", "label"]),
    );
    const editorBase = { surface: "editor", name: "editor.command", slot: "1" } as const;
    const declaredOptions = edited([
      ["label", dfield(["string", "userdata"])],
      ["locations", dfield(["table"])],
      ["query", dfield(["table"], true)],
      ["id", dfield(["string"], true)],
      ["on_close", dfield(["function"], true)],
    ]);
    expect(diffAnnotatedRecord(editorBase, [options], declaredOptions, model, "editor")).toEqual(
      [],
    );

    const request = vendoredClass("editor", "http.server.request");
    expect(request.fields.some((f) => f.name.startsWith("["))).toBe(true);
    const declaredRequest = edited([
      ["path", dfield(["string"])],
      ["method", dfield(["string"])],
      ["headers", dfield(["table"])],
      ["query", dfield(["string"], true)],
      ["body", dfield("any", true)],
    ]);
    const serverBase = { surface: "editor", name: "http.server.route", slot: "3.arg1" } as const;
    expect(diffAnnotatedRecord(serverBase, [request], declaredRequest, model, "editor")).toEqual(
      [],
    );
  });
});

describe("a recursive record union", () => {
  const tree = parseAnnotations([
    {
      name: "tree.lua",
      text: [
        "---@class tree.branch",
        "---@field id integer",
        "---@field name string",
        "---@field children (tree.branch|tree.leaf)[]",
        "",
        "---@class tree.leaf",
        "---@field id integer",
        "---@field value integer",
        "",
      ].join("\n"),
    },
  ]);
  const branch = tree.classes.get("runtime:tree.branch");
  if (!branch) throw new Error("tree.lua declares no tree.branch");

  const fileName = "/recursive-record-union.ts";
  const source = [
    "interface Leaf { id: number; value: number }",
    "interface Branch { id: number; name: string; children: (Branch | Leaf)[] }",
    "interface StringLeaf { id: number; value: string }",
    "interface StringBranch { id: number; name: string; children: (StringBranch | StringLeaf)[] }",
    "export declare const branch: Branch;",
    "export declare const stringBranch: StringBranch;",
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
  const program = ts.createProgram([fileName], options, host);
  const checker = program.getTypeChecker();
  const file = program.getSourceFiles().find((candidate) => isFixture(candidate.fileName));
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

  const base = { surface: "runtime", name: "tree.walk", slot: "1" } as const;

  test("the fixture type-checks", () => {
    const diagnostics = [
      ...program.getSyntacticDiagnostics(file),
      ...program.getSemanticDiagnostics(file),
    ].map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
    expect(diagnostics).toEqual([]);
  });

  test("a field typed as the enclosing record or a new one reads both members' fields", () => {
    const unmapped: string[] = [];
    const record = declaredRecord(constantType("branch"), checker, unmapped);
    expect(diffAnnotatedRecord(base, [branch], record, tree, "runtime")).toEqual([]);
    expect(unmapped).toEqual([]);
  });

  test("a leaf-only field is still compared through the union", () => {
    const unmapped: string[] = [];
    const record = declaredRecord(constantType("stringBranch"), checker, unmapped);
    const found = diffAnnotatedRecord(base, [branch], record, tree, "runtime");
    expect(found.map(annotationMismatchKey)).toEqual([
      "runtime:tree.walk:too-loose:1.children.value",
      "runtime:tree.walk:too-narrow:1.children.value",
    ]);
    expect(unmapped).toEqual([]);
  });
});

describe("declared return slots", () => {
  const sys = readDeclaredSurface(surfaceProgram(DEFAULT_TARGET), ["sys"]).functions;

  test("each return position reads its kinds, a multi-return per element, nil removed", () => {
    expect(sys.get("sys.get_save_file")?.returnSlots).toEqual([["string"]]);
    expect(sys.get("sys.load_resource")?.returnSlots).toEqual([["string"], ["string"]]);
    expect(sys.get("sys.exists")?.returnSlots).toEqual([["boolean"]]);
  });
});

describe("return kinds", () => {
  const returnsNumber = annotated({ returns: [{ types: ["number"] }] });
  const declaresString = declared({ returnCounts: [1], returnSlots: [["string"]] });

  test("a kind change at the same count reports both directions and no return-count", () => {
    expect(rules(diffAnnotated(returnsNumber, declaresString, EMPTY_MODEL))).toEqual([
      { rule: "too-loose", slot: "return1", annotated: "number", declared: "string" },
      { rule: "too-narrow", slot: "return1", annotated: "number", declared: "string" },
    ]);
  });

  test("a declared kind upstream lacks is too loose; an annotated kind not declared is too narrow", () => {
    const loose = diffAnnotated(
      returnsNumber,
      declared({ returnCounts: [1], returnSlots: [["number", "string"]] }),
      EMPTY_MODEL,
    );
    expect(rules(loose)).toEqual([
      { rule: "too-loose", slot: "return1", annotated: "number", declared: "number|string" },
    ]);
    const narrow = diffAnnotated(
      annotated({ returns: [{ types: ["number", "string"] }] }),
      declared({ returnCounts: [1], returnSlots: [["number"]] }),
      EMPTY_MODEL,
    );
    expect(rules(narrow)).toEqual([
      { rule: "too-narrow", slot: "return1", annotated: "number|string", declared: "number" },
    ]);
  });

  test("no @return, a variadic side, any, and merged overloads compare nothing", () => {
    expect(diffAnnotated(annotated(), declaresString, EMPTY_MODEL)).toEqual([]);
    expect(
      diffAnnotated(
        annotated({ returns: [{ types: ["number"] }, { name: "...", types: ["number"] }] }),
        declaresString,
        EMPTY_MODEL,
      ),
    ).toEqual([]);
    expect(
      diffAnnotated(
        returnsNumber,
        declared({ returnCounts: ["variadic"], returnSlots: [["string"]] }),
        EMPTY_MODEL,
      ),
    ).toEqual([]);
    expect(
      diffAnnotated(annotated({ returns: [{ types: ["any"] }] }), declaresString, EMPTY_MODEL),
    ).toEqual([]);
    expect(
      diffAnnotated(
        returnsNumber,
        declared({ returnCounts: [1], returnSlots: ["any"] }),
        EMPTY_MODEL,
      ),
    ).toEqual([]);
    expect(
      diffAnnotated(
        annotated({
          returns: [{ types: ["number"] }],
          overloads: [{ params: [param("a", ["number"])], returns: [{ types: ["string"] }] }],
        }),
        declared({ returnCounts: [1], returnSlots: [["number", "string"]] }),
        EMPTY_MODEL,
      ),
    ).toEqual([]);
  });

  test("an unmapped annotated return is reported and not compared by kind", () => {
    const found = diffAnnotated(
      annotated({ returns: [{ types: ["mystery"] }] }),
      declaresString,
      EMPTY_MODEL,
    );
    expect(rules(found)).toEqual([
      { rule: "unmapped", slot: "return1", annotated: "mystery", declared: "string" },
    ]);
  });

  test("seeding maps a return-kind mismatch to the return correction its annotation repeats", () => {
    const fn = annotated({ returns: [{ types: ["number"] }] });
    const fnModel = { ...EMPTY_MODEL, functions: new Map([["runtime:test.fn", fn]]) };
    const found = new Map(
      diffAnnotated(fn, declaresString, fnModel).map((m) => [annotationMismatchKey(m), m]),
    );
    const correction = (upstream: string[]): SlotCorrection => ({
      table: "RETURN_TYPE_CORRECTIONS",
      key: "test.fn",
      entry: { ts: "string", upstream, reason: "binding returns a string" },
    });
    const repeated = seedAnnotationVerdicts(found, {}, fnModel, [correction(["number"])]);
    expect(repeated.verdicts["runtime:test.fn:too-loose:return1"]).toEqual({
      verdict: "corrected",
      correction: "RETURN_TYPE_CORRECTIONS:test.fn",
      annotated: "number",
      declared: "string",
    });
    expect(repeated.verdicts["runtime:test.fn:too-narrow:return1"]?.verdict).toBe("corrected");
    const fixed = seedAnnotationVerdicts(found, {}, fnModel, [correction(["boolean"])]);
    expect(fixed.verdicts["runtime:test.fn:too-loose:return1"]?.verdict).toBe("open");
  });

  test("a named return correction maps only to the position carrying that name", () => {
    const fn = annotated({
      returns: [
        { name: "ok", types: ["boolean"] },
        { name: "value", types: ["number"] },
      ],
    });
    const fnModel = { ...EMPTY_MODEL, functions: new Map([["runtime:test.fn", fn]]) };
    const found = new Map(
      diffAnnotated(
        fn,
        declared({ returnCounts: [2], returnSlots: [["string"], ["string"]] }),
        fnModel,
      ).map((m) => [annotationMismatchKey(m), m]),
    );
    const correction: SlotCorrection = {
      table: "RETURN_TYPE_CORRECTIONS",
      key: "test.fn",
      entry: {
        ts: "string",
        upstream: ["number"],
        reason: "binding returns a string",
        slot: "value",
      },
    };
    const seeded = seedAnnotationVerdicts(found, {}, fnModel, [correction]);
    expect(seeded.verdicts["runtime:test.fn:too-loose:return2"]?.verdict).toBe("corrected");
    expect(seeded.verdicts["runtime:test.fn:too-loose:return1"]?.verdict).toBe("open");
  });

  test("a return correction seeds only when its pin covers every overload's kinds", () => {
    const fn = annotated({
      returns: [{ types: ["number"] }],
      overloads: [{ params: [], returns: [{ types: ["boolean"] }] }],
    });
    const fnModel = { ...EMPTY_MODEL, functions: new Map([["runtime:test.fn", fn]]) };
    const found = new Map(
      diffAnnotated(fn, declaresString, fnModel).map((m) => [annotationMismatchKey(m), m]),
    );
    const correction = (upstream: string[]): SlotCorrection => ({
      table: "RETURN_TYPE_CORRECTIONS",
      key: "test.fn",
      entry: { ts: "string", upstream, reason: "binding returns a string" },
    });
    const primaryOnly = seedAnnotationVerdicts(found, {}, fnModel, [correction(["number"])]);
    expect(primaryOnly.verdicts["runtime:test.fn:too-loose:return1"]?.verdict).toBe("open");
    expect(primaryOnly.verdicts["runtime:test.fn:too-narrow:return1"]?.verdict).toBe("open");
    const merged = seedAnnotationVerdicts(found, {}, fnModel, [correction(["number", "boolean"])]);
    expect(merged.verdicts["runtime:test.fn:too-loose:return1"]?.verdict).toBe("corrected");
    expect(merged.verdicts["runtime:test.fn:too-narrow:return1"]?.verdict).toBe("corrected");
  });

  test("a named return correction is judged on the named slot merged across overloads", () => {
    const fn = annotated({
      returns: [
        { name: "ok", types: ["boolean"] },
        { name: "value", types: ["number"] },
      ],
      overloads: [
        {
          params: [],
          returns: [
            { name: "ok", types: ["boolean"] },
            { name: "value", types: ["string"] },
          ],
        },
      ],
    });
    const fnModel = { ...EMPTY_MODEL, functions: new Map([["runtime:test.fn", fn]]) };
    const found = new Map(
      diffAnnotated(
        fn,
        declared({ returnCounts: [2], returnSlots: [["string"], ["boolean"]] }),
        fnModel,
      ).map((m) => [annotationMismatchKey(m), m]),
    );
    const correction = (upstream: string[]): SlotCorrection => ({
      table: "RETURN_TYPE_CORRECTIONS",
      key: "test.fn",
      entry: { ts: "string", upstream, reason: "binding returns a string", slot: "value" },
    });
    const verdictsAt = (seeded: ReturnType<typeof seedAnnotationVerdicts>, slot: string) =>
      Object.entries(seeded.verdicts)
        .filter(([key]) => key.endsWith(`:${slot}`))
        .map(([, verdict]) => verdict.verdict);

    const primaryOnly = seedAnnotationVerdicts(found, {}, fnModel, [correction(["number"])]);
    expect(verdictsAt(primaryOnly, "return2")).toEqual(["open", "open"]);
    const merged = seedAnnotationVerdicts(found, {}, fnModel, [correction(["number", "string"])]);
    expect(verdictsAt(merged, "return2")).toEqual(["corrected", "corrected"]);
    expect(verdictsAt(merged, "return1")).toEqual(["open", "open"]);
  });
});

describe("correctionAgreement", () => {
  const optional = {
    table: "OPTIONAL_SLOT_CORRECTIONS",
    key: "test.fn:param:a",
    entry: "example omits it",
  } as const;

  test("an annotation that still marks the slot required repeats the upstream defect", () => {
    expect(correctionAgreement(optional, annotated(), EMPTY_MODEL)).toBe("repeats");
  });

  test("an annotation that already marks the slot optional agrees with the correction", () => {
    const fn = annotated({ params: [param("a", ["number"], { optional: true })] });
    expect(correctionAgreement(optional, fn, EMPTY_MODEL)).toBe("agrees");
  });

  test("a param type correction compares kinds with its pin and with what it adds", () => {
    const correction = {
      table: "PARAM_TYPE_CORRECTIONS",
      key: "test.fn:param:a",
      entry: { adds: "Hash", upstream: ["string"], reason: "binding takes a hash" },
    } as const;
    expect(
      correctionAgreement(correction, annotated({ params: [param("a", ["string"])] }), model),
    ).toBe("repeats");
    expect(
      correctionAgreement(
        correction,
        annotated({ params: [param("a", ["string", "hash"])] }),
        model,
      ),
    ).toBe("agrees");
    expect(correctionAgreement(correction, annotated({ params: [] }), model)).toBe("absent");
  });

  test("a return correction is judged on the slot merged across overloads", () => {
    const fn = annotated({
      returns: [{ types: ["string"] }],
      overloads: [{ params: [], returns: [{ types: ["number"] }] }],
    });
    const correction = (ts: string, upstream: string[]): SlotCorrection => ({
      table: "RETURN_TYPE_CORRECTIONS",
      key: "test.fn",
      entry: { ts, upstream, reason: "binding returns either" },
    });
    expect(correctionAgreement(correction("string", ["boolean"]), fn, EMPTY_MODEL)).toBe("differs");
    expect(correctionAgreement(correction("number | string", ["boolean"]), fn, EMPTY_MODEL)).toBe(
      "agrees",
    );
    expect(correctionAgreement(correction("string", ["number", "string"]), fn, EMPTY_MODEL)).toBe(
      "repeats",
    );
    expect(
      correctionAgreement(
        correction("string", ["number"]),
        annotated({ overloads: [{ params: [], returns: [] }] }),
        EMPTY_MODEL,
      ),
    ).toBe("absent");
  });
});

describe("annotation verdict gate", () => {
  const { mismatches, unmapped, recordSlots, model: diffModel } = diffAllAnnotated();
  const verdicts = readAnnotationVerdicts();

  test("every declared slot type maps to a Lua kind", () => {
    expect(unmapped).toEqual([]);
  });

  test("record fields are compared at returns, parameters and callback parameters", () => {
    expect(recordSlots).toEqual(
      expect.arrayContaining([
        "runtime:sys.get_sys_info:return1",
        "runtime:sys.get_sys_info:1",
        "runtime:http.request:3.arg3",
        "runtime:http.request:6",
      ]),
    );
    const alwaysPushed = "runtime:sys.get_sys_info:optional-as-required:return1.device_model";
    expect(mismatches.get(alwaysPushed)).toMatchObject({
      annotated: "optional",
      declared: "required",
    });
    expect(verdicts[alwaysPushed]?.verdict).toBe("accepted");
    const progressUrl = "runtime:http.request:undeclared-field:3.arg3.url";
    expect(mismatches.get(progressUrl)).toMatchObject({ annotated: "absent", declared: "string" });
    expect(verdicts[progressUrl]?.verdict).toBe("accepted");
  });

  test("a slot's record classes from every signature are compared as one union", () => {
    expect(recordSlots).toEqual(
      expect.arrayContaining([
        "runtime:b2d.world.cast_ray_closest:return1",
        "runtime:b2d.world.overlap_aabb:return1",
      ]),
    );
    expect(
      [...mismatches.keys()].filter(
        (key) =>
          key.startsWith("runtime:b2d.world.cast_ray_closest:") ||
          key.startsWith("runtime:b2d.world.overlap_aabb:"),
      ),
    ).toEqual([]);
  });

  test("a field upstream adds to a class only an overload names is reported", () => {
    const key = "runtime:b2d.shape_info";
    const shapeInfo = diffModel.classes.get(key);
    if (!shapeInfo) throw new Error(`${key} is not annotated`);
    const classes = new Map(diffModel.classes);
    classes.set(key, {
      ...shapeInfo,
      fields: [...shapeInfo.fields, { name: "probe_v3_only", types: ["integer"], optional: false }],
    });
    const mutated = diffAllAnnotated(DEFAULT_TARGET, { ...diffModel, classes }).mismatches;
    expect(
      mutated.get("runtime:b2d.world.cast_ray_closest:missing-field:return1.shape.probe_v3_only"),
    ).toMatchObject({ annotated: "integer", declared: "absent" });
    expect(
      mutated.get("runtime:b2d.world.overlap_aabb:missing-field:return1.probe_v3_only"),
    ).toMatchObject({ annotated: "integer", declared: "absent" });
  });

  test("a record class beside a non-record type or as a keyed table's value is compared", () => {
    expect(recordSlots).toEqual(
      expect.arrayContaining(["runtime:image.load:2", "runtime:material.set_vertex_attributes:2"]),
    );
    expect(
      [...mismatches.keys()].filter(
        (key) =>
          key.startsWith("runtime:image.load:") ||
          key.startsWith("runtime:material.set_vertex_attributes:"),
      ),
    ).toEqual([]);
  });

  test("editor.command's options are compared and agree with upstream", () => {
    expect(recordSlots).toContain("editor:editor.command:1");
    expect(
      [...mismatches.keys()].filter((key) => key.startsWith("editor:editor.command:")),
    ).toEqual([]);
  });

  test("sys.get_config_string's default_value matches its declaration", () => {
    const found = [...mismatches.keys()].filter((key) =>
      key.startsWith("runtime:sys.get_config_string:"),
    );
    expect(found).toEqual([]);
  });

  test("json.decode in the editor VM compares no returns", () => {
    expect(mismatches.has("editor:json.decode:return-count")).toBe(false);
  });

  test("every verdict holds for the evidence and correction it was triaged against", () => {
    expect(annotationVerdictProblems(mismatches, verdicts, diffModel)).toEqual([]);
  });

  function withEvidence(key: string, change: Partial<AnnotationMismatch>) {
    const m = mismatches.get(key);
    if (!m) throw new Error(`${key} is not a mismatch`);
    return new Map([...mismatches, [key, { ...m, ...change }]]);
  }

  test("an accepted verdict is re-triaged when either side of its evidence changes", () => {
    const key = "runtime:vmath.vector:arity";
    expect(verdicts[key]?.verdict).toBe("accepted");
    for (const change of [{ declared: "9..9" }, { annotated: "9..9" }]) {
      const problems = annotationVerdictProblems(withEvidence(key, change), verdicts, diffModel);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(key);
      expect(problems[0]).toContain("re-triage");
    }
  });

  test("a corrected verdict naming another live correction is a problem", () => {
    const key = "runtime:camera.get_fov:too-loose:1";
    const other = "PARAM_TYPE_CORRECTIONS:camera.get_far_z:param:camera";
    expect(verdicts[key]?.verdict).toBe("corrected");
    expect(PARAM_TYPE_CORRECTIONS.has(other.slice(other.indexOf(":") + 1))).toBe(true);
    const rewritten = {
      ...verdicts,
      [key]: { ...verdicts[key], verdict: "corrected" as const, correction: other },
    };
    const problems = annotationVerdictProblems(mismatches, rewritten, diffModel);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(key);
  });

  test("a corrected verdict whose annotation no longer repeats the defect is a problem", () => {
    const key = "runtime:go.world_to_local_position:required-as-optional:2";
    const verdict = verdicts[key];
    expect(verdict?.correction).toBe(
      "OPTIONAL_SLOT_CORRECTIONS:go.world_to_local_position:param:url",
    );
    const fn = diffModel.functions.get("runtime:go.world_to_local_position");
    if (!fn) throw new Error("go.world_to_local_position is not annotated");
    const fixed = {
      ...fn,
      params: fn.params.map((p) => (p.name === "url" ? { ...p, optional: true } : p)),
    };
    const functions = new Map(diffModel.functions);
    functions.set("runtime:go.world_to_local_position", fixed);
    const fixedModel = { ...diffModel, functions };
    const correction = {
      table: "OPTIONAL_SLOT_CORRECTIONS",
      key: "go.world_to_local_position:param:url",
      entry: OPTIONAL_SLOT_CORRECTIONS.get("go.world_to_local_position:param:url") ?? "",
    } as const;
    expect(correctionAgreement(correction, fixed, fixedModel)).toBe("agrees");
    const problems = annotationVerdictProblems(mismatches, verdicts, fixedModel);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(key);
  });

  test("namespace values are compared, a nil-only declaration as nil", () => {
    for (const rule of ["too-loose", "too-narrow"]) {
      expect(mismatches.get(`runtime:render.RENDER_TARGET_DEFAULT:${rule}:value`)).toMatchObject({
        annotated: "number",
        declared: "nil",
      });
      expect(mismatches.get(`runtime:gui.PROP_COLOR:${rule}:value`)).toMatchObject({
        annotated: "number",
        declared: "string",
      });
    }
  });

  test("a corrected value verdict naming another live correction is a problem", () => {
    const key = "runtime:gui.PROP_COLOR:too-loose:value";
    expect(verdicts[key]?.correction).toBe("STRING_CONSTANTS:gui.PROP_COLOR");
    const rewritten = {
      ...verdicts,
      [key]: {
        ...verdicts[key],
        verdict: "corrected" as const,
        correction: "NIL_CONSTANTS:render.RENDER_TARGET_DEFAULT",
      },
    };
    const problems = annotationVerdictProblems(mismatches, rewritten, diffModel);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(key);
  });

  test("a corrected value verdict whose annotation no longer repeats the defect is a problem", () => {
    const problemKeys = (problems: string[]) => problems.map((p) => p.slice(0, p.indexOf(": ")));

    // Every `gui.PROP_*` field is typed `gui.PROP`, whose value type is this enum's.
    const enumKey = "runtime:defold_enum.gui.PROP";
    const prop = diffModel.enums.get(enumKey);
    if (!prop) throw new Error(`${enumKey} is not annotated`);
    const enums = new Map(diffModel.enums);
    enums.set(enumKey, { ...prop, types: ["string"] });
    const propKeys = Object.keys(verdicts).filter(
      (key) => key.startsWith("runtime:gui.PROP_") && key.endsWith(":value"),
    );
    // Each `gui.PROP_*` string constant carries a too-loose and a too-narrow verdict.
    const propConstants = [...STRING_CONSTANTS.keys()].filter((fqn) => fqn.startsWith("gui.PROP_"));
    expect(propKeys).toHaveLength(propConstants.length * 2);
    expect(
      problemKeys(annotationVerdictProblems(mismatches, verdicts, { ...diffModel, enums })),
    ).toEqual(propKeys);

    const classKey = "runtime:defold_api.render";
    const render = diffModel.classes.get(classKey);
    if (!render) throw new Error(`${classKey} is not annotated`);
    const classes = new Map(diffModel.classes);
    classes.set(classKey, {
      ...render,
      fields: render.fields.map((f) =>
        f.name === "RENDER_TARGET_DEFAULT" ? { ...f, types: ["nil"] } : f,
      ),
    });
    expect(
      problemKeys(annotationVerdictProblems(mismatches, verdicts, { ...diffModel, classes })),
    ).toEqual([
      "runtime:render.RENDER_TARGET_DEFAULT:too-loose:value",
      "runtime:render.RENDER_TARGET_DEFAULT:too-narrow:value",
    ]);
  });

  test("a corrected value verdict holds only while the declaration emits the kind its entry fixes", () => {
    const cases = [
      { fqn: "gui.PROP_COLOR", has: STRING_CONSTANTS.has("gui.PROP_COLOR"), declared: "boolean" },
      {
        fqn: "render.RENDER_TARGET_DEFAULT",
        has: NIL_CONSTANTS.has("render.RENDER_TARGET_DEFAULT"),
        declared: "number",
      },
    ];
    for (const { fqn, has, declared } of cases) {
      expect(has).toBe(true);
      const key = `runtime:${fqn}:too-loose:value`;
      const changed = withEvidence(key, { declared });
      const seeded = seedAnnotationVerdicts(changed, verdicts, diffModel);
      expect(seeded.verdicts[key]).toEqual({ verdict: "open", annotated: "number", declared });
      expect(seeded.retriage).toEqual([key]);
      const verdict = verdicts[key];
      if (!verdict) throw new Error(`${key} has no verdict`);
      const recorded = { ...verdicts, [key]: { ...verdict, declared } };
      const problems = annotationVerdictProblems(changed, recorded, diffModel);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(key);
      expect(problems[0]).toContain("seeding picks none");
    }
  });

  test("seeding round-trips the committed verdicts", () => {
    expect(seedAnnotationVerdicts(mismatches, verdicts, diffModel)).toEqual({
      verdicts,
      retriage: [],
    });
  });

  test("seeding reopens an accepted verdict whose evidence changed and keeps the rest", () => {
    const key = "runtime:vmath.vector:arity";
    const untouched = "runtime:vmath.vector:required-as-optional:1";
    const seeded = seedAnnotationVerdicts(
      withEvidence(key, { declared: "9..9" }),
      verdicts,
      diffModel,
    );
    expect(seeded.verdicts[key]).toEqual({ verdict: "open", annotated: "1..1", declared: "9..9" });
    expect(seeded.retriage).toEqual([key]);
    expect(seeded.verdicts[untouched]).toEqual(verdicts[untouched]);
    expect(seeded.verdicts[untouched]?.reason).toBeTruthy();
  });
});
