import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { resolveTypesPackageRoot } from "./api-registry";
import {
  type DownloadExtensionArchive,
  type ExtensionZip,
  extensionArchiveKey,
} from "./extension-archive";
import { resolveExtensionDeclarations } from "./extension-declarations";
import type { ExtensionDependency } from "./extension-deps";
import { DEFOLD_EXTENSIONS_FILE, EXTENSION_INDEX_SLOTS_FILE } from "./library/library-data";
import { LIBRARY_DATA_DIR } from "./library/package-root";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "extension-declarations-"));
}

function dep(url: string, index = 0): ExtensionDependency {
  return { index, url };
}

const ALPHA = `
- name: alpha
  type: table
  desc: Alpha extension.
  members:
  - name: do_alpha
    type: function
    desc: does alpha
    parameters:
      - name: self
        type: object
        desc: the script self
`;

const BRAVO = `
- name: bravo
  type: table
  desc: Bravo extension.
  members:
  - name: VALUE
    type: number
    desc: a constant
`;

interface FakeArchive {
  entries: string[];
  contents: Record<string, string>;
}

const someBytes: DownloadExtensionArchive = async () => ({
  status: "ok",
  bytes: new TextEncoder().encode("z"),
});
const noDownload: DownloadExtensionArchive = async () => {
  throw new Error("download should not be called");
};

function makeReadZip(
  byKey: Record<string, FakeArchive>,
  reads: string[],
): (zipPath: string) => ExtensionZip {
  return (zipPath: string) => {
    const archive = byKey[basename(dirname(zipPath))];
    if (archive === undefined) {
      throw new Error(`no fake archive for ${zipPath}`);
    }
    return {
      entries: () => archive.entries,
      comment: () => "",
      bytes: () => new Uint8Array(0),
      read: (entry: string) => {
        reads.push(entry);
        const text = archive.contents[entry];
        if (text === undefined) {
          throw new Error(`unexpected read of ${entry}`);
        }
        return text;
      },
    };
  };
}

describe("resolveExtensionDeclarations", () => {
  test("emits one declaration per located .script_api, in sorted path order", async () => {
    const cacheDir = tmp();
    const url = "https://example.com/multi.zip";
    const reads: string[] = [];
    const byKey: Record<string, FakeArchive> = {
      [extensionArchiveKey(url)]: {
        entries: ["ext/api/b.script_api", "ext/api/a.script_api", "ext/readme.md"],
        contents: { "ext/api/a.script_api": ALPHA, "ext/api/b.script_api": BRAVO },
      },
    };
    const bundles = await resolveExtensionDeclarations([dep(url)], {
      cacheDir,
      download: someBytes,
      readZip: makeReadZip(byKey, reads),
    });
    expect(bundles.length).toBe(1);
    expect(bundles[0]?.assetOnly).toBe(false);
    expect(bundles[0]?.declarations.map((d) => d.namespace)).toEqual(["alpha", "bravo"]);
  });

  test("asset-only dependency is reported with an empty declarations list, not thrown", async () => {
    const cacheDir = tmp();
    const url = "https://example.com/asset.zip";
    const reads: string[] = [];
    const byKey: Record<string, FakeArchive> = {
      [extensionArchiveKey(url)]: {
        entries: ["asset/foo.png", "asset/readme.md"],
        contents: {},
      },
    };
    const bundles = await resolveExtensionDeclarations([dep(url)], {
      cacheDir,
      download: someBytes,
      readZip: makeReadZip(byKey, reads),
    });
    expect(bundles.length).toBe(1);
    expect(bundles[0]?.assetOnly).toBe(true);
    expect(bundles[0]?.declarations).toEqual([]);
    expect(reads).toEqual([]);
  });

  test("provenance and url propagate verbatim from the underlying resolveExtensions result", async () => {
    const cacheDir = tmp();
    const url = "https://example.com/once.zip";
    const reads: string[] = [];
    const byKey: Record<string, FakeArchive> = {
      [extensionArchiveKey(url)]: {
        entries: ["a.script_api"],
        contents: { "a.script_api": ALPHA },
      },
    };
    const first = await resolveExtensionDeclarations([dep(url)], {
      cacheDir,
      download: someBytes,
      readZip: makeReadZip(byKey, reads),
    });
    expect(first[0]?.url).toBe(url);
    expect(first[0]?.provenance).toBe("download");

    const second = await resolveExtensionDeclarations([dep(url)], {
      cacheDir,
      download: noDownload,
      readZip: makeReadZip(byKey, reads),
    });
    expect(second[0]?.url).toBe(url);
    expect(second[0]?.provenance).toBe("cache");
  });

  test("two-dependency project maps to two bundles in declared order, reading only located paths", async () => {
    const cacheDir = tmp();
    const url0 = "https://e/0.zip";
    const url1 = "https://e/1.zip";
    const reads: string[] = [];
    const byKey: Record<string, FakeArchive> = {
      [extensionArchiveKey(url0)]: {
        entries: ["ext0/a.script_api", "ext0/readme.md"],
        contents: { "ext0/a.script_api": ALPHA },
      },
      [extensionArchiveKey(url1)]: {
        entries: ["ext1/b.script_api", "ext1/foo.png"],
        contents: { "ext1/b.script_api": BRAVO },
      },
    };
    const bundles = await resolveExtensionDeclarations([dep(url0, 0), dep(url1, 1)], {
      cacheDir,
      download: someBytes,
      readZip: makeReadZip(byKey, reads),
    });
    expect(bundles.map((b) => b.url)).toEqual([url0, url1]);
    expect(bundles[0]?.declarations.map((d) => d.namespace)).toEqual(["alpha"]);
    expect(bundles[1]?.declarations.map((d) => d.namespace)).toEqual(["bravo"]);
    expect(reads).toEqual(["ext0/a.script_api", "ext1/b.script_api"]);
  });

  test("attaches archive .lua module paths as luaModules on an asset-only bundle, wrapper dir stripped", async () => {
    const cacheDir = tmp();
    const url = "https://github.com/owner/libfoo/archive/main.zip";
    const reads: string[] = [];
    const byKey: Record<string, FakeArchive> = {
      [extensionArchiveKey(url)]: {
        entries: [
          "libfoo-main/libfoo/util.lua",
          "libfoo-main/libfoo/core.lua",
          "libfoo-main/README.md",
        ],
        contents: {},
      },
    };
    const bundles = await resolveExtensionDeclarations([dep(url)], {
      cacheDir,
      download: someBytes,
      readZip: makeReadZip(byKey, reads),
    });
    expect(bundles[0]?.assetOnly).toBe(true);
    expect(bundles[0]?.luaModules).toEqual(["libfoo.core", "libfoo.util"]);
    expect(reads).toEqual([]);
  });

  test("attaches luaModules to a .script_api bundle alongside its declarations", async () => {
    const cacheDir = tmp();
    const url = "https://example.com/mixed.zip";
    const reads: string[] = [];
    const byKey: Record<string, FakeArchive> = {
      [extensionArchiveKey(url)]: {
        entries: ["mixed-main/api/alpha.script_api", "mixed-main/lua/helper.lua"],
        contents: { "mixed-main/api/alpha.script_api": ALPHA },
      },
    };
    const bundles = await resolveExtensionDeclarations([dep(url)], {
      cacheDir,
      download: someBytes,
      readZip: makeReadZip(byKey, reads),
    });
    expect(bundles[0]?.assetOnly).toBe(false);
    expect(bundles[0]?.declarations.map((d) => d.namespace)).toEqual(["alpha"]);
    expect(bundles[0]?.luaModules).toEqual(["lua.helper"]);
  });
  test("records each ext.manifest's directory as manifestDirs, archive wrapper stripped", async () => {
    const cacheDir = tmp();
    const url = "https://github.com/selimanac/defold-daabbcc/archive/refs/tags/v3.0.8.zip";
    const reads: string[] = [];
    const byKey: Record<string, FakeArchive> = {
      [extensionArchiveKey(url)]: {
        entries: [
          "defold-daabbcc-3.0.8/daabbcc/ext.manifest",
          "defold-daabbcc-3.0.8/daabbcc/src/extension.cpp",
          "defold-daabbcc-3.0.8/other/nested/ext.manifest",
          "defold-daabbcc-3.0.8/game.project",
        ],
        contents: { "defold-daabbcc-3.0.8/game.project": "[project]\n" },
      },
    };
    const bundles = await resolveExtensionDeclarations([dep(url)], {
      cacheDir,
      download: someBytes,
      readZip: makeReadZip(byKey, reads),
    });
    expect(bundles[0]?.manifestDirs).toEqual(["daabbcc", "other/nested"]);
  });

  test("an archive with no ext.manifest yields no manifestDirs", async () => {
    const cacheDir = tmp();
    const url = "https://github.com/owner/libfoo/archive/main.zip";
    const reads: string[] = [];
    const byKey: Record<string, FakeArchive> = {
      [extensionArchiveKey(url)]: {
        entries: ["libfoo-main/libfoo/core.lua", "libfoo-main/README.md"],
        contents: {},
      },
    };
    const bundles = await resolveExtensionDeclarations([dep(url)], {
      cacheDir,
      download: someBytes,
      readZip: makeReadZip(byKey, reads),
    });
    expect(bundles[0]?.manifestDirs).toEqual([]);
  });
});

const STEAM = `
- name: steam
  type: table
  desc: Steam.
  members:
  - name: friends_get_friend_by_index
    type: function
    desc: Get a friend by index.
    parameters:
      - name: iFriend
        type: number
        desc: Is a index of range [0, GetFriendCount())
`;

describe("resolveExtensionDeclarations index notes", () => {
  const CURATED_STEAM = "https://github.com/defold/extension-steam/archive/refs/tags/3.0.0.zip";

  function steamData({ pages }: { pages: boolean }): string {
    const dir = tmp();
    writeFileSync(
      join(dir, EXTENSION_INDEX_SLOTS_FILE),
      JSON.stringify({
        "steam/steam.friends_get_friend_by_index:param:iFriend": {
          class: "native-0",
          evidence: "fixture",
        },
      }),
    );
    if (pages) {
      writeFileSync(
        join(dir, DEFOLD_EXTENSIONS_FILE),
        JSON.stringify({
          libraries: [
            {
              repo: "https://github.com/defold/extension-steam",
              docs: [{ path: "steam/api/steam.script_api", namespace: "steam", page: "steam" }],
            },
          ],
        }),
      );
    }
    return dir;
  }

  async function steamDeclaration(
    url: string,
    wrapper: string,
    libraryDataDir = steamData({ pages: true }),
  ): Promise<string> {
    const entry = `${wrapper}/steam/api/steam.script_api`;
    const bundles = await resolveExtensionDeclarations([dep(url)], {
      cacheDir: tmp(),
      libraryDataDir,
      download: someBytes,
      readZip: makeReadZip(
        {
          [extensionArchiveKey(url)]: {
            entries: [entry, `${wrapper}/steam/ext.manifest`],
            contents: { [entry]: STEAM },
          },
        },
        [],
      ),
    });
    return bundles[0]?.declarations[0]?.contents ?? "";
  }

  test("a curated extension's classified index names the library", async () => {
    const contents = await steamDeclaration(CURATED_STEAM, "extension-steam-3.0.0");
    expect(contents).toContain(
      "@param iFriend - Is a index of range [0, GetFriendCount()). **0️⃣ 0-based; passed to `steam` unchanged.**",
    );
  });

  test("library data without defold-extensions.json curates nothing", async () => {
    const contents = await steamDeclaration(
      CURATED_STEAM,
      "extension-steam-3.0.0",
      steamData({ pages: false }),
    );
    expect(contents).toContain("@param iFriend - Is a index of range [0, GetFriendCount())");
    expect(contents.includes("based; passed to")).toBe(false);
  });

  test("the same bytes from an uncurated repo carry no note", async () => {
    const contents = await steamDeclaration(
      "https://example.com/steam-fork.zip",
      "extension-steam-3.0.0",
    );
    expect(contents).toContain("@param iFriend - Is a index of range [0, GetFriendCount())");
    expect(contents.includes("based; passed to")).toBe(false);
  });
});

describe("resolveExtensionDeclarations on rive's two-table .script_api", () => {
  const RIVE_URL = "https://github.com/defold/extension-rive/archive/refs/tags/13.1.0.zip";
  const WRAPPER = "extension-rive-13.1.0";

  test("declares each table with its curated index notes and counts the one file", async () => {
    const typesRoot = resolveTypesPackageRoot();
    if (typesRoot === null)
      throw new Error("@defold-typescript/types must resolve in the monorepo");
    const upstream = join(typesRoot, "fixtures", "upstream-extensions");
    const sources = JSON.parse(readFileSync(join(upstream, "sources.json"), "utf8")) as Record<
      string,
      { scriptApi?: string }
    >;
    const scriptApi = sources["github.com/defold/extension-rive@13.1.0"]?.scriptApi;
    if (scriptApi === undefined) throw new Error("no vendored rive .script_api");
    const entry = `${WRAPPER}/defold-rive/api/rive.script_api`;

    const bundles = await resolveExtensionDeclarations([dep(RIVE_URL)], {
      cacheDir: tmp(),
      libraryDataDir: LIBRARY_DATA_DIR,
      download: someBytes,
      readZip: makeReadZip(
        {
          [extensionArchiveKey(RIVE_URL)]: {
            entries: [entry, `${WRAPPER}/defold-rive/ext.manifest`],
            contents: { [entry]: readFileSync(join(upstream, scriptApi), "utf8") },
          },
        },
        [],
      ),
    });

    expect(bundles).toHaveLength(1);
    const bundle = bundles[0];
    expect(bundle?.declarations.map(({ namespace }) => namespace)).toEqual(["rive", "rive.cmd"]);
    expect(bundle?.scriptApiCount).toBe(1);
    const cmd = bundle?.declarations.find(({ namespace }) => namespace === "rive.cmd");
    expect(cmd?.contents).toContain(
      "@param index - Index within the list entry to reference. **0️⃣ 0-based; passed to `rive.cmd` unchanged.**",
    );
  });
});
