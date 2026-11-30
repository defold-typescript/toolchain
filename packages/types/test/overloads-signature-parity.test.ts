import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import * as ts from "typescript";
import { SRC_AUGMENTATION_GATES } from "../scripts/regen";
import {
  GO_SIGNATURES_PATH,
  GUI_SIGNATURES_PATH,
  HTTP_SIGNATURES_PATH,
  loadSignatureFile,
  MSG_SIGNATURES_PATH,
  PHYSICS_SIGNATURES_PATH,
  RENDER_SIGNATURES_PATH,
  SYS_SIGNATURES_PATH,
  VMATH_SIGNATURES_PATH,
} from "../scripts/signature-store-fs";

// Source of truth for every `signatures/<namespace>.json` override: the shipped
// generics live in these declaration files, dropped from auto-emit and
// re-supplied at build time. A namespace whose arms span several files lists
// them in the order the surface imports them, which is the store's arm order.
function overloadsPath(file: string): string {
  return resolve(import.meta.dir, "..", "src", file);
}

interface OverloadNamespace {
  namespace: string;
  declarationsPaths: readonly string[];
  storePath: string;
  fqns: readonly string[];
  // A one-line declaration reflowed across lines: the rendered signature must
  // not move, so a Biome reformat of the `.d.ts` cannot force a JSON re-author.
  // Each fixture edits whichever listed file holds its `from` text.
  reflow: { from: string; to: string };
  driftSignature: { fqn: string; from: string; to: string };
  driftDoc: { fqn: string; from: string; to: string };
}

const NAMESPACES: readonly OverloadNamespace[] = [
  {
    namespace: "vmath",
    declarationsPaths: [overloadsPath("vmath-overloads.d.ts")],
    storePath: VMATH_SIGNATURES_PATH,
    fqns: [
      "vmath.clamp",
      "vmath.euler_to_quat",
      "vmath.lerp",
      "vmath.slerp",
      "vmath.mul_per_elem",
      "vmath.normalize",
      "vmath.dot",
      "vmath.vector",
    ],
    reflow: {
      from: "function lerp(t: number, q1: Quaternion, q2: Quaternion): Quaternion;",
      to: "function lerp(\n      t: number,\n      q1: Quaternion,\n      q2: Quaternion,\n    ): Quaternion;",
    },
    driftSignature: {
      fqn: "vmath.normalize",
      from: "function normalize<T extends Vector3 | Vector4 | Quaternion>(v1: T): VmathKind<T>;",
      to: "function normalize<T extends Vector3 | Vector4>(v1: T): VmathKind<T>;",
    },
    driftDoc: {
      fqn: "vmath.lerp",
      from: "Linearly interpolate between two values.",
      to: "Linearly interpolate between two scalars.",
    },
  },
  {
    namespace: "go",
    declarationsPaths: [overloadsPath("go-overloads.d.ts")],
    storePath: GO_SIGNATURES_PATH,
    fqns: ["go.animate", "go.cancel_animations", "go.get", "go.set", "go.property"],
    reflow: {
      from: "function property(name: string, value: Hash): ScriptProperty<Hash>;",
      to: "function property(\n      name: string,\n      value: Hash,\n    ): ScriptProperty<Hash>;",
    },
    driftSignature: {
      fqn: "go.property",
      from: "function property(name: string, value: boolean): ScriptProperty<boolean>;",
      to: "function property(name: string, value: 0 | 1): ScriptProperty<boolean>;",
    },
    driftDoc: {
      fqn: "go.get",
      from: "gets a named property of the specified game object or component",
      to: "gets a named property of the specified game object",
    },
  },
  {
    namespace: "gui",
    declarationsPaths: [
      overloadsPath("gui-overloads.d.ts"),
      overloadsPath("gui-texture-removal.d.ts"),
    ],
    storePath: GUI_SIGNATURES_PATH,
    fqns: ["gui.animate", "gui.get", "gui.set"],
    reflow: {
      from: 'function set(\n      url: Url,\n      property: "material" | "materials" | "fonts" | "textures" | Hash,\n      value: Hash,\n      options: gui.PropertyOptions,\n    ): void;',
      to: 'function set(url: Url, property: "material" | "materials" | "fonts" | "textures" | Hash, value: Hash, options: gui.PropertyOptions): void;',
    },
    driftSignature: {
      fqn: "gui.set",
      from: "value: NodePropertyWriteEach<NodePropertyName<K>>,",
      to: "value: number | Vector4 | Vector3 | Quaternion,",
    },
    driftDoc: {
      fqn: "gui.get",
      from: 'Getting `"rotation"` returns a vmath.quat, another vector property a\n     * vmath.vector4',
      to: 'Getting `"rotation"` returns a vmath.vector4, another vector property a\n     * vmath.vector4',
    },
  },
  {
    namespace: "msg",
    declarationsPaths: [overloadsPath("msg-overloads.d.ts")],
    storePath: MSG_SIGNATURES_PATH,
    fqns: ["msg.post", "msg.url"],
    reflow: {
      from: "function url(\n      socket: string | Hash | undefined,\n      path: string | Hash,\n      fragment: string | Hash | undefined,\n    ): Url;",
      to: "function url(socket: string | Hash | undefined, path: string | Hash, fragment: string | Hash | undefined): Url;",
    },
    driftSignature: {
      fqn: "msg.url",
      from: "function url(urlstring: SceneAddress | Hash | Url | undefined): Url;",
      to: "function url(urlstring: SceneAddress | undefined): Url;",
    },
    driftDoc: {
      fqn: "msg.url",
      from: "Construct a URL. A URL is",
      to: "Build a URL. A URL is",
    },
  },
  {
    namespace: "render",
    declarationsPaths: [overloadsPath("render-overloads.d.ts")],
    storePath: RENDER_SIGNATURES_PATH,
    fqns: ["render.render_target"],
    reflow: {
      from: 'function render_target(parameters: render.RenderTargetParams): Opaque<"render_target">;',
      to: 'function render_target(\n      parameters: render.RenderTargetParams,\n    ): Opaque<"render_target">;',
    },
    driftSignature: {
      fqn: "render.render_target",
      from: "name: string,\n      parameters: render.RenderTargetParams,",
      to: "name: string,\n      parameters: Record<string | number, unknown>,",
    },
    driftDoc: {
      fqn: "render.render_target",
      from: "Creates a new render target according to the supplied specification table.",
      to: "Creates a render target according to the supplied specification table.",
    },
  },
  {
    namespace: "sys",
    declarationsPaths: [overloadsPath("sys-overloads.d.ts")],
    storePath: SYS_SIGNATURES_PATH,
    fqns: ["sys.get_config_string", "sys.set_engine_throttle"],
    reflow: {
      from: "function set_engine_throttle(enable: boolean, cooldown: number): void;",
      to: "function set_engine_throttle(\n      enable: boolean,\n      cooldown: number,\n    ): void;",
    },
    driftSignature: {
      fqn: "sys.set_engine_throttle",
      from: "function set_engine_throttle(enable: false): void;",
      to: "function set_engine_throttle(enable: boolean): void;",
    },
    driftDoc: {
      fqn: "sys.set_engine_throttle",
      from: "Disables engine throttling.",
      to: "Turns engine throttling off.",
    },
  },
  {
    namespace: "physics",
    declarationsPaths: [overloadsPath("physics-overloads.d.ts")],
    storePath: PHYSICS_SIGNATURES_PATH,
    fqns: ["physics.raycast"],
    reflow: {
      from: "      to: Vector3,\n      groups: Hash[],\n      options: { all?: boolean },",
      to: "      to: Vector3, groups: Hash[],\n      options: { all?: boolean },",
    },
    driftSignature: {
      fqn: "physics.raycast",
      from: "options: { all?: boolean },",
      to: "options?: { all?: boolean },",
    },
    driftDoc: {
      fqn: "physics.raycast",
      from: "Ray cast with an options table, which returns the hits as a list",
      to: "Ray cast with an options table, which returns a list of hits",
    },
  },
  {
    namespace: "http",
    declarationsPaths: [overloadsPath("http-overloads.d.ts")],
    storePath: HTTP_SIGNATURES_PATH,
    fqns: ["http.request"],
    reflow: {
      from: "post_data: string | undefined,",
      to: "post_data:\n        | string\n        | undefined,",
    },
    driftSignature: {
      fqn: "http.request",
      from: "report_progress?: boolean;",
      to: "report_progress: boolean;",
    },
    driftDoc: {
      fqn: "http.request",
      from: "Perform a HTTP/HTTPS request that reports its progress.",
      to: "Perform a HTTP/HTTPS request with progress events.",
    },
  },
];

interface DeclarationSource {
  path: string;
  text: string;
}

function readDeclarations(spec: OverloadNamespace): DeclarationSource[] {
  return spec.declarationsPaths.map((path) => ({ path, text: readFileSync(path, "utf8") }));
}

// The namespace's declaration files with one edit applied to the file that
// holds `from`. A fixture whose text no listed file holds would edit nothing.
function editDeclarations(
  spec: OverloadNamespace,
  edit: { from: string; to: string },
): DeclarationSource[] {
  const sources = readDeclarations(spec);
  const holder = sources.find((source) => source.text.includes(edit.from));
  if (!holder) throw new Error(`no ${spec.namespace} declaration file holds: ${edit.from}`);
  return sources.map((source) =>
    source === holder ? { ...source, text: source.text.replace(edit.from, edit.to) } : source,
  );
}

function parseDeclarations(source: DeclarationSource): ts.SourceFile {
  return ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true);
}

// Walk each file's `namespace <ns>` block and hand back every function
// declaration in declared (source) order, file by file. Every file nests the
// namespace inside `declare global`, and only `FunctionDeclaration` statements
// render — the file-local `interface`/`type` helpers are skipped.
function forEachOverload(
  spec: OverloadNamespace,
  sources: readonly DeclarationSource[],
  visitFn: (fn: ts.FunctionDeclaration, sourceFile: ts.SourceFile) => void,
): void {
  for (const source of sources) {
    const sourceFile = parseDeclarations(source);
    visitNamespace(spec, sourceFile, (fn) => visitFn(fn, sourceFile));
  }
}

function visitNamespace(
  spec: OverloadNamespace,
  sourceFile: ts.SourceFile,
  visitFn: (fn: ts.FunctionDeclaration) => void,
): void {
  function visit(node: ts.Node): void {
    if (
      ts.isModuleDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === spec.namespace
    ) {
      if (node.body && ts.isModuleBlock(node.body)) {
        for (const statement of node.body.statements) {
          if (ts.isFunctionDeclaration(statement)) visitFn(statement);
        }
      }
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

function renderTypeParams(
  typeParameters: ts.NodeArray<ts.TypeParameterDeclaration> | undefined,
  sourceFile: ts.SourceFile,
): string {
  if (!typeParameters || typeParameters.length === 0) return "";
  return `<${typeParameters.map((tp) => tp.getText(sourceFile)).join(", ")}>`;
}

function renderParams(
  parameters: ts.NodeArray<ts.ParameterDeclaration>,
  sourceFile: ts.SourceFile,
): string {
  return parameters
    .map((p) =>
      p.type === undefined
        ? p.getText(sourceFile)
        : `${p.dotDotDotToken ? "..." : ""}${p.name.getText(sourceFile)}${p.questionToken ? "?" : ""}: ${renderType(p.type, sourceFile)}`,
    )
    .join(", ");
}

// A curried overload returns a function type whose source span wraps across
// lines and keeps a trailing comma, so rebuild it from its children instead of
// reusing `getText()` verbatim. A union wrapped one member per line opens with a
// `|` that is layout, not type, so it is rebuilt from its members too, including
// one that is a branch of a conditional type.
function renderType(type: ts.TypeNode | undefined, sourceFile: ts.SourceFile): string {
  if (!type) return "void";
  if (ts.isUnionTypeNode(type)) {
    return type.types.map((member) => renderType(member, sourceFile)).join(" | ");
  }
  if (ts.isConditionalTypeNode(type)) {
    return `${renderType(type.checkType, sourceFile)} extends ${renderType(
      type.extendsType,
      sourceFile,
    )} ? ${renderType(type.trueType, sourceFile)} : ${renderType(type.falseType, sourceFile)}`;
  }
  if (ts.isFunctionTypeNode(type)) {
    return `${renderTypeParams(type.typeParameters, sourceFile)}(${renderParams(
      type.parameters,
      sourceFile,
    )}) => ${renderType(type.type, sourceFile)}`;
  }
  return type.getText(sourceFile);
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// Render every function declaration as the `<ns>.<name><typeParams>(<params>): <return>`
// string the docs store holds, grouped by FQN in declared order. Parameters reuse
// the source spelling verbatim so the rendered form and the authored JSON compare
// 1:1 — a signature added, removed, or edited in the `.d.ts` without updating the
// JSON drifts.
function renderOverloadSignatures(
  spec: OverloadNamespace,
  sources: readonly DeclarationSource[] = readDeclarations(spec),
): Record<string, string[]> {
  const rendered: Record<string, string[]> = {};

  forEachOverload(spec, sources, (fn, sourceFile) => {
    if (!fn.name) return;
    const fqn = `${spec.namespace}.${fn.name.text}`;
    const signature = `${fqn}${renderTypeParams(fn.typeParameters, sourceFile)}(${renderParams(
      fn.parameters,
      sourceFile,
    )}): ${renderType(fn.type, sourceFile)}`;
    const forms = rendered[fqn] ?? [];
    forms.push(collapseWhitespace(signature));
    rendered[fqn] = forms;
  });

  return rendered;
}

// Collapse each paragraph of the JSDoc comment to the single line the store
// holds, keeping the blank lines between paragraphs and the line break before
// each `- ` item so an authored bullet list survives the round trip into
// `docs[]`. An overload with no description (a `@deprecated`-only comment, or no
// comment at all) maps to `null` — the store's "keep the ref-doc fixture prose
// for this row" marker.
function normalizeDoc(text: string): string | null {
  const paragraphs = text
    .split(/\n[ \t]*\n/)
    .map((paragraph) =>
      paragraph
        .split(/\n(?=[ \t]*- )/)
        .map((line) => line.replace(/\s+/g, " ").trim())
        .join("\n"),
    )
    .filter((paragraph) => paragraph !== "");
  return paragraphs.length === 0 ? null : paragraphs.join("\n\n");
}

// The per-overload JSDoc description (the comment before the `@param`/`@returns`
// tags) for every function declaration, grouped by FQN in declared order — the
// same walk `renderOverloadSignatures` does, so `docs[i]` lines up with
// `signatures[i]`. A JSDoc description edited in the `.d.ts` without a matching
// JSON update drifts.
function renderOverloadDescriptions(
  spec: OverloadNamespace,
  sources: readonly DeclarationSource[] = readDeclarations(spec),
): Record<string, (string | null)[]> {
  const rendered: Record<string, (string | null)[]> = {};

  forEachOverload(spec, sources, (fn) => {
    if (!fn.name) return;
    const fqn = `${spec.namespace}.${fn.name.text}`;
    let description: string | null = null;
    for (const part of ts.getJSDocCommentsAndTags(fn)) {
      if (ts.isJSDoc(part)) {
        const comment = part.comment;
        description = normalizeDoc(
          typeof comment === "string" ? comment : (comment ?? []).map((c) => c.text).join(""),
        );
        break;
      }
    }
    const forms = rendered[fqn] ?? [];
    forms.push(description);
    rendered[fqn] = forms;
  });

  return rendered;
}

// The first version each declared arm reaches, grouped by FQN in declared order:
// the `since` of the import entry that brings in the arm's file, or `null` for a
// file every target imports.
function renderOverloadGates(spec: OverloadNamespace): Record<string, (string | null)[]> {
  const rendered: Record<string, (string | null)[]> = {};
  for (const source of readDeclarations(spec)) {
    const gate = SRC_AUGMENTATION_GATES[basename(source.path, ".d.ts")] ?? null;
    visitNamespace(spec, parseDeclarations(source), (fn) => {
      if (!fn.name) return;
      const fqn = `${spec.namespace}.${fn.name.text}`;
      const forms = rendered[fqn] ?? [];
      forms.push(gate);
      rendered[fqn] = forms;
    });
  }
  return rendered;
}

// The published arity of each hand-authored overload set: the emitter and the committed
// store must agree on it, so the number is asserted against both sides below. Changing an
// entry is a deliberate declaration that the overload set itself changed.
const OVERLOAD_COUNTS: Record<string, number> = {
  "go.animate": 3,
  "go.cancel_animations": 1,
  "go.get": 3,
  "go.set": 3,
  // the descriptions-side pin for this one, and its rationale, live in the
  // "no JSDoc description" test below
  "go.property": 9,
  "gui.animate": 4,
  "gui.get": 4,
  "gui.set": 6,
  "msg.post": 2,
  "msg.url": 10,
  "render.render_target": 2,
  "physics.raycast": 3,
  "http.request": 2,
  "sys.get_config_string": 3,
  "sys.set_engine_throttle": 2,
  "vmath.euler_to_quat": 2,
};

describe.each(NAMESPACES.map((spec) => [spec.namespace, spec] as const))(
  "%s overloads signature parity",
  (namespace, spec) => {
    const rendered = renderOverloadSignatures(spec);
    const descriptions = renderOverloadDescriptions(spec);
    const gates = renderOverloadGates(spec);
    const store = loadSignatureFile(spec.storePath);

    test(`signatures/${namespace}.json carries exactly the override-covered ${namespace} FQNs`, () => {
      expect(Object.keys(store).sort()).toEqual([...spec.fqns].sort());
    });

    for (const fqn of spec.fqns) {
      test(`${fqn} JSON signatures equal the rendered ${namespace} declarations`, () => {
        expect(store[fqn]?.signatures).toEqual(rendered[fqn] ?? []);
      });

      test(`${fqn} JSON docs equal the rendered ${namespace} JSDoc descriptions`, () => {
        expect(store[fqn]?.docs).toEqual(descriptions[fqn] ?? []);
      });

      test(`${fqn} JSON since equals, arm by arm, the import gate of the file declaring it`, () => {
        const expected = gates[fqn] ?? [];
        expect(store[fqn]?.since ?? expected.map(() => null)).toEqual(expected);
      });

      const expectedCount = OVERLOAD_COUNTS[fqn];
      if (expectedCount !== undefined) {
        test(`${fqn} renders ${expectedCount} declared overloads`, () => {
          expect(rendered[fqn]).toHaveLength(expectedCount);
          expect(store[fqn]?.signatures).toHaveLength(expectedCount);
        });
      }
    }

    test("no rendered signature spans more than one line", () => {
      for (const forms of Object.values(rendered)) {
        for (const form of forms) expect(form).not.toContain("\n");
      }
    });

    test("reflowing a declaration across lines renders byte-identical signatures", () => {
      const reflowed = editDeclarations(spec, spec.reflow);
      expect(reflowed).not.toEqual(readDeclarations(spec));
      expect(renderOverloadSignatures(spec, reflowed)).toEqual(rendered);
    });

    test("drift simulation: an edited .d.ts signature no longer matches the committed JSON", () => {
      const drifted = renderOverloadSignatures(spec, editDeclarations(spec, spec.driftSignature));
      expect(drifted[spec.driftSignature.fqn]).not.toEqual(
        store[spec.driftSignature.fqn]?.signatures,
      );
    });

    test("drift simulation: an edited .d.ts JSDoc description no longer matches the committed JSON", () => {
      const drifted = renderOverloadDescriptions(spec, editDeclarations(spec, spec.driftDoc));
      expect(drifted[spec.driftDoc.fqn]).not.toEqual(store[spec.driftDoc.fqn]?.docs);
    });
  },
);

const goSpec = NAMESPACES.find((spec) => spec.namespace === "go") as OverloadNamespace;
const msgSpec = NAMESPACES.find((spec) => spec.namespace === "msg") as OverloadNamespace;
const vmathSpec = NAMESPACES.find((spec) => spec.namespace === "vmath") as OverloadNamespace;

describe("curried and multi-paragraph overload rendering", () => {
  const goSignatures = renderOverloadSignatures(goSpec);
  const goDescriptions = renderOverloadDescriptions(goSpec);
  const msgDescriptions = renderOverloadDescriptions(msgSpec);

  test("go.get's curried overload renders as a one-line function return type", () => {
    expect(goSignatures["go.get"]?.[0]).toBe(
      "go.get<P>(): <K extends keyof P>(url: SceneAddress | Hash | Url, property: K, ...options: [] | [GoPropertyOptions]) => P[K]",
    );
  });

  test("go.set's curried overload renders as a one-line function return type", () => {
    expect(goSignatures["go.set"]?.[0]).toBe(
      "go.set<P>(): <K extends WritableKey<P>>(url: SceneAddress | Hash | Url, property: K, value: XyWriteEach<P, K>, ...options: [] | [GoPropertyOptions]) => void",
    );
  });

  test("an overload with no JSDoc description maps to null, not an empty string", () => {
    const get = goDescriptions["go.get"] ?? [];
    expect(get).toHaveLength(3);
    expect(typeof get[0]).toBe("string");
    expect(get.slice(1)).toEqual([null, null]);

    const property = goDescriptions["go.property"] ?? [];
    // 9 is the published overload count for `go.property` (one documented plus the
    // seven deprecated typed forms and the deprecated union form); the slice below
    // enumerates the trailing eight, so the two assertions pin the same set from
    // both ends.
    expect(property).toHaveLength(9);
    expect(typeof property[0]).toBe("string");
    // the eight trailing overloads carry a `@deprecated`-only JSDoc
    expect(property.slice(1)).toEqual([null, null, null, null, null, null, null, null]);
  });

  test("msg.post's description keeps its paragraph breaks and bullet lines", () => {
    const primary = msgDescriptions["msg.post"]?.[0] ?? "";
    expect(primary).toContain("\n\n");
    expect(primary).toContain('- `"."` the current game object');
    expect(primary).toContain('- `"#"` the current component');
    expect(primary).toContain("There is a 2 kilobyte limit");
  });

  test("the paragraph-preserving normalizer joins every wrapped vmath line", () => {
    const descriptions = renderOverloadDescriptions(vmathSpec);
    for (const forms of Object.values(descriptions)) {
      for (const form of forms) {
        expect((form ?? "").replaceAll("\n\n", "").replaceAll("\n- ", "")).not.toContain("\n");
      }
    }
  });
});
