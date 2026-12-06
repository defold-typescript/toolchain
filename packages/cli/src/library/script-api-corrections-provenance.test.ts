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
  scriptApiSignature,
  scriptApiToRefDoc,
} from "@defold-typescript/types";
import { scriptApiToFixtureJson } from "@defold-typescript/types/cli-runtime";
import { parse } from "yaml";
import { LIBRARY_DATA_DIR } from "./package-root";
import {
  readerTables,
  readRegisteredTables,
  readVendoredSources,
  registeredFunctions,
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
}

// A survey pin's tables come from its manifest map, read the way the parity gate
// reads them; any other source's one registration file must read as one table,
// reached by its own name.
function registeringTables(key: string, entry: VendoredSource): RegisteringTable[] {
  if (entry.tables !== undefined) {
    const prefix = `${key.replace(/@([^@]+)$/, "/$1")}/`;
    return readRegisteredTables(UPSTREAM, key, entry).map(({ file, path, functions }) => ({
      file: `${prefix}${file}`,
      path,
      functions,
    }));
  }
  const file = entry.registration;
  if (file === undefined) throw new Error(`${key} names no registering C++`);
  const text = read(file);
  const tables = readerTables(text, file);
  const [table] = tables;
  if (table === undefined || tables.length > 1) {
    throw new Error(`${file} reads as ${tables.join(", ") || "no table"}, not exactly one table`);
  }
  return [{ file, path: table, functions: registeredFunctions(text, file, table) }];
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
    for (const entry of SCRIPT_API_CORRECTIONS) {
      if (entry.kind !== "replace") continue;
      const match = REGISTERED.exec(entry.binding.registered);
      expect({ entry: entry.name, registered: match?.[1] }).toEqual({
        entry: entry.name,
        registered: entry.name.split(".").at(-1),
      });
      const cName = match?.[2] ?? "";
      const parent = entry.name.slice(0, entry.name.lastIndexOf("."));
      for (const key of entry.sources) {
        const files = [
          ...new Set(
            registeringTables(key, source(key))
              .filter(({ path }) => path === parent)
              .map(({ file }) => file),
          ),
        ];
        expect({ entry: entry.name, key, registering: files.length > 0 }).toEqual({
          entry: entry.name,
          key,
          registering: true,
        });
        for (const file of files) {
          const text = read(file);
          expect(text).toContain(entry.binding.registered);
          const body = cFunctionBody(text, cName);
          for (const line of entry.binding.body) {
            expect({ entry: entry.name, file, line, found: body.includes(line) }).toEqual({
              entry: entry.name,
              file,
              line,
              found: true,
            });
          }
        }
      }
    }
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
