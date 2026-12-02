import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LIBRARY_DATA_DIR } from "../packages/cli/src/library/package-root.ts";
import type {
  AssetPortalManifest,
  PortalEntry,
  PortalRepo,
} from "../packages/cli/src/library/sync-asset-portal.ts";
import {
  type DefoldExtensionsManifest,
  isSafePageKey,
} from "../packages/cli/src/library/sync-defold-extensions.ts";
import { recipeWithoutOverrides } from "../packages/cli/src/library-data-fixture.ts";
import {
  type AssetPortalScriptApiManifest,
  EXAMPLE_DROPS,
  type ExampleDrop,
  exampleCodeBlocks,
  type ScriptApiSource,
  syncAssetPortalScriptApi,
} from "./sync-asset-portal-script-api.ts";

const REAL_DATA_DIR = LIBRARY_DATA_DIR;
const SYNCED_AT = "2026-10-21T00:00:00.000Z";

const ASTAR_SCRIPT_API = `- name: astar
  type: table
  desc: A* pathfinding.
  members:
  - name: ASTAR_NORTH
    type: number
    desc: The north direction.
  - name: solve
    type: function
    desc: Solve a path.
    parameters:
    - name: callback
      type: function
      parameters:
      - name: result
        type: table
        fields:
        - name: cost
          type: number
`;

// A JSON string is a YAML double-quoted scalar, so a namespace holding `/`, `\`,
// a newline or a control character reaches the converter unchanged.
function scriptApiDeclaring(namespace: string): string {
  return `- name: ${JSON.stringify(namespace)}\n  type: table\n  desc: A declared table.\n  members:\n  - name: run\n    type: function\n`;
}

function scriptApiEntry(overrides: Partial<PortalEntry> & { id: string }): PortalEntry {
  return {
    name: overrides.id,
    description: `The ${overrides.id} portal description.`,
    tags: [],
    portalLibrary: true,
    repo: `https://github.com/acme/${overrides.id}`,
    archived: false,
    fork: false,
    pushedAt: "2026-10-01T00:00:00Z",
    stars: 1,
    ref: "1.0.0",
    refKind: "release",
    includeDirs: [overrides.id],
    scriptApi: 1,
    extManifest: 1,
    lua: 0,
    luaSampled: 0,
    luaAnnotated: 0,
    kind: "script-api",
    ...overrides,
  };
}

const DEFOLD_PAD_REPO = "https://github.com/defold/extension-pad";

/**
 * A data folder with the real lane registries except a one-library Defold manifest
 * (page `pad`), one native target (`share`) and one vendored library (`monarch`).
 * The engine namespaces, `gui` among them, come from the types package. It sits in
 * a temp directory of its own, which the no-write checks snapshot.
 */
function dataFolder(entries: PortalEntry[], verdicts: Record<string, string> = {}): string {
  const data = join(mkdtempSync(join(tmpdir(), "portal-script-api-")), "data");
  mkdirSync(data);
  for (const entry of readdirSync(REAL_DATA_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      if (entry.name.endsWith(".json") && entry.name !== "asset-portal-script-api.json") {
        copyFileSync(join(REAL_DATA_DIR, entry.name), join(data, entry.name));
      }
      continue;
    }
    const folders = readdirSync(join(REAL_DATA_DIR, entry.name)).flatMap((owner) =>
      existsSync(join(REAL_DATA_DIR, entry.name, owner, "library.json"))
        ? []
        : readdirSync(join(REAL_DATA_DIR, entry.name, owner)).map(
            (repo) => `${entry.name}/${owner}/${repo}`,
          ),
    );
    for (const folder of folders) {
      if (!existsSync(join(REAL_DATA_DIR, folder, "library.json"))) continue;
      const library = JSON.parse(
        readFileSync(join(REAL_DATA_DIR, folder, "library.json"), "utf8"),
      ) as Record<string, unknown>;
      if (library.native !== undefined) continue;
      mkdirSync(join(data, folder), { recursive: true });
      for (const file of ["library.json", "reviewed.json"]) {
        const from = join(REAL_DATA_DIR, folder, file);
        if (existsSync(from)) copyFileSync(from, join(data, folder, file));
      }
      const recipe = join(REAL_DATA_DIR, folder, "recipe.json");
      if (existsSync(recipe)) {
        writeFileSync(
          join(data, folder, "recipe.json"),
          JSON.stringify(recipeWithoutOverrides(recipe)),
        );
      }
    }
  }
  const defcon = JSON.parse(
    readFileSync(join(data, "github.com/britzl/defcon", "library.json"), "utf8"),
  ) as {
    forks: Record<string, unknown>[];
  };
  defcon.forks.push({
    ...defcon.forks[0],
    moduleId: "monarch.vendored",
    namespace: "monarch",
    apiDoc: "api-doc/monarch.json",
  });
  writeFileSync(join(data, "github.com/britzl/defcon", "library.json"), JSON.stringify(defcon));
  writeFileSync(
    join(data, "defold-extensions.json"),
    JSON.stringify({
      libraries: [
        {
          repo: DEFOLD_PAD_REPO,
          ref: "1.0.0",
          refKind: "release",
          license: "MIT",
          description: "",
          docs: [{ path: "pad/api/pad.script_api", namespace: "pad", page: "pad" }],
        },
      ],
    }),
  );
  mkdirSync(join(data, "github.com/acme/native-share"), { recursive: true });
  writeFileSync(
    join(data, "github.com/acme/native-share", "library.json"),
    JSON.stringify({
      repo: "https://github.com/acme/native-share",
      native: { namespace: "share" },
    }),
  );
  writeFileSync(
    join(data, "github.com/acme/native-share", "reviewed.json"),
    JSON.stringify({ ref: "1" }),
  );
  writeFileSync(join(data, "asset-portal-aliases.json"), JSON.stringify({ aliases: {} }));
  writeFileSync(join(data, "asset-portal-verdicts.json"), JSON.stringify({ verdicts }));
  const manifest: AssetPortalManifest = {
    source: {
      repo: "https://github.com/defold/asset-portal",
      commit: "a".repeat(40),
      syncedAt: SYNCED_AT,
    },
    entries,
  };
  writeFileSync(join(data, "asset-portal.json"), JSON.stringify(manifest));
  return data;
}

/** `dataFolder` plus an empty committed manifest and one prior api-doc, `kept.json`. */
function seededDataFolder(entries: PortalEntry[]): string {
  const root = dataFolder(entries);
  writeFileSync(
    join(root, "asset-portal-script-api.json"),
    `${JSON.stringify({ libraries: [] }, null, 2)}\n`,
  );
  const apiDoc = join(root, "asset-portal-script-api", "api-doc");
  mkdirSync(apiDoc, { recursive: true });
  writeFileSync(join(apiDoc, "kept.json"), "{}");
  return root;
}

/** A library folder in `root` pinning `repo` at `1.0.0`, with `library.json` fields and an optional recipe. */
function libraryFolder(
  root: string,
  repo: string,
  fields: Record<string, unknown>,
  recipe?: Record<string, unknown>,
): void {
  const folder = join(root, ...repo.toLowerCase().split("/").slice(-3));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "library.json"), JSON.stringify({ repo, license: "MIT", ...fields }));
  writeFileSync(join(folder, "reviewed.json"), JSON.stringify({ ref: "1.0.0" }));
  if (recipe !== undefined) writeFileSync(join(folder, "recipe.json"), JSON.stringify(recipe));
}

function repoMeta(fullName: string): PortalRepo {
  return {
    full_name: fullName,
    archived: false,
    fork: false,
    pushed_at: "2026-10-01T00:00:00Z",
    stargazers_count: 1,
    default_branch: "main",
    license: { spdx_id: "MIT" },
  };
}

/** Every repo is live under its own name; `trees` keys `owner/repo@ref`, `files` keys raw URLs. */
function fakeSource(
  trees: Record<string, string[]>,
  files: Record<string, string>,
): ScriptApiSource & { fetched: string[] } {
  const fetched: string[] = [];
  return {
    fetched,
    repo: async (ownerRepo) => repoMeta(ownerRepo),
    tree: async (fullName, ref) => {
      const tree = trees[`${fullName}@${ref}`];
      if (!tree) throw new Error(`no tree for ${fullName}@${ref}`);
      return tree;
    },
    fetchText: async (url) => {
      fetched.push(url);
      const text = files[url];
      if (text === undefined) throw new Error(`fetch failed: ${url} -> 404`);
      return text;
    },
  };
}

function raw(ownerRepo: string, ref: string, path: string): string {
  return `https://raw.githubusercontent.com/${ownerRepo}/${ref}/${path}`;
}

/** One candidate per namespace, each in its own `acme/<repo>` shipping `<repo>/api.script_api`. */
function declaring(docs: { repo: string; namespace: string }[]): {
  entries: PortalEntry[];
  source: ScriptApiSource;
} {
  const trees: Record<string, string[]> = {};
  const files: Record<string, string> = {};
  const entries = docs.map(({ repo, namespace }) => {
    const ownerRepo = repo.includes("/") ? repo : `acme/${repo}`;
    const name = ownerRepo.split("/")[1] ?? repo;
    const id = ownerRepo.replace("/", "-");
    trees[`${ownerRepo}@1.0.0`] = [`${name}/api.script_api`];
    files[raw(ownerRepo, "1.0.0", `${name}/api.script_api`)] = scriptApiDeclaring(namespace);
    return scriptApiEntry({ id, repo: `https://github.com/${ownerRepo}`, includeDirs: [name] });
  });
  return { entries, source: fakeSource(trees, files) };
}

function pagesOf(manifest: AssetPortalScriptApiManifest): Record<string, string> {
  return Object.fromEntries(
    manifest.libraries.flatMap((library) =>
      library.docs.map((doc) => [`${library.repo}#${doc.namespace}`, doc.page]),
    ),
  );
}

/** Every file under `dir`, keyed by its path relative to `dir`. */
function snapshot(dir: string): Record<string, Buffer> {
  const files: Record<string, Buffer> = {};
  for (const path of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    if (statSync(join(dir, path)).isFile()) files[path] = readFileSync(join(dir, path));
  }
  return files;
}

describe("syncAssetPortalScriptApi — selection and pin", () => {
  const astar = scriptApiEntry({
    id: "astar",
    repo: "https://github.com/acme/defold-astar",
    ref: "v1.2.3",
    refKind: "tag",
    includeDirs: ["astar"],
  });
  const astarSource = () =>
    fakeSource(
      {
        "acme/defold-astar@v1.2.3": [
          "game.project",
          "astar/api/astar.script_api",
          "example/demo.script_api",
        ],
      },
      { [raw("acme/defold-astar", "v1.2.3", "astar/api/astar.script_api")]: ASTAR_SCRIPT_API },
    );

  test("a script-api candidate yields one library at its manifest pin, paging only include_dirs docs", async () => {
    const root = dataFolder([astar]);
    const source = astarSource();
    const manifest = await syncAssetPortalScriptApi(root, source);
    expect(manifest.libraries).toEqual([
      {
        id: "astar",
        repo: "https://github.com/acme/defold-astar",
        ref: "v1.2.3",
        refKind: "tag",
        license: "MIT",
        description: "The astar portal description.",
        docs: [{ path: "astar/api/astar.script_api", namespace: "astar", page: "astar" }],
      },
    ]);
    expect(source.fetched).toEqual([
      raw("acme/defold-astar", "v1.2.3", "astar/api/astar.script_api"),
    ]);
    expect(JSON.parse(readFileSync(join(root, "asset-portal-script-api.json"), "utf8"))).toEqual(
      manifest,
    );
  });

  test("a candidate whose portal entry carries refDate copies it directly after refKind", async () => {
    const root = dataFolder([{ ...astar, refDate: "2024-03-01T00:00:00Z" }]);
    const [library] = (await syncAssetPortalScriptApi(root, astarSource())).libraries;
    expect(library?.refDate).toBe("2024-03-01T00:00:00Z");
    const keys = Object.keys(library ?? {});
    expect(keys.indexOf("refDate")).toBe(keys.indexOf("refKind") + 1);
    const written = JSON.parse(readFileSync(join(root, "asset-portal-script-api.json"), "utf8"));
    expect(written.libraries[0].refDate).toBe("2024-03-01T00:00:00Z");
  });

  test("the written api-doc is the complete conversion, constants and nested callback fields included", async () => {
    const root = dataFolder([astar]);
    await syncAssetPortalScriptApi(root, astarSource());
    const doc = JSON.parse(
      readFileSync(join(root, "asset-portal-script-api", "api-doc", "astar.json"), "utf8"),
    ) as {
      info: { namespace: string };
      elements: { type: string; name: string; parameters?: { fields?: unknown[] }[] }[];
    };
    expect(doc.info.namespace).toBe("astar");
    expect(doc.elements.find((e) => e.name === "astar.ASTAR_NORTH")?.type).toBe("CONSTANT");
    const callback = doc.elements.find((e) => e.name === "astar.solve")?.parameters?.[0];
    expect(callback?.fields).toEqual([
      {
        name: "result",
        doc: "",
        types: ["table"],
        fields: [{ name: "cost", doc: "", types: ["number"] }],
      },
    ]);
  });

  test("an entry a lane pins, a declined entry and a pure-lua candidate yield no library", async () => {
    const root = dataFolder(
      [
        astar,
        scriptApiEntry({ id: "pad", repo: DEFOLD_PAD_REPO }),
        scriptApiEntry({ id: "share", repo: "https://github.com/acme/native-share" }),
        scriptApiEntry({ id: "editor-only" }),
        scriptApiEntry({ id: "plain-lua", kind: "pure-lua", scriptApi: 0 }),
      ],
      { "editor-only": "editor script only" },
    );
    const manifest = await syncAssetPortalScriptApi(root, astarSource());
    expect(manifest.libraries.map((library) => library.id)).toEqual(["astar"]);
  });

  const folderRepo = "https://github.com/acme/defold-x";
  const folderEntry = scriptApiEntry({ id: "defold-x", repo: folderRepo, includeDirs: ["x"] });
  const folderSource = (scriptApi: string) =>
    fakeSource(
      { "acme/defold-x@1.0.0": ["x/api/x.script_api"] },
      { [raw("acme/defold-x", "1.0.0", "x/api/x.script_api")]: scriptApi },
    );

  test("a doc a library folder does not publish is paged though an authored fork pins its repo", async () => {
    const root = dataFolder([folderEntry]);
    libraryFolder(root, folderRepo, {
      forks: [
        {
          authored: "fork/x.mod.d.ts",
          moduleId: "x.mod",
          namespace: "x.mod",
          apiDoc: "api-doc/x.mod.json",
          upstreamLua: ["source/upstream/x/mod.lua"],
        },
      ],
    });
    const source = folderSource(scriptApiDeclaring("xnative") + scriptApiDeclaring("x.mod"));
    const manifest = await syncAssetPortalScriptApi(root, source);
    expect(manifest.libraries).toEqual([
      {
        id: "defold-x",
        repo: folderRepo,
        ref: "1.0.0",
        refKind: "release",
        license: "MIT",
        description: "The defold-x portal description.",
        docs: [{ path: "x/api/x.script_api", namespace: "xnative", page: "xnative" }],
      },
    ]);
    expect(readdirSync(join(root, "asset-portal-script-api", "api-doc"))).toEqual(["xnative.json"]);
  });

  test("a repo whose library folder publishes every doc's namespace yields no library and does not throw", async () => {
    const root = dataFolder([folderEntry]);
    libraryFolder(
      root,
      folderRepo,
      {},
      {
        scriptApi: [
          {
            scriptApi: "x/api/x.script_api",
            moduleId: "x.native",
            namespace: "xnative",
            apiDoc: "api-doc/xnative.json",
          },
        ],
      },
    );
    const manifest = await syncAssetPortalScriptApi(
      root,
      folderSource(scriptApiDeclaring("xnative")),
    );
    expect(manifest.libraries).toEqual([]);
    expect(readdirSync(join(root, "asset-portal-script-api", "api-doc"))).toEqual([]);
  });

  test("a re-sync over its own output pages the same library again", async () => {
    const root = dataFolder([astar]);
    const first = await syncAssetPortalScriptApi(root, astarSource());
    const second = await syncAssetPortalScriptApi(root, astarSource());
    expect(second).toEqual(first);
    expect(second.libraries.map((library) => library.id)).toEqual(["astar"]);
    expect(existsSync(join(root, "asset-portal-script-api", "api-doc", "astar.json"))).toBe(true);
  });

  test("a stale api-doc from an earlier sync is removed", async () => {
    const root = dataFolder([astar]);
    const apiDoc = join(root, "asset-portal-script-api", "api-doc");
    mkdirSync(apiDoc, { recursive: true });
    writeFileSync(join(apiDoc, "gone.json"), "{}");
    await syncAssetPortalScriptApi(root, astarSource());
    expect(readdirSync(apiDoc)).toEqual(["astar.json"]);
  });

  test("a candidate whose include_dirs hold no .script_api at its pin throws naming the repo and pin", async () => {
    const root = dataFolder([astar]);
    const source = fakeSource({ "acme/defold-astar@v1.2.3": ["example/demo.script_api"] }, {});
    await expect(syncAssetPortalScriptApi(root, source)).rejects.toThrow(
      "https://github.com/acme/defold-astar@v1.2.3",
    );
  });

  test("a .script_api the converter rejects throws naming its raw URL", async () => {
    const root = dataFolder([astar]);
    const url = raw("acme/defold-astar", "v1.2.3", "astar/api/astar.script_api");
    const source = fakeSource(
      { "acme/defold-astar@v1.2.3": ["astar/api/astar.script_api"] },
      { [url]: "- name: astar\n  type: table\n  members: [\n" },
    );
    await expect(syncAssetPortalScriptApi(root, source)).rejects.toThrow(url);
  });
});

describe("syncAssetPortalScriptApi — example drops", () => {
  const CODEC_SCRIPT_API = `- name: codec
  type: table
  desc: A codec.
  members:
  - name: decode
    type: function
    desc: Decode a string.
    examples:
    - desc: |-
        \`\`\`lua
        local value = codec.decode(data)
        \`\`\`
    - desc: |-
        \`\`\`lua
        if count < 1 then return end
        local value = codec.decode(bytes)
        \`\`\`
`;
  const codec = scriptApiEntry({ id: "codec", repo: "https://github.com/acme/codec" });
  const codecSource = () =>
    fakeSource(
      { "acme/codec@1.0.0": ["codec/api/codec.script_api"] },
      { [raw("acme/codec", "1.0.0", "codec/api/codec.script_api")]: CODEC_SCRIPT_API },
    );
  const broken: ExampleDrop = {
    id: "codec",
    element: "codec.decode",
    code: "if count < 1 then return end\nlocal value = codec.decode(bytes)",
    reason: "reads an undefined `bytes`",
  };

  function decodeExamples(root: string): string | undefined {
    const doc = JSON.parse(
      readFileSync(join(root, "asset-portal-script-api", "api-doc", "codec.json"), "utf8"),
    ) as { elements: { name: string; examples?: string }[] };
    return doc.elements.find((element) => element.name === "codec.decode")?.examples;
  }

  test("a drop removes the one example block it matches and keeps the rest", async () => {
    const root = dataFolder([codec]);
    await syncAssetPortalScriptApi(root, codecSource(), [broken]);
    expect(decodeExamples(root)).toBe(
      '<div class="codehilite"><pre><code class="language-lua">local value = codec.decode(data)</code></pre></div>',
    );
  });

  test("dropping every example leaves the element with none", async () => {
    const root = dataFolder([codec]);
    const first: ExampleDrop = { ...broken, code: "local value = codec.decode(data)" };
    await syncAssetPortalScriptApi(root, codecSource(), [first, broken]);
    expect(decodeExamples(root)).toBeUndefined();
  });

  test("a drop whose example is no longer on the page throws before anything is written", async () => {
    const root = seededDataFolder([codec]);
    const before = snapshot(root);
    const fixed: ExampleDrop = { ...broken, code: "local value = codec.decode(nil)" };
    await expect(syncAssetPortalScriptApi(root, codecSource(), [fixed])).rejects.toThrow(
      "codec: no codec.decode example matches its drop; upstream changed it, so delete the drop",
    );
    expect(snapshot(root)).toEqual(before);
  });

  test("a drop for an entry that is not paged changes nothing", async () => {
    const root = dataFolder([codec]);
    await syncAssetPortalScriptApi(root, codecSource(), [{ ...broken, id: "elsewhere" }]);
    expect(decodeExamples(root)).toContain("codec.decode(bytes)");
  });

  test("every committed drop names a paged library whose committed page no longer carries the example", () => {
    const manifest = JSON.parse(
      readFileSync(join(REAL_DATA_DIR, "asset-portal-script-api.json"), "utf8"),
    ) as AssetPortalScriptApiManifest;
    for (const drop of EXAMPLE_DROPS) {
      const library = manifest.libraries.find((candidate) => candidate.id === drop.id);
      expect(library, drop.id).toBeDefined();
      const pages = (library?.docs ?? []).map(
        (doc) =>
          JSON.parse(
            readFileSync(
              join(REAL_DATA_DIR, "asset-portal-script-api", "api-doc", `${doc.page}.json`),
              "utf8",
            ),
          ) as { elements: { name: string; examples?: string }[] },
      );
      const element = pages
        .flatMap((page) => page.elements)
        .find((candidate) => candidate.name === drop.element);
      expect(element, `${drop.id} ${drop.element}`).toBeDefined();
      expect(exampleCodeBlocks(element?.examples ?? "")).not.toContain(drop.code);
    }
  });
});

describe("syncAssetPortalScriptApi — page keys", () => {
  test("a doc shadowing an engine, Defold, native or vendored page takes a repo-qualified key", async () => {
    const { entries, source } = declaring([
      { repo: "defold-ui", namespace: "gui" },
      { repo: "defold-gamepad", namespace: "pad" },
      { repo: "defold-sharing", namespace: "share" },
      { repo: "defold-router", namespace: "monarch" },
    ]);
    const manifest = await syncAssetPortalScriptApi(dataFolder(entries), source);
    expect(pagesOf(manifest)).toEqual({
      "https://github.com/acme/defold-ui#gui": "ui.gui",
      "https://github.com/acme/defold-gamepad#pad": "gamepad.pad",
      "https://github.com/acme/defold-sharing#share": "sharing.share",
      "https://github.com/acme/defold-router#monarch": "router.monarch",
    });
  });

  test("two candidates declaring one namespace: the repo named for it keeps it, the other takes its stem", async () => {
    const { entries, source } = declaring([
      { repo: "rnd", namespace: "rnd" },
      { repo: "defold-rng", namespace: "rnd" },
    ]);
    const manifest = await syncAssetPortalScriptApi(dataFolder(entries), source);
    expect(pagesOf(manifest)).toEqual({
      "https://github.com/acme/rnd#rnd": "rnd",
      "https://github.com/acme/defold-rng#rnd": "rng",
    });
  });

  // The committed Defold manifest gives `mpeg` to `defold/extension-videoplayer-mpeg`.
  test("a defold- repo named for the Defold page it shadows keys its full name", async () => {
    const { entries, source } = declaring([{ repo: "Morgerion/defold-mpeg", namespace: "mpeg" }]);
    const root = dataFolder(entries);
    copyFileSync(
      join(REAL_DATA_DIR, "defold-extensions.json"),
      join(root, "defold-extensions.json"),
    );
    const manifest = await syncAssetPortalScriptApi(root, source);
    expect(pagesOf(manifest)).toEqual({
      "https://github.com/Morgerion/defold-mpeg#mpeg": "defold-mpeg",
    });
    expect(existsSync(join(root, "asset-portal-script-api", "api-doc", "defold-mpeg.json"))).toBe(
      true,
    );
  });

  test("a key that still collides throws naming both docs and asset-portal-script-api", async () => {
    const { entries, source } = declaring([
      { repo: "acme/rng", namespace: "rng" },
      { repo: "bob/rng", namespace: "rng" },
    ]);
    await expect(syncAssetPortalScriptApi(dataFolder(entries), source)).rejects.toThrow(
      /^asset-portal-script-api: page key "rng" is claimed by both acme\/rng\/rng\/api\.script_api \(rng\) and bob\/rng\/rng\/api\.script_api \(rng\)/,
    );
  });

  test("a key that traverses out of api-doc throws before any file under the package changes", async () => {
    const { entries, source } = declaring([{ repo: "escape", namespace: "../../asset-portal" }]);
    const root = seededDataFolder(entries);
    const before = snapshot(dirname(root));
    await expect(syncAssetPortalScriptApi(root, source)).rejects.toThrow(
      'asset-portal-script-api: page key "../../asset-portal" from acme/escape/escape/api.script_api ',
    );
    expect(snapshot(dirname(root))).toEqual(before);
  });

  test.each([
    "CON",
    "con",
    "Nul",
    "PRN",
    "AUX",
    "COM0",
    "COM1",
    "com9",
    "LPT1",
    "lpt9",
    "CON.api",
    "nul.tar.gz",
    "Aux.cmd",
  ])(
    "key %p is a Windows device name and throws before any file under the package changes",
    async (namespace) => {
      const { entries, source } = declaring([{ repo: "device", namespace }]);
      const root = seededDataFolder(entries);
      const before = snapshot(dirname(root));
      await expect(syncAssetPortalScriptApi(root, source)).rejects.toThrow(
        `asset-portal-script-api: page key ${JSON.stringify(namespace)} from acme/device/device/api.script_api `,
      );
      expect(snapshot(dirname(root))).toEqual(before);
    },
  );

  test("a derived key whose stem is a Windows device name throws naming the derived key", async () => {
    const { entries, source } = declaring([{ repo: "defold-nul", namespace: "gui" }]);
    await expect(syncAssetPortalScriptApi(dataFolder(entries), source)).rejects.toThrow(
      'asset-portal-script-api: page key "nul.gui" from acme/defold-nul/defold-nul/api.script_api ',
    );
  });

  test("keys that only contain or extend a Windows device name pass and each writes its api-doc", async () => {
    const { entries, source } = declaring([
      { repo: "console", namespace: "console" },
      { repo: "con-x", namespace: "con-x" },
      { repo: "com10", namespace: "com10" },
      { repo: "lpt", namespace: "lpt" },
      { repo: "nullable", namespace: "nullable" },
      { repo: "rive", namespace: "rive.con" },
    ]);
    const root = dataFolder(entries);
    const manifest = await syncAssetPortalScriptApi(root, source);
    expect(pagesOf(manifest)).toEqual({
      "https://github.com/acme/console#console": "console",
      "https://github.com/acme/con-x#con-x": "con-x",
      "https://github.com/acme/com10#com10": "com10",
      "https://github.com/acme/lpt#lpt": "lpt",
      "https://github.com/acme/nullable#nullable": "nullable",
      "https://github.com/acme/rive#rive.con": "rive.con",
    });
    expect(readdirSync(join(root, "asset-portal-script-api", "api-doc")).sort()).toEqual([
      "com10.json",
      "con-x.json",
      "console.json",
      "lpt.json",
      "nullable.json",
      "rive.con.json",
    ]);
  });

  test.each([
    "a/b",
    "a\\b",
    "..",
    ".",
    ".hidden",
    "trailing.",
    "-lead",
    "has space",
    "line\nbreak",
    "bad\u0001key",
    "q?x",
    "pct%2f",
  ])("key %p is no safe route and file-name segment and throws naming it", async (namespace) => {
    const { entries, source } = declaring([{ repo: "unsafe", namespace }]);
    await expect(syncAssetPortalScriptApi(dataFolder(entries), source)).rejects.toThrow(
      `asset-portal-script-api: page key ${JSON.stringify(namespace)} from acme/unsafe/unsafe/api.script_api `,
    );
  });

  test("dotted, underscored and hyphenated keys pass and each writes its api-doc", async () => {
    const { entries, source } = declaring([
      { repo: "rive", namespace: "rive.cmd" },
      { repo: "defold-page-visibility", namespace: "page_visibility" },
      { repo: "firebase", namespace: "firebase" },
      { repo: "firebase-analytics", namespace: "firebase" },
    ]);
    const root = dataFolder(entries);
    const manifest = await syncAssetPortalScriptApi(root, source);
    expect(pagesOf(manifest)).toEqual({
      "https://github.com/acme/rive#rive.cmd": "rive.cmd",
      "https://github.com/acme/defold-page-visibility#page_visibility": "page_visibility",
      "https://github.com/acme/firebase#firebase": "firebase",
      "https://github.com/acme/firebase-analytics#firebase": "firebase-analytics",
    });
    expect(readdirSync(join(root, "asset-portal-script-api", "api-doc")).sort()).toEqual([
      "firebase-analytics.json",
      "firebase.json",
      "page_visibility.json",
      "rive.cmd.json",
    ]);
  });

  test("every committed Defold extension and portal page key is safe", () => {
    const pages = ["defold-extensions.json", "asset-portal-script-api.json"].flatMap((file) =>
      (
        JSON.parse(readFileSync(join(REAL_DATA_DIR, file), "utf8")) as
          | DefoldExtensionsManifest
          | AssetPortalScriptApiManifest
      ).libraries.flatMap((library) => library.docs.map((doc) => doc.page)),
    );
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.filter((page) => !isSafePageKey(page))).toEqual([]);
  });
});
