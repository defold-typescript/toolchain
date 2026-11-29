import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { globalNamespacesIn } from "../scripts/augmentation-namespaces";
import { targetBindingOptions } from "../scripts/binding-pin";
import {
  EDITOR_MODULE_MANIFEST,
  EDITOR_SKIP_FUNCTIONS,
  EDITOR_VM_MODULE_MANIFEST,
  GO_INSTANCE_SRC_AUGMENTATIONS,
  generateBuiltinMessagesDeclaration,
  generateKindIndex,
  generateModuleDeclaration,
  generateModuleSignatures,
  generateVersionIndex,
  KIND_MODULE_MANIFEST,
  type KindManifestEntry,
  LUA_STDLIB_REFERENCES,
  loadApiTargets,
  loadSrcAugmentations,
  MESSAGES_MANIFEST,
  MODULE_MANIFEST,
  messageGroupSpellings,
  RESTRICTED_NAMESPACES,
  RESTRICTED_SRC_AUGMENTATIONS,
  RUNTIME_KIND_MANIFEST,
  SRC_AUGMENTATION_MODULES,
  targetKindManifest,
  VERSIONED_MODULE_MANIFEST,
  versionedModuleManifest,
  versionSrcAugmentationImports,
} from "../scripts/regen";
import { EDITOR_VM_MANIFEST, extractFixtures, type ZipAccessor } from "../scripts/sync-api-docs";
import { parseDefoldApiDoc } from "../src/api-doc";
import {
  type ReturnTypeCorrection,
  routeTypeDeclarations,
  type StructMemberAddition,
} from "../src/emit-dts";
import { unexpressedFixtureNames } from "./declared-fqns";

const GENERATED = resolve(import.meta.dir, "..", "generated");

// Every entry `regen` writes into `generated/` as a namespace declaration. The
// editor sets ride the same emit pipeline as the runtime modules while staying
// out of MODULE_MANIFEST, so the drift/syntax/JSDoc guards must span all three.
const COMMITTED_MODULES = [
  ...MODULE_MANIFEST,
  ...EDITOR_MODULE_MANIFEST,
  ...EDITOR_VM_MODULE_MANIFEST,
];

// The per-target inputs `regen` emits each committed entry with: the default
// target's for its runtime modules, the entry's own target for a versioned one,
// and none for the default target's editor modules.
const REGEN_TARGETS = loadApiTargets();
function regenTargetOf(id: string) {
  const target = REGEN_TARGETS.find((candidate) => candidate.id === id);
  if (!target) throw new Error(`no target ${id}`);
  return target;
}
const DEFAULT_REGEN_TARGET = REGEN_TARGETS.find((candidate) => candidate.default === true);
if (!DEFAULT_REGEN_TARGET) throw new Error("api-targets.json: no default target");
const DEFAULT_REGEN_OPTIONS = targetBindingOptions(DEFAULT_REGEN_TARGET);

// Verbatim 1.13.2 editor-doc declarations: the VM `http` library's typedefs and
// struct beside one struct the editor namespace owns.
const EDITOR_HTTP_DOC = {
  info: { namespace: "editor", brief: "", description: "" },
  elements: [
    {
      type: "TYPEDEF",
      name: "http.response",
      brief: "hTTP server response",
      description: "HTTP server response",
      returnvalues: [],
      parameters: [
        { name: "value", doc: "hTTP server response", types: ["userdata"], is_optional: "False" },
      ],
      members: [],
    },
    {
      type: "STRUCT",
      name: "http.server.request",
      brief: "hTTP server request",
      description: "HTTP server request",
      returnvalues: [],
      parameters: [],
      members: [
        {
          name: "[string]",
          doc: "route path parameter extracted from a path pattern",
          type: "any",
        },
        { name: "path", doc: "full matched path, starting with <code>/</code>", type: "string" },
        { name: "method", doc: 'HTTP request method, e.g. <code>"POST"</code>', type: "string" },
        {
          name: "headers",
          doc: "request headers, keyed by lowercase header name",
          type: "table<string, string|string[]>",
        },
        { name: "query?", doc: "query string", type: "string" },
        {
          name: "body?",
          doc: "request body, whose type depends on the route's <code>as</code> argument",
          type: "any",
        },
      ],
    },
    {
      type: "TYPEDEF",
      name: "http.server.handler",
      brief: "hTTP server request handler",
      description: "HTTP server request handler",
      returnvalues: [],
      parameters: [
        {
          name: "value",
          doc: "hTTP server request handler",
          types: [
            "fun(request:http.server.request):(http.response|integer|nil, table<string, string>|nil, string|nil)",
          ],
          is_optional: "False",
        },
      ],
      members: [],
    },
    {
      type: "STRUCT",
      name: "editor.command.query.selection",
      brief: "selection requested by an editor command",
      description: "Selection requested by an editor command",
      returnvalues: [],
      parameters: [],
      members: [
        { name: "type", doc: "selection type", type: '"resource"|"outline"|"scene"' },
        {
          name: "cardinality",
          doc: "either the first selected item or all selected items",
          type: '"one"|"many"',
        },
      ],
    },
  ],
};

// The `http` VM fixture production's own split cuts from EDITOR_HTTP_DOC.
function splitEditorHttpDoc(): unknown {
  const zipEntry = "doc/editor.apidoc_doc.json";
  const zip: ZipAccessor = {
    has: (entry) => entry === zipEntry,
    read: () => JSON.stringify(EDITOR_HTTP_DOC),
    entries: () => [zipEntry],
  };
  const [fixture] = extractFixtures(
    zip,
    EDITOR_VM_MANIFEST.filter((entry) => entry.namespace === "http"),
  );
  if (!fixture) throw new Error("http editor VM sync entry missing");
  return JSON.parse(fixture.contents);
}

// A string-valued ref-doc ENUM in the element shape Defold 1.13.2 ships.
function stringEnum(name: string, members: readonly { name: string; type: string }[]) {
  return {
    type: "ENUM",
    name,
    brief: "",
    description: "",
    returnvalues: [],
    parameters: [{ name: "value", doc: "", types: ["string"] }],
    members: members.map((member) => ({ ...member, doc: "" })),
  };
}

describe("root entrypoint completeness", () => {
  // `index.d.ts` is hand-maintained, unlike every per-version index, which
  // `generateVersionIndex` writes from the manifest. Nothing tied the two
  // together, so a module added to `api-targets.json` reached the kind subpaths
  // and the pinned surfaces while the default surface silently lacked it.
  test("the root imports every module the default target emits", () => {
    const root = readFileSync(resolve(import.meta.dir, "..", "index.d.ts"), "utf8");
    const imported = new Set(
      [...root.matchAll(/^import "\.\/generated\/([^"]+)";$/gm)].map((match) => match[1]),
    );
    const missing = MODULE_MANIFEST.map((entry) => entry.outFile.replace(/\.d\.ts$/, "")).filter(
      (module) => !imported.has(module),
    );
    expect(missing).toEqual([]);
  });

  // The root is what the build loads; the kind indexes are what `tsc` reads by
  // default. An augmentation on one side only types a symbol in one tool.
  test("the root imports exactly the src augmentations the kind indexes carry", () => {
    const root = readFileSync(resolve(import.meta.dir, "..", "index.d.ts"), "utf8");
    const imported = [...root.matchAll(/^import "\.\/src\/([^"]+)";$/gm)].map((match) => match[1]);
    expect([...imported].sort()).toEqual([...SRC_AUGMENTATION_MODULES].sort());
  });

  test("every src declaration that declares globals reaches a kind index", () => {
    const srcDir = resolve(import.meta.dir, "..", "src");
    const routed = new Set([
      ...SRC_AUGMENTATION_MODULES,
      ...KIND_MODULE_MANIFEST.flatMap((entry) => entry.extraModules ?? []).map((specifier) =>
        specifier.replace(/^\.\.\/\.\.\/src\//, ""),
      ),
    ]);
    const missing = readdirSync(srcDir)
      .filter((name) => name.endsWith(".d.ts"))
      .filter((name) => /^declare global\b/m.test(readFileSync(resolve(srcDir, name), "utf8")))
      .map((name) => name.replace(/\.d\.ts$/, ""))
      .filter((name) => !routed.has(name))
      .sort();
    expect(missing).toEqual([]);
  });
});

describe("regen drift guard", () => {
  test.each(COMMITTED_MODULES.map((entry) => [entry.namespace, entry] as const))(
    "%s: committed generated file matches a fresh pipeline run byte-for-byte",
    async (_namespace, entry) => {
      const { contents: fresh } = generateModuleDeclaration(
        entry,
        MODULE_MANIFEST.includes(entry) ? DEFAULT_REGEN_OPTIONS : undefined,
      );
      const committed = await Bun.file(resolve(GENERATED, entry.outFile)).text();
      if (committed !== fresh) {
        throw new Error(`${entry.outFile} is stale — run \`bun run regen\` in \`packages/types/\``);
      }
      expect(committed).toBe(fresh);
    },
  );

  test.each(COMMITTED_MODULES.map((entry) => [entry.outFile, entry] as const))(
    "%s: committed generated file is syntactically-valid TypeScript",
    async (_outFile, entry) => {
      const content = await Bun.file(resolve(GENERATED, entry.outFile)).text();
      const transpiler = new Bun.Transpiler({ loader: "ts" });
      expect(() => transpiler.scan(content)).not.toThrow();
    },
  );

  test.each(COMMITTED_MODULES.map((entry) => [entry.outFile, entry] as const))(
    "%s: committed generated namespace has a JSDoc block",
    async (_outFile, entry) => {
      const content = await Bun.file(resolve(GENERATED, entry.outFile)).text();
      expect(content).toContain(`  namespace ${entry.namespace} {`);
      expect(content).toMatch(
        new RegExp(
          `declare global \\{\\n(?:[\\s\\S]*?\\n)?  /\\*\\*[\\s\\S]*?\\n  namespace ${entry.namespace} \\{`,
        ),
      );
    },
  );

  test("every MODULE_MANIFEST entry has a committed generated file", () => {
    for (const entry of COMMITTED_MODULES) {
      const path = resolve(GENERATED, entry.outFile);
      const exists = Bun.file(path).size > 0;
      if (!exists) {
        throw new Error(
          `MODULE_MANIFEST entry "${entry.namespace}" references missing file ${entry.outFile}`,
        );
      }
      expect(exists).toBe(true);
    }
  });

  test("every committed generated/*.d.ts is referenced by exactly one manifest entry", () => {
    const onDisk = readdirSync(GENERATED).filter((f) => f.endsWith(".d.ts"));
    for (const file of onDisk) {
      const moduleMatches = COMMITTED_MODULES.filter((e) => e.outFile === file).length;
      const messagesMatches = MESSAGES_MANIFEST.outFile === file ? 1 : 0;
      const total = moduleMatches + messagesMatches;
      if (total !== 1) {
        throw new Error(
          `generated/${file} is referenced by ${total} manifest entries (expected exactly 1)`,
        );
      }
      expect(total).toBe(1);
    }
  });
});

describe("go facade skip", () => {
  test("generated go.d.ts declares none of the facade-owned animate/cancel_animations/get/set/property and keeps properties", () => {
    const go = MODULE_MANIFEST.find((e) => e.namespace === "go");
    if (!go) throw new Error("go manifest entry missing");
    const { contents, dropped } = generateModuleDeclaration(go);
    expect(contents).not.toContain("function animate(");
    expect(contents).not.toContain("function cancel_animations(");
    expect(contents).not.toContain("function get(");
    expect(contents).not.toContain("function set(");
    expect(contents).not.toContain("function property(");
    expect(contents).toContain("function get_position(");
    expect(contents).toContain("interface Properties {");
    expect(dropped).toContain("go.animate");
    expect(dropped).toContain("go.cancel_animations");
    expect(dropped).toContain("go.get");
    expect(dropped).toContain("go.set");
    expect(dropped).toContain("go.property");
  });
});

describe("overload slot alias of a withheld function", () => {
  test("the default render surface types the alias from the skipped render_target", () => {
    const render = MODULE_MANIFEST.find((e) => e.namespace === "render");
    if (!render) throw new Error("render manifest entry missing");
    const { contents } = generateModuleDeclaration(render);
    expect(contents).toContain("type RenderTargetParams = {");
    expect(contents).not.toContain("type RenderTargetParams = render.RenderTargetParams;");
    expect(contents).not.toContain("type render_target_params");
    expect(contents).not.toContain("function render_target(");
  });

  test("the 1.13.1 render surface types the alias as the parameter's plain table", () => {
    const render = VERSIONED_MODULE_MANIFEST.find(
      (e) => e.versionId === "defold-1.13.1" && e.namespace === "render",
    );
    if (!render) throw new Error("defold-1.13.1 render manifest entry missing");
    const { contents } = generateModuleDeclaration(render);
    expect(contents).toContain("type RenderTargetParams = PlainTable;");
    expect(contents).not.toContain("type render_target_params");
    expect(contents).not.toContain("function render_target(");
  });
});

describe("surface-wide type routing", () => {
  const emitted = (namespace: string): string => {
    const entry = MODULE_MANIFEST.find((e) => e.namespace === namespace);
    if (!entry) throw new Error(`${namespace} manifest entry missing`);
    return generateModuleDeclaration(entry).contents;
  };

  test("a struct another module's doc declares resolves by name", () => {
    expect(emitted("compute")).toContain(
      "function get_constants(path: Hash | string): material.ConstantInfo[];",
    );
    expect(emitted("b2d.world")).toMatch(
      /function cast_ray\([^)]*\): LuaMultiReturn<\[Box2dBackendResult<b2d\.FixtureCastHit\[\], b2d\.ShapeCastHit\[\]>, b2d\.TreeStats\]>;/,
    );
  });

  // 1.13.2 files `bullet3d.collision_object.get_shape(s)` in the shape doc.
  test("a function named under another module is declared there, not dropped", () => {
    expect(emitted("bullet3d.collision_object")).toContain("function get_shapes(");
    expect(emitted("bullet3d.collision_object")).toContain("function get_shape_count(");
    expect(emitted("bullet3d.shape")).not.toContain("function get_shapes(");
  });

  test("a struct named under another module is declared there, not where its doc lists it", () => {
    expect(emitted("b2d.joint")).toContain("interface RevoluteDefinition {");
    expect(emitted("b2d.joint")).toContain("definition?: b2d.joint.RevoluteDefinition");
    expect(emitted("b2d")).not.toContain("interface RevoluteDefinition {");
  });
});

describe("reserved-name member recovery", () => {
  test("go no longer drops go.delete (recovered via alias) but still drops the skip-functions", () => {
    const go = MODULE_MANIFEST.find((e) => e.namespace === "go");
    if (!go) throw new Error("go manifest entry missing");
    const { contents, dropped } = generateModuleDeclaration(go);
    expect(dropped).not.toContain("go.delete");
    expect(dropped).toContain("go.get");
    expect(dropped).toContain("go.set");
    expect(dropped).toContain("go.property");
    expect(contents).toContain("function _delete(");
    expect(contents).toContain("export { _delete as delete };");
  });

  test("json drops nothing — its only reserved member json.null is recovered", () => {
    const json = MODULE_MANIFEST.find((e) => e.namespace === "json");
    if (!json) throw new Error("json manifest entry missing");
    const { contents, dropped } = generateModuleDeclaration(json);
    expect(dropped).toEqual([]);
    expect(contents).toContain("export { _null as null };");
  });
});

describe("manifest member skips", () => {
  // A skip rule withholds a member whatever its element type: a constant table
  // the hand-authored lane owns is a VARIABLE, a CONSTANT or an ENUM member
  // depending on the release, and leaving the filter on functions alone would
  // emit a duplicate beside it.
  const element = (type: string, name: string) => ({
    type,
    name,
    brief: "",
    description: "",
    parameters: [],
    returnvalues: [],
    types: ["string"],
  });
  const entry = {
    namespace: "demo",
    outFile: "demo.d.ts",
    doc: {
      info: { namespace: "demo", brief: "d", description: "d" },
      elements: [
        element("FUNCTION", "demo.kept"),
        element("FUNCTION", "demo.gone"),
        element("VARIABLE", "demo.KEPT"),
        element("VARIABLE", "demo.GONE"),
        element("VARIABLE", "demo.TABLE.MEMBER"),
        element("VARIABLE", "demo.OTHER.MEMBER"),
      ],
    },
    skipFunctions: ["gone", "GONE", "TABLE."],
  };

  test("an exact or segment-prefix rule withholds a VARIABLE and reports it through dropped", () => {
    const { contents, dropped } = generateModuleDeclaration(entry);
    expect(dropped.sort()).toEqual(["demo.GONE", "demo.TABLE.MEMBER", "demo.gone"]);
    expect(contents).toContain("function kept(");
    expect(contents).toContain("const KEPT:");
    expect(contents).toContain("namespace OTHER {");
    expect(contents).not.toContain("function gone(");
    expect(contents).not.toContain("const GONE:");
    expect(contents).not.toContain("namespace TABLE {");
  });

  const enumEntry = {
    namespace: "demo",
    outFile: "demo.d.ts",
    doc: {
      info: { namespace: "demo", brief: "d", description: "d" },
      elements: [
        element("CONSTANT", "demo.KEPT_CONST"),
        element("CONSTANT", "demo.GONE_CONST"),
        stringEnum("demo.TABLE_ENUM", [
          { name: "demo.TABLE_ENUM.FIRST", type: "" },
          { name: "demo.TABLE_ENUM.SECOND", type: "" },
        ]),
        stringEnum("demo.KEPT_ENUM", [
          { name: "demo.KEPT_ENUM.PLAIN", type: "" },
          { name: "demo.KEPT_ENUM.MAYBE", type: "demo.KEPT_ENUM|nil" },
        ]),
      ],
    },
    skipFunctions: ["GONE_CONST", "TABLE_ENUM."],
  };

  test("a rule withholds a top-level CONSTANT and every member of an ENUM, alias included", () => {
    const { contents, dropped } = generateModuleDeclaration(enumEntry);
    expect(dropped.sort()).toEqual([
      "demo.GONE_CONST",
      "demo.TABLE_ENUM.FIRST",
      "demo.TABLE_ENUM.SECOND",
    ]);
    expect(contents).not.toContain("const GONE_CONST:");
    expect(contents).not.toContain("namespace TABLE_ENUM {");
    expect(contents).not.toContain("FIRST");
    expect(contents).not.toContain("type TABLE_ENUM");
    expect(contents).toContain("const KEPT_CONST:");
  });

  test("a rule withholds a STRUCT and an aliasing TYPEDEF by local name or segment", () => {
    const struct = (name: string) => ({
      type: "STRUCT",
      name,
      brief: "",
      description: "",
      parameters: [],
      returnvalues: [],
      members: [{ name: "field", doc: "", type: "string" }],
    });
    const alias = (name: string) => ({
      type: "TYPEDEF",
      name,
      brief: "",
      description: "",
      returnvalues: [],
      parameters: [{ name: "value", doc: "", types: ['"a"', '"b"'] }],
    });
    const { contents, dropped } = generateModuleDeclaration({
      namespace: "demo",
      outFile: "demo.d.ts",
      doc: {
        info: { namespace: "demo", brief: "d", description: "d" },
        elements: [
          struct("demo.gone"),
          struct("demo.nested.inner"),
          struct("demo.kept"),
          alias("demo.gone_alias"),
          alias("demo.nested.mode"),
          alias("demo.kept_alias"),
          alias("demo.shared"),
          { type: "FUNCTION", name: "demo.shared", brief: "", description: "", parameters: [] },
        ],
      },
      skipFunctions: ["gone", "gone_alias", "nested.", "shared"],
    });
    expect(dropped.sort()).toEqual([
      "demo.gone",
      "demo.gone_alias",
      "demo.nested.inner",
      "demo.nested.mode",
      "demo.shared",
    ]);
    // An exact rule naming both a value and a type withholds the value only.
    expect(contents).not.toContain("function shared(");
    expect(contents).toContain('type Shared = "a" | "b";');
    expect(contents).not.toContain("interface gone");
    expect(contents).not.toContain("type GoneAlias");
    expect(contents).not.toContain("namespace nested");
    expect(contents).toContain("interface Kept {");
    expect(contents).toContain('type KeptAlias = "a" | "b";');
  });

  test("an owned ENUM keeps its string brand, nilable member and alias in both surfaces", () => {
    const { contents } = generateModuleDeclaration(enumEntry);
    expect(contents).toContain(
      'const PLAIN: string & { readonly __brand: "demo.KEPT_ENUM.PLAIN" };',
    );
    expect(contents).toContain(
      'const MAYBE: string & { readonly __brand: "demo.KEPT_ENUM.MAYBE" } | undefined;',
    );
    expect(contents).toContain("type KeptEnum = ");
    const names = generateModuleSignatures(enumEntry).map((s) => s.identity.name);
    expect(names.sort()).toEqual([
      "KeptEnum",
      "demo.KEPT_CONST",
      "demo.KEPT_ENUM.MAYBE",
      "demo.KEPT_ENUM.PLAIN",
    ]);
  });
});

describe("manifest overload skips", () => {
  const overload = (name: string, param: string, type: string) => ({
    type: "FUNCTION",
    name,
    brief: "",
    description: "",
    parameters: [
      { name: "body", doc: "", types: ["b2Body"] },
      { name: param, doc: "", types: [type] },
    ],
    returnvalues: [],
  });
  const doc = {
    info: { namespace: "demo", brief: "d", description: "d" },
    elements: [
      overload("demo.attach", "definition", "table"),
      overload("demo.attach", "shape", "b2Shape"),
      overload("demo.other", "shape", "b2Shape"),
    ],
  };

  test("a rule drops only the overload whose named param has that upstream type", () => {
    const { contents, dropped } = generateModuleDeclaration({
      namespace: "demo",
      outFile: "demo.d.ts",
      doc,
      skipOverloads: [{ name: "attach", param: "shape", type: "b2Shape" }],
    });
    expect(dropped).toEqual([]);
    expect(contents).toMatch(/function attach\(body: Opaque<"b2Body">, definition: /);
    expect(contents).not.toMatch(/function attach\(body: Opaque<"b2Body">, shape: /);
    expect(contents).toMatch(/function other\(body: Opaque<"b2Body">, shape: /);
  });

  test("a rule matching no overload throws naming it", () => {
    expect(() =>
      generateModuleDeclaration({
        namespace: "demo",
        outFile: "demo.d.ts",
        doc,
        skipOverloads: [{ name: "attach", param: "shape", type: "b2MassData" }],
      }),
    ).toThrow(/demo\.attach.*shape.*b2MassData/);
  });

  const returning = (type: string) => ({
    type: "FUNCTION",
    name: "demo.get_transform",
    brief: "",
    description: "",
    parameters: [{ name: "body", doc: "", types: ["b2Body"] }],
    returnvalues: [{ name: "transform", doc: "", types: [type] }],
  });
  const returnsDoc = {
    info: { namespace: "demo", brief: "d", description: "d" },
    elements: [returning("table"), returning("b2Transform")],
  };

  test("a returns rule drops only the overload returning that upstream type", () => {
    const { contents, dropped } = generateModuleDeclaration({
      namespace: "demo",
      outFile: "demo.d.ts",
      doc: returnsDoc,
      skipOverloads: [{ name: "get_transform", returns: "b2Transform" }],
    });
    expect(dropped).toEqual([]);
    expect(contents).toMatch(/function get_transform\(body: Opaque<"b2Body">\): /);
    expect(contents).not.toContain('Opaque<"b2Transform">');
  });

  test("a returns rule matching no overload throws naming it", () => {
    expect(() =>
      generateModuleDeclaration({
        namespace: "demo",
        outFile: "demo.d.ts",
        doc: returnsDoc,
        skipOverloads: [{ name: "get_transform", returns: "b2MassData" }],
      }),
    ).toThrow(/demo\.get_transform.*b2MassData/);
  });
});

describe("editor namespace emit", () => {
  const editorEntry = () => {
    const entry = EDITOR_MODULE_MANIFEST.find((e) => e.namespace === "editor");
    if (!entry) throw new Error("editor manifest entry missing");
    return entry;
  };

  test("emits the in-scope command/transaction surface including a nested tx namespace", () => {
    const { contents } = generateModuleDeclaration(editorEntry());
    expect(contents).toContain("function get(");
    expect(contents).toContain("function transact(");
    expect(contents).toContain("namespace tx {");
    expect(contents).toContain("function set(");
  });

  test("hands editor.command to the hand-authored overload file instead of emitting it", () => {
    const { contents, dropped } = generateModuleDeclaration(editorEntry());
    expect(dropped).toContain("editor.command");
    expect(contents).not.toContain("function command(");
    const overloads = readFileSync(
      resolve(import.meta.dir, "..", "src", "editor-overloads.d.ts"),
      "utf8",
    );
    expect(overloads).toMatch(/function command<const Q extends EditorCommandQuery/);
  });

  test("emits the ui toolkit and the prefs surface, schema group included", () => {
    const { contents, dropped } = generateModuleDeclaration(editorEntry());
    expect(contents).toContain("  namespace ui {");
    expect(contents).toContain("  namespace prefs {");
    expect(contents).toContain("    namespace schema {");
    expect(contents).toContain("    namespace COLOR {");
    expect(contents).toContain("    namespace SCOPE {");
    expect(dropped).not.toContain("editor.ui.label");
    expect(dropped).not.toContain("editor.prefs.get");
  });

  test("brands the component handle so a builder and show_dialog share one type", () => {
    const { contents } = generateModuleDeclaration(editorEntry());
    expect(contents).toContain(
      'function button(props: editor.ui.button.Props): Opaque<"component">;',
    );
    expect(contents).toContain('function show_dialog(dialog: Opaque<"component">)');
  });

  test("recovers the reserved-name prefs.schema.enum through an export alias", () => {
    const { contents } = generateModuleDeclaration(editorEntry());
    expect(contents).toContain("      function _enum(");
    expect(contents).toContain("      export { _enum as enum };");
  });

  // The expectation is production's own skip list, not a second copy of the
  // fixture: every element the emit leaves behind must be one a rule withholds.
  // Dropping a prefix from the list while the emitter still cannot express its
  // members would leave them silently missing, and reds here.
  test("every fixture element reaches the emit except the ones a skip rule withholds", () => {
    const entry = editorEntry();
    const { contents } = generateModuleDeclaration(entry);
    const withheld = (name: string): boolean => {
      const local = name.startsWith("editor.") ? name.slice("editor.".length) : name;
      return EDITOR_SKIP_FUNCTIONS.some((rule) =>
        rule.endsWith(".") ? local.startsWith(rule) : local === rule,
      );
    };
    const unexpressed = unexpressedFixtureNames(entry.doc, contents);
    expect(unexpressed.filter((name) => !withheld(name))).toEqual([]);
    expect(unexpressed.length).toBeGreaterThan(0);
    for (const reached of [
      "editor.ui.button",
      "editor.ui.show_dialog",
      "editor.ui.COLOR.TEXT",
      "editor.prefs.get",
      "editor.prefs.SCOPE.PROJECT",
      "editor.prefs.schema.integer",
      "editor.prefs.schema.enum",
    ]) {
      expect(unexpressed).not.toContain(reached);
    }
  });

  test("withholds a foreign library's ENUM while keeping an editor-owned one", () => {
    const { contents, dropped } = generateModuleDeclaration({
      ...editorEntry(),
      doc: {
        info: { namespace: "editor", brief: "e", description: "e" },
        elements: [
          stringEnum("zip.METHOD", [
            { name: "zip.METHOD.DEFLATED", type: "" },
            { name: "zip.METHOD.STORED", type: "" },
          ]),
          stringEnum("editor.ui.COLOR", [{ name: "editor.ui.COLOR.TEXT", type: "" }]),
        ],
      },
    });
    expect(dropped).toEqual(expect.arrayContaining(["zip.METHOD.DEFLATED", "zip.METHOD.STORED"]));
    expect(contents).not.toContain("namespace zip");
    expect(contents).not.toContain("DEFLATED");
    expect(contents).not.toContain("type Method");
    expect(contents).toContain("namespace ui {");
    expect(contents).toContain("const TEXT:");
    expect(contents).toContain("type Color = ");
  });

  test("leaves the editor-VM libraries that share the fixture to their own manifest", () => {
    const { contents, dropped } = generateModuleDeclaration(editorEntry());
    for (const name of ["function pprint(", "namespace http", "namespace json", "namespace zip"]) {
      expect(contents).not.toContain(name);
    }
    expect(dropped).toContain("pprint");
    expect(dropped).toContain("http.request");
    expect(dropped).toContain("json.decode");
  });

  test("withholds the VM libraries' declarations while keeping an editor-owned struct", () => {
    const { contents, dropped } = generateModuleDeclaration({
      ...editorEntry(),
      doc: EDITOR_HTTP_DOC,
    });
    expect(contents).not.toContain("namespace http");
    expect(dropped).toEqual(
      expect.arrayContaining(["http.response", "http.server.request", "http.server.handler"]),
    );
    expect(contents).toContain("interface Selection {");
  });

  test("maps the editor handle tokens to opaque types and repairs the mangled array token", () => {
    const { contents } = generateModuleDeclaration(editorEntry());
    expect(contents).toMatch(/function set\([^)]*\): Opaque<"transaction_step">;/);
    expect(contents).toContain('function transact(txs: Opaque<"transaction_step">[]): void;');
    expect(contents).not.toContain('"transaction_step["');
    expect(contents).not.toContain("transaction_step[;");
  });

  // Verbatim 1.13.2 tokens: a composite that names an editor handle keeps its
  // brand, while a leaf the editor map does not know still maps to `unknown`.
  test("resolves the handle leaves inside a 1.13.2 composite editor token", () => {
    const slot = (name: string, token: string) => ({
      name,
      doc: "",
      types: [token],
      is_optional: "False",
    });
    const fn = (name: string, parameters: object[], returnvalues: object[]) => ({
      type: "FUNCTION",
      name,
      brief: "",
      description: "",
      parameters,
      returnvalues,
    });
    const component = "fun(props:T):editor.component";
    const doc = {
      info: { namespace: "editor", brief: "", description: "" },
      elements: [
        fn("editor.transact", [slot("txs", "editor.transaction_step[]")], []),
        fn("editor.ui.component", [slot("fn", component)], [slot("value", component)]),
        fn(
          "editor.prefs.schema.tuple",
          [slot("items", "editor.schema[]")],
          [slot("value", "editor.schema")],
        ),
      ],
    };
    const { contents } = generateModuleDeclaration({ ...editorEntry(), doc });
    expect(contents).toContain('function transact(txs: Opaque<"transaction_step">[]): void;');
    expect(contents).toContain(
      'function component(fn: (props: unknown) => Opaque<"component">): ' +
        '(props: unknown) => Opaque<"component">;',
    );
    expect(contents).toContain("function tuple(items: unknown[]): unknown;");
  });

  // Verbatim 1.13.2 command declarations: the editor handle vocabulary must add to
  // the module's own declared types, not replace them.
  test("resolves the editor's own declared structs and aliases beside its handle brands", () => {
    const struct = (name: string, brief: string, members: object[]) => ({
      type: "STRUCT",
      name,
      brief,
      description: brief,
      returnvalues: [],
      parameters: [],
      members,
    });
    const member = (name: string, doc: string, type: string) => ({ name, doc, type });
    const doc = {
      info: { namespace: "editor", brief: "", description: "" },
      elements: [
        {
          type: "TYPEDEF",
          name: "editor.command.location",
          brief: "a location where an editor command can be displayed",
          description: "A location where an editor command can be displayed",
          returnvalues: [],
          parameters: [
            {
              name: "value",
              doc: "a location where an editor command can be displayed",
              types: [
                '"Assets"',
                '"Bundle"',
                '"Code"',
                '"Debug"',
                '"Edit"',
                '"Help"',
                '"Outline"',
                '"Project"',
                '"Scene"',
                '"View"',
              ],
              is_optional: "False",
            },
          ],
          members: [],
        },
        struct("editor.command.context", "context provided to editor command handler functions", [
          member(
            "selection?",
            "current selection, populated when requested by the command query",
            "string|userdata|(string|userdata)[]",
          ),
          member(
            "active_view?",
            "current active editor view, populated when requested by the command query",
            "userdata",
          ),
          member(
            "argument?",
            "command argument, populated when requested by the command query",
            "any",
          ),
        ]),
        struct("editor.command.query.selection", "selection requested by an editor command", [
          member("type", "selection type", '"resource"|"outline"|"scene"'),
          member(
            "cardinality",
            "either the first selected item or all selected items",
            '"one"|"many"',
          ),
        ]),
        struct(
          "editor.command.query.active_view",
          "active editor view requested by an editor command",
          [member("type", "active editor view type", '"code"|"scene"|"html"|"form"')],
        ),
        struct(
          "editor.command.query",
          "a query that controls command availability and provides context to its handler functions",
          [
            member("selection?", "current selection request", "editor.command.query.selection"),
            member(
              "active_view?",
              "current active editor view request",
              "editor.command.query.active_view",
            ),
            member(
              "argument?",
              "set to true to provide the command argument to the handler functions",
              "true",
            ),
          ],
        ),
        struct("editor.command.options", "options used to create an editor command", [
          member(
            "label",
            "user-visible command name, either a string or a localization message",
            "string|editor.message",
          ),
          member(
            "locations",
            "non-empty list of locations where the command is displayed",
            "editor.command.location[]",
          ),
          member(
            "query?",
            "query that controls command availability and provides context to its handler functions",
            "editor.command.query",
          ),
          member("id?", "keyword identifier that may be used for assigning a shortcut", "string"),
          member(
            "active?",
            "function that additionally checks if a command is active in the current context",
            "fun(opts:editor.command.context):boolean",
          ),
          member(
            "run?",
            "function that is invoked when the user decides to execute the command",
            "fun(opts:editor.command.context):any",
          ),
        ]),
      ],
    };
    const { contents } = generateModuleDeclaration({ ...editorEntry(), doc });
    expect(contents).toContain("selection?: editor.command.query.Selection;");
    expect(contents).toContain("locations: editor.command.Location[];");
    expect(contents).toMatch(/active\?: \(opts: editor\.command\.Context\) => boolean;/);
    expect(contents).toContain('label: string | Opaque<"message">;');
    expect(contents).toMatch(/type Location = "Assets" \| "Bundle" \|/);
    const block = (name: string): string => {
      const opened = contents.slice(contents.indexOf(`interface ${name} {`));
      return opened.slice(0, opened.indexOf("\n", opened.indexOf("}")));
    };
    for (const name of ["Query", "Options"]) {
      expect(block(name)).toContain(`interface ${name} {`);
      expect(block(name)).not.toMatch(/: unknown;/);
    }
  });

  test("emits a documented vararg as a rest parameter", () => {
    const { contents } = generateModuleDeclaration(editorEntry());
    expect(contents).toContain(
      "function bob(options?: LuaMap<string, string | number | boolean | (string | number | boolean)[]> | Record<string, string | number | boolean | (string | number | boolean)[]>, ...args: string[]): void;",
    );
    expect(contents).not.toContain("arg1");
  });

  // TS1266 forbids a positional parameter after a rest, so `editor.execute`'s
  // trailing options table has to fold into the rest's element union.
  test("folds a parameter trailing a vararg into the rest element union", () => {
    const { contents } = generateModuleDeclaration(editorEntry());
    expect(contents).toContain(
      "function execute(command: string, " +
        "...args: (string | editor.execute.Options)[]" +
        "): undefined | string;",
    );
  });

  test("every editor.tx.* builder returns a transaction step", () => {
    const { contents } = generateModuleDeclaration(editorEntry());
    const opened = contents.slice(contents.indexOf("namespace tx {"));
    const body = opened.slice(0, opened.indexOf("\n    }"));
    const returns = [...body.matchAll(/^ *function (\w+)\([^\n]*\): ([^;\n]+);$/gm)].map(
      ([, name, type]) => [name, type] as const,
    );
    expect(returns.length).toBeGreaterThan(1);
    expect(returns.map(([, type]) => type)).toEqual(
      returns.map(() => 'Opaque<"transaction_step">'),
    );
    expect(returns.map(([name]) => name)).toContain("add");
  });

  // The rest-parameter rule only fires on a `...`-prefixed ref-doc parameter
  // name, and the only committed runtime doc declaring one is 1.13.2's
  // `socket.skip`. Read from the shipped manifests, so a further runtime doc
  // introducing a vararg reds this instead of silently reshaping a signature. Editor documents are out of scope on both axes: they
  // do declare varargs, and `MODULE_MANIFEST` already excludes the default
  // target's, so the versioned manifest's editor entries drop out here too.
  test("socket.skip is the only committed runtime vararg parameter", () => {
    const offenders: string[] = [];
    const versionedRuntime = VERSIONED_MODULE_MANIFEST.filter((entry) => entry.editor !== true);
    for (const entry of [...MODULE_MANIFEST, ...versionedRuntime]) {
      for (const fn of parseDefoldApiDoc(entry.doc).functions) {
        for (const param of fn.parameters) {
          if (param.name.startsWith("...")) offenders.push(`${fn.name}(${param.name})`);
        }
      }
    }
    expect([...new Set(offenders)]).toEqual(["socket.skip(...)"]);
  });

  test.each(KIND_MODULE_MANIFEST.filter((e) => e.kind !== "editor-script").map((e) => [e.kind]))(
    "%s: the runtime kind index never imports the editor namespace",
    (kind) => {
      expect(generateKindIndex(kind)).not.toContain('import "../editor";');
    },
  );
});

describe("editor manifests derived from the declaring target", () => {
  const defaultTarget = () => {
    const target = loadApiTargets().find((t) => t.default === true);
    if (!target) throw new Error("no default target");
    return target;
  };
  const declared = (predicate: (outFile: string) => boolean) =>
    (defaultTarget().editorModules ?? []).filter((m) => predicate(m.outFile));

  test("the editor entry reproduces the declaring target's own declaration", () => {
    const registry = declared((outFile) => !outFile.startsWith("editor-vm/"));
    expect(
      EDITOR_MODULE_MANIFEST.map((entry) => ({
        namespace: entry.namespace,
        outFile: entry.outFile,
        skipFunctions: entry.skipFunctions,
      })),
    ).toEqual(
      registry.map((module) => ({
        namespace: module.namespace,
        outFile: module.outFile,
        skipFunctions: module.skipFunctions,
      })),
    );
    expect(EDITOR_MODULE_MANIFEST.map((entry) => entry.namespace)).toEqual(["editor"]);
    // The named `mapType` selector survives the derivation: without it every
    // editor handle token falls back to `unknown` and the branded chain breaks.
    for (const entry of EDITOR_MODULE_MANIFEST) {
      expect(entry.typeLeaves?.command).toBe('Opaque<"command">');
      expect(entry.typeLeaves?.["transaction_step["]).toBe('Opaque<"transaction_step">[]');
    }
  });

  test("each editor VM entry keeps its own imports-from and skip rules", () => {
    const registry = declared((outFile) => outFile.startsWith("editor-vm/"));
    expect(
      EDITOR_VM_MODULE_MANIFEST.map((entry) => ({
        namespace: entry.namespace,
        outFile: entry.outFile,
        importsFrom: entry.importsFrom,
        skipFunctions: entry.skipFunctions,
      })),
    ).toEqual(
      registry.map((module) => ({
        namespace: module.namespace,
        outFile: module.outFile,
        // A VM module sits one directory deeper than the runtime surface, so it
        // cannot ride the target's own `coreTypesImport`.
        importsFrom: "../../src/core-types",
        skipFunctions: module.skipFunctions,
      })),
    );
    for (const entry of EDITOR_VM_MODULE_MANIFEST) {
      expect(entry.typeLeaves?.["any["]).toBe("unknown[]");
    }
  });

  test("EDITOR_SKIP_FUNCTIONS is the declaring target's own editor skip list", () => {
    const [module] = declared((outFile) => !outFile.startsWith("editor-vm/"));
    expect([...EDITOR_SKIP_FUNCTIONS]).toEqual([...(module?.skipFunctions ?? [])]);
    expect(EDITOR_SKIP_FUNCTIONS).toContain("command");
  });
});

describe("per-target editor surface", () => {
  const element = (name: string) => ({
    type: "FUNCTION",
    name,
    brief: "",
    description: "",
    parameters: [],
    returnvalues: [],
  });

  // Two non-default targets that differ only in whether they declare an editor
  // document, so every assertion below turns on the declaration alone.
  const syntheticRegistry = (): { registryPath: string; root: string } => {
    const root = mkdtempSync(resolve(tmpdir(), "editor-targets-"));
    const doc = (namespace: string) =>
      JSON.stringify({
        info: { namespace, brief: "b", description: "d" },
        elements: [element(`${namespace}.ping`)],
      });
    writeFileSync(resolve(root, "label_doc.json"), doc("label"));
    writeFileSync(resolve(root, "editor_doc.json"), doc("editor"));
    writeFileSync(resolve(root, "editor_zip_doc.json"), doc("zip"));
    const base = (id: string) => ({
      id,
      default: false,
      fixturesDir: ".",
      generatedDir: `generated/versions/${id}`,
      coreTypesImport: "../../../src/core-types",
      source: null,
      modules: [{ namespace: "label", fixture: "label_doc.json", outFile: "label.d.ts" }],
    });
    const registryPath = resolve(root, "api-targets.json");
    writeFileSync(
      registryPath,
      JSON.stringify({
        targets: [
          {
            ...base("current"),
            default: true,
            generatedDir: "generated",
            coreTypesImport: "../src/core-types",
          },
          {
            ...base("declaring"),
            editorModules: [
              {
                namespace: "editor",
                fixture: "editor_doc.json",
                outFile: "editor.d.ts",
                mapType: "editor",
              },
              {
                namespace: "zip",
                fixture: "editor_zip_doc.json",
                outFile: "editor-vm/zip.d.ts",
                mapType: "editor",
              },
            ],
          },
          base("silent"),
        ],
      }),
    );
    return { registryPath, root };
  };

  const targetsOf = () => {
    const { registryPath, root } = syntheticRegistry();
    const targets = loadApiTargets(registryPath, root);
    const byId = (id: string) => {
      const target = targets.find((t) => t.id === id);
      if (!target) throw new Error(`no ${id} target`);
      return target;
    };
    return { targets, root, byId };
  };

  test("a declaring target contributes its editor entries to the versioned manifest", () => {
    const { targets, root } = targetsOf();
    const versioned = versionedModuleManifest(targets, root);
    expect(
      versioned
        .filter((entry) => entry.versionId === "declaring")
        .map((entry) => [entry.outFile, entry.editor === true] as const),
    ).toEqual([
      ["label.d.ts", false],
      ["editor.d.ts", true],
      ["editor-vm/zip.d.ts", true],
    ]);
  });

  test("a target declaring no editor document contributes no editor entry", () => {
    const { targets, root } = targetsOf();
    const versioned = versionedModuleManifest(targets, root);
    expect(versioned.filter((entry) => entry.versionId === "silent").map((e) => e.outFile)).toEqual(
      ["label.d.ts"],
    );
    expect(versioned.some((entry) => entry.versionId === "current")).toBe(false);
  });

  test("the editor surface stays out of a version's runtime aggregate index", () => {
    const { targets, root } = targetsOf();
    const versioned = versionedModuleManifest(targets, root);
    expect(generateVersionIndex("declaring", versioned)).toBe(
      `${LUA_STDLIB_REFERENCES}import "./label";\n\nexport {};\n`,
    );
  });

  test("the editor-script kind index names the declaring target's own editor modules", () => {
    const { byId } = targetsOf();
    const index = generateKindIndex("editor-script", byId("declaring"));
    expect([...index.matchAll(/^import "([^"]+)";$/gm)].map((m) => m[1])).toEqual([
      "../editor",
      "../editor-vm/zip",
      // Four levels out of `generated/versions/<id>/kinds/`, where the default
      // target's own index needs two — the pin is a real retarget, not a copy.
      "../../../../src/editor-overloads",
      "../../../../src/editor-vm-globals",
    ]);
    expect(index).not.toContain("../editor-vm/http");
  });

  test("a target declaring no editor document cannot produce an editor-script index", () => {
    const { byId } = targetsOf();
    expect(() => generateKindIndex("editor-script", byId("silent"))).toThrow(
      /silent.*no editor document/,
    );
  });

  test("only a declaring target's kind manifest carries the editor kind", () => {
    const { byId } = targetsOf();
    expect(targetKindManifest(byId("declaring")).map((entry) => entry.kind)).toEqual([
      ...RUNTIME_KIND_MANIFEST.map((entry) => entry.kind),
      "editor-script",
    ]);
    expect(targetKindManifest(byId("silent")).map((entry) => entry.kind)).toEqual(
      RUNTIME_KIND_MANIFEST.map((entry) => entry.kind),
    );
  });
});

describe("versioned regen drift guard", () => {
  test.each(
    VERSIONED_MODULE_MANIFEST.map(
      (entry) => [`${entry.versionId}/${entry.namespace}`, entry] as const,
    ),
  )(
    "%s: committed versioned file matches a fresh pipeline run byte-for-byte",
    async (_label, entry) => {
      const { contents: fresh } = generateModuleDeclaration(
        entry,
        targetBindingOptions(regenTargetOf(entry.versionId)),
      );
      const path = resolve(GENERATED, "versions", entry.versionId, entry.outFile);
      const committed = await Bun.file(path).text();
      if (committed !== fresh) {
        throw new Error(
          `versions/${entry.versionId}/${entry.outFile} is stale — run \`bun run regen\` in \`packages/types/\``,
        );
      }
      expect(committed).toBe(fresh);
    },
  );

  test.each(
    VERSIONED_MODULE_MANIFEST.map(
      (entry) => [`${entry.versionId}/${entry.outFile}`, entry] as const,
    ),
  )("%s: committed versioned file is syntactically-valid TypeScript", async (_label, entry) => {
    const path = resolve(GENERATED, "versions", entry.versionId, entry.outFile);
    const content = await Bun.file(path).text();
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    expect(() => transpiler.scan(content)).not.toThrow();
  });

  test.each([...new Set(VERSIONED_MODULE_MANIFEST.map((entry) => entry.versionId))])(
    "%s: committed per-version builtin-messages.d.ts names only the target's own aliases",
    async (versionId) => {
      const evidence = targetBindingOptions(regenTargetOf(versionId)).bindingEvidence;
      const fresh = generateBuiltinMessagesDeclaration(MESSAGES_MANIFEST, evidence ?? new Set(), {
        importsFrom: regenTargetOf(versionId).coreTypesImport,
        groupSpellings: messageGroupSpellings(
          VERSIONED_MODULE_MANIFEST.filter((entry) => entry.versionId === versionId),
        ),
      });
      const path = resolve(GENERATED, "versions", versionId, MESSAGES_MANIFEST.outFile);
      const committed = await Bun.file(path).text();
      if (committed !== fresh) {
        throw new Error(
          `versions/${versionId}/${MESSAGES_MANIFEST.outFile} is stale — run \`bun run regen\` in \`packages/types/\``,
        );
      }
      expect(committed).toBe(fresh);
    },
  );

  test.each([...new Set(VERSIONED_MODULE_MANIFEST.map((entry) => entry.versionId))])(
    "%s: committed per-version index.d.ts matches a fresh generateVersionIndex",
    async (versionId) => {
      const target = loadApiTargets().find((candidate) => candidate.id === versionId);
      if (!target) throw new Error(`no committed target for version ${versionId}`);
      const fresh = generateVersionIndex(versionId, VERSIONED_MODULE_MANIFEST, [
        MESSAGES_MANIFEST.outFile.replace(/\.d\.ts$/, ""),
        ...versionSrcAugmentationImports(target),
      ]);
      const path = resolve(GENERATED, "versions", versionId, "index.d.ts");
      const committed = await Bun.file(path).text();
      if (committed !== fresh) {
        throw new Error(
          `versions/${versionId}/index.d.ts is stale — run \`bun run regen\` in \`packages/types/\``,
        );
      }
      expect(committed).toBe(fresh);
    },
  );
});

describe("versioned per-kind regen drift guard", () => {
  const versionedKindCases = loadApiTargets()
    .filter((target) => target.default !== true && (target.source ?? null) === null)
    .flatMap((target) =>
      targetKindManifest(target)
        .filter((entry) => entry.only !== undefined)
        .map((entry) => [`${target.id}/${entry.kind}`, target, entry.kind] as const),
    );

  test.each(versionedKindCases)(
    "%s: committed versioned kind index matches a fresh generateKindIndex",
    async (_label, target, kind) => {
      const fresh = generateKindIndex(kind, target);
      const path = resolve(GENERATED, "versions", target.id, "kinds", `${kind}.d.ts`);
      const committed = await Bun.file(path).text();
      if (committed !== fresh) {
        throw new Error(
          `versions/${target.id}/kinds/${kind}.d.ts is stale — run \`bun run regen\` in \`packages/types/\``,
        );
      }
      expect(committed).toBe(fresh);
    },
  );
});

describe("per-kind regen drift guard", () => {
  test.each(KIND_MODULE_MANIFEST.map((entry) => [entry.kind, entry] as const))(
    "%s: committed generated/kinds file matches a fresh generateKindIndex",
    async (kind, _entry) => {
      const fresh = generateKindIndex(kind);
      const path = resolve(GENERATED, "kinds", `${kind}.d.ts`);
      const committed = await Bun.file(path).text();
      if (committed !== fresh) {
        throw new Error(
          `kinds/${kind}.d.ts is stale — run \`bun run regen\` in \`packages/types/\``,
        );
      }
      expect(committed).toBe(fresh);
    },
  );
});

describe("per-kind factory re-export", () => {
  // The manifest entry is the single source of truth for which factory a kind
  // ships and where it comes from; a test-local table would let the two drift.
  const factoryModule = (entry: KindManifestEntry): string =>
    entry.factoryFrom ?? "../../src/lifecycle";
  const ALL_FACTORIES = KIND_MODULE_MANIFEST.map((entry) => entry.factory);

  test.each(KIND_MODULE_MANIFEST.map((entry) => [entry.kind, entry] as const))(
    "%s: generateKindIndex re-exports its factory exactly once, from its own module",
    (_kind, entry) => {
      const fresh = generateKindIndex(entry.kind);
      const names = [entry.factory, ...(entry.extraExports ?? [])].join(", ");
      const reexport = `export { ${names} } from "${factoryModule(entry)}";`;
      expect(fresh).toContain(reexport);
      expect(fresh.split(reexport).length - 1).toBe(1);
      expect(fresh).not.toContain("export {};");
    },
  );

  test.each(KIND_MODULE_MANIFEST.map((entry) => [entry.kind, entry] as const))(
    "%s: script-property helper types ride only the kinds that have script properties",
    (_kind, entry) => {
      const fresh = generateKindIndex(entry.kind);
      if (entry.propertyTypes === false) {
        expect(fresh).not.toContain("ScriptProperty");
        return;
      }
      expect(fresh).toContain(
        `export { ${entry.factory} } from "${factoryModule(entry)}";\n` +
          `export type { ScriptProperties, ScriptProperty } from "${factoryModule(entry)}";`,
      );
    },
  );

  test.each(KIND_MODULE_MANIFEST.map((entry) => [entry.kind, entry] as const))(
    "%s: generateKindIndex re-exports no other kind's factory",
    (_kind, entry) => {
      const fresh = generateKindIndex(entry.kind);
      for (const other of ALL_FACTORIES) {
        if (other === entry.factory) continue;
        expect(fresh).not.toContain(other);
      }
    },
  );
});

describe("editor VM module emit", () => {
  // The upstream elements no lane can express, per module. Every list is empty
  // today: the nested pass reaches variables and two-level segments, so nothing
  // falls out of the emit for want of a shape. Growing one means a new upstream
  // shape started falling out unnoticed — that, not a shrink, is the signal now.
  const EMITTER_GAP: Readonly<Record<string, readonly string[]>> = {
    http: [],
    image: [],
    json: [],
    localization: [],
    zip: [],
    zlib: [],
    "tilemap.tiles": [],
  };

  // The members withheld from the emit on purpose. Two causes. The functions are
  // ones the fixture's positional parameter model describes in a way TypeScript
  // cannot render soundly: optionals sitting before a required argument, and
  // returns upstream records as empty while its own prose names a value. The
  // constant tables are ones whose emitted form would be `unknown` — a VARIABLE
  // carries no `types`, and its brief is an unreliable literal (upstream's
  // `zip.ON_CONFLICT.OVERWRITE` reads `"skip"`) — so the hand-authored form in
  // `src/editor-vm-globals.d.ts`, which `ZipPackOptions` actually types against,
  // stays authoritative. As 1.13.2 ENUM members they carry a string type, and
  // the same rules still withhold them. Kept apart from EMITTER_GAP so the two causes stay
  // distinguishable: a deliberate skip going missing is a different defect from
  // a new upstream shape falling out.
  const DELIBERATE_SKIP: Readonly<Record<string, readonly string[]>> = {
    http: ["http.server.local_url", "http.server.port", "http.server.route", "http.server.url"],
    image: [],
    json: ["json.decode", "json.encode"],
    localization: [],
    zip: [
      "zip.METHOD.DEFLATED",
      "zip.METHOD.STORED",
      "zip.ON_CONFLICT.ERROR",
      "zip.ON_CONFLICT.OVERWRITE",
      "zip.ON_CONFLICT.SKIP",
      "zip.pack",
      "zip.unpack",
    ],
    zlib: [],
    "tilemap.tiles": [],
  };

  test("the http module owns the declarations its split carries, each once", () => {
    const entry = EDITOR_VM_MODULE_MANIFEST.find((e) => e.namespace === "http");
    if (!entry) throw new Error("http editor VM manifest entry missing");
    const { contents } = generateModuleDeclaration({ ...entry, doc: splitEditorHttpDoc() });
    expect(contents.match(/type Response = /g)).toHaveLength(1);
    expect(contents).toContain("interface Request {");
    expect(contents).toMatch(
      /type Handler = \(request: http\.server\.Request\) => .*http\.Response/,
    );
  });

  test("routing the full editor doc beside its http split leaves one owner per declaration", () => {
    const routed = routeTypeDeclarations([
      parseDefoldApiDoc(EDITOR_HTTP_DOC),
      parseDefoldApiDoc(splitEditorHttpDoc()),
    ]);
    const module = (namespace: string) => {
      const found = routed.find((m) => m.namespace === namespace);
      if (!found) throw new Error(`${namespace} module missing`);
      return found;
    };
    const http = module("http");
    expect(http.typedefs.filter((t) => t.name === "http.response")).toHaveLength(1);
    expect((http.structs ?? []).filter((s) => s.name === "http.server.request")).toHaveLength(1);
    const editor = module("editor");
    const names = [...editor.typedefs, ...(editor.structs ?? [])].map((d) => d.name);
    expect(names.filter((name) => name.startsWith("http."))).toEqual([]);
    expect(names).toContain("editor.command.query.selection");
  });

  test("the manifest covers exactly the namespace-shaped editor VM libraries", () => {
    expect(EDITOR_VM_MODULE_MANIFEST.map((entry) => entry.namespace).sort()).toEqual(
      Object.keys(EMITTER_GAP).sort(),
    );
    expect(Object.keys(DELIBERATE_SKIP).sort()).toEqual(Object.keys(EMITTER_GAP).sort());
  });

  test.each(EDITOR_VM_MODULE_MANIFEST.map((entry) => [entry.namespace, entry] as const))(
    "%s: exactly the pinned functions are withheld from the emit",
    (namespace, entry) => {
      expect(generateModuleDeclaration(entry).dropped.sort()).toEqual([
        ...(DELIBERATE_SKIP[namespace] ?? []),
      ]);
    },
  );

  test.each(EDITOR_VM_MODULE_MANIFEST.map((entry) => [entry.namespace, entry] as const))(
    "%s: every fixture element reaches the emit except the pinned unexpressible ones",
    (namespace, entry) => {
      const { contents } = generateModuleDeclaration(entry);
      expect(unexpressedFixtureNames(entry.doc, contents)).toEqual(
        [...(EMITTER_GAP[namespace] ?? []), ...(DELIBERATE_SKIP[namespace] ?? [])].sort(),
      );
    },
  );

  test("zip withholds its ENUM constant tables, leaving them to the hand-authored globals", () => {
    const entry = EDITOR_VM_MODULE_MANIFEST.find((e) => e.namespace === "zip");
    if (!entry) throw new Error("zip editor VM manifest entry missing");
    const { contents } = generateModuleDeclaration({
      ...entry,
      doc: {
        info: { namespace: "zip", brief: "z", description: "z" },
        elements: [
          stringEnum("zip.METHOD", [
            { name: "zip.METHOD.DEFLATED", type: "" },
            { name: "zip.METHOD.STORED", type: "" },
          ]),
          stringEnum("zip.ON_CONFLICT", [
            { name: "zip.ON_CONFLICT.ERROR", type: "" },
            { name: "zip.ON_CONFLICT.OVERWRITE", type: "" },
            { name: "zip.ON_CONFLICT.SKIP", type: "" },
          ]),
        ],
      },
    });
    expect(contents).not.toContain("namespace METHOD");
    expect(contents).not.toContain("namespace ON_CONFLICT");
    expect(contents).not.toContain("type Method");
    expect(contents).not.toContain("type OnConflict");
  });

  test("each module lands under its own subdirectory path, dots flattened", () => {
    for (const entry of EDITOR_VM_MODULE_MANIFEST) {
      expect(entry.outFile).toBe(`editor-vm/${entry.namespace.replace(/\./g, "_")}.d.ts`);
    }
  });

  test("tilemap.tiles emits as a dotted namespace and recovers its reserved-name member", () => {
    const entry = EDITOR_VM_MODULE_MANIFEST.find((e) => e.namespace === "tilemap.tiles");
    if (!entry) throw new Error("tilemap.tiles editor VM manifest entry missing");
    const { contents } = generateModuleDeclaration(entry);
    expect(contents).toContain("namespace tilemap.tiles {");
    expect(contents).toContain("export { _new as new };");
  });

  test("no editor VM module rides the runtime or universal surface", () => {
    const outFiles = new Set(EDITOR_VM_MODULE_MANIFEST.map((entry) => entry.outFile));
    for (const entry of MODULE_MANIFEST) expect(outFiles.has(entry.outFile)).toBe(false);
    const namespaces = new Set(EDITOR_VM_MODULE_MANIFEST.map((entry) => entry.namespace));
    for (const entry of MODULE_MANIFEST) {
      // `http` and `json` exist on both surfaces; the editor VM copies must not
      // be the ones a runtime kind resolves.
      if (!namespaces.has(entry.namespace)) continue;
      expect(entry.outFile).not.toContain("editor-vm/");
    }
  });
});

describe("editor-script kind index", () => {
  const importPaths = (index: string): string[] =>
    [...index.matchAll(/^import "([^"]+)";$/gm)].map((match) => match[1] as string);

  test("imports the editor namespace and nothing any runtime kind index imports", () => {
    const runtime = new Set(
      KIND_MODULE_MANIFEST.filter((entry) => entry.only === undefined).flatMap((entry) =>
        importPaths(generateKindIndex(entry.kind)),
      ),
    );
    expect(runtime.size).toBeGreaterThan(0);
    expect(runtime.has("../editor")).toBe(false);

    // The overload and hand-authored global files ride alongside the emitted
    // namespaces: they are what make `editor.command`, `pprint` and the `zip`
    // constant tables resolve at all, since an `only` kind takes none of
    // UNIVERSAL_EXTRA_IMPORTS.
    const editor = importPaths(generateKindIndex("editor-script"));
    expect(editor).toEqual([
      "../editor",
      ...EDITOR_VM_MODULE_MANIFEST.map((entry) => `../${entry.outFile.replace(/\.d\.ts$/, "")}`),
      "../../src/editor-overloads",
      "../../src/editor-vm-globals",
    ]);
    for (const path of editor) expect(runtime.has(path)).toBe(false);
  });

  test("every editor VM module is reachable from the editor-script index and no other kind", () => {
    const editor = new Set(importPaths(generateKindIndex("editor-script")));
    for (const entry of EDITOR_VM_MODULE_MANIFEST) {
      const path = `../${entry.outFile.replace(/\.d\.ts$/, "")}`;
      expect(editor.has(path)).toBe(true);
      for (const other of KIND_MODULE_MANIFEST) {
        if (other.kind === "editor-script") continue;
        expect(importPaths(generateKindIndex(other.kind))).not.toContain(path);
      }
    }
  });

  test("re-exports both editor factories and none of the runtime lifecycle surface", () => {
    const fresh = generateKindIndex("editor-script");
    expect(fresh).toContain(
      'export { defineEditorScript, defineEditorCommand } from "../../src/editor";',
    );
    expect(fresh).toContain(
      'export type { EditorCommand, EditorCommandQuery, EditorNode, EditorScriptModule } from "../../src/editor";',
    );
    for (const name of [
      "ScriptProperty",
      "defineScript",
      "defineGuiScript",
      "defineRenderScript",
    ]) {
      expect(fresh).not.toContain(name);
    }
  });

  test("references the Lua 5.1 stdlib without the LuaJIT-only surface", () => {
    const fresh = generateKindIndex("editor-script");
    expect(fresh).toContain('/// <reference types="lua-types/5.1" />');
    expect(fresh).not.toContain("jit-only");
  });
});

describe("regen drift guard — builtin messages", () => {
  test("committed builtin-messages.d.ts matches a fresh pipeline run byte-for-byte", async () => {
    const fresh = generateBuiltinMessagesDeclaration(
      MESSAGES_MANIFEST,
      DEFAULT_REGEN_OPTIONS.bindingEvidence ?? new Set(),
      { groupSpellings: messageGroupSpellings(MODULE_MANIFEST) },
    );
    const committed = await Bun.file(resolve(GENERATED, MESSAGES_MANIFEST.outFile)).text();
    if (committed !== fresh) {
      throw new Error(
        `${MESSAGES_MANIFEST.outFile} is stale — run \`bun run regen\` in \`packages/types/\``,
      );
    }
    expect(committed).toBe(fresh);
  });

  test("committed builtin-messages.d.ts is syntactically-valid TypeScript", async () => {
    const content = await Bun.file(resolve(GENERATED, MESSAGES_MANIFEST.outFile)).text();
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    expect(() => transpiler.scan(content)).not.toThrow();
  });

  test("MESSAGES_MANIFEST entry has a committed generated file", () => {
    const path = resolve(GENERATED, MESSAGES_MANIFEST.outFile);
    expect(Bun.file(path).size > 0).toBe(true);
  });
});

describe("nil-return union absorption guard", () => {
  // A ref-doc `nil` return alternative that once fell through to the generic
  // `unknown` fallback produced the absorbing `T | unknown` union, erasing `T`.
  // Any callable signature line (it carries the `): ` return separator) must be
  // free of that fragment. Standalone `unknown` and the `Record<string | number,
  // unknown>` opaque-table shape carry no ` | unknown` substring, so they stay
  // allowed without an allowlist.
  const absorbingUnionLines = (contents: string): string[] =>
    contents.split("\n").filter((line) => line.includes("): ") && line.includes(" | unknown"));

  test.each(MODULE_MANIFEST.map((entry) => [entry.namespace, entry] as const))(
    "%s: current generated signatures carry no nil-absorbing ` | unknown` fragment",
    (_namespace, entry) => {
      const { contents } = generateModuleDeclaration(entry);
      expect(absorbingUnionLines(contents)).toEqual([]);
    },
  );

  test.each(
    VERSIONED_MODULE_MANIFEST.map(
      (entry) => [`${entry.versionId}/${entry.namespace}`, entry] as const,
    ),
  )(
    "%s: committed-version generated signatures carry no nil-absorbing ` | unknown` fragment",
    (_label, entry) => {
      const { contents } = generateModuleDeclaration(entry);
      expect(absorbingUnionLines(contents)).toEqual([]);
    },
  );

  test("the guard predicate leaves standalone unknown and Record<..., unknown> untouched", () => {
    expect(absorbingUnionLines("  function f(): unknown;")).toEqual([]);
    expect(absorbingUnionLines("  function g(): Record<string | number, unknown>;")).toEqual([]);
    expect(absorbingUnionLines("  function h(): number | unknown;")).toEqual([
      "  function h(): number | unknown;",
    ]);
  });
});

describe("restricted src augmentation scoping", () => {
  // The namespaces one augmentation file re-opens, read out of the files
  // `loadSrcAugmentations` actually hands every materialization path.
  const augmentations = loadSrcAugmentations().map((file) => ({
    name: file.path.replace(/\.d\.ts$/, ""),
    namespaces: globalNamespacesIn(file.path, file.contents),
  }));

  const importsIn = (kind: string): string[] =>
    [...generateKindIndex(kind).matchAll(/^import "([^"]+)";$/gm)].map((m) => m[1] ?? "");

  const importsAugmentation = (kind: string, name: string): boolean =>
    importsIn(kind).some((specifier) => specifier.endsWith(`/${name}`));

  test("the namespace extraction is not vacuous", () => {
    // Guards the extraction above: a changed declaration shape would otherwise
    // make every assertion below pass by matching nothing. A guard augmentation
    // legitimately declares bare globals and no namespace, so the floor is on
    // the union rather than on each file.
    const declared = new Set(augmentations.flatMap((a) => a.namespaces));
    expect(declared.size).toBeGreaterThan(0);
    for (const namespace of Object.keys(RESTRICTED_NAMESPACES)) {
      if (augmentations.some((a) => a.namespaces.includes(namespace))) return;
    }
    throw new Error("no augmentation declares a restricted namespace — extraction is vacuous");
  });

  test("an augmentation of a restricted namespace reaches only that namespace's kind", () => {
    const restricted = augmentations.filter((a) =>
      a.namespaces.some((ns) => Object.hasOwn(RESTRICTED_NAMESPACES, ns)),
    );
    expect(restricted.length).toBeGreaterThan(0);
    for (const augmentation of restricted) {
      const owner = augmentation.namespaces.find((ns) => Object.hasOwn(RESTRICTED_NAMESPACES, ns));
      for (const entry of RUNTIME_KIND_MANIFEST) {
        expect({
          kind: entry.kind,
          augmentation: augmentation.name,
          imported: importsAugmentation(entry.kind, augmentation.name),
        }).toEqual({
          kind: entry.kind,
          augmentation: augmentation.name,
          imported: entry.restricted === owner,
        });
      }
    }
  });

  // A marked augmentation declares a function that needs a game object, so it
  // skips the kind that has none; the default target records what those are.
  test("an augmentation of no restricted namespace reaches every runtime kind it can run in", () => {
    const universal = augmentations.filter(
      (a) => !a.namespaces.some((ns) => Object.hasOwn(RESTRICTED_NAMESPACES, ns)),
    );
    expect(universal.length).toBeGreaterThan(0);
    expect(GO_INSTANCE_SRC_AUGMENTATIONS.length).toBeGreaterThan(0);
    for (const augmentation of universal) {
      for (const entry of RUNTIME_KIND_MANIFEST) {
        const runs =
          entry.goInstanceFreeDir === undefined ||
          !GO_INSTANCE_SRC_AUGMENTATIONS.includes(augmentation.name);
        expect({
          kind: entry.kind,
          augmentation: augmentation.name,
          imported: importsAugmentation(entry.kind, augmentation.name),
        }).toEqual({ kind: entry.kind, augmentation: augmentation.name, imported: runs });
      }
    }
  });

  test("the restriction never narrows the augmentation set the surfaces carry", () => {
    // `SRC_AUGMENTATION_MODULES` feeds materialization and the expressibility
    // scan; a restricted augmentation is scoped per kind index, never dropped.
    for (const augmentation of augmentations) {
      expect(SRC_AUGMENTATION_MODULES).toContain(augmentation.name);
    }
    expect(Object.keys(RESTRICTED_SRC_AUGMENTATIONS).length).toBeGreaterThan(0);
    for (const [name, namespace] of Object.entries(RESTRICTED_SRC_AUGMENTATIONS)) {
      expect(SRC_AUGMENTATION_MODULES).toContain(name);
      expect(Object.hasOwn(RESTRICTED_NAMESPACES, namespace)).toBe(true);
      const declared = augmentations.find((a) => a.name === name)?.namespaces ?? [];
      expect(declared).toContain(namespace);
    }
  });
});

describe("per-target binding evidence", () => {
  const targets = loadApiTargets();
  const target = (id: string) => {
    const found = targets.find((candidate) => candidate.id === id);
    if (!found) throw new Error(`no target ${id}`);
    return found;
  };
  const NIL_PUSH = {
    file: "gamesys/src/gamesys/scripts/script_factory.cpp",
    cFunction: "FactoryComp_Create",
  };
  const entries: readonly [string, ReturnTypeCorrection][] = [
    [
      "factory.create",
      {
        nullable: true,
        upstream: ["hash"],
        reason: "pushes nil",
        binding: { ...NIL_PUSH, contains: "lua_pushnil(L);" },
      },
    ],
    [
      "factory.never",
      {
        nullable: true,
        upstream: ["hash"],
        reason: "pins a push the body never makes",
        binding: { ...NIL_PUSH, lacks: "lua_pushnil(L);" },
      },
    ],
    ["factory.prose", { ts: "Hash | undefined", upstream: ["hash"], reason: "or nil" }],
  ];
  const STORAGE_LIMIT = {
    file: "script/src/script_graphics.cpp",
    cFunction: "Graphics_GetAdapterInfo",
    contains: 'lua_setfield(L, -2, "max_storage_buffers_per_stage");',
  };
  const additions: readonly [string, StructMemberAddition][] = [
    [
      "graphics.adapter_limits:member:max_storage_buffers_per_stage",
      { member: { type: "integer", isOptional: false, doc: "" }, binding: STORAGE_LIMIT },
    ],
  ];

  test("a vendored target's evidence holds exactly the binding-pinned keys whose pin holds", () => {
    const options = targetBindingOptions(
      target("defold-1.14.0"),
      [{ name: "RETURN_TYPE_CORRECTIONS", entries }],
      additions,
      [],
    );
    expect([...(options.bindingEvidence ?? [])]).toEqual([
      "RETURN_TYPE_CORRECTIONS:factory.create",
      "STRUCT_MEMBER_ADDITIONS:graphics.adapter_limits:member:max_storage_buffers_per_stage",
    ]);
    expect(options.registeredConstants?.size ?? 0).toBeGreaterThan(0);
  });

  test("parameter and field corrections are included only while their pins hold", () => {
    const holding = { ...NIL_PUSH, contains: "lua_pushnil(L);" };
    const falsified = { ...NIL_PUSH, lacks: "lua_pushnil(L);" };
    const parameterCorrections = [
      [
        "factory.create:param:mode",
        { ts: "go.Playback", upstream: ["constant"], reason: "fixture", binding: holding },
      ],
      [
        "factory.never:param:mode",
        { ts: "go.Playback", upstream: ["constant"], reason: "fixture", binding: falsified },
      ],
    ] as const;
    const fieldCorrections = [
      ["factory.create:param:options:mode", { ts: "go.Playback", binding: holding }],
      ["factory.never:param:options:mode", { ts: "go.Playback", binding: falsified }],
    ] as const;

    const evidence = targetBindingOptions(
      target("defold-1.14.0"),
      [
        { name: "PARAM_TYPE_CORRECTIONS", entries: parameterCorrections },
        { name: "TABLE_FIELD_TYPE_OVERRIDES", entries: fieldCorrections },
      ],
      [],
      [],
    ).bindingEvidence;
    expect([...(evidence ?? [])]).toEqual([
      "PARAM_TYPE_CORRECTIONS:factory.create:param:mode",
      "TABLE_FIELD_TYPE_OVERRIDES:factory.create:param:options:mode",
    ]);
  });

  test("a struct member addition has no evidence where the target lacks its function", () => {
    // 1.13.1 binds the function without the push; 1.12.4 predates the function.
    const evidenceOn = (id: string) => [
      ...(targetBindingOptions(target(id), [], additions, []).bindingEvidence ?? ["missing"]),
    ];
    expect(evidenceOn("defold-1.13.1")).toEqual([]);
    expect(evidenceOn("defold-1.12.4")).toEqual([]);
  });

  test("a return correction has no evidence where the target lacks its function", () => {
    // 1.12.4 vendors script_graphics.cpp but predates Graphics_GetAdapterInfo.
    const missing: readonly [string, ReturnTypeCorrection][] = [
      [
        "graphics.get_adapter_info",
        { nullable: true, upstream: ["table"], reason: "pins a function", binding: STORAGE_LIMIT },
      ],
    ];
    const evidenceOn = (id: string) => [
      ...(targetBindingOptions(
        target(id),
        [{ name: "RETURN_TYPE_CORRECTIONS", entries: missing }],
        [],
        [],
      ).bindingEvidence ?? ["missing"]),
    ];
    expect(evidenceOn("defold-1.12.4")).toEqual([]);
    expect(evidenceOn("defold-1.14.0")).toEqual([
      "RETURN_TYPE_CORRECTIONS:graphics.get_adapter_info",
    ]);
  });

  test("an unvendored target gets an empty evidence set", () => {
    const refDoc = targets.find((candidate) => (candidate.source ?? null) !== null);
    if (!refDoc) throw new Error("api-targets.json: no ref-doc target");
    const options = targetBindingOptions(
      refDoc,
      [{ name: "RETURN_TYPE_CORRECTIONS", entries }],
      additions,
    );
    expect([...(options.bindingEvidence ?? ["missing"])]).toEqual([]);
    expect(options.registeredConstants).toBeUndefined();
  });
});
