import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ApiFunction,
  type ApiModule,
  type ApiParameter,
  type ApiSymbolIdentity,
  firstSlotAlternativeOf,
  normalizedFunctionSignature,
  symbolIdentityKey,
  type TranslationStore,
} from "@defold-typescript/types";
import { OVERLOAD_COVERED_SKIPS } from "../../types/src/emit-dts";
import { type AvailabilityLookup, apiModuleSymbols, badgeCategoryFromLabel } from "./api-surface";
import {
  buildBadgeCountTable,
  buildCombinedSurface,
  type CombinedEntry,
  type CombinedNamespace,
  type CombinedVersionSurface,
  combinedAuthoritativeSignatures,
  combinedNamespaceToApiPage,
  compactAvailability,
  compareSemverDesc,
  emittedSignatureMaps,
  namespaceBadgeCounts,
  reachableBadgeCounts,
  type SignaturesArtifact,
} from "./combined-surface";
import {
  loadCombinedSurface,
  loadSignaturesArtifact,
  versionsWithDiskFixtures,
} from "./toolchain-surface-loader";
import { type VersionWindow, windowCombinedSurface } from "./version-window";

const REAL_TYPES_DIR = join(import.meta.dir, "../../types");

function param(name: string, types: string[], isOptional = false): ApiParameter {
  return { name, doc: "", types, isOptional };
}

function func(
  name: string,
  parameters: ApiParameter[],
  returnValues: ApiParameter[] = [],
): ApiFunction {
  return { name, brief: "", description: "", parameters, returnValues };
}

function mod(
  namespace: string,
  functions: ApiFunction[],
  extra: Partial<ApiModule> = {},
): ApiModule {
  return {
    namespace,
    brief: "",
    description: "",
    functions,
    variables: [],
    constants: [],
    properties: [],
    typedefs: [],
    ...extra,
  };
}

function funcId(namespace: string, fn: ApiFunction): ApiSymbolIdentity {
  return { namespace, kind: "FUNCTION", name: fn.name, signature: normalizedFunctionSignature(fn) };
}

const getPos = func("go.get_position", [param("id", ["string"])], [param("", ["vector3"])]);
const material = func("model.material", [param("url", ["url"])]);
const dispatch = func("compute.dispatch", [param("x", ["number"])]);
const addMountOld = func("liveupdate.add_mount", [
  param("name", ["string"]),
  param("uri", ["string"]),
]);
const addMountNew = func("liveupdate.add_mount", [
  param("name", ["string"]),
  param("uri", ["string"]),
  param("priority", ["number"]),
]);

const v113: CombinedVersionSurface = {
  version: "1.13.0",
  modules: [mod("go", [getPos]), mod("compute", [dispatch]), mod("liveupdate", [addMountNew])],
};
const v112: CombinedVersionSurface = {
  version: "1.12.4",
  modules: [mod("go", [getPos]), mod("model", [material]), mod("liveupdate", [addMountOld])],
};

const signatures: SignaturesArtifact = {
  versions: {
    "1.13.0": {
      [symbolIdentityKey(funcId("go", getPos))]: "function get_position(id: string): vector3;",
      [symbolIdentityKey(funcId("compute", dispatch))]: "function dispatch(x: number): void;",
      [symbolIdentityKey(funcId("liveupdate", addMountNew))]:
        "function add_mount(name: string, uri: string, priority: number): void;",
    },
    "1.12.4": {
      [symbolIdentityKey(funcId("go", getPos))]: "function get_position(id: string): vector3;",
      [symbolIdentityKey(funcId("model", material))]: "function material(url: url): void;",
      [symbolIdentityKey(funcId("liveupdate", addMountOld))]:
        "function add_mount(name: string, uri: string): void;",
    },
  },
};

const overlay: AvailabilityLookup = {
  versions: ["1.13.0", "1.12.4"],
  transitions: new Set(),
  records: new Map([
    [
      symbolIdentityKey(funcId("model", material)),
      {
        identity: funcId("model", material),
        availableIn: ["1.12.4"],
        deprecatedSince: "1.12.0",
        replacement: funcId("go", getPos),
      },
    ],
  ]),
};

const combined = buildCombinedSurface({ surfaces: [v113, v112], signatures, overlay });
const nsOf = (name: string) => {
  const ns = combined.namespaces.find((n) => n.namespace === name);
  if (!ns) throw new Error(`namespace ${name} missing from combined surface`);
  return ns;
};

describe("buildCombinedSurface", () => {
  test("unions identities: a symbol in every version appears once with no lifecycle badge", () => {
    const go = nsOf("go");
    expect(go.module.functions).toHaveLength(1);
    expect(go.availability.records.has(symbolIdentityKey(funcId("go", getPos)))).toBe(false);
    const entry = go.entries.find((e) => e.identity.name === "go.get_position");
    expect(entry?.label.kind).toBe("all");
  });

  test("keeps a symbol that exists in only some versions, carrying its availableIn + label", () => {
    const model = nsOf("model");
    const entry = model.entries.find((e) => e.identity.name === "model.material");
    expect(entry?.availableIn).toEqual(["1.12.4"]);
    expect(entry?.label.label).toBe("Removed in Defold 1.13.0");
    expect(entry?.deprecatedSince).toBe("1.12.0");
    expect(entry?.replacement?.name).toBe("go.get_position");
  });

  test("a namespace new in the newest version still renders, its symbols marked Since Defold X", () => {
    const compute = nsOf("compute");
    const entry = compute.entries.find((e) => e.identity.name === "compute.dispatch");
    expect(entry?.availableIn).toEqual(["1.13.0"]);
    expect(entry?.label.label).toBe("Since Defold 1.13.0");
  });

  test("renders a signature transition's overloads adjacent, oldest-first, not as a removal", () => {
    const live = nsOf("liveupdate");
    const sigs = live.module.functions.map((fn) => normalizedFunctionSignature(fn));
    expect(sigs).toEqual([
      normalizedFunctionSignature(addMountOld),
      normalizedFunctionSignature(addMountNew),
    ]);
    const oldEntry = live.entries.find(
      (e) => e.identity.signature === normalizedFunctionSignature(addMountOld),
    );
    const newEntry = live.entries.find(
      (e) => e.identity.signature === normalizedFunctionSignature(addMountNew),
    );
    expect(oldEntry?.transition).toBe(true);
    expect(newEntry?.transition).toBe(true);
    expect(oldEntry?.label.label).toBe("Signature changed in Defold 1.13.0");
    expect(newEntry?.label.label).toBe("Since Defold 1.13.0");
  });

  test("every combined signature equals the authoritative api-signatures value for its newest version", () => {
    for (const ns of combined.namespaces) {
      for (const entry of ns.entries) {
        const newest = combined.versions.find((v) => entry.availableIn.includes(v));
        expect(newest).toBeDefined();
        const key = symbolIdentityKey(entry.identity);
        const authoritative = signatures.versions[newest as string]?.[key];
        expect(entry.authoritativeSignature).toBe(authoritative as string);
      }
    }
  });

  test("is deterministic under shuffled surface and module input order", () => {
    const project = (surface: ReturnType<typeof buildCombinedSurface>) =>
      JSON.stringify(
        surface.namespaces.map((ns) => ({
          namespace: ns.namespace,
          symbols: ns.module.functions.map((fn) => symbolIdentityKey(funcId(ns.namespace, fn))),
          entries: ns.entries,
        })),
      );
    const shuffled = buildCombinedSurface({
      surfaces: [
        { version: "1.12.4", modules: [...v112.modules].reverse() },
        { version: "1.13.0", modules: [...v113.modules].reverse() },
      ],
      signatures,
      overlay,
    });
    expect(project(shuffled)).toBe(project(combined));
  });

  test("auto-expands the availability axis and surfaces unique identities when a version is added", () => {
    const thing = func("newns.thing", []);
    const v114: CombinedVersionSurface = { version: "1.14.0", modules: [mod("newns", [thing])] };
    const expanded = buildCombinedSurface({
      surfaces: [v114, v113, v112],
      signatures: {
        versions: {
          ...signatures.versions,
          "1.14.0": { [symbolIdentityKey(funcId("newns", thing))]: "function thing(): void;" },
        },
      },
      overlay,
    });
    expect(expanded.versions[0]).toBe("1.14.0");
    expect(expanded.versions).toEqual(["1.14.0", "1.13.0", "1.12.4"]);
    const entry = expanded.namespaces
      .find((n) => n.namespace === "newns")
      ?.entries.find((e) => e.identity.name === "newns.thing");
    expect(entry?.availableIn).toEqual(["1.14.0"]);
    expect(entry?.label.label).toBe("Since Defold 1.14.0");
  });

  // An older target can declare a type its reference leaves undocumented, so the
  // declarations date a type, not the reference.
  test("a type is available in every version whose signature map declares it", () => {
    const typedefKey = (name: string) =>
      symbolIdentityKey({ namespace: "ns", kind: "TYPEDEF", name, signature: "" });
    const built = buildCombinedSurface({
      surfaces: [
        { version: "1.14.0", modules: [mod("ns", [], { typedefs: [{ name: "T" }] })] },
        { version: "1.13.0", modules: [mod("ns", [])] },
      ],
      signatures: {
        versions: {
          "1.14.0": { [typedefKey("T")]: "type T = number;" },
          "1.13.0": {
            [typedefKey("T")]: "type T = number;",
            [typedefKey("Old")]: "type Old = string;",
          },
        },
      },
    });
    const ns = built.namespaces.find((candidate) => candidate.namespace === "ns");
    const entry = (name: string) =>
      ns?.entries.find((e) => e.identity.kind === "TYPEDEF" && e.identity.name === name);
    expect(entry("T")?.availableIn).toEqual(["1.14.0", "1.13.0"]);
    expect(ns?.availability.records.has(typedefKey("T"))).toBe(false);
    expect(entry("Old")?.availableIn).toEqual(["1.13.0"]);
    expect(entry("Old")?.authoritativeSignature).toBe("type Old = string;");
  });
});

describe("loadCombinedSurface (committed artifacts)", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  // The tracked versions come from the target registry the loader itself reads,
  // so these assertions follow a version rotation instead of naming the pin.
  const trackedVersions = versionsWithDiskFixtures(REAL_TYPES_DIR).map((v) =>
    v.id.replace(/^defold-/, ""),
  );
  const NEWEST = trackedVersions[0] as string;
  const OLDEST = trackedVersions[trackedVersions.length - 1] as string;
  // The release a symbol first appeared in is the tail of its newest-anchored
  // `availableIn` run — the version the "Since Defold …" label must name.
  const introducedIn = (availableIn: readonly string[]): string =>
    availableIn[availableIn.length - 1] as string;

  test("its axis is the tracked versions, newest-first", () => {
    expect(surface.versions).toEqual(trackedVersions);
  });

  test("every TYPEDEF the signature map carries has a signed entry available wherever it is declared", () => {
    const signatures = loadSignaturesArtifact(REAL_TYPES_DIR);
    const entries = new Map(
      surface.namespaces.flatMap((ns) =>
        ns.entries.map((entry) => [symbolIdentityKey(entry.identity), entry] as const),
      ),
    );
    const defects: string[] = [];
    let checked = 0;
    for (const [version, perSymbol] of Object.entries(signatures.versions)) {
      for (const key of Object.keys(perSymbol)) {
        if (key.split("\u0000")[1] !== "TYPEDEF") continue;
        checked++;
        const entry = entries.get(key);
        if (entry?.authoritativeSignature && entry.availableIn.includes(version)) continue;
        defects.push(`${version} ${key.split("\u0000").join(" ").trim()}`);
      }
    }
    expect(defects).toEqual([]);
    expect(checked).toBeGreaterThan(trackedVersions.length * 30);
  });

  // `compute` arrived mid-history and has survived since, so every entry runs to
  // the newest version and its label must name the release it actually appeared
  // in — not whichever release happens to be current.
  test("marks a namespace introduced mid-history since the version that introduced it", () => {
    const compute = surface.namespaces.find((n) => n.namespace === "compute");
    expect(compute).toBeDefined();
    expect(compute?.entries.length ?? 0).toBeGreaterThan(0);
    expect(compute?.entries.every((e) => e.availableIn.includes(NEWEST))).toBe(true);
    expect(compute?.entries.every((e) => !e.availableIn.includes(OLDEST))).toBe(true);
    for (const entry of compute?.entries ?? []) {
      expect(entry.label.label).toBe(`Since Defold ${introducedIn(entry.availableIn)}`);
    }
  });

  test("renders liveupdate.add_mount as an adjacent, oldest-first signature transition", () => {
    const live = surface.namespaces.find((n) => n.namespace === "liveupdate");
    const indices = (live?.module.functions ?? [])
      .map((fn, i) => [fn.name, i] as const)
      .filter(([name]) => name === "liveupdate.add_mount")
      .map(([, i]) => i);
    expect(indices).toHaveLength(2);
    expect((indices[1] as number) - (indices[0] as number)).toBe(1);
    const entries = live?.entries.filter((e) => e.identity.name === "liveupdate.add_mount") ?? [];
    expect(entries.every((e) => e.transition)).toBe(true);
    // The leading arm is the one that stops at the oldest version, and it is the
    // one that reads as a signature change rather than a removal.
    expect(entries[0]?.availableIn).toEqual([OLDEST]);
    // Both arms are labelled by the release that made the change — the tail of the
    // surviving arm's run — rather than by whichever release is newest.
    const changedIn = introducedIn(entries[1]?.availableIn ?? []);
    expect(entries.map((e) => e.label.label)).toEqual([
      `Signature changed in Defold ${changedIn}`,
      `Since Defold ${changedIn}`,
    ]);
  });

  test("the loaded artifact carries the per-slot map through to the built entry", () => {
    const signatures = loadSignaturesArtifact(REAL_TYPES_DIR);
    expect(Object.keys(signatures.slotTypes ?? {}).length).toBeGreaterThan(0);

    let carried = 0;
    for (const ns of surface.namespaces) {
      for (const entry of ns.entries) {
        if (!entry.slotTypes) continue;
        const newest = surface.versions.find((v) => entry.availableIn.includes(v));
        expect(entry.slotTypes).toEqual(
          signatures.slotTypes?.[newest as string]?.[
            symbolIdentityKey(entry.identity)
          ] as NonNullable<typeof entry.slotTypes>,
        );
        carried += 1;
      }
    }
    // Without a floor the loop above passes on a surface that carries no slots.
    expect(carried).toBeGreaterThan(500);
  });

  test("a curated slot reaches the entry with its recovered type", () => {
    const render = surface.namespaces.find((ns) => ns.namespace === "render");
    const clear = render?.entries.find((entry) => entry.identity.name === "render.clear");
    expect(clear?.slotTypes?.["param:0:buffers"]?.type).toContain("LuaMap<");
    expect(clear?.slotTypes?.["param:0:buffers"]?.type).not.toContain(
      "Record<string | number, unknown>",
    );
  });

  test("every non-empty combined signature equals the authoritative api-signatures value", () => {
    const signatures = loadSignaturesArtifact(REAL_TYPES_DIR);
    for (const ns of surface.namespaces) {
      for (const entry of ns.entries) {
        if (!entry.authoritativeSignature) continue;
        const newest = surface.versions.find((v) => entry.availableIn.includes(v));
        const authoritative =
          signatures.versions[newest as string]?.[symbolIdentityKey(entry.identity)];
        expect(entry.authoritativeSignature).toBe(authoritative as string);
      }
    }
  });

  test("no Combined page's authoritative signature spans more than one line", () => {
    const multiLine = surface.namespaces.flatMap((ns) =>
      [...(combinedNamespaceToApiPage(ns).authoritativeSignatures ?? new Map()).entries()]
        .filter(([, signature]) => signature.includes("\n"))
        .map(([key]) => key),
    );
    expect(multiLine).toEqual([]);
  });

  test("the b2d.shape page renders one row per arm the shipped b2d_shape.d.ts declares", () => {
    const declared = readFileSync(join(REAL_TYPES_DIR, "generated", "b2d_shape.d.ts"), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("function "));
    const shapeNs = surface.namespaces.find((n) => n.namespace === "b2d.shape");
    if (!shapeNs) throw new Error("b2d.shape missing from the committed Combined surface");
    const page = combinedNamespaceToApiPage(shapeNs);
    const rows = apiModuleSymbols(page, page.translations, page.signatures).filter(
      (s) => s.kind === "function",
    );
    const names = [...new Set(rows.map((s) => s.name))];
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const short = name.slice("b2d.shape.".length);
      const named = rows.filter((s) => s.name === name);
      expect({ name, rows: named.length }).toEqual({
        name,
        rows: declared.filter((line) => line.startsWith(`function ${short}(`)).length,
      });
      expect(
        named.filter((s) => s.signature.includes('(body: Opaque<"b2Body">, shape_index: number')),
      ).toHaveLength(1);
    }
  });

  test("the b2d.shape body, shape_index row documents the arguments that form takes", () => {
    const shapeNs = surface.namespaces.find((n) => n.namespace === "b2d.shape");
    if (!shapeNs) throw new Error("b2d.shape missing from the committed Combined surface");
    const page = combinedNamespaceToApiPage(shapeNs);
    const rows = apiModuleSymbols(page, page.translations, page.signatures).filter(
      (s) => s.kind === "function",
    );
    const alternated = shapeNs.module.functions.flatMap((fn) => {
      const alternative = firstSlotAlternativeOf(fn, "b2d.shape");
      return alternative === null ? [] : [alternative];
    });
    expect(alternated.length).toBeGreaterThan(0);
    for (const alternative of alternated) {
      const named = rows.filter((s) => s.name === alternative.name);
      const arm = named.find((s) => s.signature.includes('(body: Opaque<"b2Body">'));
      const primary = named.find((s) => s.declarationIdentity !== undefined);
      expect({
        name: alternative.name,
        params: arm?.parameters.map((p) => p.name),
        returns: arm?.returnValues.map((r) => r.name),
      }).toEqual({
        name: alternative.name,
        params: alternative.parameters.map((p) => p.name),
        returns: primary?.returnValues.map((r) => r.name),
      });
      const body = arm?.parameters.find((p) => p.name === "body");
      const shapeIndex = arm?.parameters.find((p) => p.name === "shape_index");
      expect(body?.types).toEqual(['Opaque<"b2Body">']);
      expect(shapeIndex?.types).toEqual(["number"]);
      expect(body?.doc).not.toBe("");
      expect(shapeIndex?.doc).not.toBe("");
    }
  });
});

describe("namespaceBadgeCounts", () => {
  test("tallies a namespace new in the newest version as new-only", () => {
    expect(namespaceBadgeCounts(nsOf("compute"))).toEqual({ new: 1, changed: 0, deprecated: 0 });
  });

  test("counts each category independently — a changed+deprecated symbol bumps both", () => {
    expect(namespaceBadgeCounts(nsOf("model"))).toEqual({ new: 0, changed: 1, deprecated: 1 });
  });

  test("a fully-stable namespace carries no badges", () => {
    expect(namespaceBadgeCounts(nsOf("go"))).toEqual({ new: 0, changed: 0, deprecated: 0 });
  });
});

describe("compactAvailability", () => {
  const entryOf = (namespace: string, name: string) => {
    const entry = nsOf(namespace).entries.find((e) => e.identity.name === name);
    if (!entry) throw new Error(`entry ${name} missing from ${namespace}`);
    return entry;
  };

  test("a universal symbol with no curated facts carries no tag", () => {
    expect(compactAvailability(entryOf("go", "go.get_position"))).toBe("");
  });

  test("both signature-transition arms carry [signature transition] after their span", () => {
    const live = nsOf("liveupdate");
    const arms = live.entries.filter((e) => e.identity.name === "liveupdate.add_mount");
    const tags = arms.map(compactAvailability).sort();
    expect(tags).toEqual([
      "[since 1.13.0] [signature transition]",
      "[through 1.12.4] [signature transition]",
    ]);
  });

  test("a removed+deprecated symbol renders span, deprecation, and replacement, no transition", () => {
    expect(compactAvailability(entryOf("model", "model.material"))).toBe(
      "[through 1.12.4] [deprecated since 1.12.0] [replaced by go.get_position]",
    );
  });

  test("a Box2D-specific symbol renders [Box2D: …]", () => {
    const b2 = func("b2d.get_gravity", [], [param("", ["vector3"])]);
    const surface = buildCombinedSurface({
      surfaces: [
        { version: "1.13.0", modules: [mod("b2d", [b2])] },
        { version: "1.12.4", modules: [mod("b2d", [b2])] },
      ],
      signatures: {
        versions: {
          "1.13.0": { [symbolIdentityKey(funcId("b2d", b2))]: "function get_gravity(): vector3;" },
          "1.12.4": { [symbolIdentityKey(funcId("b2d", b2))]: "function get_gravity(): vector3;" },
        },
      },
      overlay: {
        versions: ["1.13.0", "1.12.4"],
        transitions: new Set(),
        records: new Map([
          [
            symbolIdentityKey(funcId("b2d", b2)),
            { identity: funcId("b2d", b2), availableIn: ["1.13.0", "1.12.4"], box2d: ["v3"] },
          ],
        ]),
      },
    });
    const entry = surface.namespaces
      .find((n) => n.namespace === "b2d")
      ?.entries.find((e) => e.identity.name === "b2d.get_gravity");
    expect(entry).toBeDefined();
    expect(compactAvailability(entry as NonNullable<typeof entry>)).toBe("[Box2D: v3]");
  });
});

describe("combinedAuthoritativeSignatures", () => {
  test("maps each function identity to its authoritative inner render form", () => {
    const map = combinedAuthoritativeSignatures(nsOf("go"));
    expect(map.get(symbolIdentityKey(funcId("go", getPos)))).toBe(
      "go.get_position(id: string): vector3",
    );
  });

  test("keys by exact overload so both add_mount arms resolve distinctly", () => {
    const map = combinedAuthoritativeSignatures(nsOf("liveupdate"));
    const oldSig = map.get(symbolIdentityKey(funcId("liveupdate", addMountOld)));
    const newSig = map.get(symbolIdentityKey(funcId("liveupdate", addMountNew)));
    expect(oldSig).toBe("liveupdate.add_mount(name: string, uri: string): void");
    expect(newSig).toBe("liveupdate.add_mount(name: string, uri: string, priority: number): void");
    expect(oldSig).not.toBe(newSig);
  });

  test("combinedNamespaceToApiPage attaches the identity-keyed signature map", () => {
    const page = combinedNamespaceToApiPage(nsOf("go"));
    expect(page.authoritativeSignatures?.get(symbolIdentityKey(funcId("go", getPos)))).toBe(
      "go.get_position(id: string): vector3",
    );
  });
});

describe("emittedSignatureMaps", () => {
  const identity = (name: string): ApiSymbolIdentity => ({
    namespace: "x",
    kind: "FUNCTION",
    name,
    signature: name,
  });

  test("keeps arm 0 as the signature and each further line as an arm", () => {
    const maps = emittedSignatureMaps([
      {
        identity: identity("x.send"),
        tsSignature: "function send(a: string, b: number): void;\nfunction send(a: string): void;",
        slotTypes: { "param:0:a": { type: "string", optional: false } },
      },
      { identity: identity("x.once"), tsSignature: "function once(): void;", slotTypes: {} },
    ]);
    const send = symbolIdentityKey(identity("x.send"));
    expect(maps.authoritativeSignatures.get(send)).toBe("x.send(a: string, b: number): void");
    expect(maps.authoritativeArms.get(send)).toEqual(["x.send(a: string): void"]);
    expect(maps.authoritativeArms.has(symbolIdentityKey(identity("x.once")))).toBe(false);
  });

  test("drops the arms of an entry whose first arm does not reduce", () => {
    const maps = emittedSignatureMaps([
      {
        identity: identity("x.send"),
        tsSignature: "function send;\nfunction send(a: string): void;",
        slotTypes: {},
      },
    ]);
    const send = symbolIdentityKey(identity("x.send"));
    expect(maps.authoritativeSignatures.has(send)).toBe(false);
    expect(maps.authoritativeArms.has(send)).toBe(false);
  });
});

describe("combinedNamespaceToApiPage canonical route", () => {
  test("routes a Combined namespace to /api/<namespace>, never /api/combined/<namespace>", () => {
    for (const ns of combined.namespaces) {
      const page = combinedNamespaceToApiPage(ns);
      expect(page.route).toBe(`/api/${ns.namespace}`);
      expect(page.route.startsWith("/api/combined/")).toBe(false);
    }
  });
});

describe("combinedAuthoritativeSignatures (members)", () => {
  // Real member identities: constants/variables carry the namespace-qualified
  // public identity name; properties are bare. The declaration binding a
  // reserved word forces (`_null`, `_delete`) is an emitter-safe alias that must
  // never reach a rendered member surface.
  const brandedConstId: ApiSymbolIdentity = {
    namespace: "b2d.body",
    kind: "CONSTANT",
    name: "b2d.body.B2_DYNAMIC_BODY",
    signature: "",
  };
  const jsonNullId: ApiSymbolIdentity = {
    namespace: "json",
    kind: "VARIABLE",
    name: "json.null",
    signature: "",
  };
  const reservedVarId: ApiSymbolIdentity = {
    namespace: "foo",
    kind: "VARIABLE",
    name: "foo.delete",
    signature: "",
  };
  const propId: ApiSymbolIdentity = {
    namespace: "model",
    kind: "PROPERTY",
    name: "material",
    signature: "",
  };
  const typedefId: ApiSymbolIdentity = {
    namespace: "demo",
    kind: "TYPEDEF",
    name: "Handle",
    signature: "",
  };
  const brandedDecl =
    'const B2_DYNAMIC_BODY: number & { readonly __brand: "b2d.body.B2_DYNAMIC_BODY" };';
  const bodyModule = (): ApiModule =>
    mod("b2d.body", [], {
      constants: [{ name: "b2d.body.B2_DYNAMIC_BODY", brief: "", description: "" }],
    });
  const jsonModule = (): ApiModule =>
    mod("json", [], {
      variables: [{ name: "json.null", brief: "", description: "", types: ["unknown"] }],
    });
  const fooModule = (): ApiModule =>
    mod("foo", [], {
      variables: [{ name: "foo.delete", brief: "", description: "", types: ["number"] }],
    });
  const modelModule = (): ApiModule =>
    mod("model", [], {
      properties: [{ name: "material", brief: "", description: "", types: ["Hash"] }],
    });
  const demoModule = (): ApiModule => mod("demo", [], { typedefs: [{ name: "Handle" }] });
  const memberSignatures = (): Record<string, string> => ({
    [symbolIdentityKey(brandedConstId)]: brandedDecl,
    [symbolIdentityKey(jsonNullId)]: "const _null: unknown;",
    [symbolIdentityKey(reservedVarId)]: "const _delete: number;",
    [symbolIdentityKey(propId)]: "material: Hash;",
    [symbolIdentityKey(typedefId)]: 'type Handle = Opaque<number, "Handle">;',
  });
  const memberSurface = buildCombinedSurface({
    surfaces: [
      {
        version: "1.13.0",
        modules: [bodyModule(), jsonModule(), fooModule(), modelModule(), demoModule()],
      },
      {
        version: "1.12.4",
        modules: [bodyModule(), jsonModule(), fooModule(), modelModule(), demoModule()],
      },
    ],
    signatures: { versions: { "1.13.0": memberSignatures(), "1.12.4": memberSignatures() } },
  });
  const memberNs = (name: string) => {
    const ns = memberSurface.namespaces.find((n) => n.namespace === name);
    if (!ns) throw new Error(`namespace ${name} missing from member surface`);
    return ns;
  };

  test("a reserved-name variable maps to its qualified public name, never the _null alias", () => {
    const map = combinedAuthoritativeSignatures(memberNs("json"));
    const inner = map.get(symbolIdentityKey(jsonNullId));
    expect(inner).toBe("json.null: unknown");
    expect(inner).not.toContain("_null");
  });

  test("a branded Box2D constant maps to its qualified public name with the authoritative type", () => {
    const map = combinedAuthoritativeSignatures(memberNs("b2d.body"));
    expect(map.get(symbolIdentityKey(brandedConstId))).toBe(
      'b2d.body.B2_DYNAMIC_BODY: number & { readonly __brand: "b2d.body.B2_DYNAMIC_BODY" }',
    );
  });

  test("a bare-name property yields <publicName>: T; a synthetic reserved variable never leaks _delete", () => {
    expect(combinedAuthoritativeSignatures(memberNs("model")).get(symbolIdentityKey(propId))).toBe(
      "material: Hash",
    );
    const reserved = combinedAuthoritativeSignatures(memberNs("foo")).get(
      symbolIdentityKey(reservedVarId),
    );
    expect(reserved).toBe("foo.delete: number");
    expect(reserved).not.toContain("_delete");
  });

  test("typedef (type Name = T) form still resolves through the map builder", () => {
    const map = combinedAuthoritativeSignatures(memberNs("demo"));
    expect(map.get(symbolIdentityKey(typedefId))).toBe('type Handle = Opaque<number, "Handle">');
  });

  test("both function transition arms keep their own distinct qualified inner form", () => {
    const map = combinedAuthoritativeSignatures(nsOf("liveupdate"));
    expect(map.get(symbolIdentityKey(funcId("liveupdate", addMountOld)))).toBe(
      "liveupdate.add_mount(name: string, uri: string): void",
    );
    expect(map.get(symbolIdentityKey(funcId("liveupdate", addMountNew)))).toBe(
      "liveupdate.add_mount(name: string, uri: string, priority: number): void",
    );
  });
});

describe("combinedAuthoritativeSignatures (committed artifacts)", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  const real = (name: string) => {
    const found = surface.namespaces.find((n) => n.namespace === name);
    if (!found) throw new Error(`namespace ${name} missing from combined surface`);
    return found;
  };

  test("compute.get_constants maps to the authoritative structured record-array return", () => {
    const compute = real("compute");
    const map = combinedNamespaceToApiPage(compute).authoritativeSignatures;
    const entry = compute.entries.find((e) => e.identity.name === "compute.get_constants");
    expect(entry).toBeDefined();
    const inner = map?.get(symbolIdentityKey((entry as NonNullable<typeof entry>).identity));
    expect(inner).toBe("compute.get_constants(path: Hash | string): material.ConstantInfo[]");
    expect(inner).not.toContain("Record<string | number, unknown>");
  });
});

describe("verified deprecations on the committed Combined surface", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  const real = (name: string) => {
    const found = surface.namespaces.find((n) => n.namespace === name);
    if (!found) throw new Error(`namespace ${name} missing from combined surface`);
    return found;
  };

  test("a reset_constant carries deprecatedSince and the [deprecated since 1.13.0] tag", () => {
    const entry = real("model").entries.find((e) => e.identity.name === "model.reset_constant");
    expect(entry).toBeDefined();
    expect((entry as NonNullable<typeof entry>).deprecatedSince).toBe("1.13.0");
    expect(compactAvailability(entry as NonNullable<typeof entry>)).toContain(
      "[deprecated since 1.13.0]",
    );
  });

  test("a changed symbol (add_mount) and a removed symbol (model.material) are never deprecated", () => {
    const arms = real("liveupdate").entries.filter(
      (e) => e.identity.name === "liveupdate.add_mount",
    );
    expect(arms.length).toBeGreaterThan(0);
    for (const arm of arms) {
      expect(arm.transition).toBe(true);
      expect(arm.deprecatedSince).toBeUndefined();
    }
    const material = real("model").entries.find((e) => e.identity.name === "model.material");
    expect(material?.deprecatedSince).toBeUndefined();
  });
});

describe("namespaceBadgeCounts (committed artifacts)", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  const real = (name: string) => {
    const found = surface.namespaces.find((n) => n.namespace === name);
    if (!found) throw new Error(`namespace ${name} missing from combined surface`);
    return found;
  };

  test("compute (all-new) has new > 0 and changed 0", () => {
    const counts = namespaceBadgeCounts(real("compute"));
    expect(counts.new).toBeGreaterThan(0);
    expect(counts.changed).toBe(0);
  });

  // 1.13.2 respells every vmath signature and newly documents its `vector`
  // type; neither is a marked change.
  test("a stable namespace (vmath) is {0,0,0}", () => {
    expect(namespaceBadgeCounts(real("vmath"))).toEqual({ new: 0, changed: 0, deprecated: 0 });
  });

  test("a namespace with a transitioned symbol (liveupdate) has changed > 0", () => {
    expect(namespaceBadgeCounts(real("liveupdate")).changed).toBeGreaterThan(0);
  });
});

describe("namespaceBadgeCounts scores each function once", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  const narrowed = (namespace: string, name: string): CombinedNamespace => {
    const ns = surface.namespaces.find((n) => n.namespace === namespace);
    if (!ns) throw new Error(`namespace ${namespace} missing from combined surface`);
    const entries = ns.entries.filter((entry) => entry.identity.name === name);
    expect(new Set(entries.map((entry) => symbolIdentityKey(entry.identity))).size).toBeGreaterThan(
      1,
    );
    return { ...ns, entries };
  };

  test("go.property, a signature transition, counts one Changed and no New", () => {
    expect(namespaceBadgeCounts(narrowed("go", "go.property"))).toEqual({
      new: 0,
      changed: 1,
      deprecated: 0,
    });
  });

  test("json.decode, a signature transition, counts one Changed and no New", () => {
    expect(namespaceBadgeCounts(narrowed("json", "json.decode"))).toEqual({
      new: 0,
      changed: 1,
      deprecated: 0,
    });
  });

  test("no tally exceeds the namespace's distinct functions and members", () => {
    const ids = surface.versions.map((v) => `defold-${v}`);
    const table = buildBadgeCountTable(surface.namespaces, ids);
    for (const ns of surface.namespaces) {
      const symbols = new Set(
        ns.entries
          .filter((entry) => entry.identity.kind !== "TYPEDEF")
          .map((entry) => `${entry.identity.kind}\u0000${entry.identity.name}`),
      ).size;
      for (const [key, [isNew, changed, deprecated]] of Object.entries(table[ns.namespace] ?? {})) {
        expect({
          namespace: ns.namespace,
          key,
          over: [isNew, changed, deprecated].filter((n) => n > symbols),
        }).toEqual({
          namespace: ns.namespace,
          key,
          over: [],
        });
      }
    }
  });
});

describe("namespaceBadgeCounts over a window", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  const signatures = loadSignaturesArtifact(REAL_TYPES_DIR);
  const axis = surface.versions;
  const ZERO = { new: 0, changed: 0, deprecated: 0 };
  const windows: VersionWindow[] = [];
  for (let to = 0; to < axis.length; to += 1) {
    for (let from = to; from < axis.length; from += 1) {
      windows.push({ from: axis[from] as string, to: axis[to] as string });
    }
  }

  test("the committed axis offers more than one window", () => {
    expect(windows.length).toBeGreaterThan(1);
  });

  test("the no-window call equals the full-range window", () => {
    const full = { from: axis[axis.length - 1] as string, to: axis[0] as string };
    for (const ns of surface.namespaces) {
      expect(namespaceBadgeCounts(ns, full)).toEqual(namespaceBadgeCounts(ns));
    }
  });

  for (const window of windows) {
    test(`counting the unwindowed surface at ${window.from}..${window.to} equals counting the windowed one`, () => {
      const windowed = windowCombinedSurface(surface, signatures, window);
      for (const ns of surface.namespaces) {
        const projected = windowed.namespaces.find((n) => n.namespace === ns.namespace);
        expect({
          namespace: ns.namespace,
          counts: namespaceBadgeCounts(ns, window),
        }).toEqual({
          namespace: ns.namespace,
          counts: projected ? namespaceBadgeCounts(projected, window) : ZERO,
        });
      }
    });
  }

  test("a single-version window marks nothing `New` and nothing `Changed`", () => {
    for (const version of axis) {
      for (const ns of surface.namespaces) {
        expect({
          namespace: ns.namespace,
          version,
          counts: {
            new: namespaceBadgeCounts(ns, { from: version, to: version }).new,
            changed: namespaceBadgeCounts(ns, { from: version, to: version }).changed,
          },
        }).toEqual({ namespace: ns.namespace, version, counts: { new: 0, changed: 0 } });
      }
    }
  });
});

describe("buildBadgeCountTable", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  const ids = surface.versions.map((v) => `defold-${v}`);
  const table = buildBadgeCountTable(surface.namespaces, ids);

  test("every triple it holds is the tally that window really gives", () => {
    for (const [namespace, windows] of Object.entries(table)) {
      const ns = surface.namespaces.find((n) => n.namespace === namespace);
      expect(ns).toBeDefined();
      for (const [key, triple] of Object.entries(windows)) {
        const [from, to] = key.split("|") as [string, string];
        const counts = namespaceBadgeCounts(ns as CombinedNamespace, { from, to });
        expect({ namespace, key, triple }).toEqual({
          namespace,
          key,
          triple: [counts.new, counts.changed, counts.deprecated],
        });
      }
    }
  });

  test("it omits all-zero triples and namespaces with no non-zero window", () => {
    for (const [namespace, windows] of Object.entries(table)) {
      expect({ namespace, windows: Object.keys(windows).length }).not.toEqual({
        namespace,
        windows: 0,
      });
      for (const [key, triple] of Object.entries(windows)) {
        expect({ namespace, key, zero: triple.every((n) => n === 0) }).toEqual({
          namespace,
          key,
          zero: false,
        });
      }
    }
  });

  test("it omits nothing that would have shown a pill", () => {
    // The mirror of the rule above: a silently dropped window is a namespace
    // whose pills vanish for one range only, which is exactly the class of bug
    // this table exists to remove.
    for (const ns of surface.namespaces) {
      for (let to = 0; to < ids.length; to += 1) {
        for (let from = to; from < ids.length; from += 1) {
          const counts = namespaceBadgeCounts(ns, {
            from: ids[from] as string,
            to: ids[to] as string,
          });
          if (counts.new === 0 && counts.changed === 0 && counts.deprecated === 0) continue;
          const key = `${ids[from]}|${ids[to]}`;
          expect({ namespace: ns.namespace, key, triple: table[ns.namespace]?.[key] }).toEqual({
            namespace: ns.namespace,
            key,
            triple: [counts.new, counts.changed, counts.deprecated],
          });
        }
      }
    }
  });

  test("the committed corpus actually populates it", () => {
    expect(Object.keys(table).length).toBeGreaterThan(0);
  });
});

describe("curated deprecation widens availableIn", () => {
  const resetConstant = func("model.reset_constant", [param("url", ["url"])]);
  const axis = ["1.13.0", "1.12.4"];
  const key = symbolIdentityKey(funcId("model", resetConstant));
  const sigs: SignaturesArtifact = {
    versions: {
      "1.13.0": { [key]: "function reset_constant(url: url): void;" },
    },
  };
  const build = (deprecatedSince?: string) =>
    buildCombinedSurface({
      surfaces: [
        { version: "1.13.0", modules: [mod("model", [resetConstant])] },
        { version: "1.12.4", modules: [mod("model", [])] },
      ],
      signatures: sigs,
      overlay: {
        versions: axis,
        transitions: new Set(),
        records: new Map(
          deprecatedSince
            ? [
                [
                  key,
                  {
                    identity: funcId("model", resetConstant),
                    availableIn: ["1.13.0"],
                    deprecatedSince,
                  },
                ],
              ]
            : [],
        ),
      },
    });
  const entryOf = (surface: ReturnType<typeof buildCombinedSurface>) => {
    const entry = surface.namespaces
      .find((n) => n.namespace === "model")
      ?.entries.find((e) => e.identity.name === "model.reset_constant");
    if (!entry) throw new Error("model.reset_constant entry missing");
    return entry;
  };
  const recordOf = (surface: ReturnType<typeof buildCombinedSurface>) =>
    surface.namespaces.find((n) => n.namespace === "model")?.availability.records.get(key);

  test("deprecatedSince == newest covers every tracked version, labels 'all', is deprecated not new", () => {
    const surface = build("1.13.0");
    const entry = entryOf(surface);
    expect(entry.availableIn).toEqual(axis);
    expect(entry.label.kind).toBe("all");
    expect(recordOf(surface)?.availableIn).toEqual(axis);
    expect(badgeCategoryFromLabel(entry.label.kind, entry.deprecatedSince !== undefined)).toEqual({
      isNew: false,
      isChanged: false,
      isDeprecated: true,
    });
  });

  test("no deprecatedSince leaves a newest-only symbol as 'since' / New — no over-widening", () => {
    const entry = entryOf(build(undefined));
    expect(entry.availableIn).toEqual(["1.13.0"]);
    expect(entry.label.kind).toBe("since");
    expect(badgeCategoryFromLabel(entry.label.kind, false).isNew).toBe(true);
  });

  test("a future deprecatedSince still covers every tracked version <= D, so no 'since' contradiction", () => {
    const entry = entryOf(build("1.14.0"));
    expect(entry.availableIn).toEqual(axis);
    expect(entry.label.kind).not.toBe("since");
  });
});

describe("curated deprecation widens availableIn (committed model.reset_constant)", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  const entry = surface.namespaces
    .find((n) => n.namespace === "model")
    ?.entries.find((e) => e.identity.name === "model.reset_constant");

  test("the bug-49 symbol is deprecated and no longer labeled 'since'", () => {
    expect(entry).toBeDefined();
    expect(entry?.deprecatedSince).toBeDefined();
    expect(entry?.label.kind).not.toBe("since");
  });
});

describe("reachableBadgeCounts", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  const ids = surface.versions.map((v) => `defold-${v}`);
  const table = buildBadgeCountTable(surface.namespaces, ids);

  test("a category is reported iff some window in the row is non-zero for it", () => {
    for (const [namespace, windows] of Object.entries(table)) {
      const triples = Object.values(windows);
      expect({ namespace, reachable: reachableBadgeCounts(windows) }).toEqual({
        namespace,
        reachable: {
          new: Math.max(...triples.map((t) => t[0])),
          changed: Math.max(...triples.map((t) => t[1])),
          deprecated: Math.max(...triples.map((t) => t[2])),
        },
      });
    }
  });

  test("it reaches past any single window, and takes the largest tally", () => {
    // The corpus is uniform enough that reading only the full-range key would
    // agree with the row-wide maximum on every namespace it holds, so the
    // derivation's actual rule is stated against a row instead: `New` is
    // reachable only from the narrower window, and `Changed` only from the
    // wider one.
    expect(reachableBadgeCounts({ "c|a": [0, 1, 0], "b|a": [2, 0, 0], "a|a": [0, 0, 3] })).toEqual({
      new: 2,
      changed: 1,
      deprecated: 3,
    });
  });

  test("a namespace the table omits reaches nothing", () => {
    expect(reachableBadgeCounts(table["no-such-namespace"])).toEqual({
      new: 0,
      changed: 0,
      deprecated: 0,
    });
  });

  test("an empty row reaches nothing", () => {
    expect(reachableBadgeCounts({})).toEqual({ new: 0, changed: 0, deprecated: 0 });
  });
});

describe("Combined example-translation store", () => {
  const translationStore: TranslationStore = {
    "go.get_position": [{ sourceHash: "0123456789abcdef", ts: "const p = go.get_position(id);" }],
  };
  const withStore = () =>
    buildCombinedSurface({ surfaces: [v113, v112], signatures, translationStore });
  const withoutStore = () => buildCombinedSurface({ surfaces: [v113, v112], signatures });

  test("carries the store onto the surface and onto every namespace", () => {
    const combined = withStore();
    expect(combined.translationStore).toBe(translationStore);
    expect(combined.namespaces.length).toBeGreaterThan(0);
    for (const ns of combined.namespaces) {
      expect(ns.translationStore).toBe(translationStore);
    }
  });

  test("omits the field entirely when no store is given", () => {
    const combined = withoutStore();
    expect("translationStore" in combined).toBe(false);
    for (const ns of combined.namespaces) {
      expect("translationStore" in ns).toBe(false);
    }
  });

  test("combinedNamespaceToApiPage projects the namespace store as `translations`", () => {
    const ns = withStore().namespaces.find((n) => n.namespace === "go");
    expect(ns).toBeDefined();
    if (!ns) return;
    expect(combinedNamespaceToApiPage(ns).translations).toBe(translationStore);
  });

  test("combinedNamespaceToApiPage projects `{}` for a namespace carrying no store", () => {
    const ns = withoutStore().namespaces[0];
    expect(ns).toBeDefined();
    if (!ns) return;
    expect(combinedNamespaceToApiPage(ns).translations).toEqual({});
  });

  test("loadCombinedSurface reads the committed store onto the canonical pages", () => {
    const surface = loadCombinedSurface(REAL_TYPES_DIR);
    expect(Object.keys(surface.translationStore ?? {}).length).toBeGreaterThan(0);
    for (const ns of surface.namespaces) {
      expect(Object.keys(combinedNamespaceToApiPage(ns).translations).length).toBeGreaterThan(0);
    }
  });
});

describe("authored overload arms carry their own availability (committed artifacts)", () => {
  const surface = loadCombinedSurface(REAL_TYPES_DIR);
  const signatures = loadSignaturesArtifact(REAL_TYPES_DIR);
  // Every line any identity of `fqn` folds in `version`, read straight from
  // `api-signatures.json` so the spans below are checked against the artifact
  // rather than against the projection that derives them.
  const foldLines = (version: string, namespace: string, fqn: string): Set<string> => {
    const lines = new Set<string>();
    for (const [key, declaration] of Object.entries(signatures.versions[version] ?? {})) {
      const [ns, kind, name] = key.split("\u0000");
      if (ns !== namespace || kind !== "FUNCTION" || name !== fqn) continue;
      for (const line of declaration.split("\n")) lines.add(line);
    }
    return lines;
  };
  // The withheld names `src/*-overloads.d.ts` declares are the ones the
  // signatures artifact folds from the authored store.
  const isAuthored = (entry: CombinedEntry): boolean =>
    entry.identity.kind === "FUNCTION" && OVERLOAD_COVERED_SKIPS.has(entry.identity.name);
  const allEntries = surface.namespaces.flatMap((ns) => ns.entries);
  const authoredEntries = allEntries.filter(isAuthored);

  test("only the authored folds carry arms", () => {
    expect(allEntries.filter((entry) => entry.authoredArms && !isAuthored(entry))).toEqual([]);
  });

  test("each authored arm spans the versions whose fold declares it", () => {
    expect(authoredEntries.length).toBeGreaterThan(0);
    for (const entry of authoredEntries) {
      const { namespace, name } = entry.identity;
      const arms = entry.authoredArms ?? [];
      const folded = surface.versions.map((version) => foldLines(version, namespace, name));
      expect({ name, arms: arms.map((arm) => arm.signature).sort() }).toEqual({
        name,
        arms: [...new Set(folded.flatMap((lines) => [...lines]))].sort(),
      });
      for (const arm of arms) {
        expect({ name, arm: arm.signature, availableIn: arm.availableIn }).toEqual({
          name,
          arm: arm.signature,
          availableIn: surface.versions.filter((_, index) => folded[index]?.has(arm.signature)),
        });
      }
    }
    expect(
      authoredEntries.some((entry) =>
        entry.authoredArms?.some((arm) => arm.availableIn.length < surface.versions.length),
      ),
    ).toBe(true);
  });

  test("gui.set's removal arm spans its store since, and its other arms every version", () => {
    const store = surface.signatureStore?.["gui.set"];
    const gate = store?.since?.findIndex((since) => since !== null) ?? -1;
    const since = store?.since?.[gate] as string;
    const removal = store?.signatures[gate] as string;
    expect(removal).toContain("value: undefined");
    const entries = authoredEntries.filter((entry) => entry.identity.name === "gui.set");
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.authoredArms?.map((arm) => arm.signature)).toEqual(store?.signatures);
      for (const arm of entry.authoredArms ?? []) {
        const expected =
          arm.signature === removal
            ? surface.versions.filter((version) => compareSemverDesc(version, since) <= 0)
            : surface.versions;
        expect({ arm: arm.signature, availableIn: arm.availableIn }).toEqual({
          arm: arm.signature,
          availableIn: expected,
        });
      }
      const label = entry.authoredArms?.find((arm) => arm.signature === removal)?.label;
      expect(label).toEqual({ kind: "since", label: `Since Defold ${since}`, from: since });
    }
  });
});
