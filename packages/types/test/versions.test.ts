import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { targetBindingOptions } from "../scripts/binding-pin";
import { selectCompleteVersionSurfaces } from "../scripts/generate-api-availability";
import { materializeVersionedSurface } from "../scripts/materialize-version";
import { KIND_MODULE_MANIFEST, loadApiTargets } from "../scripts/regen";
import { SYNC_MANIFEST, type ZipAccessor } from "../scripts/sync-api-docs";
import { SCRIPT_HOOK_NAMESPACES } from "../src/api-doc";
import { OVERLOAD_COVERED_SKIPS } from "../src/emit-dts";
import { SCRIPT_HOOK_NAMES } from "../src/lifecycle";
import {
  ABSENCE_PROOF,
  absenceDirectiveLine,
  partialNamespaceStub,
  rotatingNamespace,
  unusedDirectiveLines,
} from "./absence-proof";
import {
  typecheckSurface as typecheck,
  unexpectedDiagnostics,
  writeStrictSurfaceTsconfig,
} from "./strict-resolution";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");
const VERSIONS_DIR = resolve(PACKAGE_ROOT, "test-d", "versions");

const noDownload = async (): Promise<Uint8Array> => {
  throw new Error("download should not be called");
};

function labelRefDocZip(opts: { dropSetText?: boolean } = {}): {
  fakeZip: ZipAccessor;
  cacheDir: string;
} {
  const version = "1.9.8";
  const labelEntry = SYNC_MANIFEST.find((e) => e.namespace === "label");
  if (!labelEntry) throw new Error("no label SYNC_MANIFEST entry");
  const doc = JSON.parse(
    readFileSync(resolve(PACKAGE_ROOT, "fixtures", "label_doc.json"), "utf8"),
  ) as { elements: { name: string }[] };
  if (opts.dropSetText) {
    doc.elements = doc.elements.filter((e) => e.name !== "label.set_text");
  }
  const json = JSON.stringify(doc);
  const fakeZip: ZipAccessor = {
    has: (e) => e === labelEntry.zipEntry,
    entries: () => [labelEntry.zipEntry],
    read: (e) => {
      if (e !== labelEntry.zipEntry) throw new Error(`unexpected zip entry ${e}`);
      return json;
    },
  };
  const cacheDir = mkdtempSync(resolve(PACKAGE_ROOT, "ref-doc-cache-"));
  mkdirSync(resolve(cacheDir, version), { recursive: true });
  writeFileSync(resolve(cacheDir, version, "ref-doc.zip"), "seeded");
  return { fakeZip, cacheDir };
}

// Materialize a real ref-doc-sourced defold-1.9.8 surface (label, with
// set_text dropped) into a faux @types package three levels under the package
// root, so the target's `../../../src/core-types` import resolves to the real
// core-types and `@typescript-to-lua/language-extensions` resolves via the
// package's node_modules. Returns the materialize root for tsconfig wiring.
async function materializeProofSurface(): Promise<{ root: string; cacheDir: string }> {
  const target = loadApiTargets().find((t) => t.id === "defold-1.9.8");
  if (!target) throw new Error("no defold-1.9.8 target");
  const { fakeZip, cacheDir } = labelRefDocZip({ dropSetText: true });
  const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-proof-"));
  const destDir = resolve(root, "versions", "defold-1.9.8");
  await materializeVersionedSurface(target, {
    destDir,
    resolveOpts: { cacheDir, readZip: () => fakeZip, download: noDownload },
  });
  return { root, cacheDir };
}

function writeProofConfig(root: string, proof: string, surfaceId = "defold-1.9.8"): string {
  writeFileSync(resolve(root, "proof.ts"), proof);
  const tsconfigPath = resolve(root, "tsconfig.json");
  writeFileSync(
    tsconfigPath,
    `${JSON.stringify(
      {
        extends: "../../../tsconfig.json",
        compilerOptions: {
          noEmit: true,
          typeRoots: ["versions"],
          types: [surfaceId],
          // A materialized surface reaches its brand types through the
          // installed package specifier, exactly as a real consumer does; the
          // proof root is not under a node_modules that carries the link, so
          // map it to the package this test is part of.
          paths: { "@defold-typescript/types/*": ["../src/*"] },
        },
        include: ["proof.ts"],
      },
      null,
      2,
    )}\n`,
  );
  return tsconfigPath;
}

const SHARED_MEMBER = 'const _t: string = label.get_text("score");\nvoid _t;\n';
const CURRENT_ONLY_CALL = 'label.set_text("score", "x");\n';

describe("versioned API surface — consumer tsconfig proof", () => {
  test("current surface accepts the current-only member", () => {
    const { exitCode, output } = typecheck(resolve(VERSIONS_DIR, "tsconfig.current.json"));
    if (exitCode !== 0) {
      throw new Error(`current surface should accept label.set_text, but tsc failed:\n${output}`);
    }
    expect(exitCode).toBe(0);
  });

  test("real defold-1.9.8 surface rejects the current-only member, accepts the shared member", async () => {
    const { root, cacheDir } = await materializeProofSurface();
    try {
      const tsconfigPath = writeProofConfig(
        root,
        `export {};\n${SHARED_MEMBER}// @ts-expect-error set_text is absent on defold-1.9.8\n${CURRENT_ONLY_CALL}`,
      );
      const { exitCode, output } = typecheck(tsconfigPath);
      if (exitCode !== 0) {
        throw new Error(
          `defold-1.9.8 proof failed — either set_text leaked in (unused @ts-expect-error) ` +
            `or get_text did not resolve:\n${output}`,
        );
      }
      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test("committed defold-1.12.4 remains selectable and rejects 1.13-only APIs", async () => {
    const target = loadApiTargets().find((candidate) => candidate.id === "defold-1.12.4");
    if (!target) throw new Error("no defold-1.12.4 target");
    const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-proof-"));
    try {
      await materializeVersionedSurface(target, {
        destDir: resolve(root, "versions", "defold-1.12.4"),
      });
      const tsconfigPath = writeProofConfig(
        root,
        [
          "export {};",
          "const _fov: number = camera.get_fov();",
          "void _fov;",
          "// @ts-expect-error get_orthographic_auto_zoom is new in 1.13.0",
          "camera.get_orthographic_auto_zoom();",
          "// @ts-expect-error vertex attribute semantic types are undocumented before 1.13.0",
          "void graphics.SEMANTIC_TYPE_COLOR;",
          "// camera declares no catalog before 1.13.0, so a camera address reads the wide value.",
          "type Equal<A, B> =",
          "  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;",
          "declare global {",
          "  interface SceneComponentAddresses {",
          '    "/cam#camera": "camera";',
          "  }",
          "}",
          "declare const url: Url;",
          'const camFov = go.get("/cam#camera", "fov");',
          'const wideFov = go.get(url, "fov");',
          "const _camFov: Equal<typeof camFov, typeof wideFov> = true;",
          "void _camFov;",
          'go.set("/cam#camera", "fov", "wide");',
          "",
        ].join("\n"),
        "defold-1.12.4",
      );
      const { exitCode, output } = typecheck(tsconfigPath);
      if (exitCode !== 0) throw new Error(`defold-1.12.4 proof failed:\n${output}`);
      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("committed defold-1.14.1 rejects the text-arc node properties 1.14.2 adds", async () => {
    const target = loadApiTargets().find((candidate) => candidate.id === "defold-1.14.1");
    if (!target) throw new Error("no defold-1.14.1 target");
    const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-proof-"));
    try {
      await materializeVersionedSurface(target, {
        destDir: resolve(root, "versions", "defold-1.14.1"),
      });
      const tsconfigPath = writeProofConfig(
        root,
        [
          "export {};",
          'const node = gui.get_node("text");',
          'const _leading: number = gui.get(node, "leading");',
          "void _leading;",
          "// @ts-expect-error arc_angle is first a node property in 1.14.2",
          'gui.set(node, "arc_angle", 1);',
          "// @ts-expect-error arc_radius is first a node property in 1.14.2",
          'gui.get(node, "arc_radius");',
          "",
        ].join("\n"),
        "defold-1.14.1",
      );
      const { exitCode, output } = typecheck(tsconfigPath);
      if (exitCode !== 0) throw new Error(`defold-1.14.1 text-arc proof failed:\n${output}`);
      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("defold-1.12.4 window events are exactly the WINDOW_EVENT_* constants its window namespace declares", async () => {
    const target = loadApiTargets().find((candidate) => candidate.id === "defold-1.12.4");
    if (!target) throw new Error("no defold-1.12.4 target");
    const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-proof-"));
    try {
      await materializeVersionedSurface(target, {
        destDir: resolve(root, "versions", "defold-1.12.4"),
      });
      const tsconfigPath = writeProofConfig(
        root,
        [
          "export {};",
          "declare global {",
          "  namespace window {",
          '    const WINDOW_EVENT_PROBE: number & { readonly __brand: "window.WINDOW_EVENT_PROBE" };',
          "  }",
          "}",
          "type WindowListener = NonNullable<Parameters<typeof window.set_listener>[0]>;",
          "window.set_listener((_self, event, data) => {",
          "  // @ts-expect-error WINDOW_EVENT_ICONIFIED is first declared in 1.13.2",
          "  isWindowEvent(event, data, window.WINDOW_EVENT_ICONIFIED);",
          "  if (isWindowEvent(event, data, window.WINDOW_EVENT_RESIZED)) {",
          "    const _width: number = data.width;",
          "    void _width;",
          "  }",
          "  isWindowEvent(event, data, window.WINDOW_EVENT_PROBE);",
          "  // @ts-expect-error a non-window constant is not a window event",
          "  isWindowEvent(event, data, physics.SHAPE_TYPE_SPHERE);",
          "});",
          "const _probe: Parameters<WindowListener>[1] = window.WINDOW_EVENT_PROBE;",
          "void _probe;",
          "// @ts-expect-error a non-window constant is not a window event",
          "const _sphere: Parameters<WindowListener>[1] = physics.SHAPE_TYPE_SPHERE;",
          "void _sphere;",
          "",
        ].join("\n"),
        "defold-1.12.4",
      );
      const { exitCode, output } = typecheck(tsconfigPath);
      if (exitCode !== 0) throw new Error(`defold-1.12.4 window event proof failed:\n${output}`);
      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("defold-1.13.0 declares the branded semantic types it documents, without morph target weights", async () => {
    const target = loadApiTargets().find((candidate) => candidate.id === "defold-1.13.0");
    if (!target) throw new Error("no defold-1.13.0 target");
    const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-proof-"));
    try {
      await materializeVersionedSurface(target, {
        destDir: resolve(root, "versions", "defold-1.13.0"),
      });
      const tsconfigPath = writeProofConfig(
        root,
        `export {};\nconst _color: typeof graphics.SEMANTIC_TYPE_COLOR = graphics.SEMANTIC_TYPE_COLOR;\nvoid _color;\n// @ts-expect-error a plain number is not a branded semantic type\nconst _plain: typeof graphics.SEMANTIC_TYPE_COLOR = 4;\nvoid _plain;\n// @ts-expect-error SEMANTIC_TYPE_MORPH_TARGET_WEIGHTS is first documented in 1.13.1\nvoid graphics.SEMANTIC_TYPE_MORPH_TARGET_WEIGHTS;\n`,
        "defold-1.13.0",
      );
      const { exitCode, output } = typecheck(tsconfigPath);
      if (exitCode !== 0) throw new Error(`defold-1.13.0 proof failed:\n${output}`);
      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("defold-1.13.0 takes the blend factors its engine checks and yields its textures keyed by slot", async () => {
    const target = loadApiTargets().find((candidate) => candidate.id === "defold-1.13.0");
    if (!target) throw new Error("no defold-1.13.0 target");
    const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-proof-"));
    try {
      // Built as its committed surface is, with what its engine source shows.
      await materializeVersionedSurface(target, {
        destDir: resolve(root, "versions", "defold-1.13.0"),
        emitOptions: targetBindingOptions(target),
      });
      const tsconfigPath = writeProofConfig(
        root,
        [
          "export {};",
          "render.set_blend_func_separate(graphics.BLEND_FACTOR_SRC_ALPHA, graphics.BLEND_FACTOR_ONE_MINUS_SRC_ALPHA, graphics.BLEND_FACTOR_ONE, graphics.BLEND_FACTOR_ONE_MINUS_SRC_ALPHA);",
          "// @ts-expect-error a bare number is not a blend-factor constant",
          "render.set_blend_func_separate(1, 0, 1, 0);",
          "declare const m: Hash;",
          "for (const [slot, info] of material.get_textures(m)) {",
          "  const _slot: number = slot;",
          "  const _path: Hash = info.path;",
          "  void _slot;",
          "  void _path;",
          "  // @ts-expect-error each value is the texture's info record",
          "  const _widthText: string = info.width;",
          "  void _widthText;",
          "}",
          "// @ts-expect-error the textures table is keyed by slot, not a sequence",
          "void material.get_textures(m).length;",
          "",
        ].join("\n"),
        "defold-1.13.0",
      );
      const { exitCode, output } = typecheck(tsconfigPath);
      if (exitCode !== 0) throw new Error(`defold-1.13.0 proof failed:\n${output}`);
      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the current surface declares morph target weights", async () => {
    const target = loadApiTargets().find((candidate) => candidate.default === true);
    if (!target) throw new Error("no default target");
    const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-proof-"));
    try {
      await materializeVersionedSurface(target, {
        destDir: resolve(root, "versions", target.id),
      });
      const tsconfigPath = writeProofConfig(
        root,
        `export {};\nconst _morph: typeof graphics.SEMANTIC_TYPE_MORPH_TARGET_WEIGHTS = graphics.SEMANTIC_TYPE_MORPH_TARGET_WEIGHTS;\nvoid _morph;\n`,
        target.id,
      );
      const { exitCode, output } = typecheck(tsconfigPath);
      if (exitCode !== 0) throw new Error(`${target.id} proof failed:\n${output}`);
      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("harness can fail: defold-1.9.8 surface call without @ts-expect-error errors", async () => {
    const { root, cacheDir } = await materializeProofSurface();
    try {
      const tsconfigPath = writeProofConfig(
        root,
        `export {};\n${SHARED_MEMBER}${CURRENT_ONLY_CALL}`,
      );
      const { exitCode } = typecheck(tsconfigPath);
      expect(exitCode).not.toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});

// Every committed surface a consumer can select: the default entrypoint plus each
// pinned `generated/versions/<target>/index.d.ts`, read from disk so a newly
// committed target is covered without editing this list.
function committedSurfaceIndexes(): string[] {
  const versionsDir = resolve(PACKAGE_ROOT, "generated", "versions");
  const pinned = readdirSync(versionsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `generated/versions/${entry.name}/index.d.ts`);
  for (const index of pinned) {
    if (!existsSync(resolve(PACKAGE_ROOT, index))) {
      throw new Error(`${index} is missing; tsc would compile the proof without the surface`);
    }
  }
  if (pinned.length === 0) {
    throw new Error(
      "no committed generated/versions/*/index.d.ts found; the wall would pass vacuously",
    );
  }
  return ["index.d.ts", ...pinned];
}

describe("committed API surfaces — extensions are never ambient", () => {
  for (const index of committedSurfaceIndexes()) {
    test(`${index} declares none of iac, iap, push, webview`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "ext-wall-"));
      try {
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [ABSENCE_PROOF, resolve(PACKAGE_ROOT, index)],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        if (exitCode !== 0) {
          throw new Error(
            `${index} proof failed — an extension namespace is declared on this surface ` +
              `(unused @ts-expect-error):\n${output}`,
          );
        }
        expect(exitCode).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

// A surface that declares one of the four but omits the member a proof happens
// to call leaves that `@ts-expect-error` satisfied by a property error, so the
// wall above still exits 0 while the namespace is ambient. Each case injects
// exactly that shape and demands the proof notice.
describe("committed API surfaces — a partial extension namespace still fails the wall", () => {
  committedSurfaceIndexes().forEach((index, position) => {
    const namespace = rotatingNamespace(position);
    test(`${index} proof reacts to an ambient ${namespace} that declares no proven member`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "ext-partial-"));
      try {
        const stub = resolve(root, "partial-namespace.d.ts");
        writeFileSync(stub, partialNamespaceStub(namespace));
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [ABSENCE_PROOF, resolve(PACKAGE_ROOT, index), stub],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        expect(exitCode).not.toBe(0);
        expect(unusedDirectiveLines(output)).toContain(absenceDirectiveLine(namespace));
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });
});

const ARITY_OVERLOAD_PROOF = resolve(VERSIONS_DIR, "engine-arity-overloads-proof.ts");

describe("committed API surfaces — overload-covered arity holds per target", () => {
  for (const index of committedSurfaceIndexes()) {
    test(`${index} withholds the generated euler_to_quat arm`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "arity-wall-"));
      try {
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [ARITY_OVERLOAD_PROOF, resolve(PACKAGE_ROOT, index)],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        if (exitCode !== 0) {
          throw new Error(
            `${index} proof failed — the generated euler_to_quat declaration survives on ` +
              `this surface, so its skipFunctions entry is missing:\n${output}`,
          );
        }
        expect(exitCode).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

const ENGINE_OPTION_RULES_PROOF = resolve(VERSIONS_DIR, "engine-option-rules-proof.ts");

describe("committed API surfaces — engine option rules hold per target", () => {
  for (const index of committedSurfaceIndexes()) {
    test(`${index} takes the calls the bindings accept and rejects the ones they raise on`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "option-rules-"));
      try {
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [ENGINE_OPTION_RULES_PROOF, resolve(PACKAGE_ROOT, index)],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        if (exitCode !== 0) {
          throw new Error(
            `${index} proof failed — this surface accepts a call its engine binding raises ` +
              `on, or rejects one it takes:\n${output}`,
          );
        }
        expect(exitCode).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

const LIFECYCLE_HOOKS_PROOF = resolve(VERSIONS_DIR, "lifecycle-hooks-not-callable-proof.ts");

// Every slot the parser routes as a lifecycle hook, not only the ones a surface
// documents, so a namespace or hook added to the routing needs a proof line.
const LIFECYCLE_HOOK_SLOTS = [...SCRIPT_HOOK_NAMESPACES].flatMap((namespace) =>
  SCRIPT_HOOK_NAMES.map((hook) => ({ namespace, hook })),
);

// The proof's own source decides which line guards which hook, so a proof
// rewritten without a slot's directive takes these assertions down with it. The
// directive must sit on the access it names: a label above another hook's line
// would let a restored hook through while every directive still goes unused.
function hookDirectiveLine(namespace: string, hook: string): number {
  const directive = `// @ts-expect-error ${namespace}.${hook} is not a module function`;
  const lines = readFileSync(LIFECYCLE_HOOKS_PROOF, "utf8").split("\n");
  const at = lines.indexOf(directive);
  if (at < 0) {
    throw new Error(
      `${LIFECYCLE_HOOKS_PROOF} has no @ts-expect-error directive for ${namespace}.${hook}`,
    );
  }
  if (lines[at + 1] !== `void ${namespace}.${hook};`) {
    throw new Error(
      `${LIFECYCLE_HOOKS_PROOF}:${at + 1} names ${namespace}.${hook} but guards ` +
        `${JSON.stringify(lines[at + 1])}`,
    );
  }
  return at + 1;
}

const byLine = (a: number, b: number): number => a - b;

// The shapes surfaces declared before the hooks were removed: a userdata
// receiver throughout, and `on_message` with three parameters on some targets
// and four on others. Alternating the arity by position covers both.
function restoredHooksStub(position: number): string {
  const receiver = 'self: Opaque<"userdata">';
  const message = "message_id: Hash, message: Record<string | number, unknown>";
  const sender = position % 2 === 1 ? ", sender: Url" : "";
  const params = (hook: string): string =>
    hook === "on_message" ? `${receiver}, ${message}${sender}` : receiver;
  const namespaces = [...SCRIPT_HOOK_NAMESPACES].map(
    (namespace) =>
      `  namespace ${namespace} {\n${SCRIPT_HOOK_NAMES.map(
        (hook) => `    function ${hook}(${params(hook)}): void;\n`,
      ).join("")}  }\n`,
  );
  return (
    'import type { Hash, Opaque, Url } from "../src/core-types";\n\n' +
    `declare global {\n${namespaces.join("")}}\n`
  );
}

function writeHooksProofTsconfig(root: string, index: string, stub: string): string {
  const tsconfigPath = resolve(root, "tsconfig.json");
  writeFileSync(
    tsconfigPath,
    `${JSON.stringify(
      {
        extends: "../../../tsconfig.json",
        compilerOptions: { noEmit: true, types: [] },
        include: [LIFECYCLE_HOOKS_PROOF, resolve(PACKAGE_ROOT, index), stub],
      },
      null,
      2,
    )}\n`,
  );
  return tsconfigPath;
}

describe("committed API surfaces — lifecycle hooks are not module functions", () => {
  for (const index of committedSurfaceIndexes()) {
    test(`${index} declares no go or gui lifecycle hook`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "hooks-wall-"));
      try {
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [LIFECYCLE_HOOKS_PROOF, resolve(PACKAGE_ROOT, index)],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        if (exitCode !== 0) {
          throw new Error(
            `${index} proof failed — a lifecycle hook is declared as a go or gui function, ` +
              `or a positive control no longer resolves:\n${output}`,
          );
        }
        expect(exitCode).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

// The wall above exits 0 only while every directive is used. A proof line that
// a restored declaration still rejects, by its receiver type or its arity, stays
// used and lets the hook through, so each case restores the hooks in the shapes
// surfaces once declared them and demands that every directive go unused.
describe("committed API surfaces — a restored lifecycle hook still fails the wall", () => {
  committedSurfaceIndexes().forEach((index, position) => {
    test(`${index} proof reacts to every restored go and gui hook`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "hooks-restored-"));
      try {
        const stub = resolve(root, "restored-hooks.ts");
        writeFileSync(stub, restoredHooksStub(position));
        const { exitCode, output } = typecheck(writeHooksProofTsconfig(root, index, stub));
        expect(exitCode).not.toBe(0);
        expect(
          unexpectedDiagnostics(output).filter((line) => !line.includes("error TS2578:")),
        ).toEqual([]);
        expect(unusedDirectiveLines(output, LIFECYCLE_HOOKS_PROOF).sort(byLine)).toEqual(
          LIFECYCLE_HOOK_SLOTS.map(({ namespace, hook }) =>
            hookDirectiveLine(namespace, hook),
          ).sort(byLine),
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });

  // The default surface keeps `go.on_input` as a type-only namespace for its
  // `Action` table, so a restored hook merges with it rather than replacing it.
  test("index.d.ts proof reacts to a go.on_input merged with its action namespace", () => {
    const root = mkdtempSync(resolve(PACKAGE_ROOT, "hooks-merged-"));
    try {
      const stub = resolve(root, "restored-hooks.ts");
      writeFileSync(
        stub,
        'import type { Hash, Opaque } from "../src/core-types";\n\n' +
          "declare global {\n  namespace go {\n" +
          '    function on_input(self: Opaque<"userdata">, action_id: Hash, action: go.on_input.Action): boolean | undefined;\n' +
          "  }\n}\n",
      );
      const { exitCode, output } = typecheck(writeHooksProofTsconfig(root, "index.d.ts", stub));
      expect(exitCode).not.toBe(0);
      expect(unexpectedDiagnostics(output)).toHaveLength(1);
      expect(unusedDirectiveLines(output, LIFECYCLE_HOOKS_PROOF)).toEqual([
        hookDirectiveLine("go", "on_input"),
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const GUI_TEXTURE_REMOVAL_PROOF = resolve(VERSIONS_DIR, "gui-texture-removal-proof.ts");
const GUI_TEXTURE_REMOVAL_ABSENT_PROOF = resolve(
  VERSIONS_DIR,
  "gui-texture-removal-absent-proof.ts",
);
// The error `LuaSet` raises from its nil branch, as the vendored source spells it.
const NIL_TEXTURE_BRANCH = 'only supports nil for gui.set(msg.url(), \\"textures\\"';

// Whether the engine a committed surface was generated for removes a texture
// mapping on nil. Read from the target's vendored `gui_script.cpp`, never from
// the declarations' own gate, so the proof each surface compiles is independent
// of the code under test.
function engineAcceptsTextureRemoval(index: string): boolean {
  const target = loadApiTargets().find((candidate) =>
    index === "index.d.ts"
      ? candidate.default === true
      : `${candidate.generatedDir}/index.d.ts` === index,
  );
  if (!target) throw new Error(`no api-targets.json target generates ${index}`);
  const source = resolve(
    PACKAGE_ROOT,
    target.fixturesDir,
    "engine-bindings/engine/gui/src/gui_script.cpp",
  );
  if (!existsSync(source)) {
    throw new Error(`${target.id} vendors no gui_script.cpp at ${source}`);
  }
  return readFileSync(source, "utf8").includes(NIL_TEXTURE_BRANCH);
}

describe("committed API surfaces — gui texture removal follows each target's engine", () => {
  const indexes = committedSurfaceIndexes();

  for (const index of indexes) {
    const accepts = engineAcceptsTextureRemoval(index);
    test(`${index} ${accepts ? "accepts" : "rejects"} gui.set(msg.url(), "textures", undefined, { key })`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "gui-removal-wall-"));
      try {
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [
                accepts ? GUI_TEXTURE_REMOVAL_PROOF : GUI_TEXTURE_REMOVAL_ABSENT_PROOF,
                resolve(PACKAGE_ROOT, index),
              ],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        if (exitCode !== 0) {
          throw new Error(
            `${index} proof failed — the texture removal form must compile exactly where ` +
              `the target's engine has the nil branch:\n${output}`,
          );
        }
        expect(exitCode).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }

  test("the committed targets split on the nil branch", () => {
    const verdicts = indexes.map(engineAcceptsTextureRemoval);
    expect(verdicts).toContain(true);
    expect(verdicts).toContain(false);
  });
});

const CLEAR_BUFFER_KEY_PROOF = resolve(VERSIONS_DIR, "clear-buffer-key-proof.ts");
const RENDER_TARGET_PARAMS_PROOF = resolve(VERSIONS_DIR, "render-target-params-proof.ts");

describe("committed API surfaces — render.ClearBufferKey and render.RenderTargetParams are writable per target", () => {
  for (const index of committedSurfaceIndexes()) {
    test(`${index} exports the aliases its narrowed clear key and shared render_target overloads require`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "clear-key-wall-"));
      try {
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [
                CLEAR_BUFFER_KEY_PROOF,
                RENDER_TARGET_PARAMS_PROOF,
                resolve(PACKAGE_ROOT, index),
              ],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        if (exitCode !== 0) {
          throw new Error(
            `${index} proof failed — render.ClearBufferKey, which the breaking-change migration ` +
              `path names, or render.RenderTargetParams, which the shared render_target ` +
              `overloads name, is absent or does not match this surface:\n${output}`,
          );
        }
        expect(exitCode).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

const PLAIN_TABLE_SLOTS_PROOF = resolve(VERSIONS_DIR, "plain-table-slots-proof.ts");

describe("committed API surfaces — a table parameter takes an interface-typed value", () => {
  for (const index of committedSurfaceIndexes()) {
    test(`${index} accepts an interface value in every table slot and rejects non-tables`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "plain-table-wall-"));
      try {
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [PLAIN_TABLE_SLOTS_PROOF, resolve(PACKAGE_ROOT, index)],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        if (exitCode !== 0) {
          throw new Error(
            `${index} proof failed — a table slot (sys.save, sys.serialize, json.encode, ` +
              `factory.create or collectionfactory.create) rejected an interface value, or ` +
              `accepted a value that is not a table:\n${output}`,
          );
        }
        expect(exitCode).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

const JOINT_PROPERTIES_PROOF = resolve(VERSIONS_DIR, "joint-properties-proof.ts");

describe("committed API surfaces — a joint properties table takes every joint-type field", () => {
  for (const index of committedSurfaceIndexes()) {
    test(`${index} accepts the joint-type fields the engine reads and rejects a mistyped one`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "joint-properties-wall-"));
      try {
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [JOINT_PROPERTIES_PROOF, resolve(PACKAGE_ROOT, index)],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        if (exitCode !== 0) {
          throw new Error(
            `${index} proof failed — the properties table of physics.create_joint or ` +
              `physics.set_joint_properties rejected a joint-type field the engine reads, ` +
              `or accepted a field of the wrong type:\n${output}`,
          );
        }
        expect(exitCode).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

// The compile wall above cannot see a missing `render_target` skip: the authored
// wide arm repeats the generated signature, its table typed through
// `render.RenderTargetParams` as the slot the generator withholds, so an
// un-skipped surface accepts exactly the same calls. Parity between the two production registries
// is what catches a skip wired into one target and forgotten in another.
describe("api-targets — every overload-covered skip is wired into every target", () => {
  const completeTargets = selectCompleteVersionSurfaces(loadApiTargets());

  test("the complete-target listing is not empty", () => {
    expect(completeTargets.length).toBeGreaterThan(0);
  });

  for (const target of completeTargets) {
    test(`${target.id} skips every OVERLOAD_COVERED_SKIPS symbol it declares`, () => {
      const missing: string[] = [];
      for (const fqn of OVERLOAD_COVERED_SKIPS) {
        const dot = fqn.indexOf(".");
        const namespace = fqn.slice(0, dot);
        const local = fqn.slice(dot + 1);
        const module = target.modules.find((m) => m.namespace === namespace);
        if (!module) continue;
        if (!(module.skipFunctions ?? []).includes(local)) missing.push(fqn);
      }
      expect(missing).toEqual([]);
    });
  }
});

const CONSTANT_UNION_SUBSET_PROOF = resolve(VERSIONS_DIR, "constant-union-subset-proof.ts");

describe("committed API surfaces — anchor and playback slots keep their engine contracts", () => {
  for (const index of committedSurfaceIndexes()) {
    test(`${index} keeps anchor subsets and full playback slots`, () => {
      const root = mkdtempSync(resolve(PACKAGE_ROOT, "subset-union-wall-"));
      try {
        const tsconfigPath = resolve(root, "tsconfig.json");
        writeFileSync(
          tsconfigPath,
          `${JSON.stringify(
            {
              extends: "../../../tsconfig.json",
              compilerOptions: { noEmit: true, types: [] },
              include: [CONSTANT_UNION_SUBSET_PROOF, resolve(PACKAGE_ROOT, index)],
            },
            null,
            2,
          )}\n`,
        );
        const { exitCode, output } = typecheck(tsconfigPath);
        if (exitCode !== 0) {
          throw new Error(
            `${index} proof failed — an anchor setter widened, an anchor getter returns more ` +
              `than its setter takes, a playback slot rejects ` +
              `go.PLAYBACK_NONE, a parent union is absent, or a removed subset name is still ` +
              `declared on this surface:\n${output}`,
          );
        }
        expect(exitCode).toBe(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

describe("versioned API surface — src augmentations reach the consumer", () => {
  test("augmentation-dependent call sites compile against a materialized surface", async () => {
    const target = loadApiTargets().find((candidate) => candidate.id === "defold-1.12.4");
    if (!target) throw new Error("no defold-1.12.4 target");
    const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-proof-"));
    try {
      await materializeVersionedSurface(target, {
        destDir: resolve(root, "versions", "defold-1.12.4"),
      });
      const tsconfigPath = writeProofConfig(
        root,
        [
          "export {};",
          // vmath-overloads: the generic clamp preserves its input type.
          "const _clamped: number = vmath.clamp(1, 0, 2);",
          // go-overloads + scene-addresses: the property overload set.
          'const _pos = go.get("/player", "position");',
          // engine-globals: the hash brand round-trips.
          'const _h: Hash = hash("score");',
          "const _hex: string = hash_to_hex(_h);",
          "void _clamped;",
          "void _pos;",
          "void _hex;",
          "",
        ].join("\n"),
        "defold-1.12.4",
      );
      const { exitCode, output } = typecheck(tsconfigPath);
      if (exitCode !== 0) {
        throw new Error(
          `defold-1.12.4 surface did not carry the src augmentations to the consumer:\n${output}`,
        );
      }
      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("versioned API surface — the Lua stdlib reaches the consumer", () => {
  test("stdlib call sites compile against a materialized surface", async () => {
    const target = loadApiTargets().find((candidate) => candidate.id === "defold-1.12.4");
    if (!target) throw new Error("no defold-1.12.4 target");
    const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-proof-"));
    try {
      await materializeVersionedSurface(target, {
        destDir: resolve(root, "versions", "defold-1.12.4"),
      });
      const tsconfigPath = writeProofConfig(
        root,
        [
          "export {};",
          "const _floor: number = math.floor(1.5);",
          'const _fmt: string = string.format("%d", 1);',
          "const _list: number[] = [];",
          "table.insert(_list, 1);",
          "const _now: number = os.time();",
          // `bit` rides the jit-only directive alone, so it is the only call
          // here that fails if that second line is dropped on its own.
          "const _band: number = bit.band(1, 2);",
          "void _floor;",
          "void _fmt;",
          "void _now;",
          "void _band;",
          "",
        ].join("\n"),
        "defold-1.12.4",
      );
      const { exitCode, output } = typecheck(tsconfigPath);
      if (exitCode !== 0) {
        throw new Error(
          `defold-1.12.4 surface did not carry the Lua stdlib to the consumer:\n${output}`,
        );
      }
      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

async function materializeStrictSurface(): Promise<{
  root: string;
  destDir: string;
  tsconfigPath: string;
  goInstanceFreeTsconfigPaths: string[];
}> {
  const target = loadApiTargets().find((candidate) => candidate.id === "defold-1.12.4");
  if (!target) throw new Error("no defold-1.12.4 target");
  const root = mkdtempSync(resolve(PACKAGE_ROOT, "mat-strict-"));
  const surface = "versions/defold-1.12.4";
  const destDir = resolve(root, surface);
  await materializeVersionedSurface(target, { destDir });
  const shared = {
    dir: root,
    extendsPath: "../../../tsconfig.json",
    include: [`${surface}/**/*.d.ts`],
    paths: { "@defold-typescript/types/*": ["../src/*"] },
  };
  // A kind with no game object reads filtered copies in place of the modules
  // they copy, so a copy and its original are never one program: the surface
  // is checked without the copies, then once per such kind with its copies
  // standing in for their originals. That view leaves out the aggregate index,
  // whose imports would pull the originals back in.
  const freeDirs = KIND_MODULE_MANIFEST.flatMap((entry) =>
    entry.goInstanceFreeDir === undefined ? [] : [entry.goInstanceFreeDir],
  ).filter((dir) => existsSync(resolve(destDir, dir)));
  const tsconfigPath = writeStrictSurfaceTsconfig({
    ...shared,
    exclude: freeDirs.map((dir) => `${surface}/${dir}/**`),
  });
  const goInstanceFreeTsconfigPaths = freeDirs.map((dir) =>
    writeStrictSurfaceTsconfig({
      ...shared,
      fileName: `tsconfig.${dir}.json`,
      exclude: [
        `${surface}/index.d.ts`,
        ...freeDirs.filter((other) => other !== dir).map((other) => `${surface}/${other}/**`),
        ...readdirSync(resolve(destDir, dir)).map((file) => `${surface}/${file}`),
      ],
    }),
  );
  return { root, destDir, tsconfigPath, goInstanceFreeTsconfigPaths };
}

const GUARD_MUTATIONS = [
  {
    row: "missing module",
    apply: (source: string) => source.replace('from "./core-types"', 'from "./core-types-gone"'),
    code: "TS2307",
  },
  {
    row: "missing export",
    apply: (source: string) => source.replace("{ Hash }", "{ HashNotAThing as Hash }"),
    code: "TS2305",
  },
  {
    row: "duplicate",
    apply: (source: string) => `${source}declare type DupProbe = { a: string; a: number };\n`,
    code: "TS2300",
  },
];

describe("versioned API surface — strict resolution", () => {
  test("no declaration in a materialized surface references a name the surface does not resolve", async () => {
    const { root, tsconfigPath, goInstanceFreeTsconfigPaths } = await materializeStrictSurface();
    try {
      const { output } = typecheck(tsconfigPath);
      expect(unexpectedDiagnostics(output)).toEqual([]);
      expect(goInstanceFreeTsconfigPaths.length).toBeGreaterThan(0);
      for (const viewPath of goInstanceFreeTsconfigPaths) {
        expect(unexpectedDiagnostics(typecheck(viewPath).output)).toEqual([]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a carried declaration that cannot resolve its module or member is rejected", async () => {
    const { root, destDir, tsconfigPath } = await materializeStrictSurface();
    try {
      const guardPath = resolve(destDir, "message-guard.d.ts");
      const pristine = readFileSync(guardPath, "utf8");
      for (const mutation of GUARD_MUTATIONS) {
        const mutated = mutation.apply(pristine);
        if (mutated === pristine) {
          throw new Error(
            `mutation "${mutation.row}" was inert — the carried message-guard.d.ts no longer ` +
              "carries the text this row rewrites, so the row proves nothing",
          );
        }
        writeFileSync(guardPath, mutated);
        try {
          const rejected = unexpectedDiagnostics(typecheck(tsconfigPath).output);
          if (!rejected.some((line) => line.includes(`error ${mutation.code}:`))) {
            throw new Error(
              `mutation "${mutation.row}" was not rejected with ${mutation.code}; the gate ` +
                `returned:\n${rejected.join("\n")}`,
            );
          }
        } finally {
          writeFileSync(guardPath, pristine);
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
