import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { RefDoc } from "@defold-typescript/types";
import { scriptApiToFixtureJson, splitTopLevelEntries } from "@defold-typescript/types/cli-runtime";
import { API_DOC_DIR, DEFOLD_EXTENSIONS_FILE } from "./library-data";
import { LIBRARY_DATA_DIR } from "./package-root";
import {
  parseRegistrationVerdicts,
  parseVendoredSources,
  type RegistrationFinding,
  type RegistrationVerdict,
  readerTables,
  readRegisteredTables,
  readRegistrationVerdicts,
  readSurveyLibraries,
  readSurveyPages,
  readVendoredSources,
  registeredFunctions,
  registrationFindings,
  registrationVerdictMismatches,
  type SurveyLibrary,
  surveyRegistrationFindings,
  UPSTREAM_EXTENSIONS_DIR,
  type VendoredSource,
  vendoredSurveyPages,
} from "./registration-parity";

const SOURCES = readVendoredSources(UPSTREAM_EXTENSIONS_DIR);
const SURVEY = readSurveyLibraries(LIBRARY_DATA_DIR);

function surveyed(repo: string): { library: SurveyLibrary; source: VendoredSource } {
  const library = SURVEY.find((entry) => entry.repo === `github.com/defold/${repo}`);
  const source = library === undefined ? undefined : SOURCES[library.key];
  if (library === undefined || source === undefined) {
    throw new Error(`${repo} is not surveyed and vendored`);
  }
  return { library, source };
}

function vendoredTables(repo: string) {
  const { library, source } = surveyed(repo);
  return readRegisteredTables(UPSTREAM_EXTENSIONS_DIR, library.key, source);
}

function raw(): Record<string, Record<string, unknown>> {
  return JSON.parse(readFileSync(join(UPSTREAM_EXTENSIONS_DIR, "sources.json"), "utf8"));
}

function repoOf(key: string): string {
  return key.slice(0, key.lastIndexOf("@"));
}

/** One edit to a mapped vendored file: `from`, which occurs exactly `once` or at
 * least once, replaced by `to`. */
interface VendoredEdit {
  repo: string;
  file: string;
  from: string;
  to: string;
  once: boolean;
}

interface EditedRoot {
  root: string;
  library: SurveyLibrary;
  source: VendoredSource;
  changed: string;
  text: string;
}

/** Runs `run` over a temporary copy of the source's mapped files with one file
 * edited, after checking that the edit leaves the tables and functions the reader
 * reads in that file unchanged. */
function withVendored(
  { repo, file, from, to, once }: VendoredEdit,
  run: (edited: EditedRoot) => void,
): void {
  const { library, source } = surveyed(repo);
  const tables = source.tables ?? [];
  const changed = tables.find((entry) => entry.file.endsWith(`/${file}`))?.file;
  if (changed === undefined) throw new Error(`${file} is not mapped for ${repo}`);
  const committed = readFileSync(join(UPSTREAM_EXTENSIONS_DIR, changed), "utf8");
  const occurrences = committed.split(from).length - 1;
  expect(once ? occurrences === 1 : occurrences > 0).toBe(true);
  const text = committed.replaceAll(from, to);
  expect(readerTables(text, changed)).toEqual(readerTables(committed, changed));
  for (const entry of tables.filter((mapped) => mapped.file === changed)) {
    expect(registeredFunctions(text, changed, entry.table)).toEqual(
      registeredFunctions(committed, changed, entry.table),
    );
  }

  const root = mkdtempSync(join(tmpdir(), "registration-parity-"));
  try {
    for (const entry of tables) {
      const target = join(root, entry.file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(
        target,
        entry.file === changed
          ? text
          : readFileSync(join(UPSTREAM_EXTENSIONS_DIR, entry.file), "utf8"),
      );
    }
    run({ root, library, source, changed, text });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The source as committed and with its mapped tables in reverse order, so a
 * pairing that follows manifest order reads differently between the two. */
function inBothOrders(source: VendoredSource): VendoredSource[] {
  return [source, { ...source, tables: [...(source.tables ?? [])].reverse() }];
}

interface FixtureRoot {
  root: string;
  key: string;
  /** The fixture's path as a manifest entry gives it. */
  file: string;
}

/** Runs `run` over a temporary vendored root holding `text` as the one source file
 * of a fixture extension. */
function withFixture(text: string, run: (fixture: FixtureRoot) => void): void {
  const file = "github.com/defold/extension-fixture/0/src/fixture.cpp";
  const root = mkdtempSync(join(tmpdir(), "registration-parity-fixture-"));
  try {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
    run({ root, key: "github.com/defold/extension-fixture@0", file });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("vendored registration sources", () => {
  test("every survey library with docs is vendored at its survey pin", () => {
    const misses = SURVEY.filter(({ key }) => {
      const entry = SOURCES[key];
      return entry?.tables === undefined && entry?.lua === undefined;
    }).map(({ key, ref }) => {
      const vendored = Object.entries(SOURCES)
        .filter(([other, entry]) => repoOf(other) === repoOf(key) && entry.tables !== undefined)
        .map(([other, entry]) => ({
          ref: other.slice(other.lastIndexOf("@") + 1),
          files: [...new Set((entry.tables ?? []).map(({ file }) => file))],
        }));
      return { repo: repoOf(key), surveyRef: ref, vendored };
    });
    expect(SURVEY.length).toBeGreaterThan(0);
    expect(misses).toEqual([]);
  });

  test("every parity source is a survey pin", () => {
    const pins = new Set(SURVEY.map(({ key }) => key));
    const stale = Object.entries(SOURCES)
      .filter(([, entry]) => entry.tables !== undefined || entry.lua !== undefined)
      .map(([key]) => key)
      .filter((key) => !pins.has(key));
    expect(stale).toEqual([]);
  });

  test("each mapped file's reader tables are exactly the tables the map gives it", () => {
    const mapped = new Map<string, Set<string>>();
    for (const entry of Object.values(SOURCES)) {
      for (const { file, table } of entry.tables ?? []) {
        mapped.set(file, (mapped.get(file) ?? new Set()).add(table));
      }
    }
    expect(mapped.size).toBeGreaterThan(0);
    const mismatches = [...mapped].flatMap(([file, tables]) => {
      const read = readerTables(readFileSync(join(UPSTREAM_EXTENSIONS_DIR, file), "utf8"), file);
      const want = [...tables].sort();
      return JSON.stringify(read) === JSON.stringify(want) ? [] : [{ file, read, mapped: want }];
    });
    expect(mismatches).toEqual([]);
  });

  describe("readVendoredSources refuses a malformed entry, naming its key", () => {
    const adpf = "github.com/defold/extension-adpf@5d64f0249109295d3019e457c5228806050ee871";
    const review = "github.com/defold/extension-review@3.2.3";
    const xsolla = "github.com/defold/extension-xsolla@1.2.0";
    const steam = "github.com/defold/extension-steam@1.15.0";
    const rive = "github.com/defold/extension-rive@13.1.0";
    const imgui = "github.com/defold/extension-imgui@3.1.1";

    function refuse(key: string, change: (entry: Record<string, unknown>) => void): () => void {
      const copy = raw();
      const entry = copy[key];
      if (entry === undefined) throw new Error(`${key} is not in sources.json`);
      change(entry);
      return () => parseVendoredSources(copy, "sources.json");
    }

    test("the committed manifest parses", () => {
      expect(() => parseVendoredSources(raw(), "sources.json")).not.toThrow();
    });

    test("an entry with no scriptApi, no tables and no lua", () => {
      expect(
        refuse(review, (entry) => {
          delete entry.tables;
        }),
      ).toThrow(new RegExp(`${review}.*neither`));
    });

    test("an entry with both tables and lua", () => {
      expect(
        refuse(review, (entry) => {
          entry.lua = "review.lua implements review";
        }),
      ).toThrow(new RegExp(`${review}.*both`));
    });

    test("a mapped file with no digest", () => {
      expect(
        refuse(review, (entry) => {
          entry.sha256 = {};
        }),
      ).toThrow(new RegExp(`${review}.*review/src/review\\.cpp.*digest`));
    });

    test("a scriptApi with neither a registration file nor tables", () => {
      expect(
        refuse(adpf, (entry) => {
          delete entry.tables;
        }),
      ).toThrow(new RegExp(`${adpf}.*neither`));
    });

    test("a scriptApi with both a registration file and tables", () => {
      expect(
        refuse(adpf, (entry) => {
          const [table] = entry.tables as { file: string }[];
          entry.registration = table?.file;
        }),
      ).toThrow(new RegExp(`${adpf}.*both`));
    });

    test("a file vendored under another pin", () => {
      expect(
        refuse(review, (entry) => {
          const tables = entry.tables as { file: string }[];
          entry.tables = tables.map((table) => ({
            ...table,
            file: table.file.replace("/3.2.3/", "/3.2.2/"),
          }));
        }),
      ).toThrow(new RegExp(`${review}.*github\\.com/defold/extension-review/3\\.2\\.3/`));
    });

    test("a lua source that is not text", () => {
      expect(
        refuse(xsolla, (entry) => {
          entry.lua = 1;
        }),
      ).toThrow(new RegExp(`${xsolla}.*lua`));
    });

    test("implementations that are not a list of paths", () => {
      expect(
        refuse(steam, (entry) => {
          entry.implementations = (entry.implementations as string[])[0];
        }),
      ).toThrow(new RegExp(`${steam}.*implementations`));
      expect(
        refuse(steam, (entry) => {
          entry.implementations = [];
        }),
      ).toThrow(new RegExp(`${steam}.*implementations`));
      expect(
        refuse(steam, (entry) => {
          entry.implementations = [1];
        }),
      ).toThrow(new RegExp(`${steam}.*implementations`));
    });

    test("an implementation with no digest", () => {
      expect(
        refuse(steam, (entry) => {
          const digests = entry.sha256 as Record<string, string>;
          for (const path of entry.implementations as string[]) delete digests[path];
        }),
      ).toThrow(new RegExp(`${steam}.*steam/src/steam_apps\\.cpp.*digest`));
    });

    test("an implementation vendored under another pin", () => {
      expect(
        refuse(steam, (entry) => {
          entry.implementations = (entry.implementations as string[]).map((path) =>
            path.replace("/1.15.0/", "/1.14.0/"),
          );
        }),
      ).toThrow(new RegExp(`${steam}.*github\\.com/defold/extension-steam/1\\.15\\.0/`));
    });

    test("implementations with no scriptApi", () => {
      expect(
        refuse(steam, (entry) => {
          delete entry.scriptApi;
        }),
      ).toThrow(new RegExp(`${steam}.*implementations.*scriptApi`));
    });

    test("callbacks that are not a list of paths", () => {
      expect(
        refuse(rive, (entry) => {
          entry.callbacks = (entry.callbacks as string[])[0];
        }),
      ).toThrow(new RegExp(`${rive}.*callbacks`));
      expect(
        refuse(rive, (entry) => {
          entry.callbacks = [];
        }),
      ).toThrow(new RegExp(`${rive}.*callbacks`));
      expect(
        refuse(rive, (entry) => {
          entry.callbacks = [1];
        }),
      ).toThrow(new RegExp(`${rive}.*callbacks`));
    });

    test("a callback file with no digest", () => {
      expect(
        refuse(rive, (entry) => {
          const digests = entry.sha256 as Record<string, string>;
          for (const path of entry.callbacks as string[]) delete digests[path];
        }),
      ).toThrow(new RegExp(`${rive}.*defold-rive/src/script_rive_listeners\\.cpp.*digest`));
    });

    function recordDigestUnder(entry: Record<string, unknown>, path: string, moved: string): void {
      const digests = entry.sha256 as Record<string, string>;
      const digest = digests[path];
      if (digest === undefined) throw new Error(`${path} has no digest to record`);
      digests[moved] = digest;
    }

    test("a callback file vendored under another pin, with its digest recorded", () => {
      const path = (raw()[rive]?.callbacks as string[] | undefined)?.[0];
      if (path === undefined) throw new Error(`${rive} names no callback file`);
      const moved = path.replace("/13.1.0/", "/13.0.0/");
      expect(
        refuse(rive, (entry) => {
          entry.callbacks = [moved];
          recordDigestUnder(entry, path, moved);
        }),
      ).toThrow(
        `${rive} names ${moved}, which is not vendored under its pin github.com/defold/extension-rive/13.1.0/`,
      );
    });

    test("a scriptApi vendored under another pin, with its digest recorded", () => {
      const path = raw()[rive]?.scriptApi as string;
      const moved = path.replace("/13.1.0/", "/13.0.0/");
      expect(
        refuse(rive, (entry) => {
          entry.scriptApi = moved;
          recordDigestUnder(entry, path, moved);
        }),
      ).toThrow(
        `${rive} names ${moved}, which is not vendored under its pin github.com/defold/extension-rive/13.1.0/`,
      );
    });

    test("a registration file vendored under another pin, with its digest recorded", () => {
      const path = raw()[imgui]?.registration as string;
      const moved = path.replace("/3.1.1/", "/3.1.0/");
      expect(
        refuse(imgui, (entry) => {
          entry.registration = moved;
          recordDigestUnder(entry, path, moved);
        }),
      ).toThrow(
        `${imgui} names ${moved}, which is not vendored under its pin github.com/defold/extension-imgui/3.1.1/`,
      );
    });

    test("callbacks with no scriptApi", () => {
      expect(
        refuse(rive, (entry) => {
          delete entry.scriptApi;
        }),
      ).toThrow(new RegExp(`${rive}.*callbacks.*scriptApi`));
    });
  });
});

describe("mapped paths match the C++ that installs them", () => {
  const STALE_INSTALLS = [
    {
      label: "rive.cmd's field renamed",
      repo: "extension-rive",
      file: "defold-rive/src/script_rive_cmd.cpp",
      from: 'lua_setfield(L, -2, "cmd")',
      to: 'lua_setfield(L, -2, "command")',
      once: true,
      table: "ScriptCmdRegister()",
      path: "rive.cmd",
      installed: "*.command",
    },
    {
      label: "crashlytics' field renamed",
      repo: "extension-firebase-crashlytics",
      file: "firebase_crashlytics/src/firebase_crashlytics.cpp",
      from: 'lua_pushstring(L, "crashlytics")',
      to: 'lua_pushstring(L, "crash")',
      once: true,
      table: "LuaInit()",
      path: "firebase.crashlytics",
      installed: "firebase.crash",
    },
    {
      label: "crashlytics' parent renamed",
      repo: "extension-firebase-crashlytics",
      file: "firebase_crashlytics/src/firebase_crashlytics.cpp",
      from: '"firebase"',
      to: '"fb"',
      once: false,
      table: "LuaInit()",
      path: "firebase.crashlytics",
      installed: "fb.crashlytics",
    },
  ];

  test.each(STALE_INSTALLS)(
    "$label: a re-vendor that moves only the install throws naming the file, table, mapped path and install",
    ({ repo, file, from, to, once, table, path, installed }) => {
      withVendored({ repo, file, from, to, once }, ({ root, library, source, changed }) => {
        expect(() => readRegisteredTables(root, library.key, source)).toThrow(
          `registration parity: ${changed} maps ${table} to ${path}, but its C++ installs it as ${installed}.`,
        );
      });
    },
  );

  test("crashlytics stored with lua_setglobal behind its pushed key throws naming the file, the key and the store", () => {
    withVendored(
      {
        repo: "extension-firebase-crashlytics",
        file: "firebase_crashlytics/src/firebase_crashlytics.cpp",
        from: "lua_settable(L, -3);",
        to: 'lua_setglobal(L, "crashlytics");',
        once: true,
      },
      ({ root, library, source, changed, text }) => {
        expect(text).toContain('lua_pushstring(L, "crashlytics")');
        const read = () => readRegisteredTables(root, library.key, source);
        for (const part of [changed, "LuaInit()", "lua_setglobal"]) expect(read).toThrow(part);
      },
    );
  });

  test("a named module mapped to a path other than its name throws", () => {
    const { library, source } = surveyed("extension-spine");
    const gui = source.tables?.find(({ table }) => table === "gui");
    if (gui === undefined) throw new Error("spine maps no gui table");
    const moved: VendoredSource = {
      ...source,
      tables: (source.tables ?? []).map((entry) =>
        entry === gui ? { ...entry, path: "spine.gui" } : entry,
      ),
    };
    expect(() => readRegisteredTables(UPSTREAM_EXTENSIONS_DIR, library.key, moved)).toThrow(
      `registration parity: ${gui.file} maps gui to spine.gui, but its C++ installs it as gui.`,
    );
  });

  test("an install no mapped path claims throws naming it", () => {
    const { library, source } = surveyed("extension-adpf");
    const thermal = source.tables?.find(({ path }) => path === "adpf.thermal");
    if (thermal === undefined) throw new Error("adpf maps no adpf.thermal table");
    const unmapped: VendoredSource = {
      ...source,
      tables: (source.tables ?? []).filter((entry) => entry !== thermal),
    };
    expect(() => readRegisteredTables(UPSTREAM_EXTENSIONS_DIR, library.key, unmapped)).toThrow(
      `registration parity: ${thermal.file} installs LuaInit() as adpf.thermal, which sources.json does not map.`,
    );
  });

  const METHOD_TABLES = [
    'static const luaL_reg A_methods[] = { {"start", A_Start}, {0, 0} };',
    'static const luaL_reg B_methods[] = { {"stop", B_Stop}, {0, 0} };',
  ].join("\n");

  function serviceSource(file: string): VendoredSource {
    return {
      tables: [
        { file, table: "Register()", path: "a.service" },
        { file, table: "Register()", path: "b.service" },
      ],
      sha256: {},
    };
  }

  test("two installs known only by the same field throw naming both candidates, whatever the manifest order", () => {
    const text = `${METHOD_TABLES}
static void Register(lua_State* L)
{
    lua_getglobal(L, "a");
    lua_newtable(L);
    luaL_register(L, 0, A_methods);
    lua_setfield(L, -2, "service");
    lua_pop(L, 1);
    lua_getglobal(L, "b");
    lua_newtable(L);
    luaL_register(L, 0, B_methods);
    lua_setfield(L, -2, "service");
    lua_pop(L, 1);
}
`;
    withFixture(text, ({ root, key, file }) => {
      for (const ordered of inBothOrders(serviceSource(file))) {
        expect(() => readRegisteredTables(root, key, ordered)).toThrow(
          `registration parity: ${file} installs Register() as *.service, which matches more than one path sources.json maps: a.service, b.service.`,
        );
      }
    });
  });

  test("rive.cmd's one field-only install with a second mapped path ending in its field throws naming both", () => {
    const { library, source } = surveyed("extension-rive");
    const cmd = source.tables?.find(({ path }) => path === "rive.cmd");
    if (cmd === undefined) throw new Error("rive maps no rive.cmd table");
    const extra: VendoredSource = {
      ...source,
      tables: [...(source.tables ?? []), { ...cmd, path: "extra.cmd" }],
    };
    for (const ordered of inBothOrders(extra)) {
      expect(() => readRegisteredTables(UPSTREAM_EXTENSIONS_DIR, library.key, ordered)).toThrow(
        `registration parity: ${cmd.file} installs ScriptCmdRegister() as *.cmd, which matches more than one path sources.json maps: extra.cmd, rive.cmd.`,
      );
    }
  });

  test("an install whose store names its parent claims its path before a field-only install picks", () => {
    const text = `${METHOD_TABLES}
static void Register(lua_State* L)
{
    lua_newtable(L);
    luaL_register(L, 0, B_methods);
    lua_setfield(L, -2, "service");
    lua_getglobal(L, "a");
    lua_pushstring(L, "service");
    lua_newtable(L);
    luaL_register(L, 0, A_methods);
    lua_settable(L, -3);
    lua_pop(L, 1);
}
`;
    withFixture(text, ({ root, key, file }) => {
      for (const ordered of inBothOrders(serviceSource(file))) {
        const read = Object.fromEntries(
          readRegisteredTables(root, key, ordered).map(({ path, functions, install }) => [
            path,
            { functions, install },
          ]),
        );
        expect(read).toEqual({
          "a.service": { functions: ["start"], install: { field: "service", parent: "a" } },
          "b.service": { functions: ["stop"], install: { field: "service" } },
        });
      }
    });
  });

  test("each adpf plain-table path carries its own call's luaL_reg entries as written, whatever the manifest order", () => {
    const { library, source } = surveyed("extension-adpf");
    for (const ordered of inBothOrders(source)) {
      const read = Object.fromEntries(
        readRegisteredTables(UPSTREAM_EXTENSIONS_DIR, library.key, ordered).map(
          ({ path, entries }) => [path, entries],
        ),
      );
      expect(read).toEqual({
        "adpf.hint": [
          { name: "init", text: '{"init", PerformanceHint_Init}' },
          {
            name: "update_target_fps",
            text: '{"update_target_fps", PerformanceHint_UpdateTargetFPS}',
          },
        ],
        "adpf.thermal": [
          { name: "init", text: '{"init", Thermal_Init}' },
          { name: "get_headroom", text: '{"get_headroom", Thermal_GetHeadroom}' },
          { name: "get_status", text: '{"get_status", Thermal_GetStatus}' },
        ],
      });
    }
  });
});

describe("vendoredSurveyPages selects the pages lowered from the vendored .script_api", () => {
  const key = "github.com/defold/extension-fixture@0";
  const scriptApi = "github.com/defold/extension-fixture/0/fixture/api/fixture.script_api";
  const registration = "github.com/defold/extension-fixture/0/fixture/src/fixture.cpp";
  const SCRIPT_API = [
    "- name: fixture",
    "  type: table",
    "  desc: The fixture module.",
    "",
    "  members:",
    "  - name: start",
    "    type: function",
    "    desc: Starts the fixture.",
    "",
    "- name: fixture.sub",
    "  type: table",
    "  desc: The fixture's sub table.",
    "",
    "  members:",
    "  - name: stop",
    "    type: function",
    "    desc: Stops the fixture.",
    "",
  ].join("\n");

  const vendored = {
    page: "fixture",
    namespace: "fixture",
    path: "fixture/api/fixture.script_api",
  };
  const second = {
    page: "fixture.sub",
    namespace: "fixture.sub",
    path: "fixture/api/fixture.script_api",
  };
  const sibling = {
    page: "fixture.gui",
    namespace: "fixture.sub",
    path: "fixture/api/fixture_gui.script_api",
  };

  /** Lowers the survey pages `docs` lists for the fixture extension, whose vendored
   * source holds only `fixture.script_api`, and reads each page's namespace and
   * function names. */
  function lowerSurvey(docs: SurveyLibrary["docs"]) {
    const root = mkdtempSync(join(tmpdir(), "registration-parity-pages-"));
    try {
      const upstream = join(root, "upstream");
      const data = join(root, "data");
      mkdirSync(dirname(join(upstream, scriptApi)), { recursive: true });
      writeFileSync(join(upstream, scriptApi), SCRIPT_API);
      writeFileSync(
        join(upstream, "sources.json"),
        JSON.stringify({
          [key]: {
            scriptApi,
            tables: [{ file: registration, table: "fixture", path: "fixture" }],
            sha256: { [scriptApi]: "0", [registration]: "0" },
          },
        }),
      );
      mkdirSync(data, { recursive: true });
      writeFileSync(
        join(data, DEFOLD_EXTENSIONS_FILE),
        JSON.stringify({
          libraries: [{ repo: "https://github.com/defold/extension-fixture", ref: "0", docs }],
        }),
      );
      return vendoredSurveyPages(upstream, data, {
        scriptApiToFixtureJson,
        splitTopLevelEntries,
      }).map(({ page, doc }) => ({
        page,
        namespace: doc.info.namespace,
        functions: (doc as unknown as RefDoc).elements
          .filter(({ type }) => type === "FUNCTION")
          .map(({ name }) => name),
      }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  test("a page lowered from another of the library's files is left out, even one sharing a vendored namespace", () => {
    expect(lowerSurvey([vendored, second, sibling])).toEqual([
      { page: "fixture", namespace: "fixture", functions: ["fixture.start"] },
      { page: "fixture.sub", namespace: "fixture.sub", functions: ["fixture.sub.stop"] },
    ]);
  });

  test("a vendored .script_api no page is lowered from throws naming the source and the file", () => {
    expect(() => lowerSurvey([sibling])).toThrow(
      `registration parity: ${key} vendors fixture/api/fixture.script_api, which no survey page of it is lowered from.`,
    );
  });

  test("a library listed with no pages whose .script_api is vendored throws the no-page error", () => {
    expect(() => lowerSurvey([])).toThrow(
      `registration parity: ${key} vendors fixture/api/fixture.script_api, which no survey page of it is lowered from.`,
    );
  });

  test("a page lowered from the vendored file whose namespace the file does not declare throws naming it", () => {
    const extra = {
      page: "fixture.extra",
      namespace: "fixture.extra",
      path: "fixture/api/fixture.script_api",
    };
    expect(() => lowerSurvey([vendored, second, sibling, extra])).toThrow(
      `registration parity: page fixture.extra is the fixture.extra table, which ${scriptApi} does not declare.`,
    );
  });
});

describe("registration findings", () => {
  test("the survey's findings are exactly the recorded verdicts", () => {
    const findings = surveyRegistrationFindings(UPSTREAM_EXTENSIONS_DIR, LIBRARY_DATA_DIR);
    expect(findings.length).toBeGreaterThan(0);
    expect(registrationVerdictMismatches(findings, readRegistrationVerdicts())).toEqual([]);
  });

  test("a finding belongs to the page whose namespace is its longest dot-boundary prefix", () => {
    const { library } = surveyed("extension-rive");
    const pages = readSurveyPages(LIBRARY_DATA_DIR, library);
    expect(pages.map(({ page }) => page)).toEqual(["rive", "rive.cmd"]);
    const name = "rive.cmd.requestStateMachineNames";
    expect(pages[1]?.functions).toContain(name);
    const undocumented = pages.map((page) =>
      page.page === "rive.cmd"
        ? { ...page, functions: page.functions.filter((documented) => documented !== name) }
        : page,
    );
    expect(
      registrationFindings(undocumented, vendoredTables("extension-rive")).filter(
        (finding) => finding.name === name,
      ),
    ).toEqual([
      {
        key: `rive.cmd:undocumented:${name}`,
        kind: "undocumented",
        page: "rive.cmd",
        name,
        files: ["defold-rive/src/script_rive_cmd.cpp"],
      },
    ]);
  });

  test("an entry guarded narrower than its table is a conditional finding carrying its guard and doc", () => {
    const { library } = surveyed("extension-firebase-crashlytics");
    const name = "firebase.crashlytics.test_java_crash";
    const doc = JSON.parse(
      readFileSync(
        join(LIBRARY_DATA_DIR, "defold-extensions", API_DOC_DIR, "firebase-crashlytics.json"),
        "utf8",
      ),
    ) as RefDoc;
    const description = doc.elements.find((element) => element.name === name)?.description;
    if (description === undefined) throw new Error(`${name} is not documented`);
    expect(
      registrationFindings(
        readSurveyPages(LIBRARY_DATA_DIR, library),
        vendoredTables("extension-firebase-crashlytics"),
      ),
    ).toEqual([
      {
        key: `firebase-crashlytics:conditional:${name}`,
        kind: "conditional",
        page: "firebase-crashlytics",
        name,
        files: ["firebase_crashlytics/src/firebase_crashlytics.cpp"],
        condition: "defined(DM_PLATFORM_ANDROID)",
        description,
      },
    ]);
  });

  test.each([
    {
      repo: "extension-firebase-crashlytics",
      key: "firebase-crashlytics:conditional:firebase.crashlytics.test_java_crash",
      quote: "Android only.",
    },
    {
      repo: "extension-push",
      key: "push:unregistered:push.set_badge_count",
      quote: "This function is only available on iOS.",
    },
  ])(
    "$key: an accepted verdict reds once its doc quote is cut from the description",
    ({ repo, key, quote }) => {
      const { library } = surveyed(repo);
      const [page, , name] = key.split(":") as [string, string, string];
      const pages = readSurveyPages(LIBRARY_DATA_DIR, library);
      expect(pages.find((entry) => entry.page === page)?.descriptions[name]).toContain(quote);
      const cut = pages.map((entry) => {
        const description = entry.descriptions[name];
        return description === undefined
          ? entry
          : {
              ...entry,
              descriptions: { ...entry.descriptions, [name]: description.replace(quote, "") },
            };
      });
      const verdicts = Object.fromEntries(
        Object.entries(readRegistrationVerdicts()).filter(([recorded]) =>
          recorded.startsWith(`${page}:`),
        ),
      );
      expect(verdicts[key]?.doc).toBe(quote);
      expect(
        registrationVerdictMismatches(registrationFindings(cut, vendoredTables(repo)), verdicts),
      ).toEqual([`${key}: doc quote "${quote}" is not in its description`]);
    },
  );

  describe("registrationVerdictMismatches holds a verdict to the finding it was judged on", () => {
    const key = "a:conditional:a.f";
    const finding: RegistrationFinding = {
      key,
      kind: "conditional",
      page: "a",
      name: "a.f",
      files: ["a/src/a.cpp"],
      condition: "defined(DM_PLATFORM_ANDROID)",
      description: "Does f. Android only.",
    };
    const verdict: RegistrationVerdict = {
      verdict: "accepted",
      reason: "registered only on Android, which the doc states",
      files: ["a/src/a.cpp"],
      condition: "defined(DM_PLATFORM_ANDROID)",
      doc: "Android only.",
    };

    test("a verdict that matches its finding leaves nothing", () => {
      expect(registrationVerdictMismatches([finding], { [key]: verdict })).toEqual([]);
    });

    test.each([
      ["a finding with no verdict", [finding], {}, `${key}: no verdict recorded`],
      [
        "a verdict with no finding",
        [],
        { [key]: verdict },
        `${key}: verdict recorded with no finding`,
      ],
      [
        "different files",
        [finding],
        { [key]: { ...verdict, files: ["a/src/b.cpp"] } },
        `${key}: files a/src/a.cpp recorded as a/src/b.cpp`,
      ],
      [
        "a different condition",
        [finding],
        { [key]: { ...verdict, condition: "defined(DM_PLATFORM_IOS)" } },
        `${key}: condition defined(DM_PLATFORM_ANDROID) recorded as defined(DM_PLATFORM_IOS)`,
      ],
    ] as [string, RegistrationFinding[], Record<string, RegistrationVerdict>, string][])(
      "%s is one line",
      (_, findings, verdicts, line) => {
        expect(registrationVerdictMismatches(findings, verdicts)).toEqual([line]);
      },
    );
  });

  test("a guard on one plain-table call's entry is a finding at that call's path only, uncancelled by another call's same-named entry", () => {
    const name = "adpf.hint.init";
    withVendored(
      {
        repo: "extension-adpf",
        file: "adpf/src/adpf.cpp",
        from: '{"init", PerformanceHint_Init},',
        to: '#if defined(ADPF_HINT)\n\t{"init", PerformanceHint_Init},\n#endif',
        once: true,
      },
      ({ root, library, source }) => {
        const pages = readSurveyPages(LIBRARY_DATA_DIR, library);
        const description = pages.find(({ page }) => page === "adpf")?.descriptions[name];
        if (description === undefined) throw new Error(`${name} is not documented`);
        for (const ordered of inBothOrders(source)) {
          expect(
            registrationFindings(pages, readRegisteredTables(root, library.key, ordered)),
          ).toEqual([
            {
              key: `adpf:conditional:${name}`,
              kind: "conditional",
              page: "adpf",
              name,
              files: ["adpf/src/adpf.cpp"],
              condition: "defined(ADPF_HINT)",
              description,
            },
          ]);
        }
      },
    );
  });

  test("each plain-table path is compared with the functions of its own call", () => {
    const { library, source } = surveyed("extension-adpf");
    const from = "adpf.thermal.get_status";
    const to = "adpf.hint.get_status";
    const committed = readSurveyPages(LIBRARY_DATA_DIR, library);
    expect(committed.flatMap(({ functions }) => functions)).toContain(from);
    const moved = committed.map((page) => {
      const description = page.descriptions[from];
      if (description === undefined) return page;
      const descriptions: Record<string, string> = { ...page.descriptions, [to]: description };
      delete descriptions[from];
      return {
        ...page,
        functions: page.functions.map((documented) => (documented === from ? to : documented)),
        descriptions,
      };
    });
    for (const ordered of inBothOrders(source)) {
      expect(
        registrationFindings(
          moved,
          readRegisteredTables(UPSTREAM_EXTENSIONS_DIR, library.key, ordered),
        ).map(({ key, files }) => ({ key, files })),
      ).toEqual([
        { key: `adpf:undocumented:${from}`, files: ["adpf/src/adpf.cpp"] },
        { key: `adpf:unregistered:${to}`, files: ["adpf/src/adpf.cpp"] },
      ]);
    }
  });

  test("a documented function under a path no table covers is unregistered", () => {
    const library = SURVEY.find(({ repo }) => repo === "github.com/defold/extension-adpf");
    if (library === undefined) throw new Error("adpf is not in the survey");
    const source = SOURCES[library.key] as VendoredSource;
    const pages = readSurveyPages(LIBRARY_DATA_DIR, library).map((page) => ({
      ...page,
      functions: [...page.functions, "adpf.cool.init"],
    }));
    expect(
      registrationFindings(
        pages,
        readRegisteredTables(UPSTREAM_EXTENSIONS_DIR, library.key, source),
      ),
    ).toEqual([
      {
        key: "adpf:unregistered:adpf.cool.init",
        kind: "unregistered",
        page: "adpf",
        name: "adpf.cool.init",
        files: [],
      },
    ]);
  });

  describe("parseRegistrationVerdicts refuses a verdict it cannot hold, naming the key", () => {
    const key = "review:undocumented:review.isSupported";
    const accepted: RegistrationVerdict = {
      verdict: "accepted",
      reason: "camelCase alias",
      files: ["review/src/review.cpp"],
    };

    const conditional: RegistrationVerdict = {
      verdict: "accepted",
      reason: "registered only on Android, which the doc states",
      files: ["a/src/a.cpp"],
      condition: "defined(DM_PLATFORM_ANDROID)",
      doc: "Android only.",
    };

    test("a well-formed accepted, open and conditional verdict parse", () => {
      const verdicts: Record<string, RegistrationVerdict> = {
        [key]: accepted,
        "a:unregistered:a.b": { verdict: "open", files: [] },
        "a:conditional:a.f": conditional,
        "a:conditional:a.g": { verdict: "open", files: [], condition: "defined(X)" },
      };
      expect(parseRegistrationVerdicts(verdicts, "v.json")).toEqual(verdicts);
    });

    test.each([
      [
        "a kind other than unregistered, undocumented or conditional",
        "a:missing:a.f",
        { verdict: "open", files: [] },
        "kind",
      ],
      [
        "a conditional verdict with no condition",
        "a:conditional:a.f",
        { ...conditional, condition: undefined },
        "condition",
      ],
      [
        "a condition on another kind",
        "a:undocumented:a.f",
        { verdict: "open", files: [], condition: "defined(X)" },
        "condition",
      ],
      [
        "an accepted conditional verdict with no doc",
        "a:conditional:a.f",
        { ...conditional, doc: undefined },
        "doc",
      ],
      ["an empty doc", "a:unregistered:a.f", { ...accepted, doc: "" }, "doc"],
    ])("%s", (_, verdictKey, entry, problem) => {
      expect(() => parseRegistrationVerdicts({ [verdictKey]: entry }, "v.json")).toThrow(
        new RegExp(`${verdictKey}.*${problem}`),
      );
    });

    test("a kind other than accepted or open", () => {
      expect(() =>
        parseRegistrationVerdicts({ [key]: { ...accepted, verdict: "manual" } }, "v.json"),
      ).toThrow(new RegExp(`${key}.*accepted or open`));
    });

    test("an accepted verdict with no reason", () => {
      expect(() =>
        parseRegistrationVerdicts({ [key]: { verdict: "accepted", files: [] } }, "v.json"),
      ).toThrow(new RegExp(`${key}.*reason`));
    });

    test("a verdict with no files", () => {
      expect(() => parseRegistrationVerdicts({ [key]: { verdict: "open" } }, "v.json")).toThrow(
        new RegExp(`${key}.*files`),
      );
    });
  });
});
