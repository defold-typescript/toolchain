import { describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  apiLinkify,
  dependencyStep,
  renderApiPage,
} from "@defold-typescript/docs-render/api-page-render";
import { apiModuleSymbols, exampleMarkdownFor } from "@defold-typescript/docs-render/api-surface";
import { processDocsMarkdown } from "@defold-typescript/docs-render/docs-markdown";
import {
  hashExampleSource,
  type SymbolSignature,
  symbolIdentityKey,
} from "@defold-typescript/types";
import type { Nodes } from "hast";
import { toHtml } from "hast-util-to-html";
import { siteDirs, untypedListings } from "./api-content";
import {
  defoldListingsFromManifest,
  githubOwner,
  type LibraryDirs,
  libraryDisplayName,
  libraryOriginByNamespace,
  loadLibraryPageSources,
  loadLibraryProvenance,
  portalListingsFromManifest,
  scriptApiLibraryPages,
  scriptApiPageDocs,
} from "./api-surface-loader";
import { type LibraryListing, libraryOwnerGroups } from "./nav";

const FIXTURE_ROOT = join(import.meta.dir, "__fixtures__/library-display");
const dirsAt = (root: string): LibraryDirs => ({
  dataDir: join(root, "data", "0.61.0"),
  modelDir: join(root, "api-doc"),
});
const FIXTURE_DIRS = dirsAt(FIXTURE_ROOT);
// Root `bun test` runs from the repo root, so the package directory is passed in.
const REAL_DIRS = siteDirs(join(import.meta.dir, "../.."));
const loadPages = (dirs: LibraryDirs) => loadLibraryPageSources(dirs).map((source) => source.page);

// A library folder, named for its repo as library data names it, typed by one
// lane: a `native` block in `library.json` (the default), or a `recipe.json`
// LuaLS or `.script_api` entry.
function writeLibrary(
  dataDir: string,
  library: {
    repo: string;
    ref: string;
    refKind?: string;
    namespace: string;
    lane?: "native" | "luals" | "scriptApi";
  },
): void {
  const { repo, ref, refKind, namespace, lane = "native" } = library;
  const folder = join(dataDir, ...repo.toLowerCase().split("/").slice(-3));
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "library.json"),
    JSON.stringify({
      repo,
      license: "MIT",
      ...(refKind === undefined ? {} : { refKind }),
      ...(lane === "native" ? { native: { namespace } } : {}),
    }),
  );
  const moduleId = `${namespace}.${namespace}`;
  if (lane === "luals") {
    writeFileSync(
      join(folder, "recipe.json"),
      JSON.stringify({ luals: [{ moduleId, namespace }] }),
    );
  }
  if (lane === "scriptApi") {
    writeFileSync(
      join(folder, "recipe.json"),
      JSON.stringify({ scriptApi: [{ moduleId, namespace, apiDoc: `api-doc/${namespace}.json` }] }),
    );
  }
  writeFileSync(join(folder, "reviewed.json"), JSON.stringify({ ref }));
}

describe("githubOwner", () => {
  test("returns the first path segment of a GitHub author URL", () => {
    expect(githubOwner("https://github.com/paweljarosz/squid")).toBe("paweljarosz");
    expect(githubOwner("https://github.com/britzl/defcon")).toBe("britzl");
  });

  test("returns an empty string for an empty URL", () => {
    expect(githubOwner("")).toBe("");
  });
});

describe("libraryOriginByNamespace", () => {
  test("maps each namespace to the owner and repo its manifest records", () => {
    const origins = libraryOriginByNamespace(REAL_DIRS);
    expect(origins.get("monarch.monarch")).toEqual({
      owner: "britzl",
      repo: "monarch",
      url: "https://github.com/britzl/monarch",
    });
    expect(origins.get("squid")).toEqual({
      owner: "paweljarosz",
      repo: "squid",
      url: "https://github.com/paweljarosz/squid",
    });
    expect(origins.get("event")).toEqual({
      owner: "Insality",
      repo: "defold-event",
      url: "https://github.com/Insality/defold-event",
    });
  });

  // The repo name is what a user installs, and it routinely differs from the
  // namespace the module imports as — the whole reason lineage reads the origin
  // URL rather than the namespace shape.
  test("keeps a repo name that differs from the namespace it publishes", () => {
    const origins = libraryOriginByNamespace(REAL_DIRS);
    expect(origins.get("persist")).toEqual({
      owner: "whiteboxdev",
      repo: "library-defold-persist",
      url: "https://github.com/whiteboxdev/library-defold-persist",
    });
    expect(origins.get("zzfx")).toEqual({
      owner: "thejustinwalsh",
      repo: "defold-zzfx",
      url: "https://github.com/thejustinwalsh/defold-zzfx",
    });
  });

  test("resolves LuaLS- and script_api-sourced libraries from their own manifests", () => {
    const origins = libraryOriginByNamespace(REAL_DIRS);
    expect(origins.get("druid")).toEqual({
      owner: "Insality",
      repo: "druid",
      url: "https://github.com/Insality/druid",
    });
    expect(origins.get("decore")).toEqual({
      owner: "Insality",
      repo: "decore",
      url: "https://github.com/Insality/decore",
    });
    expect(origins.get("bridge")).toEqual({
      owner: "Playgama",
      repo: "bridge-defold",
      url: "https://github.com/Playgama/bridge-defold",
    });
  });

  test("keys a multi-module same-repo library per namespace, not on a shared prefix", () => {
    const origins = libraryOriginByNamespace(REAL_DIRS);
    const saver = {
      owner: "Insality",
      repo: "defold-saver",
      url: "https://github.com/Insality/defold-saver",
    };
    expect(origins.get("saver.saver")).toEqual(saver);
    expect(origins.get("saver.storage")).toEqual(saver);
    expect(origins.has("saver")).toBe(false);
  });
});

describe("libraryDisplayName", () => {
  test("single-module dir drops the leaf: `<owner> / <dir>`", () => {
    expect(libraryDisplayName("squid.squid", "squid", "paweljarosz", 1)).toBe(
      "paweljarosz / squid",
    );
    expect(libraryDisplayName("defcon.console", "defcon", "britzl", 1)).toBe("britzl / defcon");
  });

  test("multi-module dir whose leaf equals the dir drops the leaf", () => {
    expect(libraryDisplayName("monarch.monarch", "monarch", "britzl", 3)).toBe("britzl / monarch");
  });

  test("multi-module dir keeps ` · <leaf>` when the leaf differs from the dir", () => {
    expect(libraryDisplayName("monarch.transitions.easings", "monarch", "britzl", 3)).toBe(
      "britzl / monarch · easings",
    );
    expect(libraryDisplayName("in.button", "defold-input", "britzl", 10)).toBe(
      "britzl / defold-input · button",
    );
  });

  test("missing owner falls back to the dir with no owner prefix", () => {
    expect(libraryDisplayName("orphan.orphan", "orphan", "", 1)).toBe("orphan");
    expect(libraryDisplayName("multi.child", "multi", "", 2)).toBe("multi · child");
  });
});

describe("loadApiSurface library displayName", () => {
  function libraryPages() {
    return loadPages(FIXTURE_DIRS).filter((p) => p.category === "library");
  }

  test("derives an author-first displayName for a library page without an override", () => {
    const two = libraryPages().find((p) => p.namespace === "demo.two");
    expect(two?.displayName).toBe("someone / demolib · two");
  });

  test("a library-display-overrides.json entry wins over the derived label", () => {
    const one = libraryPages().find((p) => p.namespace === "demo.one");
    expect(one?.displayName).toBe("Custom / one");
  });

  test("the alias never touches the route or namespace", () => {
    const one = libraryPages().find((p) => p.namespace === "demo.one");
    expect(one?.namespace).toBe("demo.one");
    expect(one?.route).toBe("/api/github.com/someone/demolib/demo.one");
  });
});

describe("loadLibraryProvenance — curated native extensions", () => {
  const below = (dir: string) =>
    readdirSync(dir)
      .sort()
      .map((name) => join(dir, name))
      .filter((path) => statSync(path).isDirectory());
  const targets = below(REAL_DIRS.dataDir)
    .flatMap(below)
    .flatMap(below)
    .filter((dir) => existsSync(join(dir, "library.json")))
    .flatMap((dir) => {
      const { repo, license, native } = JSON.parse(
        readFileSync(join(dir, "library.json"), "utf8"),
      ) as { repo: string; license: string; native?: { namespace: string } };
      if (native === undefined) return [];
      const { ref } = JSON.parse(readFileSync(join(dir, "reviewed.json"), "utf8")) as {
        ref: string;
      };
      return [{ repo, ref, license, namespace: native.namespace }];
    });

  test("attributes each native namespace to its upstream repo at the pin, as an import", () => {
    expect(targets.length).toBeGreaterThan(0);
    const metaFor = loadLibraryProvenance(REAL_DIRS);
    for (const target of targets) {
      const meta = metaFor(target.namespace);
      expect(meta.authorUrl).toBe(target.repo);
      expect(meta.commit).toBe(target.ref);
      expect(meta.sourceUrl).toBe(`${target.repo}/tree/${target.ref}`);
      expect(meta.license).toBe(target.license);
      expect(meta.authoredHere).toBe(true);
      expect(meta.importString).toBe(`import * as ${target.namespace} from "${target.namespace}"`);
      expect(meta.usage).toBe("import");
      expect(meta.globalNamespace).toBeUndefined();
    }
  });

  test("groups each native namespace under its upstream owner and repo", () => {
    const origins = libraryOriginByNamespace(REAL_DIRS);
    expect(origins.get("daabbcc")).toEqual({
      owner: "selimanac",
      repo: "defold-daabbcc",
      url: "https://github.com/selimanac/defold-daabbcc",
    });
    expect(origins.get("share")).toEqual({
      owner: "britzl",
      repo: "defold-sharing",
      url: "https://github.com/britzl/defold-sharing",
    });
  });
});

describe("loadLibraryProvenance — pin kind", () => {
  test("carries each lane's tag or commit pin as the page's pin kind, and no pin kind for a release", () => {
    const dir = mkdtempSync(join(tmpdir(), "library-pin-kind-"));
    cpSync(FIXTURE_ROOT, dir, { recursive: true });
    const dirs = dirsAt(dir);
    const { dataDir } = dirs;
    writeLibrary(dataDir, {
      repo: "https://github.com/someone/native-pinned",
      ref: "0123456789abcdef0123456789abcdef01234567",
      refKind: "commit",
      namespace: "pinned",
    });
    writeLibrary(dataDir, {
      repo: "https://github.com/someone/native-released",
      ref: "v1.0.0",
      namespace: "released",
    });
    writeLibrary(dataDir, {
      repo: "https://github.com/someone/luals-tagged",
      ref: "6",
      refKind: "tag",
      namespace: "lualstagged",
      lane: "luals",
    });
    writeLibrary(dataDir, {
      repo: "https://github.com/someone/script-api-tagged",
      ref: "2",
      refKind: "tag",
      namespace: "scriptapitagged",
      lane: "scriptApi",
    });
    const fixtureMeta = loadLibraryProvenance(dirs);
    expect(fixtureMeta("pinned").pinKind).toBe("commit");
    expect(fixtureMeta("released").pinKind).toBeUndefined();
    expect(fixtureMeta("lualstagged").pinKind).toBe("tag");
    expect(fixtureMeta("scriptapitagged").pinKind).toBe("tag");
  });
});

// Every rendered list item in a page, as HTML.
function listItems(node: Nodes): string[] {
  const own = node.type === "element" && node.tagName === "li" ? [toHtml(node)] : [];
  const nested = "children" in node ? node.children.flatMap(listItems) : [];
  return [...own, ...nested];
}

describe("library pages — adopt step against the asset-portal register", () => {
  test("gives every library page the adopt step for the pin kind the register records at its ref", async () => {
    const { entries } = JSON.parse(
      readFileSync(join(REAL_DIRS.dataDir, "asset-portal.json"), "utf8"),
    ) as { entries: { repo?: string; ref?: string; refKind?: "release" | "tag" | "commit" }[] };
    const matched = loadPages(REAL_DIRS).flatMap((page) => {
      const meta = page.libraryMeta;
      if (!meta?.authorUrl) return [];
      const entry = entries.find(
        (e) => e.repo?.toLowerCase() === meta.authorUrl.toLowerCase() && e.ref === meta.commit,
      );
      return entry ? [{ page, meta, refKind: entry.refKind }] : [];
    });
    expect(matched.length).toBeGreaterThan(0);
    const mismatched: string[] = [];
    for (const { page, meta, refKind } of matched) {
      const step = listItems(
        (
          await processDocsMarkdown(dependencyStep(meta.authorUrl, refKind, meta.commit), {
            routePrefix: "",
          })
        ).hast,
      );
      const items = listItems((await renderApiPage(page, apiLinkify([page]))).hast);
      if (step.length !== 1 || !items.includes(step[0] ?? "")) {
        mismatched.push(`${page.namespace} (${refKind ?? "release"})`);
      }
    }
    expect(mismatched).toEqual([]);
  });
});

describe("loadLibraryProvenance — attribution", () => {
  test("credits the upstream author from the NOTICE at the repo root", () => {
    const meta = loadLibraryProvenance(FIXTURE_DIRS)("demo.one");
    expect(meta.author).toBe("Someone");
    expect(meta.authorUrl).toBe("https://github.com/someone/demolib");
  });
});

describe("loadApiSurface — browser_io library page", () => {
  test("lists each bracketed options slot as a form without it, then a form passing it", () => {
    const page = loadPages(REAL_DIRS).find((p) => p.namespace === "browser_io");
    if (!page) throw new Error("browser_io page missing");
    const forms = new Set([
      "browser_io.open_file",
      "browser_io.save_file",
      "browser_io.set_drop_listener",
    ]);
    const signatures = apiModuleSymbols(page)
      .filter((s) => s.kind === "function" && forms.has(s.name))
      .map((s) => s.signature);
    expect(signatures).toEqual([
      "browser_io.open_file(callback: (...args: unknown[]) => unknown): number",
      "browser_io.open_file(options: PlainTable | undefined, callback: (...args: unknown[]) => unknown): number",
      "browser_io.save_file(filename: string, data: string, callback: (...args: unknown[]) => unknown): number",
      "browser_io.save_file(filename: string, data: string, options: PlainTable | undefined, callback: (...args: unknown[]) => unknown): number",
      "browser_io.set_drop_listener(callback: (...args: unknown[]) => unknown): boolean",
      "browser_io.set_drop_listener(options: PlainTable | undefined, callback: (...args: unknown[]) => unknown): boolean",
    ]);
  });

  test("open_file's rows show the emitted callback and options types", () => {
    const page = loadPages(REAL_DIRS).find((p) => p.namespace === "browser_io");
    if (!page) throw new Error("browser_io page missing");
    const rows = apiModuleSymbols(page)
      .filter((s) => s.kind === "function" && s.name === "browser_io.open_file")
      .map((s) => ({
        parameters: s.parameters.map((p) => [p.name, p.types, p.isOptional]),
        returnValues: s.returnValues.map((r) => [r.name, r.types, r.isOptional]),
      }));
    const callback = ["callback", ["(...args: unknown[]) => unknown"], false];
    const requestId = ["request_id", ["number"], false];
    expect(rows).toEqual([
      { parameters: [callback], returnValues: [requestId] },
      {
        parameters: [["options", ["PlainTable | undefined"], false], callback],
        returnValues: [requestId],
      },
    ]);
  });
});

describe("loadApiSurface — druid library page", () => {
  test("includes a druid page tagged category library", () => {
    const pages = loadPages(REAL_DIRS);
    const druid = pages.find((p) => p.namespace === "druid");
    expect(druid?.category).toBe("library");
  });

  test("surfaces emitter-equivalent signatures for new, get_widget, and druid_button.set_enabled", () => {
    const pages = loadPages(REAL_DIRS);
    const druid = pages.find((p) => p.namespace === "druid");
    if (!druid) throw new Error("druid page missing");
    const byName = new Map(apiModuleSymbols(druid).map((s) => [s.name, s.signature]));
    expect(byName.get("new")).toBe(
      "new(context: LuaTable | PlainTable, style?: LuaTable | PlainTable | undefined): druid_instance",
    );
    expect(byName.get("get_widget")).toBe(
      "get_widget<T extends druid_widget>(widget_class: T, gui_url: Url | string, params?: unknown | undefined, template?: string | undefined): T",
    );
    expect(byName.get("druid_button.set_enabled")).toBe(
      "druid_button.set_enabled(state?: boolean | undefined): druid_button",
    );
  });

  test("surfaces emitter-equivalent varargs and multi-returns for lang_text and text", () => {
    const pages = loadPages(REAL_DIRS);
    const druid = pages.find((p) => p.namespace === "druid");
    if (!druid) throw new Error("druid page missing");
    const byName = new Map(apiModuleSymbols(druid).map((s) => [s.name, s.signature]));
    expect(byName.get("druid_lang_text.translate")).toBe(
      "druid_lang_text.translate(locale_id: string, ...args: string[]): druid_lang_text",
    );
    expect(byName.get("druid_lang_text.format")).toBe(
      "druid_lang_text.format(...args: string[]): druid_lang_text",
    );
    expect(byName.get("druid_text.get_text_size")).toBe(
      "druid_text.get_text_size(text?: string | undefined): LuaMultiReturn<[number, number]>",
    );
  });
});

describe("loadApiSurface — multi-module same-repo library grouping (real corpus)", () => {
  function libraryGroups() {
    const pages = loadPages(REAL_DIRS)
      .filter((p) => p.category === "library")
      .map((p) => ({ namespace: p.namespace, route: p.route }));
    return libraryOwnerGroups(pages, libraryOriginByNamespace(REAL_DIRS), []);
  }

  test("groups defold-saver's two modules into exactly one authored-here library under Insality", () => {
    const groups = libraryGroups();
    const insality = groups.find((group) => group.owner === "Insality");
    const saver = insality?.libraries.filter((lib) => lib.repo === "defold-saver") ?? [];
    expect(saver).toHaveLength(1);
    expect(saver[0]?.label).toBe("defold-saver");
    expect(saver[0]?.modules.map((m) => m.label)).toEqual(["saver.saver", "saver.storage"]);
  });

  test("keeps the · <leaf> distinguisher on a shared-repo saver page whose leaf differs from the repo", () => {
    const pages = loadPages(REAL_DIRS);
    expect(pages.find((p) => p.namespace === "saver.storage")?.displayName).toBe(
      "Insality / defold-saver · storage",
    );
  });

  test("merges all five nakama modules into one heroiclabs card once the split lane is gone", () => {
    // All five nakama modules record the same `heroiclabs/nakama-defold` origin,
    // so they group as one library rather than splitting on namespace shape.
    const groups = libraryGroups();
    const heroiclabs = groups.find((group) => group.owner === "heroiclabs");
    expect(heroiclabs).toBeDefined();
    expect(heroiclabs?.libraries.map((lib) => lib.repo)).toEqual(["nakama-defold"]);
    const nakama = heroiclabs?.libraries.find((lib) => lib.repo === "nakama-defold");
    // The core module is listed under its bare namespace now, not the dotted
    // module id the retired ts-defold row carried.
    expect(nakama?.modules.map((m) => m.label)).toEqual([
      "nakama",
      "nakama.engine.defold",
      "nakama.session",
      "nakama.socket",
      "nakama.util.log",
    ]);
  });

  test("the merged card distinguishes each of the five pages by its own leaf", () => {
    const pages = loadPages(REAL_DIRS);
    expect(pages.find((p) => p.namespace === "nakama.engine.defold")?.displayName).toBe(
      "heroiclabs / nakama-defold · defold",
    );
    expect(pages.find((p) => p.namespace === "nakama.util.log")?.displayName).toBe(
      "heroiclabs / nakama-defold · log",
    );
    expect(pages.find((p) => p.namespace === "nakama.session")?.displayName).toBe(
      "heroiclabs / nakama-defold · session",
    );
    expect(pages.find((p) => p.namespace === "nakama.socket")?.displayName).toBe(
      "heroiclabs / nakama-defold · socket",
    );
    // The core page's leaf is its namespace, which the repo name does not repeat,
    // so it keeps a suffix too.
    expect(pages.find((p) => p.namespace === "nakama")?.displayName).toBe(
      "heroiclabs / nakama-defold · nakama",
    );
  });
});

interface PinDating {
  refDate?: string;
  engineReleases?: { version: string; date: string }[];
}

function writeEngineReleases(dir: string, dating: PinDating): void {
  if (!dating.engineReleases) return;
  writeFileSync(
    join(dir, "defold-engine-releases.json"),
    JSON.stringify({ releases: dating.engineReleases }),
  );
}

const ENGINE_RELEASES = [
  { version: "1.9.1", date: "2024-07-22T08:00:00Z" },
  { version: "1.9.0", date: "2024-06-25T11:35:28Z" },
];

function libraryTypesWithDefoldPages(pages: string[], dating: PinDating = {}): LibraryDirs {
  const root = mkdtempSync(join(tmpdir(), "defold-extensions-loader-"));
  cpSync(FIXTURE_ROOT, root, { recursive: true });
  const dirs = dirsAt(root);
  const dir = dirs.dataDir;
  mkdirSync(join(dir, "defold-extensions", "api-doc"), { recursive: true });
  for (const page of pages) {
    writeFileSync(
      join(dir, "defold-extensions", "api-doc", `${page}.json`),
      JSON.stringify({ info: { namespace: page, brief: "", description: "" }, elements: [] }),
    );
  }
  writeFileSync(
    join(dir, "defold-extensions.json"),
    JSON.stringify({
      libraries: pages.map((page, index) => ({
        repo: `https://github.com/defold/extension-${index}`,
        ref: "1.0.0",
        refKind: "release",
        ...(dating.refDate ? { refDate: dating.refDate } : {}),
        license: "MIT",
        description: "",
        docs: [{ path: `api/${page}.script_api`, namespace: page, page }],
      })),
    }),
  );
  writeEngineReleases(dir, dating);
  return dirs;
}

describe("Defold extensions under Libraries", () => {
  test("each Defold doc is a library page owned by defold", () => {
    const pages = loadPages(REAL_DIRS);
    for (const route of [
      "/api/github.com/defold/extension-iap/iap",
      "/api/github.com/defold/extension-spine/gui",
    ]) {
      const page = pages.find((p) => p.route === route);
      expect(page?.category).toBe("library");
    }
    const origins = libraryOriginByNamespace(REAL_DIRS);
    expect(origins.get("iap")).toEqual({
      owner: "defold",
      repo: "extension-iap",
      url: "https://github.com/defold/extension-iap",
      official: true,
    });
    expect(origins.get("spine.gui")).toEqual({
      owner: "defold",
      repo: "extension-spine",
      url: "https://github.com/defold/extension-spine",
      official: true,
    });
  });

  test("every untyped Defold library yields a listing with its page route, api kind, lead and steps", () => {
    const manifest = JSON.parse(
      readFileSync(join(REAL_DIRS.dataDir, "defold-extensions.json"), "utf8"),
    ) as { libraries: { repo: string; refKind: string; docs: unknown[] }[] };
    const untyped = manifest.libraries.filter((entry) => entry.docs.length === 0);
    const listings = defoldListingsFromManifest(REAL_DIRS);
    expect(untyped.length).toBeGreaterThan(0);
    expect(listings.map((listing) => listing.url).sort()).toEqual(
      untyped.map((entry) => entry.repo).sort(),
    );
    for (const listing of listings) {
      const repo = listing.url.split("/").pop() ?? "";
      const entry = untyped.find((candidate) => candidate.repo === listing.url);
      expect(listing.route).toBe(`/libraries/github.com/defold/${repo}`);
      expect(["none", "untyped"]).toContain(listing.api);
      expect(listing.ships).not.toBe("");
      expect(listing.ships).not.toContain("api:");
      expect(listing.steps.length).toBeGreaterThan(0);
      expect(listing.pinKind).toBe(entry?.refKind as LibraryListing["pinKind"]);
      expect(["standard", "fork", "unavailable"]).toContain(listing.adoption);
    }
    expect([...new Set(listings.map((listing) => listing.adoption))].sort()).toEqual([
      "fork",
      "standard",
      "unavailable",
    ]);
  });

  const structuredSummary = [
    "---",
    "api: untyped",
    "---",
    "",
    "## What it ships",
    "",
    "A module that tunes performance.",
    "",
    "## Using it",
    "",
    "1. Require `tuner` from a script.",
    "2. Call `tuner.start` in `init` and",
    "   `tuner.stop` in `final`.",
    "",
    "## Engine APIs",
    "",
    "Reads [`sys`](/api/sys) settings.",
    "",
  ].join("\n");

  function libraryTypesWithListings(
    repos: string[],
    summaries: Record<string, string>,
    dating: PinDating & { refKind?: "release" | "tag" | "commit" } = {},
  ): LibraryDirs {
    const dir = mkdtempSync(join(tmpdir(), "defold-listings-loader-"));
    mkdirSync(join(dir, "defold-extensions", "summaries"), { recursive: true });
    writeEngineReleases(dir, dating);
    writeFileSync(
      join(dir, "defold-extensions.json"),
      JSON.stringify({
        libraries: repos.map((repo) => ({
          repo: `https://github.com/defold/${repo}`,
          ref: "1.0.0",
          refKind: dating.refKind ?? "release",
          ...(dating.refDate ? { refDate: dating.refDate } : {}),
          license: "MIT",
          description: "",
          docs: [],
        })),
      }),
    );
    for (const [repo, body] of Object.entries(summaries)) {
      writeFileSync(join(dir, "defold-extensions", "summaries", `${repo}.md`), body);
    }
    return { dataDir: dir, modelDir: join(dir, "model") };
  }

  test("a listing with no summary file throws naming the repo", () => {
    const dir = libraryTypesWithListings(["extension-described", "extension-bare"], {
      "extension-described": structuredSummary,
    });
    expect(() => defoldListingsFromManifest(dir)).toThrow(/extension-bare/);
  });

  test("a summary file for a repo that is not an untyped entry throws naming the file", () => {
    const dir = libraryTypesWithListings(["extension-described"], {
      "extension-described": structuredSummary,
      "extension-orphan": structuredSummary,
    });
    expect(() => defoldListingsFromManifest(dir)).toThrow(/extension-orphan\.md/);
  });

  test("a summary whose api kind is neither none nor untyped throws naming the file", () => {
    const dir = libraryTypesWithListings(["extension-described"], {
      "extension-described": structuredSummary.replace("api: untyped", "api: typed"),
    });
    expect(() => defoldListingsFromManifest(dir)).toThrow(/extension-described\.md/);
  });

  test("a summary's adoption frontmatter becomes the listing's adoption mode, standard when absent", () => {
    const dir = libraryTypesWithListings(
      ["extension-plain", "extension-forked", "extension-empty"],
      {
        "extension-plain": structuredSummary,
        "extension-forked": structuredSummary.replace(
          "api: untyped",
          "api: untyped\nadoption: fork",
        ),
        "extension-empty": structuredSummary.replace(
          "api: untyped",
          "api: none\nadoption: unavailable",
        ),
      },
    );
    const adoption = Object.fromEntries(
      defoldListingsFromManifest(dir).map((listing) => [listing.repo, listing.adoption]),
    );
    expect(adoption).toEqual({
      "extension-plain": "standard",
      "extension-forked": "fork",
      "extension-empty": "unavailable",
    });
  });

  test("an adoption mode outside standard, fork and unavailable throws naming the file and the key", () => {
    const dir = libraryTypesWithListings(["extension-described"], {
      "extension-described": structuredSummary.replace(
        "api: untyped",
        "api: untyped\nadoption: official",
      ),
    });
    expect(() => defoldListingsFromManifest(dir)).toThrow(
      /summaries\/extension-described\.md.*adoption/,
    );
  });

  test("an unavailable listing that claims an untyped api throws naming the file", () => {
    const dir = libraryTypesWithListings(["extension-described"], {
      "extension-described": structuredSummary.replace(
        "api: untyped",
        "api: untyped\nadoption: unavailable",
      ),
    });
    expect(() => defoldListingsFromManifest(dir)).toThrow(/summaries\/extension-described\.md/);
  });

  test("a summary's sections become the listing's lead, numbered steps and engine APIs", () => {
    const dir = libraryTypesWithListings(["extension-tuner"], {
      "extension-tuner": structuredSummary,
    });
    const [listing] = defoldListingsFromManifest(dir);
    expect(listing?.ships).toBe("A module that tunes performance.");
    expect(listing?.steps).toEqual([
      "Require `tuner` from a script.",
      "Call `tuner.start` in `init` and `tuner.stop` in `final`.",
    ]);
    expect(listing?.engineApis).toBe("Reads [`sys`](/api/sys) settings.");
    expect(listing?.pinKind).toBe("release");
  });

  test("a summary without an Engine APIs section leaves engineApis undefined", () => {
    const dir = libraryTypesWithListings(["extension-tuner"], {
      "extension-tuner": structuredSummary.slice(0, structuredSummary.indexOf("## Engine APIs")),
    });
    const [listing] = defoldListingsFromManifest(dir);
    expect(listing?.steps).toHaveLength(2);
    expect(listing?.engineApis).toBeUndefined();
  });

  test("a Using it section written as prose throws naming the file and the section", () => {
    const dir = libraryTypesWithListings(["extension-tuner"], {
      "extension-tuner": structuredSummary.replace(
        "1. Require `tuner` from a script.",
        "Require `tuner` from a script.",
      ),
    });
    expect(() => defoldListingsFromManifest(dir)).toThrow(
      /summaries\/extension-tuner\.md.*Using it/,
    );
  });

  test("a missing What it ships, a missing or empty Using it, or an unknown section throws naming the file", () => {
    const usingStart = structuredSummary.indexOf("## Using it");
    const enginesStart = structuredSummary.indexOf("## Engine APIs");
    const variants = [
      structuredSummary.replace("## What it ships", "## Overview"),
      structuredSummary.replace("## What it ships\n\nA module that tunes performance.\n\n", ""),
      `${structuredSummary.slice(0, usingStart)}${structuredSummary.slice(enginesStart)}`,
      `${structuredSummary.slice(0, usingStart)}## Using it\n\n${structuredSummary.slice(enginesStart)}`,
      `${structuredSummary}\n## Notes\n\nMore.\n`,
    ];
    for (const body of variants) {
      const dir = libraryTypesWithListings(["extension-tuner"], { "extension-tuner": body });
      expect(() => defoldListingsFromManifest(dir)).toThrow(/summaries\/extension-tuner\.md/);
    }
  });

  test("a dated release pin's page names the Defold version current when it was cut", () => {
    const dated = libraryTypesWithDefoldPages(["fresh"], {
      refDate: "2024-07-01T00:00:00Z",
      engineReleases: ENGINE_RELEASES,
    });
    expect(loadLibraryProvenance(dated)("fresh").releaseEra).toBe("1.9.0");
  });

  test("a page without a pin date, or beside no engine releases list, names no era", () => {
    const undated = libraryTypesWithDefoldPages(["fresh"], { engineReleases: ENGINE_RELEASES });
    expect(loadLibraryProvenance(undated)("fresh")).not.toHaveProperty("releaseEra");
    const noReleases = libraryTypesWithDefoldPages(["fresh"], { refDate: "2024-07-01T00:00:00Z" });
    expect(loadLibraryProvenance(noReleases)("fresh")).not.toHaveProperty("releaseEra");
  });

  test("a dated tag-pinned listing names the Defold version current when it was cut", () => {
    const summaries = { "extension-tuner": structuredSummary };
    const [dated] = defoldListingsFromManifest(
      libraryTypesWithListings(["extension-tuner"], summaries, {
        refKind: "tag",
        refDate: "2024-08-01T00:00:00Z",
        engineReleases: ENGINE_RELEASES,
      }),
    );
    expect(dated?.releaseEra).toBe("1.9.1");
    const [undated] = defoldListingsFromManifest(
      libraryTypesWithListings(["extension-tuner"], summaries, {
        refKind: "tag",
        engineReleases: ENGINE_RELEASES,
      }),
    );
    expect(undated).not.toHaveProperty("releaseEra");
    const [noReleases] = defoldListingsFromManifest(
      libraryTypesWithListings(["extension-tuner"], summaries, {
        refKind: "tag",
        refDate: "2024-08-01T00:00:00Z",
      }),
    );
    expect(noReleases).not.toHaveProperty("releaseEra");
  });

  test("the committed manifest dates every release and tag pin and no commit pin", () => {
    const { libraries } = JSON.parse(
      readFileSync(join(REAL_DIRS.dataDir, "defold-extensions.json"), "utf8"),
    ) as { libraries: { repo: string; refKind: string; refDate?: string }[] };
    for (const entry of libraries) {
      if (entry.refKind === "commit") expect(entry).not.toHaveProperty("refDate");
      else expect(Number.isNaN(Date.parse(entry.refDate ?? ""))).toBe(false);
    }
    expect(loadLibraryProvenance(REAL_DIRS)("iap").releaseEra).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("a Defold page key equal to a vendored library namespace or another Defold key throws", () => {
    expect(() => loadPages(libraryTypesWithDefoldPages(["fresh"]))).not.toThrow();
    expect(() => loadPages(libraryTypesWithDefoldPages(["demo.one"]))).toThrow(/demo\.one/);
    expect(() => loadPages(libraryTypesWithDefoldPages(["twice", "twice"]))).toThrow(/twice/);
  });
});

describe("loadApiSurface — .script_api pages show resolve's declarations", () => {
  function readScriptApiSignatures(): Record<string, SymbolSignature[]> {
    const path = REAL_DIRS.scriptApiSignatures;
    if (path === undefined) throw new Error("the site dirs name no script-api signatures file");
    // The expected side is the file the build writes, not the maps the loader
    // derives from it, so a loader that drops or rewrites them cannot agree with itself.
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, SymbolSignature[]>;
  }

  // Walks the file's page keys, not the rendered pages, so a page the loader
  // drops whole offends once per entry it signs.
  function emittedNotRendered(
    signatures: Record<string, SymbolSignature[]>,
    rendered: Map<string, Set<string>>,
    include: (entry: SymbolSignature) => boolean,
  ): string[] {
    const offenders: string[] = [];
    for (const [namespace, entries] of Object.entries(signatures)) {
      const identities = rendered.get(namespace);
      for (const entry of entries) {
        if (!include(entry)) continue;
        if (identities?.has(symbolIdentityKey(entry.identity))) continue;
        offenders.push(`${namespace} ${entry.identity.name}: emitted, not rendered`);
      }
    }
    return offenders;
  }

  function addRendered(rendered: Map<string, Set<string>>, namespace: string, identity: string) {
    const identities = rendered.get(namespace) ?? new Set<string>();
    identities.add(identity);
    rendered.set(namespace, identities);
  }

  test("the mpeg page shows mpeg.stream's options as a required table or undefined", () => {
    const page = loadPages(REAL_DIRS).find(
      (p) => p.route === "/api/github.com/defold/extension-videoplayer-mpeg/mpeg",
    );
    if (!page) throw new Error("mpeg page missing");
    const stream = apiModuleSymbols(page).find((s) => s.name === "mpeg.stream");
    expect(stream?.signature).toBe(
      "mpeg.stream(options: PlainTable | undefined): LuaMultiReturn<[number, undefined]>",
    );
    expect(stream?.parameters.map((p) => [p.name, p.types, p.isOptional])).toEqual([
      ["options", ["PlainTable | undefined"], false],
    ]);
    expect(stream?.returnValues.map((r) => [r.name, r.types])).toEqual([
      ["handle", ["number"]],
      ["err", ["undefined"]],
    ]);
  });

  test("the mpeg page shows mpeg.open's options as a required table or undefined and its false handle", () => {
    const page = loadPages(REAL_DIRS).find(
      (p) => p.route === "/api/github.com/defold/extension-videoplayer-mpeg/mpeg",
    );
    if (!page) throw new Error("mpeg page missing");
    const open = apiModuleSymbols(page).find((s) => s.name === "mpeg.open");
    const video = 'Opaque<"buffer"> & { length: LuaLengthMethod<number> } | string';
    expect(open?.signature).toBe(
      `mpeg.open(video: ${video}, options: PlainTable | undefined): LuaMultiReturn<[number | false, string | undefined]>`,
    );
    expect(open?.parameters.map((p) => [p.name, p.types, p.isOptional])).toEqual([
      ["video", [video], false],
      ["options", ["PlainTable | undefined"], false],
    ]);
    expect(open?.returnValues.map((r) => [r.name, r.types])).toEqual([
      ["handle", ["number | false"]],
      ["err", ["string | undefined"]],
    ]);
  });

  function bridgePage() {
    const page = loadPages(REAL_DIRS).find((p) => p.namespace === "bridge");
    if (!page) throw new Error("bridge page missing");
    return page;
  }

  test("the bridge page shows the library lane's declarations", () => {
    const symbols = apiModuleSymbols(bridgePage());
    expect(symbols.find((s) => s.name === "bridge.platform.on")?.signature).toBe(
      "bridge.platform.on(event_name: string, callback: (...args: unknown[]) => unknown): void",
    );
    const id = symbols.find((s) => s.name === "bridge.platform.id");
    expect(id?.signature).toBe("bridge.platform.id(): string | undefined");
    expect(id?.returnValues.map((r) => [r.name, r.types])).toEqual([
      ["result", ["string | undefined"]],
    ]);
  });

  test("the bridge page shows an omittable slot's overload under the documented form", () => {
    const callback = "(...args: unknown[]) => unknown";
    const rows = apiModuleSymbols(bridgePage()).filter(
      (s) => s.kind === "function" && s.name === "bridge.social.create_post",
    );
    expect(rows.map((row) => row.signature)).toEqual([
      `bridge.social.create_post(id: string, payload: string, on_success: ${callback}, on_failure: ${callback}): void`,
      `bridge.social.create_post(id: string, on_success: ${callback}, on_failure: ${callback}): void`,
    ]);
    const payload = rows[0]?.parameters.find((p) => p.name === "payload");
    expect([payload?.types, payload?.isOptional]).toEqual([["string"], false]);
  });

  // The file signs every Defold-extension, portal and vendored `.script_api`
  // page. The pages that link a `.script_api` as their source are the Defold and
  // portal ones (a vendored library links its repo), so none of those is left
  // out of the checks below.
  function signedPageKeys(signatures: Record<string, SymbolSignature[]>): Set<string> {
    const keys = Object.keys(signatures).sort();
    const docs = [...scriptApiPageDocs(REAL_DIRS).keys()];
    expect(keys).toEqual([...new Set([...docs, ...scriptApiLibraryPages(REAL_DIRS)])].sort());
    expect(
      loadPages(REAL_DIRS)
        .filter((page) => page.libraryMeta?.sourceUrl.endsWith(".script_api"))
        .map((page) => page.namespace)
        .sort(),
    ).toEqual(docs.sort());
    return new Set(keys);
  }

  test("every function and constant on a .script_api page renders its emitted signature", () => {
    const signatures = readScriptApiSignatures();
    const signed = signedPageKeys(signatures);
    expect(signed.size).toBeGreaterThan(0);
    const offenders: string[] = [];
    const rendered = new Map<string, Set<string>>();
    let armRows = 0;
    for (const page of loadPages(REAL_DIRS)) {
      if (!signed.has(page.namespace)) continue;
      // A function row with no identity is the next arm of the last row that has one.
      let armOf: string | undefined;
      const arms = new Map<string, number>();
      for (const symbol of apiModuleSymbols(page)) {
        if (symbol.kind !== "function" && symbol.kind !== "constant") continue;
        if (symbol.kind === "function" && symbol.declarationIdentity === undefined) {
          const index = armOf === undefined ? 0 : (arms.get(armOf) ?? 0);
          const expected =
            armOf === undefined ? undefined : page.authoritativeArms?.get(armOf)?.[index];
          if (expected !== symbol.signature) {
            offenders.push(`${page.namespace} ${symbol.name}: arm ${index + 1} not emitted`);
          }
          if (armOf !== undefined) arms.set(armOf, index + 1);
          armRows++;
          continue;
        }
        const identity =
          symbol.kind === "function"
            ? symbol.declarationIdentity
            : symbolIdentityKey({
                namespace: page.module.namespace,
                kind: "CONSTANT",
                name: symbol.name,
                signature: "",
              });
        if (symbol.kind === "function") armOf = identity;
        if (identity !== undefined) addRendered(rendered, page.namespace, identity);
        const emitted =
          identity === undefined ? undefined : page.authoritativeSignatures?.get(identity);
        if (emitted !== symbol.signature) offenders.push(`${page.namespace} ${symbol.name}`);
      }
      for (const entry of signatures[page.namespace] ?? []) {
        if (entry.identity.kind !== "FUNCTION") continue;
        const expected = entry.tsSignature.split("\n").length - 1;
        const actual = arms.get(symbolIdentityKey(entry.identity)) ?? 0;
        if (actual !== expected) {
          offenders.push(
            `${page.namespace} ${entry.identity.name}: ${actual} arm rows, ${expected} emitted`,
          );
        }
      }
    }
    offenders.push(
      ...emittedNotRendered(
        signatures,
        rendered,
        (entry) => entry.identity.kind === "FUNCTION" || entry.identity.kind === "CONSTANT",
      ),
    );
    expect(armRows).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  test("every function's parameter and return rows on a .script_api page show its emitted slot types", () => {
    const signatures = readScriptApiSignatures();
    const signed = signedPageKeys(signatures);
    const offenders: string[] = [];
    const rendered = new Map<string, Set<string>>();
    let rowCount = 0;
    for (const page of loadPages(REAL_DIRS)) {
      if (!signed.has(page.namespace)) continue;
      const entries = new Map(
        (signatures[page.namespace] ?? []).map((entry) => [
          symbolIdentityKey(entry.identity),
          entry,
        ]),
      );
      for (const symbol of apiModuleSymbols(page)) {
        // An arm row, which carries no identity, renders no tables.
        if (symbol.kind !== "function" || symbol.declarationIdentity === undefined) continue;
        addRendered(rendered, page.namespace, symbol.declarationIdentity);
        const where = `${page.namespace} ${symbol.name}`;
        const entry = entries.get(symbol.declarationIdentity);
        if (entry === undefined) {
          offenders.push(`${where}: no emitted entry`);
          continue;
        }
        const lists = [
          ["param", symbol.parameters],
          ["return", symbol.returnValues],
        ] as const;
        for (const [kind, rows] of lists) {
          const slotCount = Object.keys(entry.slotTypes).filter((key) =>
            key.startsWith(`${kind}:`),
          ).length;
          if (rows.length !== slotCount) {
            offenders.push(`${where}: ${rows.length} ${kind} rows, ${slotCount} emitted slots`);
          }
          rows.forEach((row, index) => {
            rowCount++;
            const key = `${kind}:${index}:${row.name}`;
            const slot = entry.slotTypes[key];
            const rendered = JSON.stringify([row.name, row.types, row.isOptional]);
            const emitted =
              slot === undefined ? "none" : JSON.stringify([row.name, [slot.type], slot.optional]);
            if (rendered !== emitted) {
              offenders.push(`${where} ${key}: rendered ${rendered}, emitted ${emitted}`);
            }
          });
        }
      }
    }
    offenders.push(
      ...emittedNotRendered(
        signatures,
        rendered,
        (entry) => entry.identity.kind === "FUNCTION" && Object.keys(entry.slotTypes).length > 0,
      ),
    );
    expect(rowCount).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  test("a .script_api page the signature file has no entry for fails the load", () => {
    const dirs = libraryTypesWithDefoldPages(["fresh"]);
    const scriptApiSignatures = join(dirs.modelDir, "..", "script-api-signatures.json");
    writeFileSync(scriptApiSignatures, JSON.stringify({ fresh: [] }));
    expect(() => loadLibraryPageSources({ ...dirs, scriptApiSignatures })).not.toThrow();
    writeFileSync(scriptApiSignatures, "{}");
    expect(() => loadLibraryPageSources({ ...dirs, scriptApiSignatures })).toThrow(
      /no emitted signatures for page "fresh"/,
    );
  });

  test("a vendored .script_api library page the signature file has no entry for fails the load", () => {
    const dirs = libraryTypesWithDefoldPages(["fresh"]);
    writeLibrary(dirs.dataDir, {
      repo: "https://github.com/example/vend",
      ref: "1.0.0",
      namespace: "vend",
      lane: "scriptApi",
    });
    writeFileSync(
      join(dirs.modelDir, "vend.json"),
      JSON.stringify({ info: { namespace: "vend", brief: "", description: "" }, elements: [] }),
    );
    const scriptApiSignatures = join(dirs.modelDir, "..", "script-api-signatures.json");
    writeFileSync(scriptApiSignatures, JSON.stringify({ fresh: [], vend: [] }));
    expect(() => loadLibraryPageSources({ ...dirs, scriptApiSignatures })).not.toThrow();
    writeFileSync(scriptApiSignatures, JSON.stringify({ fresh: [] }));
    expect(() => loadLibraryPageSources({ ...dirs, scriptApiSignatures })).toThrow(
      /no emitted signatures for page "vend"/,
    );
  });
});

describe("Asset Portal libraries that ship no Lua API under Libraries", () => {
  interface PortalEntryFixture {
    id: string;
    repo: string;
    kind: string;
    description?: string;
    ref?: string;
    refKind?: string;
    refDate?: string;
  }

  function libraryTypesWithPortal(
    entries: PortalEntryFixture[],
    options: { base?: string; defoldRepos?: string[] } & Pick<PinDating, "engineReleases"> = {},
  ): LibraryDirs {
    const root = mkdtempSync(join(tmpdir(), "asset-portal-listings-"));
    if (options.base) cpSync(options.base, root, { recursive: true });
    const dirs = options.base ? dirsAt(root) : { dataDir: root, modelDir: join(root, "model") };
    const dir = dirs.dataDir;
    writeEngineReleases(dir, options);
    writeFileSync(
      join(dir, "asset-portal.json"),
      JSON.stringify({
        source: {
          repo: "https://github.com/defold/asset-portal",
          commit: "0".repeat(40),
          syncedAt: "2026-10-21T00:00:00.000Z",
        },
        entries: entries.map((entry) => ({
          name: entry.id,
          description: "A library.",
          tags: [],
          portalLibrary: true,
          archived: false,
          fork: false,
          pushedAt: "2026-01-01T00:00:00Z",
          stars: 0,
          ref: "1.0.0",
          refKind: "release",
          includeDirs: ["assets"],
          scriptApi: 0,
          extManifest: 0,
          lua: 0,
          luaSampled: 0,
          luaAnnotated: 0,
          ...entry,
        })),
      }),
    );
    if (options.defoldRepos) {
      writeFileSync(
        join(dir, "defold-extensions.json"),
        JSON.stringify({
          libraries: options.defoldRepos.map((repo) => ({
            repo,
            ref: "1.0.0",
            refKind: "release",
            license: "MIT",
            description: "",
            docs: [],
          })),
        }),
      );
    }
    return dirs;
  }

  const control: PortalEntryFixture = {
    id: "control",
    repo: "https://github.com/someone-else/control",
    kind: "no-lua-api",
  };

  test("a no-lua-api entry becomes a listing built from the manifest alone", () => {
    const dir = libraryTypesWithPortal([
      {
        id: "sharpsprite",
        repo: "https://github.com/indiesoftby/defold-sharp-sprite",
        kind: "no-lua-api",
        description: "Rotated Grid Super-Sampling (RGSS) for the Defold engine.",
        ref: "1.0.0",
        refKind: "tag",
      },
    ]);
    const listings = portalListingsFromManifest(dir);
    expect(listings).toEqual([
      {
        owner: "indiesoftby",
        repo: "defold-sharp-sprite",
        url: "https://github.com/indiesoftby/defold-sharp-sprite",
        ref: "1.0.0",
        pinKind: "tag",
        description: "Rotated Grid Super-Sampling (RGSS) for the Defold engine.",
        route: "/libraries/github.com/indiesoftby/defold-sharp-sprite",
        api: "none",
        adoption: "standard",
        ships: "Rotated Grid Super-Sampling (RGSS) for the Defold engine.",
        steps: [],
        portal: { id: "sharpsprite", url: "https://defold.com/assets/sharpsprite/" },
      },
    ]);
    expect("official" in (listings[0] ?? {})).toBe(false);
  });

  test("an entry of any other kind yields no listing", () => {
    const kinds = [
      "not-a-dependency",
      "no-source",
      "pure-lua",
      "pure-lua-annotated",
      "script-api",
      "native-untyped",
    ];
    const dir = libraryTypesWithPortal(
      kinds.map((kind) => ({ id: kind, repo: `https://github.com/someone/${kind}`, kind })),
    );
    expect(portalListingsFromManifest(dir)).toEqual([]);
  });

  test("a repo that already has a Defold listing, compared case-folded, yields no portal listing", () => {
    const dir = libraryTypesWithPortal(
      [
        { id: "defold-pbr", repo: "https://github.com/Defold/Asset-PBR", kind: "no-lua-api" },
        control,
      ],
      { defoldRepos: ["https://github.com/defold/asset-pbr"] },
    );
    expect(portalListingsFromManifest(dir).map((listing) => listing.route)).toEqual([
      "/libraries/github.com/someone-else/control",
    ]);
  });

  test("a repo that already has a typed library origin, compared case-folded, yields no portal listing", () => {
    const dir = libraryTypesWithPortal(
      [{ id: "demolib", repo: "https://github.com/SomeOne/DemoLib", kind: "no-lua-api" }, control],
      { base: FIXTURE_ROOT },
    );
    expect(portalListingsFromManifest(dir).map((listing) => listing.route)).toEqual([
      "/libraries/github.com/someone-else/control",
    ]);
  });

  test("a qualifying entry with an empty or whitespace description throws naming the manifest and the id", () => {
    for (const description of ["", "  \n "]) {
      const dir = libraryTypesWithPortal([
        control,
        {
          id: "blank-lead",
          repo: "https://github.com/someone/blank",
          kind: "no-lua-api",
          description,
        },
      ]);
      expect(() => portalListingsFromManifest(dir)).toThrow(/asset-portal\.json.*blank-lead/);
    }
  });

  test("a dated tag-pinned listing names the Defold version current when it was cut", () => {
    const sharp: PortalEntryFixture = {
      id: "sharpsprite",
      repo: "https://github.com/indiesoftby/defold-sharp-sprite",
      kind: "no-lua-api",
      ref: "1.0.0",
      refKind: "tag",
    };
    const dated = { ...sharp, refDate: "2024-08-01T00:00:00Z" };
    const [listing] = portalListingsFromManifest(
      libraryTypesWithPortal([dated], { engineReleases: ENGINE_RELEASES }),
    );
    expect(listing?.releaseEra).toBe("1.9.1");
    const [undated] = portalListingsFromManifest(
      libraryTypesWithPortal([sharp], { engineReleases: ENGINE_RELEASES }),
    );
    expect(undated).not.toHaveProperty("releaseEra");
    const [noReleases] = portalListingsFromManifest(libraryTypesWithPortal([dated]));
    expect(noReleases).not.toHaveProperty("releaseEra");
  });

  test("an absent manifest yields no portal listings", () => {
    const empty = mkdtempSync(join(tmpdir(), "no-asset-portal-"));
    expect(portalListingsFromManifest({ dataDir: empty, modelDir: empty })).toEqual([]);
  });

  test("over the committed manifests, untyped listing routes are unique and keep every Defold listing", () => {
    const routes = untypedListings(REAL_DIRS).map((listing) => listing.route);
    expect(routes.length).toBe(new Set(routes).size);
    for (const listing of defoldListingsFromManifest(REAL_DIRS)) {
      expect(routes).toContain(listing.route);
    }
    expect(routes).toContain("/libraries/github.com/indiesoftby/defold-sharp-sprite");
  });
});

describe("Asset Portal script_api libraries under Libraries", () => {
  interface PortalDocFixture {
    page: string;
    namespace?: string;
    description?: string;
    refDate?: string;
    repo?: string;
    elements?: unknown[];
  }

  // A library-types dir beside a `types` dir whose one engine target declares
  // `gui`, holding one portal library per doc (`someone/defold-lib-<index>`
  // unless the doc names its repo).
  function libraryTypesWithPortalPages(
    docs: PortalDocFixture[],
    options: { defoldPages?: string[]; nativeNamespaces?: string[] } & Pick<
      PinDating,
      "engineReleases"
    > = {},
  ): LibraryDirs {
    const base = mkdtempSync(join(tmpdir(), "asset-portal-pages-"));
    const root = join(base, "library-data");
    cpSync(FIXTURE_ROOT, root, { recursive: true });
    const dirs = { ...dirsAt(root), typesDir: join(base, "types") };
    const dir = dirs.dataDir;
    writeEngineReleases(dir, options);
    mkdirSync(join(base, "types"), { recursive: true });
    writeFileSync(
      join(base, "types", "api-targets.json"),
      JSON.stringify({
        targets: [{ id: "1.0.0", fixturesDir: "", modules: [{ namespace: "gui", fixture: "" }] }],
      }),
    );
    const emptyDoc = (namespace: string, description = "", elements: unknown[] = []) =>
      JSON.stringify({ info: { namespace, brief: "", description }, elements });
    const portalApiDoc = join(dir, "asset-portal-script-api", "api-doc");
    mkdirSync(portalApiDoc, { recursive: true });
    for (const doc of docs) {
      writeFileSync(
        join(portalApiDoc, `${doc.page}.json`),
        emptyDoc(doc.namespace ?? doc.page, doc.description, doc.elements),
      );
    }
    writeFileSync(
      join(dir, "asset-portal-script-api.json"),
      JSON.stringify({
        libraries: docs.map((doc, index) => ({
          id: `portal-${index}`,
          repo: doc.repo ?? `https://github.com/someone/defold-lib-${index}`,
          ref: "v1.0.0",
          refKind: "tag",
          ...(doc.refDate ? { refDate: doc.refDate } : {}),
          license: "MIT",
          description: `Portal description ${index}.`,
          docs: [
            {
              path: `lib/api/${doc.page}.script_api`,
              namespace: doc.namespace ?? doc.page,
              page: doc.page,
            },
          ],
        })),
      }),
    );
    if (options.defoldPages) {
      mkdirSync(join(dir, "defold-extensions", "api-doc"), { recursive: true });
      for (const page of options.defoldPages) {
        writeFileSync(join(dir, "defold-extensions", "api-doc", `${page}.json`), emptyDoc(page));
      }
      writeFileSync(
        join(dir, "defold-extensions.json"),
        JSON.stringify({
          libraries: options.defoldPages.map((page) => ({
            repo: `https://github.com/defold/extension-${page}`,
            ref: "1.0.0",
            refKind: "release",
            license: "MIT",
            description: "",
            docs: [{ path: `api/${page}.script_api`, namespace: page, page }],
          })),
        }),
      );
    }
    if (options.nativeNamespaces) {
      mkdirSync(join(dirs.modelDir, "native"), { recursive: true });
      for (const namespace of options.nativeNamespaces) {
        writeFileSync(join(dirs.modelDir, "native", `${namespace}.json`), emptyDoc(namespace));
      }
      for (const namespace of options.nativeNamespaces) {
        writeLibrary(dir, {
          repo: `https://github.com/someone/native-${namespace}`,
          ref: "1.0.0",
          namespace,
        });
      }
    }
    return dirs;
  }

  const pageAt = (dir: LibraryDirs, route: string) =>
    loadPages(dir).find((page) => page.route === route);

  test("each portal doc is a library page under its GitHub owner, imported by its namespace", () => {
    const dir = libraryTypesWithPortalPages([{ page: "astar" }]);
    const page = pageAt(dir, "/api/github.com/someone/defold-lib-0/astar");
    expect(page?.category).toBe("library");
    expect(libraryOriginByNamespace(dir).get("astar")).toEqual({
      owner: "someone",
      repo: "defold-lib-0",
      url: "https://github.com/someone/defold-lib-0",
    });
    expect(page?.libraryMeta).toEqual({
      author: "",
      authorUrl: "https://github.com/someone/defold-lib-0",
      commit: "v1.0.0",
      sourceUrl: "https://github.com/someone/defold-lib-0/blob/v1.0.0/lib/api/astar.script_api",
      importString: 'import * as astar from "astar"',
      license: "MIT",
      authoredHere: true,
      usage: "import",
      pinKind: "tag",
      portal: { id: "portal-0", url: "https://defold.com/assets/portal-0/" },
    });
  });

  test("a dated portal page names the Defold version current when it was cut; an undated one names none", () => {
    const dir = libraryTypesWithPortalPages(
      [{ page: "dated", refDate: "2024-07-01T00:00:00Z" }, { page: "undated" }],
      { engineReleases: ENGINE_RELEASES },
    );
    expect(pageAt(dir, "/api/github.com/someone/defold-lib-0/dated")?.libraryMeta?.releaseEra).toBe(
      "1.9.0",
    );
    expect(
      pageAt(dir, "/api/github.com/someone/defold-lib-1/undated")?.libraryMeta,
    ).not.toHaveProperty("releaseEra");
  });

  test("the committed portal manifests date every release and tag pin and no commit pin", () => {
    for (const file of ["asset-portal.json", "asset-portal-script-api.json"]) {
      const manifest = JSON.parse(readFileSync(join(REAL_DIRS.dataDir, file), "utf8")) as {
        entries?: { refKind: string | null; refDate?: string }[];
        libraries?: { refKind: string; refDate?: string }[];
      };
      for (const entry of manifest.entries ?? manifest.libraries ?? []) {
        if (entry.refKind === "release" || entry.refKind === "tag") {
          expect(Number.isNaN(Date.parse(entry.refDate ?? ""))).toBe(false);
        } else {
          expect(entry).not.toHaveProperty("refDate");
        }
      }
    }
    const era = /^\d+\.\d+\.\d+$/;
    expect(loadLibraryProvenance(REAL_DIRS)("astar").releaseEra).toMatch(era);
    const pinned = portalListingsFromManifest(REAL_DIRS).filter(
      (listing) => listing.pinKind !== "commit",
    );
    expect(pinned.length).toBeGreaterThan(0);
    for (const listing of pinned) expect(listing.releaseEra).toMatch(era);
  });

  test("a portal doc declaring an engine namespace says it extends that namespace", () => {
    const dir = libraryTypesWithPortalPages([{ page: "lib.gui", namespace: "gui" }]);
    const meta = pageAt(dir, "/api/github.com/someone/defold-lib-0/gui")?.libraryMeta;
    expect(meta?.usage).toBe("ambient");
    expect(meta?.importString).toBe("");
    expect(meta?.globalNamespace).toBe("gui");
    expect(meta?.extendsNamespace).toBe("gui");
  });

  test("a doc with no description leads with the portal description; one with its own keeps it", () => {
    const dir = libraryTypesWithPortalPages([
      { page: "blank" },
      { page: "described", description: "Its own description." },
    ]);
    expect(pageAt(dir, "/api/github.com/someone/defold-lib-0/blank")?.module.description).toBe(
      "Portal description 0.",
    );
    expect(pageAt(dir, "/api/github.com/someone/defold-lib-1/described")?.module.description).toBe(
      "Its own description.",
    );
  });

  test("a portal page renders the TypeScript the data folder's translation store holds for its example", () => {
    const lua = "lib.f()";
    const elements = [
      {
        type: "FUNCTION",
        name: "lib.f",
        description: "",
        parameters: [],
        returnvalues: [],
        examples: `<div class="codehilite"><pre><code class="language-lua">${lua}</code></pre></div>`,
      },
    ];
    const exampleOf = (dir: LibraryDirs) => {
      const fn = pageAt(dir, "/api/github.com/someone/defold-lib-0/lib")?.module.functions.find(
        (candidate) => candidate.name === "lib.f",
      );
      if (!fn) throw new Error("lib.f is missing from the portal page");
      return exampleMarkdownFor(
        fn,
        pageAt(dir, "/api/github.com/someone/defold-lib-0/lib")?.translations,
      );
    };

    const translated = libraryTypesWithPortalPages([{ page: "lib", elements }]);
    const store = { "lib.f": [{ sourceHash: hashExampleSource(lua), ts: "lib.f();" }] };
    writeFileSync(
      join(translated.dataDir, "library-example-translations.json"),
      JSON.stringify(store),
    );
    expect(exampleOf(translated)).toContain(
      "```ts\nlib.f();\n```\n\n```lua original\nlib.f()\n```",
    );

    const untranslated = libraryTypesWithPortalPages([{ page: "lib", elements }]);
    expect(exampleOf(untranslated)).not.toContain("```ts");
  });

  test("a portal page keyed defold- loads at its origin route", () => {
    const dir = libraryTypesWithPortalPages([
      { page: "defold-mpeg", namespace: "mpeg", repo: "https://github.com/Morgerion/defold-mpeg" },
    ]);
    expect(pageAt(dir, "/api/github.com/morgerion/defold-mpeg/mpeg")?.namespace).toBe(
      "defold-mpeg",
    );
  });

  test("a portal page key on an engine, vendored, Defold, native or other portal page throws naming the manifest and the key", () => {
    const load = (dir: LibraryDirs) => () => loadPages(dir);
    expect(
      load(
        libraryTypesWithPortalPages([{ page: "fresh" }], {
          defoldPages: ["pad"],
          nativeNamespaces: ["share"],
        }),
      ),
    ).not.toThrow();
    const collisions: [
      string,
      PortalDocFixture[],
      Parameters<typeof libraryTypesWithPortalPages>[1],
    ][] = [
      ["gui", [{ page: "gui" }], {}],
      ["demo.one", [{ page: "demo.one" }], {}],
      ["pad", [{ page: "pad" }], { defoldPages: ["pad"] }],
      ["share", [{ page: "share" }], { nativeNamespaces: ["share"] }],
      ["twice", [{ page: "twice" }, { page: "twice" }], {}],
    ];
    for (const [key, docs, options] of collisions) {
      expect(load(libraryTypesWithPortalPages(docs, options))).toThrow(
        new RegExp(`asset-portal-script-api\\.json: page "${key.replace(".", "\\.")}"`),
      );
    }
  });
});

describe("the page set", () => {
  const manifestPages = (file: string): string[] =>
    (
      JSON.parse(readFileSync(join(REAL_DIRS.dataDir, file), "utf8")) as {
        libraries: { docs: { page: string }[] }[];
      }
    ).libraries.flatMap((library) => library.docs.map((doc) => doc.page));
  const stems = (dir: string): string[] =>
    readdirSync(dir)
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -".json".length));

  test("is the model's files plus the extension and portal page keys", () => {
    const expected = [
      ...stems(REAL_DIRS.modelDir),
      ...stems(join(REAL_DIRS.modelDir, "native")),
      ...manifestPages("defold-extensions.json"),
      ...manifestPages("asset-portal-script-api.json"),
    ].sort();
    expect(expected.length).toBeGreaterThan(0);
    expect(new Set(expected).size).toBe(expected.length);
    expect(
      loadPages(REAL_DIRS)
        .map((page) => page.namespace)
        .sort(),
    ).toEqual(expected);
  });

  test("every library page is a library-category page", () => {
    for (const page of loadPages(REAL_DIRS)) expect(page.category).toBe("library");
  });

  // druid's library.json names https://github.com/Insality/druid, so its route
  // also shows the owner lowercased.
  test("routes a page by its origin and the namespace it declares, not its page key", () => {
    const routeOf = (key: string) =>
      loadPages(REAL_DIRS).find((page) => page.namespace === key)?.route;
    expect(routeOf("spine.gui")).toBe("/api/github.com/defold/extension-spine/gui");
    expect(routeOf("extension-camera")).toBe("/api/github.com/defold/extension-camera/camera");
    expect(routeOf("druid")).toBe("/api/github.com/insality/druid/druid");
  });

  test("every page and listing route is lowercase and unique", () => {
    const routes = [
      ...loadPages(REAL_DIRS).map((page) => page.route),
      ...untypedListings(REAL_DIRS).map((listing) => listing.route),
    ];
    expect(routes.filter((route) => route !== route.toLowerCase())).toEqual([]);
    expect(routes.length).toBe(new Set(routes).size);
  });

  // Defold docs at the given repos, each written as its own api-doc under its page key.
  function libraryTypesWithDefoldDocs(
    libraries: { repo: string; docs: { namespace: string; page: string }[] }[],
  ): LibraryDirs {
    const root = mkdtempSync(join(tmpdir(), "library-route-collision-"));
    cpSync(FIXTURE_ROOT, root, { recursive: true });
    const dirs = dirsAt(root);
    const apiDoc = join(dirs.dataDir, "defold-extensions", "api-doc");
    mkdirSync(apiDoc, { recursive: true });
    for (const { namespace, page } of libraries.flatMap((library) => library.docs)) {
      writeFileSync(
        join(apiDoc, `${page}.json`),
        JSON.stringify({ info: { namespace, brief: "", description: "" }, elements: [] }),
      );
    }
    writeFileSync(
      join(dirs.dataDir, "defold-extensions.json"),
      JSON.stringify({
        libraries: libraries.map(({ repo, docs }) => ({
          repo,
          ref: "1.0.0",
          refKind: "release",
          license: "MIT",
          description: "",
          docs: docs.map((doc) => ({ path: `api/${doc.page}.script_api`, ...doc })),
        })),
      }),
    );
    return dirs;
  }

  test("two pages whose origin and declared namespace give one route throw naming both repos", () => {
    const pair = "https://github.com/defold/extension-pair";
    expect(() =>
      loadPages(
        libraryTypesWithDefoldDocs([
          {
            repo: pair,
            docs: [
              { namespace: "pair", page: "pair" },
              { namespace: "pair.extra", page: "pair-extra" },
            ],
          },
        ]),
      ),
    ).not.toThrow();
    expect(() =>
      loadPages(
        libraryTypesWithDefoldDocs([
          {
            repo: pair,
            docs: [
              { namespace: "pair", page: "pair.a" },
              { namespace: "pair", page: "pair.b" },
            ],
          },
        ]),
      ),
    ).toThrow(/extension-pair.*extension-pair/);
    expect(() =>
      loadPages(
        libraryTypesWithDefoldDocs([
          {
            repo: "https://github.com/defold/Extension-Twin",
            docs: [{ namespace: "twin", page: "twin" }],
          },
          {
            repo: "https://github.com/defold/extension-twin",
            docs: [{ namespace: "Twin", page: "twin-b" }],
          },
        ]),
      ),
    ).toThrow(/\/api\/github\.com\/defold\/extension-twin\/twin.*Extension-Twin.*extension-twin/);
  });

  test("a page whose library records no origin repo throws naming the page", () => {
    const root = mkdtempSync(join(tmpdir(), "library-route-orphan-"));
    cpSync(FIXTURE_ROOT, root, { recursive: true });
    writeFileSync(
      join(root, "api-doc", "orphan.json"),
      JSON.stringify({ info: { namespace: "orphan", brief: "", description: "" }, elements: [] }),
    );
    expect(() => loadPages(dirsAt(root))).toThrow(/"orphan"/);
  });

  test("a model file of a library with no recorded provenance still gets a page from the fixture", () => {
    expect(loadPages(FIXTURE_DIRS).map((page) => page.namespace)).toContain("demo.one");
  });
});
