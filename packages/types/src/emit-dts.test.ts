import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as ts from "typescript";
import b2dDoc from "../fixtures/b2d_doc.json" with { type: "json" };
import bufferDoc from "../fixtures/buffer_doc.json" with { type: "json" };
import collectionfactoryDoc from "../fixtures/collectionfactory_doc.json" with { type: "json" };
import collectionproxyDoc from "../fixtures/collectionproxy_doc.json" with { type: "json" };
import liveupdate1124Doc from "../fixtures/defold-1.12.4/liveupdate_doc.json" with { type: "json" };
import b2dBody113Doc from "../fixtures/defold-1.13.1/b2d_body_doc.json" with { type: "json" };
import b2dFixture113Doc from "../fixtures/defold-1.13.1/b2d_fixture_doc.json" with { type: "json" };
import b2dShapeDoc from "../fixtures/defold-1.13.1/b2d_shape_doc.json" with { type: "json" };
import b2dWorldDoc from "../fixtures/defold-1.13.1/b2d_world_doc.json" with { type: "json" };
import camera113Doc from "../fixtures/defold-1.13.1/camera_doc.json" with { type: "json" };
import collectionproxy113Doc from "../fixtures/defold-1.13.1/collectionproxy_doc.json" with {
  type: "json",
};
import computeDoc from "../fixtures/defold-1.13.1/compute_doc.json" with { type: "json" };
import crash113Doc from "../fixtures/defold-1.13.1/crash_doc.json" with { type: "json" };
import graphicsDoc from "../fixtures/defold-1.13.1/graphics_doc.json" with { type: "json" };
import gui113Doc from "../fixtures/defold-1.13.1/gui_doc.json" with { type: "json" };
import materialDoc from "../fixtures/defold-1.13.1/material_doc.json" with { type: "json" };
import model113Doc from "../fixtures/defold-1.13.1/model_doc.json" with { type: "json" };
import render113Doc from "../fixtures/defold-1.13.1/render_doc.json" with { type: "json" };
import sprite113Doc from "../fixtures/defold-1.13.1/sprite_doc.json" with { type: "json" };
import graphics1132Doc from "../fixtures/defold-1.13.2/graphics_doc.json" with { type: "json" };
import socket1132Doc from "../fixtures/defold-1.13.2/socket_doc.json" with { type: "json" };
import buffer114Doc from "../fixtures/defold-1.14.0/buffer_doc.json" with { type: "json" };
import bullet3d114Doc from "../fixtures/defold-1.14.0/bullet3d_doc.json" with { type: "json" };
import collectionproxy114Doc from "../fixtures/defold-1.14.0/collectionproxy_doc.json" with {
  type: "json",
};
import factory114Doc from "../fixtures/defold-1.14.0/factory_doc.json" with { type: "json" };
import graphics114Doc from "../fixtures/defold-1.14.0/graphics_doc.json" with { type: "json" };
import gui114Doc from "../fixtures/defold-1.14.0/gui_doc.json" with { type: "json" };
import image114Doc from "../fixtures/defold-1.14.0/image_doc.json" with { type: "json" };
import liveupdate114Doc from "../fixtures/defold-1.14.0/liveupdate_doc.json" with { type: "json" };
import model114Doc from "../fixtures/defold-1.14.0/model_doc.json" with { type: "json" };
import physics114Doc from "../fixtures/defold-1.14.0/physics_doc.json" with { type: "json" };
import render114Doc from "../fixtures/defold-1.14.0/render_doc.json" with { type: "json" };
import resource114Doc from "../fixtures/defold-1.14.0/resource_doc.json" with { type: "json" };
import sprite114Doc from "../fixtures/defold-1.14.0/sprite_doc.json" with { type: "json" };
import sys114Doc from "../fixtures/defold-1.14.0/sys_doc.json" with { type: "json" };
import window114Doc from "../fixtures/defold-1.14.0/window_doc.json" with { type: "json" };
import collectionproxy1141Doc from "../fixtures/defold-1.14.1/collectionproxy_doc.json" with {
  type: "json",
};
import b2dChainDoc from "../fixtures/defold-1.14.2/b2d_chain_doc.json" with { type: "json" };
import model1142Doc from "../fixtures/defold-1.14.2/model_doc.json" with { type: "json" };
import iapDoc from "../fixtures/extension-docs/iap.json" with { type: "json" };
import pushDoc from "../fixtures/extension-docs/push.json" with { type: "json" };
import goDoc from "../fixtures/go_doc.json" with { type: "json" };
import guiDoc from "../fixtures/gui_doc.json" with { type: "json" };
import liveupdateDoc from "../fixtures/liveupdate_doc.json" with { type: "json" };
import modelDoc from "../fixtures/model_doc.json" with { type: "json" };
import physicsDoc from "../fixtures/physics_doc.json" with { type: "json" };
import profilerDoc from "../fixtures/profiler_doc.json" with { type: "json" };
import renderDoc from "../fixtures/render_doc.json" with { type: "json" };
import resourceDoc from "../fixtures/resource_doc.json" with { type: "json" };
import socketDoc from "../fixtures/socket_doc.json" with { type: "json" };
import soundDoc from "../fixtures/sound_doc.json" with { type: "json" };
import spriteDoc from "../fixtures/sprite_doc.json" with { type: "json" };
import sysDoc from "../fixtures/sys_doc.json" with { type: "json" };
import tilemapDoc from "../fixtures/tilemap_doc.json" with { type: "json" };
import typesDoc from "../fixtures/types_doc.json" with { type: "json" };
import vmathDoc from "../fixtures/vmath_doc.json" with { type: "json" };
import windowDoc from "../fixtures/window_doc.json" with { type: "json" };
import { targetBindingOptions } from "../scripts/binding-pin";
import { ENGINE_PINNED_TABLES } from "../scripts/engine-pinned-tables";
import {
  EDITOR_MODULE_MANIFEST,
  EDITOR_VM_MODULE_MANIFEST,
  generateModuleDeclaration,
  loadApiTargets,
  loadSrcAugmentations,
  MODULE_MANIFEST,
  VERSIONED_MODULE_MANIFEST,
} from "../scripts/regen";
import structSlots from "../test/fixtures/defold-1.13.2-struct-slots.json" with { type: "json" };
import urlParameterTable from "../url-parameters.json" with { type: "json" };
import {
  type ApiConstant,
  type ApiFunction,
  type ApiModule,
  type ApiParameter,
  parseDefoldApiDoc,
} from "./api-doc";
import { DEFOLD_TYPE_MAP } from "./core-types";
import { htmlToCodeText } from "./doc-comment";
import {
  ARBITRARY_TABLE_SLOTS,
  applyFieldAdditions,
  applyFieldOptionalityCorrections,
  applyListFieldCorrections,
  applyNestedFieldCurations,
  applyRequiredFieldCorrections,
  buildTableDocResolver,
  CALLBACK_SIGNATURE_CURATIONS,
  CONSTANT_UNION_ALIASES,
  type ConstantUnionAlias,
  type ConstantUnionNamedRow,
  type ConstantUnionSubsetRow,
  collectHandleMethodGroups,
  constantUnionAlias,
  constantUnionSpelling,
  correctedParamTypeTokens,
  declaredTypePaths,
  defaultMapType,
  type EmitOptions,
  ENGINE_CAVEAT_NOTES,
  emitDeclarations,
  emitSymbolSignatures,
  HOMOGENEOUS_ARRAY_SLOTS,
  handleInterfaceName,
  inlineTableType,
  isKnownDefoldTypeToken,
  MAPPING_TABLE_SLOTS,
  mapTypeWithVocabulary,
  memberCorrectionKey,
  NESTED_FIELD_CURATIONS,
  OPTIONAL_SLOT_CORRECTIONS,
  OVERLOAD_COVERED_SKIPS,
  PARAM_TYPE_CORRECTIONS,
  PROPERTIES_INTERFACE,
  parseTableFields,
  recoverCallbackSignature,
  routeTypeDeclarations,
  SLOT_LEVEL_LIST_PROSE,
  TABLE_FIELD_TYPE_OVERRIDES,
  TABLE_SLOT_CURATIONS,
  TABLE_SLOT_FIELD_ADDITIONS,
  type TableField,
  UNDOCUMENTED_CONSTANTS,
  VARIABLE_TYPE_OVERRIDES,
} from "./emit-dts";
import { pinEvidenceKey } from "./engine-pin";
import { engineTypeName } from "./engine-type-name";
import { hashExampleSource } from "./example-store";
import { parseLibraryIndexSlotClassifications } from "./index-slot-classifications";
import { splitTopLevel } from "./luals-type-expr";
import type { UrlParameterTable } from "./url-parameters";

// What a vendored target whose engine source shows every binding and engine pin
// supplies: each pinned correction's ledger line, so the correction applies.
const EVERY_PIN_HOLDS = {
  bindingEvidence: new Set(
    ENGINE_PINNED_TABLES.flatMap(({ name, entries }) =>
      [...entries]
        .filter(([, entry]) => entry.binding !== undefined || entry.engine !== undefined)
        .map(([key]) => pinEvidenceKey(name, key)),
    ),
  ),
};
const PINNED = EVERY_PIN_HOLDS.bindingEvidence;

function requireFunction(module: ApiModule, name: string): ApiFunction {
  const fn = module.functions.find((candidate) => candidate.name === name);
  if (!fn) throw new Error(`missing function ${name}`);
  return fn;
}

const GENERATED_DIR = resolve(import.meta.dir, "..", "generated");

interface PropertyMember {
  readonly file: string;
  readonly name: string;
  readonly type: string;
  readonly node: ts.TypeNode;
}

function propertyMembersFromSource(text: string, file: string): PropertyMember[] {
  const out: PropertyMember[] = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === "Properties") {
      for (const member of node.members) {
        if (!ts.isPropertySignature(member) || member.type === undefined) continue;
        out.push({
          file,
          name: member.name.getText(source),
          type: member.type.getText(source),
          node: member.type,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

// A slot is semantically `unknown` when TypeScript reduces it to `unknown` —
// the bare keyword, or a union with an `unknown` arm (`number | unknown`), which
// `unionFromTokens` can render because it has no absorption rule. Recursing only
// through unions and parentheses is what keeps a nested `unknown` in scope of
// its own constructor — `Record<string | number, unknown>`,
// `(...args: unknown[]) => unknown` — out of the finding set with no allowlist.
function isTopLevelUnknown(node: ts.TypeNode): boolean {
  if (ts.isParenthesizedTypeNode(node)) return isTopLevelUnknown(node.type);
  if (node.kind === ts.SyntaxKind.UnknownKeyword) return true;
  if (ts.isUnionTypeNode(node)) return node.types.some(isTopLevelUnknown);
  return false;
}

// Reads the shipped `.d.ts` artifacts rather than re-running the emitter: the
// catalogs consumers compile against are the surface an unmapped ref-doc token
// actually reaches, and a token that fell through the fallback shows up there
// as `unknown` whatever the emitter believed at the time.
function generatedPropertyMembers(dir = GENERATED_DIR): PropertyMember[] {
  const out: PropertyMember[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...generatedPropertyMembers(path));
      continue;
    }
    if (!entry.name.endsWith(".d.ts")) continue;
    out.push(...propertyMembersFromSource(readFileSync(path, "utf8"), entry.name));
  }
  return out;
}

// Every pre-emit diagnostic of `consumer` compiled against `declaration`, as
// `<file>: <message>`.
function compileWithDeclaration(declaration: string, consumer: string): string[] {
  const files = new Map([
    ["/decl.d.ts", declaration],
    ["/use.ts", consumer],
  ]);
  const options: ts.CompilerOptions = { strict: true, noEmit: true, lib: ["lib.es2022.d.ts"] };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  host.fileExists = (file) => files.has(file) || ts.sys.fileExists(file);
  host.readFile = (file) => files.get(file) ?? readFile(file);
  host.getSourceFile = (file, target) => {
    const text = files.get(file) ?? ts.sys.readFile(file);
    return text === undefined ? undefined : ts.createSourceFile(file, text, target);
  };
  const program = ts.createProgram([...files.keys()], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => `${d.file?.fileName}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
}

describe("emitDeclarations", () => {
  test("module metadata emits namespace JSDoc before the declaration", () => {
    const module = parseDefoldApiDoc(bufferDoc);
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "declare namespace buffer {");
    expect(block.startsWith("/**")).toBe(true);
    expect(block).toContain(" * Functions for manipulating buffers and streams");
    expect(block).not.toContain("(synthesized)");
  });

  test("undocumented module emits a synthesized namespace JSDoc marker", () => {
    const empty: ApiModule = {
      namespace: "foo",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(empty);
    const block = jsdocBefore(out, "declare namespace foo {");
    expect(block).toBe("/**\n * (synthesized)\n * Defold `foo` API namespace.\n */");
  });

  test("empty module emits synthesized namespace docs with a trailing newline", () => {
    const empty: ApiModule = {
      namespace: "foo",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(empty)).toBe(
      "/**\n" +
        " * (synthesized)\n" +
        " * Defold `foo` API namespace.\n" +
        " */\n" +
        "declare namespace foo {\n" +
        "}\n",
    );
  });

  test("vmath emit contains the namespace header and key signatures", () => {
    const module = parseDefoldApiDoc(vmathDoc);
    const out = emitDeclarations(module);
    expect(out).toContain("declare namespace vmath {");
    expect(out).toContain("function vector3(): Vector3;");
    expect(out).toContain("function vector3(x: number, y: number, z: number): Vector3;");
    // vmath.dot accepts vector3 or vector4 — union types are the natural emission.
    expect(out).toContain("function dot(v1: Vector3 | Vector4, v2: Vector3 | Vector4): number;");
  });

  test("multi-type parameter emits a TypeScript union", () => {
    const module: ApiModule = {
      namespace: "thing",
      brief: "",
      description: "",
      functions: [
        {
          name: "thing.takes",
          brief: "",
          description: "",
          parameters: [{ name: "v", doc: "", types: ["number", "vector3"], isOptional: false }],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("function takes(v: number | Vector3): void;");
  });

  test("a LuaLS string-keyed table param accepts an object literal while the same return stays LuaTable", () => {
    const module: ApiModule = {
      namespace: "thing",
      brief: "",
      description: "",
      functions: [
        {
          name: "thing.set_constants",
          brief: "",
          description: "",
          parameters: [
            {
              name: "constants",
              doc: "",
              types: ["table<string|hash, number>"],
              isOptional: false,
            },
            { name: "keyed", doc: "", types: ["table<hash, number>"], isOptional: false },
          ],
          returnValues: [
            { name: "", doc: "", types: ["table<string|hash, number>"], isOptional: false },
          ],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      "function set_constants(constants: LuaMap<string | Hash, number> | Record<string, number>, keyed: LuaMap<Hash, number>): LuaTable<string | Hash, number>;",
    );
  });

  test("unknown Defold type token falls through to unknown without throwing", () => {
    const module: ApiModule = {
      namespace: "thing",
      brief: "",
      description: "",
      functions: [
        {
          name: "thing.weird",
          brief: "",
          description: "",
          parameters: [{ name: "x", doc: "", types: ["frobnicator"], isOptional: false }],
          returnValues: [{ name: "", doc: "", types: ["frobnicator"], isOptional: false }],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("function weird(x: unknown): unknown;");
  });

  test("an opaque engine-handle token emits a branded Opaque type", () => {
    const module: ApiModule = {
      namespace: "gui",
      brief: "",
      description: "",
      functions: [
        {
          name: "gui.get_parent",
          brief: "",
          description: "",
          parameters: [{ name: "node", doc: "", types: ["node"], isOptional: false }],
          returnValues: [{ name: "", doc: "", types: ["node"], isOptional: false }],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain('function get_parent(node: Opaque<"node">): Opaque<"node">;');
  });

  test("a return-type override supplies the return despite empty doc returnvalues", () => {
    const module: ApiModule = {
      namespace: "tilemap",
      brief: "",
      description: "",
      functions: [
        {
          name: "tilemap.set_tile",
          brief: "",
          description: "",
          parameters: [
            { name: "url", doc: "", types: ["string"], isOptional: false },
            { name: "layer", doc: "", types: ["string"], isOptional: false },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module, EVERY_PIN_HOLDS);
    expect(out).toContain("function set_tile(url: string, layer: string): boolean;");
    expect(out).not.toContain("function set_tile(url: string, layer: string): void;");
  });

  test("an empty-returnvalues function not in the override map still emits void", () => {
    const module: ApiModule = {
      namespace: "gui",
      brief: "",
      description: "",
      functions: [
        {
          name: "gui.set",
          brief: "",
          description: "",
          parameters: [
            { name: "node", doc: "", types: ["node"], isOptional: false },
            { name: "property", doc: "", types: ["string"], isOptional: false },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain('function set(node: Opaque<"node">, property: string): void;');
  });

  test("types.is_* emit as user-defined type guards over core-types", () => {
    const module = parseDefoldApiDoc(typesDoc);
    const out = emitDeclarations(module);
    expect(out).toContain("function is_vector3(var_: unknown): var_ is Vector3;");
    expect(out).toContain("function is_hash(var_: unknown): var_ is Hash;");
    expect(out).toContain("function is_quat(var_: unknown): var_ is Quaternion;");
    expect(out).not.toContain(": boolean;");
  });

  test("a single-arg boolean function not in TYPE_PREDICATES still emits boolean", () => {
    const module: ApiModule = {
      namespace: "types",
      brief: "",
      description: "",
      functions: [
        {
          name: "types.is_frob",
          brief: "",
          description: "",
          parameters: [{ name: "var_", doc: "", types: [], isOptional: false }],
          returnValues: [{ name: "", doc: "", types: ["boolean"], isOptional: false }],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("function is_frob(var_: unknown): boolean;");
  });

  test("a callback-signature token emits an arity-preserving typed function", () => {
    const module: ApiModule = {
      namespace: "timer",
      brief: "",
      description: "",
      functions: [
        {
          name: "timer.delay",
          brief: "",
          description: "",
          parameters: [
            {
              name: "callback",
              doc: "",
              types: ["function(self, handle, time_elapsed)"],
              isOptional: false,
            },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      "function delay(callback: (self: unknown, handle: unknown, time_elapsed: unknown) => void): void;",
    );
  });

  describe("a function(...) callback types the parameters its doc lists", () => {
    const listed = (entries: readonly (readonly [string, string])[], after = ""): string =>
      `callback function\n<dl>\n${entries
        .map(
          ([name, type]) =>
            `<dt><code>${name}</code></dt>\n<dd><span class="type">${type}</span> The ${name}</dd>`,
        )
        .join("\n")}\n</dl>${after}`;
    const callbackModule = (
      fqn: string,
      slot: string,
      token: string,
      doc: string,
      constants: readonly string[] = [],
    ): ApiModule => ({
      namespace: fqn.slice(0, fqn.lastIndexOf(".")),
      brief: "",
      description: "",
      functions: [
        {
          name: fqn,
          brief: "",
          description: "",
          parameters: [{ name: slot, doc, types: [token], isOptional: false }],
          returnValues: [],
        },
      ],
      variables: [],
      constants: constants.map((name) => ({ name, brief: "", description: "" })),
      properties: [],
      typedefs: [],
    });
    const timerToken = "function(self, handle, time_elapsed)";

    test("each listed parameter takes its doc type, and self stays unknown", () => {
      const doc = listed([
        ["self", "object"],
        ["handle", "number"],
        ["time_elapsed", "number"],
      ]);
      expect(
        emitDeclarations(callbackModule("timer.delay", "callback", timerToken, doc)),
      ).toContain(
        "function delay(callback: (self: unknown, handle: number, time_elapsed: number) => void): void;",
      );
    });

    test("a parameter the list does not name stays unknown", () => {
      const doc = listed([["handle", "number"]]);
      expect(
        emitDeclarations(callbackModule("timer.delay", "callback", timerToken, doc)),
      ).toContain(
        "function delay(callback: (self: unknown, handle: number, time_elapsed: unknown) => void): void;",
      );
    });

    test("a doc with no list keeps every parameter unknown", () => {
      const doc = "timer callback function";
      expect(
        emitDeclarations(callbackModule("timer.delay", "callback", timerToken, doc)),
      ).toContain(
        "function delay(callback: (self: unknown, handle: unknown, time_elapsed: unknown) => void): void;",
      );
    });

    test("a listed name the token lacks adds nothing, and the list types by name", () => {
      const doc = listed([
        ["time_elapsed", "number"],
        ["extra", "string"],
        ["handle", "hash"],
      ]);
      expect(
        emitDeclarations(callbackModule("timer.delay", "callback", timerToken, doc)),
      ).toContain(
        "function delay(callback: (self: unknown, handle: Hash, time_elapsed: number) => void): void;",
      );
    });

    test("a CALLBACK_SIGNATURE_CURATIONS untyped form still wins over the list", () => {
      const doc = listed([
        ["self", "object"],
        ["event", "constant"],
        ["data", "table"],
      ]);
      const out = emitDeclarations(
        callbackModule("window.set_listener", "callback", "function(self, event, data)", doc),
      );
      expect(out).toContain(
        `function set_listener(callback: ${CALLBACK_SIGNATURE_CURATIONS.get("window.set_listener:param:callback")?.untyped}): void;`,
      );
    });

    test("a binding-pinned override retypes a listed parameter only where its pin holds", () => {
      const doc = listed([
        ["self", "object"],
        ["node", "hash"],
        ["emitter", "hash"],
      ]);
      const module = callbackModule(
        "gui.play_particlefx",
        "emitter_state_function",
        "function(self, node, emitter)",
        doc,
      );
      const key = "gui.play_particlefx:param:emitter_state_function:node";
      const override = TABLE_FIELD_TYPE_OVERRIDES.get(key);
      expect(override?.binding).toBeDefined();
      const evidence = new Set([pinEvidenceKey("TABLE_FIELD_TYPE_OVERRIDES", key)]);
      expect(emitDeclarations(module, { bindingEvidence: evidence })).toContain(
        `(self: unknown, node: ${override?.ts}, emitter: Hash) => void`,
      );
      expect(emitDeclarations(module)).toContain(
        "(self: unknown, node: unknown, emitter: Hash) => void",
      );
    });

    test("a constant parameter expands to the constants its slot doc names", () => {
      const doc = listed(
        [
          ["self", "object"],
          ["state", "constant"],
        ],
        "\n<ul>\n<li><code>particlefx.EMITTER_STATE_SLEEPING</code></li>\n<li><code>particlefx.EMITTER_STATE_PRESPAWN</code></li>\n</ul>",
      );
      const module = callbackModule(
        "gui.play_particlefx",
        "emitter_state_function",
        "function(self, state)",
        doc,
      );
      const knownConstantFqns = new Set([
        "particlefx.EMITTER_STATE_SLEEPING",
        "particlefx.EMITTER_STATE_PRESPAWN",
      ]);
      expect(emitDeclarations(module, { knownConstantFqns })).toContain(
        '(self: unknown, state: number & { readonly __brand: "particlefx.EMITTER_STATE_SLEEPING" } | number & { readonly __brand: "particlefx.EMITTER_STATE_PRESPAWN" }) => void',
      );
    });
  });

  test("window.set_listener's callback is curated with a typed event union and record data", () => {
    const module: ApiModule = {
      namespace: "window",
      brief: "",
      description: "",
      functions: [
        {
          name: "window.set_listener",
          brief: "",
          description: "",
          parameters: [
            {
              name: "callback",
              doc: "",
              types: ["function(self, event, data)"],
              isOptional: false,
            },
          ],
          returnValues: [],
        },
        {
          name: "window.other",
          brief: "",
          description: "",
          parameters: [
            {
              name: "callback",
              doc: "",
              types: ["function(self, event, data)"],
              isOptional: false,
            },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a TS template literal type in emitted text
      "function set_listener(callback: (self: unknown, event: (typeof window)[Extract<keyof typeof window, `WINDOW_EVENT_${string}`>], data: Record<string | number, unknown>) => void): void;",
    );
    // A non-keyed callback param still widens to the recoverCallbackSignature form.
    expect(out).toContain(
      "function other(callback: (self: unknown, event: unknown, data: unknown) => void): void;",
    );
  });

  test("an out-of-scope token still emits unknown — the callback scope boundary holds", () => {
    const module: ApiModule = {
      namespace: "socket",
      brief: "",
      description: "",
      functions: [
        {
          name: "socket.select",
          brief: "",
          description: "",
          parameters: [{ name: "x", doc: "", types: ["any"], isOptional: false }],
          returnValues: [
            { name: "", doc: "", types: ["graphics.BUFFER_TYPE_COLOR"], isOptional: false },
          ],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("function select(x: unknown): unknown;");
  });

  test("variables emit as const declarations inside the namespace", () => {
    const module: ApiModule = {
      namespace: "thing",
      brief: "",
      description: "",
      functions: [],
      variables: [{ name: "thing.PI", brief: "", description: "", types: ["number"] }],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("const PI: number;");
  });

  test("a CONSTANT emits a branded const sorted with the other members", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [{ name: "ns.FOO", brief: "", description: "" }],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      'const FOO: number & { readonly __brand: "ns.FOO" };',
    );
  });

  test("a constant the engine registers as a string brands a string", () => {
    const module: ApiModule = {
      namespace: "gui",
      brief: "",
      description: "",
      functions: [
        {
          name: "gui.get",
          brief: "",
          description: "",
          parameters: [
            {
              name: "property",
              doc: "",
              types: ["gui.PROP_POSITION", "gui.PROP_SCALE"],
              isOptional: false,
            },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [
        { name: "gui.PROP_POSITION", brief: "", description: "" },
        { name: "gui.PIVOT_N", brief: "", description: "" },
      ],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain(
      'const PROP_POSITION: string & { readonly __brand: "gui.PROP_POSITION" };',
    );
    expect(out).toContain('const PIVOT_N: number & { readonly __brand: "gui.PIVOT_N" };');
  });

  test("a property upstream marks READ ONLY emits a readonly member", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [
        {
          name: "frames",
          types: ["number"],
          brief: "",
          description: '<span class="mark">READ ONLY</span> The frame count.',
        },
        { name: "rate", types: ["number"], brief: "", description: "The playback rate." },
      ],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("readonly frames: number;");
    expect(out).toMatch(/\n\s+rate: number;/);
  });

  test("a property the engine refuses to write emits readonly without upstream's mark", () => {
    const out = emitDeclarations(parseDefoldApiDoc(model114Doc));
    expect(out).toContain("readonly animation: Hash;");
    expect(out).toMatch(/\n\s+cursor: number;/);
  });

  test("a read-only correction throws once upstream marks the property READ ONLY", () => {
    const module = parseDefoldApiDoc(model114Doc);
    const marked: ApiModule = {
      ...module,
      properties: module.properties.map((p) =>
        p.name === "animation"
          ? { ...p, description: `<span class="mark">READ ONLY</span> ${p.description}` }
          : p,
      ),
    };
    expect(() => emitDeclarations(marked)).toThrow("model.animation");
  });

  test("a param whose types are in-module constant FQNs emits a union of brand types", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.play",
          brief: "",
          description: "",
          parameters: [{ name: "mode", doc: "", types: ["ns.FOO", "ns.BAR"], isOptional: false }],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [
        { name: "ns.FOO", brief: "", description: "" },
        { name: "ns.BAR", brief: "", description: "" },
      ],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      'function play(mode: number & { readonly __brand: "ns.FOO" } | number & { readonly __brand: "ns.BAR" }): void;',
    );
  });

  test("a foreign constant FQN in knownConstantFqns brands the param; one absent still widens", () => {
    const module: ApiModule = {
      namespace: "render",
      brief: "",
      description: "",
      functions: [
        {
          name: "render.use",
          brief: "",
          description: "",
          parameters: [
            {
              name: "known",
              doc: "",
              types: ["graphics.BUFFER_TYPE_COLOR0_BIT"],
              isOptional: false,
            },
            { name: "missing", doc: "", types: ["graphics.NOT_A_REAL_ONE"], isOptional: false },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module, {
      knownConstantFqns: new Set(["graphics.BUFFER_TYPE_COLOR0_BIT"]),
    });
    expect(out).toContain(
      'function use(known: number & { readonly __brand: "graphics.BUFFER_TYPE_COLOR0_BIT" }, missing: unknown): void;',
    );
  });

  test("a param token naming a constant not defined in the module stays unknown", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.play",
          brief: "",
          description: "",
          parameters: [{ name: "mode", doc: "", types: ["other.MISSING"], isOptional: false }],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("function play(mode: unknown): void;");
  });

  test("a trailing isOptional param (no nil token) emits name?: T", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.fn",
          brief: "",
          description: "",
          parameters: [
            { name: "a", doc: "", types: ["number"], isOptional: false },
            { name: "b", doc: "", types: ["number"], isOptional: true },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("function fn(a: number, b?: number): void;");
  });

  test("a param with a nil token stays optional and nil is stripped from the union", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.fn",
          brief: "",
          description: "",
          parameters: [{ name: "a", doc: "", types: ["number", "nil"], isOptional: false }],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("function fn(a?: number): void;");
  });

  test("a doc-optional param followed by a required param emits | undefined", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.fn",
          brief: "",
          description: "",
          parameters: [
            { name: "a", doc: "", types: ["number"], isOptional: true },
            { name: "b", doc: "", types: ["string"], isOptional: false },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      "function fn(a: number | undefined, b: string): void;",
    );
  });

  describe("a slot OPTIONAL_SLOT_CORRECTIONS names", () => {
    // Driven off the production table rather than a restated key, so an entry
    // that is renamed or dropped moves these cases with it.
    const correctedKey = [...OPTIONAL_SLOT_CORRECTIONS.keys()][0];
    if (correctedKey === undefined) throw new Error("OPTIONAL_SLOT_CORRECTIONS is empty");
    const [elementName, slotKind, slotName] = correctedKey.split(":");
    if (elementName === undefined || slotName === undefined || slotKind !== "param") {
      throw new Error(`OPTIONAL_SLOT_CORRECTIONS: malformed key ${correctedKey}`);
    }
    const namespace = elementName.slice(0, elementName.lastIndexOf("."));
    const localName = elementName.slice(elementName.lastIndexOf(".") + 1);

    const moduleWith = (parameters: ApiParameter[]): ApiModule => ({
      namespace,
      brief: "",
      description: "",
      functions: [{ name: elementName, brief: "", description: "", parameters, returnValues: [] }],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    });

    const required = (name: string): ApiParameter => ({
      name,
      doc: "",
      types: ["number"],
      isOptional: false,
    });

    test("emits ? when it is trailing", () => {
      const out = emitDeclarations(moduleWith([required("lead"), required(slotName)]));
      expect(out).toContain(`function ${localName}(lead: number, ${slotName}?: number): void;`);
    });

    test("emits | undefined when a required slot follows it", () => {
      // The interior projection lives in `emitParameter`, not in
      // `trailingOptionalCutoff`. A correction wired to only the trailing
      // cutoff would leave this arm consulting the undecorated ref-doc flag.
      const out = emitDeclarations(moduleWith([required(slotName), required("tail")]));
      expect(out).toContain(
        `function ${localName}(${slotName}: number | undefined, tail: number): void;`,
      );
    });

    test("leaves a slot the table does not name required", () => {
      const out = emitDeclarations(moduleWith([required(`not_${slotName}`), required("tail")]));
      expect(out).toContain(`function ${localName}(not_${slotName}: number, tail: number): void;`);
    });

    test("does not promote the same slot name on another element", () => {
      const out = emitDeclarations({
        namespace,
        brief: "",
        description: "",
        functions: [
          {
            name: `${namespace}.not_${localName}`,
            brief: "",
            description: "",
            parameters: [required("lead"), required(slotName)],
            returnValues: [],
          },
        ],
        variables: [],
        constants: [],
        properties: [],
        typedefs: [],
      });
      expect(out).toContain(`function not_${localName}(lead: number, ${slotName}: number): void;`);
    });
  });

  describe("a slot PARAM_TYPE_CORRECTIONS names", () => {
    // Driven off the production table, like the optional-slot cases above, and
    // fed the entry's own upstream tokens so the fixture is the contradicted slot.
    // A nil token would make the fixture optional, so the first widening without
    // one stands for the table.
    const [correctedKey, correction] =
      [...PARAM_TYPE_CORRECTIONS.entries()].find(
        ([, entry]) => entry.adds !== undefined && !entry.upstream.includes("nil"),
      ) ?? [];
    if (correctedKey === undefined || correction?.adds === undefined) {
      throw new Error("PARAM_TYPE_CORRECTIONS has no nil-free widening");
    }
    const adds = correction.adds;
    const [elementName, slotKind, slotName] = correctedKey.split(":");
    if (elementName === undefined || slotName === undefined || slotKind !== "param") {
      throw new Error(`PARAM_TYPE_CORRECTIONS: malformed key ${correctedKey}`);
    }
    const namespace = elementName.slice(0, elementName.lastIndexOf("."));
    const localName = elementName.slice(elementName.lastIndexOf(".") + 1);

    const moduleWith = (name: string, parameters: ApiParameter[]): ApiModule => ({
      namespace,
      brief: "",
      description: "",
      functions: [{ name, brief: "", description: "", parameters, returnValues: [] }],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    });

    const slot = (isOptional: boolean): ApiParameter => ({
      name: slotName,
      doc: "",
      types: [...correction.upstream],
      isOptional,
    });
    const lead: ApiParameter = { name: "lead", doc: "", types: ["number"], isOptional: false };

    // The same slot on an element the table does not name: what the upstream
    // tokens map to without the entry.
    const mapped = new RegExp(`function not_${localName}\\(${slotName}: (.+)\\): void;`).exec(
      emitDeclarations(moduleWith(`${namespace}.not_${localName}`, [slot(false)])),
    )?.[1];

    test("leaves the same slot name on another element on its mapped type", () => {
      expect(mapped).toBeDefined();
      expect(mapped).not.toContain(adds);
    });

    test("appends the entry's members and keeps a trailing optional ?", () => {
      const out = emitDeclarations(moduleWith(elementName, [lead, slot(true)]), EVERY_PIN_HOLDS);
      expect(out).toContain(
        `function ${localName}(lead: number, ${slotName}?: ${mapped} | ${adds}): void;`,
      );
    });

    test("appends the entry's members and keeps a required slot required", () => {
      const out = emitDeclarations(moduleWith(elementName, [slot(false), lead]), EVERY_PIN_HOLDS);
      expect(out).toContain(
        `function ${localName}(${slotName}: ${mapped} | ${adds}, lead: number): void;`,
      );
    });
  });

  describe("a PARAM_TYPE_CORRECTIONS entry that removes members", () => {
    const [correctedKey, correction] =
      [...PARAM_TYPE_CORRECTIONS.entries()].find(
        ([, entry]) => entry.removes !== undefined && entry.adds === undefined,
      ) ?? [];
    if (correctedKey === undefined || correction?.removes === undefined) {
      throw new Error("PARAM_TYPE_CORRECTIONS removes nothing");
    }
    const removes = correction.removes;
    const [elementName, , slotName] = correctedKey.split(":");
    if (elementName === undefined || slotName === undefined) {
      throw new Error(`PARAM_TYPE_CORRECTIONS: malformed key ${correctedKey}`);
    }
    const namespace = elementName.slice(0, elementName.lastIndexOf("."));
    const localName = elementName.slice(elementName.lastIndexOf(".") + 1);
    const emitted = (name: string) =>
      emitDeclarations(
        {
          namespace,
          brief: "",
          description: "",
          functions: [
            {
              name,
              brief: "",
              description: "",
              parameters: [
                { name: slotName, doc: "", types: [...correction.upstream], isOptional: false },
              ],
              returnValues: [],
            },
          ],
          variables: [],
          constants: [],
          properties: [],
          typedefs: [],
        },
        EVERY_PIN_HOLDS,
      );
    const slotType = (out: string, local: string) =>
      new RegExp(`function ${local}\\(${slotName}: (.+)\\): void;`).exec(out)?.[1] ?? "";

    test("drops exactly the named members and keeps the rest", () => {
      const before = slotType(emitted(`${namespace}.not_${localName}`), `not_${localName}`)
        .split(" | ")
        .filter((member) => !removes.includes(member));
      expect(slotType(emitted(elementName), localName).split(" | ")).toEqual(before);
      for (const member of removes) {
        expect(slotType(emitted(`${namespace}.not_${localName}`), `not_${localName}`)).toContain(
          member,
        );
      }
    });
  });

  test("consecutive trailing optionals all emit ?", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.fn",
          brief: "",
          description: "",
          parameters: [
            { name: "a", doc: "", types: ["number"], isOptional: false },
            { name: "b", doc: "", types: ["number"], isOptional: true },
            { name: "c", doc: "", types: ["number"], isOptional: true },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      "function fn(a: number, b?: number, c?: number): void;",
    );
  });

  test("a two-return function recovers as a LuaMultiReturn 2-tuple with each slot mapped", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.pair",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            { name: "h", doc: "", types: ["hash"], isOptional: false },
            { name: "n", doc: "", types: ["number"], isOptional: false },
          ],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("function pair(): LuaMultiReturn<[Hash, number]>;");
  });

  test("a three-return function recovers as a three-element tuple in declaration order", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.triple",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            { name: "a", doc: "", types: ["number"], isOptional: false },
            { name: "b", doc: "", types: ["string"], isOptional: false },
            { name: "c", doc: "", types: ["boolean"], isOptional: false },
          ],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      "function triple(): LuaMultiReturn<[number, string, boolean]>;",
    );
  });

  test("a multi-return slot with no declared types emits unknown in that position", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.partial",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            { name: "a", doc: "", types: [], isOptional: false },
            { name: "b", doc: "", types: ["number"], isOptional: false },
          ],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      "function partial(): LuaMultiReturn<[unknown, number]>;",
    );
  });

  test("a single-return function is unchanged — no LuaMultiReturn wrapper and no TODO marker", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.one",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [{ name: "r", doc: "", types: ["number"], isOptional: false }],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("function one(): number;");
    expect(out).not.toContain("LuaMultiReturn");
    expect(out).not.toContain("TODO multi-return");
  });

  test("a module with PROPERTY elements emits a sorted interface properties block", () => {
    const module: ApiModule = {
      namespace: "label",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [
        { name: "size", types: ["vector3"], brief: "", description: "" },
        { name: "color", types: ["vector4"], brief: "", description: "" },
      ],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("  interface Properties {");
    expect(out).toContain("    color: Vector4;");
    expect(out).toContain("    size: Vector3;");
    expect(out.indexOf("color: Vector4")).toBeLessThan(out.indexOf("size: Vector3"));
  });

  test("a PROPERTY with multiple types emits a union member", () => {
    const module: ApiModule = {
      namespace: "thing",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [{ name: "scale", types: ["number", "vector3"], brief: "", description: "" }],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("    scale: number | Vector3;");
  });

  test("a module with no PROPERTY elements emits no interface properties block", () => {
    const module: ApiModule = {
      namespace: "thing",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).not.toContain("interface properties");
  });

  test("a non-identifier property name emits as a quoted key, not dropped", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [{ name: "some.dotted", types: ["number"], brief: "", description: "" }],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain('    "some.dotted": number;');
  });

  test("a TYPEDEF emits a per-namespace Opaque type alias, sorted by name", () => {
    const module: ApiModule = {
      namespace: "render",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [{ name: "render_target" }, { name: "constant_buffer" }],
    };
    const out = emitDeclarations(module);
    expect(out).toContain('  type RenderTarget = Opaque<"render_target">;');
    expect(out).toContain(`  type ConstantBuffer = ${DEFOLD_TYPE_MAP.constant_buffer};`);
    expect(out.indexOf("type ConstantBuffer")).toBeLessThan(out.indexOf("type RenderTarget"));
  });

  test("a module with no TYPEDEF elements emits no type alias lines", () => {
    const module: ApiModule = {
      namespace: "thing",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).not.toContain("type ");
  });

  test("a TYPEDEF whose name is not a valid TS identifier is not emitted", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [{ name: "bad.name" }],
    };
    const out = emitDeclarations(module);
    expect(out).not.toContain("type ");
    expect(out).not.toContain("bad.name");
  });

  test("a table return whose doc carries a <dl> field list emits an inline object type", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.get_info",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "info",
              doc: 'table with fields:\n<dl>\n<dt><code>a</code></dt>\n<dd><span class="type">string</span> the a field</dd>\n<dt><code>b</code></dt>\n<dd><span class="type">number</span> the b field</dd>\n</dl>',
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("function get_info(): { a: string; b: number };");
  });

  test("a recovered table param emits optional fields (input option-bag)", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.load",
          brief: "",
          description: "",
          parameters: [
            {
              name: "options",
              doc: 'an optional options table:\n<dl>\n<dt><code>premultiply_alpha</code></dt>\n<dd><span class="type">boolean</span> premultiply</dd>\n<dt><code>flip_vertically</code></dt>\n<dd><span class="type">boolean</span> flip</dd>\n</dl>',
              types: ["table"],
              isOptional: false,
            },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      "function load(options: { premultiply_alpha?: boolean; flip_vertically?: boolean }): void;",
    );
  });

  test("sys.get_sys_info options recover dash-list fields", () => {
    const module = parseDefoldApiDoc(sysDoc);
    expect(emitDeclarations(module)).toContain(
      "function get_sys_info(options?: { ignore_secure?: boolean }): { device_model: string; manufacturer: string; system_name: string; system_version: string; api_version: string; language: string; device_language: string; territory: string; gmt_offset: number; device_ident: string; user_agent: string };",
    );
  });

  test("sys.open_url recovers the code-dash target attribute", () => {
    const module = parseDefoldApiDoc(sysDoc);
    expect(emitDeclarations(module)).toContain(
      "function open_url(url: string, attributes?: { target?: string }): boolean;",
    );
  });

  test("a bare table slot with no <dl> still emits the opaque table type", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.opaque",
          brief: "",
          description: "",
          parameters: [
            { name: "t", doc: "an opaque key-value map", types: ["table"], isOptional: false },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("function opaque(t: PlainTable): void;");
  });

  test("a <dl> field typed table maps to Record (no recursion); a field typed int maps to number", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.desc",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "d",
              doc: 'table:\n<dl>\n<dt><code>nested</code></dt>\n<dd><span class="type">table</span> inner table</dd>\n<dt><code>count</code></dt>\n<dd><span class="type">int</span> a count</dd>\n</dl>',
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      "function desc(): { nested: Record<string | number, unknown>; count: number };",
    );
  });

  test("a recovered <ul> type-code table param emits optional fields", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.request",
          brief: "",
          description: "",
          parameters: [
            {
              name: "options",
              doc: 'request parameters:\n<ul>\n<li><span class="type">number</span> <code>timeout</code>: secs</li>\n<li><span class="type">string</span> <code>path</code>: where</li>\n</ul>',
              types: ["table"],
              isOptional: false,
            },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      "function request(options: { timeout?: number; path?: string }): void;",
    );
  });

  test("a <dl> header restating its own slot emits the <ul> keys flat", () => {
    const module = parseDefoldApiDoc(windowDoc);
    expect(emitDeclarations(module)).toContain(
      "function get_safe_area(): { x: number; y: number; width: number; height: number; inset_left: number; inset_top: number; inset_right: number; inset_bottom: number };",
    );
  });

  test("a single table return field whose <dl> header names a different key stays nested", () => {
    const module: ApiModule = {
      namespace: "window",
      brief: "",
      description: "",
      functions: [
        {
          name: "window.get_safe_area",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "area",
              doc: 'safe area data\n<dl>\n<dt><code>safe_area</code></dt>\n<dd><span class="type">table</span> table containing these keys:</dd>\n</dl>\n<ul>\n<li><span class="type">number</span> <code>x</code></li>\n<li><span class="type">number</span> <code>y</code></li>\n<li><span class="type">number</span> <code>inset_top</code></li>\n</ul>',
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module, EVERY_PIN_HOLDS)).toContain(
      "function get_safe_area(): { safe_area: { x: number; y: number; inset_top: number } };",
    );
  });

  test("get_render_target_info recovers its attachments level instead of flattening it", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const line =
      emitDeclarations(module, EVERY_PIN_HOLDS)
        .split("\n")
        .find((l) => l.includes("function get_render_target_info(")) ?? "";
    expect(line).toContain(
      "): { handle: number; attachments: { handle: number; width: number; height: number; depth: number; mipmaps: number; type: number; buffer_type: number; texture?: Hash }[] };",
    );
    const top = line.slice(line.indexOf("): {"));
    const attachmentsAt = top.indexOf("attachments:");
    for (const field of ["width:", "height:", "depth:", "mipmaps:", "buffer_type:", "texture"]) {
      expect(top.indexOf(field)).toBeGreaterThan(attachmentsAt);
    }
  });

  test("a flattened multi-table option bag emits nested inline objects without duplicate top-level keys", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const out = emitDeclarations(module, EVERY_PIN_HOLDS);
    expect(out).toContain(
      "function create_atlas(path: string, table: { texture: string | Hash; animations: [{ id: string; width: number; height: number; playback?: go.Playback; fps?: number; flip_vertical?: boolean; flip_horizontal?: boolean } & ({ frames: [number, ...number[]] } | { frame_start: number; frame_end: number }), ...({ id: string; width: number; height: number; playback?: go.Playback; fps?: number; flip_vertical?: boolean; flip_horizontal?: boolean } & ({ frames: [number, ...number[]] } | { frame_start: number; frame_end: number }))[]]; geometries: [{ id?: string; width?: number; height?: number; pivot_x?: number; pivot_y?: number; rotated?: boolean; vertices: number[]; uvs: number[]; indices: number[] }, ...{ id?: string; width?: number; height?: number; pivot_x?: number; pivot_y?: number; rotated?: boolean; vertices: number[]; uvs: number[]; indices: number[] }[]]; vertices?: number[]; uvs?: number[]; indices?: number[] }): Hash;",
    );
    const createAtlasLine = out.split("\n").find((line) => line.includes("function create_atlas"));
    // Each non-empty list spells its element twice: the head and the rest.
    expect(createAtlasLine?.match(/ id\??:/g)).toHaveLength(4);
    expect(createAtlasLine?.match(/ width\??:/g)).toHaveLength(4);
    expect(createAtlasLine?.match(/ height\??:/g)).toHaveLength(4);
  });

  test("emits 'a list of' atlas table fields as arrays while geometries recovers a nested array", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const out = emitDeclarations(module, EVERY_PIN_HOLDS);
    const createLine = out.split("\n").find((l) => l.includes("function create_atlas")) ?? "";
    expect(createLine).toContain(
      "flip_horizontal?: boolean } & ({ frames: [number, ...number[]] } | { frame_start: number; frame_end: number }))[]]",
    );
    expect(createLine).toContain(
      "rotated?: boolean; vertices: number[]; uvs: number[]; indices: number[] }[]]",
    );
    const getLine = out.split("\n").find((l) => l.includes("function get_atlas(")) ?? "";
    expect(getLine).toContain("flip_horizontal: boolean }[]");
    expect(getLine).toContain(
      "geometries: { vertices: number[]; uvs: number[]; indices: number[] }[]",
    );
    expect(getLine).not.toContain("geometries: Record");
    const setLine = out.split("\n").find((l) => l.includes("function set_atlas(")) ?? "";
    expect(setLine).toContain(
      "flip_horizontal?: boolean } & ({ frames: [number, ...number[]] } | { frame_start: number; frame_end: number }))[]]",
    );
    expect(setLine).toContain(
      "geometries: [{ vertices: number[]; uvs: number[]; indices: number[] }, ...{ vertices: number[]; uvs: number[]; indices: number[] }[]]",
    );
    expect(setLine).not.toContain("geometries?: Record");
  });

  test("a reserved-name function emits an internal _name plus an export alias", () => {
    const module: ApiModule = {
      namespace: "go",
      brief: "",
      description: "",
      functions: [
        {
          name: "go.delete",
          brief: "",
          description: "",
          parameters: [{ name: "id", doc: "", types: ["string"], isOptional: true }],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("function _delete(id?: string): void;");
    expect(out).toContain("export { _delete as delete };");
    expect(out).not.toContain("function delete(");
  });

  test("a struct nested under a reserved-name function is reachable through its alias", () => {
    const module: ApiModule = {
      namespace: "editor",
      brief: "",
      description: "",
      functions: [
        {
          name: "editor.prefs.schema.enum",
          brief: "",
          description: "",
          parameters: [
            {
              name: "opts",
              doc: "",
              types: ["editor.prefs.schema.enum.options"],
              isOptional: false,
            },
          ],
          returnValues: [{ name: "value", doc: "", types: ["string"], isOptional: false }],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
      structs: [
        {
          name: "editor.prefs.schema.enum.options",
          brief: "",
          description: "",
          members: [{ name: "values", doc: "", type: "string[]", isOptional: false }],
        },
      ],
    };
    const consumer = [
      'const opts: editor.prefs.schema.enum.Options = { values: ["a"] };',
      "const value: string = editor.prefs.schema.enum(opts);",
      "void value;",
    ].join("\n");
    expect(compileWithDeclaration(emitDeclarations(module), consumer)).toEqual([]);
  });

  test("a reserved-word parameter name takes the trailing-underscore escape", () => {
    const module: ApiModule = {
      namespace: "thing",
      brief: "",
      description: "",
      functions: [
        {
          name: "thing.is_vector3",
          brief: "",
          description: "",
          parameters: [
            { name: "var", doc: "Variable to check type", types: ["any"], isOptional: false },
          ],
          returnValues: [{ name: "", doc: "", types: ["boolean"], isOptional: false }],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("function is_vector3(var_: unknown): boolean;");
    expect(out).not.toContain("var: unknown");
    // the @param tag uses the same emitted name so the hover doc still resolves
    expect(out).toContain("@param var_ - Variable to check type");
  });

  test("a reserved-name variable emits an internal _name plus an export alias", () => {
    const module: ApiModule = {
      namespace: "json",
      brief: "",
      description: "",
      functions: [],
      variables: [{ name: "json.null", brief: "", description: "", types: [] }],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("const _null: unknown;");
    expect(out).toContain("export { _null as null };");
    expect(out).not.toContain("const null:");
  });

  const reservedConstantModule: ApiModule = {
    namespace: "lib",
    brief: "",
    description: "",
    functions: [
      {
        name: "lib.decode",
        brief: "",
        description: "",
        parameters: [{ name: "bytes", doc: "", types: ["string"], isOptional: false }],
        returnValues: [{ name: "value", doc: "", types: ["any"], isOptional: false }],
      },
    ],
    variables: [],
    constants: [{ name: "lib.null", brief: "", description: "" }],
    properties: [],
    typedefs: [],
  };

  test("a reserved-name constant emits an internal _name plus an export alias, its siblings exported", () => {
    const out = emitDeclarations(reservedConstantModule);
    expect(out).toContain("const _null: ");
    expect(out).toContain("export { _null as null };");
    expect(out).toContain("export function decode(");
    expect(out).not.toContain("const null:");
    expect(out).not.toContain("export const _null");
  });

  test("a reserved-name constant in a nested namespace takes the same alias, its siblings exported", () => {
    const module: ApiModule = {
      namespace: "lib",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [
        { name: "lib.codes.default", brief: "", description: "" },
        { name: "lib.codes.OK", brief: "", description: "" },
      ],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    const start = out.indexOf("namespace codes {");
    expect(start).toBeGreaterThan(-1);
    const block = out.slice(start, out.indexOf("\n  }", start));
    expect(block).toContain("const _default: ");
    expect(block).toContain("export { _default as default };");
    expect(block).toContain("export const OK: ");
    expect(block).not.toContain("const default:");
  });

  test("a reserved-name constant signs as the internal name its declaration carries", () => {
    const entry = emitSymbolSignatures(reservedConstantModule).find(
      (signature) =>
        signature.identity.kind === "CONSTANT" && signature.identity.name === "lib.null",
    );
    expect(entry?.tsSignature.startsWith("const _null: ")).toBe(true);
    expect(emitDeclarations(reservedConstantModule)).toContain(entry?.tsSignature ?? "<missing>");
  });

  const numberFunction = (name: string): ApiFunction => ({
    name,
    brief: "",
    description: "",
    parameters: [],
    returnValues: [{ name: "value", doc: "", types: ["number"], isOptional: false }],
  });

  const topLevelCollisionModule: ApiModule = {
    namespace: "lib",
    brief: "",
    description: "",
    functions: [numberFunction("lib._null"), numberFunction("lib.decode")],
    variables: [],
    constants: [
      { name: "lib.null", brief: "", description: "" },
      { name: "lib.__null.OK", brief: "", description: "" },
    ],
    properties: [],
    typedefs: [],
  };

  const nestedCollisionModule: ApiModule = {
    namespace: "lib",
    brief: "",
    description: "",
    functions: [numberFunction("lib.codes._default")],
    variables: [],
    constants: [
      { name: "lib.codes.default", brief: "", description: "" },
      { name: "lib.codes.OK", brief: "", description: "" },
      { name: "lib.codes.__default.OK", brief: "", description: "" },
    ],
    properties: [],
    typedefs: [],
  };

  test("a reserved-name constant beside a function named _<name> and a segment named __<name> keeps all reachable", () => {
    const consumer = [
      "const sentinel: number = lib.null;",
      "const a: number = lib._null();",
      "const b: number = lib.decode();",
      "const n: number = lib.__null.OK;",
      "void sentinel, a, b, n;",
    ].join("\n");
    expect(compileWithDeclaration(emitDeclarations(topLevelCollisionModule), consumer)).toEqual([]);
  });

  test("a nested reserved-name constant beside a function named _<name> and a segment named __<name> keeps all reachable", () => {
    const consumer = [
      "const d: number = lib.codes.default;",
      "const f: number = lib.codes._default();",
      "const ok: number = lib.codes.OK;",
      "const n: number = lib.codes.__default.OK;",
      "void d, f, ok, n;",
    ].join("\n");
    expect(compileWithDeclaration(emitDeclarations(nestedCollisionModule), consumer)).toEqual([]);
  });

  test("a reserved-name member beside one named _<name> signs as the binding its declaration carries", () => {
    for (const [module, names] of [
      [topLevelCollisionModule, ["lib.null", "lib._null"]],
      [nestedCollisionModule, ["lib.codes.default", "lib.codes._default"]],
    ] as const) {
      const declaration = emitDeclarations(module);
      const entries = emitSymbolSignatures(module).filter((signature) =>
        (names as readonly string[]).includes(signature.identity.name),
      );
      expect(entries.map((entry) => entry.identity.name).sort()).toEqual([...names].sort());
      for (const entry of entries) expect(declaration).toContain(entry.tsSignature);
    }
  });

  test("a reserved segment holding only a struct is reachable through its alias", () => {
    const options = (name: string) => ({
      name,
      brief: "",
      description: "",
      members: [{ name: "values", doc: "", type: "string[]", isOptional: false }],
    });
    const module: ApiModule = {
      namespace: "lib",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [{ name: "lib.codes.OK", brief: "", description: "" }],
      properties: [],
      typedefs: [],
      structs: [options("lib.default.options"), options("lib.codes.default.options")],
    };
    const consumer = [
      'const top: lib.default.Options = { values: ["a"] };',
      'const nested: lib.codes.default.Options = { values: ["b"] };',
      "const ok: number = lib.codes.OK;",
      "void top, nested, ok;",
    ].join("\n");
    expect(compileWithDeclaration(emitDeclarations(module), consumer)).toEqual([]);
  });

  test("every type the signatures advertise is named by the declaration, and a type-only segment gains no enum alias", () => {
    const enumOf = (name: string, members: string[]) => ({
      name,
      brief: "",
      description: "",
      members,
    });
    const module: ApiModule = {
      namespace: "lib",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [
        { name: "lib.OK", brief: "", description: "" },
        { name: "lib.ui.RED", brief: "", description: "" },
      ],
      properties: [],
      typedefs: [],
      enums: [
        enumOf("lib.Status", ["lib.OK"]),
        enumOf("lib.ui.Color", ["lib.ui.RED"]),
        enumOf("lib.codes.State", ["lib.OK"]),
      ],
      structs: [
        {
          name: "lib.codes.options",
          brief: "",
          description: "",
          members: [{ name: "values", doc: "", type: "string[]", isOptional: false }],
        },
      ],
    };
    const declaration = emitDeclarations(module);
    const advertised = emitSymbolSignatures(module)
      .filter((signature) => signature.identity.kind === "TYPEDEF")
      .map((signature) => signature.identity.name);
    expect(advertised).toContain("Status");
    expect(advertised).toContain("ui.Color");
    const consumer = advertised.map((name, i) => `type Probe${i} = lib.${name};`).join("\n");
    expect(compileWithDeclaration(declaration, consumer)).toEqual([]);
    const absent = compileWithDeclaration(declaration, "type Absent = lib.codes.State;");
    expect(absent.some((d) => d.includes("has no exported member 'State'"))).toBe(true);
  });

  test("a non-reserved function and variable emit unchanged — no _ prefix, no export alias", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.run",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [],
        },
      ],
      variables: [{ name: "ns.PI", brief: "", description: "", types: ["number"] }],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("function run(): void;");
    expect(out).toContain("const PI: number;");
    expect(out).not.toContain("_run");
    expect(out).not.toContain("_PI");
    expect(out).not.toContain("export {");
  });

  test("emits physics.set_shape's cross-referenced data param as an inline object, not Record", () => {
    const module = parseDefoldApiDoc(physicsDoc);
    const out = emitDeclarations(module, EVERY_PIN_HOLDS);
    const line = out.split("\n").find((l) => l.includes("function set_shape(")) ?? "";
    expect(line).toContain("type: typeof physics.SHAPE_TYPE_SPHERE");
    expect(line).not.toContain("Record<");
  });

  test("emits physics.get_shape's variant return with one diameter and optional kind fields", () => {
    const module = parseDefoldApiDoc(physicsDoc);
    const out = emitDeclarations(module);
    const line = out.split("\n").find((l) => l.includes("function get_shape(")) ?? "";
    expect(line).toContain(
      "{ type: number; diameter?: number; dimensions?: Vector3; height?: number }",
    );
  });

  test("emits physics.set_shape's data param as one arm per shape kind", () => {
    const module = parseDefoldApiDoc(physicsDoc);
    const out = emitDeclarations(module, EVERY_PIN_HOLDS);
    const line = out.split("\n").find((l) => l.includes("function set_shape(")) ?? "";
    expect(line).toContain(
      "table: { type: typeof physics.SHAPE_TYPE_SPHERE; diameter: number } | { type: typeof physics.SHAPE_TYPE_BOX; dimensions: Vector3 } | { type: typeof physics.SHAPE_TYPE_CAPSULE; diameter: number; height: number }",
    );
  });

  test("vmath emit matches the committed snapshot", () => {
    const module = parseDefoldApiDoc(vmathDoc);
    const out = emitDeclarations(module);
    expect(out).toMatchSnapshot();
  });
});

function jsdocBefore(out: string, fnSignature: string): string {
  const lines = out.split("\n");
  const idx = lines.findIndex((line) => line.includes(fnSignature));
  if (idx === -1) throw new Error(`missing ${fnSignature}`);
  const block: string[] = [];
  for (let i = idx - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (line === undefined) break;
    block.unshift(line);
    if (line.trim().startsWith("/**")) break;
  }
  return block.join("\n");
}

describe("function JSDoc emission", () => {
  test("go.get_position emits a JSDoc block with its summary and @param id doc", () => {
    const module = parseDefoldApiDoc(goDoc);
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "function get_position(");
    expect(block.startsWith("  /**")).toBe(true);
    expect(block).toContain(" * The position is relative the parent");
    expect(block).toContain(
      " * @param id - optional id of the game object instance to get the position for, by default the instance of the calling script",
    );
  });

  test("a function whose fixture carries an example emits a fenced @example block", () => {
    const module = parseDefoldApiDoc(goDoc);
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "function get_position(");
    expect(block).toContain(" * @example");
    expect(block).toContain(" * ```lua");
    expect(block).toContain(" * local p = go.get_position()");
    expect(block).not.toContain("<span");
    expect(block).not.toContain("class=");
  });

  const exampleModule = (examples: string): ApiModule => ({
    namespace: "ns",
    brief: "",
    description: "",
    functions: [
      { name: "ns.demo", brief: "", description: "", parameters: [], returnValues: [], examples },
    ],
    variables: [],
    constants: [],
    properties: [],
    typedefs: [],
  });
  const block = (code: string) => `<div class="codehilite"><pre><code>${code}</code></pre></div>`;

  test("a two-example element holding only a whole-blob entry emits the Lua fallback", () => {
    const examples = `${block("ns.demo()")}Then:<br>${block("ns.demo(1)")}`;
    const translations = {
      "ns.demo": [{ sourceHash: hashExampleSource(htmlToCodeText(examples)), ts: "welded();" }],
    };
    const out = emitDeclarations(exampleModule(examples), { translations });
    const doc = jsdocBefore(out, "function demo(");
    expect(doc).not.toContain("welded();");
    expect(doc).not.toContain("```ts");
    expect(doc).toContain(" * ```lua");
  });

  test("a single-example element with a whole-blob entry emits that body with no prose line", () => {
    const examples = `Query a position:<br>${block("ns.demo()")}`;
    const translations = {
      "ns.demo": [{ sourceHash: hashExampleSource(htmlToCodeText(examples)), ts: "ns.demo();" }],
    };
    const out = emitDeclarations(exampleModule(examples), { translations });
    expect(jsdocBefore(out, "function demo(")).toContain(
      "   * @example\n   * ```ts\n   * ns.demo();\n   * ```",
    );
  });

  test("a function with a single documented return emits @returns with the rendered doc", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.measure",
          brief: "measure something",
          description: "",
          parameters: [],
          returnValues: [{ name: "size", doc: "the measured size", types: ["number"] }].map(
            (r) => ({
              ...r,
              isOptional: false,
            }),
          ),
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "function measure(");
    expect(block).toContain(" * @returns the measured size");
  });

  test("a reserved-name function emits its JSDoc on the internal _name declaration", () => {
    const module: ApiModule = {
      namespace: "go",
      brief: "",
      description: "",
      functions: [
        {
          name: "go.delete",
          brief: "",
          description: "deletes a game object instance",
          parameters: [
            { name: "id", doc: "the instance to delete", types: ["string"], isOptional: true },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "function _delete(");
    expect(block.startsWith("  /**")).toBe(true);
    expect(block).toContain(" * deletes a game object instance");
    expect(block).toContain(" * @param id - the instance to delete");
    expect(out).toContain("export { _delete as delete };");
  });

  test("an undocumented function emits no member comment beyond namespace docs", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [{ name: "ns.run", brief: "", description: "", parameters: [], returnValues: [] }],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toBe(
      "/**\n" +
        " * (synthesized)\n" +
        " * Defold `ns` API namespace.\n" +
        " */\n" +
        "declare namespace ns {\n" +
        "  function run(): void;\n" +
        "}\n",
    );
  });

  test("HTML in a description is rendered — no raw <code>/<a> tags survive", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: 'Uses <code>go.set</code> and <a href="/ref/go">go</a> to apply.',
      functions: [
        {
          name: "ns.apply",
          brief: "",
          description: 'Uses <code>go.set</code> and <a href="/ref/go">go</a> to apply.',
          parameters: [],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "function apply(");
    expect(block).toContain(" * Uses `go.set` and go to apply.");
    expect(out).not.toContain("<code>");
    expect(out).not.toContain("<a ");
  });
});

describe("constant, variable, and property JSDoc emission", () => {
  test("a documented constant emits a summary JSDoc block before its const line", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [
        { name: "ns.FOO", brief: "the foo flag", description: "Enables the foo behaviour." },
      ],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "const FOO:");
    expect(block.startsWith("  /**")).toBe(true);
    expect(block).toContain(" * Enables the foo behaviour.");
  });

  test("a documented variable emits its summary block", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "pi",
      description: "",
      functions: [],
      variables: [
        { name: "ns.PI", brief: "pi", description: "The ratio of a circle's circumference." },
      ].map((v) => ({ ...v, types: ["number"] })),
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "const PI:");
    expect(block.startsWith("  /**")).toBe(true);
    expect(block).toContain(" * The ratio of a circle's circumference.");
  });

  test("a reserved-name variable documents the _name declaration the alias re-exports", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [],
      variables: [
        { name: "ns.default", brief: "", description: "The default value.", types: ["number"] },
      ],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "const _default:");
    expect(block.startsWith("  /**")).toBe(true);
    expect(block).toContain(" * The default value.");
    expect(out).toContain("export { _default as default };");
  });

  test("a documented property member emits a summary block before its member line", () => {
    const module: ApiModule = {
      namespace: "label",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [
        {
          name: "color",
          types: ["vector4"],
          brief: '<span class="type">vector4</span> label color',
          description: "The color of the label.",
        },
      ],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    const block = jsdocBefore(out, "color: Vector4");
    expect(block.startsWith("    /**")).toBe(true);
    expect(block).toContain("     * The color of the label.");
  });

  test("undocumented constants, variables, and properties emit no member comments beyond namespace docs", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [],
      variables: [{ name: "ns.PI", brief: "", description: "", types: ["number"] }],
      constants: [{ name: "ns.FOO", brief: "", description: "" }],
      properties: [{ name: "color", types: ["vector4"], brief: "", description: "" }],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toBe(
      "/**\n" +
        " * (synthesized)\n" +
        " * Defold `ns` API namespace.\n" +
        " */\n" +
        "declare namespace ns {\n" +
        '  const FOO: number & { readonly __brand: "ns.FOO" };\n' +
        "  const PI: number;\n" +
        "  interface Properties {\n" +
        "    color: Vector4;\n" +
        "  }\n" +
        "}\n",
    );
  });
});

describe("parseTableFields", () => {
  test("returns the ordered fields for a <dl> field-list doc", () => {
    const doc =
      'table with information in the following fields:\n<dl>\n<dt><code>device_model</code></dt>\n<dd><span class="type">string</span> Only on iOS and Android.</dd>\n<dt><code>gmt_offset</code></dt>\n<dd><span class="type">number</span> Offset from GMT.</dd>\n</dl>';
    expect(parseTableFields(doc)).toEqual([
      { name: "device_model", types: ["string"] },
      { name: "gmt_offset", types: ["number"] },
    ]);
  });

  test("returns null for a doc with no <dl> field list", () => {
    expect(parseTableFields("optional options table, an opaque key-value map")).toBeNull();
  });

  describe("a lone table <dl> header followed by a <ul> key list", () => {
    const doc =
      'safe area data\n<dl>\n<dt><code>safe_area</code></dt>\n<dd><span class="type">table</span> table containing these keys:</dd>\n</dl>\n<ul>\n<li><span class="type">number</span> <code>x</code></li>\n<li><span class="type">number</span> <code>inset_top</code></li>\n</ul>';
    const ulKeys = [
      { name: "x", types: ["number"] },
      { name: "inset_top", types: ["number"] },
    ];

    test("returns the <ul> keys flat when the header restates the slot name", () => {
      expect(parseTableFields(doc, undefined, "safe_area")).toEqual(ulKeys);
    });

    test("keeps the nested shape when the header names a different key", () => {
      expect(parseTableFields(doc, undefined, "area")).toEqual([
        { name: "safe_area", types: ["table"], fields: ulKeys },
      ]);
    });

    test("keeps the nested shape when no slot name is supplied", () => {
      expect(parseTableFields(doc)).toEqual([
        { name: "safe_area", types: ["table"], fields: ulKeys },
      ]);
    });
  });

  test("returns the ordered fields for a <ul> type-code field list (type before name)", () => {
    const doc =
      'request parameters:\n<ul>\n<li><span class="type">number</span> <code>timeout</code>: timeout in seconds</li>\n<li><span class="type">hash | string</span> <code>id</code>: an id</li>\n</ul>';
    expect(parseTableFields(doc)).toEqual([
      { name: "timeout", types: ["number"] },
      { name: "id", types: ["hash", "string"] },
    ]);
  });

  test("prefers the <dl> field list when a doc carries both <dl> and <ul>", () => {
    const doc =
      'table:\n<dl>\n<dt><code>from_dl</code></dt>\n<dd><span class="type">string</span> a field</dd>\n</dl>\n<ul>\n<li><span class="type">number</span> <code>from_ul</code>: ignored</li>\n</ul>';
    expect(parseTableFields(doc)).toEqual([{ name: "from_dl", types: ["string"] }]);
  });

  test("returns null for a <ul> whose items carry no typed fields", () => {
    const doc =
      "buffer types:\n<ul>\n<li><code>graphics.BUFFER_TYPE_COLOR0</code></li>\n<li><code>graphics.BUFFER_TYPE_DEPTH</code></li>\n</ul>";
    expect(parseTableFields(doc)).toBeNull();
  });

  test("attaches a nested fields list for a single table field followed by a <ul>", () => {
    const doc =
      'safe area data\n<dl>\n<dt><code>safe_area</code></dt>\n<dd><span class="type">table</span> table containing these keys:</dd>\n</dl>\n<ul>\n<li><span class="type">number</span> <code>x</code></li>\n<li><span class="type">number</span> <code>y</code></li>\n<li><span class="type">number</span> <code>width</code></li>\n<li><span class="type">number</span> <code>height</code></li>\n<li><span class="type">number</span> <code>inset_left</code></li>\n<li><span class="type">number</span> <code>inset_top</code></li>\n<li><span class="type">number</span> <code>inset_right</code></li>\n<li><span class="type">number</span> <code>inset_bottom</code></li>\n</ul>';
    expect(parseTableFields(doc)).toEqual([
      {
        name: "safe_area",
        types: ["table"],
        fields: [
          { name: "x", types: ["number"] },
          { name: "y", types: ["number"] },
          { name: "width", types: ["number"] },
          { name: "height", types: ["number"] },
          { name: "inset_left", types: ["number"] },
          { name: "inset_top", types: ["number"] },
          { name: "inset_right", types: ["number"] },
          { name: "inset_bottom", types: ["number"] },
        ],
      },
    ]);
  });

  test("a plain <dl> with no trailing <ul> returns flat fields with no nested key", () => {
    const doc =
      'table:\n<dl>\n<dt><code>device_model</code></dt>\n<dd><span class="type">string</span> device.</dd>\n</dl>';
    expect(parseTableFields(doc)).toEqual([{ name: "device_model", types: ["string"] }]);
  });

  test("does not attach a trailing <ul> when the <dl> yields two fields", () => {
    const doc =
      'table:\n<dl>\n<dt><code>first</code></dt>\n<dd><span class="type">table</span> a table</dd>\n<dt><code>second</code></dt>\n<dd><span class="type">table</span> a table</dd>\n</dl>\n<ul>\n<li><span class="type">number</span> <code>x</code></li>\n</ul>';
    expect(parseTableFields(doc)).toEqual([
      { name: "first", types: ["table"] },
      { name: "second", types: ["table"] },
    ]);
  });

  test("recovers dash-list name-before-type fields from real go.get options", () => {
    const module = parseDefoldApiDoc(goDoc);
    const doc = requireFunction(module, "go.get").parameters[2]?.doc ?? "";
    expect(parseTableFields(doc)).toEqual([
      { name: "index", types: ["number"] },
      { name: "key", types: ["hash"] },
      { name: "keys", types: ["table"] },
    ]);
  });

  test("recovers dash-list code-name-before-type fields from real gui.set options", () => {
    const module = parseDefoldApiDoc(guiDoc);
    const doc = requireFunction(module, "gui.set").parameters[3]?.doc ?? "";
    expect(parseTableFields(doc)).toEqual([
      { name: "index", types: ["number"] },
      { name: "key", types: ["hash"] },
    ]);
  });

  test("recovers a code-dash typed field from the real sys.open_url attributes doc", () => {
    const module = parseDefoldApiDoc(sysDoc);
    const doc = requireFunction(module, "sys.open_url").parameters[1]?.doc ?? "";
    expect(parseTableFields(doc)).toEqual([{ name: "target", types: ["string"] }]);
  });

  test("returns null for a code-dash value list that carries no type span", () => {
    const doc =
      "table with attributes\n- <code>_self</code> - URL replaces the current page.\n- <code>_blank</code> - URL is loaded into a new window.";
    expect(parseTableFields(doc)).toBeNull();
  });

  test("groups the flattened resource atlas option bag under table headers", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const doc = requireFunction(module, "resource.create_atlas").parameters[1]?.doc ?? "";
    expect(parseTableFields(doc)).toEqual([
      { name: "texture", types: ["string", "hash"] },
      {
        name: "animations",
        types: ["table"],
        isList: true,
        fields: [
          { name: "id", types: ["string"] },
          { name: "width", types: ["number"] },
          { name: "height", types: ["number"] },
          { name: "frame_start", types: ["number"] },
          { name: "frame_end", types: ["number"] },
          { name: "playback", types: ["constant"] },
          { name: "fps", types: ["number"] },
          { name: "flip_vertical", types: ["boolean"] },
          { name: "flip_horizontal", types: ["boolean"] },
        ],
      },
      {
        name: "geometries",
        types: ["table"],
        isList: true,
        fields: [
          { name: "id", types: ["string"] },
          { name: "width", types: ["number"] },
          { name: "height", types: ["number"] },
          { name: "pivot_x", types: ["number"] },
          { name: "pivot_y", types: ["number"] },
          { name: "rotated", types: ["boolean"] },
        ],
      },
      { name: "vertices", types: ["table"], isList: true, numberList: true },
      { name: "uvs", types: ["table"], isList: true, numberList: true },
      { name: "indices", types: ["table"], isList: true, numberList: true },
    ]);
  });

  test("marks a table field whose dd prose reads 'a list of' as a list, others unmarked", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const doc = requireFunction(module, "resource.create_atlas").parameters[1]?.doc ?? "";
    const fields = parseTableFields(doc) ?? [];
    const byName = (name: string) => fields.find((f) => f.name === name);
    expect(byName("animations")?.isList).toBe(true);
    expect(byName("geometries")?.isList).toBe(true);
    expect(byName("texture")?.isList).toBeUndefined();
  });

  test("does not mark a table field whose dd prose lacks 'a list of'", () => {
    const doc =
      'options\n<dl>\n<dt><code>safe_area</code></dt>\n<dd><span class="type">table</span> table containing the screen safe area</dd>\n</dl>';
    const fields = parseTableFields(doc) ?? [];
    expect(fields[0]?.name).toBe("safe_area");
    expect(fields[0]?.isList).toBeUndefined();
  });
});

describe("inlineTableType list arrays", () => {
  const identity = (t: string): string => t;

  test("emits a list field with recovered members as an array of the element shape", () => {
    const out = inlineTableType(
      [
        {
          name: "items",
          types: ["table"],
          isList: true,
          fields: [{ name: "id", types: ["string"] }],
        },
      ],
      identity,
      false,
    );
    expect(out).toBe("{ items: { id: string }[] }");
  });

  test("leaves a list field with no recovered members unchanged — no stray []", () => {
    const out = inlineTableType(
      [{ name: "items", types: ["table"], isList: true }],
      identity,
      false,
    );
    expect(out).toBe("{ items: table }");
    expect(out).not.toContain("[]");
  });

  test("a non-list field with recovered members stays a single object", () => {
    const out = inlineTableType(
      [
        {
          name: "items",
          types: ["table"],
          fields: [{ name: "id", types: ["string"] }],
        },
      ],
      identity,
      false,
    );
    expect(out).toBe("{ items: { id: string } }");
  });

  // physics.get_shape's doc lists `diameter` under both the sphere and the
  // capsule kind, so a slot that reads its flattened fields names it twice.
  test("a field named twice is one member: the union of its types, optional if either is", () => {
    const out = inlineTableType(
      [
        { name: "type", types: ["number"] },
        { name: "diameter", types: ["number"] },
        { name: "dimensions", types: ["vector3"], optional: true },
        { name: "diameter", types: ["string"], optional: true },
        { name: "height", types: ["number"] },
      ],
      identity,
      false,
    );
    expect(out).toBe(
      "{ type: number; diameter?: number | string; dimensions?: vector3; height: number }",
    );
  });
});

describe("number-list table-field recovery", () => {
  const identity = (t: string): string => t;

  test("marks vertices/uvs/indices as numberList; recovered-shape list fields are not", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const doc = requireFunction(module, "resource.create_atlas").parameters[1]?.doc ?? "";
    const fields = parseTableFields(doc) ?? [];
    const byName = (name: string) => fields.find((f) => f.name === name);
    expect(byName("vertices")?.numberList).toBe(true);
    expect(byName("uvs")?.numberList).toBe(true);
    expect(byName("indices")?.numberList).toBe(true);
    expect(byName("animations")?.numberList).toBeUndefined();
    expect(byName("geometries")?.numberList).toBeUndefined();
  });

  test("does not mark a 'a list of' table field whose brace form is not flat-numeric", () => {
    const quoted =
      'options\n<dl>\n<dt><code>letters</code></dt>\n<dd><span class="type">table</span> a list of letters in the form { "a", "b" }</dd>\n</dl>';
    const quotedFields = parseTableFields(quoted) ?? [];
    expect(quotedFields[0]?.isList).toBe(true);
    expect(quotedFields[0]?.numberList).toBeUndefined();

    const idents =
      'options\n<dl>\n<dt><code>names</code></dt>\n<dd><span class="type">table</span> a list of names in the form {foo, bar}</dd>\n</dl>';
    const identFields = parseTableFields(idents) ?? [];
    expect(identFields[0]?.isList).toBe(true);
    expect(identFields[0]?.numberList).toBeUndefined();
  });

  test("emits a numberList field with no members as number[]", () => {
    const out = inlineTableType(
      [{ name: "vertices", types: ["table"], isList: true, numberList: true }],
      identity,
      false,
    );
    expect(out).toBe("{ vertices: number[] }");
  });

  test("a list field with recovered members still emits the element object array, not number[]", () => {
    const out = inlineTableType(
      [
        {
          name: "items",
          types: ["table"],
          isList: true,
          fields: [{ name: "id", types: ["string"] }],
        },
      ],
      identity,
      false,
    );
    expect(out).toBe("{ items: { id: string }[] }");
    expect(out).not.toContain("number[]");
  });

  test("a non-list table field with no members stays its token mapping — no stray number[]", () => {
    const out = inlineTableType([{ name: "opaque", types: ["table"] }], identity, false);
    expect(out).toBe("{ opaque: table }");
    expect(out).not.toContain("number[]");
  });

  test("emits create_atlas/set_atlas top-level number-lists as number[] alongside the recovered geometries array", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const out = emitDeclarations(module, EVERY_PIN_HOLDS);
    const createLine = out.split("\n").find((l) => l.includes("function create_atlas")) ?? "";
    expect(createLine).toContain("vertices?: number[]");
    expect(createLine).toContain("uvs?: number[]");
    expect(createLine).toContain("indices?: number[]");
    const setLine = out.split("\n").find((l) => l.includes("function set_atlas(")) ?? "";
    // The top-level vertices/uvs/indices number-lists stay byte-identical; only
    // the curated geometries field flips from Record to the nested array.
    expect(setLine).toContain(
      "geometries: [{ vertices: number[]; uvs: number[]; indices: number[] }, ...{ vertices: number[]; uvs: number[]; indices: number[] }[]]; vertices?: number[]; uvs?: number[]; indices?: number[] }",
    );
    expect(setLine).not.toContain("geometries: Record");
    const getLine = out.split("\n").find((l) => l.includes("function get_atlas(")) ?? "";
    expect(getLine).toContain(
      "geometries: { vertices: number[]; uvs: number[]; indices: number[] }[]",
    );
    expect(getLine).not.toContain("geometries: Record");
  });
});

describe("cross-reference table-field recovery", () => {
  const physicsModule = parseDefoldApiDoc(physicsDoc);
  const setShapeDoc = requireFunction(physicsModule, "physics.set_shape").parameters[2]?.doc ?? "";
  const getShapeDoc =
    requireFunction(physicsModule, "physics.get_shape").returnValues[0]?.doc ?? "";
  const physicsResolver = buildTableDocResolver(
    physicsModule.functions.map((fn) => ({
      name: fn.name,
      slots: [...fn.parameters, ...fn.returnValues],
    })),
  );

  test("returns null for the cross-ref-only set_shape doc when no resolver is passed", () => {
    expect(parseTableFields(setShapeDoc)).toBeNull();
  });

  test("adopts the referenced element's fields when a resolver resolves the anchor", () => {
    expect(parseTableFields(setShapeDoc, physicsResolver)).toEqual(parseTableFields(getShapeDoc));
  });

  test("ignores the resolver when the direct parsers already recover fields", () => {
    let consulted = false;
    const spy = (name: string): string | undefined => {
      consulted = true;
      return physicsResolver(name);
    };
    expect(parseTableFields(getShapeDoc, spy)).toEqual(parseTableFields(getShapeDoc));
    expect(consulted).toBe(false);
  });

  test("resolves at most one hop — a referenced cross-ref-only doc recovers nothing", () => {
    const docA = 'See <a href="/ref/test#test.b">test.b</a> for the fields.';
    const docB = 'See <a href="/ref/test#test.c">test.c</a> for the fields.';
    const resolver = (name: string): string | undefined => (name === "test.b" ? docB : undefined);
    expect(parseTableFields(docA, resolver)).toBeNull();
  });
});

describe("supplementary cross-reference table-field recovery", () => {
  const resourceModule = parseDefoldApiDoc(resourceDoc);
  const getAtlasDoc =
    requireFunction(resourceModule, "resource.get_atlas").returnValues[0]?.doc ?? "";
  const setAtlasDoc =
    requireFunction(resourceModule, "resource.set_atlas").parameters[1]?.doc ?? "";
  const resourceResolver = buildTableDocResolver(
    resourceModule.functions.map((fn) => ({
      name: fn.name,
      slots: [...fn.parameters, ...fn.returnValues],
    })),
  );

  test("returns null for the untyped-name-list get_atlas doc when no resolver is passed", () => {
    expect(parseTableFields(getAtlasDoc)).toBeNull();
  });

  test("adopts the referenced element's fields filtered to the own <ul> names", () => {
    const resolved = parseTableFields(setAtlasDoc);
    if (resolved === null) throw new Error("expected set_atlas to recover fields");
    const own = new Set(["texture", "geometries", "animations"]);
    const expected = resolved.filter((field) => own.has(field.name));
    const recovered = parseTableFields(getAtlasDoc, resourceResolver);
    expect(recovered).toEqual(expected);
    expect(recovered?.map((field) => field.name)).toEqual(["texture", "animations", "geometries"]);
  });

  test("filters out the sibling's unlisted fields (vertices/uvs/indices)", () => {
    const recovered = parseTableFields(getAtlasDoc, resourceResolver) ?? [];
    const names = recovered.map((field) => field.name);
    expect(names).not.toContain("vertices");
    expect(names).not.toContain("uvs");
    expect(names).not.toContain("indices");
  });

  test("a typed own field list beside a See anchor wins and ignores the resolver", () => {
    const doc =
      '<dl><dt><code>from_dl</code></dt><dd><span class="type">string</span> x</dd></dl> ' +
      'See <a href="/ref/test#test.other">test.other</a> for a description.';
    let consulted = false;
    const spy = (name: string): string | undefined => {
      consulted = true;
      return resourceResolver(name);
    };
    expect(parseTableFields(doc, spy)).toEqual([{ name: "from_dl", types: ["string"] }]);
    expect(consulted).toBe(false);
  });

  test("resolves at most one hop — a referenced cross-ref-only doc recovers nothing", () => {
    const docA =
      'A table:\n<ul>\n<li>alpha</li>\n<li>beta</li>\n</ul>\nSee <a href="/ref/test#test.b">test.b</a>.';
    const docB = 'See <a href="/ref/test#test.c">test.c</a> for the fields.';
    const resolver = (name: string): string | undefined => (name === "test.b" ? docB : undefined);
    expect(parseTableFields(docA, resolver)).toBeNull();
  });

  test("emits get_atlas's return as the inline object adopted from set_atlas, with the curated geometries array", () => {
    const out = emitDeclarations(resourceModule, EVERY_PIN_HOLDS);
    const line = out.split("\n").find((l) => l.includes("function get_atlas(")) ?? "";
    expect(line).toContain(
      "function get_atlas(path: Hash | string): { texture: string | Hash; animations: { id: string; width: number; height: number; frame_start: number; frame_end: number; playback: go.Playback; fps: number; flip_vertical: boolean; flip_horizontal: boolean }[]; geometries: { vertices: number[]; uvs: number[]; indices: number[] }[] };",
    );
  });
});

describe("recoverCallbackSignature", () => {
  test("recovers a named-parameter callback to a typed function", () => {
    expect(recoverCallbackSignature("function(self, url, result)")).toBe(
      "(self: unknown, url: unknown, result: unknown) => void",
    );
  });

  test("recovers a zero-parameter callback", () => {
    expect(recoverCallbackSignature("function()")).toBe("() => void");
  });

  test("names a non-identifier parameter positionally", () => {
    expect(recoverCallbackSignature("function(function())")).toBe("(arg0: unknown) => void");
  });

  test("returns null for non-callback tokens (scope boundary)", () => {
    expect(recoverCallbackSignature("node")).toBeNull();
    expect(recoverCallbackSignature("any")).toBeNull();
  });
});

describe("OVERLOAD_COVERED_SKIPS", () => {
  test("is exactly the FQNs served by the hand-written go/gui/http/msg/physics/render/sys/vmath overloads, in sort order", () => {
    expect([...OVERLOAD_COVERED_SKIPS].sort()).toEqual([
      "go.animate",
      "go.cancel_animations",
      "go.get",
      "go.property",
      "go.set",
      "gui.animate",
      "gui.get",
      "gui.set",
      "http.request",
      "msg.post",
      "msg.url",
      "physics.raycast",
      "render.render_target",
      "sys.get_config_string",
      "sys.set_engine_throttle",
      "vmath.clamp",
      "vmath.dot",
      "vmath.euler_to_quat",
      "vmath.lerp",
      "vmath.mul_per_elem",
      "vmath.normalize",
      "vmath.slerp",
      "vmath.vector",
    ]);
  });
});

describe("ARBITRARY_TABLE_SLOTS", () => {
  test("holds the serialization/JSON passthrough, platform-opaque, engine-formatted blob, dead cross-ref, OS-resolver, and engine-built render-target element names", () => {
    expect([...ARBITRARY_TABLE_SLOTS].sort()).toEqual([
      "collectionproxy.load",
      "crash.get_backtrace",
      "crash.get_modules",
      "iac.set_listener",
      "json.decode",
      "json.encode",
      "push.get_all_scheduled",
      "push.get_scheduled",
      "render.set_render_target",
      "socket.dns.getaddrinfo",
      "socket.dns.getnameinfo",
      "socket.dns.tohostname",
      "socket.dns.toip",
      "sys.deserialize",
      "sys.load",
      "sys.save",
      "sys.serialize",
      "webview.open_raw",
    ]);
  });
});

describe("MAPPING_TABLE_SLOTS", () => {
  test("maps the three gui mapping-table returns to their curated key/value token pairs", () => {
    expect(MAPPING_TABLE_SLOTS.get("gui.clone_tree")).toEqual({ key: "hash", value: "node" });
    expect(MAPPING_TABLE_SLOTS.get("gui.get_tree")).toEqual({ key: "hash", value: "node" });
    expect(MAPPING_TABLE_SLOTS.get("gui.get_layouts")).toEqual({ key: "hash", value: "vector3" });
    // The gets above name every slot in the map; the size is what makes that an
    // exhaustive enumeration — a `.get` check cannot see an added fourth slot.
    expect(MAPPING_TABLE_SLOTS.size).toBe(3);
  });

  function guiModule(functions: ApiFunction[]): ApiModule {
    return {
      namespace: "gui",
      brief: "",
      description: "",
      functions,
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
  }

  test('clone_tree/get_tree emit LuaMap<Hash, Opaque<"node">>; get_layouts emits LuaMap<Hash, Vector3>', () => {
    const out = emitDeclarations(
      guiModule([
        {
          name: "gui.clone_tree",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "clones",
              doc: "a table mapping node ids to the corresponding cloned nodes",
              types: ["table"],
              isOptional: false,
            },
          ],
        },
        {
          name: "gui.get_tree",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "clones",
              doc: "a table mapping node ids to the corresponding nodes",
              types: ["table"],
              isOptional: false,
            },
          ],
        },
        {
          name: "gui.get_layouts",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "",
              doc: "layout_id_hash -&gt; vmath.vector3(width, height, 0)",
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ]),
    );
    expect(out).toContain('function clone_tree(): LuaMap<Hash, Opaque<"node">>;');
    expect(out).toContain('function get_tree(): LuaMap<Hash, Opaque<"node">>;');
    expect(out).toContain("function get_layouts(): LuaMap<Hash, Vector3>;");
  });

  test("a lookup return a newer release types table<K, V> keeps its spellings and reads through LuaMap", () => {
    const out = emitDeclarations(
      guiModule([
        {
          name: "gui.get_layouts",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [{ name: "", doc: "", types: ["table<hash, vector3>"], isOptional: false }],
        },
        {
          name: "gui.get_unmapped",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [{ name: "", doc: "", types: ["table<hash, vector3>"], isOptional: false }],
        },
      ]),
    );
    expect(out).toContain("function get_layouts(): LuaMap<Hash, Vector3>;");
    expect(out).toContain("function get_unmapped(): LuaTable<Hash, Vector3>;");
  });

  test("a table return on an element absent from MAPPING_TABLE_SLOTS still emits Record", () => {
    const out = emitDeclarations(
      guiModule([
        {
          name: "gui.get_unmapped",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "t",
              doc: "a table mapping node ids to the corresponding nodes",
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ]),
    );
    expect(out).toContain("function get_unmapped(): Record<string | number, unknown>;");
  });
});

describe("engine-required param fields", () => {
  function signatureLine(out: string, marker: string): string {
    const line = out.split("\n").find((candidate) => candidate.includes(marker));
    if (line === undefined) throw new Error(`no emitted line contains ${marker}`);
    return line.trim();
  }

  test("a parsed option bag keeps the fields the binding reads unconditionally required", () => {
    const line = signatureLine(
      emitDeclarations(parseDefoldApiDoc(resourceDoc), EVERY_PIN_HOLDS),
      "function create_texture(",
    );
    for (const field of ["type", "width", "height", "format"]) {
      expect(line).toContain(` ${field}: number`);
    }
    for (const field of ["depth", "flags", "max_mipmaps"]) {
      expect(line).toContain(`${field}?: number`);
    }
  });

  test("a list member one level down is required inside its element", () => {
    const line = signatureLine(
      emitDeclarations(parseDefoldApiDoc(resourceDoc), EVERY_PIN_HOLDS),
      "function create_atlas(",
    );
    expect(line).toContain("animations: [{ id: string; width: number; height: number;");
    expect(line).toContain("fps?: number");
    expect(line).toContain("texture: string | Hash");
  });

  test("a curated object and its nested fields take the correction too", () => {
    const out = emitDeclarations(parseDefoldApiDoc(b2dBody113Doc), EVERY_PIN_HOLDS);
    expect(signatureLine(out, 'function set_mass_data(body: Opaque<"b2Body">, data: {')).toContain(
      "data: { mass: number; center: Vector3; inertia: number }",
    );
    const fixture = signatureLine(
      out,
      'function create_fixture(body: Opaque<"b2Body">, definition',
    );
    expect(fixture).toContain(
      "filter?: { category_bits: number; mask_bits: number; group_index: number }",
    );
    expect(fixture).toContain("friction?: number");
    expect(fixture).toContain("definition: { shape: { type: typeof b2d.shape.SHAPE_TYPE_POLYGON");
    expect(fixture).toContain(
      "{ type: typeof b2d.shape.SHAPE_TYPE_EDGE; v1: Vector3; v2: Vector3; v0?: Vector3; v3?: Vector3 }",
    );
    expect(fixture).toContain("{ type: typeof b2d.shape.SHAPE_TYPE_CHAIN;");
    expect(fixture).not.toContain("SHAPE_TYPE_CAPSULE");
    expect(fixture).not.toContain("SHAPE_TYPE_SEGMENT");
  });

  test("create_shape takes the v3 shape kinds and either sensor flag", () => {
    const line = signatureLine(
      emitDeclarations(parseDefoldApiDoc(b2dBody113Doc), EVERY_PIN_HOLDS),
      'function create_shape(body: Opaque<"b2Body">, definition',
    );
    expect(line).toContain(
      "{ type: typeof b2d.shape.SHAPE_TYPE_CAPSULE; radius: number; center1: Vector3; center2: Vector3 }",
    );
    expect(line).toContain(
      "{ type: typeof b2d.shape.SHAPE_TYPE_EDGE | typeof b2d.shape.SHAPE_TYPE_SEGMENT; v1: Vector3; v2: Vector3 }",
    );
    expect(line).not.toContain("SHAPE_TYPE_CHAIN");
    expect(line).toContain("sensor?: boolean; is_sensor?: boolean;");
  });

  test("a Box2D shape slot is a union discriminated on type", () => {
    const line = signatureLine(
      emitDeclarations(parseDefoldApiDoc(b2dShapeDoc), EVERY_PIN_HOLDS),
      "function set_shape(shape_id",
    );
    expect(line).toContain(
      "definition: { type: typeof b2d.shape.SHAPE_TYPE_POLYGON | typeof b2d.shape.SHAPE_TYPE_BOX; hx: number; hy: number;",
    );
    expect(line).toContain(
      "{ type: typeof b2d.shape.SHAPE_TYPE_CIRCLE; radius: number; center?: Vector3 }",
    );
    expect(line).not.toContain("type?:");
    expect(line).not.toContain("SHAPE_TYPE_CHAIN");
  });

  test("physics.set_shape takes one arm per collision shape kind", () => {
    const line = signatureLine(
      emitDeclarations(parseDefoldApiDoc(physicsDoc), EVERY_PIN_HOLDS),
      "function set_shape(",
    );
    expect(line).toContain("{ type: typeof physics.SHAPE_TYPE_BOX; dimensions: Vector3 }");
    expect(line).toContain(
      "{ type: typeof physics.SHAPE_TYPE_CAPSULE; diameter: number; height: number }",
    );
  });

  test("a constant the engine never registers is declared as the nil it reads", () => {
    const out = emitDeclarations(parseDefoldApiDoc(renderDoc));
    expect(out).toContain("const RENDER_TARGET_DEFAULT: undefined;");
    expect(out).toContain(
      'const FRUSTUM_PLANES_ALL: number & { readonly __brand: "render.FRUSTUM_PLANES_ALL" };',
    );
  });

  test("render.draw takes the predicate handle render.predicate returns", () => {
    const out = emitDeclarations(parseDefoldApiDoc(renderDoc), EVERY_PIN_HOLDS);
    expect(signatureLine(out, "function predicate(")).toContain('): Opaque<"render_predicate">;');
    expect(signatureLine(out, "function draw(")).toContain(
      'draw(predicate: Opaque<"render_predicate">,',
    );
  });

  test("a return slot is never corrected", () => {
    const fields: TableField[] = [{ name: "buffer", types: ["buffer"] }];
    expect(
      applyRequiredFieldCorrections("resource.create_buffer", "return", "table", fields, PINNED),
    ).toEqual(fields);
  });

  test("a correction naming a field the slot does not carry is a hard error", () => {
    expect(() =>
      applyRequiredFieldCorrections(
        "resource.create_buffer",
        "param",
        "table",
        [{ name: "transfer_ownership", types: ["boolean"] }],
        PINNED,
      ),
    ).toThrow(/resource\.create_buffer:param:table:buffer/);
  });
});

describe("list-field corrections", () => {
  const identity = (t: string): string => t;
  const atlasFields = (): TableField[] => [
    { name: "texture", types: ["string", "hash"] },
    {
      name: "animations",
      types: ["table"],
      isList: true,
      fields: [
        { name: "id", types: ["string"] },
        { name: "frame_start", types: ["number"] },
        { name: "frame_end", types: ["number"] },
        { name: "fps", types: ["number"] },
      ],
    },
    {
      name: "geometries",
      types: ["table"],
      isList: true,
      fields: [{ name: "vertices", types: ["table"], numberList: true }],
    },
  ];

  test("makes a parsed list non-empty and intersects its element with the alternatives", () => {
    const setAtlasDoc =
      requireFunction(parseDefoldApiDoc(resourceDoc), "resource.set_atlas").parameters[1]?.doc ??
      "";
    const parsed = applyNestedFieldCurations(
      "resource.set_atlas",
      "param",
      "table",
      parseTableFields(setAtlasDoc) ?? [],
      PINNED,
    );
    const corrected = applyListFieldCorrections(
      "resource.set_atlas",
      "param",
      "table",
      parsed,
      PINNED,
    );
    const animations = corrected.find((field) => field.name === "animations");
    expect(animations?.nonEmpty).toBe(true);
    expect(animations?.alternatives).toBe(
      "{ frames: [number, ...number[]] } | { frame_start: number; frame_end: number }",
    );
    expect(animations?.fields?.map((field) => field.name)).not.toContain("frame_start");
    expect(animations?.fields?.map((field) => field.name)).not.toContain("frame_end");
    expect(animations?.fields?.map((field) => field.name)).toContain("fps");
    const geometries = corrected.find((field) => field.name === "geometries");
    expect(geometries?.nonEmpty).toBe(true);
    expect(geometries?.alternatives).toBeUndefined();
    expect(
      inlineTableType(
        applyListFieldCorrections("resource.set_atlas", "param", "table", atlasFields(), PINNED),
        identity,
        false,
      ),
    ).toBe(
      "{ texture: string | hash; animations: [{ id: string; fps: number } & ({ frames: [number, ...number[]] } | { frame_start: number; frame_end: number }), ...({ id: string; fps: number } & ({ frames: [number, ...number[]] } | { frame_start: number; frame_end: number }))[]]; geometries: [{ vertices: number[] }, ...{ vertices: number[] }[]] }",
    );
  });

  test("a return slot is never corrected", () => {
    expect(
      applyListFieldCorrections("resource.set_atlas", "return", "table", atlasFields(), PINNED),
    ).toEqual(atlasFields());
  });

  test("a correction naming a field the slot does not carry is a hard error", () => {
    const fields = atlasFields().filter((field) => field.name !== "geometries");
    expect(() =>
      applyListFieldCorrections("resource.set_atlas", "param", "table", fields, PINNED),
    ).toThrow(/resource\.set_atlas:param:table:geometries/);
  });

  test("a correction naming a field that is not a list is a hard error", () => {
    const fields = atlasFields().map((field) =>
      field.name === "geometries" ? { ...field, isList: false } : field,
    );
    expect(() =>
      applyListFieldCorrections("resource.set_atlas", "param", "table", fields, PINNED),
    ).toThrow(/resource\.set_atlas:param:table:geometries/);
  });

  test("a replaced member the field does not carry is a hard error", () => {
    const fields = atlasFields().map((field) =>
      field.name === "animations"
        ? { ...field, fields: (field.fields ?? []).filter((member) => member.name !== "frame_end") }
        : field,
    );
    expect(() =>
      applyListFieldCorrections("resource.set_atlas", "param", "table", fields, PINNED),
    ).toThrow(/resource\.set_atlas:param:table:animations.*frame_end/);
  });
});

describe("TABLE_SLOT_CURATIONS", () => {
  test("holds exactly the mixed-slot table recoveries", () => {
    // The exact ordered curation keys. Full per-entry field shapes are validated
    // by the regen byte-compare (test/regen.test.ts) and the fidelity audit
    // (scripts/fidelity-audit.test.ts); this guards that no curation slot is
    // silently added, removed, or reordered. Representative entries are
    // spot-checked structurally below, one per curation kind the promoted 1.13.0
    // surface introduced.
    expect([...TABLE_SLOT_CURATIONS.keys()]).toEqual([
      "buffer.create:param:declaration",
      "collectionfactory.create:param:properties",
      "collectionfactory.create:return:ids",
      "factory.create:param:properties",
      "go.delete:param:id",
      "font.get_info:return:info",
      "iap.finish:param:transaction",
      "iap.acknowledge:param:transaction",
      "liveupdate.get_mounts:return:mounts",
      "model.get_aabb:return:aabb",
      "model.get_mesh_aabb:return:aabb",
      "physics.raycast_async:param:groups",
      "socket.select:param:recvt",
      "socket.select:param:sendt",
      "socket.select:return:sockets_r",
      "socket.select:return:sockets_w",
      "tilemap.get_tile_info:return:tile_info",
      "tilemap.get_tiles:return:tiles",
      "resource.get_text_metrics:return:metrics",
      "resource.get_render_target_info:return:table",
      "profiler.view_recorded_frame:param:frame_index",
      "collectionproxy.get_resources:return:resources",
      "render.predicate:param:tags",
      "render.clear:param:buffers",
      "physics.create_joint:param:properties",
      "physics.set_joint_properties:param:properties",
      "compute.set_constants:param:constants",
      "compute.set_samplers:param:samplers",
      "material.set_constants:param:constants",
      "material.set_samplers:param:samplers",
      "material.set_vertex_attributes:param:attributes",
      "compute.set_textures:param:textures",
      "material.set_textures:param:textures",
      "model.get_blend_weights:return:weights",
      "model.set_blend_weights:param:weights",
      "graphics.get_engine_adapters:return:adapters",
      "graphics.get_adapter_info:return:info",
      "b2d.get_version:return:info",
      "b2d.body.compute_aabb:return:aabb",
      "b2d.body.create_fixture:param:definition",
      "b2d.body.create_chain:param:definition",
      "b2d.body.create_shape:param:definition",
      "b2d.world.explode:param:definition",
      "b2d.body.create_fixture:return:fixture",
      "b2d.body.create_chain:return:segments",
      "b2d.body.get_fixtures:return:fixtures",
      "b2d.body.get_joints:return:joints",
      "b2d.body.get_mass_data:return:data",
      "b2d.body.set_mass_data:param:data",
      "b2d.body.get_shapes:return:shapes",
      "b2d.body.get_transform:return:transform",
      "b2d.chain.get_segments:return:segments",
      "b2d.fixture.get_aabb:return:aabb",
      "b2d.fixture.get_filter_data:return:filter",
      "b2d.fixture.set_filter_data:param:filter",
      "b2d.fixture.get_shape:return:shape",
      "b2d.fixture.set_shape:param:shape",
      "b2d.shape.get_shape:return:shape",
      "b2d.shape.set_shape:param:definition",
      "b2d.shape.get_mass_data:return:data",
      "b2d.shape.get_sensor_overlaps:return:overlaps",
      "b2d.shape.ray_cast:return:hit",
      "b2d.joint.create_distance:param:definition",
      "b2d.joint.create_mouse:param:definition",
      "b2d.joint.create_prismatic:param:definition",
      "b2d.joint.create_revolute:param:definition",
      "b2d.joint.create_weld:param:definition",
      "b2d.joint.create_wheel:param:definition",
      "b2d.joint.create_friction:param:definition",
      "b2d.joint.create_rope:param:definition",
      "b2d.joint.create_pulley:param:definition",
      "b2d.joint.create_gear:param:definition",
      "b2d.joint.create_motor:param:definition",
      "b2d.world.overlap_aabb:param:aabb",
      "b2d.world.overlap_aabb:param:filter",
      "b2d.world.overlap_aabb:return:fixtures",
      "b2d.world.overlap_aabb:return:hits",
      "b2d.world.overlap_aabb:return:stats",
      "b2d.world.overlap_shape:param:shape",
      "b2d.world.overlap_shape:param:shape@v2",
      "b2d.world.overlap_shape:param:shape@v3",
      "b2d.world.overlap_shape:param:filter",
      "b2d.world.overlap_shape:return:fixtures",
      "b2d.world.overlap_shape:return:hits",
      "b2d.world.overlap_shape:return:stats",
      "b2d.world.cast_ray:param:filter",
      "b2d.world.cast_ray:return:hits",
      "b2d.world.cast_ray:return:stats",
      "b2d.world.cast_ray_closest:param:filter",
      "b2d.world.cast_ray_closest:return:hit",
      "b2d.world.cast_shape:param:shape",
      "b2d.world.cast_shape:param:shape@v2",
      "b2d.world.cast_shape:param:shape@v3",
      "b2d.world.cast_shape:param:filter",
      "b2d.world.cast_shape:return:hits",
      "b2d.world.cast_shape:return:stats",
      "b2d.world.cast_mover:param:capsule",
      "b2d.world.cast_mover:param:filter",
      "b2d.world.collide_mover:param:capsule",
      "b2d.world.collide_mover:param:filter",
      "physics.get_shape:return:table",
      "physics.set_shape:param:table",
      "sys.save:param:table",
      "sys.serialize:param:table",
    ]);
    expect(TABLE_SLOT_CURATIONS.get("compute.set_constants:param:constants")).toMatchObject({
      kind: "keyed-object",
    });
    expect(TABLE_SLOT_CURATIONS.get("compute.set_textures:param:textures")).toMatchObject({
      kind: "mapping",
      key: "string",
      value: "hash",
    });
    expect(TABLE_SLOT_CURATIONS.get("model.get_blend_weights:return:weights")).toMatchObject({
      kind: "array",
      element: "number",
    });
    expect(TABLE_SLOT_CURATIONS.get("graphics.get_engine_adapters:return:adapters")).toMatchObject({
      kind: "array",
      element: "string",
    });
    expect(TABLE_SLOT_CURATIONS.get("b2d.world.cast_ray:return:hits")).toMatchObject({
      kind: "array-object",
      fields: [
        { name: "fixture", types: ["number"] },
        { name: "shape", types: ["number"] },
        { name: "point", types: ["vector3"] },
        { name: "normal", types: ["vector3"] },
        { name: "fraction", types: ["number"] },
      ],
    });
    expect(TABLE_SLOT_CURATIONS.get("physics.get_shape:return:table")).toMatchObject({
      kind: "object",
      fields: [
        { name: "type", types: ["number"] },
        { name: "diameter", types: ["number"], optional: true },
        { name: "dimensions", types: ["vector3"], optional: true },
        { name: "height", types: ["number"], optional: true },
      ],
    });
  });

  test("physics.set_shape splits get_shape's shape record into one arm per kind", () => {
    const getShape = TABLE_SLOT_CURATIONS.get("physics.get_shape:return:table");
    const setShape = TABLE_SLOT_CURATIONS.get("physics.set_shape:param:table");
    if (getShape?.kind !== "object" || setShape?.kind !== "verbatim") {
      throw new Error("get_shape must be an object curation and set_shape a verbatim union");
    }
    for (const field of getShape.fields) expect(setShape.ts).toContain(`${field.name}: `);
    expect(setShape.ts.split(" | { type: ")).toHaveLength(3);
  });

  test("keyed-object curation re-keys the parser-recovered args table by name", () => {
    const module = parseDefoldApiDoc(computeDoc);
    const out = emitDeclarations(
      {
        ...module,
        functions: [
          requireFunction(module, "compute.set_constants"),
          requireFunction(module, "compute.set_samplers"),
          requireFunction(module, "compute.set_textures"),
        ],
      },
      EVERY_PIN_HOLDS,
    );
    // set_constants keeps the keyed-by-name layer, and the value field's
    // documented array branch is pinned via TABLE_FIELD_TYPE_OVERRIDES.
    expect(out).toContain(
      "constants: Record<string, { type?: number; value?: Vector4 | Vector3 | Matrix4 | number | (Vector4 | Matrix4)[] }>",
    );
    // set_samplers has only numeric inner fields.
    expect(out).toContain(
      "samplers: Record<string, { u_wrap?: number; v_wrap?: number; min_filter?: number; mag_filter?: number; max_anisotropy?: number }>",
    );
    // set_textures maps sampler names to resource-path hashes.
    expect(out).toContain("textures: LuaMap<string, Hash>");
  });

  test("material vertex-attribute value override emits the number[] array branch", () => {
    const module = parseDefoldApiDoc(materialDoc);
    const out = emitDeclarations(
      {
        ...module,
        functions: [
          requireFunction(module, "material.set_vertex_attributes"),
          requireFunction(module, "material.get_vertex_attributes"),
        ],
      },
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain(
      "attributes: Record<string, { value?: Vector4 | Vector3 | Matrix4 | number | number[];",
    );
    // get_vertex_attributes returns the same value shape (non-keyed array-of-object).
    expect(out).toContain("value: Vector4 | Vector3 | Matrix4 | number | number[];");
  });

  test("model blend weights emit as numeric arrays", () => {
    const module = parseDefoldApiDoc(model113Doc);
    const out = emitDeclarations({
      ...module,
      functions: [
        requireFunction(module, "model.get_blend_weights"),
        requireFunction(module, "model.set_blend_weights"),
      ],
    });
    expect(out).toContain("function get_blend_weights(url: string | Hash | Url): number[];");
    expect(out).toContain("weights?: number[]");
  });

  test("graphics adapter inspection emits typed objects and arrays", () => {
    const module = parseDefoldApiDoc(graphicsDoc);
    const out = emitDeclarations({
      ...module,
      functions: [
        requireFunction(module, "graphics.get_engine_adapters"),
        requireFunction(module, "graphics.get_adapter_info"),
      ],
    });
    expect(out).toContain("function get_engine_adapters(): string[];");
    expect(out).toContain("family: string; version_major: number; version_minor: number;");
    expect(out).toContain("max_texture_size_2d: number;");
    expect(out).toContain("extensions: string[]; features: number[]");
  });

  test("b2d.world queries emit typed filters, hit arrays, and query stats", () => {
    const module = parseDefoldApiDoc(b2dWorldDoc);
    const out = emitDeclarations({
      ...module,
      functions: [requireFunction(module, "b2d.world.cast_ray")],
    });
    expect(out).toContain(
      "filter: { category_bits?: number; mask_bits?: number; group_index?: number }",
    );
    expect(out).toContain(
      "{ fixture: number; shape: number; point: Vector3; normal: Vector3; fraction: number }[]",
    );
    expect(out).toContain("{ node_visits: number; leaf_visits: number }");
  });

  test("collectionfactory.create keys its properties by instance id hash only, read-only, where its pin holds", () => {
    const module = parseDefoldApiDoc(collectionfactoryDoc);
    const only = { ...module, functions: [requireFunction(module, "collectionfactory.create")] };
    const signature = (properties: string): string =>
      `function create(url: string | Hash | Url, position?: Vector3, rotation?: Quaternion, properties?: ${properties}, scale?: number | Vector3): LuaMap<Hash, Hash>;`;
    const line = pinEvidenceKey(
      "TABLE_SLOT_CURATIONS",
      "collectionfactory.create:param:properties",
    );
    expect(emitDeclarations(only, { bindingEvidence: new Set([line]) })).toContain(
      signature(
        "ReadonlyLuaMap<Hash, LuaPairsIterable<string, number | boolean | string | Hash | Url | Vector3 | Vector4 | Quaternion> | (PlainTable & { readonly __tstlIterable?: never })>",
      ),
    );
    expect(emitDeclarations(only)).toContain(signature("PlainTable"));
    expect(
      emitDeclarations(only, {
        bindingEvidence: new Set([
          "PARAM_TYPE_CORRECTIONS:collectionfactory.create:param:properties",
        ]),
      }),
    ).toContain(signature("PlainTable"));
  });

  test("a refDoc-pinned table slot curation applies with no engine evidence", () => {
    expect(TABLE_SLOT_CURATIONS.get("compute.set_textures:param:textures")?.refDoc).toBeDefined();
    const module = parseDefoldApiDoc(computeDoc);
    const out = emitDeclarations(
      { ...module, functions: [requireFunction(module, "compute.set_textures")] },
      { bindingEvidence: new Set() },
    );
    expect(out).toContain("textures: LuaMap<string, Hash> | Record<string, Hash>");
  });

  test("buffer.create declares its streams as an array of stream records", () => {
    const module = parseDefoldApiDoc(bufferDoc);
    const out = emitDeclarations(
      { ...module, functions: [requireFunction(module, "buffer.create")] },
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain(
      'function create(element_count: number, declaration: [{ name?: Hash | string; type: buffer.ValueType; count?: number }, ...{ name?: Hash | string; type: buffer.ValueType; count?: number }[]]): Opaque<"buffer"> & { length: LuaLengthMethod<number> };',
    );
  });

  test("render.set_render_target takes its transient buffers as a list of buffer types", () => {
    const module = parseDefoldApiDoc(renderDoc);
    const out = emitDeclarations(
      {
        ...module,
        functions: [requireFunction(module, "render.set_render_target")],
      },
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain("options?: { transient?: graphics.BufferType[] }");
  });

  test("a string-keyed mapping parameter also accepts a plain object", () => {
    const module = parseDefoldApiDoc(computeDoc);
    const out = emitDeclarations({
      ...module,
      functions: [requireFunction(module, "compute.set_textures")],
    });
    expect(out).toContain(
      "function set_textures(path: Hash | string, textures: LuaMap<string, Hash> | Record<string, Hash>): void;",
    );
    // A mapping without a `string` key cannot take an object literal's keys,
    // so it stays `LuaMap` alone.
    const tilemapModule = parseDefoldApiDoc(tilemapDoc);
    const tilemapOut = emitDeclarations({
      ...tilemapModule,
      functions: [requireFunction(tilemapModule, "tilemap.get_tiles")],
    });
    expect(tilemapOut).not.toContain("Record<");
  });

  test("physics.raycast_async groups recover the hashed group list", () => {
    const module = parseDefoldApiDoc(physicsDoc);
    const out = emitDeclarations({
      ...module,
      functions: [requireFunction(module, "physics.raycast_async")],
    });
    expect(out).toContain(
      "function raycast_async(from: Vector3, to: Vector3, groups: Hash[], request_id?: number): void;",
    );
  });

  test("socket.select recovers input and output socket handle arrays", () => {
    const module = parseDefoldApiDoc(socketDoc);
    const out = emitDeclarations({
      ...module,
      functions: [requireFunction(module, "socket.select")],
    });
    const socketHandles = "(SocketClient | SocketMaster | SocketUnconnected)[]";
    expect(out).toContain(
      `function select(recvt: ${socketHandles}, sendt: ${socketHandles}, timeout?: number): LuaMultiReturn<[${socketHandles}, ${socketHandles}, string | undefined]>;`,
    );
  });

  test("liveupdate.get_mounts recovers an array of mount records named by hash", () => {
    const module = parseDefoldApiDoc(liveupdateDoc);
    const out = emitDeclarations(
      { ...module, functions: [requireFunction(module, "liveupdate.get_mounts")] },
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain(
      "function get_mounts(): { name: Hash; uri: string; priority: number }[];",
    );
  });

  test("tilemap.get_tile_info recovers an object and get_tiles recovers a nested row map", () => {
    const module = parseDefoldApiDoc(tilemapDoc);
    const out = emitDeclarations({
      ...module,
      functions: [
        requireFunction(module, "tilemap.get_tile_info"),
        requireFunction(module, "tilemap.get_tiles"),
      ],
    });
    expect(out).toContain(
      "function get_tile_info(url: string | Hash | Url, layer: string | Hash, x: number, y: number): { index: number; h_flip: boolean; v_flip: boolean; rotate_90: boolean };",
    );
    expect(out).toContain(
      "function get_tiles(url: string | Hash | Url, layer: string | Hash): LuaMap<number, LuaMap<number, number>>;",
    );
  });

  test("a mapping curation with a nested-mapping value emits LuaMap<K, LuaMap<K, V>>", () => {
    const module = parseDefoldApiDoc(tilemapDoc);
    const out = emitDeclarations({
      ...module,
      functions: [requireFunction(module, "tilemap.get_tiles")],
    });
    expect(out).toContain("LuaMap<number, LuaMap<number, number>>");
    expect(out).not.toContain("Record<string | number, unknown>");
  });

  test("model AABB returns recover an object and an object-valued mapping", () => {
    const module = parseDefoldApiDoc(modelDoc);
    const out = emitDeclarations({
      ...module,
      functions: [
        requireFunction(module, "model.get_aabb"),
        requireFunction(module, "model.get_mesh_aabb"),
      ],
    });
    expect(out).toContain(
      "function get_aabb(url: string | Hash | Url): { min: Vector3; max: Vector3 };",
    );
    expect(out).toContain(
      "function get_mesh_aabb(url: string | Hash | Url): LuaMap<Hash, { min: Vector3; max: Vector3 }>;",
    );
  });

  test("get_text_metrics recovers its return as a metrics object while the options param stays parser-recovered", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const out = emitDeclarations({
      ...module,
      functions: [requireFunction(module, "resource.get_text_metrics")],
    });
    const line = out.split("\n").find((l) => l.includes("function get_text_metrics(")) ?? "";
    expect(line).toContain(
      "{ width: number; height: number; max_ascent: number; max_descent: number }",
    );
    expect(line).not.toContain("Record<string | number, unknown>");
    expect(line).toContain(
      "options?: { width?: number; leading?: number; tracking?: number; line_break?: boolean }",
    );
  });

  test("iap finish/acknowledge take the listener's transaction and buy recovers its options bag", () => {
    const module = parseDefoldApiDoc(iapDoc);
    const out = emitDeclarations({
      ...module,
      functions: [
        requireFunction(module, "iap.finish"),
        requireFunction(module, "iap.acknowledge"),
        requireFunction(module, "iap.buy"),
      ],
    });
    const transaction = "Parameters<Parameters<typeof set_listener>[0]>[1]";
    expect(out).toContain(`function finish(transaction: ${transaction}): void;`);
    expect(out).toContain(`function acknowledge(transaction: ${transaction}): void;`);
    expect(out).toContain(
      "function buy(id: string, options?: { request_id?: string; token?: string }): void;",
    );
  });

  test("push.schedule recovers its notification_settings bag while register recovers a number[]", () => {
    const module = parseDefoldApiDoc(pushDoc);
    const out = emitDeclarations({
      ...module,
      functions: [
        requireFunction(module, "push.schedule"),
        requireFunction(module, "push.register"),
      ],
    });
    expect(out).toContain(
      "notification_settings: { action?: string; badge_count?: number; priority?: number }",
    );
    expect(out).toContain("notifications: number[]");
  });

  test("profiler.view_recorded_frame recovers its frame_index option bag", () => {
    const module = parseDefoldApiDoc(profilerDoc);
    const out = emitDeclarations({
      ...module,
      functions: [requireFunction(module, "profiler.view_recorded_frame")],
    });
    expect(out).toContain(
      "function view_recorded_frame(frame_index: { distance?: number; frame?: number }): void;",
    );
    expect(out).not.toContain("Record<string | number, unknown>");
  });

  test("collectionproxy.get_resources recovers a string[] return", () => {
    const module = parseDefoldApiDoc(collectionproxyDoc);
    const out = emitDeclarations(
      {
        ...module,
        functions: [requireFunction(module, "collectionproxy.get_resources")],
      },
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain("function get_resources(collectionproxy: Url | string): string[];");
    expect(out).not.toContain("Record<string | number, unknown>");
  });

  test("render.predicate recovers a (string | Hash)[] tags param", () => {
    const module = parseDefoldApiDoc(renderDoc);
    const out = emitDeclarations(
      {
        ...module,
        functions: [requireFunction(module, "render.predicate")],
      },
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain(
      'function predicate(tags: (string | Hash)[]): Opaque<"render_predicate">;',
    );
    expect(out).not.toContain("Record<string | number, unknown>");
  });

  test("render.clear recovers a branded-constant-keyed map to the number | Vector4 clear-value union", () => {
    const module = parseDefoldApiDoc(renderDoc);
    const out = emitDeclarations(
      {
        ...module,
        functions: [requireFunction(module, "render.clear")],
      },
      {
        knownConstantFqns: new Set([
          "graphics.BUFFER_TYPE_COLOR0_BIT",
          "graphics.BUFFER_TYPE_DEPTH_BIT",
          "graphics.BUFFER_TYPE_STENCIL_BIT",
        ]),
      },
    );
    // The three documented keys reach the signature under their alias, so the
    // key set stays asserted through the declaration the same surface emits.
    expect(out).toContain(
      "type ClearBufferKey = typeof graphics.BUFFER_TYPE_COLOR0_BIT" +
        " | typeof graphics.BUFFER_TYPE_DEPTH_BIT" +
        " | typeof graphics.BUFFER_TYPE_STENCIL_BIT;",
    );
    expect(out).toContain(
      "function clear(buffers: LuaMap<render.ClearBufferKey, number | Vector4>): void;",
    );
    expect(out).not.toContain("Record<string | number, unknown>");
  });

  test("a single-token mapping key is unaffected by the key union split", () => {
    const module = parseDefoldApiDoc(computeDoc);
    const out = emitDeclarations({
      ...module,
      functions: [requireFunction(module, "compute.set_textures")],
    });
    expect(out).toContain("textures: LuaMap<string, Hash>");
    expect(out).not.toContain("LuaMap<string |");
  });
});

describe("nil-return typing", () => {
  function moduleOf(namespace: string, functions: ApiFunction[]): ApiModule {
    return {
      namespace,
      brief: "",
      description: "",
      functions,
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
  }

  test("a single return number | nil emits number | undefined; a nil-bearing param keeps its optional form", () => {
    const out = emitDeclarations(
      moduleOf("ns", [
        {
          name: "ns.load_previous",
          brief: "",
          description: "",
          parameters: [{ name: "slot", doc: "", types: ["number", "nil"], isOptional: false }],
          returnValues: [
            { name: "data", doc: "the data or nil", types: ["number", "nil"], isOptional: false },
          ],
        },
      ]),
    );
    expect(out).toContain("function load_previous(slot?: number): number | undefined;");
  });

  test("a multi-return maps each nil-bearing slot to T | undefined in declaration order", () => {
    const out = emitDeclarations(
      moduleOf("ns", [
        {
          name: "ns.get_parent",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            { name: "id", doc: "id or nil", types: ["hash", "nil"], isOptional: false },
            { name: "err", doc: "error or nil", types: ["string", "nil"], isOptional: false },
          ],
        },
      ]),
    );
    expect(out).toContain(
      "function get_parent(): LuaMultiReturn<[Hash | undefined, string | undefined]>;",
    );
  });

  test("a genuine any | nil return emits exactly unknown, not unknown | undefined", () => {
    const out = emitDeclarations(
      moduleOf("ns", [
        {
          name: "ns.raw",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "value",
              doc: "arbitrary value or nil",
              types: ["any", "nil"],
              isOptional: false,
            },
          ],
        },
      ]),
    );
    expect(out).toContain("function raw(): unknown;");
    expect(out).not.toContain("unknown | undefined");
  });
});

describe("socket handle method interfaces", () => {
  const SOCKET_HANDLE_INTERFACES = [
    "SocketClient",
    "SocketConnected",
    "SocketMaster",
    "SocketServer",
    "SocketUnconnected",
  ];
  const RECEIVERS = ["client", "connected", "master", "server", "unconnected"];
  const typeDeclarationNames = (out: string): string[] =>
    [...out.matchAll(/^ {2}(?:export )?(?:type|interface) ([A-Za-z_$][\w$]*)\b/gm)].map(
      (match) => match[1] as string,
    );

  // 1.13.1 declares TYPEDEFs named after the receivers (`client`); 1.13.2 names
  // them `socket_client` while its colon methods keep the receiver (`client:send`).
  for (const [shape, doc] of [
    ["1.13.1", socketDoc],
    ["1.13.2", socket1132Doc],
  ] as const) {
    test(`the ${shape} reference shape declares one Socket<Receiver> interface per handle`, () => {
      const out = emitDeclarations(parseDefoldApiDoc(doc));
      const names = typeDeclarationNames(out);
      for (const name of SOCKET_HANDLE_INTERFACES) {
        expect(names.filter((declared) => declared === name)).toEqual([name]);
        expect(out).toContain(`interface ${name} extends NonTable {`);
        expect(out).not.toContain(`type ${name} =`);
      }
      for (const receiver of RECEIVERS) {
        expect(names).not.toContain(receiver);
        expect(names).not.toContain(`socket_${receiver}`);
      }
      expect(out).toMatch(/interface SocketClient extends NonTable \{[\s\S]*?\n {4}send\(/);
      expect(out).toMatch(/interface SocketMaster extends NonTable \{[\s\S]*?\n {4}listen\(/);
    });
  }

  for (const [shape, doc] of [
    ["1.13.1", socketDoc],
    ["1.13.2", socket1132Doc],
  ] as const) {
    test(`the ${shape} reference shape signs one TYPEDEF per Socket<Receiver> interface`, () => {
      const signatures = emitSymbolSignatures(parseDefoldApiDoc(doc));
      const typedefs = signatures.filter((entry) => entry.identity.kind === "TYPEDEF");
      for (const [index, name] of SOCKET_HANDLE_INTERFACES.entries()) {
        const receiver = RECEIVERS[index] as string;
        const methods = signatures
          .filter(
            (entry) =>
              entry.identity.kind === "FUNCTION" && entry.identity.name.startsWith(`${receiver}:`),
          )
          .map((entry) => entry.tsSignature);
        expect(methods.length).toBeGreaterThan(0);
        expect(
          typedefs
            .filter((entry) => entry.identity.name === name)
            .map((entry) => entry.tsSignature),
        ).toEqual([`interface ${name} { ${methods.map((method) => `${method} `).join("")}}`]);
      }
      const names = typedefs.map((entry) => entry.identity.name);
      for (const receiver of RECEIVERS) expect(names).not.toContain(receiver);
    });
  }

  test("the 1.13.2 selectable union names the Socket<Receiver> interfaces", () => {
    const out = emitDeclarations(parseDefoldApiDoc(socket1132Doc));
    const selectable = out
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith("type SocketSelectable ="));
    expect(selectable).toStartWith(
      "type SocketSelectable = SocketMaster | SocketClient | SocketServer | SocketConnected | SocketUnconnected |",
    );
  });

  test("emits a method-bearing interface per receiver, replacing the Opaque handle brands", () => {
    const module = parseDefoldApiDoc(socketDoc);
    const out = emitDeclarations(module);

    // The handles are interfaces, not Opaque typedef aliases.
    expect(out).toContain("interface SocketClient extends NonTable {");
    expect(out).not.toContain('type client = Opaque<"client">');
    expect(out).not.toContain('type master = Opaque<"master">');
    expect(out).not.toContain('type unconnected = Opaque<"unconnected">');

    // The interface carries its documented methods; the final colon segment is
    // the emitted member name (no `function` keyword inside an interface).
    expect(out).toMatch(/interface SocketClient extends NonTable \{[\s\S]*?\n {4}send\(/);
    expect(out).toMatch(/interface SocketClient extends NonTable \{[\s\S]*?\n {4}close\(\): void;/);

    // server and connected exist only via colon methods (no TYPEDEF element), yet
    // are still emitted as interfaces.
    expect(out).toContain("interface SocketServer extends NonTable {");
    expect(out).toContain("interface SocketConnected extends NonTable {");

    // No leftover socket handle brands anywhere in the module.
    expect(out).not.toContain('Opaque<"client">');
    expect(out).not.toContain('Opaque<"master">');
    expect(out).not.toContain('Opaque<"server">');
    expect(out).not.toContain('Opaque<"connected">');
    expect(out).not.toContain('Opaque<"unconnected">');
  });

  test("factory returns and socket.select reference the receiver interfaces", () => {
    const module = parseDefoldApiDoc(socketDoc);
    const out = emitDeclarations(module);
    expect(out).toContain(
      "function connect(address: string, port: number, locaddr?: string, locport?: number, family?: string): LuaMultiReturn<[SocketClient | undefined, string | undefined]>;",
    );
    expect(out).toContain(
      "function tcp(): LuaMultiReturn<[SocketMaster | undefined, string | undefined]>;",
    );
    const socketHandles = "(SocketClient | SocketMaster | SocketUnconnected)[]";
    expect(out).toContain(
      `function select(recvt: ${socketHandles}, sendt: ${socketHandles}, timeout?: number): LuaMultiReturn<[${socketHandles}, ${socketHandles}, string | undefined]>;`,
    );
  });

  test("the 1.13.2 shape's factory returns and select results name the Socket<Receiver> interfaces", () => {
    const lines = emitDeclarations(parseDefoldApiDoc(socket1132Doc))
      .split("\n")
      .map((line) => line.trim());
    const line = (prefix: string) => lines.find((candidate) => candidate.startsWith(prefix));
    expect(line("function connect(")).toContain(
      "LuaMultiReturn<[SocketClient | undefined, string | undefined]>;",
    );
    expect(line("function tcp(")).toContain(
      "LuaMultiReturn<[SocketMaster | undefined, string | undefined]>;",
    );
    const socketHandles = "(SocketClient | SocketMaster | SocketUnconnected)[]";
    expect(line("function select(")).toContain(
      `LuaMultiReturn<[${socketHandles}, ${socketHandles}, string | undefined]>;`,
    );
  });

  test("collectHandleMethodGroups groups every well-formed colon method by receiver", () => {
    const module = parseDefoldApiDoc(socketDoc);
    const groups = collectHandleMethodGroups(module);
    expect([...groups.keys()].sort()).toEqual([
      "client",
      "connected",
      "master",
      "server",
      "unconnected",
    ]);
    const total = [...groups.values()].reduce((n, g) => n + g.length, 0);
    expect(total).toBe(55);
  });

  test("a colon function with a non-identifier segment stays dropped", () => {
    const groups = collectHandleMethodGroups({
      namespace: "socket",
      brief: "",
      description: "",
      functions: [
        {
          name: "client:send-now",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [],
          examples: "",
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    });
    expect(groups.size).toBe(0);
  });
});

describe("NESTED_FIELD_CURATIONS", () => {
  test("holds exactly the three atlas geometries entries, all the same member list", () => {
    const members = [
      { name: "vertices", types: ["table"], numberList: true },
      { name: "uvs", types: ["table"], numberList: true },
      { name: "indices", types: ["table"], numberList: true },
    ];
    expect([...NESTED_FIELD_CURATIONS].map(([key, { fields }]) => [key, fields])).toEqual([
      ["resource.set_atlas:param:table:geometries", members],
      ["resource.create_atlas:param:table:geometries", members],
      ["resource.get_atlas:return:data:geometries", members],
    ]);
  });

  test("injects the curated members onto the named field of an otherwise parser-recovered slot", () => {
    const parsed = [
      { name: "texture", types: ["string"] },
      { name: "geometries", types: ["table"] },
    ];
    const out = applyNestedFieldCurations("resource.set_atlas", "param", "table", parsed, PINNED);
    expect(out[0]).toEqual({ name: "texture", types: ["string"] });
    expect(out[1]).toEqual({
      name: "geometries",
      types: ["table"],
      isList: true,
      fields: [
        { name: "vertices", types: ["table"], numberList: true },
        { name: "uvs", types: ["table"], numberList: true },
        { name: "indices", types: ["table"], numberList: true },
      ],
    });
    // A new array is returned; the parser's input is never mutated.
    expect(parsed[1]).toEqual({ name: "geometries", types: ["table"] });
  });

  test("does nothing for an unkeyed slot", () => {
    const parsed = [{ name: "geometries", types: ["table"] }];
    expect(
      applyNestedFieldCurations("resource.set_texture", "param", "table", parsed, PINNED),
    ).toEqual(parsed);
  });

  test("keeps a parsed member list and appends only the members it lacks", () => {
    const parsed = [
      {
        name: "geometries",
        types: ["table"],
        fields: [
          { name: "id", types: ["string"] },
          { name: "uvs", types: ["table"], numberList: true },
        ],
      },
    ];
    const out = applyNestedFieldCurations(
      "resource.create_atlas",
      "param",
      "table",
      parsed,
      PINNED,
    );
    expect(out[0]?.fields?.map((field) => field.name)).toEqual([
      "id",
      "uvs",
      "vertices",
      "indices",
    ]);
  });

  test("drives the injection through emitDeclarations onto the three atlas slots", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const out = emitDeclarations(module, EVERY_PIN_HOLDS);
    const setLine = out.split("\n").find((l) => l.includes("function set_atlas(")) ?? "";
    const getLine = out.split("\n").find((l) => l.includes("function get_atlas(")) ?? "";
    expect(setLine).toContain(
      "geometries: [{ vertices: number[]; uvs: number[]; indices: number[] }, ...",
    );
    expect(getLine).toContain(
      "geometries: { vertices: number[]; uvs: number[]; indices: number[] }[]",
    );
    // create_atlas keeps its parser-grouped members and gains the arrays.
    const createLine = out.split("\n").find((l) => l.includes("function create_atlas")) ?? "";
    expect(createLine).toContain(
      "geometries: [{ id?: string; width?: number; height?: number; pivot_x?: number; pivot_y?: number; rotated?: boolean; vertices: number[]; uvs: number[]; indices: number[] }, ...",
    );
  });
});

describe("HOMOGENEOUS_ARRAY_SLOTS", () => {
  test("maps the four primitive slots unchanged, the id-array slots, and the push.register constant array", () => {
    expect(HOMOGENEOUS_ARRAY_SLOTS.get("buffer.set_metadata")).toBe("number");
    expect(HOMOGENEOUS_ARRAY_SLOTS.get("buffer.get_metadata")).toBe("number");
    expect(HOMOGENEOUS_ARRAY_SLOTS.get("vmath.vector")).toBe("number");
    expect(HOMOGENEOUS_ARRAY_SLOTS.get("sound.get_groups")).toBe("hash");
    expect(HOMOGENEOUS_ARRAY_SLOTS.get("iap.list")).toBe("string");
    expect(HOMOGENEOUS_ARRAY_SLOTS.get("push.register")).toBe("number");
    expect(HOMOGENEOUS_ARRAY_SLOTS.get("camera.get_cameras")).toBe("url");
    // The gets above name every slot in the map; the size is what makes that an
    // exhaustive enumeration — a `.get` check cannot see an added eighth slot.
    expect(HOMOGENEOUS_ARRAY_SLOTS.size).toBe(7);
  });

  function moduleOf(namespace: string, functions: ApiFunction[]): ApiModule {
    return {
      namespace,
      brief: "",
      description: "",
      functions,
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
  }

  test("set_metadata values emit a non-empty number list, vmath.vector emits number[], get_groups returns Hash[]", () => {
    const out = emitDeclarations(
      moduleOf("buffer", [
        {
          name: "buffer.set_metadata",
          brief: "",
          description: "",
          parameters: [
            {
              name: "values",
              doc: "actual metadata, an array of numeric values",
              types: ["table"],
              isOptional: false,
            },
            { name: "value_type", doc: "", types: ["number"], isOptional: false },
          ],
          returnValues: [],
        },
      ]),
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain("function set_metadata(values: [number, ...number[]], value_type: ");

    const vmathOut = emitDeclarations(
      moduleOf("vmath", [
        {
          name: "vmath.vector",
          brief: "",
          description: "",
          parameters: [{ name: "t", doc: "table of numbers", types: ["table"], isOptional: false }],
          returnValues: [],
        },
      ]),
    );
    expect(vmathOut).toContain("function vector(t: number[]): void;");

    const soundOut = emitDeclarations(
      moduleOf("sound", [
        {
          name: "sound.get_groups",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "groups",
              doc: "table of mixer group names",
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ]),
    );
    expect(soundOut).toContain("function get_groups(): Hash[];");
  });

  test("get_metadata's table | nil return emits the number[] member on the union path", () => {
    const out = emitDeclarations(
      moduleOf("buffer", [
        {
          name: "buffer.get_metadata",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "values",
              doc: "table of metadata values or nil if the entry does not exist",
              types: ["table", "nil"],
              isOptional: false,
            },
          ],
        },
      ]),
    );
    expect(out).toContain("number[] | undefined");
  });

  test("iap.list emits the ids param as string[]", () => {
    const out = emitDeclarations(
      moduleOf("iap", [
        {
          name: "iap.list",
          brief: "",
          description: "",
          parameters: [
            {
              name: "ids",
              doc: "table (array) of identifiers to get products from",
              types: ["table"],
              isOptional: false,
            },
            { name: "callback", doc: "result callback", types: ["function"], isOptional: false },
          ],
          returnValues: [],
        },
      ]),
    );
    expect(out).toContain("ids: string[]");
  });

  // DeleteGOTable walks any table's values, so both upstream spellings of the
  // id list (the prose `table` and 1.13.2's typed array) reach the same arm.
  for (const listToken of ["table", "(string|hash|url)[]"]) {
    test(`go.delete's ${listToken} id list emits an id array or any table of ids`, () => {
      const out = emitDeclarations(
        moduleOf("go", [
          {
            name: "go.delete",
            brief: "",
            description: "",
            parameters: [
              {
                name: "id",
                doc: "optional id or table of id's of the instance(s) to delete",
                types: ["string", "hash", "url", listToken],
                isOptional: true,
              },
            ],
            returnValues: [],
          },
        ]),
        { ...EVERY_PIN_HOLDS, urlParameters: urlParameterTable as UrlParameterTable },
      );
      // The committed table classifies the slot `game-object`, and both arms follow it.
      expect(out).toContain(
        "(SceneGameObjectAddress | Hash | Url)[] | LuaPairsIterable<AnyNotNil, SceneGameObjectAddress | Hash | Url>",
      );
    });
  }

  test("a table slot on an element absent from HOMOGENEOUS_ARRAY_SLOTS still emits the opaque table type", () => {
    const out = emitDeclarations(
      moduleOf("buffer", [
        {
          name: "buffer.other",
          brief: "",
          description: "",
          parameters: [{ name: "t", doc: "some table", types: ["table"], isOptional: false }],
          returnValues: [],
        },
      ]),
    );
    expect(out).toContain("function other(t: PlainTable): void;");
  });
});

describe("camera/font residual fidelity recovery", () => {
  function moduleOf(namespace: string, functions: ApiFunction[]): ApiModule {
    return {
      namespace,
      brief: "",
      description: "",
      functions,
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
  }

  test("camera.get_cameras emits Url[] for its homogeneous URL array return", () => {
    const out = emitDeclarations(
      moduleOf("camera", [
        {
          name: "camera.get_cameras",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "cameras",
              doc: "a table with all camera URLs",
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ]),
    );
    expect(out).toContain("function get_cameras(): Url[];");
    expect(out).not.toContain("Record<string | number, unknown>");
  });

  test("font.get_info emits the curated object with a fonts array and a single top-level path", () => {
    const out = emitDeclarations(
      moduleOf("font", [
        {
          name: "font.get_info",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            { name: "info", doc: "the information table", types: ["table"], isOptional: false },
          ],
        },
      ]),
    );
    expect(out).toContain(
      "function get_info(): { path: Hash; fonts: { path: string; path_hash: Hash }[] };",
    );
    expect(out).not.toContain("Record<string | number, unknown>");
  });

  test("a camera setter emits its leading interior-optional camera param as Url | number | undefined", () => {
    const out = emitDeclarations(
      moduleOf("camera", [
        {
          name: "camera.set_fov",
          brief: "",
          description: "",
          parameters: [
            {
              name: "camera",
              doc: "camera id",
              types: ["url", "number", "nil"],
              isOptional: false,
            },
            { name: "fov", doc: "the field of view.", types: ["number"], isOptional: false },
          ],
          returnValues: [],
        },
      ]),
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain(
      "function set_fov(camera: Url | number | string | Hash | undefined, fov: number): void;",
    );
  });

  test("a trailing-optional camera param keeps the ? form, no | undefined", () => {
    const out = emitDeclarations(
      moduleOf("camera", [
        {
          name: "camera.get_fov",
          brief: "",
          description: "",
          parameters: [
            {
              name: "camera",
              doc: "camera id",
              types: ["url", "number", "nil"],
              isOptional: false,
            },
          ],
          returnValues: [],
        },
      ]),
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain("function get_fov(camera?: Url | number | string | Hash): void;");
    expect(out).not.toContain("| undefined");
  });
});

describe("slot-level array-of-object recovery", () => {
  function moduleOf(namespace: string, functions: ApiFunction[]): ApiModule {
    return {
      namespace,
      brief: "",
      description: "",
      functions,
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
  }

  const fieldList =
    '<dl><dt><code>a</code></dt><dd><span class="type">string</span> a field</dd>' +
    '<dt><code>n</code></dt><dd><span class="type">number</span> n field</dd></dl>';

  test("SLOT_LEVEL_LIST_PROSE matches array/list markers", () => {
    expect(SLOT_LEVEL_LIST_PROSE.test("an array of tables")).toBe(true);
    expect(SLOT_LEVEL_LIST_PROSE.test("a list of things")).toBe(true);
    expect(
      SLOT_LEVEL_LIST_PROSE.test("A table of tables, where each entry contains info about the X:"),
    ).toBe(true);
    expect(SLOT_LEVEL_LIST_PROSE.test("a single table")).toBe(false);
  });

  test("table-of-tables prose before the field list wraps the recovered object in []", () => {
    const out = emitDeclarations(
      moduleOf("demo", [
        {
          name: "demo.f",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "r",
              doc: `A table of tables, where each entry: ${fieldList}`,
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ]),
    );
    expect(out).toContain("function f(): { a: string; n: number }[];");
  });

  test("compute records-collection getters emit arrays of records", () => {
    const module = parseDefoldApiDoc(computeDoc);
    const out = emitDeclarations({
      ...module,
      functions: [
        requireFunction(module, "compute.get_constants"),
        requireFunction(module, "compute.get_samplers"),
        requireFunction(module, "compute.get_textures"),
      ],
    });
    expect(out).toContain(
      "function get_constants(path: Hash | string): { name: Hash; type: number; value: Vector4 | Matrix4 }[];",
    );
    expect(out).toContain(
      "function get_samplers(path: Hash | string): { name: Hash; u_wrap: number; v_wrap: number; min_filter: number; mag_filter: number; max_anisotropy: number }[];",
    );
    expect(out).toContain(
      "function get_textures(path: Hash | string): { path: Hash; handle: Hash; width: number; height: number; depth: number; mipmaps: number; type: number; flags: number }[];",
    );
  });

  test("material records-collection getters emit arrays of records, textures a slot-keyed map", () => {
    const module = parseDefoldApiDoc(materialDoc);
    const out = emitDeclarations(
      {
        ...module,
        functions: [
          requireFunction(module, "material.get_constants"),
          requireFunction(module, "material.get_samplers"),
          requireFunction(module, "material.get_textures"),
          requireFunction(module, "material.get_vertex_attributes"),
        ],
      },
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain(
      "function get_constants(path: Hash | string): { name: Hash; type: number; value: Vector4 | Matrix4 }[];",
    );
    expect(out).toContain(
      "function get_samplers(path: Hash | string): { name: Hash; u_wrap: number; v_wrap: number; min_filter: number; mag_filter: number; max_anisotropy: number }[];",
    );
    expect(out).toContain(
      "function get_textures(path: Hash | string): LuaMap<number, { path: Hash; handle: Hash; width: number; height: number; depth: number; mipmaps: number; type: number; flags: number }>;",
    );
    expect(out).toContain(
      "function get_vertex_attributes(path: Hash | string): { name: Hash; value: Vector4 | Vector3 | Matrix4 | number | number[]; normalize: boolean; data_type: number; coordinate_space: number; semantic_type: number }[];",
    );
    const lines = out.split("\n");
    const at = lines.findIndex((line) => line.includes("function get_textures("));
    let start = at;
    while (start > 0 && lines[start]?.trim() !== "/**") start -= 1;
    const doc = lines.slice(start, at).join("\n");
    expect(doc.slice(doc.indexOf("@returns"))).toContain(
      "Keyed by sampler slot from 1; a slot with no texture has no entry, so iterate with `for (const [slot, info] of textures)`.",
    );
  });

  test("array prose before the field list wraps the recovered object in []", () => {
    const out = emitDeclarations(
      moduleOf("demo", [
        {
          name: "demo.f",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "r",
              doc: `an array of tables. ${fieldList}`,
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ]),
    );
    expect(out).toContain("function f(): { a: string; n: number }[];");
  });

  test("control: plain slot prose with the identical field list stays unwrapped", () => {
    const out = emitDeclarations(
      moduleOf("demo", [
        {
          name: "demo.f",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            { name: "r", doc: `a single table. ${fieldList}`, types: ["table"], isOptional: false },
          ],
        },
      ]),
    );
    expect(out).toContain("function f(): { a: string; n: number };");
    expect(out).not.toContain("{ a: string; n: number }[]");
  });

  test("scoping guard: a list marker inside a field's <dd> does not wrap the slot", () => {
    const out = emitDeclarations(
      moduleOf("demo", [
        {
          name: "demo.f",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [
            {
              name: "r",
              doc: '<dl><dt><code>a</code></dt><dd><span class="type">string</span> a list of names</dd></dl>',
              types: ["table"],
              isOptional: false,
            },
          ],
        },
      ]),
    );
    expect(out).toContain("function f(): { a: string };");
    expect(out).not.toContain("{ a: string }[]");
  });

  test("real sys.get_ifaddrs return emits the field object array", () => {
    const module = parseDefoldApiDoc(sysDoc);
    const out = emitDeclarations(module);
    expect(out).toContain(
      "function get_ifaddrs(): { name: string; address?: string; mac?: string; up: boolean; running: boolean }[];",
    );
  });

  test("a one-level nested function emits a namespace block keyed by its final segment", () => {
    const module: ApiModule = {
      namespace: "sock",
      brief: "",
      description: "",
      functions: [
        {
          name: "sock.gettime",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [{ name: "", doc: "", types: ["number"], isOptional: false }],
        },
        {
          name: "sock.dns.toip",
          brief: "",
          description: "",
          parameters: [{ name: "address", doc: "", types: ["string"], isOptional: false }],
          returnValues: [{ name: "", doc: "", types: ["string"], isOptional: false }],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("  function gettime(): number;");
    expect(out).toContain("  namespace dns {");
    expect(out).toContain("    function toip(address: string): string;");
    expect(out).not.toContain("function dns.toip");
  });

  test("a nested VARIABLE and a two-level member emit under their own namespaces", () => {
    const module: ApiModule = {
      namespace: "sock",
      brief: "",
      description: "",
      functions: [
        {
          name: "sock.a.b.c",
          brief: "",
          description: "",
          parameters: [{ name: "opts", doc: "", types: ["table"], isOptional: false }],
          returnValues: [{ name: "", doc: "", types: ["string"], isOptional: false }],
        },
      ],
      variables: [
        { name: "sock.GROUP.MEMBER", brief: "", description: "", types: ["string"] },
        { name: "sock.OUTER.INNER.LEAF", brief: "", description: "", types: ["number"] },
      ],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("  namespace GROUP {\n    const MEMBER: string;\n  }");
    expect(out).toContain(
      "  namespace OUTER {\n    namespace INNER {\n      const LEAF: number;\n    }\n  }",
    );
    expect(out).toContain(
      "  namespace a {\n    namespace b {\n" +
        "      function c(opts: PlainTable): string;\n    }\n  }",
    );
  });

  test("a nested VARIABLE with no documented type emits unknown and keeps its brief as JSDoc", () => {
    const module: ApiModule = {
      namespace: "sock",
      brief: "",
      description: "",
      functions: [],
      variables: [
        {
          name: "sock.GROUP.MEMBER",
          brief: "<code>&quot;m&quot;</code>",
          description: "",
          types: [],
        },
      ],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain(
      '  namespace GROUP {\n    /**\n     * `"m"`\n     */\n    const MEMBER: unknown;\n  }',
    );
  });

  test("a VARIABLE the ref-doc leaves untyped takes its VARIABLE_TYPE_OVERRIDES type", () => {
    const module: ApiModule = {
      namespace: "editor",
      brief: "",
      description: "",
      functions: [],
      variables: [{ name: "editor.platform", brief: "", description: "", types: [] }],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(
      '  const platform: "x86_64-win32" | "x86_64-macos" | "arm64-macos" | "x86_64-linux";',
    );
  });

  test("each VARIABLE_TYPE_OVERRIDES entry fills a variable the default ref-doc leaves untyped", () => {
    const editor = parseDefoldApiDoc(
      JSON.parse(
        readFileSync(
          join(import.meta.dir, "..", "fixtures", "defold-1.13.2", "editor_doc.json"),
          "utf8",
        ),
      ),
    );
    for (const name of VARIABLE_TYPE_OVERRIDES.keys()) {
      const variable = editor.variables.find((v) => v.name === name);
      expect({ name, types: variable?.types }).toEqual({ name, types: [] });
    }
  });

  test("a nested member named `enum` is recovered through the alias escape", () => {
    const module: ApiModule = {
      namespace: "sock",
      brief: "",
      description: "",
      functions: [
        {
          name: "sock.schema.enum",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [{ name: "", doc: "", types: ["string"], isOptional: false }],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain("    function _enum(): string;");
    expect(out).toContain("    export { _enum as enum };");
    expect(out).not.toContain("function enum(");
  });

  test("a member three levels deep or under a non-identifier segment is still dropped", () => {
    const module: ApiModule = {
      namespace: "sock",
      brief: "",
      description: "",
      functions: [
        {
          name: "sock.a.b.c.d",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [],
        },
        {
          name: "sock.9bad.x",
          brief: "",
          description: "",
          parameters: [],
          returnValues: [],
        },
      ],
      variables: [
        { name: "sock.P.Q.R.S", brief: "", description: "", types: ["string"] },
        { name: "sock.9bad.V", brief: "", description: "", types: ["string"] },
      ],
      constants: [],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).not.toContain("namespace a ");
    expect(out).not.toContain("namespace P ");
    expect(out).not.toContain("namespace 9bad");
    expect(out).not.toContain("function d(");
    expect(out).not.toContain("function x(");
    expect(out).not.toContain("const S:");
    expect(out).not.toContain("const V:");
  });

  test("socket.dns.toip emits under a nested namespace with its FQN-resolved multi-return", () => {
    const module = parseDefoldApiDoc(socketDoc);
    const out = emitDeclarations(module);
    expect(out).toContain("  namespace dns {");
    const toipLine = out.split("\n").find((line) => line.includes("function toip("));
    expect(toipLine).toBeDefined();
    // toip documents two returns; the return resolves through the full
    // `socket.dns.toip` element name, so it emits the same multi-return tuple it
    // would at the top level rather than a dropped/void signature.
    expect(toipLine).toContain("LuaMultiReturn<[");
    expect(toipLine).not.toContain(": void");
  });
});

describe("correctedParamTypeTokens", () => {
  test("a binding-pinned addition applies only with the binding's evidence", () => {
    expect(
      correctedParamTypeTokens(
        "collectionproxy.get_resources",
        "collectionproxy",
        ["url"],
        EVERY_PIN_HOLDS.bindingEvidence,
      ),
    ).toEqual(["url", "string"]);
    expect(
      correctedParamTypeTokens(
        "collectionproxy.get_resources",
        "collectionproxy",
        ["url"],
        new Set(),
      ),
    ).toEqual(["url"]);
  });

  test("a removal drops the removed token from the ref-doc tokens", () => {
    expect(
      correctedParamTypeTokens(
        "factory.create",
        "url",
        ["string", "hash", "url"],
        EVERY_PIN_HOLDS.bindingEvidence,
      ),
    ).toEqual(["string", "url"]);
  });

  test("a slot with no correction keeps its tokens", () => {
    expect(
      correctedParamTypeTokens(
        "go.get_position",
        "id",
        ["string", "hash", "url"],
        EVERY_PIN_HOLDS.bindingEvidence,
      ),
    ).toEqual(["string", "hash", "url"]);
  });
});

describe("url-parameter address retyping", () => {
  const committed = urlParameterTable as UrlParameterTable;

  function signatureLine(out: string, marker: string): string {
    const line = out.split("\n").find((candidate) => candidate.includes(marker));
    if (line === undefined) throw new Error(`no emitted line contains ${marker}`);
    return line.trim();
  }

  test("a classified game-object slot swaps only its string member for the address alias", () => {
    const module = parseDefoldApiDoc(goDoc);
    const out = emitDeclarations(module, { urlParameters: committed });
    expect(signatureLine(out, "function get_position(")).toBe(
      "export function get_position(id?: SceneGameObjectAddress | Hash | Url): Vector3;",
    );
  });

  test("omitting the table leaves every module byte-identical to an un-retyped emit", () => {
    for (const doc of [goDoc, modelDoc]) {
      const module = parseDefoldApiDoc(doc);
      expect(emitDeclarations(module)).toBe(emitDeclarations(module, { urlParameters: [] }));
    }
  });

  test("the class decides the alias — component and either are distinct types", () => {
    const module = parseDefoldApiDoc(goDoc);
    const table: UrlParameterTable = [
      { fqn: "go.get_position", parameter: "id", class: "component", source: "generated" },
      { fqn: "go.get_rotation", parameter: "id", class: "either", source: "generated" },
      { fqn: "go.get_scale", parameter: "id", class: "none", source: "generated" },
    ];
    const out = emitDeclarations(module, { urlParameters: table });
    expect(signatureLine(out, "function get_position(")).toContain(
      "id?: SceneComponentAddress | Hash | Url",
    );
    expect(signatureLine(out, "function get_rotation(")).toContain(
      "id?: SceneAddress | Hash | Url",
    );
    // Explicitly classified `none` is the default, so the slot is untouched.
    expect(signatureLine(out, "function get_scale(")).toContain("id?: string | Hash | Url");
  });

  test("a classified component slot takes the component alias and keeps Hash dropped", () => {
    const module = parseDefoldApiDoc(factory114Doc);
    const out = emitDeclarations(module, { ...EVERY_PIN_HOLDS, urlParameters: committed });
    // `factory.create#url` is classified `component`, and a PARAM_TYPE_CORRECTIONS
    // entry removes `Hash` from it: both apply to the one slot.
    expect(signatureLine(out, "function create(")).toStartWith(
      "function create(url: SceneComponentAddress | Url, position?: Vector3,",
    );
  });

  test("a correction-added string on a classified slot takes the address alias", () => {
    const module = parseDefoldApiDoc(collectionproxy1141Doc);
    const out = emitDeclarations(module, { ...EVERY_PIN_HOLDS, urlParameters: committed });
    // The ref-doc types `collectionproxy.get_resources#collectionproxy` as `url`
    // alone; a PARAM_TYPE_CORRECTIONS entry adds the `string` the engine takes,
    // and the committed table classifies the slot `component`.
    expect(signatureLine(out, "function get_resources(")).toBe(
      "function get_resources(collectionproxy: Url | SceneComponentAddress): string[];",
    );
  });

  test("a triple-typed slot the committed table leaves unclassified keeps its string member", () => {
    const module = parseDefoldApiDoc(modelDoc);
    const out = emitDeclarations(module, { ...EVERY_PIN_HOLDS, urlParameters: committed });
    // `model.get_mesh_enabled` carries the `string | hash | url` triple on its
    // mesh_id slot, and the table does not classify it: the triple alone must
    // not retype. Its `url` slot is classified `component`, so the same line
    // shows both outcomes. (`url` drops `Hash` and `mesh_id` drops `Url` through
    // PARAM_TYPE_CORRECTIONS.)
    expect(signatureLine(out, "function get_mesh_enabled(")).toBe(
      "function get_mesh_enabled(url: SceneComponentAddress | Url, mesh_id: string | Hash): boolean;",
    );
  });

  test("a classified node-id slot is inert — only the address classes have an alias", () => {
    const module = parseDefoldApiDoc(guiDoc);
    const out = emitDeclarations(module, { urlParameters: committed });
    // `gui.get_node#id` is classified `gui-node` in the committed table, and the
    // alias map is a lookup: an unmapped class must retype nothing.
    expect(signatureLine(out, "function get_node(")).toBe(
      'function get_node(id: string | Hash): Opaque<"node">;',
    );
    expect(out).not.toContain('SceneGameObjectAddress | Hash): Opaque<"node">');
  });

  test("a classified animation-id slot is inert, and so is its address companion", () => {
    const module = parseDefoldApiDoc(spriteDoc);
    const out = emitDeclarations(module, { urlParameters: committed });
    // `sprite.play_flipbook#id` is classified `animation` in the committed
    // table and names `url` as its address companion. Neither is in the alias
    // map, so the whole signature must emit exactly as it did unclassified.
    expect(signatureLine(out, "function play_flipbook(url")).toBe(
      "function play_flipbook(url: string | Hash | Url, id: string | Hash, " +
        "complete_function?: (self: unknown, message_id: Hash, message: { current_tile: number; id: Hash }, sender: Url) => void, " +
        "play_properties?: { offset?: number; playback_rate?: number }): void;",
    );
    expect(out).not.toContain("SceneComponentAddress");
  });

  test("a classified resource-path slot is inert — a fourth class widens nothing", () => {
    const module = parseDefoldApiDoc(resourceDoc);
    const out = emitDeclarations(module, { ...EVERY_PIN_HOLDS, urlParameters: committed });
    // `resource.atlas#path` is classified `resource-path` in the committed
    // table. The alias map is a partial record, so the slot keeps the plain
    // `string` the ref-doc declares.
    expect(signatureLine(out, "function atlas(")).toBe("function atlas(path?: string): Hash;");
    expect(out).not.toContain("SceneGameObjectAddress");
  });

  test("a classified config-key slot is inert — a fifth class widens nothing", () => {
    const module = parseDefoldApiDoc(sysDoc);
    const out = emitDeclarations(module, { urlParameters: committed });
    // `sys.get_config_string#key` is classified `config-key` in the committed
    // table. The alias map is a partial record, so the key keeps the plain
    // `string` the ref-doc declares.
    expect(signatureLine(out, "function get_config_string(")).toBe(
      "function get_config_string(key: string, default_value?: string): string;",
    );
    expect(out).not.toContain("SceneGameObjectAddress");
  });

  test("a classified action-id slot is inert — a sixth class widens nothing", () => {
    // The committed table records `action-id` only on the hand-authored `hash`
    // global, which no ref-doc module emits — so the class can only be held to
    // the emitter through a table that puts it on a generated slot. The slot
    // chosen carries the address triple, so an alias would be plainly visible.
    const module = parseDefoldApiDoc(goDoc);
    const table: UrlParameterTable = [
      {
        fqn: "go.get_position",
        parameter: "id",
        class: "action-id",
        comparedParameter: "action_id",
        source: "generated",
      },
    ];
    const out = emitDeclarations(module, { urlParameters: table });
    expect(signatureLine(out, "function get_position(")).toBe(
      "export function get_position(id?: string | Hash | Url): Vector3;",
    );
    expect(out).not.toContain("SceneGameObjectAddress");
  });

  test("emitSymbolSignatures retypes the same slots as the declaration", () => {
    const module = parseDefoldApiDoc(goDoc);
    const signatures = emitSymbolSignatures(module, { urlParameters: committed });
    const entry = signatures.find((candidate) => candidate.identity.name === "go.get_position");
    expect(entry?.tsSignature).toBe(
      "function get_position(id?: SceneGameObjectAddress | Hash | Url): Vector3;",
    );
  });
});

describe("nested member signature parity", () => {
  const nestedModule: ApiModule = {
    namespace: "sock",
    brief: "",
    description: "",
    functions: [
      {
        name: "sock.gettime",
        brief: "",
        description: "",
        parameters: [],
        returnValues: [{ name: "", doc: "", types: ["number"], isOptional: false }],
      },
      {
        name: "sock.dns.toip",
        brief: "",
        description: "",
        parameters: [{ name: "address", doc: "", types: ["string"], isOptional: false }],
        returnValues: [{ name: "", doc: "", types: ["string"], isOptional: false }],
      },
      {
        name: "sock.a.b.c",
        brief: "",
        description: "",
        parameters: [{ name: "opts", doc: "", types: ["table"], isOptional: false }],
        returnValues: [{ name: "", doc: "", types: ["string"], isOptional: false }],
      },
      {
        name: "sock.schema.enum",
        brief: "",
        description: "",
        parameters: [],
        returnValues: [{ name: "", doc: "", types: ["string"], isOptional: false }],
      },
      {
        name: "sock.deep.p.q.r",
        brief: "",
        description: "",
        parameters: [],
        returnValues: [{ name: "", doc: "", types: ["string"], isOptional: false }],
      },
      {
        name: "sock.9bad.x",
        brief: "",
        description: "",
        parameters: [],
        returnValues: [{ name: "", doc: "", types: ["string"], isOptional: false }],
      },
    ],
    variables: [
      { name: "sock.GROUP.MEMBER", brief: "", description: "", types: ["string"] },
      { name: "sock.OUTER.INNER.LEAF", brief: "", description: "", types: ["number"] },
    ],
    constants: [],
    properties: [],
    typedefs: [],
  };

  test("every signature the module emits appears verbatim in its declarations", () => {
    const declarations = emitDeclarations(nestedModule);
    const signatures = emitSymbolSignatures(nestedModule);
    const missing = signatures
      .filter((entry) => !declarations.includes(entry.tsSignature))
      .map((entry) => entry.tsSignature);
    expect(missing).toEqual([]);
  });

  test("the identity set covers each nested member by element name and stops at two levels", () => {
    const names = emitSymbolSignatures(nestedModule).map((entry) => entry.identity.name);
    expect(names).toContain("sock.dns.toip");
    expect(names).toContain("sock.a.b.c");
    expect(names).toContain("sock.GROUP.MEMBER");
    expect(names).toContain("sock.OUTER.INNER.LEAF");
    expect(names).toContain("sock.schema.enum");
    expect(names).not.toContain("sock.deep.p.q.r");
    expect(names).not.toContain("sock.9bad.x");
  });

  test("a nested reserved-name member signs as the aliased form the declaration carries", () => {
    const declarations = emitDeclarations(nestedModule);
    const entry = emitSymbolSignatures(nestedModule).find(
      (candidate) => candidate.identity.name === "sock.schema.enum",
    );
    expect(entry?.tsSignature).toBe("function _enum(): string;");
    expect(declarations).toContain("    function _enum(): string;");
    expect(declarations).not.toContain("function enum(");
  });
});

describe("per-slot rendered types", () => {
  // The constant FQNs the committed regen feeds `render`, so the curated slots
  // below emit the same branded text the artifact carries.
  const renderConstants = new Set([
    "graphics.BUFFER_TYPE_COLOR0_BIT",
    "graphics.BUFFER_TYPE_DEPTH_BIT",
    "graphics.BUFFER_TYPE_STENCIL_BIT",
    "graphics.STATE_DEPTH_TEST",
    "graphics.STATE_STENCIL_TEST",
    "graphics.STATE_BLEND",
    "graphics.STATE_ALPHA_TEST",
    "graphics.STATE_CULL_FACE",
    "graphics.STATE_POLYGON_OFFSET_FILL",
  ]);

  function slotsOf(
    doc: unknown,
    fqn: string,
    options?: Parameters<typeof emitSymbolSignatures>[1],
  ) {
    const module = parseDefoldApiDoc(doc as Parameters<typeof parseDefoldApiDoc>[0]);
    const entry = emitSymbolSignatures(module, options).find(
      (candidate) => candidate.identity.name === fqn,
    );
    if (entry === undefined) throw new Error(`no emitted signature for ${fqn}`);
    return entry;
  }

  test("a curated mapping slot reports the recovered LuaMap, not the opaque record", () => {
    const entry = slotsOf(renderDoc, "render.clear", { knownConstantFqns: renderConstants });
    const buffers = entry.slotTypes["param:0:buffers"]?.type;
    expect(buffers).toBe("LuaMap<render.ClearBufferKey, number | Vector4>");
    expect(buffers).not.toContain("Record<string | number, unknown>");
  });

  test("a documented-constant slot reports the brand union, not Opaque", () => {
    const entry = slotsOf(renderDoc, "render.enable_state", { knownConstantFqns: renderConstants });
    const state = entry.slotTypes["param:0:state"]?.type;
    expect(state).toBe(
      "Exclude<graphics.State, typeof graphics.STATE_ALPHA_TEST_SUPPORTED | typeof graphics.STATE_SCISSOR_TEST>",
    );
    expect(state).not.toContain('Opaque<"constant">');
  });

  test("a plain-token slot reports what the token map already yields", () => {
    const entry = slotsOf(goDoc, "go.get_id");
    expect(entry.slotTypes["param:0:path"]).toEqual({ type: "string", optional: true });
  });

  test("a return slot is reported, so Returns is covered and not only Parameters", () => {
    const entry = slotsOf(goDoc, "go.get_id");
    expect(entry.slotTypes["return:0:id"]).toEqual({ type: "Hash", optional: false });
  });

  test("two unnamed return slots stay distinct under the positional key", () => {
    const entry = slotsOf(pushDoc, "push.schedule");
    expect(entry.tsSignature).toContain("LuaMultiReturn<[number, string]>");
    expect(entry.slotTypes["return:0:"]?.type).toBe("number");
    expect(entry.slotTypes["return:1:"]?.type).toBe("string");
  });

  test("every reported slot type is a substring of that symbol's own signature", () => {
    const modules: [unknown, Parameters<typeof emitSymbolSignatures>[1]][] = [
      [renderDoc, { knownConstantFqns: renderConstants }],
      [goDoc, undefined],
      [pushDoc, undefined],
      [guiDoc, undefined],
      [sysDoc, undefined],
    ];
    const mismatches: string[] = [];
    for (const [doc, options] of modules) {
      const module = parseDefoldApiDoc(doc as Parameters<typeof parseDefoldApiDoc>[0]);
      for (const entry of emitSymbolSignatures(module, options)) {
        for (const [slot, { type }] of Object.entries(entry.slotTypes)) {
          if (!entry.tsSignature.includes(type)) {
            mismatches.push(`${entry.identity.name} ${slot}: ${type} not in ${entry.tsSignature}`);
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
  });
});

describe("component property type fidelity", () => {
  test("a property slot typed float emits number rather than unknown", () => {
    const module = parseDefoldApiDoc(camera113Doc);
    const out = emitDeclarations(module);
    expect(out).toContain("  interface Properties {");
    expect(out).toContain("    fov: number;");
    expect(out).toContain("    near_z: number;");
    expect(out).toContain("    aspect_ratio: number;");
  });

  test("no member of any generated properties interface is unknown", () => {
    const members = generatedPropertyMembers();
    expect(members.length).toBeGreaterThan(0);
    const unmapped = members.filter((member) => isTopLevelUnknown(member.node));
    expect(unmapped.map((member) => `${member.file}: ${member.name}`)).toEqual([]);
  });

  test("a union arm typed unknown is a finding while nested unknown stays faithful", () => {
    const module: ApiModule = {
      namespace: "probe",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [
        { name: "union_slot", types: ["float", "no_such_token"], brief: "", description: "" },
        { name: "table_slot", types: ["table"], brief: "", description: "" },
        { name: "function_slot", types: ["function"], brief: "", description: "" },
      ],
      typedefs: [],
    };
    const members = propertyMembersFromSource(emitDeclarations(module), "probe.d.ts");
    // The premise the classifier is graded against is the emitter's real output,
    // not an assumption about it: `unionFromTokens` has no `unknown`-absorption.
    expect(Object.fromEntries(members.map((member) => [member.name, member.type]))).toEqual({
      union_slot: "number | unknown",
      table_slot: "Record<string | number, unknown>",
      function_slot: "(...args: unknown[]) => unknown",
    });
    expect(
      members.filter((member) => isTopLevelUnknown(member.node)).map((member) => member.name),
    ).toEqual(["union_slot"]);
  });

  test("a corrected property emits its corrected type while an uncorrected sibling is untouched", () => {
    const module = parseDefoldApiDoc(sprite113Doc);
    const out = emitDeclarations(module);
    expect(out).toContain("    readonly frame_count: number;");
    expect(out).toContain("    readonly animation: Hash;");
    expect(out).toContain("    image: Hash;");
  });

  test("a correction reaches the signature ledger, not only the catalog", () => {
    const module = parseDefoldApiDoc(camera113Doc);
    const ledger = emitSymbolSignatures(module);
    const view = ledger.find(
      (entry) => entry.identity.kind === "PROPERTY" && entry.identity.name === "view",
    );
    const fov = ledger.find(
      (entry) => entry.identity.kind === "PROPERTY" && entry.identity.name === "fov",
    );
    expect(view?.tsSignature).toBe("readonly view: Matrix4;");
    expect(fov?.tsSignature).toBe("fov: number;");
  });

  test("a correction is namespace-scoped, so a same-named property elsewhere is untouched", () => {
    const module: ApiModule = {
      namespace: "label",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [{ name: "frame_count", types: ["hash"], brief: "", description: "" }],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain("    frame_count: Hash;");
  });

  test("a curated placeholder property expands to its bounded key set instead of its literal name", () => {
    const placeholder = (namespace: string): ApiModule => ({
      namespace,
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [{ name: "textureN", types: ["hash"], brief: "", description: "" }],
      typedefs: [],
    });
    const model = emitDeclarations(placeholder("model"));
    for (let unit = 0; unit <= 7; unit++) {
      expect(model).toContain(`    texture${unit}: Hash;`);
    }
    expect(model).not.toContain("texture8:");
    expect(model).not.toContain("[key:");
    expect(model).not.toContain("textureN:");
    const engine = emitDeclarations(placeholder("model"), {
      bindingEvidence: new Set([pinEvidenceKey("PROPERTY_KEY_RANGES", "model.textureN")]),
    });
    for (let unit = 0; unit <= 15; unit++) {
      expect(engine).toContain(`    texture${unit}: Hash;`);
    }
    expect(engine).not.toContain("texture16:");
    expect(engine).not.toContain("textureN:");
    const other = emitDeclarations(placeholder("label"));
    expect(other).toContain("    textureN: Hash;");
    expect(other).not.toContain("[key:");
    expect(other).not.toContain("texture0:");
  });
});

describe("documented constant slot expansion", () => {
  const brand = (fqn: string): string => `number & { readonly __brand: "${fqn}" }`;

  // The text a slot expanding to exactly `fqns` renders as. A set with an alias
  // row renders as the alias name, so the constants it expands to are only
  // visible in the alias declaration — which this asserts, in order, against the
  // same surface. Every caller keeps its full ordered FQN list either way.
  const union = (fqns: readonly string[], out?: string): string => {
    const alias = constantUnionAlias(fqns);
    if (alias === undefined) return fqns.map(brand).join(" | ");
    if (!("name" in alias)) return constantUnionSpelling(alias);
    const name = engineTypeName(alias.name);
    expect(out ?? guiOut).toContain(
      `type ${name} = ${fqns.map((fqn) => `typeof ${fqn}`).join(" | ")};`,
    );
    return `${alias.home}.${name}`;
  };

  function signatureLine(out: string, marker: string): string {
    const line = out.split("\n").find((candidate) => candidate.includes(marker));
    if (line === undefined) throw new Error(`no emitted line contains ${marker}`);
    return line.trim();
  }

  const gui = parseDefoldApiDoc(guiDoc);
  const guiOut = emitDeclarations(gui);
  const guiConstants = (prefix: string): string[] =>
    gui.constants
      .map((c) => c.name)
      .filter((name) => name.startsWith(prefix))
      .sort();

  test("a slot whose doc lists constants renders exactly those brands in doc order", () => {
    expect(signatureLine(guiOut, "function set_blend_mode(")).toBe(
      `function set_blend_mode(node: Opaque<"node">, blend_mode: ${union([
        "gui.BLEND_ALPHA",
        "gui.BLEND_ADD",
        "gui.BLEND_ADD_ALPHA",
        "gui.BLEND_MULT",
        "gui.BLEND_SCREEN",
      ])}): void;`,
    );
  });

  test("a wildcard expands to every constant with that prefix, beside the other tokens", () => {
    const easing = guiConstants("gui.EASING_");
    expect(easing).toContain("gui.EASING_INOUTQUAD");
    const line = signatureLine(guiOut, "function animate(");
    expect(line).toContain(`easing: ${union(easing)} | Vector, duration: number`);
    expect(line).toEndWith(
      `playback?: ${union([
        "gui.PLAYBACK_ONCE_FORWARD",
        "gui.PLAYBACK_ONCE_BACKWARD",
        "gui.PLAYBACK_ONCE_PINGPONG",
        "gui.PLAYBACK_LOOP_FORWARD",
        "gui.PLAYBACK_LOOP_BACKWARD",
        "gui.PLAYBACK_LOOP_PINGPONG",
      ])}): void;`,
    );
    expect(line).not.toContain('Opaque<"constant">');
  });

  test("a getter return expands to the same brands as its setter parameter", () => {
    const pivots = union([
      "gui.PIVOT_CENTER",
      "gui.PIVOT_N",
      "gui.PIVOT_NE",
      "gui.PIVOT_E",
      "gui.PIVOT_SE",
      "gui.PIVOT_S",
      "gui.PIVOT_SW",
      "gui.PIVOT_W",
      "gui.PIVOT_NW",
    ]);
    expect(signatureLine(guiOut, "function get_pivot(")).toBe(
      `function get_pivot(node: Opaque<"node">): ${pivots};`,
    );
    expect(signatureLine(guiOut, "function set_pivot(")).toBe(
      `function set_pivot(node: Opaque<"node">, pivot: ${pivots}): void;`,
    );
  });

  test("a slot whose doc names no constant borrows the documented sibling's constants", () => {
    const props = union(
      [
        "POSITION",
        "ROTATION",
        "EULER",
        "SCALE",
        "COLOR",
        "OUTLINE",
        "SHADOW",
        "SIZE",
        "FILL_ANGLE",
        "INNER_RADIUS",
        "LEADING",
        "TRACKING",
        "SLICE9",
      ].map((name) => `gui.PROP_${name}`),
    );
    // No engine evidence is supplied, so the binding-pinned PARAM_TYPE_CORRECTIONS
    // entry for this slot stays inert and the borrowed constants show.
    expect(signatureLine(guiOut, "function cancel_animations(")).toBe(
      `function cancel_animations(node: Opaque<"node">, property?: string | ${props}): void;`,
    );

    // The lender's skip rule withholds its declaration, not its doc.
    const withoutAnimate = emitDeclarations(
      { ...gui, functions: gui.functions.filter((fn) => fn.name !== "gui.animate") },
      { withheldFunctions: gui.functions.filter((fn) => fn.name === "gui.animate") },
    );
    expect(withoutAnimate).not.toContain("function animate(");
    expect(signatureLine(withoutAnimate, "function cancel_animations(")).toBe(
      `function cancel_animations(node: Opaque<"node">, property?: string | ${props}): void;`,
    );
  });

  test("a slot's own doc listing wins over a borrow entry keyed to it", () => {
    const module: ApiModule = {
      ...gui,
      functions: gui.functions.map((fn) =>
        fn.name === "gui.cancel_animations"
          ? {
              ...fn,
              parameters: fn.parameters.map((p) =>
                p.name === "property" ? { ...p, doc: "only <code>gui.PROP_COLOR</code>" } : p,
              ),
            }
          : fn,
      ),
    };
    expect(signatureLine(emitDeclarations(module), "function cancel_animations(")).toBe(
      `function cancel_animations(node: Opaque<"node">, property?: string | string & { readonly __brand: "gui.PROP_COLOR" }): void;`,
    );
  });

  test("a family entry types a slot whose prose names nothing but whose example does", () => {
    const buffer = parseDefoldApiDoc(bufferDoc);
    const out = emitDeclarations(buffer, EVERY_PIN_HOLDS);
    const valueTypes = union(
      buffer.constants
        .map((c) => c.name)
        .filter((name) => name.startsWith("buffer.VALUE_TYPE_"))
        .sort(),
      out,
    );
    expect(signatureLine(out, "function set_metadata(")).toEndWith(
      `value_type: Exclude<${valueTypes}, typeof buffer.VALUE_TYPE_INT64 | typeof buffer.VALUE_TYPE_UINT64>): void;`,
    );
    expect(signatureLine(out, "function get_metadata(")).toEndWith(
      `LuaMultiReturn<[number[] | undefined, ${valueTypes} | undefined]>;`,
    );
  });

  test("a residual slot keeps the generic constant, and an unknown doc FQN adds nothing", () => {
    expect(signatureLine(guiOut, "function new_texture(")).toContain(
      'type: string | Opaque<"constant">, buffer: string',
    );
    const undeclared = emitDeclarations(
      parseDefoldApiDoc({
        info: { namespace: "vendor", brief: "", description: "" },
        elements: [
          {
            type: "FUNCTION",
            name: "vendor.get_provider_id",
            description: "Get the current provider",
            parameters: [],
            returnvalues: [
              {
                name: "provider_id",
                doc: "one of the following values\n- `vendor.PROVIDER_ID_GOOGLE`\n- `vendor.PROVIDER_ID_APPLE`",
                types: ["constant"],
              },
            ],
          },
        ],
      } as Parameters<typeof parseDefoldApiDoc>[0]),
    );
    expect(signatureLine(undeclared, "function get_provider_id(")).toBe(
      'function get_provider_id(): Opaque<"constant">;',
    );
    const iap = emitDeclarations(parseDefoldApiDoc(iapDoc));
    expect(signatureLine(iap, "function get_provider_id(")).toBe(
      `function get_provider_id(): ${[
        "iap.PROVIDER_ID_GOOGLE",
        "iap.PROVIDER_ID_AMAZON",
        "iap.PROVIDER_ID_APPLE",
        "iap.PROVIDER_ID_FACEBOOK",
      ]
        .map(brand)
        .join(" | ")};`,
    );
  });

  test("the signature ledger carries the same expansion", () => {
    const ledger = emitSymbolSignatures(gui);
    const entry = ledger.find((candidate) => candidate.identity.name === "gui.set_blend_mode");
    expect(entry?.tsSignature).toContain("blend_mode: gui.Blend");
    expect(entry?.tsSignature).toBe(signatureLine(guiOut, "function set_blend_mode("));
  });
});

describe("return-side optionality corrections", () => {
  const sys = parseDefoldApiDoc(sysDoc);
  const b2d = parseDefoldApiDoc(b2dDoc);

  function signatureLine(out: string, marker: string): string {
    const line = out.split("\n").find((candidate) => candidate.includes(marker));
    if (line === undefined) throw new Error(`no emitted line contains ${marker}`);
    return line.trim();
  }

  const SYS_INFO_STRINGS = [
    "device_model",
    "manufacturer",
    "system_name",
    "system_version",
    "api_version",
    "language",
    "device_language",
    "territory",
    "device_ident",
    "user_agent",
  ];

  test("sys.get_sys_info emits every field required, the platform-gated ones included", () => {
    const line = signatureLine(emitDeclarations(sys), "function get_sys_info(");
    for (const field of SYS_INFO_STRINGS) {
      expect(line).toContain(`${field}: string`);
      expect(line).not.toContain(`${field}?:`);
    }
    expect(line).toContain("gmt_offset: number");
    expect(line).not.toContain("gmt_offset?:");
  });

  test("the sys.sys_info struct keeps the members upstream marks optional required", () => {
    const out = emitDeclarations(parseDefoldApiDoc(sys114Doc));
    const lines = out.split("\n");
    const start = lines.indexOf("  interface SysInfo {");
    expect(start).toBeGreaterThan(-1);
    const members = lines.slice(start, lines.indexOf("  }", start));
    for (const field of SYS_INFO_STRINGS) {
      expect(members).toContain(`    ${field}: string;`);
    }
  });

  test("sys.get_ifaddrs marks address and mac optional and leaves the rest required", () => {
    const line = signatureLine(emitDeclarations(sys), "function get_ifaddrs(");
    expect(line).toBe(
      "function get_ifaddrs(): { name: string; address?: string; mac?: string; up: boolean; running: boolean }[];",
    );
  });

  test("a correction naming a field the parser did not recover is a hard error", () => {
    expect(() =>
      applyFieldOptionalityCorrections("sys.get_ifaddrs", "return", "ifaddrs", [
        { name: "name", types: ["string"] },
      ]),
    ).toThrow(/sys\.get_ifaddrs:return:ifaddrs:address/);
  });

  test("a slot the corrections do not name passes through untouched", () => {
    const fields: TableField[] = [{ name: "name", types: ["string"] }];
    expect(applyFieldOptionalityCorrections("sys.open_url", "param", "attributes", fields)).toEqual(
      fields,
    );
  });

  test("a correction sets only presence, never the field's type", () => {
    const line = signatureLine(emitDeclarations(sys), "function get_ifaddrs(");
    expect(line).toContain("address?: string");
    expect(line).not.toContain("address?: string | undefined");
  });

  test("b2d.get_body carries the prose-documented nil alternative", () => {
    expect(signatureLine(emitDeclarations(b2d, EVERY_PIN_HOLDS), "function get_body(")).toBe(
      'function get_body(url: string | Url): Opaque<"b2Body"> | undefined;',
    );
  });

  test("a return correction leaves every sibling b2d return alone", () => {
    const out = emitDeclarations(b2d);
    expect(signatureLine(out, "function get_world(")).not.toContain("undefined");
  });

  test("the ray casts carry the prose-documented nil on a miss", () => {
    const shape = emitDeclarations(parseDefoldApiDoc(b2dShapeDoc), EVERY_PIN_HOLDS);
    for (const line of shape.split("\n").filter((l) => l.includes("function ray_cast("))) {
      expect(line.trim()).toEndWith("iterations: number } | undefined;");
    }
    const world = emitDeclarations(parseDefoldApiDoc(b2dWorldDoc), EVERY_PIN_HOLDS);
    const closest = world.split("\n").filter((l) => l.includes("function cast_ray_closest("));
    expect(closest).toHaveLength(2);
    for (const line of closest) expect(line.trim()).toEndWith("leaf_visits: number } | undefined;");
  });

  test("a binding-pinned correction applies only where the binding evidence holds its key", () => {
    const factory = parseDefoldApiDoc(factory114Doc);
    const evidence = new Set([pinEvidenceKey("RETURN_TYPE_CORRECTIONS", "factory.create")]);
    expect(
      signatureLine(emitDeclarations(factory, { bindingEvidence: evidence }), "function create("),
    ).toEndWith("): Hash | undefined;");
    expect(signatureLine(emitDeclarations(factory), "function create(")).toEndWith("): Hash;");
    expect(
      signatureLine(
        emitDeclarations(factory, {
          bindingEvidence: new Set([pinEvidenceKey("RETURN_TYPE_CORRECTIONS", "factory.unload")]),
        }),
        "function create(",
      ),
    ).toEndWith("): Hash;");
  });

  describe("binding-pinned struct member additions", () => {
    const LIMIT = "graphics.adapter_limits:member:max_storage_buffers_per_stage";
    const FAMILY = "sys.interface_info:member:family";
    const LIMIT_LINE = pinEvidenceKey("STRUCT_MEMBER_ADDITIONS", LIMIT);
    const interfaceLines = (out: string, name: string): string[] => {
      const lines = out.split("\n");
      const start = lines.indexOf(`  interface ${name} {`);
      if (start === -1) throw new Error(`no interface ${name}`);
      return lines.slice(start, lines.indexOf("  }", start));
    };

    test("a member the binding pushes emits only where the evidence holds its key", () => {
      const graphics = parseDefoldApiDoc(graphics114Doc);
      expect(
        interfaceLines(
          emitDeclarations(graphics, { bindingEvidence: new Set([LIMIT_LINE]) }),
          "AdapterLimits",
        ),
      ).toContain("    max_storage_buffers_per_stage: number;");
      expect(interfaceLines(emitDeclarations(graphics), "AdapterLimits").join("\n")).not.toContain(
        "max_storage_buffers_per_stage",
      );
    });

    test("an optional addition keeps its literal type and its optionality", () => {
      expect(
        interfaceLines(
          emitDeclarations(parseDefoldApiDoc(sys114Doc), {
            bindingEvidence: new Set([pinEvidenceKey("STRUCT_MEMBER_ADDITIONS", FAMILY)]),
          }),
          "InterfaceInfo",
        ),
      ).toContain('    family?: "ipv4" | "ipv6";');
    });

    test("an addition the struct already declares throws, evidence or not", () => {
      const declared = {
        ...graphics114Doc,
        elements: graphics114Doc.elements.map((element) =>
          element.name === "graphics.adapter_limits"
            ? {
                ...element,
                members: [
                  ...(element.members ?? []),
                  { name: "max_storage_buffers_per_stage", doc: "", type: "integer" },
                ],
              }
            : element,
        ),
      };
      expect(() => emitDeclarations(parseDefoldApiDoc(declared))).toThrow(LIMIT);
      expect(() =>
        emitDeclarations(parseDefoldApiDoc(declared), { bindingEvidence: new Set([LIMIT_LINE]) }),
      ).toThrow(LIMIT);
    });
  });

  test("a nullable correction keeps each target's own base type", () => {
    const evidence = new Set([
      pinEvidenceKey("RETURN_TYPE_CORRECTIONS", "collectionproxy.set_collection"),
    ]);
    expect(
      signatureLine(
        emitDeclarations(parseDefoldApiDoc(collectionproxy114Doc), { bindingEvidence: evidence }),
        "function set_collection(",
      ),
    ).toEndWith("): LuaMultiReturn<[boolean, collectionproxy.Result | undefined]>;");
    expect(
      signatureLine(
        emitDeclarations(parseDefoldApiDoc(collectionproxy113Doc), { bindingEvidence: evidence }),
        "function set_collection(",
      ),
    ).toEndWith("): LuaMultiReturn<[boolean, number | undefined]>;");
  });

  test("a non-nullable correction drops the nil upstream declares", () => {
    const image = parseDefoldApiDoc(image114Doc);
    expect(
      signatureLine(
        emitDeclarations(image, {
          bindingEvidence: new Set([
            pinEvidenceKey("RETURN_TYPE_CORRECTIONS", "image.get_astc_header"),
          ]),
        }),
        "function get_astc_header(",
      ),
    ).toEndWith("): image.AstcHeader;");
    expect(signatureLine(emitDeclarations(image), "function get_astc_header(")).toEndWith(
      "): image.AstcHeader | undefined;",
    );
  });

  test("a slot-scoped correction rewrites one value of a multi-return", () => {
    expect(
      signatureLine(
        emitDeclarations(parseDefoldApiDoc(gui113Doc), EVERY_PIN_HOLDS),
        "function new_texture(",
      ),
    ).toEndWith("): LuaMultiReturn<[boolean, number | undefined]>;");
  });

  test("a declaration upstream files under another function's name is dropped", () => {
    const lines = emitDeclarations(parseDefoldApiDoc(b2dBody113Doc))
      .split("\n")
      .filter((l) => l.includes("function get_world_center("))
      .map((l) => l.trim());
    expect(lines).toEqual(['function get_world_center(body: Opaque<"b2Body">): Vector3;']);
  });
});

describe("TABLE_SLOT_FIELD_ADDITIONS", () => {
  test("holds exactly the runtime fields upstream omits from a slot it otherwise documents", () => {
    // The exact ordered addition keys. Each entry's own evidence is pinned on
    // the entry; this guards that no addition is silently added, removed, or
    // reordered — the shape the sibling TABLE_SLOT_CURATIONS suite asserts.
    expect([...TABLE_SLOT_FIELD_ADDITIONS.keys()]).toEqual(["resource.create_texture:param:table"]);
  });

  test("emits page_count beside the fields the ref-doc documents, addition last", () => {
    const out = emitDeclarations(parseDefoldApiDoc(resourceDoc), EVERY_PIN_HOLDS);
    expect(out).toContain(
      'function create_texture(path: string, table: { type: number; width: number; height: number; depth?: number; format: number; flags?: number; max_mipmaps?: number; compression_type?: number; page_count?: number }, buffer?: Opaque<"buffer"> & { length: LuaLengthMethod<number> }): Hash;',
    );
  });

  test("throws when the parse already recovered the field an addition supplies", () => {
    expect(() =>
      applyFieldAdditions(
        "resource.create_texture",
        "param",
        "table",
        [
          { name: "width", types: ["number"] },
          { name: "page_count", types: ["number"] },
        ],
        new Set(),
      ),
    ).toThrow("resource.create_texture:param:table:page_count");
  });
});

describe("CONSTANT_UNION_ALIASES", () => {
  // The emitted line carrying `needle`, so an assertion about one signature
  // cannot be satisfied by text from another.
  function lineWith(out: string, needle: string): string {
    const line = out.split("\n").find((l) => l.includes(needle));
    if (line === undefined) throw new Error(`no emitted line contains ${needle}`);
    return line;
  }

  function aliasRow(home: string, name: string) {
    const row = CONSTANT_UNION_ALIASES.find(
      (r) => r.home === home && "name" in r && r.name === name,
    );
    if (row === undefined) throw new Error(`no alias row ${home}.${name}`);
    return row;
  }

  test("every row carries a unique qualified name and a member set no other row repeats", () => {
    const names = CONSTANT_UNION_ALIASES.flatMap((r) =>
      "name" in r ? [`${r.home}.${r.name}`] : [],
    );
    expect(new Set(names).size).toBe(names.length);
    const sets = CONSTANT_UNION_ALIASES.map((r) => [...r.members].sort().join(","));
    expect(new Set(sets).size).toBe(sets.length);
    for (const row of CONSTANT_UNION_ALIASES) {
      expect(row.members.length).toBeGreaterThanOrEqual(2);
      expect(new Set(row.members).size).toBe(row.members.length);
    }
  });

  test("a slot whose member set matches a row emits the alias in place of the arms", () => {
    const out = emitDeclarations(parseDefoldApiDoc(guiDoc));
    const animate = lineWith(out, "function animate(");
    expect(animate).toContain("easing: gui.Easing | Vector");
    expect(animate).not.toContain('__brand: "gui.EASING_');
  });

  test("the alias is declared once in its home namespace, in the row's member order", () => {
    const out = emitDeclarations(parseDefoldApiDoc(guiDoc));
    const row = aliasRow("gui", "EASING");
    const expected = `  type Easing = ${row.members.map((m) => `typeof ${m}`).join(" | ")};`;
    expect(out.split("\n").filter((l) => l.trimStart().startsWith("type Easing ="))).toEqual([
      expected,
    ]);
  });

  test("a member set matching no row keeps the inline brand spelling", () => {
    const module: ApiModule = {
      namespace: "ns",
      brief: "",
      description: "",
      functions: [
        {
          name: "ns.play",
          brief: "",
          description: "",
          parameters: [{ name: "mode", doc: "", types: ["ns.FOO", "ns.BAR"], isOptional: false }],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [
        { name: "ns.FOO", brief: "", description: "" },
        { name: "ns.BAR", brief: "", description: "" },
      ],
      properties: [],
      typedefs: [],
    };
    const out = emitDeclarations(module);
    expect(out).toContain(
      'function play(mode: number & { readonly __brand: "ns.FOO" } | number & { readonly __brand: "ns.BAR" }): void;',
    );
    expect(out).not.toContain("type Mode =");
  });

  test("two subset rows of one parent each exclude their own complement, in the parent's order", () => {
    const out = emitDeclarations(parseDefoldApiDoc(guiDoc));
    const x = "Exclude<gui.Anchor, typeof gui.ANCHOR_BOTTOM | typeof gui.ANCHOR_TOP>";
    const y = "Exclude<gui.Anchor, typeof gui.ANCHOR_LEFT | typeof gui.ANCHOR_RIGHT>";
    expect(lineWith(out, "function get_xanchor(")).toContain(`): ${x};`);
    expect(lineWith(out, "function get_yanchor(")).toContain(`): ${y};`);
    expect(lineWith(out, "function set_xanchor(")).toContain(`anchor: ${x})`);
    expect(lineWith(out, "function set_yanchor(")).toContain(`anchor: ${y})`);
    expect(out.split("\n").filter((l) => l.trimStart().startsWith("type Anchor ="))).toHaveLength(
      1,
    );
    expect(out).not.toContain("type ANCHOR =");
    expect(out).not.toContain("type XAnchor =");
    expect(out).not.toContain("type YAnchor =");
  });

  test("a row whose home differs from its constants' namespace emits into the home", () => {
    const renderConstantFqns = new Set(parseDefoldApiDoc(graphicsDoc).constants.map((c) => c.name));
    const out = emitDeclarations(parseDefoldApiDoc(renderDoc), {
      knownConstantFqns: renderConstantFqns,
    });
    const row = aliasRow("render", "ClearBufferKey");
    expect(row.members.every((m) => m.startsWith("graphics."))).toBe(true);
    expect(out).toContain(
      `type ClearBufferKey = ${row.members.map((m) => `typeof ${m}`).join(" | ")};`,
    );
    expect(lineWith(out, "function clear(")).toContain("LuaMap<render.ClearBufferKey,");
  });

  test("each row also reaches the signature ledger as a TYPEDEF entry", () => {
    const ledger = emitSymbolSignatures(parseDefoldApiDoc(guiDoc));
    const row = aliasRow("gui", "EASING");
    const entry = ledger.find(
      (candidate) => candidate.identity.kind === "TYPEDEF" && candidate.identity.name === "Easing",
    );
    expect(entry?.identity.namespace).toBe("gui");
    expect(entry?.tsSignature).toBe(
      `type Easing = ${row.members.map((m) => `typeof ${m}`).join(" | ")};`,
    );
  });

  test("a graphics-homed row referenced from render emits into graphics, qualified at the use", () => {
    const graphicsConstantFqns = new Set(
      parseDefoldApiDoc(graphicsDoc).constants.map((c) => c.name),
    );
    const renderOut = emitDeclarations(parseDefoldApiDoc(renderDoc), {
      knownConstantFqns: graphicsConstantFqns,
    });
    expect(lineWith(renderOut, "function enable_state(")).toContain(
      "state: Exclude<graphics.State, typeof graphics.STATE_ALPHA_TEST_SUPPORTED | typeof graphics.STATE_SCISSOR_TEST>)",
    );
    expect(renderOut).not.toContain("type State =");
    const graphicsOut = emitDeclarations(parseDefoldApiDoc(graphicsDoc));
    const row = aliasRow("graphics", "STATE");
    expect(graphicsOut).toContain(
      `type State = ${row.members.map((m) => `typeof ${m}`).join(" | ")};`,
    );
    expect(graphicsOut).not.toContain("type STATE =");
  });
});

describe("subset constant unions", () => {
  const sourceAt = (...segments: string[]): ts.SourceFile => {
    const path = join(GENERATED_DIR, ...segments);
    return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  };

  function namespaceBodies(source: ts.SourceFile, home: string): ts.ModuleBlock[] {
    const out: ts.ModuleBlock[] = [];
    const visit = (node: ts.Node): void => {
      if (
        ts.isModuleDeclaration(node) &&
        node.name.text === home &&
        node.body !== undefined &&
        ts.isModuleBlock(node.body)
      ) {
        out.push(node.body);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return out;
  }

  function typeAliases(source: ts.SourceFile, home: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const body of namespaceBodies(source, home)) {
      for (const statement of body.statements) {
        if (ts.isTypeAliasDeclaration(statement)) {
          out.set(statement.name.text, statement.type.getText(source));
        }
      }
    }
    return out;
  }

  function parameterType(source: ts.SourceFile, home: string, fn: string, param: string): string {
    for (const body of namespaceBodies(source, home)) {
      for (const statement of body.statements) {
        if (!ts.isFunctionDeclaration(statement) || statement.name?.text !== fn) continue;
        const slot = statement.parameters.find((p) => p.name.getText(source) === param);
        if (slot?.type !== undefined) return slot.type.getText(source);
      }
    }
    throw new Error(`${source.fileName}: no ${home}.${fn} parameter ${param}`);
  }

  const isSubset = (row: ConstantUnionAlias): row is ConstantUnionSubsetRow => "parent" in row;
  const isNamed = (row: ConstantUnionAlias): row is ConstantUnionNamedRow => !isSubset(row);

  test("the default target spells each engine-narrowed setter as Exclude of the reference ENUM", () => {
    expect(parameterType(sourceAt("render.d.ts"), "render", "enable_state", "state")).toBe(
      "Exclude<graphics.State, typeof graphics.STATE_ALPHA_TEST_SUPPORTED | typeof graphics.STATE_SCISSOR_TEST>",
    );
    expect(parameterType(sourceAt("window.d.ts"), "window", "set_dim_mode", "mode")).toBe(
      "Exclude<window.Dimming, typeof window.DIMMING_UNKNOWN>",
    );
  });

  test("the default target names the easing and pie-bounds unions in PascalCase", () => {
    const guiAliases = typeAliases(sourceAt("gui.d.ts"), "gui");
    expect([...guiAliases.keys()]).toEqual(expect.arrayContaining(["Easing", "PieBounds"]));
    expect(guiAliases.has("EASING")).toBe(false);
    expect(guiAliases.has("PIEBOUNDS")).toBe(false);
    expect(parameterType(sourceAt("gui.d.ts"), "gui", "set_xanchor", "anchor")).toBe(
      "Exclude<gui.Anchor, typeof gui.ANCHOR_BOTTOM | typeof gui.ANCHOR_TOP>",
    );
  });

  test("an older target declares the parent in the reference's order and excludes from it", () => {
    const defaultPlayback = typeAliases(sourceAt("go.d.ts"), "go").get("Playback");
    const goOld = sourceAt("versions", "defold-1.13.1", "go.d.ts");
    const oldAliases = typeAliases(goOld, "go");
    expect(defaultPlayback?.split(" | ")).toHaveLength(7);
    expect(oldAliases.get("Playback")).toBe(defaultPlayback as string);
    expect(oldAliases.has("PLAYBACK")).toBe(false);
    expect(
      parameterType(
        sourceAt("versions", "defold-1.13.1", "model.d.ts"),
        "model",
        "play_anim",
        "playback",
      ),
    ).toBe("Exclude<go.Playback, typeof go.PLAYBACK_NONE>");

    const guiOld = sourceAt("versions", "defold-1.13.1", "gui.d.ts");
    expect(typeAliases(guiOld, "gui").get("Anchor")).toBe(
      typeAliases(sourceAt("gui.d.ts"), "gui").get("Anchor") as string,
    );
    expect(parameterType(guiOld, "gui", "set_xanchor", "anchor")).toBe(
      "Exclude<gui.Anchor, typeof gui.ANCHOR_BOTTOM | typeof gui.ANCHOR_TOP>",
    );
    expect(parameterType(guiOld, "gui", "set_yanchor", "anchor")).toBe(
      "Exclude<gui.Anchor, typeof gui.ANCHOR_LEFT | typeof gui.ANCHOR_RIGHT>",
    );
  });

  test("the editor declares its color union as a type beside the constant namespace", () => {
    const editor = sourceAt("editor.d.ts");
    const ui = namespaceBodies(editor, "ui");
    const color = ui.flatMap((body) =>
      body.statements.filter(
        (statement) =>
          (ts.isTypeAliasDeclaration(statement) || ts.isModuleDeclaration(statement)) &&
          statement.name.text.toUpperCase() === "COLOR",
      ),
    );
    expect(
      color.map((statement) => [
        ts.isTypeAliasDeclaration(statement) ? "type" : "namespace",
        (statement as ts.TypeAliasDeclaration | ts.ModuleDeclaration).name.text,
      ]),
    ).toEqual([
      ["type", "Color"],
      ["namespace", "COLOR"],
    ]);
  });

  test("no committed surface declares a subset name in its home", () => {
    const removed = [
      ["gui", "XAnchor"],
      ["gui", "YAnchor"],
      ["window", "DimModeStateSettable"],
    ] as const;
    const declarationFiles = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return declarationFiles(path);
        return entry.name.endsWith(".d.ts") ? [path] : [];
      });
    const homesSeen = new Map<string, number>();
    const declared: string[] = [];
    for (const path of declarationFiles(GENERATED_DIR)) {
      const source = ts.createSourceFile(
        path,
        readFileSync(path, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      for (const [home, name] of removed) {
        if (namespaceBodies(source, home).length === 0) continue;
        homesSeen.set(home, (homesSeen.get(home) ?? 0) + 1);
        if (typeAliases(source, home).has(name)) declared.push(`${path}: ${home}.${name}`);
      }
    }
    // The default surface and the four pinned ones each open every home.
    for (const [home] of removed) expect(homesSeen.get(home) ?? 0).toBeGreaterThanOrEqual(5);
    expect(declared).toEqual([]);
  });

  test("every subset row names a parent in its home that strictly contains it", () => {
    const subsets = CONSTANT_UNION_ALIASES.filter(isSubset);
    expect(subsets.length).toBeGreaterThan(0);
    const problems: string[] = [];
    for (const row of subsets) {
      const parent = CONSTANT_UNION_ALIASES.filter(isNamed).find(
        (candidate) => candidate.home === row.home && candidate.name === row.parent,
      );
      if (parent === undefined) {
        problems.push(`${row.home}: parent ${row.parent} is not a named row`);
        continue;
      }
      const parentMembers = new Set(parent.members);
      if (
        !row.members.every((m) => parentMembers.has(m)) ||
        row.members.length >= parentMembers.size
      ) {
        problems.push(`${row.home}: [${row.members.join(", ")}] is not inside ${row.parent}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test("no named row is a strict subset of another named row in its home", () => {
    const named = CONSTANT_UNION_ALIASES.filter(isNamed);
    const nested: string[] = [];
    for (const row of named) {
      for (const other of named) {
        if (other === row || other.home !== row.home) continue;
        const members = new Set(other.members);
        if (row.members.length < members.size && row.members.every((m) => members.has(m))) {
          nested.push(`${row.home}: ${row.name} is inside ${other.name}`);
        }
      }
    }
    expect(nested).toEqual([]);
  });

  test("an Exclude a correction or field override writes is a subset row's spelling", () => {
    const spellings = new Set(CONSTANT_UNION_ALIASES.filter(isSubset).map(constantUnionSpelling));
    const written = [
      ...[...PARAM_TYPE_CORRECTIONS].map(
        ([key, correction]) => [key, correction.ts ?? correction.adds] as const,
      ),
      ...[...TABLE_FIELD_TYPE_OVERRIDES].map(([key, override]) => [key, override.ts] as const),
    ].flatMap(([key, text]) =>
      text === undefined
        ? []
        : splitTopLevel(text, "|")
            .map((arm) => arm.trim())
            .filter((arm) => arm.startsWith("Exclude<"))
            .map((arm) => ({ key, arm })),
    );
    expect(written.length).toBeGreaterThan(0);
    expect(written.filter(({ arm }) => !spellings.has(arm))).toEqual([]);
  });
});

function declarationFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return declarationFiles(path);
    return entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

describe("constant union names on every committed surface", () => {
  interface Surface {
    // Each dotted namespace path the file opens, with the type aliases declared
    // directly in it.
    readonly types: Map<string, Set<string>>;
    // The qualified constants the file declares.
    readonly constants: Set<string>;
  }

  function readSurface(path: string): Surface {
    const source = ts.createSourceFile(
      path,
      readFileSync(path, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const types = new Map<string, Set<string>>();
    const constants = new Set<string>();
    const visit = (node: ts.ModuleDeclaration, outer: string): void => {
      const transparent =
        ts.isStringLiteral(node.name) || (node.flags & ts.NodeFlags.GlobalAugmentation) !== 0;
      const path = transparent
        ? outer
        : outer === ""
          ? node.name.text
          : `${outer}.${node.name.text}`;
      const body = node.body;
      if (body === undefined) return;
      if (ts.isModuleDeclaration(body)) {
        visit(body, path);
        return;
      }
      if (!ts.isModuleBlock(body)) return;
      const declared = types.get(path) ?? new Set<string>();
      types.set(path, declared);
      for (const statement of body.statements) {
        if (ts.isTypeAliasDeclaration(statement)) declared.add(statement.name.text);
        if (ts.isModuleDeclaration(statement)) visit(statement, path);
        if (ts.isVariableStatement(statement)) {
          for (const declaration of statement.declarationList.declarations) {
            constants.add(`${path}.${declaration.name.getText(source)}`);
          }
        }
      }
    };
    for (const statement of source.statements) {
      if (ts.isModuleDeclaration(statement)) visit(statement, "");
    }
    return { types, constants };
  }

  // Every reference `ENUM` a target reads and every named row, as the namespace
  // it is declared in, its reference leaf and its members. A row is declared in
  // its home on every surface that declares the home's constants; an `ENUM`
  // wherever all its members are declared.
  interface Union {
    readonly home: string;
    readonly reference: string;
    readonly members: readonly string[];
    readonly row: boolean;
  }

  function targetUnions(entries: readonly { namespace: string; doc: unknown }[]): Union[] {
    const unions = new Map<string, Union>();
    for (const row of CONSTANT_UNION_ALIASES) {
      if ("name" in row) {
        unions.set(`${row.home}.${row.name}`, {
          home: row.home,
          reference: row.name,
          members: row.members,
          row: true,
        });
      }
    }
    for (const entry of entries) {
      for (const { name, members } of parseDefoldApiDoc(entry.doc).enums ?? []) {
        const local = name.startsWith(`${entry.namespace}.`)
          ? name.slice(entry.namespace.length + 1)
          : name;
        const full = `${entry.namespace}.${local}`;
        if (unions.has(full)) continue;
        const home = full.slice(0, full.lastIndexOf("."));
        unions.set(full, { home, reference: full.slice(home.length + 1), members, row: false });
      }
    }
    return [...unions.values()];
  }

  const VERSIONS_DIR = join(GENERATED_DIR, "versions");
  const targets = [
    {
      files: declarationFiles(GENERATED_DIR).filter((path) => !path.startsWith(VERSIONS_DIR)),
      unions: targetUnions([
        ...MODULE_MANIFEST,
        ...EDITOR_MODULE_MANIFEST,
        ...EDITOR_VM_MODULE_MANIFEST,
      ]),
    },
    ...readdirSync(VERSIONS_DIR).map((id) => ({
      files: declarationFiles(join(VERSIONS_DIR, id)),
      unions: targetUnions(VERSIONED_MODULE_MANIFEST.filter((entry) => entry.versionId === id)),
    })),
  ];

  test("every union is declared under its PascalCase name, and its reference name only when equal", () => {
    const reference: string[] = [];
    const missing: string[] = [];
    let checked = 0;
    for (const { files, unions } of targets) {
      for (const path of files) {
        const { types, constants } = readSurface(path);
        for (const { home, reference: name, members, row } of unions) {
          const declared = types.get(home);
          if (declared === undefined) continue;
          const pascal = engineTypeName(name);
          if (pascal !== name && declared.has(name)) reference.push(`${path}: ${home}.${name}`);
          const owned = row
            ? [...constants].some((constant) => constant.startsWith(`${home}.`))
            : members.every((member) => constants.has(member));
          if (!owned) continue;
          checked += 1;
          if (!declared.has(pascal)) missing.push(`${path}: ${home}.${pascal}`);
        }
      }
    }
    expect(reference).toEqual([]);
    expect(missing).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("shape names on every committed surface", () => {
  interface ShapeSurface {
    // Each dotted namespace path the file opens, with the interfaces and type
    // aliases declared directly in it.
    readonly types: Map<string, Set<string>>;
    // Every qualified name a type reference in the file spells.
    readonly references: Set<string>;
    // The return type node of each overload of each function, by qualified name.
    readonly returns: Map<string, ts.TypeNode[]>;
    readonly source: ts.SourceFile;
  }

  // A namespace segment named for a reserved word is declared under an internal
  // name and re-exported (`export { _enum as enum }`); the path keeps the public
  // segment.
  function readShapeSurface(path: string): ShapeSurface {
    const source = ts.createSourceFile(
      path,
      readFileSync(path, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const types = new Map<string, Set<string>>();
    const references = new Set<string>();
    const returns = new Map<string, ts.TypeNode[]>();
    const collectReferences = (node: ts.Node): void => {
      if (ts.isTypeReferenceNode(node)) references.add(node.typeName.getText(source));
      ts.forEachChild(node, collectReferences);
    };
    collectReferences(source);
    const visit = (node: ts.ModuleDeclaration, outer: string, segment?: string): void => {
      const transparent =
        ts.isStringLiteral(node.name) || (node.flags & ts.NodeFlags.GlobalAugmentation) !== 0;
      const name = segment ?? node.name.text;
      const path = transparent ? outer : outer === "" ? name : `${outer}.${name}`;
      const body = node.body;
      if (body === undefined) return;
      if (ts.isModuleDeclaration(body)) {
        visit(body, path);
        return;
      }
      if (!ts.isModuleBlock(body)) return;
      const declared = types.get(path) ?? new Set<string>();
      types.set(path, declared);
      const publicNames = new Map<string, string>();
      for (const statement of body.statements) {
        if (!ts.isExportDeclaration(statement) || statement.exportClause === undefined) continue;
        if (!ts.isNamedExports(statement.exportClause)) continue;
        for (const element of statement.exportClause.elements) {
          if (element.propertyName) {
            publicNames.set(element.propertyName.getText(source), element.name.text);
          }
        }
      }
      for (const statement of body.statements) {
        if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) {
          declared.add(statement.name.text);
        }
        if (ts.isModuleDeclaration(statement)) {
          visit(statement, path, publicNames.get(statement.name.text));
        }
        if (ts.isFunctionDeclaration(statement) && statement.name && statement.type) {
          const name = `${path}.${statement.name.text}`;
          returns.set(name, [...(returns.get(name) ?? []), statement.type]);
        }
      }
    };
    for (const statement of source.statements) {
      if (ts.isModuleDeclaration(statement)) visit(statement, "");
    }
    return { types, references, returns, source };
  }

  // Every reference `STRUCT` a target reads, as the namespace path it is
  // declared in and its reference leaf. The editor VM is a surface of its own,
  // with its own `http` namespace, so its shapes are checked against its files
  // alone and the rest against the others.
  interface Shape {
    readonly home: string;
    readonly leaf: string;
    readonly editorVm: boolean;
  }

  const isEditorVm = (path: string): boolean => path.split(/[\\/]/).includes("editor-vm");

  type TargetEntries = readonly { namespace: string; doc: unknown; outFile: string }[];

  const targetShapes = (entries: TargetEntries): Shape[] =>
    targetElements(
      entries,
      entries.map((entry) => parseDefoldApiDoc(entry.doc)),
      (module) => module.structs ?? [],
    );

  // Every routed reference `TYPEDEF` a target reads, placed the same way as a
  // shape and named for the handle interface that replaces a handle alias.
  const targetTypedefs = (entries: TargetEntries): Shape[] => {
    const parsed = entries.map((entry) => parseDefoldApiDoc(entry.doc));
    const modules = [...parsed];
    const isEditorEntry = (entry: TargetEntries[number]) =>
      entry.outFile === "editor.d.ts" || isEditorVm(entry.outFile);
    for (const editor of [false, true]) {
      const indexes = entries
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => isEditorEntry(entry) === editor)
        .map(({ index }) => index);
      const routed = routeTypeDeclarations(indexes.map((index) => parsed[index] as ApiModule));
      for (const [position, index] of indexes.entries()) {
        modules[index] = routed[position] as ApiModule;
      }
    }
    return targetElements(
      entries,
      modules,
      (module) => module.typedefs,
      (module, leaf) => {
        for (const receiver of collectHandleMethodGroups(module).keys()) {
          const interfaceName = handleInterfaceName(module.namespace, receiver);
          if (leaf === receiver || engineTypeName(leaf) === interfaceName) return interfaceName;
        }
        return leaf;
      },
    );
  };

  function targetElements(
    entries: TargetEntries,
    modules: readonly ApiModule[],
    elementsOf: (module: ApiModule) => readonly { name: string }[],
    emittedLeaf: (module: ApiModule, leaf: string) => string = (_module, leaf) => leaf,
  ): Shape[] {
    const shapes = new Map<string, Shape>();
    for (const [index, entry] of entries.entries()) {
      const module = modules[index];
      if (module === undefined) throw new Error(`${entry.namespace}: no parsed module`);
      const editorVm = isEditorVm(entry.outFile);
      for (const { name } of elementsOf(module)) {
        const local = name.startsWith(`${entry.namespace}.`)
          ? name.slice(entry.namespace.length + 1)
          : name;
        const full = `${entry.namespace}.${local}`;
        const home = full.slice(0, full.lastIndexOf("."));
        const leaf = emittedLeaf(module, full.slice(home.length + 1));
        shapes.set(`${editorVm}:${full}`, { home, leaf, editorVm });
      }
    }
    return [...shapes.values()];
  }

  // The name the reference gives a component's properties table.
  const REFERENCE_PROPERTIES = "properties";
  const VERSIONS_DIR = join(GENERATED_DIR, "versions");
  const DEFAULT_ID = "default";
  const defaultEntries = [
    ...MODULE_MANIFEST,
    ...EDITOR_MODULE_MANIFEST,
    ...EDITOR_VM_MODULE_MANIFEST,
  ];
  const targets = [
    {
      id: DEFAULT_ID,
      files: declarationFiles(GENERATED_DIR).filter((path) => !path.startsWith(VERSIONS_DIR)),
      shapes: targetShapes(defaultEntries),
      typedefs: targetTypedefs(defaultEntries),
    },
    ...readdirSync(VERSIONS_DIR).map((id) => {
      const entries = VERSIONED_MODULE_MANIFEST.filter((entry) => entry.versionId === id);
      return {
        id,
        files: declarationFiles(join(VERSIONS_DIR, id)),
        shapes: targetShapes(entries),
        typedefs: targetTypedefs(entries),
      };
    }),
  ].map((target) => ({
    ...target,
    surfaces: target.files.map((path) => ({ path, surface: readShapeSurface(path) })),
  }));
  const target = (id: string) => {
    const found = targets.find((candidate) => candidate.id === id);
    if (found === undefined) throw new Error(`no committed target ${id}`);
    return found;
  };
  const declaredAt = (path: string, home: string): Set<string> =>
    readShapeSurface(join(GENERATED_DIR, path)).types.get(home) ?? new Set();

  test("the default target declares the PascalCase shape names and none of the reference spellings", () => {
    const sys = declaredAt("sys.d.ts", "sys");
    const onInput = declaredAt("go.d.ts", "go.on_input");
    const constraint = declaredAt("bullet3d_constraint.d.ts", "bullet3d.constraint");
    const model = declaredAt("model.d.ts", "model");
    expect([
      sys.has("SysInfo"),
      onInput.has("Action"),
      constraint.has("Generic6DofParams"),
      model.has("Properties"),
    ]).toEqual([true, true, true, true]);
    expect([sys.has("sys_info"), onInput.has("action"), model.has("properties")]).toEqual([
      false,
      false,
      false,
    ]);
  });

  test("every shape a surface declares takes its PascalCase name, and its reference name only when equal", () => {
    const reference: string[] = [];
    const unchecked: string[] = [];
    for (const { id, shapes, surfaces } of targets) {
      let declared = 0;
      for (const { home, leaf, editorVm } of shapes) {
        const pascal = engineTypeName(leaf);
        for (const { path, surface } of surfaces) {
          if (isEditorVm(path) !== editorVm) continue;
          const types = surface.types.get(home);
          if (types === undefined) continue;
          if (pascal !== leaf && types.has(leaf)) reference.push(`${path}: ${home}.${leaf}`);
          if (types.has(pascal)) declared += 1;
        }
      }
      if (shapes.length > 0 && declared === 0) unchecked.push(id);
    }
    expect(reference).toEqual([]);
    expect(unchecked).toEqual([]);
  });

  test("every component properties interface takes its PascalCase name", () => {
    const reference: string[] = [];
    let declared = 0;
    for (const { surfaces } of targets) {
      for (const { path, surface } of surfaces) {
        for (const [home, types] of surface.types) {
          if (types.has(REFERENCE_PROPERTIES)) reference.push(`${path}: ${home}`);
          if (types.has(PROPERTIES_INTERFACE)) declared += 1;
        }
      }
    }
    expect(PROPERTIES_INTERFACE).toBe(engineTypeName(REFERENCE_PROPERTIES));
    expect(reference).toEqual([]);
    expect(declared).toBeGreaterThan(0);
  });

  test("no slot on any committed surface names a shape by its reference spelling", () => {
    const stale: string[] = [];
    for (const { shapes, surfaces } of targets) {
      const renamed = (editorVm: boolean) =>
        new Set(
          shapes
            .filter(
              (shape) => shape.editorVm === editorVm && engineTypeName(shape.leaf) !== shape.leaf,
            )
            .map(({ home, leaf }) => `${home}.${leaf}`),
        );
      const renamedBySurface = new Map(
        [true, false].map((editorVm) => [editorVm, renamed(editorVm)]),
      );
      for (const { path, surface } of surfaces) {
        const old = renamedBySurface.get(isEditorVm(path)) ?? new Set();
        for (const name of surface.references) {
          if (old.has(name) || name.endsWith(`.${REFERENCE_PROPERTIES}`)) {
            stale.push(`${path}: ${name}`);
          }
        }
      }
    }
    expect(stale).toEqual([]);
  });

  test("sys.get_sys_info returns sys.SysInfo where the target declares the shape, and its inline body where it does not", () => {
    const returnsOf = (id: string): ts.TypeNode[] => {
      const nodes = target(id).surfaces.flatMap(
        ({ surface }) => surface.returns.get("sys.get_sys_info") ?? [],
      );
      if (nodes.length === 0) throw new Error(`${id}: no sys.get_sys_info`);
      return nodes;
    };
    for (const id of [DEFAULT_ID, "defold-1.13.2"]) {
      expect({ id, returns: returnsOf(id).map((node) => node.getText()) }).toEqual({
        id,
        returns: returnsOf(id).map(() => "sys.SysInfo"),
      });
    }
    for (const id of ["defold-1.12.4", "defold-1.13.0", "defold-1.13.1"]) {
      expect({ id, inline: returnsOf(id).every(ts.isTypeLiteralNode) }).toEqual({
        id,
        inline: true,
      });
    }
  });

  // The reference typedefs whose handle maps to a core global: the slots name the
  // global, so the namespace declares neither spelling.
  const CORE_GLOBAL_ALIASES = [
    { home: "vmath", leaf: "vector" },
    { home: "resource", leaf: "resource_data" },
  ];
  const SOCKET_HANDLES = ["client", "connected", "master", "server", "unconnected"];

  test("the default target declares the PascalCase handle and alias names and none of the reference spellings", () => {
    const at = (file: string, home: string, names: readonly string[]) =>
      names.map((name) => `${home}.${name}: ${declaredAt(file, home).has(name)}`);
    const socketHandles = SOCKET_HANDLES.map((receiver) => engineTypeName(`socket_${receiver}`));
    expect([
      ...at("gui.d.ts", "gui", ["Node"]),
      ...at("render.d.ts", "render", ["RenderTarget", "RenderTargetParams"]),
      ...at("b2d.d.ts", "b2d", ["B2Body"]),
      ...at("bullet3d.d.ts", "bullet3d", ["BtRigidBody"]),
      ...at("timer.d.ts", "timer", ["TimerHandle"]),
      ...at("crash.d.ts", "crash", ["UserField"]),
      ...at("collectionproxy.d.ts", "collectionproxy", ["TimeStepMode"]),
      ...at("socket.d.ts", "socket", socketHandles),
    ]).toEqual(
      [
        "gui.Node",
        "render.RenderTarget",
        "render.RenderTargetParams",
        "b2d.B2Body",
        "bullet3d.BtRigidBody",
        "timer.TimerHandle",
        "crash.UserField",
        "collectionproxy.TimeStepMode",
        "socket.SocketClient",
        "socket.SocketConnected",
        "socket.SocketMaster",
        "socket.SocketServer",
        "socket.SocketUnconnected",
      ].map((name) => `${name}: true`),
    );
    const declaredOld = [
      ...at("gui.d.ts", "gui", ["node"]),
      ...at("render.d.ts", "render", ["render_target", "render_target_params"]),
      ...at("b2d.d.ts", "b2d", ["b2Body"]),
      ...at("bullet3d.d.ts", "bullet3d", ["btRigidBody"]),
      ...at("timer.d.ts", "timer", ["timer_handle"]),
      ...at("crash.d.ts", "crash", ["USERFIELD"]),
      ...at("collectionproxy.d.ts", "collectionproxy", ["TIME_STEP_MODE"]),
      ...at(
        "socket.d.ts",
        "socket",
        SOCKET_HANDLES.flatMap((receiver) => [receiver, `socket_${receiver}`]),
      ),
    ];
    expect(declaredOld.filter((line) => line.endsWith(": true"))).toEqual([]);
  });

  test("each socket handle interface carries its colon methods", () => {
    const source = target(DEFAULT_ID).surfaces.find(({ path }) =>
      path.endsWith(`${join("generated", "socket.d.ts")}`),
    )?.surface.source;
    if (source === undefined) throw new Error("no default socket.d.ts");
    const methods = new Map<string, number>();
    const visit = (node: ts.Node): void => {
      if (ts.isInterfaceDeclaration(node)) {
        methods.set(node.name.text, node.members.filter(ts.isMethodSignature).length);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    const empty = SOCKET_HANDLES.map((receiver) => engineTypeName(`socket_${receiver}`)).filter(
      (name) => (methods.get(name) ?? 0) === 0,
    );
    expect(empty).toEqual([]);
  });

  test("defold-1.12.4 declares render.RenderTargetParams", () => {
    expect(
      declaredAt(join("versions", "defold-1.12.4", "render.d.ts"), "render").has(
        "RenderTargetParams",
      ),
    ).toBe(true);
  });

  test("an alias of a core global is declared under neither name", () => {
    const declared: string[] = [];
    let checked = 0;
    for (const { typedefs, surfaces } of targets) {
      for (const { home, leaf } of CORE_GLOBAL_ALIASES) {
        if (!typedefs.some((typedef) => typedef.home === home && typedef.leaf === leaf)) continue;
        checked += 1;
        for (const { path, surface } of surfaces) {
          const types = surface.types.get(home);
          for (const name of [leaf, engineTypeName(leaf)]) {
            if (types?.has(name)) declared.push(`${path}: ${home}.${name}`);
          }
        }
      }
    }
    expect(declared).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  });

  test("every fixture-derived typedef is declared under its PascalCase name, and its reference name only when equal", () => {
    const reference: string[] = [];
    const missing: string[] = [];
    const coreGlobals = new Set(CORE_GLOBAL_ALIASES.map(({ home, leaf }) => `${home}.${leaf}`));
    for (const { id, typedefs, surfaces } of targets) {
      for (const { home, leaf, editorVm } of typedefs) {
        const pascal = engineTypeName(leaf);
        let declared = false;
        for (const { path, surface } of surfaces) {
          if (isEditorVm(path) !== editorVm) continue;
          const types = surface.types.get(home);
          if (types === undefined) continue;
          if (pascal !== leaf && types.has(leaf)) reference.push(`${path}: ${home}.${leaf}`);
          if (types.has(pascal)) declared = true;
        }
        if (!declared && !coreGlobals.has(`${home}.${leaf}`)) {
          missing.push(`${id}: ${home}.${pascal} (${editorVm ? "editor-vm" : "runtime"})`);
        }
      }
    }
    expect(reference).toEqual([]);
    expect(missing).toEqual([]);
  });

  test("no slot on any committed surface names a typedef by its reference spelling", () => {
    const stale: string[] = [];
    for (const { typedefs, surfaces } of targets) {
      for (const { path, surface } of surfaces) {
        const renamed = typedefs.filter(
          (typedef) =>
            typedef.editorVm === isEditorVm(path) && engineTypeName(typedef.leaf) !== typedef.leaf,
        );
        const old = new Set(renamed.map(({ home, leaf }) => `${home}.${leaf}`));
        const bare = new Set(renamed.map(({ leaf }) => leaf));
        for (const name of surface.references) {
          if (old.has(name) || bare.has(name)) stale.push(`${path}: ${name}`);
        }
      }
    }
    expect(stale).toEqual([]);
  });
});

describe("one name per constant union beside a reference ENUM", () => {
  function row(home: string, name: string) {
    const found = CONSTANT_UNION_ALIASES.find(
      (r) => r.home === home && "name" in r && r.name === name,
    );
    if (found === undefined) throw new Error(`no alias row ${home}.${name}`);
    return found;
  }

  const easing = row("gui", "EASING");
  const playback = row("gui", "PLAYBACK");
  // Reversed, with one nilable member, so the alias the ENUM writes is
  // distinguishable from the one the table row would write.
  const enumOrder = [...easing.members].reverse();
  const nilableMember = enumOrder[1] as string;
  const arm = (member: string, nilable: ReadonlySet<string> = new Set()) =>
    nilable.has(member) ? `NonNullable<typeof ${member}>` : `typeof ${member}`;

  const constantElements = (members: readonly string[]) =>
    members.map((name) => ({ type: "CONSTANT", name, brief: "", description: "" }));
  const animate = {
    type: "FUNCTION",
    name: "gui.animate",
    parameters: [{ name: "easing", types: [...easing.members] }],
  };
  const enumModule = parseDefoldApiDoc({
    info: { namespace: "gui" },
    elements: [
      {
        type: "ENUM",
        name: "gui.EASING",
        parameters: [],
        members: enumOrder.map((name) => ({
          name,
          doc: "",
          type: name === nilableMember ? "gui.EASING|nil" : "",
        })),
      },
      ...constantElements(playback.members),
      animate,
    ],
  });
  const tableModule = parseDefoldApiDoc({
    info: { namespace: "gui" },
    elements: [...constantElements(easing.members), ...constantElements(playback.members), animate],
  });

  const aliasLines = (out: string, name: string): string[] =>
    out
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith(`type ${name} =`));
  const ledgerTypedefs = (module: ApiModule, name: string): string[] =>
    emitSymbolSignatures(module)
      .filter((entry) => entry.identity.kind === "TYPEDEF" && entry.identity.name === name)
      .map((entry) => entry.tsSignature);

  test("the ENUM's alias is the only declaration of its name, in the ENUM's spelling", () => {
    const out = emitDeclarations(enumModule);
    const expected = `type Easing = ${enumOrder.map((m) => arm(m, new Set([nilableMember]))).join(" | ")};`;
    expect(aliasLines(out, "Easing")).toEqual([expected]);
    expect(ledgerTypedefs(enumModule, "Easing")).toEqual([expected]);
    expect(aliasLines(out, "EASING")).toEqual([]);
  });

  test("a row no ENUM declares is still emitted from the table beside one that does", () => {
    const expected = `type Playback = ${playback.members.map((m) => arm(m)).join(" | ")};`;
    expect(aliasLines(emitDeclarations(enumModule), "Playback")).toEqual([expected]);
    expect(ledgerTypedefs(enumModule, "Playback")).toEqual([expected]);
  });

  test("a reference without the ENUM declares the same name once, from the table row", () => {
    const out = emitDeclarations(tableModule);
    const expected = `type Easing = ${easing.members.map((m) => arm(m)).join(" | ")};`;
    expect(aliasLines(out, "Easing")).toEqual([expected]);
    expect(ledgerTypedefs(tableModule, "Easing")).toEqual([expected]);
    expect(aliasLines(out, "EASING")).toEqual([]);
  });

  test("a slot whose constant set is the row renders the kept name on both shapes", () => {
    for (const module of [enumModule, tableModule]) {
      const line = emitDeclarations(module)
        .split("\n")
        .find((l) => l.includes("function animate("));
      expect(line?.trim()).toBe("function animate(easing: gui.Easing): void;");
    }
  });

  test("the 1.13.2 graphics BUFFER_TYPE keeps the ENUM's nilable arms under one name", () => {
    const module = parseDefoldApiDoc(graphics1132Doc);
    const out = emitDeclarations(module);
    const nilable = new Set([
      "graphics.BUFFER_TYPE_COLOR1_BIT",
      "graphics.BUFFER_TYPE_COLOR2_BIT",
      "graphics.BUFFER_TYPE_COLOR3_BIT",
    ]);
    const members = [
      "graphics.BUFFER_TYPE_COLOR0_BIT",
      "graphics.BUFFER_TYPE_COLOR1_BIT",
      "graphics.BUFFER_TYPE_COLOR2_BIT",
      "graphics.BUFFER_TYPE_COLOR3_BIT",
      "graphics.BUFFER_TYPE_DEPTH_BIT",
      "graphics.BUFFER_TYPE_STENCIL_BIT",
    ];
    const expected = `type BufferType = ${members.map((m) => arm(m, nilable)).join(" | ")};`;
    expect(aliasLines(out, "BufferType")).toEqual([expected]);
    expect(ledgerTypedefs(module, "BufferType")).toEqual([expected]);
    expect(aliasLines(out, "BUFFER_TYPE")).toEqual([]);
  });
});

describe("the body, shape_index alternative arity", () => {
  const signaturesOf = (out: string, name: string): string[] =>
    out
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith(`function ${name}(`));

  test("a curated b2d.shape element gains a body, shape_index overload in place of shape_id", () => {
    const module = parseDefoldApiDoc(b2dShapeDoc);
    const out = emitDeclarations(
      { ...module, functions: [requireFunction(module, "b2d.shape.set_shape")] },
      EVERY_PIN_HOLDS,
    );
    const [primary, overload, ...rest] = signaturesOf(out, "set_shape");
    expect(rest).toEqual([]);
    expect(primary).toStartWith('function set_shape(shape_id: Opaque<"b2Shape">, definition: {');
    expect(overload).toBe(
      (primary ?? "").replace(
        'shape_id: Opaque<"b2Shape">',
        'body: Opaque<"b2Body">, shape_index: number',
      ),
    );
  });

  test("every b2d.shape element whose first slot is shape_id gains the overload", () => {
    const module = parseDefoldApiDoc(b2dShapeDoc);
    const out = emitDeclarations(module);
    const shapeSlotted = module.functions.filter((fn) => fn.parameters[0]?.name === "shape_id");
    expect(shapeSlotted.length).toBeGreaterThan(0);
    for (const fn of shapeSlotted) {
      const name = fn.name.slice("b2d.shape.".length);
      const signatures = signaturesOf(out, name);
      expect(signatures).toHaveLength(2);
      expect(signatures[1]).toStartWith(
        `function ${name}(body: Opaque<"b2Body">, shape_index: number`,
      );
    }
  });

  test("the signature entry carries one line per declared arm, in declaration order", () => {
    const module = parseDefoldApiDoc(b2dShapeDoc);
    const out = emitDeclarations(module);
    const entries = emitSymbolSignatures(module);
    const shapeSlotted = module.functions.filter((fn) => fn.parameters[0]?.name === "shape_id");
    expect(shapeSlotted.length).toBeGreaterThan(0);
    for (const fn of shapeSlotted) {
      const name = fn.name.slice("b2d.shape.".length);
      const entry = entries.find(
        (e) => e.identity.kind === "FUNCTION" && e.identity.name === fn.name,
      );
      expect(entry?.tsSignature.split("\n")).toEqual(signaturesOf(out, name));
    }
  });

  test("an element outside the curated set emits one signature, whatever its prose says", () => {
    const outside = parseDefoldApiDoc(
      JSON.parse(JSON.stringify(b2dShapeDoc).replaceAll("b2d.shape", "b2d.outside")),
    );
    const out = emitDeclarations({
      ...outside,
      functions: [requireFunction(outside, "b2d.outside.set_shape")],
    });
    expect(signaturesOf(out, "set_shape")).toHaveLength(1);
    const entry = emitSymbolSignatures(outside).find(
      (e) => e.identity.name === "b2d.outside.set_shape",
    );
    expect(entry?.tsSignature.split("\n")).toHaveLength(1);
  });

  test("a curated slot whose upstream prose no longer offers the alternative throws", () => {
    const reworded = parseDefoldApiDoc(
      JSON.parse(
        JSON.stringify(b2dShapeDoc).replaceAll(", or pass <code>body, shape_index</code>", ""),
      ),
    );
    expect(() =>
      emitDeclarations({
        ...reworded,
        functions: [requireFunction(reworded, "b2d.shape.set_shape")],
      }),
    ).toThrow("b2d.shape:param:shape_id");
  });

  test("b2d.chain.from_shape gains the body, shape_index overload its slot doc names", () => {
    const module = parseDefoldApiDoc(b2dChainDoc);
    const out = emitDeclarations(
      { ...module, functions: [requireFunction(module, "b2d.chain.from_shape")] },
      EVERY_PIN_HOLDS,
    );
    expect(signaturesOf(out, "from_shape")).toEqual([
      'function from_shape(shape_id: Opaque<"b2Shape">): Opaque<"b2Chain"> | undefined;',
      'function from_shape(body: Opaque<"b2Body">, shape_index: number): Opaque<"b2Chain"> | undefined;',
    ]);
  });

  test("no other b2d.chain element gains an overload", () => {
    const module = parseDefoldApiDoc(b2dChainDoc);
    const out = emitDeclarations(module, EVERY_PIN_HOLDS);
    const others = module.functions.filter((fn) => fn.name !== "b2d.chain.from_shape");
    expect(others.length).toBeGreaterThan(0);
    for (const fn of others) {
      expect(signaturesOf(out, fn.name.slice("b2d.chain.".length))).toHaveLength(1);
    }
  });

  test("a b2d.chain slot whose upstream prose no longer offers the alternative throws", () => {
    const reworded = parseDefoldApiDoc(
      JSON.parse(
        JSON.stringify(b2dChainDoc).replaceAll(", or pass <code>body, shape_index</code>", ""),
      ),
    );
    expect(() =>
      emitDeclarations({
        ...reworded,
        functions: [requireFunction(reworded, "b2d.chain.from_shape")],
      }),
    ).toThrow("b2d.chain:param:shape_id");
  });
});

describe("a slot whose explicit nil raises", () => {
  const fn: ApiFunction = {
    name: "ns.f",
    brief: "Does f.",
    description: "",
    parameters: [
      { name: "a", doc: "first", types: ["number"], isOptional: false },
      { name: "b", doc: "second", types: ["hash"], isOptional: true },
      { name: "c", doc: "third", types: ["boolean"], isOptional: true },
    ],
    returnValues: [],
  };
  const module: ApiModule = {
    namespace: "ns",
    brief: "",
    description: "",
    functions: [fn],
    variables: [],
    constants: [],
    properties: [],
    typedefs: [],
  };
  const emit = (slots?: readonly number[]): string =>
    emitDeclarations(
      module,
      slots === undefined ? undefined : { nilRaisingSlots: new Map([["ns.f", slots]]) },
    );
  const signaturesOf = (out: string): string[] =>
    out
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("function f("));

  test("a raising slot splits into the call without it and the call with it required", () => {
    expect(signaturesOf(emit([2]))).toEqual([
      "function f(a: number): void;",
      "function f(a: number, b: Hash, c?: boolean): void;",
    ]);
  });

  test("an earlier optional slot in the longer call takes undefined in its place", () => {
    expect(signaturesOf(emit([3]))).toEqual([
      "function f(a: number, b?: Hash): void;",
      "function f(a: number, b: Hash | undefined, c: boolean): void;",
    ]);
  });

  test("two raising slots yield one call per omittable arity", () => {
    expect(signaturesOf(emit([2, 3]))).toEqual([
      "function f(a: number): void;",
      "function f(a: number, b: Hash): void;",
      "function f(a: number, b: Hash, c: boolean): void;",
    ]);
  });

  test("a listed required slot, and no listing, leave the declaration unchanged", () => {
    const plain = emit();
    expect(signaturesOf(plain)).toEqual(["function f(a: number, b?: Hash, c?: boolean): void;"]);
    expect(emit([1])).toBe(plain);
  });

  test("every call carries the function's doc", () => {
    const lines = emit([2]).split("\n");
    const signatureRows = lines.flatMap((line, i) =>
      line.trim().startsWith("function f(") ? [i] : [],
    );
    expect(signatureRows).toHaveLength(2);
    for (const row of signatureRows) {
      expect(lines[row - 1]?.trim()).toBe("*/");
      expect(
        lines
          .slice(0, row)
          .reverse()
          .find((line) => line.includes("Does f.")),
      ).toBeDefined();
    }
    expect(lines.filter((line) => line.includes("Does f."))).toHaveLength(2);
  });

  test("the signature entry lists each call in declaration order, typed by the first", () => {
    const options = { nilRaisingSlots: new Map([["ns.f", [3]]]) };
    const [entry] = emitSymbolSignatures(module, options);
    expect(entry?.tsSignature.split("\n")).toEqual(signaturesOf(emitDeclarations(module, options)));
    expect(Object.keys(entry?.slotTypes ?? {})).toEqual(["param:0:a", "param:1:b"]);
  });
});

describe("table fields a present argument requires", () => {
  const hingeParams = (members: readonly (readonly [string, string])[]) => ({
    type: "STRUCT",
    name: "bullet3d.constraint.hinge_params",
    brief: "Hinge constraint parameters",
    parameters: [],
    members: members.map(([name, type]) => ({ name, doc: "", type })),
  });
  const frameMembers = [
    ["frame_a_position", "vector3"],
    ["frame_a_rotation", "quaternion"],
    ["frame_b_position?", "vector3"],
    ["frame_b_rotation?", "quaternion"],
  ] as const;
  // The 1.14.0 ref-doc's `create_hinge` parameters, prose elided.
  const createHinge = {
    type: "FUNCTION",
    name: "bullet3d.constraint.create_hinge",
    brief: "Create a hinge constraint",
    parameters: [
      { name: "body_a", doc: "first body", types: ["btRigidBody"], is_optional: "False" },
      {
        name: "body_b",
        doc: "second body or world",
        types: ["btRigidBody", "nil"],
        is_optional: "False",
      },
      {
        name: "params",
        doc: "local frames and options",
        types: ["bullet3d.constraint.hinge_params"],
        is_optional: "False",
      },
    ],
    returnvalues: [],
  };
  const moduleWith = (members: readonly (readonly [string, string])[]): ApiModule =>
    parseDefoldApiDoc({
      info: { namespace: "bullet3d.constraint" },
      elements: [hingeParams(members), createHinge],
    });
  const signaturesOf = (out: string): string[] =>
    out
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("function create_hinge("));

  test("a curated creator requires the fields with the argument, then takes the call without it", () => {
    expect(signaturesOf(emitDeclarations(moduleWith(frameMembers)))).toEqual([
      'function create_hinge(body_a: Opaque<"btRigidBody">, body_b: Opaque<"btRigidBody"> | undefined, params: bullet3d.constraint.HingeParams & Required<Pick<bullet3d.constraint.HingeParams, "frame_b_position" | "frame_b_rotation">>): void;',
      'function create_hinge(body_a: Opaque<"btRigidBody">, body_b: undefined, params: bullet3d.constraint.HingeParams): void;',
    ]);
  });

  test("the signature entry lists both calls, typed by the strict one", () => {
    const module = moduleWith(frameMembers);
    const entry = emitSymbolSignatures(module).find(
      (candidate) => candidate.identity.name === "bullet3d.constraint.create_hinge",
    );
    expect(entry?.tsSignature.split("\n")).toEqual(signaturesOf(emitDeclarations(module)));
    expect(entry?.slotTypes["param:1:body_b"]?.type).toBe('Opaque<"btRigidBody"> | undefined');
  });

  test("a curated field the table does not declare throws, naming the function", () => {
    expect(() => emitDeclarations(moduleWith(frameMembers.slice(0, 3)))).toThrow(
      /create_hinge.*frame_b_rotation/,
    );
  });
});

describe("engine slot rules", () => {
  const only = (doc: unknown, name: string): ApiModule => {
    const module = parseDefoldApiDoc(doc);
    return { ...module, functions: [requireFunction(module, name)] };
  };
  const renamed = (module: ApiModule, from: string, to: string): ApiModule => ({
    ...module,
    functions: module.functions.map((fn) => ({
      ...fn,
      parameters: fn.parameters.map((p) => (p.name === from ? { ...p, name: to } : p)),
    })),
  });
  const retyped = (module: ApiModule, name: string, types: string[]): ApiModule => ({
    ...module,
    functions: module.functions.map((fn) => ({
      ...fn,
      parameters: fn.parameters.map((p) => (p.name === name ? { ...p, types } : p)),
    })),
  });
  const signaturesOf = (out: string, marker: string): string[] =>
    out
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith(marker));
  const signatureLine = (out: string, marker: string): string => {
    const [line] = signaturesOf(out, marker);
    if (line === undefined) throw new Error(`no emitted line starts with ${marker}`);
    return line;
  };

  test("a non-empty slot turns its array into a tuple of one or more elements", () => {
    const record = "{ name?: Hash | string; type: buffer.ValueType; count?: number }";
    expect(
      signatureLine(
        emitDeclarations(only(bufferDoc, "buffer.create"), EVERY_PIN_HOLDS),
        "function create(",
      ),
    ).toContain(`declaration: [${record}, ...${record}[]]`);
    const struct = "({ name: Hash | string; type: buffer.ValueType; count: number })";
    expect(
      signatureLine(
        emitDeclarations(only(buffer114Doc, "buffer.create"), EVERY_PIN_HOLDS),
        "function create(",
      ),
    ).toContain(`declaration: [${struct}, ...${struct}[]]`);
    expect(
      signatureLine(
        emitDeclarations(only(buffer114Doc, "buffer.set_metadata"), EVERY_PIN_HOLDS),
        "function set_metadata(",
      ),
    ).toContain("values: [number, ...number[]], ");
  });

  test("an excludes slot drops the named constants from its type", () => {
    expect(
      signatureLine(
        emitDeclarations(only(buffer114Doc, "buffer.set_metadata"), EVERY_PIN_HOLDS),
        "function set_metadata(",
      ),
    ).toEndWith(
      "value_type: Exclude<buffer.ValueType, typeof buffer.VALUE_TYPE_INT64 | typeof buffer.VALUE_TYPE_UINT64>): void;",
    );
  });

  test("a flag-requires slot demands its fields once the flag is true", () => {
    const struct = "resource.SoundDataOptions";
    expect(
      signatureLine(
        emitDeclarations(only(resource114Doc, "resource.create_sound_data"), EVERY_PIN_HOLDS),
        "function create_sound_data(",
      ),
    ).toContain(
      `options: ${struct} & ({ partial?: false } | ({ partial: true } & Required<Pick<${struct}, "filesize">>))): Hash;`,
    );
    const table = '{ data: string | Opaque<"buffer">; filesize?: number; partial?: boolean }';
    expect(
      signatureLine(
        emitDeclarations(only(resourceDoc, "resource.create_sound_data"), EVERY_PIN_HOLDS),
        "function create_sound_data(",
      ),
    ).toContain(
      `options: ${table} & ({ partial?: false } | ({ partial: true } & Required<Pick<${table}, "filesize">>))): Hash;`,
    );
  });

  test("an alongside slot is required and narrowed only in the call that requires its partner", () => {
    const out = emitDeclarations(only(goDoc, "go.delete"), {
      ...EVERY_PIN_HOLDS,
      nilRaisingSlots: new Map([["go.delete", [2]]]),
    });
    const [shorter, longer, ...rest] = signaturesOf(out, "function _delete(");
    expect(rest).toEqual([]);
    const id = /^function _delete\(id\?: (.+)\): void;$/.exec(shorter ?? "")?.[1] ?? "";
    expect(id).toEndWith(" | boolean");
    expect(longer).toBe(
      `function _delete(id: ${id.slice(0, -" | boolean".length)}, recursive: boolean): void;`,
    );
  });

  test("an emit with no binding slots leaves an alongside slot's single call alone", () => {
    const [line, ...rest] = signaturesOf(
      emitDeclarations(only(goDoc, "go.delete"), EVERY_PIN_HOLDS),
      "function _delete(",
    );
    expect(rest).toEqual([]);
    expect(line).toEndWith(" | boolean, recursive?: boolean): void;");
  });

  test("a keyed function emitted without the keyed parameter throws, naming the key", () => {
    expect(() =>
      emitDeclarations(
        renamed(only(resource114Doc, "resource.create_sound_data"), "options", "opts"),
        EVERY_PIN_HOLDS,
      ),
    ).toThrow(/resource\.create_sound_data:param:options/);
  });

  test("a non-empty slot whose type is not one array throws, naming the key", () => {
    expect(() =>
      emitDeclarations(
        retyped(only(buffer114Doc, "buffer.create"), "declaration", ["string"]),
        EVERY_PIN_HOLDS,
      ),
    ).toThrow(/buffer\.create:param:declaration/);
  });

  test("an alongside drop the union lacks throws, naming the key and the drop", () => {
    expect(() =>
      emitDeclarations(retyped(only(goDoc, "go.delete"), "id", ["string", "hash", "url"]), {
        ...EVERY_PIN_HOLDS,
        nilRaisingSlots: new Map([["go.delete", [2]]]),
      }),
    ).toThrow(/go\.delete:param:id.*boolean/);
  });

  test("an alongside slot no call requires throws once binding slots are read", () => {
    expect(() =>
      emitDeclarations(only(goDoc, "go.delete"), {
        ...EVERY_PIN_HOLDS,
        nilRaisingSlots: new Map(),
      }),
    ).toThrow(/go\.delete:param:id.*recursive/);
  });
});

describe("binding-pinned anchor and playback slot corrections", () => {
  const emittedLine = (out: string, needle: string): string =>
    out.split("\n").find((line) => line.includes(needle)) ?? "";
  const ANCHOR_KEYS = new Set([
    pinEvidenceKey("PARAM_TYPE_CORRECTIONS", "gui.set_xanchor:param:anchor"),
    pinEvidenceKey("PARAM_TYPE_CORRECTIONS", "gui.set_yanchor:param:anchor"),
  ]);
  const PLAYBACK_KEYS = new Set([
    pinEvidenceKey("PARAM_TYPE_CORRECTIONS", "go.animate:param:playback"),
    pinEvidenceKey(
      "TABLE_FIELD_TYPE_OVERRIDES",
      "resource.create_atlas:param:table:animations[].playback",
    ),
    pinEvidenceKey(
      "TABLE_FIELD_TYPE_OVERRIDES",
      "resource.set_atlas:param:table:animations[].playback",
    ),
    pinEvidenceKey(
      "TABLE_FIELD_TYPE_OVERRIDES",
      "resource.get_atlas:return:data:animations[].playback",
    ),
  ]);
  const getterEvidence = (...names: string[]) =>
    new Set(names.map((name) => pinEvidenceKey("RETURN_TYPE_CORRECTIONS", name)));

  test("anchor setters follow the reference without evidence and use axis subsets with evidence", () => {
    const unpinned = emitDeclarations(parseDefoldApiDoc(gui114Doc));
    expect(emittedLine(unpinned, "function set_xanchor(")).toContain("anchor: gui.Anchor)");
    expect(emittedLine(unpinned, "function set_yanchor(")).toContain("anchor: gui.Anchor)");

    const pinned = emitDeclarations(parseDefoldApiDoc(gui114Doc), {
      bindingEvidence: ANCHOR_KEYS,
    });
    expect(emittedLine(pinned, "function set_xanchor(")).toContain(
      "anchor: Exclude<gui.Anchor, typeof gui.ANCHOR_BOTTOM | typeof gui.ANCHOR_TOP>)",
    );
    expect(emittedLine(pinned, "function set_yanchor(")).toContain(
      "anchor: Exclude<gui.Anchor, typeof gui.ANCHOR_LEFT | typeof gui.ANCHOR_RIGHT>)",
    );
  });

  test("anchor getters follow the reference without evidence and return axis subsets with evidence", () => {
    const X_SUBSET = "): Exclude<gui.Anchor, typeof gui.ANCHOR_BOTTOM | typeof gui.ANCHOR_TOP>;";
    const Y_SUBSET = "): Exclude<gui.Anchor, typeof gui.ANCHOR_LEFT | typeof gui.ANCHOR_RIGHT>;";
    const unpinned = emitDeclarations(parseDefoldApiDoc(gui114Doc));
    expect(emittedLine(unpinned, "function get_xanchor(")).toEndWith("): gui.Anchor;");
    expect(emittedLine(unpinned, "function get_yanchor(")).toEndWith("): gui.Anchor;");

    const pinned = emitDeclarations(parseDefoldApiDoc(gui114Doc), {
      bindingEvidence: getterEvidence("gui.get_xanchor", "gui.get_yanchor"),
    });
    expect(emittedLine(pinned, "function get_xanchor(")).toEndWith(X_SUBSET);
    expect(emittedLine(pinned, "function get_yanchor(")).toEndWith(Y_SUBSET);

    const xOnly = emitDeclarations(parseDefoldApiDoc(gui114Doc), {
      bindingEvidence: getterEvidence("gui.get_xanchor"),
    });
    expect(emittedLine(xOnly, "function get_xanchor(")).toEndWith(X_SUBSET);
    expect(emittedLine(xOnly, "function get_yanchor(")).toEndWith("): gui.Anchor;");
  });

  test("go.animate follows its reference without evidence and uses full Playback with evidence", () => {
    const unpinned = emitDeclarations(parseDefoldApiDoc(goDoc));
    expect(emittedLine(unpinned, "function animate(")).toContain(
      "playback: Exclude<go.Playback, typeof go.PLAYBACK_NONE>",
    );
    const pinned = emitDeclarations(parseDefoldApiDoc(goDoc), {
      bindingEvidence: PLAYBACK_KEYS,
    });
    expect(emittedLine(pinned, "function animate(")).toContain("playback: go.Playback");
  });

  test("a param correction does not apply when its key holds only under another table's name", () => {
    const key = "go.animate:param:playback";
    const elsewhere = emitDeclarations(parseDefoldApiDoc(goDoc), {
      bindingEvidence: new Set([
        pinEvidenceKey("TABLE_FIELD_TYPE_OVERRIDES", key),
        pinEvidenceKey("RETURN_TYPE_CORRECTIONS", key),
        key,
      ]),
    });
    expect(emittedLine(elsewhere, "function animate(")).toContain(
      "playback: Exclude<go.Playback, typeof go.PLAYBACK_NONE>",
    );
  });

  test("prose-table atlas playback follows its reference without evidence and uses full Playback with evidence", () => {
    const unpinned = emitDeclarations(parseDefoldApiDoc(resourceDoc));
    expect(emittedLine(unpinned, "function set_atlas(")).not.toContain("playback?: go.Playback;");
    expect(emittedLine(unpinned, "function create_atlas(")).not.toContain(
      "playback?: go.Playback;",
    );
    expect(emittedLine(unpinned, "function get_atlas(")).not.toContain("playback: go.Playback;");

    const pinned = emitDeclarations(parseDefoldApiDoc(resourceDoc), {
      bindingEvidence: PLAYBACK_KEYS,
    });
    expect(emittedLine(pinned, "function set_atlas(")).toContain("playback?: go.Playback;");
    expect(emittedLine(pinned, "function create_atlas(")).toContain("playback?: go.Playback;");
    expect(emittedLine(pinned, "function get_atlas(")).toContain("playback: go.Playback;");
  });

  test("struct-member atlas playback stays reference-derived through the evidence-aware path", () => {
    const target = loadApiTargets().find((candidate) => candidate.default === true);
    const entry = MODULE_MANIFEST.find((candidate) => candidate.namespace === "resource");
    if (!target || !entry) throw new Error("missing default resource target");
    const options = targetBindingOptions(target);
    const pinnedEvidence = options.bindingEvidence;
    if (!pinnedEvidence) throw new Error("default target has no binding evidence");
    for (const bindingEvidence of [new Set<string>(), pinnedEvidence]) {
      const out = generateModuleDeclaration(entry, { ...options, bindingEvidence }).contents;
      expect(out).toContain("playback?: go.Playback;");
      expect(out).toContain("playback: go.Playback;");
    }
  });
});

describe("engine index base notes", () => {
  function docBlock(doc: unknown, fnName: string): string {
    const lines = emitDeclarations(parseDefoldApiDoc(doc), EVERY_PIN_HOLDS).split("\n");
    const at = lines.findIndex((line) => line.includes(`function ${fnName}(`));
    if (at < 0) throw new Error(`no emitted function ${fnName}`);
    let start = at;
    while (start > 0 && !lines[start]?.includes("/**")) start -= 1;
    return lines.slice(start, at).join("\n");
  }

  function tagLine(block: string, tag: string): string {
    const line = block.split("\n").find((candidate) => candidate.includes(tag));
    if (line === undefined) throw new Error(`no ${tag} in\n${block}`);
    return line;
  }

  const occurrences = (text: string, needle: string): number => text.split(needle).length - 1;

  test("a native-1 position states its base and that it passes unchanged", () => {
    expect(tagLine(docBlock(b2dFixture113Doc, "get_density"), "@param fixture_index")).toEndWith(
      "**⚠️ 1-based; passed to Defold unchanged.**",
    );
    const line = tagLine(docBlock(b2dBody113Doc, "destroy_shape"), "@param shape_index");
    expect(line).toContain("1-based shape index");
    expect(line).toEndWith("**⚠️ 1-based; passed to Defold unchanged.**");
    expect(occurrences(line, "passed to Defold unchanged")).toBe(1);
  });

  test("an authored body, shape_index overload states its native base", () => {
    const { block } = memberBlock(b2dShapeDoc, "function get_body(body:");
    expect(tagLine(block, "@param shape_index")).toEndWith(
      "**⚠️ 1-based; passed to Defold unchanged.**",
    );
    expect(block).not.toContain("@example");
  });

  test("a sentinel value gains no note", () => {
    expect(tagLine(docBlock(tilemapDoc, "set_tile"), "@param tile")).not.toContain("based");
  });

  test("a native-0 position states its base and that it passes unchanged", () => {
    expect(tagLine(docBlock(gui113Doc, "get_index"), "@returns")).toContain(
      "the index of the node. **0️⃣ 0-based; passed to Defold unchanged.**",
    );
    expect(tagLine(docBlock(crash113Doc, "get_user_field"), "@param index")).toContain(
      "user data slot index. **0️⃣ 0-based; passed to Defold unchanged.**",
    );
    const line = tagLine(docBlock(crash113Doc, "set_user_field"), "@param index");
    expect(line).toContain("slot index. 0-indexed");
    expect(line).toEndWith("**0️⃣ 0-based; passed to Defold unchanged.**");
  });

  test("a table field states its base and that it passes unchanged", () => {
    expect(tagLine(docBlock(b2dBody113Doc, "get_fixtures"), "@returns")).toContain(
      "**⚠️ `index` is 1-based; passed to Defold unchanged.**",
    );
  });

  test("a classified field of an overridden return states its base once", () => {
    const block = docBlock(b2dBody113Doc, "create_shape");
    expect(tagLine(block, "@returns")).toContain(
      "**⚠️ `index` is 1-based; passed to Defold unchanged.**",
    );
    expect(occurrences(block, "passed to Defold unchanged")).toBe(1);
  });

  test("an overridden return with no classified field gains no @returns", () => {
    expect(docBlock(sysDoc, "save")).not.toContain("@returns");
  });

  test("options.index keeps upstream's 1-based doc and gains its field note once", () => {
    const block = docBlock(guiDoc, "set");
    expect(block).toContain("index into array property (1 based)");
    expect(occurrences(block, "**⚠️ `index` is 1-based; passed to Defold unchanged.**")).toBe(1);
  });

  function memberBlock(doc: unknown, signaturePrefix: string): { block: string; line: string } {
    const lines = emitDeclarations(parseDefoldApiDoc(doc)).split("\n");
    const at = lines.findIndex((line) => line.trim().startsWith(signaturePrefix));
    if (at < 0) throw new Error(`no emitted member ${signaturePrefix}`);
    let start = at;
    while (start > 0 && !lines[start]?.includes("/**")) start -= 1;
    return { block: lines.slice(start, at).join("\n"), line: lines[at] ?? "" };
  }

  function slotBullet(block: string, slot: string): string {
    const line = block.split("\n").find((candidate) => candidate.includes(`- \`${slot}\` — `));
    if (line === undefined) throw new Error(`no ${slot} bullet in\n${block}`);
    return line;
  }

  test("a multi-return function names the base of each classified tuple slot", () => {
    const { block } = memberBlock(socketDoc, "send(data: string");
    expect(block).toContain("@returns");
    expect(slotBullet(block, "index").trimEnd()).toEndWith(
      "**⚠️ 1-based; passed to Defold unchanged.**",
    );
    expect(slotBullet(block, "lastindex").trimEnd()).toEndWith(
      "**⚠️ 1-based; passed to Defold unchanged.**",
    );
    expect(slotBullet(block, "error")).not.toContain("based");
  });

  test("a multi-return function's marked note leads each classified bound", () => {
    const { block } = memberBlock(tilemapDoc, "function get_bounds(");
    for (const axis of ["x", "y"]) {
      expect(slotBullet(block, axis).trimEnd()).toEndWith(
        "**⚠️ 1-based; passed to Defold unchanged.**",
      );
    }
    expect(slotBullet(block, "w")).not.toContain("based");
  });

  test("a multi-return function's tuple type is unchanged by its slot docs", () => {
    expect(memberBlock(socketDoc, "send(data: string").line.trim()).toBe(
      "send(data: string, i?: number, j?: number): LuaMultiReturn<[number | undefined, string | undefined, number | undefined]>;",
    );
  });

  test("a multi-return function with no classified slot gains no @returns", () => {
    expect(memberBlock(socketDoc, "receive(pattern?").block).not.toContain("@returns");
  });
});

describe("library index base notes", () => {
  const CURATED_API_DOC_DIR = resolve(import.meta.dir, "../fixtures/extension-docs");
  const curatedDoc = (page: string): unknown =>
    JSON.parse(readFileSync(join(CURATED_API_DOC_DIR, `${page}.json`), "utf8"));

  function docBlock(emitted: string, fnName: string): string {
    const lines = emitted.split("\n");
    const at = lines.findIndex((line) => line.includes(`function ${fnName}(`));
    if (at < 0) throw new Error(`no emitted function ${fnName}`);
    let start = at;
    while (start > 0 && !lines[start]?.includes("/**")) start -= 1;
    return lines.slice(start, at).join("\n");
  }

  function paramDoc(block: string, param: string): string {
    const lines = block.split("\n");
    const at = lines.findIndex((line) => line.includes(`@param ${param} `));
    if (at < 0) throw new Error(`no @param ${param} in\n${block}`);
    const end = lines.findIndex((line, index) => index > at && /@(?:param|returns)\b/.test(line));
    return lines.slice(at, end < 0 ? undefined : end).join("\n");
  }

  const classifications = parseLibraryIndexSlotClassifications({
    "steam/steam.friends_get_friend_by_index:param:iFriend": { class: "native-0", evidence: "x" },
    "spine.gui/gui.cancel_spine:param:options:track": { class: "native-1", evidence: "x" },
  });

  test("a library page's classified param names the library as its receiver", () => {
    const emitted = emitDeclarations(parseDefoldApiDoc(curatedDoc("steam")), {
      indexBaseSource: { pages: ["steam"], classifications },
    });
    expect(paramDoc(docBlock(emitted, "friends_get_friend_by_index"), "iFriend")).toEndWith(
      "**0️⃣ 0-based; passed to `steam` unchanged.**",
    );
    expect(emitted.includes("passed to Defold")).toBe(false);
  });

  test("a library field note reads the map under the page key, not the element's namespace", () => {
    const module = parseDefoldApiDoc(curatedDoc("spine.gui"));
    const noted = emitDeclarations(module, {
      indexBaseSource: { pages: ["spine.gui"], classifications },
    });
    expect(paramDoc(docBlock(noted, "cancel_spine"), "options")).toContain(
      "**⚠️ `track` is 1-based; passed to `spine.gui` unchanged.**",
    );
    const unnoted = emitDeclarations(module, { indexBaseSource: { pages: [], classifications } });
    expect(docBlock(unnoted, "cancel_spine")).not.toContain("based; passed to");
  });

  test("a library page reads its notes only from the map its source carries", () => {
    const module = parseDefoldApiDoc(curatedDoc("spine.gui"));
    const unnoted = emitDeclarations(module, {
      indexBaseSource: { pages: ["spine.gui"], classifications: new Map() },
    });
    expect(docBlock(unnoted, "cancel_spine")).not.toContain("based; passed to");
  });

  test("a declaration with no library page never gains an engine note", () => {
    const unnoted = emitDeclarations(parseDefoldApiDoc(guiDoc), {
      indexBaseSource: { pages: [], classifications },
    });
    expect(unnoted.includes("passed to Defold")).toBe(false);
    expect(docBlock(emitDeclarations(parseDefoldApiDoc(guiDoc)), "set")).toContain(
      "**⚠️ `index` is 1-based; passed to Defold unchanged.**",
    );
  });
});

describe("overload slot aliases", () => {
  // Regen resolves the graphics enum the state corrections narrow; a lone
  // render doc needs it declared.
  const declaredTypes = new Map([["graphics.STATE", "graphics.State"]]);
  const emittedLines = (doc: Parameters<typeof parseDefoldApiDoc>[0]): string[] =>
    emitDeclarations(parseDefoldApiDoc(doc), { declaredTypes })
      .split("\n")
      .map((line) => line.trim());

  const slotDeclarations = (lines: readonly string[]): string[] =>
    lines.filter((line) => /^(?:export )?(?:type|interface) RenderTargetParams\b/.test(line));

  test("render.RenderTargetParams is the reference's own declaration where the reference declares it", () => {
    const lines = emittedLines(render114Doc);
    const [only, ...rest] = slotDeclarations(lines);
    expect(rest).toEqual([]);
    expect(only).toStartWith("type RenderTargetParams = {");
    expect(lines.join("\n")).not.toContain("render_target_params =");
  });

  test("render.RenderTargetParams aliases the slot type where the reference leaves the slot a table", () => {
    const lines = emittedLines(render113Doc);
    expect(slotDeclarations(lines)).toEqual(["type RenderTargetParams = PlainTable;"]);
    expect(lines.join("\n")).not.toContain("render_target_params =");
  });

  test("a namespace without the aliased slot declares no alias", () => {
    expect(emitDeclarations(parseDefoldApiDoc(sprite114Doc))).not.toContain("RenderTargetParams");
  });

  const slotSignatures = (doc: Parameters<typeof parseDefoldApiDoc>[0]): string[] =>
    emitSymbolSignatures(parseDefoldApiDoc(doc), { declaredTypes })
      .filter(
        (entry) =>
          entry.identity.kind === "TYPEDEF" && entry.identity.name === "RenderTargetParams",
      )
      .map((entry) => entry.tsSignature);

  test("the slot alias signs the line the declarations print", () => {
    expect(slotSignatures(render113Doc)).toEqual(slotDeclarations(emittedLines(render113Doc)));
    expect(slotSignatures(render113Doc)).toEqual(["type RenderTargetParams = PlainTable;"]);
  });

  test("the reference's own declaration is the slot's only signature where the reference declares it", () => {
    const [only, ...rest] = slotSignatures(render114Doc);
    expect(rest).toEqual([]);
    expect(only).toStartWith("type RenderTargetParams = {");
  });
});

describe("signatures upstream documents in prose", () => {
  function emittedLine(doc: Parameters<typeof parseDefoldApiDoc>[0], needle: string): string {
    const out = emitDeclarations(parseDefoldApiDoc(doc), EVERY_PIN_HOLDS);
    const line = out.split("\n").find((l) => l.includes(needle));
    if (line === undefined) throw new Error(`no emitted line contains ${needle}`);
    return line;
  }

  test("model.play_anim's complete_function receives self, the message id and the completion message", () => {
    expect(emittedLine(model113Doc, "function play_anim(")).toContain(
      'complete_function?: (self: unknown, message_id: Hash, message: BuiltinMessages["model_animation_done"]) => void',
    );
  });

  test("model.play_anim's complete_function takes no sender where the reference types one", () => {
    expect(emittedLine(model114Doc, "function play_anim(")).toContain(
      'complete_function?: (self: unknown, message_id: Hash, message: BuiltinMessages["model_animation_done"]) => void',
    );
  });

  test("sprite.play_flipbook's complete_function receives the documented completion message", () => {
    expect(emittedLine(sprite113Doc, "function play_flipbook(")).toContain(
      "complete_function?: (self: unknown, message_id: Hash, message: { current_tile: number; id: Hash }, sender: Url) => void",
    );
  });

  test("collectionproxy.load's callback receives a Hash message id, a record message and a Url sender", () => {
    expect(emittedLine(collectionproxy113Doc, "function load(")).toContain(
      "(self: unknown, message_id: Hash, message: Record<string | number, unknown>, sender: Url) => void",
    );
  });

  test("collectionproxy.load's callback takes the reference's message struct where the reference types it", () => {
    expect(emittedLine(collectionproxy114Doc, "function load(")).toContain(
      "(self: unknown, message_id: Hash, message: collectionproxy.LoadData, sender: Url) => void",
    );
  });

  test("window.set_listener's callback keeps the event union and takes the reference's data struct where the reference types it", () => {
    const line = emittedLine(window114Doc, "function set_listener(");
    expect(line).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a TS template literal type in emitted text
      "event: (typeof window)[Extract<keyof typeof window, `WINDOW_EVENT_${string}`>]",
    );
    expect(line).toContain("data: window.EventData) => void) | undefined");
  });

  test("sprite.play_flipbook's complete_function keeps the inline completion message where the reference types it", () => {
    expect(emittedLine(sprite114Doc, "function play_flipbook(")).toContain(
      "message: { current_tile: number; id: Hash }",
    );
  });

  test("socket.protect returns a function yielding nil and an error message", () => {
    expect(emittedLine(socketDoc, "function protect(").trim()).toBe(
      "function protect(func: (...args: unknown[]) => unknown): (...args: unknown[]) => LuaMultiReturn<[unknown, string | undefined]>;",
    );
  });

  test("socket.newtry returns a try function that unwraps its first argument, rejects a boxed multi-return, and takes no finalizer", () => {
    expect(emittedLine(socketDoc, "function newtry(").trim()).toBe(
      "function newtry(finalizer?: () => void): <T>(value: T | undefined, ...rest: T extends { readonly __tstlMultiReturn: unknown } ? [boxedMultiReturn: never] : unknown[]) => T;",
    );
  });
});

describe("corrections the engine bindings demand", () => {
  // One representative slot per correction class, emitted from the real
  // fixture, so a correction keyed to a slot the emitter never reads reds here.
  function line(doc: unknown, marker: string): string {
    const out = emitDeclarations(parseDefoldApiDoc(doc), EVERY_PIN_HOLDS);
    const found = out.split("\n").find((l) => l.includes(marker));
    if (found === undefined) throw new Error(`no emitted line contains ${marker}`);
    return found.trim();
  }

  test("a slot the binding refuses to go without is required", () => {
    expect(line(collectionfactoryDoc, "function load(")).toBe(
      "function load(url: string | Url, complete_function: (self: unknown, url: Url, result: boolean) => void): void;",
    );
  });

  test("a slot the binding reads past lua_isnil must be passed but may be undefined", () => {
    expect(line(guiDoc, "function move_above(")).toBe(
      'function move_above(node: Opaque<"node">, reference: Opaque<"node"> | undefined): void;',
    );
    expect(line(windowDoc, "function set_listener(")).toContain(
      "callback: ((self: unknown, event: ",
    );
    expect(line(windowDoc, "function set_listener(")).toContain(") => void) | undefined): void;");
  });

  test("a slot the binding reads as omissible is optional", () => {
    expect(line(goDoc, "function world_to_local_position(")).toBe(
      "export function world_to_local_position(position: Vector3, url?: string | Hash | Url): Vector3;",
    );
  });

  test("a type the binding also takes is added, and one it raises on is removed", () => {
    expect(line(camera113Doc, "function get_fov(")).toBe(
      "function get_fov(camera?: Url | number | string | Hash): number;",
    );
    expect(line(soundDoc, "function get_group_name(")).toBe(
      "function get_group_name(group: Hash): string;",
    );
  });

  test("a value the binding returns undocumented is declared", () => {
    expect(line(sysDoc, "function save(")).toBe(
      "function save(filename: string, table: LuaPairsIterable<string | number | Hash, unknown> | (PlainTable & { readonly __tstlIterable?: never }) | readonly unknown[]): boolean;",
    );
  });

  test("a function is declared under the name the binding registers", () => {
    const out = emitDeclarations(parseDefoldApiDoc(sysDoc));
    expect(out).toContain("function set_render_enabled(enable: boolean): void;");
    expect(out).not.toContain("function set_render_enable(");
  });

  test("a table field the binding reads is declared", () => {
    expect(line(b2dWorldDoc, "function cast_shape(")).toContain(
      "radius: number; center1: Vector3; center2: Vector3 }",
    );
  });
});

describe("defaultMapType LuaLS fallback", () => {
  test("a whole-token miss resolves through the LuaLS grammar", () => {
    expect(defaultMapType("hash[]")).toBe("Hash[]");
    expect(defaultMapType("table<string|hash, any>")).toBe("LuaTable<string | Hash, unknown>");
    expect(
      defaultMapType("fun(self:script_instance, handle:timer_handle, time_elapsed:number)"),
    ).toBe("(self: unknown, handle: number, time_elapsed: number) => void");
    expect(defaultMapType("buffer_data")).toBe(
      'Opaque<"buffer"> & { length: LuaLengthMethod<number> }',
    );
    expect(defaultMapType("socket_client")).toBe("SocketClient");
    expect(defaultMapType("client")).toBe("SocketClient");
    expect(defaultMapType("message.physics.collision_event")).toBe(
      'BuiltinMessages["collision_event"]',
    );
  });

  test("a message only the engine declares resolves to its BuiltinMessages entry", () => {
    expect(defaultMapType("message.sound.pause_sound")).toBe('BuiltinMessages["pause_sound"]');
    expect(defaultMapType("message.render.set_view_projection")).toBe(
      'BuiltinMessages["set_view_projection"]',
    );
  });

  test("a bare table takes PlainTable in input position and the readable record elsewhere", () => {
    const vocabularyMapType = mapTypeWithVocabulary({ leaves: { widget: "Widget" } });
    for (const mapType of [defaultMapType, vocabularyMapType]) {
      expect(mapType("table", "input")).toBe("PlainTable");
      expect(mapType("table")).toBe("Record<string | number, unknown>");
      expect(mapType("table", "output")).toBe("Record<string | number, unknown>");
    }
  });

  test("1.13.1 tokens keep their whole-token mapping", () => {
    expect(defaultMapType("table")).toBe("Record<string | number, unknown>");
    expect(defaultMapType("function(self, url, result)")).toBe(
      "(self: unknown, url: unknown, result: unknown) => void",
    );
  });

  test("a composite is known only when every leaf resolves", () => {
    expect(isKnownDefoldTypeToken("hash[]")).toBe(true);
    expect(isKnownDefoldTypeToken("table<string|hash, any>")).toBe(true);
    expect(isKnownDefoldTypeToken("message.physics.collision_event")).toBe(true);
    expect(isKnownDefoldTypeToken("hash|mystery_leaf")).toBe(false);
    expect(isKnownDefoldTypeToken("message.physics.collision_info")).toBe(false);
  });
});

describe("ENUM declarations", () => {
  // Verbatim from the Defold 1.13.2 ref-doc (`scripts-script_factory.cpp_doc.json`).
  const factoryStatus = {
    type: "ENUM",
    name: "factory.STATUS",
    brief: "Factory status values",
    description: "Factory status values",
    returnvalues: [],
    parameters: [],
    examples: "",
    replaces: "",
    error: "",
    tparams: [],
    members: [
      { name: "factory.STATUS_LOADED", doc: "The factory resources are loaded.", type: "" },
      { name: "factory.STATUS_LOADING", doc: "The factory resources are loading.", type: "" },
      { name: "factory.STATUS_UNLOADED", doc: "The factory resources are unloaded.", type: "" },
    ],
    notes: [],
    language: "",
  };

  // Verbatim from the Defold 1.13.2 ref-doc (`editor.apidoc_doc.json`).
  const editorUiColor = {
    type: "ENUM",
    name: "editor.ui.COLOR",
    brief: "constants for color enums",
    description: "Constants for color enums",
    returnvalues: [],
    parameters: [{ name: "value", doc: "enum value", types: ["string"], is_optional: "False" }],
    examples: "",
    replaces: "",
    error: "",
    tparams: [],
    members: [
      { name: "editor.ui.COLOR.TEXT", doc: '<code>"text"</code>', type: "" },
      { name: "editor.ui.COLOR.HINT", doc: '<code>"hint"</code>', type: "" },
      { name: "editor.ui.COLOR.OVERRIDE", doc: '<code>"override"</code>', type: "" },
      { name: "editor.ui.COLOR.WARNING", doc: '<code>"warning"</code>', type: "" },
      { name: "editor.ui.COLOR.ERROR", doc: '<code>"error"</code>', type: "" },
    ],
    notes: [],
    language: "",
  };

  // The shape 1.13.1 shipped the same names in: one element per member.
  function asPre1132Elements(
    enumElement: { members: readonly { name: string; doc: string }[] },
    type: "CONSTANT" | "VARIABLE",
  ) {
    return enumElement.members.map((m) => ({
      type,
      name: m.name,
      brief: m.doc,
      description: m.doc,
    }));
  }

  function constLines(out: string): string[] {
    return out.split("\n").filter((line) => /^\s*const /.test(line));
  }

  // Each `const` member's dotted path through the namespaces that enclose it.
  function constPaths(out: string): string[] {
    const stack: string[] = [];
    const paths: string[] = [];
    for (const line of out.split("\n")) {
      const open = /^\s*(?:export )?(?:declare )?namespace ([\w$]+) \{$/.exec(line);
      if (open) {
        stack.push(open[1] as string);
        continue;
      }
      if (/^\s*\}$/.test(line)) {
        stack.pop();
        continue;
      }
      const member = /^\s*(?:export )?const ([\w$]+):/.exec(line);
      if (member) paths.push([...stack, member[1]].join("."));
    }
    return paths.sort();
  }

  const factoryEnumModule = parseDefoldApiDoc({
    info: { namespace: "factory" },
    elements: [factoryStatus],
  });
  const editorEnumModule = parseDefoldApiDoc({
    info: { namespace: "editor" },
    elements: [editorUiColor],
  });

  test("each member emits the line its pre-1.13.2 constant emitted", () => {
    const fromEnum = constLines(emitDeclarations(factoryEnumModule));
    const fromConstants = constLines(
      emitDeclarations(
        parseDefoldApiDoc({
          info: { namespace: "factory" },
          elements: asPre1132Elements(factoryStatus, "CONSTANT"),
        }),
      ),
    );
    expect(fromConstants).toHaveLength(3);
    expect(fromEnum).toEqual(fromConstants);
  });

  test("each enum emits one union alias named after it, over its members in order", () => {
    const aliases = emitDeclarations(factoryEnumModule)
      .split("\n")
      .filter((line) => line.trimStart().startsWith("type Status "));
    expect(aliases).toEqual([
      "  type Status = typeof factory.STATUS_LOADED | typeof factory.STATUS_LOADING | typeof factory.STATUS_UNLOADED;",
    ]);
  });

  test("the enum alias signs as a typedef the declarations carry verbatim", () => {
    const declarations = emitDeclarations(factoryEnumModule);
    const typedef = emitSymbolSignatures(factoryEnumModule).find(
      (entry) => entry.identity.kind === "TYPEDEF" && entry.identity.name === "Status",
    );
    expect(typedef?.tsSignature).toBe(
      "type Status = typeof factory.STATUS_LOADED | typeof factory.STATUS_LOADING | typeof factory.STATUS_UNLOADED;",
    );
    expect(declarations).toContain(typedef?.tsSignature as string);
  });

  test("a string-valued enum brands its members string", () => {
    const out = emitDeclarations(editorEnumModule);
    expect(out).toContain('const TEXT: string & { readonly __brand: "editor.ui.COLOR.TEXT" };');
    expect(out).not.toContain('number & { readonly __brand: "editor.ui.COLOR.');
  });

  test("nested editor members emit at the nested path the 1.13.1 variables used", () => {
    const fromEnum = constPaths(emitDeclarations(editorEnumModule));
    const fromVariables = constPaths(
      emitDeclarations(
        parseDefoldApiDoc({
          info: { namespace: "editor" },
          elements: asPre1132Elements(editorUiColor, "VARIABLE"),
        }),
      ),
    );
    expect(fromVariables).toHaveLength(5);
    expect(fromEnum).toEqual(fromVariables);
  });

  test("a nested enum's alias is declared beside the namespace holding its members", () => {
    const lines = emitDeclarations(editorEnumModule).split("\n");
    const ui = lines.findIndex((line) => line.trim() === "namespace ui {");
    const alias = lines.findIndex((line) => line.trim().startsWith("type Color = "));
    const color = lines.findIndex((line) => line.trim() === "namespace COLOR {");
    expect(ui).toBeGreaterThan(-1);
    expect(alias).toBeGreaterThan(ui);
    expect(color).toBeGreaterThan(ui);
    expect(lines[alias]?.trim()).toBe(
      "type Color = typeof editor.ui.COLOR.TEXT | typeof editor.ui.COLOR.HINT | typeof editor.ui.COLOR.OVERRIDE | typeof editor.ui.COLOR.WARNING | typeof editor.ui.COLOR.ERROR;",
    );
  });

  test("every nested member and alias signs as text its declarations carry", () => {
    const declarations = emitDeclarations(editorEnumModule);
    const signatures = emitSymbolSignatures(editorEnumModule);
    expect(
      signatures.filter((entry) => entry.identity.kind === "CONSTANT").map((e) => e.identity.name),
    ).toEqual([
      "editor.ui.COLOR.ERROR",
      "editor.ui.COLOR.HINT",
      "editor.ui.COLOR.OVERRIDE",
      "editor.ui.COLOR.TEXT",
      "editor.ui.COLOR.WARNING",
    ]);
    expect(
      signatures.filter((entry) => entry.identity.kind === "TYPEDEF").map((e) => e.identity.name),
    ).toEqual(["ui.Color"]);
    const missing = signatures
      .filter((entry) => !declarations.includes(entry.tsSignature))
      .map((entry) => entry.tsSignature);
    expect(missing).toEqual([]);
  });

  test("a `<ENUM>|nil` member admits undefined while a slot or alias naming it stays branded", () => {
    const module = parseDefoldApiDoc({
      info: { namespace: "graphics" },
      elements: [
        {
          type: "ENUM",
          name: "graphics.TEXTURE_FORMAT",
          parameters: [],
          members: [
            { name: "graphics.TEXTURE_FORMAT_RGBA", doc: "", type: "" },
            {
              name: "graphics.TEXTURE_FORMAT_BGRA8U",
              doc: "",
              type: "graphics.TEXTURE_FORMAT|nil",
            },
          ],
        },
        {
          type: "FUNCTION",
          name: "graphics.use",
          parameters: [{ name: "format", types: ["graphics.TEXTURE_FORMAT_BGRA8U"] }],
        },
      ],
    });
    const out = emitDeclarations(module);
    expect(out).toContain(
      'const TEXTURE_FORMAT_BGRA8U: number & { readonly __brand: "graphics.TEXTURE_FORMAT_BGRA8U" } | undefined;',
    );
    expect(out).toContain(
      'const TEXTURE_FORMAT_RGBA: number & { readonly __brand: "graphics.TEXTURE_FORMAT_RGBA" };',
    );
    expect(out).toContain(
      'function use(format: number & { readonly __brand: "graphics.TEXTURE_FORMAT_BGRA8U" }): void;',
    );
    expect(out).toContain(
      "type TextureFormat = typeof graphics.TEXTURE_FORMAT_RGBA | NonNullable<typeof graphics.TEXTURE_FORMAT_BGRA8U>;",
    );
  });
});

describe("STRUCT and TYPEDEF declarations", () => {
  // Verbatim from the Defold 1.13.2 ref-doc (`scripts-script_physics.cpp_doc.json`).
  const physicsShapeType = {
    type: "ENUM",
    name: "physics.SHAPE_TYPE",
    brief: "Shape types",
    description: "Shape types",
    returnvalues: [],
    parameters: [],
    examples: "",
    replaces: "",
    error: "",
    tparams: [],
    members: [
      { name: "physics.SHAPE_TYPE_BOX", doc: "Box shape.", type: "" },
      {
        name: "physics.SHAPE_TYPE_CAPSULE",
        doc: "Capsule shape; supported only by 3D physics.",
        type: "",
      },
      { name: "physics.SHAPE_TYPE_HULL", doc: "Convex hull shape.", type: "" },
      {
        name: "physics.SHAPE_TYPE_MESH",
        doc: "Triangle mesh shape; supported only by the Bullet 3D backend.",
        type: "",
      },
      { name: "physics.SHAPE_TYPE_SPHERE", doc: "Sphere shape.", type: "" },
    ],
    notes: [],
    language: "",
  };

  // Verbatim from the Defold 1.13.2 ref-doc (`scripts-script_physics.cpp_doc.json`).
  const physicsShapeData = {
    type: "STRUCT",
    name: "physics.shape_data",
    brief: "Collision shape data",
    description: "The available geometry fields depend on <code>type</code>.",
    returnvalues: [],
    parameters: [],
    examples: "",
    replaces: "",
    error: "",
    tparams: [],
    members: [
      { name: "type", doc: "shape type", type: "physics.SHAPE_TYPE" },
      { name: "diameter?", doc: "sphere diameter or capsule pole diameter", type: "number" },
      { name: "dimensions?", doc: "box dimensions", type: "vector3" },
      { name: "height?", doc: "capsule height", type: "number" },
    ],
    notes: [],
    language: "",
  };

  // Verbatim from the Defold 1.13.2 ref-doc (`scripts-script_physics.cpp_doc.json`).
  const physicsEvent = {
    type: "TYPEDEF",
    name: "physics.event",
    brief: "Physics world event",
    description:
      "An event delivered to a physics world listener. Inspect its <code>type</code> field to\ndetermine which event-specific fields are available.",
    returnvalues: [],
    parameters: [
      {
        name: "value",
        doc: "physics event data",
        types: [
          "message.physics.contact_point_event",
          "message.physics.collision_event",
          "message.physics.trigger_event",
          "message.physics.ray_cast_response",
          "message.physics.ray_cast_missed",
        ],
        is_optional: "False",
      },
    ],
    examples: "",
    replaces: "",
    error: "",
    tparams: [],
    members: [],
    notes: [],
    language: "",
  };

  // Verbatim from the Defold 1.13.2 ref-doc (`scripts-script_collectionproxy.cpp_doc.json`).
  const timeStepMode = {
    type: "TYPEDEF",
    name: "collectionproxy.TIME_STEP_MODE",
    brief: "Collection proxy time-step mode",
    description:
      "The runtime message uses numeric modes rather than exported Lua constants:\n0 updates continuously and 1 updates in discrete steps.",
    returnvalues: [],
    parameters: [{ name: "value", doc: "time-step mode", types: ["0", "1"], is_optional: "False" }],
    examples: "",
    replaces: "",
    error: "",
    tparams: [],
    members: [],
    notes: [],
    language: "",
  };

  // Verbatim from the Defold 1.13.2 ref-doc (`luasocket-luasocket.doc_h_doc.json`),
  // prose and examples elided.
  const socketClient = {
    type: "TYPEDEF",
    name: "socket_client",
    brief: "TCP client object",
    parameters: [
      { name: "value", doc: "connected TCP socket", types: ["userdata"], is_optional: "False" },
    ],
    members: [],
  };

  // Verbatim from the Defold 1.13.2 ref-doc (`src-script_vmath.cpp_doc.json`), prose
  // and examples elided.
  const vmathVector = {
    type: "TYPEDEF",
    name: "vector",
    brief: "Dynamically sized numeric vector",
    parameters: [
      { name: "value", doc: "dynamically sized vector", types: ["userdata"], is_optional: "False" },
    ],
    members: [],
  };

  // Verbatim from the Defold 1.13.2 ref-doc (`scripts-bullet3d-script_bullet3d_constraint.cpp_doc.json`).
  const btTypedConstraint = {
    type: "TYPEDEF",
    name: "btTypedConstraint",
    brief: "Bullet typed constraint",
    description: "Bullet typed constraint",
    returnvalues: [],
    parameters: [
      { name: "value", doc: "opaque constraint handle", types: ["userdata"], is_optional: "False" },
    ],
    examples: "",
    replaces: "",
    error: "",
    tparams: [],
    members: [],
    notes: [],
    language: "",
  };

  // Verbatim from the Defold 1.13.2 ref-doc (`scripts-box2d-script_box2d.cpp_doc.json`),
  // members after the first two elided.
  const revoluteDefinition = {
    type: "STRUCT",
    name: "b2d.joint.revolute_definition",
    brief: "Box2D revolute-joint definition",
    description: "Box2D revolute-joint definition",
    parameters: [],
    members: [
      { name: "local_anchor_a?", doc: "Local anchor on the first body.", type: "vector3" },
      { name: "local_anchor_b?", doc: "Local anchor on the second body.", type: "vector3" },
    ],
  };

  const aliasLine = (out: string, name: string): string | undefined =>
    out
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith(`type ${name} =`));

  const physicsModule = parseDefoldApiDoc({
    info: { namespace: "physics" },
    elements: [physicsShapeType, physicsShapeData, physicsEvent],
  });

  test("a struct emits an interface with its members' optionality, types and docs", () => {
    const lines = emitDeclarations(physicsModule).split("\n");
    const start = lines.indexOf("  interface ShapeData {");
    expect(start).toBeGreaterThan(-1);
    expect(lines.slice(start, start + 18)).toEqual([
      "  interface ShapeData {",
      "    /**",
      "     * shape type",
      "     */",
      "    type: physics.ShapeType;",
      "    /**",
      "     * sphere diameter or capsule pole diameter",
      "     */",
      "    diameter?: number;",
      "    /**",
      "     * box dimensions",
      "     */",
      "    dimensions?: Vector3;",
      "    /**",
      "     * capsule height",
      "     */",
      "    height?: number;",
      "  }",
    ]);
    expect(lines.slice(0, start).some((line) => line === "declare namespace physics {")).toBe(true);
  });

  test("a struct signs as a typedef whose member lines the declarations carry", () => {
    const declarations = emitDeclarations(physicsModule);
    const shapeData = emitSymbolSignatures(physicsModule).find(
      (entry) => entry.identity.kind === "TYPEDEF" && entry.identity.name === "ShapeData",
    );
    expect(shapeData?.tsSignature).toBe(
      "interface ShapeData { type: physics.ShapeType; diameter?: number; dimensions?: Vector3; height?: number; }",
    );
    for (const member of ["type: physics.ShapeType;", "diameter?: number;", "height?: number;"]) {
      expect(declarations).toContain(`    ${member}`);
    }
  });

  test("a union typedef aliases its arms", () => {
    const other = parseDefoldApiDoc({
      info: { namespace: "physics" },
      elements: [{ ...physicsEvent, name: "physics.other_event" }],
    });
    expect(aliasLine(emitDeclarations(other), "OtherEvent")).toBe(
      'type OtherEvent = BuiltinMessages["contact_point_event"] | BuiltinMessages["collision_event"] | BuiltinMessages["trigger_event"] | BuiltinMessages["ray_cast_response"] | BuiltinMessages["ray_cast_missed"];',
    );
  });

  test("the physics listener event union gives each message arm its `type` hash", () => {
    expect(aliasLine(emitDeclarations(physicsModule), "Event")).toBe(
      'type Event = BuiltinMessages["contact_point_event"] & { type: Hash<"contact_point_event"> } | BuiltinMessages["collision_event"] & { type: Hash<"collision_event"> } | BuiltinMessages["trigger_event"] & { type: Hash<"trigger_event"> } | BuiltinMessages["ray_cast_response"] & { type: Hash<"ray_cast_response"> } | BuiltinMessages["ray_cast_missed"] & { type: Hash<"ray_cast_missed"> };',
    );
  });

  test("on the 1.14.0 reference only the listener event union carries `type`", () => {
    const out = emitDeclarations(parseDefoldApiDoc(physics114Doc));
    expect(aliasLine(out, "Event")).toContain(
      'BuiltinMessages["collision_event"] & { type: Hash<"collision_event"> }',
    );
    const raycast = out
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith("function raycast("));
    expect(raycast).toContain('BuiltinMessages["ray_cast_response"]');
    expect(raycast).not.toContain("type: Hash");
  });

  test("a literal typedef aliases its literals", () => {
    const out = emitDeclarations(
      parseDefoldApiDoc({ info: { namespace: "collectionproxy" }, elements: [timeStepMode] }),
    );
    expect(aliasLine(out, "TimeStepMode")).toBe("type TimeStepMode = 0 | 1;");
  });

  test("a socket handle typedef beside its receiver's methods declares only the interface", () => {
    const send = {
      type: "FUNCTION",
      name: "client:send",
      brief: "",
      parameters: [{ name: "data", doc: "", types: ["string"], is_optional: "False" }],
      returnvalues: [],
    };
    const socket = emitDeclarations(
      parseDefoldApiDoc({ info: { namespace: "socket" }, elements: [socketClient, send] }),
    );
    expect(aliasLine(socket, "SocketClient")).toBeUndefined();
    expect(socket).toContain("interface SocketClient extends NonTable {");
    expect(socket).not.toContain("interface client {");
  });

  test("a handle typedef the type map resolves aliases that mapping", () => {
    const timer = emitDeclarations(
      parseDefoldApiDoc({
        info: { namespace: "timer" },
        elements: [
          {
            type: "TYPEDEF",
            name: "timer_handle",
            brief: "Timer handle",
            parameters: [{ name: "value", doc: "", types: ["number"], is_optional: "False" }],
            members: [],
          },
        ],
      }),
    );
    expect(aliasLine(timer, "TimerHandle")).toBe("type TimerHandle = number;");
  });

  test("a handle typedef the type map resolves to a core global declares nothing", () => {
    const vmath = emitDeclarations(
      parseDefoldApiDoc({ info: { namespace: "vmath" }, elements: [vmathVector] }),
    );
    expect([aliasLine(vmath, "vector"), aliasLine(vmath, "Vector")]).toEqual([
      undefined,
      undefined,
    ]);
  });

  test("an unmapped userdata typedef keeps its opaque brand", () => {
    const out = emitDeclarations(
      parseDefoldApiDoc({
        info: { namespace: "bullet3d.constraint" },
        elements: [btTypedConstraint],
      }),
    );
    expect(aliasLine(out, "BtTypedConstraint")).toBe(
      'type BtTypedConstraint = Opaque<"btTypedConstraint">;',
    );
  });

  // Verbatim from the Defold 1.14.0 ref-doc (`render_doc.json`), prose and the
  // struct's other members elided; 1.13.2 declares the same typedef without `type`.
  const renderTargetParams = (aliased: string) => ({
    type: "TYPEDEF",
    name: "render.render_target_params",
    brief: "Render-target parameters",
    parameters: [
      {
        name: "value",
        doc: "Attachments keyed by buffer type, with optional texture type and multisample count.",
        types: [aliased],
        is_optional: "False",
      },
    ],
    members: [],
  });
  const renderTargetBufferParams = {
    type: "STRUCT",
    name: "render.render_target_buffer_params",
    brief: "Render-target attachment parameters",
    parameters: [],
    members: [
      { name: "width", doc: "Attachment width.", type: "integer" },
      {
        name: "flags?",
        doc: "Attachment creation flags, applicable only to depth and stencil buffers.",
        type: "render.RENDER_TARGET_FLAG",
      },
    ],
  };
  const renderTargetParamsLine = (aliased: string): string | undefined =>
    aliasLine(
      emitDeclarations(
        parseDefoldApiDoc({
          info: { namespace: "render" },
          elements: [renderTargetBufferParams, renderTargetParams(aliased)],
        }),
      ),
      "RenderTargetParams",
    );

  test("the 1.14.0 render-target params typedef takes only the texture types the engine accepts", () => {
    expect(
      renderTargetParamsLine(
        "{ type?:graphics.TEXTURE_TYPE, sample_count?:integer, [graphics.BUFFER_TYPE]:render.render_target_buffer_params }",
      ),
    ).toBe(
      "type RenderTargetParams = { type?: render.RenderTargetTextureType; sample_count?: number } & { [key: number]: render.RenderTargetBufferParams };",
    );
  });

  test("a render-target params typedef with another token keeps its own emit", () => {
    expect(
      renderTargetParamsLine(
        "{ sample_count?:integer, [graphics.BUFFER_TYPE]:render.render_target_buffer_params }",
      ),
    ).toBe(
      "type RenderTargetParams = { sample_count?: number } & { [key: number]: render.RenderTargetBufferParams };",
    );
  });

  // Verbatim from the Defold 1.14.0 ref-doc (`bullet3d_shape_doc.json`), prose
  // elided; 1.13.2 declares the same tokens.
  const shapeDefinitionTokens = [
    "{ type:bullet3d.shape.SHAPE_TYPE, diameter:number, position?:vector3, rotation?:quaternion, target_rotation?:quaternion }",
    "{ type:bullet3d.shape.SHAPE_TYPE, dimensions:vector3, position?:vector3, rotation?:quaternion, target_rotation?:quaternion }",
    "{ type:bullet3d.shape.SHAPE_TYPE, diameter:number, height:number, position?:vector3, rotation?:quaternion, target_rotation?:quaternion }",
    "{ type:bullet3d.shape.SHAPE_TYPE, vertices:vector3[], position?:vector3, rotation?:quaternion, target_rotation?:quaternion }",
  ];
  const bulletShapeType = {
    type: "ENUM",
    name: "bullet3d.shape.SHAPE_TYPE",
    brief: "Collision shape types",
    parameters: [],
    members: ["BOX", "CAPSULE", "HULL", "MESH", "SPHERE"].map((kind) => ({
      name: `bullet3d.shape.SHAPE_TYPE_${kind}`,
      doc: "",
      type: "",
    })),
  };
  const shapeDefinitionLine = (
    tokens: readonly string[],
    options: EmitOptions = EVERY_PIN_HOLDS,
  ): string | undefined =>
    aliasLine(
      emitDeclarations(
        parseDefoldApiDoc({
          info: { namespace: "bullet3d.shape" },
          elements: [
            bulletShapeType,
            {
              type: "TYPEDEF",
              name: "bullet3d.shape.definition",
              brief: "Bullet collision shape definition",
              parameters: [
                {
                  name: "value",
                  doc: "collision shape definition",
                  types: tokens,
                  is_optional: "False",
                },
              ],
              members: [],
            },
          ],
        }),
        options,
      ),
      "Definition",
    );
  const shapeArmFields = "position?: Vector3; rotation?: Quaternion; target_rotation?: Quaternion";

  test("the Bullet3D shape definition gives each arm its own shape type", () => {
    expect(shapeDefinitionLine(shapeDefinitionTokens)).toBe(
      `type Definition = ${[
        `{ type: typeof bullet3d.shape.SHAPE_TYPE_SPHERE; diameter: number; ${shapeArmFields} }`,
        `{ type: typeof bullet3d.shape.SHAPE_TYPE_BOX; dimensions: Vector3; ${shapeArmFields} }`,
        `{ type: typeof bullet3d.shape.SHAPE_TYPE_CAPSULE; diameter: number; height: number; ${shapeArmFields} }`,
        `{ type: typeof bullet3d.shape.SHAPE_TYPE_HULL; vertices: Vector3[]; ${shapeArmFields} }`,
      ].join(" | ")};`,
    );
  });

  test("the shape definition correction applies only with its ledger line in the evidence", () => {
    const line = pinEvidenceKey("TYPEDEF_ALIAS_CORRECTIONS", "bullet3d.shape.definition");
    const corrected = shapeDefinitionLine(shapeDefinitionTokens);
    expect(shapeDefinitionLine(shapeDefinitionTokens, { bindingEvidence: new Set([line]) })).toBe(
      corrected,
    );
    expect(shapeDefinitionLine(shapeDefinitionTokens, { bindingEvidence: new Set() })).not.toBe(
      corrected,
    );
  });

  test("a shape definition with another token list keeps upstream's union", () => {
    const changed = [
      ...shapeDefinitionTokens.slice(0, 3),
      "{ type:bullet3d.shape.SHAPE_TYPE, vertices:vector3[] }",
    ];
    expect(shapeDefinitionLine(changed)).toBe(
      `type Definition = ${[
        `{ type: bullet3d.shape.ShapeType; diameter: number; ${shapeArmFields} }`,
        `{ type: bullet3d.shape.ShapeType; dimensions: Vector3; ${shapeArmFields} }`,
        `{ type: bullet3d.shape.ShapeType; diameter: number; height: number; ${shapeArmFields} }`,
        "{ type: bullet3d.shape.ShapeType; vertices: Vector3[] }",
      ].join(" | ")};`,
    );
  });

  test("a declaration routes to the module whose namespace is its longest prefix", () => {
    const [b2d, joint] = routeTypeDeclarations([
      parseDefoldApiDoc({ info: { namespace: "b2d" }, elements: [revoluteDefinition] }),
      parseDefoldApiDoc({ info: { namespace: "b2d.joint" }, elements: [] }),
    ]) as [ApiModule, ApiModule];
    const jointOut = emitDeclarations(joint);
    expect(jointOut).toContain("declare namespace b2d.joint {");
    expect(jointOut).toContain("  interface RevoluteDefinition {");
    expect(jointOut).toContain("    local_anchor_a?: Vector3;");
    expect(emitDeclarations(b2d)).not.toContain("RevoluteDefinition");
    expect(
      emitSymbolSignatures(joint)
        .filter((entry) => entry.identity.kind === "TYPEDEF")
        .map((entry) => [entry.identity.namespace, entry.identity.name]),
    ).toEqual([["b2d.joint", "RevoluteDefinition"]]);
  });

  test("a moved declaration records the module that declared it, and one that stays records none", () => {
    const alias = (name: string) => ({
      type: "TYPEDEF",
      name,
      parameters: [{ name: "value", doc: "", types: ["{}"] }],
    });
    const [b2d, joint] = routeTypeDeclarations([
      parseDefoldApiDoc({
        info: { namespace: "b2d" },
        elements: [revoluteDefinition, alias("b2d.joint.filter_definition"), alias("b2d.aabb")],
      }),
      parseDefoldApiDoc({
        info: { namespace: "b2d.joint" },
        elements: [alias("b2d.joint.weld_definition")],
      }),
    ]) as [ApiModule, ApiModule];
    expect(joint.structs?.map((s) => [s.name, s.declaredIn])).toEqual([
      ["b2d.joint.revolute_definition", "b2d"],
    ]);
    expect(joint.typedefs.map((t) => [t.name, t.declaredIn])).toEqual([
      ["b2d.joint.weld_definition", undefined],
      ["b2d.joint.filter_definition", "b2d"],
    ]);
    expect(b2d.typedefs.map((t) => [t.name, t.declaredIn])).toEqual([["b2d.aabb", undefined]]);
  });

  test("a routed declaration the home already declares keeps the home's copy alone", () => {
    const handle = (name: string, aliased: string) => ({
      type: "TYPEDEF",
      name,
      parameters: [{ name: "value", doc: "", types: [aliased] }],
    });
    const [editor, http] = routeTypeDeclarations([
      parseDefoldApiDoc({
        info: { namespace: "editor" },
        elements: [handle("http.response", "userdata")],
      }),
      parseDefoldApiDoc({
        info: { namespace: "http" },
        elements: [handle("http.response", "number")],
      }),
    ]) as [ApiModule, ApiModule];
    expect(editor.typedefs).toEqual([]);
    expect(http.typedefs.map((t) => t.aliasOf)).toEqual([["number"]]);
  });

  test("a routed declaration two modules carry arrives once, first module winning", () => {
    const struct = (brief: string) => ({
      type: "STRUCT",
      name: "b2d.joint.revolute_definition",
      brief,
      members: [{ name: "enable_limit?", doc: "", type: "boolean" }],
    });
    const modules = routeTypeDeclarations([
      parseDefoldApiDoc({ info: { namespace: "b2d" }, elements: [struct("first")] }),
      parseDefoldApiDoc({ info: { namespace: "b2d.body" }, elements: [struct("second")] }),
      parseDefoldApiDoc({ info: { namespace: "b2d.joint" }, elements: [] }),
    ]);
    expect(modules[2]?.structs?.map((s) => s.brief)).toEqual(["first"]);
  });

  test("a routed struct sharing a function's name leaves both in the home", () => {
    const [go, resource] = routeTypeDeclarations([
      parseDefoldApiDoc({
        info: { namespace: "go" },
        elements: [
          {
            type: "STRUCT",
            name: "resource.atlas",
            brief: "",
            members: [{ name: "texture", doc: "", type: "string" }],
          },
        ],
      }),
      parseDefoldApiDoc({
        info: { namespace: "resource" },
        elements: [{ type: "FUNCTION", name: "resource.atlas", parameters: [] }],
      }),
    ]) as [ApiModule, ApiModule];
    expect(go.structs).toEqual([]);
    expect(resource.structs?.map((s) => s.name)).toEqual(["resource.atlas"]);
    expect(resource.functions.map((fn) => fn.name)).toEqual(["resource.atlas"]);
  });

  test("a declaration no module prefixes nests under its declaring module", () => {
    const modules = routeTypeDeclarations([
      parseDefoldApiDoc({
        info: { namespace: "go" },
        elements: [
          {
            type: "STRUCT",
            name: "on_input.action",
            brief: "Input action",
            members: [{ name: "pressed?", doc: "Whether the input was pressed.", type: "boolean" }],
          },
          {
            type: "FUNCTION",
            name: "go.take",
            parameters: [{ name: "action", doc: "", types: ["on_input.action"] }],
          },
        ],
      }),
    ]);
    const paths = declaredTypePaths(modules);
    expect(paths.get("on_input.action")).toBe("go.on_input.Action");
    const lines = emitDeclarations(modules[0] as ApiModule, { declaredTypes: paths }).split("\n");
    const namespace = lines.indexOf("  namespace on_input {");
    expect(namespace).toBeGreaterThan(-1);
    expect(lines.slice(namespace + 1, namespace + 5)).toEqual([
      "    /**",
      "     * Input action",
      "     */",
      "    interface Action {",
    ]);
    expect(lines).toContain("  function take(action: go.on_input.Action): void;");
  });

  const resource113_2 = parseDefoldApiDoc(structSlots.resource);

  test("resource.atlas emits its member-keyed non-empty lists", () => {
    const out = emitDeclarations(resource113_2, EVERY_PIN_HOLDS);
    const animation =
      'Omit<resource.Animation, "frame_start" | "frame_end"> & ({ frames: [number, ...number[]] } | { frame_start: number; frame_end: number })';
    expect(out).toContain("    geometries: [resource.Geometry, ...resource.Geometry[]];");
    expect(out).toContain(`    animations: [${animation}, ...(${animation})[]];`);
  });

  test("a member-keyed list correction applies only with its ledger line in the evidence", () => {
    const key = "resource.atlas:member:geometries";
    const evidence = new Set([pinEvidenceKey("LIST_FIELD_CORRECTIONS", key)]);
    expect(emitDeclarations(resource113_2, { bindingEvidence: evidence })).toContain(
      "    geometries: [resource.Geometry, ...resource.Geometry[]];",
    );
    expect(emitDeclarations(resource113_2, { bindingEvidence: new Set() })).toContain(
      "    geometries: resource.Geometry[];",
    );
  });

  test("resource.sound_data_options emits its member-keyed required, retyped data", () => {
    const lines = emitDeclarations(resource113_2, EVERY_PIN_HOLDS).split("\n");
    const start = lines.indexOf("  interface SoundDataOptions {");
    expect(start).toBeGreaterThan(-1);
    const end = lines.indexOf("  }", start);
    expect(lines.slice(start, end).filter((line) => /^ {4}\w/.test(line))).toEqual([
      '    data: string | Opaque<"buffer">;',
      "    filesize?: number;",
      "    partial?: boolean;",
    ]);
  });

  // Verbatim 1.13.2 member (`scripts-script_resource.cpp_doc.json`): a bitmask the
  // create_texture example builds as TEXTURE_USAGE_FLAG_STORAGE + TEXTURE_USAGE_FLAG_SAMPLE.
  test("a usage-flag member takes a sum of flags", () => {
    const out = emitDeclarations(
      parseDefoldApiDoc({
        info: { namespace: "resource" },
        elements: [
          {
            type: "STRUCT",
            name: "resource.texture_creation_params",
            members: [{ name: "flags?", doc: "", type: "graphics.TEXTURE_USAGE_FLAG" }],
          },
        ],
      }),
      EVERY_PIN_HOLDS,
    );
    expect(out).toContain("    flags?: graphics.TextureUsageFlag | number;");
  });

  test("a member-keyed correction naming no member of a declared struct throws", () => {
    const renamed = {
      ...structSlots.resource,
      elements: structSlots.resource.elements.map((element) =>
        element.name === "resource.sound_data_options"
          ? {
              ...element,
              members: element.members.map((member) =>
                member.name === "data?" ? { ...member, name: "payload?" } : member,
              ),
            }
          : element,
      ),
    };
    expect(() => emitDeclarations(parseDefoldApiDoc(renamed))).toThrow(
      "resource.sound_data_options:member:data",
    );
  });
});

describe("upstream-pinned corrections", () => {
  const emitted = (
    namespace: string,
    element: Record<string, unknown>,
    declaredTypes?: ReadonlyMap<string, string>,
  ): string =>
    emitDeclarations(
      parseDefoldApiDoc({ info: { namespace }, elements: [element] }),
      declaredTypes === undefined ? EVERY_PIN_HOLDS : { ...EVERY_PIN_HOLDS, declaredTypes },
    );
  const signature = (out: string, local: string): string =>
    out.split("\n").find((line) => line.includes(`function ${local}(`)) ?? "";

  // Slots verbatim from the Defold 1.13.2 ref-doc
  // (`scripts-script_resource.cpp_doc.json`); the long prose fields are omitted.
  const createTextureAsync = (pathTypes: readonly string[]) => ({
    type: "FUNCTION",
    name: "resource.create_texture_async",
    brief: "create a texture async",
    returnvalues: [
      { name: "path", doc: "The path to the texture resource.", types: ["hash"] },
      { name: "request_id", doc: "The request id for the async request.", types: ["integer"] },
    ],
    parameters: [
      { name: "path", doc: "The path to the resource.", types: pathTypes, is_optional: "False" },
      {
        name: "table",
        doc: "texture creation parameters",
        types: ["resource.texture_creation_params"],
        is_optional: "False",
      },
      {
        name: "buffer",
        doc: "optional buffer of precreated pixel data",
        types: ["buffer_data"],
        is_optional: "True",
      },
      {
        name: "callback",
        doc: "callback function invoked when the texture is created",
        types: [
          "fun(self:script_instance, request_id:integer, result:resource.texture_creation_result)",
        ],
        is_optional: "True",
      },
    ],
  });

  test("a slot upstream already fixed emits its upstream type without throwing", () => {
    const out = emitted("resource", createTextureAsync(["string"]));
    expect(signature(out, "create_texture_async")).toContain("(path: string, table:");
  });

  test("a slot still declaring the pinned spelling keeps its correction", () => {
    const out = emitted("resource", createTextureAsync(["string", "hash"]));
    expect(signature(out, "create_texture_async")).toContain("(path: string, table:");
  });

  // Verbatim from the Defold 1.13.2 ref-doc (`gamesys-camera_ddf.proto_doc.json`);
  // the example is omitted.
  const cameraProjection = (span: string) => ({
    type: "PROPERTY",
    name: "projection",
    brief: `<span class="type">${span}</span> camera projection`,
    description:
      '<span class="mark">READ ONLY</span> The calculated projection matrix of the camera.\nThe type of the property is matrix4.',
  });
  const propertyType = (out: string): string | undefined => /\bprojection: (.+);/.exec(out)?.[1];

  test("a property upstream fixed emits its upstream type", () => {
    expect(propertyType(emitted("camera", cameraProjection("matrix4")))).toBe("Matrix4");
  });

  test("a property declaring neither pin keeps its upstream mapping", () => {
    expect(propertyType(emitted("camera", cameraProjection("vector4")))).toBe("Vector4");
  });

  test("a property still declaring the pinned spelling keeps its correction", () => {
    expect(propertyType(emitted("camera", cameraProjection("float")))).toBe("Matrix4");
  });

  // Verbatim from the Defold 1.13.2 ref-doc
  // (`scripts-box2d-v3-script_box2d_shape_v3.cpp_doc.json`).
  const rayCast = (hitTypes: readonly string[]) => ({
    type: "FUNCTION",
    name: "b2d.shape.ray_cast",
    brief: "Ray cast a shape directly.",
    description: "Ray cast a shape directly.",
    returnvalues: [{ name: "hit", doc: "cast result, or <code>nil</code>", types: hitTypes }],
    parameters: [
      {
        name: "shape_id",
        doc: "shape handle from a shape info table, or pass <code>body, shape_index</code>",
        types: ["b2Shape"],
        is_optional: "False",
      },
      { name: "origin", doc: "world ray origin", types: ["vector3"], is_optional: "False" },
      {
        name: "translation",
        doc: "world ray translation",
        types: ["vector3"],
        is_optional: "False",
      },
      {
        name: "max_fraction",
        doc: "optional maximum translation fraction, defaults to 1",
        types: ["number"],
        is_optional: "True",
      },
    ],
  });

  test("a return upstream retyped to a named struct emits the struct reference", () => {
    // The struct is declared in `scripts-box2d-script_box2d.cpp_doc.json`, which
    // routes it to the `b2d` module.
    const declared = new Map([["b2d.shape_cast_output", "b2d.shape_cast_output"]]);
    const out = emitted("b2d.shape", rayCast(["b2d.shape_cast_output", "nil"]), declared);
    expect(signature(out, "ray_cast")).toEndWith("): b2d.shape_cast_output | undefined;");
  });

  test("a return still declaring the pinned spelling keeps its correction", () => {
    const line = signature(emitted("b2d.shape", rayCast(["table"])), "ray_cast");
    expect(line).toContain("iterations: number } | undefined;");
  });

  // The 1.13.2 spelling of each defect a correction carries as `retypedUpstream`.
  // Slots verbatim from the Defold 1.13.2 ref-doc; the long prose fields are
  // omitted.
  const fn = (
    name: string,
    parameters: readonly Record<string, unknown>[],
    returnvalues: readonly Record<string, unknown>[] = [],
  ) => ({ type: "FUNCTION", name, brief: "", parameters, returnvalues });

  // `render-render_script.cpp_doc.json`
  const setRenderTarget = fn("render.set_render_target", [
    {
      name: "render_target",
      doc: "render target to set. Omit it, pass <code>nil</code>, or use render.RENDER_TARGET_DEFAULT to set the default render target",
      types: ["render_target", "string", "hash", "nil"],
      is_optional: "True",
    },
    {
      name: "options",
      doc: "optional render-target activation options",
      types: ["render.set_render_target_options"],
      is_optional: "True",
    },
  ]);
  const draw = fn("render.draw", [
    {
      name: "predicate",
      doc: "predicate to draw for",
      types: ["render_predicate"],
      is_optional: "False",
    },
    {
      name: "options",
      doc: "optional draw options",
      types: ["render.draw_options"],
      is_optional: "True",
    },
  ]);
  const predicate = fn(
    "render.predicate",
    [
      {
        name: "tags",
        doc: "table of tags that the predicate should match. The tags can be of either hash or string type",
        types: ["(string|hash)[]"],
        is_optional: "False",
      },
    ],
    [{ name: "predicate", doc: "new predicate", types: ["render_predicate"] }],
  );
  // `gameobject_script.cpp_doc.json`
  const goDelete = fn("go.delete", [
    {
      name: "id",
      doc: "optional id or table of id's of the instance(s) to delete, the instance of the calling script is deleted by default",
      types: ["string", "hash", "url", "(string|hash|url)[]"],
      is_optional: "True",
    },
    {
      name: "recursive",
      doc: "optional boolean, set to true to recursively delete child hiearchy in child to parent order",
      types: ["boolean"],
      is_optional: "True",
    },
  ]);
  // `src-script_sys.cpp_doc.json`
  const sysSave = fn("sys.save", [
    { name: "filename", doc: "file to write to", types: ["string"], is_optional: "False" },
    { name: "table", doc: "lua table to save", types: ["table<any, any>"], is_optional: "False" },
  ]);
  const sysSerialize = fn(
    "sys.serialize",
    [
      {
        name: "table",
        doc: "lua table to serialize",
        types: ["table<any, any>"],
        is_optional: "False",
      },
    ],
    [{ name: "buffer", doc: "serialized data buffer", types: ["string"] }],
  );
  // `luasocket-luasocket.doc_h_doc.json`
  const protect = fn(
    "socket.protect",
    [
      {
        name: "func",
        doc: "a function that calls a try function (or assert, or error) to throw exceptions.",
        types: ["fun(...:any):any"],
        is_optional: "False",
      },
    ],
    [
      {
        name: "safe_func",
        doc: "an equivalent function that instead of throwing exceptions, returns <code>nil</code> followed by an error message.",
        types: ["fun(...:any):any"],
      },
    ],
  );
  const newtry = fn(
    "socket.newtry",
    [
      {
        name: "finalizer",
        doc: "a function that will be called before the try throws the exception.",
        types: ["fun()"],
        is_optional: "False",
      },
    ],
    [{ name: "try", doc: "the customized try function.", types: ["fun(...:any):any"] }],
  );

  test.each([
    [
      "render",
      "set_render_target",
      setRenderTarget,
      'render_target?: Opaque<"render_target"> | string | Hash | typeof render.RENDER_TARGET_DEFAULT,',
    ],
    ["render", "draw", draw, 'draw(predicate: Opaque<"render_predicate">,'],
    ["render", "predicate", predicate, '): Opaque<"render_predicate">;'],
    [
      "go",
      "_delete",
      goDelete,
      "id?: string | Hash | Url | (string | Hash | Url)[] | LuaPairsIterable<AnyNotNil, string | Hash | Url> | boolean,",
    ],
    [
      "sys",
      "save",
      sysSave,
      "table: LuaPairsIterable<string | number | Hash, unknown> | (PlainTable & { readonly __tstlIterable?: never }) | readonly unknown[])",
    ],
    [
      "sys",
      "serialize",
      sysSerialize,
      "table: LuaPairsIterable<string | number | Hash, unknown> | (PlainTable & { readonly __tstlIterable?: never }) | readonly unknown[])",
    ],
    [
      "socket",
      "protect",
      protect,
      "): (...args: unknown[]) => LuaMultiReturn<[unknown, string | undefined]>;",
    ],
    ["socket", "newtry", newtry, "): <T>(value: T | undefined, ...rest: T extends"],
  ] as const)(
    "%s.%s keeps its correction on the 1.13.2 spelling",
    (namespace, local, element, slot) => {
      expect(signature(emitted(namespace, element), local)).toContain(slot);
    },
  );

  test("an added member the mapped union already has is emitted once", () => {
    const line = signature(emitted("render", setRenderTarget), "set_render_target");
    expect(line.match(/\| Hash\b/g)).toHaveLength(1);
    expect(line.match(/\| string\b/g)).toHaveLength(1);
  });

  // Verbatim 1.13.2 slots (`gamesys-script_collection_factory.cpp_doc.json`,
  // `gamesys-script_factory.cpp_doc.json`, `gamesys-script_physics.cpp_doc.json`),
  // prose omitted: each retyped spelling keeps the 1.13.1 curation.
  const slotOf = (name: string, slot: string, types: readonly string[]) => ({
    type: "FUNCTION",
    name,
    parameters: [{ name: slot, doc: "", types, is_optional: "False" }],
  });
  const spawnProperties =
    "LuaPairsIterable<string, number | boolean | string | Hash | Url | Vector3 | Vector4 | Quaternion> | (PlainTable & { readonly __tstlIterable?: never })";

  test.each([
    [
      "collectionfactory",
      "create",
      slotOf("collectionfactory.create", "properties", ["table<hash, table<string|hash, any>>"]),
      `properties: ReadonlyLuaMap<Hash, ${spawnProperties}>)`,
    ],
    [
      "factory",
      "create",
      slotOf("factory.create", "properties", ["table<string|hash, any>"]),
      `properties: ${spawnProperties})`,
    ],
    [
      "physics",
      "set_shape",
      slotOf("physics.set_shape", "table", ["physics.shape_data"]),
      "table: { type: typeof physics.SHAPE_TYPE_SPHERE; diameter: number } | { type: typeof physics.SHAPE_TYPE_BOX; dimensions: Vector3 } | { type: typeof physics.SHAPE_TYPE_CAPSULE; diameter: number; height: number })",
    ],
  ] as const)(
    "%s.%s keeps its table curation on the retyped spelling it pins",
    (namespace, local, element, slot) => {
      expect(signature(emitted(namespace, element), local)).toContain(slot);
    },
  );

  // Verbatim 1.13.2 struct (`gamesys-script_sound.cpp_doc.json`), which marks
  // `play_id` required while Sound_Stop reads it only when it is not nil.
  test("an optional-member correction marks a required struct member optional", () => {
    const out = emitDeclarations(
      parseDefoldApiDoc({
        info: { namespace: "sound" },
        elements: [
          {
            type: "STRUCT",
            name: "sound.stop_properties",
            brief: "Sound stop properties",
            members: [
              {
                name: "play_id",
                doc: "The sequential play identifier for the playback.",
                type: "number",
              },
            ],
          },
        ],
      }),
    );
    expect(out).toContain("    play_id?: number;");
  });

  // Verbatim 1.13.2 slot (`gamesys-script_tilemap.cpp_doc.json`): a bitmask the
  // doc's own example builds as `tilemap.H_FLIP + tilemap.V_FLIP`.
  test("a transform bitmask takes a sum of TRANSFORM flags", () => {
    const setTile = {
      type: "FUNCTION",
      name: "tilemap.set_tile",
      parameters: [
        {
          name: "transform_bitmask",
          doc: "optional flip and/or rotation should be applied to the tile",
          types: ["tilemap.TRANSFORM"],
          is_optional: "True",
        },
      ],
    };
    const declared = new Map([["tilemap.TRANSFORM", "tilemap.Transform"]]);
    expect(signature(emitted("tilemap", setTile, declared), "set_tile")).toContain(
      "transform_bitmask?: tilemap.Transform | number)",
    );
  });

  // Verbatim 1.13.2 slots (`gamesys-script_resource.cpp_doc.json`): the binding
  // reads any number as the handle, which older targets declared as `number`.
  test("the texture and render target info getters take a numeric handle", () => {
    for (const [name, handle] of [
      ["get_texture_info", "texture"],
      ["get_render_target_info", "render_target"],
    ] as const) {
      const getter = {
        type: "FUNCTION",
        name: `resource.${name}`,
        parameters: [
          {
            name: "path",
            doc: "The path to the resource or a handle",
            types: ["hash", "string", handle],
            is_optional: "False",
          },
        ],
      };
      expect(signature(emitted("resource", getter, new Map()), name)).toContain(
        `(path: Hash | string | Opaque<"${handle}"> | number)`,
      );
    }
  });

  // Verbatim 1.13.2 slot (`gamesys-script_window.cpp_doc.json`): SetDimMode
  // raises for DIMMING_UNKNOWN, which the whole enum includes.
  test("set_dim_mode takes only the settable dim modes", () => {
    const setDimMode = {
      type: "FUNCTION",
      name: "window.set_dim_mode",
      parameters: [{ name: "mode", doc: "", types: ["window.DIMMING"], is_optional: "False" }],
    };
    const declared = new Map([["window.DIMMING", "window.Dimming"]]);
    expect(signature(emitted("window", setDimMode, declared), "set_dim_mode")).toContain(
      "(mode: Exclude<window.Dimming, typeof window.DIMMING_UNKNOWN>)",
    );
  });

  // Verbatim 1.13.2 element (`scripts-socket.cpp_doc.json`), prose omitted.
  test("a sole vararg return emits every value it returns", () => {
    const skip = {
      type: "FUNCTION",
      name: "socket.skip",
      parameters: [
        { name: "d", doc: "", types: ["integer"], is_optional: "False" },
        { name: "...", doc: "", types: ["any"], is_optional: "False" },
      ],
      returnvalues: [{ name: "...", doc: "", types: ["any"] }],
    };
    expect(signature(emitted("socket", skip), "skip")).toContain(
      "(d: number, ...args: unknown[]): LuaMultiReturn<unknown[]>;",
    );
  });

  test("a table curation stays off a retyped spelling it does not pin", () => {
    expect(
      signature(
        emitted(
          "collectionfactory",
          slotOf("collectionfactory.create", "properties", ["table<hash, number>"]),
        ),
        "create",
      ),
    ).toContain("properties: LuaMap<Hash, number>)");
  });
});

describe("UNDOCUMENTED_CONSTANTS back-fill", () => {
  const LOST = "render.CONTEXT_EVENT_CONTEXT_LOST";
  const LOST_DECL = "const CONTEXT_EVENT_CONTEXT_LOST:";
  const renderModule = (constants: ApiConstant[]): ApiModule => ({
    namespace: "render",
    brief: "",
    description: "",
    functions: [],
    variables: [],
    constants,
    properties: [],
    typedefs: [],
  });
  const count = (text: string, needle: string): number => text.split(needle).length - 1;
  const tableDoc = (fqn: string): string => {
    const entry = UNDOCUMENTED_CONSTANTS.get(fqn);
    if (!entry) throw new Error(`${fqn} is not in UNDOCUMENTED_CONSTANTS`);
    return entry.doc;
  };

  test("a registered constant the ref-doc omits emits once, with the table doc and its brand", () => {
    const out = emitDeclarations(renderModule([]), { registeredConstants: new Set([LOST]) });
    expect(count(out, LOST_DECL)).toBe(1);
    expect(out).toContain(`${LOST_DECL} number & { readonly __brand: "${LOST}" };`);
    const firstSentence = tableDoc(LOST).split(".")[0] ?? "";
    expect(firstSentence.length).toBeGreaterThan(0);
    expect(jsdocBefore(out, LOST_DECL)).toContain(firstSentence);
  });

  test("a constant the target's engine does not register is not emitted", () => {
    const out = emitDeclarations(renderModule([]), { registeredConstants: new Set() });
    expect(out).not.toContain(LOST_DECL);
  });

  test("with no engine bindings to consult, every entry the ref-doc omits is emitted", () => {
    const out = emitDeclarations(renderModule([]));
    for (const fqn of UNDOCUMENTED_CONSTANTS.keys()) {
      if (!fqn.startsWith("render.")) continue;
      expect(count(out, `const ${fqn.slice("render.".length)}:`)).toBe(1);
    }
  });

  test("a constant the ref-doc declares emits once, from the ref-doc", () => {
    const upstream = "Upstream wording for the lost context event.";
    const out = emitDeclarations(renderModule([{ name: LOST, brief: upstream, description: "" }]), {
      registeredConstants: new Set([LOST]),
    });
    expect(count(out, LOST_DECL)).toBe(1);
    const block = jsdocBefore(out, LOST_DECL);
    expect(block).toContain(upstream);
    expect(block).not.toContain(tableDoc(LOST).split(".")[0] ?? "");
  });

  test("a back-filled alias takes the type of the constant it shares a value with", () => {
    const windowModule = (constants: ApiConstant[]): ApiModule => ({
      ...renderModule(constants),
      namespace: "window",
    });
    const ICONIFIED = "window.WINDOW_EVENT_ICONIFIED";
    const documented = emitDeclarations(
      windowModule([{ name: ICONIFIED, brief: "", description: "" }]),
    );
    expect(documented).toContain(
      "const WINDOW_EVENT_ICONFIED: typeof window.WINDOW_EVENT_ICONIFIED;",
    );
    // Where the ref-doc lacks the constant it aliases, the back-fill keeps its own brand.
    expect(emitDeclarations(windowModule([]))).toContain(
      'const WINDOW_EVENT_ICONFIED: number & { readonly __brand: "window.WINDOW_EVENT_ICONFIED" };',
    );
  });

  test("the authoritative signatures carry the back-filled constant too", () => {
    const signatures = emitSymbolSignatures(renderModule([]), {
      registeredConstants: new Set([LOST]),
    });
    expect(signatures.filter((s) => s.identity.name === LOST)).toHaveLength(1);
  });

  describe("a member of a documented enum", () => {
    const NOT_INITIALIZED = "liveupdate.LIVEUPDATE_NOT_INITIALIZED";
    const NOT_INITIALIZED_DECL = "const LIVEUPDATE_NOT_INITIALIZED:";
    const MEMBER = `typeof ${NOT_INITIALIZED}`;
    const resultAlias = (out: string): string | undefined =>
      out.split("\n").find((line) => line.includes("type LiveUpdate ="));
    const registeredWithDocumented = (module: ApiModule): Set<string> =>
      new Set([...module.constants.map((c) => c.name), NOT_INITIALIZED]);

    test("joins the enum where the target's ref-doc declares it", () => {
      const module = parseDefoldApiDoc(liveupdate114Doc);
      const out = emitDeclarations(module, {
        registeredConstants: registeredWithDocumented(module),
      });
      expect(count(out, NOT_INITIALIZED_DECL)).toBe(1);
      expect(count(resultAlias(out) ?? "", MEMBER)).toBe(1);
    });

    test("is emitted without an enum where the target's ref-doc declares none", () => {
      const module = parseDefoldApiDoc(liveupdate1124Doc);
      const out = emitDeclarations(module, {
        registeredConstants: registeredWithDocumented(module),
      });
      expect(count(out, NOT_INITIALIZED_DECL)).toBe(1);
      expect(resultAlias(out)).toBeUndefined();
    });

    test("an unregistered member is neither declared nor joined", () => {
      const out = emitDeclarations(parseDefoldApiDoc(liveupdate114Doc), {
        registeredConstants: new Set(),
      });
      expect(resultAlias(out)).toBeDefined();
      expect(out).not.toContain(NOT_INITIALIZED_DECL);
      expect(out).not.toContain(MEMBER);
    });
  });

  test("every committed target's render surface declares each context event exactly once", () => {
    const augmentations = loadSrcAugmentations().map((file) => file.contents);
    const committed = loadApiTargets().filter((target) => (target.source ?? null) === null);
    expect(committed.length).toBeGreaterThan(0);
    for (const target of committed) {
      const dir =
        target.default === true
          ? GENERATED_DIR
          : resolve(import.meta.dir, "..", target.generatedDir);
      const surface = [readFileSync(join(dir, "render.d.ts"), "utf8"), ...augmentations];
      for (const name of ["CONTEXT_EVENT_CONTEXT_LOST", "CONTEXT_EVENT_CONTEXT_RESTORED"]) {
        const declared = surface.reduce((n, text) => n + count(text, `const ${name}:`), 0);
        expect({ target: target.id, name, declared }).toEqual({
          target: target.id,
          name,
          declared: 1,
        });
      }
    }
  });
});

describe("Opaque members another member admits", () => {
  test("bullet3d.get_gameobject_id takes one handle type for both bullet handles", () => {
    const module = parseDefoldApiDoc(bullet3d114Doc);
    const out = emitDeclarations({
      ...module,
      functions: [requireFunction(module, "bullet3d.get_gameobject_id")],
    });
    expect(out).toContain(
      'function get_gameobject_id(object: Opaque<"btCollisionObject" | "btRigidBody">): Hash | undefined;',
    );
  });

  test("the narrower member goes in either order and unrelated brands stay apart", () => {
    const out = emitDeclarations(
      parseDefoldApiDoc({
        info: { namespace: "probe" },
        elements: [
          {
            type: "FUNCTION",
            name: "probe.take",
            parameters: [
              { name: "narrow_first", doc: "", types: ["btRigidBody", "btCollisionObject"] },
              { name: "unrelated", doc: "", types: ["node", "texture"] },
            ],
            returnvalues: [],
          },
        ],
      }),
    );
    expect(out).toContain(
      'function take(narrow_first: Opaque<"btCollisionObject" | "btRigidBody">, unrelated: Opaque<"node"> | Opaque<"texture">): void;',
    );
  });
});

describe("slots typed from ref-doc fields", () => {
  const DATA_FIELD = {
    name: "data",
    doc: "the payload",
    types: ["table"],
    fields: [{ name: "id", doc: "the id", types: ["string"] }],
  };

  function emitSlot(parameter: Record<string, unknown>): string {
    const doc = {
      info: { namespace: "ext", brief: "", description: "" },
      elements: [
        {
          type: "FUNCTION",
          name: "ext.set_listener",
          description: "Set the listener.",
          parameters: [parameter],
          returnvalues: [],
        },
      ],
    };
    return emitDeclarations(parseDefoldApiDoc(doc as Parameters<typeof parseDefoldApiDoc>[0]));
  }

  test("a function parameter with fields is typed from its documented arguments", () => {
    const out = emitSlot({
      name: "listener",
      doc: "called back",
      types: ["function"],
      fields: [
        { name: "self", doc: "the script", types: ["object"] },
        { name: "code", doc: "the code", types: ["number"] },
        DATA_FIELD,
      ],
    });
    expect(out).toContain(
      "function set_listener(listener: (self: unknown, code: number, data: { id: string }) => void): void;",
    );
  });

  test("a bare table parameter takes PlainTable", () => {
    const out = emitSlot({ name: "options", doc: "", types: ["table"] });
    expect(out).toContain("function set_listener(options: PlainTable): void;");
  });

  test("a bare table callback argument keeps the readable record", () => {
    const out = emitSlot({
      name: "listener",
      doc: "called back",
      types: ["function"],
      fields: [
        { name: "self", doc: "the script", types: ["object"] },
        { name: "payload", doc: "", types: ["table"] },
      ],
    });
    expect(out).toContain(
      "function set_listener(listener: (self: unknown, payload: Record<string | number, unknown>) => void): void;",
    );
  });

  test("a function parameter without fields keeps the whole-token mapping", () => {
    const out = emitSlot({ name: "listener", doc: "called back", types: ["function"] });
    expect(out).toContain(
      "function set_listener(listener: (...args: unknown[]) => unknown): void;",
    );
  });

  test("an optional trailing callback argument is emitted with ?", () => {
    const out = emitSlot({
      name: "listener",
      doc: "called back",
      types: ["function"],
      fields: [
        { name: "self", doc: "the script", types: ["object"] },
        { name: "code", doc: "the code", types: ["number"] },
        { ...DATA_FIELD, is_optional: "True" },
      ],
    });
    expect(out).toContain("(self: unknown, code: number, data?: { id: string }) => void");
  });

  test("an optional interior callback argument is emitted as | undefined", () => {
    const out = emitSlot({
      name: "listener",
      doc: "called back",
      types: ["function"],
      fields: [
        { name: "self", doc: "the script", types: ["object"] },
        { name: "code", doc: "the code", types: ["number"], is_optional: "True" },
        DATA_FIELD,
      ],
    });
    expect(out).toContain(
      "(self: unknown, code: number | undefined, data: { id: string }) => void",
    );
  });

  test("a table parameter with ref-doc fields ignores the prose field list", () => {
    const out = emitSlot({
      name: "options",
      doc: 'the options:\n<dl>\n<dt><code>legacy</code></dt>\n<dd><span class="type">number</span> a prose-only field</dd>\n</dl>',
      types: ["table"],
      fields: [
        { name: "timeout", doc: "the timeout", types: ["number"] },
        { name: "label", doc: "the label", types: ["string"] },
      ],
    });
    expect(out).toContain(
      "function set_listener(options: { timeout?: number; label?: string }): void;",
    );
    expect(out).not.toContain("legacy?:");
  });

  test("an is_optional parameter with no doc hint is emitted optional", () => {
    const out = emitSlot({ name: "tag", doc: "a tag", types: ["string"], is_optional: "True" });
    expect(out).toContain("function set_listener(tag?: string): void;");
  });

  test("a constant callback argument expands to the brands its own doc names", () => {
    const listener = {
      name: "listener",
      doc: "called back",
      types: ["function"],
      fields: [
        { name: "self", doc: "the script", types: ["object"] },
        {
          name: "origin",
          doc: "one of\n- `ext.ORIGIN_LOCAL`\n- `ext.ORIGIN_REMOTE`",
          types: ["constant"],
        },
      ],
    };
    const constants = [
      { type: "CONSTANT", name: "ext.ORIGIN_LOCAL", brief: "", description: "" },
      { type: "CONSTANT", name: "ext.ORIGIN_REMOTE", brief: "", description: "" },
    ];
    const doc = {
      info: { namespace: "ext", brief: "", description: "" },
      elements: [
        ...constants,
        {
          type: "FUNCTION",
          name: "ext.set_listener",
          description: "Set the listener.",
          parameters: [listener],
          returnvalues: [],
        },
      ],
    };
    const out = emitDeclarations(parseDefoldApiDoc(doc as Parameters<typeof parseDefoldApiDoc>[0]));
    expect(out).toContain(
      'origin: number & { readonly __brand: "ext.ORIGIN_LOCAL" } | number & { readonly __brand: "ext.ORIGIN_REMOTE" }) => void',
    );
    const undeclared = emitSlot(listener);
    expect(undeclared).toContain('origin: Opaque<"constant">) => void');
  });
});

describe("doc text that only looks like a tag", () => {
  test("a parameter doc reaches its @param line whole", () => {
    const sentence =
      "Probability from 0.0 to 1.0. Values <= 0 are always false and values >= 1 are always true.";
    const module: ApiModule = {
      namespace: "thing",
      brief: "",
      description: "",
      functions: [
        {
          name: "thing.chance",
          brief: "",
          description: "",
          parameters: [
            { name: "probability", doc: sentence, types: ["number"], isOptional: false },
          ],
          returnValues: [],
        },
      ],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
    };
    expect(emitDeclarations(module)).toContain(`@param probability - ${sentence}`);
  });
});

describe("engine-pinned correction gates", () => {
  const evidenceOf = (table: string, key: string): EmitOptions => ({
    bindingEvidence: new Set([pinEvidenceKey(table, key)]),
  });
  const NONE: EmitOptions = { bindingEvidence: new Set() };
  const lineWith = (out: string, needle: string): string =>
    out.split("\n").find((line) => line.includes(needle)) ?? "";

  test("a property type correction applies only with its ledger line in the evidence", () => {
    const go = parseDefoldApiDoc(goDoc);
    const pinned = emitDeclarations(go, evidenceOf("PROPERTY_TYPE_CORRECTIONS", "go.scale"));
    expect(pinned).toContain("    scale: number | Vector3;");
    expect(emitDeclarations(go, NONE)).toContain("    scale: number;");
  });

  test("an engine slot rule applies only with its ledger line in the evidence", () => {
    const module = parseDefoldApiDoc(bufferDoc);
    const only = { ...module, functions: [requireFunction(module, "buffer.create")] };
    const key = "buffer.create:param:declaration";
    expect(
      lineWith(emitDeclarations(only, evidenceOf("ENGINE_SLOT_RULES", key)), "function create("),
    ).toContain("declaration: [{");
    const unpinned = lineWith(emitDeclarations(only, NONE), "function create(");
    expect(unpinned).not.toContain("declaration: [{");
    expect(unpinned).toContain("}[]): ");
  });

  test("a list field correction applies only with its ledger line in the evidence", () => {
    const fields: TableField[] = [
      { name: "geometries", types: ["table"], isList: true, fields: [] },
      {
        name: "animations",
        types: ["table"],
        isList: true,
        fields: [
          { name: "frame_start", types: ["number"] },
          { name: "frame_end", types: ["number"] },
        ],
      },
    ];
    const geometries = pinEvidenceKey(
      "LIST_FIELD_CORRECTIONS",
      "resource.set_atlas:param:table:geometries",
    );
    const corrected = applyListFieldCorrections(
      "resource.set_atlas",
      "param",
      "table",
      fields,
      new Set([geometries]),
    );
    expect(corrected.map((field) => [field.name, field.nonEmpty])).toEqual([
      ["geometries", true],
      ["animations", undefined],
    ]);
    expect(
      applyListFieldCorrections("resource.set_atlas", "param", "table", fields, new Set()),
    ).toEqual(fields);
  });

  test("a callback signature curation applies only with its ledger line in the evidence", () => {
    const model = parseDefoldApiDoc(modelDoc);
    const key = "model.play_anim:param:complete_function";
    expect(
      lineWith(
        emitDeclarations(model, evidenceOf("CALLBACK_SIGNATURE_CURATIONS", key)),
        "function play_anim(",
      ),
    ).toContain('message: BuiltinMessages["model_animation_done"]) => void');
    expect(lineWith(emitDeclarations(model, NONE), "function play_anim(")).toContain(
      "message: Record<string | number, unknown>, sender: Url) => void",
    );
  });

  test("a return type override applies only with its ledger line in the evidence", () => {
    const sys = parseDefoldApiDoc(sysDoc);
    const pinned = emitDeclarations(sys, evidenceOf("RETURN_TYPE_OVERRIDES", "sys.save"));
    expect(lineWith(pinned, "function save(")).toEndWith("): boolean;");
    expect(lineWith(emitDeclarations(sys, NONE), "function save(")).toEndWith("): void;");
  });

  test("a nested field curation applies only with its ledger line in the evidence", () => {
    const parsed: TableField[] = [{ name: "geometries", types: ["table"] }];
    const key = "resource.set_atlas:param:table:geometries";
    const curated = applyNestedFieldCurations(
      "resource.set_atlas",
      "param",
      "table",
      parsed,
      new Set([pinEvidenceKey("NESTED_FIELD_CURATIONS", key)]),
    );
    expect(curated[0]?.fields?.map((field) => field.name)).toEqual(["vertices", "uvs", "indices"]);
    expect(
      applyNestedFieldCurations("resource.set_atlas", "param", "table", parsed, new Set()),
    ).toEqual(parsed);
  });

  test("an engine caveat note follows a function's summary only with its ledger line in the evidence", () => {
    const body = parseDefoldApiDoc(b2dBody113Doc);
    const key = "b2d.body.get_linear_velocity_from_local_point";
    const note = ENGINE_CAVEAT_NOTES.get(key)?.note;
    if (note === undefined) throw new Error(`ENGINE_CAVEAT_NOTES: no ${key}`);
    const signature = "function get_linear_velocity_from_local_point(";
    const pinned = jsdocBefore(
      emitDeclarations(body, evidenceOf("ENGINE_CAVEAT_NOTES", key)),
      signature,
    );
    expect(pinned).toContain(
      `   * Get the world velocity of a local point.\n   *\n   * ${note}\n   *\n   * @param`,
    );
    expect(jsdocBefore(emitDeclarations(body, NONE), signature)).not.toContain(note);
  });

  test("an engine caveat note follows a namespace's summary only with its ledger line in the evidence", () => {
    const camera = parseDefoldApiDoc(camera113Doc);
    const note = ENGINE_CAVEAT_NOTES.get("camera")?.note;
    if (note === undefined) throw new Error("ENGINE_CAVEAT_NOTES: no camera");
    const pinned = jsdocBefore(
      emitDeclarations(camera, evidenceOf("ENGINE_CAVEAT_NOTES", "camera")),
      "declare namespace camera {",
    );
    expect(pinned).toEndWith(`\n *\n * ${note}\n */`);
    expect(jsdocBefore(emitDeclarations(camera, NONE), "declare namespace camera {")).not.toContain(
      note,
    );
  });

  test("a binding-pinned struct member override names a missing member only where its pin holds", () => {
    const key = memberCorrectionKey("b2d.joint.distance_definition", "local_frame_a");
    expect(TABLE_FIELD_TYPE_OVERRIDES.get(key)?.binding).toBeDefined();
    const module: ApiModule = {
      namespace: "b2d",
      brief: "",
      description: "",
      functions: [],
      variables: [],
      constants: [],
      properties: [],
      typedefs: [],
      structs: [
        {
          name: "b2d.joint.distance_definition",
          brief: "",
          description: "",
          members: [{ name: "length", doc: "", type: "number", isOptional: true }],
        },
      ],
    };
    expect(emitDeclarations(module, NONE)).toContain("interface DistanceDefinition {");
    expect(() => emitDeclarations(module, evidenceOf("TABLE_FIELD_TYPE_OVERRIDES", key))).toThrow(
      `member-keyed field correction names no member: ${key}`,
    );
  });

  test("a field-narrows slot rule splits the call at a field its table declares", () => {
    const model = parseDefoldApiDoc(model1142Doc);
    const only = { ...model, functions: [requireFunction(model, "model.cancel")] };
    const key = "model.cancel:param:url";
    const evidence = evidenceOf("ENGINE_SLOT_RULES", key);
    const calls = emitDeclarations(only, evidence)
      .split("\n")
      .filter((line) => line.includes("function cancel("))
      .map((line) => line.trim());
    expect(calls).toEqual([
      "function cancel(url: string | Hash | Url, options?: model.CancelOptions & { layer?: undefined }): void;",
      "function cancel(url: string | Url, options?: model.CancelOptions): void;",
    ]);
    const unlayered: ApiModule = {
      ...only,
      structs: (only.structs ?? []).map((struct) =>
        struct.name === "model.cancel_options" ? { ...struct, members: [] } : struct,
      ),
    };
    expect(() => emitDeclarations(unlayered, evidence)).toThrow(
      `engine slot rule ${key}: the table declares no layer`,
    );
  });
});
