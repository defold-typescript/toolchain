import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import {
  EXTENSION_BINDING_VERDICTS_DIR,
  EXTENSION_BINDING_VERDICTS_FILE_NAME,
} from "../packages/cli/scripts/extension-binding-oracle.ts";
import { FLOOR_MANIFEST_FILE } from "../packages/cli/src/library/fidelity-floor.ts";
import { LIBRARY_DATA_DIR } from "../packages/cli/src/library/package-root.ts";
import {
  REGISTRATION_VERDICTS_DIR,
  REGISTRATION_VERDICTS_FILE_NAME,
} from "../packages/cli/src/library/registration-parity.ts";
import type {
  AssetPortalManifest,
  PortalEntry,
} from "../packages/cli/src/library/sync-asset-portal.ts";
import { recipeWithoutOverrides } from "../packages/cli/src/library-data-fixture.ts";
import {
  VERDICTS_DIR,
  VERDICTS_FILE_NAME,
} from "../packages/types/scripts/engine-binding-verdicts.ts";
import {
  PINS_DIR,
  PINS_FILE,
  parseTypecheckPins,
  pinSlots,
} from "../packages/types/scripts/example-pins.ts";
import {
  ANNOTATION_VERDICTS_DIR,
  ANNOTATION_VERDICTS_FILE_NAME,
} from "../packages/types/scripts/lua-annotation-verdicts.ts";
import { REPLACEMENT_PIN_BASELINE_FILE } from "../packages/types/scripts/replacement-pins.ts";
import { readCoverageRegistries } from "./asset-portal-check.ts";
import {
  collectOpenSlots,
  openSlots,
  PARITY_FLOORS_LABEL,
  RATCHET_SOURCES,
} from "./ratchet-backlog.ts";

const REPO_ROOT = join(import.meta.dir, "..");

// The shape the planning pass parses: one open slot per line, nothing else on
// stdout. Per source, because a floor manifest reports a coverage ratio while
// the pin manifest reports a diagnostic count against a zero target — and every
// registered source must declare one, so a new source cannot slip in unchecked.
const LINE_SHAPES: Record<string, RegExp> = {
  "authored-parity-floor": /^[A-Za-z0-9._-]+\.json: \S+ [a-zA-Z]+ [0-9.]+ \(target 1\)$/,
  "fidelity-floor": /^[A-Za-z0-9._-]+\.json: \S+ [a-zA-Z]+ [0-9.]+ \(target 1\)$/,
  "authored-example-typecheck":
    /^[A-Za-z0-9._-]+\.json: \S+:\S+:[0-9a-f]{16} diagnostics [0-9]+ \(target 0\)$/,
  "engine-binding-open":
    /^[A-Za-z0-9._-]+\.json: [^\s:]+:[^\s:]+:[a-z-]+(:\S+)? open \(extracted [^()]*, declared [^()]*\)$/,
  "extension-binding-open":
    /^extension-binding-verdicts\.json: github\.com\/defold\/[^\s:@]+@[^\s:]+:[^\s:]+:[a-z-]+(:\S+)? open \(extracted [^()]*, declared [^()]*\)$/,
  "lua-annotation-open":
    /^[A-Za-z0-9._-]+\.json: (runtime|editor):[^\s:]+:[a-z-]+(:\S+)? open \(annotated [^()]*, declared [^()]*\)$/,
  "asset-portal-candidates":
    /^[A-Za-z0-9._-]+\.json: (script-api|native-untyped|pure-lua-annotated|pure-lua):[^\s:]+:https?:\/\/\S+$/,
  "replacement-pin-baseline": /^replacement-pin-baseline\.json: [A-Z_]+:\S+$/,
  "registration-parity-open":
    /^registration-parity-verdicts\.json: [^\s:]+:(unregistered|undocumented|conditional):\S+ open \(files [^()]+\)$/,
};

// Where the replacement-pin gate reads the baseline, relative to the repo root,
// so the ratchet source and the gate cannot read different files.
const BASELINE_PATH = relative(REPO_ROOT, REPLACEMENT_PIN_BASELINE_FILE);

// Taken from package-root, the one module that names where the library data lives,
// so a library data change runs this suite.
const COMMITTED_DATA = LIBRARY_DATA_DIR;

// The registries the portal probe joins its manifest against, copied from the
// committed data folder so a temp one resolves the same pins the repo does. The
// served lanes' targets sit in its library folders; the markdown and openapi lanes
// are the CLI's lane evaluations.
const COVERAGE_REGISTRY_FILES = ["defold-extensions.json"];
const LIBRARY_DATA_FILES = ["library.json", "reviewed.json", "recipe.json"];

const PORTAL_SYNCED_AT = "2026-10-21T00:00:00.000Z";

function portalEntry(id: string, repo: string): PortalEntry {
  return {
    id,
    name: id,
    description: "",
    tags: [],
    portalLibrary: true,
    repo,
    archived: false,
    fork: false,
    pushedAt: "2026-10-20T00:00:00Z",
    stars: 1,
    ref: "1.0.0",
    refKind: "release",
    includeDirs: ["lib"],
    scriptApi: 0,
    extManifest: 0,
    lua: 1,
    luaSampled: 1,
    luaAnnotated: 0,
    kind: "pure-lua",
  };
}

function portalManifest(entries: PortalEntry[]): AssetPortalManifest {
  return {
    source: {
      repo: "https://github.com/defold/asset-portal",
      commit: "a".repeat(40),
      syncedAt: PORTAL_SYNCED_AT,
    },
    entries,
  };
}

/** The data folder `tempRoot` writes beside the repo-relative manifests. */
function dataOf(root: string): string {
  return join(root, "data");
}

// `fidelity` holds token floors by report, `fidelity/<namespace>.json`: each is the
// floor of a LuaLS module of library `a`. `parity` holds the floors of one fork,
// `b`, in a library folder of its own. The committed libraries are copied without
// theirs, so only the case's floors are open.
function tempRoot(
  fidelity: Record<string, unknown>,
  parity: unknown,
  pins: unknown = {},
  bindingVerdicts: unknown = {},
  annotationVerdicts: unknown = {},
  portal: unknown = portalManifest([]),
  aliases: Record<string, string> = {},
  verdicts: Record<string, string> = {},
  replacementBaseline: unknown = [],
  registrationVerdicts: unknown = {},
  extensionBindingVerdicts: unknown = {},
): string {
  const root = mkdtempSync(join(tmpdir(), "ratchet-backlog-"));
  const data = dataOf(root);
  mkdirSync(data, { recursive: true });
  for (const file of COVERAGE_REGISTRY_FILES) {
    copyFileSync(join(COMMITTED_DATA, file), join(data, file));
  }
  const committedData = COMMITTED_DATA;
  const below = (dir: string) =>
    readdirSync(join(committedData, dir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => (dir === "" ? entry.name : `${dir}/${entry.name}`));
  const folders = below("").flatMap(below).flatMap(below);
  for (const folder of folders) {
    for (const file of LIBRARY_DATA_FILES) {
      if (!existsSync(join(committedData, folder, file))) continue;
      mkdirSync(join(data, folder), { recursive: true });
      if (file === "library.json") {
        const { floors: _floors, ...library } = JSON.parse(
          readFileSync(join(committedData, folder, file), "utf8"),
        );
        writeFileSync(join(data, folder, file), JSON.stringify(library));
      } else if (file === "recipe.json") {
        writeFileSync(
          join(data, folder, file),
          JSON.stringify(recipeWithoutOverrides(join(committedData, folder, file))),
        );
      } else {
        copyFileSync(join(committedData, folder, file), join(data, folder, file));
      }
    }
  }
  writeFileSync(join(data, "asset-portal.json"), `${JSON.stringify(portal, null, 2)}\n`);
  writeFileSync(
    join(data, "asset-portal-aliases.json"),
    `${JSON.stringify({ aliases }, null, 2)}\n`,
  );
  writeFileSync(
    join(data, "asset-portal-verdicts.json"),
    `${JSON.stringify({ verdicts }, null, 2)}\n`,
  );
  const tokenModules = Object.keys(fidelity).map((report) =>
    report.replace(/^fidelity\/(.+)\.json$/, "$1"),
  );
  mkdirSync(join(data, "github.com/owner/a"), { recursive: true });
  writeFileSync(join(data, "github.com/owner/a", "reviewed.json"), JSON.stringify({ ref: "v1" }));
  writeFileSync(
    join(data, "github.com/owner/a", "recipe.json"),
    JSON.stringify({
      luals: tokenModules.map((namespace) => ({
        sourceGlobs: [`${namespace}/**/*.lua`],
        moduleId: namespace,
        namespace,
      })),
    }),
  );
  writeFileSync(
    join(data, "github.com/owner/a", "library.json"),
    JSON.stringify({
      repo: "https://github.com/owner/a",
      floors: Object.fromEntries(
        Object.values(fidelity).map((floor, index) => [tokenModules[index], floor]),
      ),
    }),
  );
  mkdirSync(join(data, "github.com/owner/b"), { recursive: true });
  writeFileSync(join(data, "github.com/owner/b", "reviewed.json"), JSON.stringify({ ref: "v1" }));
  writeFileSync(
    join(data, "github.com/owner/b", "library.json"),
    JSON.stringify({
      repo: "https://github.com/owner/b",
      forks: [
        {
          authored: "fork/b.d.ts",
          moduleId: "b",
          namespace: "b",
          apiDoc: "api-doc/b.json",
          upstreamLua: ["source/upstream/b.lua"],
        },
      ],
      floors: parity,
    }),
  );
  const pinsDir = join(root, PINS_DIR);
  mkdirSync(pinsDir, { recursive: true });
  writeFileSync(join(pinsDir, PINS_FILE), `${JSON.stringify(pins, null, 2)}\n`);
  const verdictsDir = join(root, VERDICTS_DIR);
  mkdirSync(verdictsDir, { recursive: true });
  writeFileSync(
    join(verdictsDir, VERDICTS_FILE_NAME),
    `${JSON.stringify(bindingVerdicts, null, 2)}\n`,
  );
  const annotationDir = join(root, ANNOTATION_VERDICTS_DIR);
  mkdirSync(annotationDir, { recursive: true });
  writeFileSync(
    join(annotationDir, ANNOTATION_VERDICTS_FILE_NAME),
    `${JSON.stringify(annotationVerdicts, null, 2)}\n`,
  );
  mkdirSync(join(root, dirname(BASELINE_PATH)), { recursive: true });
  writeFileSync(join(root, BASELINE_PATH), `${JSON.stringify(replacementBaseline, null, 2)}\n`);
  const registrationDir = join(root, REGISTRATION_VERDICTS_DIR);
  mkdirSync(registrationDir, { recursive: true });
  writeFileSync(
    join(registrationDir, REGISTRATION_VERDICTS_FILE_NAME),
    `${JSON.stringify(registrationVerdicts, null, 2)}\n`,
  );
  const extensionDir = join(root, EXTENSION_BINDING_VERDICTS_DIR);
  mkdirSync(extensionDir, { recursive: true });
  writeFileSync(
    join(extensionDir, EXTENSION_BINDING_VERDICTS_FILE_NAME),
    `${JSON.stringify(extensionBindingVerdicts, null, 2)}\n`,
  );
  return root;
}

describe("openSlots — below-target classification", () => {
  test("a flat manifest reports only the below-target key, with its axis, value and target", () => {
    expect(openSlots("m.json", { "a.json": 1, "b.json": 0.5 })).toEqual([
      "m.json: b.json coverage 0.5 (target 1)",
    ]);
  });

  test("a flat manifest at target reports nothing", () => {
    expect(openSlots("m.json", { "a.json": 1, "b.json": 1 })).toEqual([]);
  });

  test("an axis manifest reports only the below-target axis", () => {
    expect(openSlots("m.json", { "k.json": { callable: 1, field: 0 } })).toEqual([
      "m.json: k.json field 0 (target 1)",
    ]);
  });

  test("both axes below target report in key-then-declaration order", () => {
    expect(openSlots("m.json", { "k.json": { callable: 0.5, field: 0.25 } })).toEqual([
      "m.json: k.json callable 0.5 (target 1)",
      "m.json: k.json field 0.25 (target 1)",
    ]);
  });

  test("an axis beyond callable/field is reported — the walk is over the entry's own keys", () => {
    expect(openSlots("m.json", { "k.json": { callable: 1, field: 1, doc: 0.5 } })).toEqual([
      "m.json: k.json doc 0.5 (target 1)",
    ]);
  });

  test("a value exactly at target is never reported", () => {
    expect(openSlots("m.json", { "flat.json": 1, "axis.json": { callable: 1, field: 1 } })).toEqual(
      [],
    );
  });
});

describe("collectOpenSlots — both floor sources through the production readers", () => {
  test("a below-target slot in each manifest is reported, each line naming its manifest", () => {
    const root = tempRoot({ "fidelity/a.json": 0.75 }, { b: { callable: 1, field: 0.5 } });
    try {
      expect(collectOpenSlots(root, dataOf(root))).toEqual([
        `${PARITY_FLOORS_LABEL}: fidelity/authored/b.json field 0.5 (target 1)`,
        `${FLOOR_MANIFEST_FILE}: fidelity/a.json coverage 0.75 (target 1)`,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("manifests entirely at target yield no lines", () => {
    const root = tempRoot({ "fidelity/a.json": 1 }, { b: { callable: 1, field: 1 } });
    try {
      expect(collectOpenSlots(root, dataOf(root))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a malformed manifest propagates the parser's error instead of reading as satisfied", () => {
    const root = tempRoot({ "fidelity/a.json": 1 }, { b: { callable: 1 } });
    try {
      expect(() => collectOpenSlots(root, dataOf(root))).toThrow(/missing its "field" axis/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the pin manifest joins the same walk, through its own collector", () => {
    const root = tempRoot(
      { "fidelity/a.json": 1 },
      { b: { callable: 1, field: 1 } },
      {
        "defold-1.13.1:go.get:0123456789abcdef": [{ code: 2304, text: "x" }],
      },
    );
    try {
      expect(collectOpenSlots(root, dataOf(root))).toEqual([
        `${PINS_FILE}: defold-1.13.1:go.get:0123456789abcdef diagnostics 1 (target 0)`,
      ]);
      expect(collectOpenSlots(root, dataOf(root), "authored-example-typecheck")).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a single source id restricts the walk to that manifest", () => {
    const root = tempRoot({ "fidelity/a.json": 0.75 }, { b: { callable: 1, field: 0.5 } });
    try {
      expect(collectOpenSlots(root, dataOf(root), "fidelity-floor")).toEqual([
        `${FLOOR_MANIFEST_FILE}: fidelity/a.json coverage 0.75 (target 1)`,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("replacement-pin-baseline — unpinned corrections as backlog", () => {
  const withBaseline = (baseline: unknown) =>
    tempRoot(
      { "fidelity/a.json": 1 },
      { b: { callable: 1, field: 1 } },
      {},
      {},
      {},
      portalManifest([]),
      {},
      {},
      baseline,
    );

  test("one line per baseline entry, naming the baseline file", () => {
    const root = withBaseline([
      "PARAM_TYPE_CORRECTIONS:go.delete:param:id",
      "TABLE_SLOT_CURATIONS:go.animate:param:easing",
    ]);
    try {
      expect(collectOpenSlots(root, dataOf(root), "replacement-pin-baseline")).toEqual([
        "replacement-pin-baseline.json: PARAM_TYPE_CORRECTIONS:go.delete:param:id",
        "replacement-pin-baseline.json: TABLE_SLOT_CURATIONS:go.animate:param:easing",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an empty baseline yields no line", () => {
    const root = withBaseline([]);
    try {
      expect(collectOpenSlots(root, dataOf(root), "replacement-pin-baseline")).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an unsorted baseline throws the parser's error rather than reading as satisfied", () => {
    const root = withBaseline(["TABLE_SLOT_CURATIONS:b", "PARAM_TYPE_CORRECTIONS:a"]);
    try {
      expect(() => collectOpenSlots(root, dataOf(root), "replacement-pin-baseline")).toThrow(
        "PARAM_TYPE_CORRECTIONS:a sorts before TABLE_SLOT_CURATIONS:b",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("engine-binding-open — open verdicts as backlog", () => {
  const atTarget = [{ "fidelity/a.json": 1 }, { b: { callable: 1, field: 1 } }, {}] as const;

  test("one line per open verdict, none for accepted or manual ones", () => {
    const root = tempRoot(...atTarget, {
      "*:gui.animate:too-narrow:4": {
        verdict: "open",
        extracted: "number|vector",
        declared: "number",
      },
      "*:gui.animate:manual:2": {
        verdict: "manual",
        reason: "lua_type switch",
        extracted: "lua_type switch",
        declared: "number",
      },
      "defold-1.9.8:*:missing-binding": {
        verdict: "accepted",
        reason: "not vendored",
        extracted: "not vendored",
        declared: "ref-doc target",
      },
    });
    try {
      expect(collectOpenSlots(root, dataOf(root), "engine-binding-open")).toEqual([
        `${VERDICTS_FILE_NAME}: *:gui.animate:too-narrow:4 open (extracted number|vector, declared number)`,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no open verdict left prints nothing", () => {
    const root = tempRoot(...atTarget, {
      "*:gui.animate:manual:2": {
        verdict: "manual",
        reason: "lua_type switch",
        extracted: "lua_type switch",
        declared: "number",
      },
    });
    try {
      expect(collectOpenSlots(root, dataOf(root))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a verdict with no known verdict throws rather than reading as satisfied", () => {
    const root = tempRoot(...atTarget, { "*:gui.animate:arity": { verdict: "later" } });
    try {
      expect(() => collectOpenSlots(root, dataOf(root), "engine-binding-open")).toThrow(/verdict/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("extension-binding-open — open imgui binding verdicts as backlog", () => {
  const atTarget = [{ "fidelity/a.json": 1 }, { b: { callable: 1, field: 1 } }] as const;
  const withExtension = (verdicts: unknown) =>
    tempRoot(...atTarget, {}, {}, {}, portalManifest([]), {}, {}, [], {}, verdicts);
  const source = "github.com/defold/extension-imgui@3.1.1";

  test("one line per open verdict, none for accepted ones", () => {
    const root = withExtension({
      [`${source}:imgui.begin_window:return-kind:2`]: {
        verdict: "open",
        extracted: "boolean",
        declared: "any",
      },
      [`${source}:imgui.input_int:return-kind:1`]: {
        verdict: "accepted",
        reason: "lua_pushboolean(L, changed); before the if (changed) push",
        extracted: "number",
        declared: "boolean",
      },
    });
    try {
      expect(collectOpenSlots(root, dataOf(root), "extension-binding-open")).toEqual([
        `${EXTENSION_BINDING_VERDICTS_FILE_NAME}: ${source}:imgui.begin_window:return-kind:2 open (extracted boolean, declared any)`,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a verdict without its evidence throws rather than reading as satisfied", () => {
    const root = withExtension({ [`${source}:imgui.button:arity`]: { verdict: "open" } });
    try {
      expect(() => collectOpenSlots(root, dataOf(root), "extension-binding-open")).toThrow(
        /records no extracted or declared/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("registration-parity-open — open registration findings as backlog", () => {
  const atTarget = [{ "fidelity/a.json": 1 }, { b: { callable: 1, field: 1 } }] as const;
  const withRegistration = (verdicts: unknown) =>
    tempRoot(...atTarget, {}, {}, {}, portalManifest([]), {}, {}, [], verdicts);

  test("one line per open verdict, none for accepted ones", () => {
    const root = withRegistration({
      "iap:undocumented:iap.process_pending_transactions": {
        verdict: "open",
        files: ["extension-iap/src/iap_android.cpp", "extension-iap/src/iap_ios.mm"],
      },
      "extension-proto:unregistered:proto.decode_testp3_basic_fromtext": {
        verdict: "open",
        files: [],
      },
      "review:undocumented:review.isSupported": {
        verdict: "accepted",
        reason: "camelCase alias",
        files: ["review/src/review.cpp"],
      },
    });
    try {
      expect(collectOpenSlots(root, dataOf(root), "registration-parity-open")).toEqual([
        `${REGISTRATION_VERDICTS_FILE_NAME}: iap:undocumented:iap.process_pending_transactions open (files extension-iap/src/iap_android.cpp, extension-iap/src/iap_ios.mm)`,
        `${REGISTRATION_VERDICTS_FILE_NAME}: extension-proto:unregistered:proto.decode_testp3_basic_fromtext open (files none)`,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no open verdict left prints nothing", () => {
    const root = withRegistration({
      "review:undocumented:review.isSupported": {
        verdict: "accepted",
        reason: "camelCase alias",
        files: ["review/src/review.cpp"],
      },
    });
    try {
      expect(collectOpenSlots(root, dataOf(root), "registration-parity-open")).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a verdict with no known verdict throws rather than reading as satisfied", () => {
    const root = withRegistration({
      "review:undocumented:review.isSupported": { verdict: "manual", files: [] },
    });
    try {
      expect(() => collectOpenSlots(root, dataOf(root), "registration-parity-open")).toThrow(
        /verdict/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("lua-annotation-open — open annotation mismatches as backlog", () => {
  const atTarget = [{ "fidelity/a.json": 1 }, { b: { callable: 1, field: 1 } }, {}, {}] as const;

  test("one line per open verdict, none for accepted or corrected ones", () => {
    const root = tempRoot(...atTarget, {
      "runtime:gui.animate:too-narrow:4": {
        verdict: "open",
        annotated: "number|vector4",
        declared: "number",
      },
      "runtime:b2d.body.get_user_data:missing-declaration": {
        verdict: "accepted",
        reason: "skipFunctions",
      },
      "runtime:gui.new_texture:required-as-optional:6": {
        verdict: "corrected",
        correction: "OPTIONAL_SLOT_CORRECTIONS:gui.new_texture:param:flip",
      },
    });
    try {
      expect(collectOpenSlots(root, dataOf(root), "lua-annotation-open")).toEqual([
        `${ANNOTATION_VERDICTS_FILE_NAME}: runtime:gui.animate:too-narrow:4 open (annotated number|vector4, declared number)`,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no open verdict left prints nothing", () => {
    const root = tempRoot(...atTarget, {
      "runtime:b2d.body.get_user_data:missing-declaration": {
        verdict: "accepted",
        reason: "skipFunctions",
      },
    });
    try {
      expect(collectOpenSlots(root, dataOf(root), "lua-annotation-open")).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a verdict with no known verdict throws rather than reading as satisfied", () => {
    const root = tempRoot(...atTarget, { "runtime:gui.animate:arity": { verdict: "manual" } });
    try {
      expect(() => collectOpenSlots(root, dataOf(root), "lua-annotation-open")).toThrow(/verdict/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("asset-portal-candidates — untracked portal entries as backlog", () => {
  const atTarget = [
    { "fidelity/a.json": 1 },
    { b: { callable: 1, field: 1 } },
    {},
    {},
    {},
  ] as const;
  const widget = portalEntry("widget", "https://github.com/acme/widget");

  test("an entry no lane pins prints one line naming its kind, id and repo", () => {
    const root = tempRoot(...atTarget, portalManifest([widget]));
    try {
      expect(collectOpenSlots(root, dataOf(root), "asset-portal-candidates")).toEqual([
        "asset-portal.json: pure-lua:widget:https://github.com/acme/widget",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the same entry with a verdict prints nothing", () => {
    const root = tempRoot(
      ...atTarget,
      portalManifest([widget]),
      {},
      {
        widget: "editor script only",
      },
    );
    try {
      expect(collectOpenSlots(root, dataOf(root), "asset-portal-candidates")).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an entry whose repo the copied registries pin prints nothing", () => {
    const pinned = readCoverageRegistries(COMMITTED_DATA).pinned[0];
    if (!pinned) throw new Error("the committed registries pin no repo");
    const root = tempRoot(...atTarget, portalManifest([portalEntry("pinned", pinned.repo)]));
    try {
      expect(collectOpenSlots(root, dataOf(root), "asset-portal-candidates")).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test.each([
    ["no entries array", { source: { syncedAt: PORTAL_SYNCED_AT } }],
    ["no source.syncedAt", { source: {}, entries: [] }],
  ])(
    "a manifest with %s throws naming the file rather than reading as drained",
    (_label, portal) => {
      const root = tempRoot(...atTarget, portal);
      try {
        expect(() => collectOpenSlots(root, dataOf(root), "asset-portal-candidates")).toThrow(
          "asset-portal.json: expected an asset-portal manifest",
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});

describe("pinSlots — the pin manifest's own collector", () => {
  test("one line per pinned pair, naming its identity and diagnostic count", () => {
    expect(
      pinSlots("typecheck-pins.json", {
        "defold-1.13.1:go.get:0123456789abcdef": [{ code: 2304, text: "x" }],
        "defold-1.13.1/kinds/script:msg.post:fedcba9876543210": [
          { code: 2345, text: "y" },
          { code: 2339, text: "z" },
        ],
      }),
    ).toEqual([
      "typecheck-pins.json: defold-1.13.1:go.get:0123456789abcdef diagnostics 1 (target 0)",
      "typecheck-pins.json: defold-1.13.1/kinds/script:msg.post:fedcba9876543210 diagnostics 2 (target 0)",
    ]);
  });

  test("an emptied pin file yields no lines — the backlog is drained, not missing", () => {
    expect(pinSlots("typecheck-pins.json", {})).toEqual([]);
  });

  test("`openSlots` alone would print nothing, which is why the hook exists", () => {
    expect(openSlots("typecheck-pins.json", { "a:b:c": [{ code: 1, text: "x" }] })).toEqual([]);
  });

  test("a malformed pin entry throws rather than reading as satisfied backlog", () => {
    expect(() => parseTypecheckPins({ "a:b:c": [] }, "typecheck-pins.json")).toThrow(
      /non-empty array/,
    );
    expect(() => parseTypecheckPins({ "a:b:c": [{ code: 1 }] }, "typecheck-pins.json")).toThrow(
      /not \{code, text\}/,
    );
    expect(() => parseTypecheckPins([], "typecheck-pins.json")).toThrow(/expected an object/);
  });
});

describe("CLI contract — what the planning pass consumes", () => {
  test("every registered source declares the line shape its output must conform to", () => {
    expect(RATCHET_SOURCES.map((source) => source.id).sort()).toEqual(
      Object.keys(LINE_SHAPES).sort(),
    );
  });

  for (const source of RATCHET_SOURCES) {
    test(`\`${source.id}\` exits 0 and prints only conforming lines`, () => {
      const proc = Bun.spawnSync(
        ["bun", "scripts/ratchet-backlog.ts", source.id, "--data", dirname(LIBRARY_DATA_DIR)],
        { cwd: REPO_ROOT },
      );
      expect(proc.exitCode).toBe(0);
      const lines = proc.stdout.toString().split("\n").filter(Boolean);
      const shape = LINE_SHAPES[source.id];
      if (!shape) throw new Error(`no line shape declared for source "${source.id}"`);
      for (const line of lines) expect(line).toMatch(shape);
    });
  }

  test("a library data source without --data exits non-zero naming the flag", () => {
    const proc = Bun.spawnSync(["bun", "scripts/ratchet-backlog.ts", "fidelity-floor"], {
      cwd: REPO_ROOT,
    });
    expect(proc.exitCode).not.toBe(0);
    expect(proc.stdout.toString()).toBe("");
    expect(proc.stderr.toString()).toContain("scripts/ratchet-backlog.ts --data <dir>");
  });

  test("a source outside the library data needs no --data", () => {
    const proc = Bun.spawnSync(["bun", "scripts/ratchet-backlog.ts", "engine-binding-open"], {
      cwd: REPO_ROOT,
    });
    expect(proc.exitCode).toBe(0);
  });

  test("an unknown source id exits non-zero with empty stdout", () => {
    const proc = Bun.spawnSync(["bun", "scripts/ratchet-backlog.ts", "no-such-source"], {
      cwd: REPO_ROOT,
    });
    expect(proc.exitCode).not.toBe(0);
    expect(proc.stdout.toString()).toBe("");
    expect(proc.stderr.toString()).not.toBe("");
  });

  test("a missing source id exits non-zero with empty stdout", () => {
    const proc = Bun.spawnSync(["bun", "scripts/ratchet-backlog.ts"], { cwd: REPO_ROOT });
    expect(proc.exitCode).not.toBe(0);
    expect(proc.stdout.toString()).toBe("");
    expect(proc.stderr.toString()).not.toBe("");
  });
});
