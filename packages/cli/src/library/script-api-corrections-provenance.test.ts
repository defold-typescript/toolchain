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
  type ScriptApiCorrection,
  type ScriptApiReplacement,
  scriptApiSignature,
  scriptApiToRefDoc,
} from "@defold-typescript/types";
import { scriptApiToFixtureJson } from "@defold-typescript/types/cli-runtime";
import { parse } from "yaml";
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

const REGISTERED = /^\{"(\w+)", (\w+)\}$/;

// The body of `static int <name>(lua_State* L)`, up to its column-0 closing brace.
function cFunctionBody(text: string, name: string): string {
  const start = text.search(new RegExp(`\\bstatic int ${name}\\(lua_State\\s*\\*\\s*L\\)`));
  if (start < 0) throw new Error(`no C function ${name}`);
  const end = text.slice(start).search(/\r?\n\}/);
  if (end < 0) throw new Error(`C function ${name} has no closing brace at column 0`);
  return text.slice(start, start + end);
}

// Where a replace entry's evidence at one source falls short. The quoted entry
// must be one the table its Lua path maps to registers, word for word, and each
// quoted body line must occur in the C function that entry binds. A file that
// fills several tables is never searched whole, since another table's entry for
// the same name binds another C function.
function evidenceProblems(entry: ScriptApiReplacement, key: string): string[] {
  const { name, binding } = entry;
  const dot = name.lastIndexOf(".");
  const parent = dot === -1 ? "" : name.slice(0, dot);
  const leaf = name.slice(dot + 1);
  const match = REGISTERED.exec(binding.registered);
  if (match === null || match[1] !== leaf) {
    return [`${name}: ${binding.registered} does not register ${leaf}`];
  }
  const cName = match[2] as string;
  const tables = registeringTables(key, source(key)).filter(({ path }) => path === parent);
  if (tables.length === 0) return [`${name}: no table of ${key} is mapped to ${parent}`];
  return tables.flatMap(({ file, entries }) => {
    if (!entries.some((each) => each.name === leaf && each.text === binding.registered)) {
      return [`${name}: ${parent} in ${file} has no entry ${binding.registered}`];
    }
    const body = cFunctionBody(read(file), cName);
    return binding.body
      .filter((line) => !body.includes(line))
      .map((line) => `${name}: ${cName} in ${file} does not contain ${line}`);
  });
}

function entryLabel(entry: ScriptApiCorrection): string {
  return entry.kind === "replace" ? entry.name : `drop ${entry.upstream.join(" | ")}`;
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
    for (const [key, { scriptApi, registration, tables, sha256 }] of Object.entries(SOURCES)) {
      const named = new Set([scriptApi, registration, ...(tables ?? []).map(({ file }) => file)]);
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
    test(`${key} declares only functions its C++ registers, at the path it registers them`, () => {
      const registered = registeredPaths(key);
      const doc = JSON.parse(scriptApiToFixtureJson(read(scriptApi))) as RefDoc;
      const declared = doc.elements.filter(isFunction).map(({ name }) => name);
      expect(declared.length).toBeGreaterThan(0);
      expect(declared.filter((name) => !registered.has(name))).toEqual([]);
    });
  }
});

describe("SCRIPT_API_CORRECTIONS", () => {
  test("every entry applies to the raw lowering of every source it lists", () => {
    for (const entry of SCRIPT_API_CORRECTIONS) {
      for (const key of entry.sources) {
        const raw = scriptApiToRefDoc(parse(read(source(key).scriptApi)));
        const { applied } = applyScriptApiCorrections(raw);
        expect({ entry: entryLabel(entry), key, applied: applied.includes(entry) }).toEqual({
          entry: entryLabel(entry),
          key,
          applied: true,
        });
      }
    }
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

  test("every replace entry's evidence occurs in the C function its registered name binds", () => {
    let checked = 0;
    const problems = SCRIPT_API_CORRECTIONS.flatMap((entry) =>
      entry.kind !== "replace"
        ? []
        : entry.sources.flatMap((key) => {
            checked++;
            return evidenceProblems(entry, key);
          }),
    );
    expect(checked).toBeGreaterThan(0);
    expect(problems).toEqual([]);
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
    const lowered = vendoredSurveyPages(UPSTREAM, LIBRARY_DATA_DIR, scriptApiToFixtureJson);
    expect(lowered.length).toBeGreaterThan(0);
    const stale = lowered
      .filter(({ page, doc }) => !isDeepStrictEqual(pages.get(page), doc))
      .map(({ page }) => `${page}: run bun scripts/relower-survey-pages.ts`);
    expect(stale).toEqual([]);
  });

  test("declare no element an entry pins", () => {
    const pins = new Set(SCRIPT_API_CORRECTIONS.flatMap((entry) => entry.upstream));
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
