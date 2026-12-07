import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  applyScriptApiCorrections,
  type RefDoc,
  type RefDocElement,
  type RefDocFunctionElement,
  SCRIPT_API_CORRECTIONS,
  type ScriptApiAddition,
  type ScriptApiCorrection,
  type ScriptApiReplacement,
  scriptApiSignature,
  scriptApiSurface,
  scriptApiTableDocs,
} from "@defold-typescript/types";
import { scriptApiTablesToFixtureJson } from "@defold-typescript/types/cli-runtime";
import { LIBRARY_DATA_DIR } from "./package-root";
import type { RegistrationEntry } from "./parse-native-registration";
import {
  type MappedTable,
  readerTables,
  readRegisteredTables,
  readVendoredSources,
  UPSTREAM_EXTENSIONS_DIR as UPSTREAM,
  type VendoredSource,
  vendoredSurveyPages,
} from "./registration-parity";

const SOURCES = readVendoredSources(UPSTREAM);

// The sources a correction entry can list: those with a `.script_api`. Each is
// measured against the C++ that registers it, its survey `tables` or else its one
// `registration` file.
const CORRECTION_SOURCES: [string, VendoredSource & { scriptApi: string }][] = Object.entries(
  SOURCES,
).flatMap(([key, entry]) => {
  const { scriptApi } = entry;
  return scriptApi === undefined ? [] : [[key, { ...entry, scriptApi }]];
});

function read(path: string): string {
  return readFileSync(join(UPSTREAM, path), "utf8");
}

// Each top-level table of a source's `.script_api`, lowered on its own, as the
// survey lowers it: rive's one file declares both `rive` and `rive.cmd`.
function rawDocs(key: string): RefDoc[] {
  return scriptApiTableDocs(read(source(key).scriptApi));
}

function source(key: string): VendoredSource & { scriptApi: string } {
  const entry = CORRECTION_SOURCES.find(([candidate]) => candidate === key)?.[1];
  if (entry === undefined) {
    throw new Error(`${key} is not vendored in sources.json with a scriptApi`);
  }
  return entry;
}

interface RegisteringTable {
  /** The vendored file, relative to the vendored root. */
  file: string;
  /** The Lua path a game reaches the table by. */
  path: string;
  functions: string[];
  /** Each `luaL_reg` entry the table registers, as written. */
  entries: RegistrationEntry[];
}

// A survey pin's tables come from its manifest map; any other source's one
// registration file must read as one table, reached by its own name. Both are read
// the way the parity gate reads them, so each path carries its own table's entries.
function registeringTables(key: string, entry: VendoredSource): RegisteringTable[] {
  const tables = entry.tables ?? [registrationTable(key, entry)];
  const prefix = `${key.replace(/@([^@]+)$/, "/$1")}/`;
  return readRegisteredTables(UPSTREAM, key, { ...entry, tables }).map(
    ({ file, path, functions, entries }) => ({
      file: `${prefix}${file}`,
      path,
      functions,
      entries,
    }),
  );
}

function registrationTable(key: string, entry: VendoredSource): MappedTable {
  const file = entry.registration;
  if (file === undefined) throw new Error(`${key} names no registering C++`);
  const tables = readerTables(read(file), file);
  const [table] = tables;
  if (table === undefined || tables.length > 1) {
    throw new Error(`${file} reads as ${tables.join(", ") || "no table"}, not exactly one table`);
  }
  return { file, table, path: table };
}

function registeredPaths(key: string): Set<string> {
  return new Set(
    registeringTables(key, source(key)).flatMap(({ path, functions }) =>
      functions.map((name) => `${path}.${name}`),
    ),
  );
}

function isFunction(element: RefDocElement): element is RefDocFunctionElement {
  return element.type === "FUNCTION";
}

function vendoredFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory()
      ? vendoredFiles(path)
      : [relative(UPSTREAM, path).replace(/\\/g, "/")];
  });
}

const REGISTERED = /^\{\s*"(\w+)",\s*(\w+)\s*\}$/;

function cFunctionSignature(name: string): string {
  return `\\b(?:static\\s+)?int\\s+${name}\\s*\\(\\s*lua_State\\s*\\*\\s*L\\s*\\)\\s*\\{`;
}

// The definition of `[static] int <name>(lua_State* L)`, up to the first line
// that is its signature line's own indentation followed by `}`, so a function
// indented inside a namespace ends at its own brace; `undefined` when the text
// defines no such function. A prototype ends in `;`, not `{`, so it is never
// taken for the body.
function findCFunctionBody(text: string, name: string): string | undefined {
  const start = text.search(new RegExp(cFunctionSignature(name)));
  if (start < 0) return undefined;
  const lineStart = text.lastIndexOf("\n", start) + 1;
  const indent = /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? "";
  const end = text.slice(start).search(new RegExp(`\\r?\\n${indent}\\}`));
  if (end < 0) throw new Error(`C function ${name} has no closing brace at its own indentation`);
  return text.slice(start, start + end);
}

// How many `int <name>(lua_State* L) {` definitions a body holds: one when it is
// bounded by its own closing brace.
function cFunctionSignatures(body: string): number {
  return body.match(new RegExp(cFunctionSignature("\\w+"), "g"))?.length ?? 0;
}

function cFunctionBody(text: string, name: string): string {
  const body = findCFunctionBody(text, name);
  if (body === undefined) throw new Error(`no C function ${name}`);
  return body;
}

// The C function a registering file binds: defined in that file, or else in
// exactly one of the source's vendored `implementations`.
function boundBody(
  key: string,
  vendored: VendoredSource,
  file: string,
  cName: string,
): { file: string; body: string } | string {
  const own = findCFunctionBody(read(file), cName);
  if (own !== undefined) return { file, body: own };
  const defining = (vendored.implementations ?? []).flatMap((implementation) => {
    const body = findCFunctionBody(read(implementation), cName);
    return body === undefined ? [] : [{ file: implementation, body }];
  });
  const [only] = defining;
  if (only === undefined || defining.length > 1) {
    return `${cName} is defined in neither ${file} nor exactly one implementation of ${key} (found ${defining.length})`;
  }
  return only;
}

// Where a replace or add entry's evidence at one source falls short. The quoted
// entry must be one the table its Lua path maps to registers, word for word, and
// each quoted body line must occur in the C function that entry binds. A file
// that fills several tables is never searched whole, since another table's entry
// for the same name binds another C function.
function evidenceProblems(
  entry: ScriptApiReplacement | ScriptApiAddition,
  key: string,
  vendored: VendoredSource = source(key),
): string[] {
  const { name, binding } = entry;
  const dot = name.lastIndexOf(".");
  const parent = dot === -1 ? "" : name.slice(0, dot);
  const leaf = name.slice(dot + 1);
  const match = REGISTERED.exec(binding.registered);
  if (match === null || match[1] !== leaf) {
    return [`${name}: ${binding.registered} does not register ${leaf}`];
  }
  const cName = match[2] as string;
  const tables = registeringTables(key, vendored).filter(({ path }) => path === parent);
  if (tables.length === 0) return [`${name}: no table of ${key} is mapped to ${parent}`];
  return tables.flatMap(({ file, entries }) => {
    if (!entries.some((each) => each.name === leaf && each.text === binding.registered)) {
      return [`${name}: ${parent} in ${file} has no entry ${binding.registered}`];
    }
    const bound = boundBody(key, vendored, file, cName);
    if (typeof bound === "string") return [`${name}: ${bound}`];
    const signatures = cFunctionSignatures(bound.body);
    if (signatures !== 1) {
      return [
        `${name}: the body read for ${cName} in ${bound.file} holds ${signatures} C functions`,
      ];
    }
    return binding.body
      .filter((line) => !bound.body.includes(line))
      .map((line) => `${name}: ${cName} in ${bound.file} does not contain ${line}`);
  });
}

function entryLabel(entry: ScriptApiCorrection): string {
  if (entry.kind === "drop") return `drop ${entry.upstream.join(" | ")}`;
  return entry.kind === "add" ? `add ${entry.name}` : entry.name;
}

function entrySignatures(entry: ScriptApiCorrection): string[] {
  if (entry.kind === "drop") return [];
  return entry.calls.map(({ parameters, returnvalues }) =>
    scriptApiSignature({
      type: "FUNCTION",
      name: entry.name,
      description: "",
      parameters,
      returnvalues,
    }),
  );
}

describe("vendored upstream extension copies", () => {
  test("every vendored file is recorded in sources.json", () => {
    const recorded = Object.values(SOURCES).flatMap(({ sha256 }) => Object.keys(sha256));
    expect(
      vendoredFiles(UPSTREAM)
        .filter((path) => path !== "sources.json")
        .sort(),
    ).toEqual(recorded.sort());
    for (const [key, entry] of Object.entries(SOURCES)) {
      const { scriptApi, registration, tables, implementations, callbacks, sha256 } = entry;
      const named = new Set([
        scriptApi,
        registration,
        ...(tables ?? []).map(({ file }) => file),
        ...(implementations ?? []),
        ...(callbacks ?? []),
      ]);
      named.delete(undefined);
      expect({ key, digests: Object.keys(sha256).sort() }).toEqual({
        key,
        digests: [...named].sort() as string[],
      });
    }
  });

  // A red is never re-baselined: re-vendor the copy and re-triage every entry
  // that lists it.
  test("every vendored file matches its recorded digest", () => {
    for (const { sha256 } of Object.values(SOURCES)) {
      for (const [path, digest] of Object.entries(sha256)) {
        const actual = createHash("sha256")
          .update(readFileSync(join(UPSTREAM, path)))
          .digest("hex");
        expect({ path, digest: actual }).toEqual({ path, digest });
      }
    }
  });
});

describe("corrected vendored docs", () => {
  for (const [key, { scriptApi }] of CORRECTION_SOURCES) {
    test(`${key} declares only functions its C++ registers, at the path it registers them, table by table`, () => {
      const registered = registeredPaths(key);
      const docs = scriptApiTablesToFixtureJson(read(scriptApi)).map(
        (json) => JSON.parse(json) as RefDoc,
      );
      const declared = docs.flatMap((doc) =>
        doc.elements.filter(isFunction).map(({ name }) => name),
      );
      expect(declared.length).toBeGreaterThan(0);
      expect(declared.filter((name) => !registered.has(name))).toEqual([]);
    });
  }
});

describe("SCRIPT_API_CORRECTIONS", () => {
  test("every entry applies to the raw lowering of one table of every source it lists", () => {
    for (const entry of SCRIPT_API_CORRECTIONS) {
      for (const key of entry.sources) {
        const docs = rawDocs(key);
        const applying = docs.filter((raw) =>
          applyScriptApiCorrections(raw).applied.includes(entry),
        );
        expect({ entry: entryLabel(entry), key, tables: applying.length }).toEqual({
          entry: entryLabel(entry),
          key,
          tables: 1,
        });
        if (entry.kind !== "add") continue;
        const pinned = docs.filter((raw) => entry.surfaces.includes(scriptApiSurface(raw)));
        expect({
          entry: entryLabel(entry),
          key,
          surfacePinned: pinned.length,
          documented: docs.some((raw) => raw.elements.some(({ name }) => name === entry.name)),
        }).toEqual({ entry: entryLabel(entry), key, surfacePinned: 1, documented: false });
      }
    }
  });

  test("every add entry names a function each source it lists registers, at that path", () => {
    const additions = SCRIPT_API_CORRECTIONS.filter(
      (entry): entry is ScriptApiAddition => entry.kind === "add",
    );
    expect(additions.length).toBeGreaterThan(0);
    const unregistered = additions.flatMap((entry) =>
      entry.sources
        .filter((key) => !registeredPaths(key).has(entry.name))
        .map((key) => `${key}: ${entry.name}`),
    );
    expect(unregistered).toEqual([]);
  });

  test("every vendored source is listed by some entry", () => {
    const listed = new Set(SCRIPT_API_CORRECTIONS.flatMap((entry) => entry.sources));
    expect(CORRECTION_SOURCES.map(([key]) => key).filter((key) => !listed.has(key))).toEqual([]);
  });

  test("no drop entry names a function a listed source registers", () => {
    const registered = SCRIPT_API_CORRECTIONS.flatMap((entry) =>
      entry.kind !== "drop"
        ? []
        : entry.sources.flatMap((key) => {
            const paths = registeredPaths(key);
            return entry.upstream
              .map((pin) => pin.slice(0, pin.indexOf("(")))
              .filter((name) => paths.has(name))
              .map((name) => `${key}: ${name}`);
          }),
    );
    expect(SCRIPT_API_CORRECTIONS.some((entry) => entry.kind === "drop")).toBe(true);
    expect(registered).toEqual([]);
  });

  // Evidence provenance only: the quoted lines occur in the bound C function. It
  // never compares an entry's `calls` with that function; the binding signature
  // review defined on SCRIPT_API_CORRECTIONS covers the signatures.
  test("every replace and add entry's evidence occurs in the C function its registered name binds", () => {
    const checked = { replace: 0, add: 0 };
    const problems = SCRIPT_API_CORRECTIONS.flatMap((entry) =>
      entry.kind === "drop"
        ? []
        : entry.sources.flatMap((key) => {
            checked[entry.kind]++;
            return evidenceProblems(entry, key);
          }),
    );
    expect(checked.replace).toBeGreaterThan(0);
    expect(checked.add).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  test("evidence for a C function outside the registering file is read from the one implementation that defines it", () => {
    const entry = SCRIPT_API_CORRECTIONS.find(
      (candidate): candidate is ScriptApiAddition =>
        candidate.kind === "add" && candidate.name === "steam.apps_is_subscribed_app",
    );
    const key = entry?.sources[0];
    if (entry === undefined || key === undefined) {
      throw new Error("steam.apps_is_subscribed_app has no add entry");
    }
    const vendored = source(key);
    const registering = registeringTables(key, vendored).find(({ path }) => path === "steam")?.file;
    const apps = vendored.implementations?.find((file) => file.endsWith("/steam_apps.cpp"));
    if (registering === undefined || apps === undefined) {
      throw new Error(`${key} maps no steam table or vendors no steam_apps.cpp implementation`);
    }
    expect(read(registering)).toContain(entry.binding.registered);
    expect(findCFunctionBody(read(registering), "SteamApps_IsSubscribedApp")).toBeUndefined();
    expect(evidenceProblems(entry, key)).toEqual([]);

    expect(
      evidenceProblems({ ...entry, binding: { ...entry.binding, body: ["lua_pushnil(L);"] } }, key),
    ).toEqual([
      `steam.apps_is_subscribed_app: SteamApps_IsSubscribedApp in ${apps} does not contain lua_pushnil(L);`,
    ]);
    const unfound = (found: number) => [
      `steam.apps_is_subscribed_app: SteamApps_IsSubscribedApp is defined in neither ${registering} nor exactly one implementation of ${key} (found ${found})`,
    ];
    const { implementations: _stripped, ...unimplemented } = vendored;
    expect(evidenceProblems(entry, key, unimplemented)).toEqual(unfound(0));
    expect(evidenceProblems(entry, key, { ...vendored, implementations: [apps, apps] })).toEqual(
      unfound(2),
    );
  });

  test("evidence for adpf.hint.init is read from adpf.hint's table, not from adpf.cpp", () => {
    const entry = SCRIPT_API_CORRECTIONS.find(
      (candidate): candidate is ScriptApiReplacement =>
        candidate.kind === "replace" && candidate.name === "adpf.hint.init",
    );
    const key = entry?.sources[0];
    const file =
      key === undefined
        ? undefined
        : source(key).tables?.find(({ path }) => path === "adpf.hint")?.file;
    if (entry === undefined || key === undefined || file === undefined) {
      throw new Error("adpf.hint.init has no replace entry with a vendored survey source");
    }
    const text = read(file);
    const thermal = {
      registered: '{"init", Thermal_Init}',
      pushes: "lua_pushnumber(L, available);",
    };

    expect(evidenceProblems(entry, key)).toEqual([]);
    expect(text).toContain(thermal.registered);
    expect(cFunctionBody(text, "Thermal_Init")).toContain(thermal.pushes);
    expect(
      evidenceProblems(
        { ...entry, binding: { registered: thermal.registered, body: [thermal.pushes] } },
        key,
      ),
    ).toEqual([`adpf.hint.init: adpf.hint in ${file} has no entry ${thermal.registered}`]);
    expect(
      evidenceProblems(
        { ...entry, binding: { registered: entry.binding.registered, body: [thermal.pushes] } },
        key,
      ),
    ).toEqual([
      `adpf.hint.init: PerformanceHint_Init in ${file} does not contain ${thermal.pushes}`,
    ]);
  });
});

describe("committed Defold-extension survey pages", () => {
  const apiDocDir = join(LIBRARY_DATA_DIR, "defold-extensions", "api-doc");
  const pages = new Map(
    readdirSync(apiDocDir)
      .filter((file) => file.endsWith(".json"))
      .map((file) => [
        file.replace(/\.json$/, ""),
        JSON.parse(readFileSync(join(apiDocDir, file), "utf8")) as RefDoc,
      ]),
  );

  test("equal the lowering of their vendored .script_api", () => {
    const lowered = vendoredSurveyPages(UPSTREAM, LIBRARY_DATA_DIR, {
      scriptApiTablesToFixtureJson,
    });
    expect(lowered.length).toBeGreaterThan(0);
    const stale = lowered
      .filter(({ page, doc }) => !isDeepStrictEqual(pages.get(page), doc))
      .map(({ page }) => `${page}: run bun scripts/relower-survey-pages.ts`);
    expect(stale).toEqual([]);
  });

  test("declare no element an entry pins, but a call the entry keeps", () => {
    // A replace entry may keep upstream's call and add another; that call is
    // corrected, and the next test proves its siblings are declared beside it.
    const pins = new Set(
      SCRIPT_API_CORRECTIONS.flatMap((entry) => {
        if (entry.kind === "add") return [];
        const kept = new Set(entrySignatures(entry));
        return entry.upstream.filter((pin) => !kept.has(pin));
      }),
    );
    const stale = [...pages].flatMap(([page, doc]) =>
      doc.elements
        .filter(isFunction)
        .map(scriptApiSignature)
        .filter((signature) => pins.has(signature))
        .map((signature) => `${page}: ${signature}`),
    );
    expect(stale).toEqual([]);
  });

  test("declare every call of each corrected element whose source is the surveyed pin", () => {
    const { libraries } = JSON.parse(
      readFileSync(join(LIBRARY_DATA_DIR, "defold-extensions.json"), "utf8"),
    ) as { libraries: { repo: string; ref: string; docs: { page: string }[] }[] };
    const surveyed = new Map(
      libraries.map(({ repo, ref, docs }) => [
        `${repo.replace(/^https:\/\//, "")}@${ref}`,
        docs.map(({ page }) => page),
      ]),
    );
    const checked = SCRIPT_API_CORRECTIONS.flatMap((entry) =>
      entry.sources.flatMap((key) => {
        const pageNames = surveyed.get(key);
        if (pageNames === undefined) return [];
        const declared = new Set(
          pageNames.flatMap((page) =>
            (pages.get(page)?.elements ?? []).filter(isFunction).map(scriptApiSignature),
          ),
        );
        return entrySignatures(entry).map((signature) => ({
          key,
          signature,
          declared: declared.has(signature),
        }));
      }),
    );
    expect(checked.length).toBeGreaterThan(0);
    expect(checked.filter(({ declared }) => !declared)).toEqual([]);
  });
});
