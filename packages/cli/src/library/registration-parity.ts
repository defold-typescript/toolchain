/**
 * Compares each Defold-org extension page of the survey with the Lua tables its
 * C++ registers at the same pin.
 *
 * The doc side is the committed `defold-extensions/api-doc/<page>.json`, the
 * lowering of the extension's `.script_api` at its survey pin. The registration
 * side is the extension's registering C++ at that pin, vendored byte for byte
 * under `packages/types/fixtures/upstream-extensions/` and read with the
 * production registration readers. `sources.json` maps each table the reader
 * reads to the Lua path a game reaches it by, since a nameless table's key
 * (`<function>()`) does not say where the C++ stores it.
 *
 * A finding is a documented function a covering table does not register
 * (`unregistered`), or a registered function no page documents under any of its
 * table's paths (`undocumented`). Each finding carries a verdict in
 * `registration-parity-verdicts.json`; a finding with none, or a verdict whose
 * finding is gone, reds the gate.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { RefDoc } from "@defold-typescript/types";
import { API_DOC_DIR, DEFOLD_EXTENSIONS_FILE } from "./library-data";
import { parseNativeMethodTables, parseNativeRegistration } from "./parse-native-registration";
import type { DefoldExtensionsManifest } from "./sync-defold-extensions";

export const UPSTREAM_EXTENSIONS_DIR = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "types",
  "fixtures",
  "upstream-extensions",
);

export const REGISTRATION_VERDICTS_DIR = "packages/cli/src/library";
export const REGISTRATION_VERDICTS_FILE_NAME = "registration-parity-verdicts.json";
const REGISTRATION_VERDICTS_FILE = join(import.meta.dir, REGISTRATION_VERDICTS_FILE_NAME);

/** One Lua table a vendored file registers: the reader's key for it and the Lua
 * path a game reaches it by. */
export interface MappedTable {
  file: string;
  table: string;
  path: string;
}

/**
 * A vendored upstream source, keyed `github.com/defold/<repo>@<ref>`. A
 * correction source pairs a `scriptApi` with its `registration`; a survey pin
 * maps its registering files in `tables`, or names in `lua` the Lua that
 * implements an extension with no C or C++. Every file is relative to the
 * vendored root, sits under the key's `github.com/defold/<repo>/<ref>/`, and has
 * its digest in `sha256`.
 */
export interface VendoredSource {
  scriptApi?: string;
  registration?: string;
  tables?: MappedTable[];
  lua?: string;
  sha256: Record<string, string>;
}

const SOURCE_KEY = /^(github\.com\/defold\/[^/@]+)@([^/@]+)$/;

export function parseVendoredSources(raw: unknown, file: string): Record<string, VendoredSource> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${file}: expected an object of vendored sources`);
  }
  for (const [key, value] of Object.entries(raw)) {
    const fail = (problem: string): never => {
      throw new Error(`${file}: ${key} ${problem}`);
    };
    const pin = SOURCE_KEY.exec(key);
    if (pin === null) fail("is not a github.com/defold/<repo>@<ref> key");
    const prefix = `${pin?.[1]}/${pin?.[2]}/`;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      fail("is not an object");
    }
    const entry = value as Record<string, unknown>;
    const sha256 = entry.sha256;
    if (
      typeof sha256 !== "object" ||
      sha256 === null ||
      Array.isArray(sha256) ||
      Object.values(sha256).some((digest) => typeof digest !== "string")
    ) {
      fail("records no sha256 object of digests");
    }
    const digests = sha256 as Record<string, string>;

    const named: string[] = [];
    const hasScriptApi = entry.scriptApi !== undefined;
    const hasRegistration = entry.registration !== undefined;
    if (hasScriptApi !== hasRegistration) {
      fail(
        hasScriptApi
          ? "names a scriptApi with no registration file to measure it against"
          : "names a registration file with no scriptApi",
      );
    }
    for (const field of ["scriptApi", "registration"] as const) {
      if (entry[field] === undefined) continue;
      if (typeof entry[field] !== "string") fail(`has a ${field} that is not a path`);
      named.push(entry[field] as string);
    }
    if (entry.tables !== undefined && entry.lua !== undefined) {
      fail("has both tables and lua; a pin is measured by its C++ tables or by its Lua, not both");
    }
    if (entry.tables !== undefined) {
      if (!Array.isArray(entry.tables) || entry.tables.length === 0) {
        fail("has tables that are not a non-empty list");
      }
      for (const table of entry.tables as unknown[]) {
        const fields = (table ?? {}) as Record<string, unknown>;
        if (
          typeof fields.file !== "string" ||
          typeof fields.table !== "string" ||
          typeof fields.path !== "string"
        ) {
          fail("maps a table that is not {file, table, path}");
        }
        named.push(fields.file as string);
      }
    }
    if (entry.lua !== undefined && typeof entry.lua !== "string") {
      fail("has a lua that is not text");
    }
    if (!hasScriptApi && entry.tables === undefined && entry.lua === undefined) {
      fail("has neither a scriptApi with its registration, nor tables, nor lua");
    }
    for (const path of named) {
      if (!path.startsWith(prefix)) {
        fail(`names ${path}, which is not vendored under its pin ${prefix}`);
      }
      if (digests[path] === undefined) fail(`names ${path}, which has no sha256 digest`);
    }
  }
  return raw as Record<string, VendoredSource>;
}

export function readVendoredSources(root: string): Record<string, VendoredSource> {
  const file = join(root, "sources.json");
  return parseVendoredSources(JSON.parse(readFileSync(file, "utf8")), file);
}

interface ReaderOutput {
  moduleName?: string;
  functions: string[];
  methods: Record<string, string[]>;
}

// A file whose module table is built by hand and filled only by nameless
// `luaL_register` calls (adpf's `hint` and `thermal`) makes no named call; its
// tables are the ones those calls fill.
function readRegistration(text: string, file: string): ReaderOutput {
  try {
    const { moduleName, functions, methods } = parseNativeRegistration(text, file);
    if (Object.hasOwn(methods, moduleName)) {
      throw new Error(
        `registration parity: ${file} registers the module ${moduleName} and fills a method table keyed ${moduleName}, so the two cannot be told apart.`,
      );
    }
    return { moduleName, functions, methods };
  } catch (error) {
    if (!/makes only nameless/.test((error as Error).message)) throw error;
    return { functions: [], methods: parseNativeMethodTables(text, file) };
  }
}

/** The tables the reader reads in a file: its named call's module, if it makes
 * one, and every method table, sorted. */
export function readerTables(text: string, file: string): string[] {
  const { moduleName, methods } = readRegistration(text, file);
  return [...(moduleName === undefined ? [] : [moduleName]), ...Object.keys(methods)].sort();
}

/** The functions the reader reads in one of a file's tables, sorted. */
export function registeredFunctions(text: string, file: string, table: string): string[] {
  const { moduleName, functions, methods } = readRegistration(text, file);
  if (table === moduleName) return functions;
  const listed = methods[table];
  if (listed === undefined || !Object.hasOwn(methods, table)) {
    throw new Error(
      `registration parity: ${file} registers no table ${table}; the reader reads ${readerTables(text, file).join(", ") || "none"}.`,
    );
  }
  return listed;
}

export interface SurveyLibrary {
  /** `github.com/defold/<repo>@<ref>`, the key of its vendored source. */
  key: string;
  /** `github.com/defold/<repo>`. */
  repo: string;
  ref: string;
  docs: { page: string; namespace: string }[];
}

/** The survey libraries that ship a `.script_api`, in manifest order. */
export function readSurveyLibraries(dataDir: string): SurveyLibrary[] {
  const { libraries } = JSON.parse(
    readFileSync(join(dataDir, DEFOLD_EXTENSIONS_FILE), "utf8"),
  ) as DefoldExtensionsManifest;
  return libraries
    .filter(({ docs }) => docs.length > 0)
    .map(({ repo, ref, docs }) => {
      const name = repo.replace(/^https:\/\//, "");
      return {
        key: `${name}@${ref}`,
        repo: name,
        ref,
        docs: docs.map(({ page, namespace }) => ({ page, namespace })),
      };
    });
}

export interface DocPage {
  page: string;
  namespace: string;
  /** Full Lua paths of the documented functions. */
  functions: string[];
}

export function readSurveyPages(dataDir: string, library: SurveyLibrary): DocPage[] {
  return library.docs.map(({ page, namespace }) => {
    const doc = JSON.parse(
      readFileSync(join(dataDir, "defold-extensions", API_DOC_DIR, `${page}.json`), "utf8"),
    ) as RefDoc;
    return {
      page,
      namespace,
      functions: doc.elements
        .filter((element) => element.type === "FUNCTION")
        .map(({ name }) => name),
    };
  });
}

export interface RegisteredTable extends MappedTable {
  /** The functions the reader reads in the table, sorted. */
  functions: string[];
}

/** The tables a survey source maps, read from its vendored files, with each file
 * relative to the extension's repo. */
export function readRegisteredTables(
  upstreamRoot: string,
  key: string,
  source: VendoredSource,
): RegisteredTable[] {
  const pin = SOURCE_KEY.exec(key);
  if (pin === null) throw new Error(`registration parity: ${key} is not a vendored source key`);
  const prefix = `${pin[1]}/${pin[2]}/`;
  const texts = new Map<string, string>();
  return (source.tables ?? []).map(({ file, table, path }) => {
    const text = texts.get(file) ?? readFileSync(join(upstreamRoot, file), "utf8");
    texts.set(file, text);
    return {
      file: file.startsWith(prefix) ? file.slice(prefix.length) : file,
      table,
      path,
      functions: registeredFunctions(text, file, table),
    };
  });
}

export interface RegistrationFinding {
  /** `<page>:<kind>:<name>`. */
  key: string;
  kind: "unregistered" | "undocumented";
  page: string;
  /** The full Lua path of the function. */
  name: string;
  /** The files the finding rests on, relative to the extension's repo, sorted:
   * the covering files that lack an `unregistered` function, or the files that
   * register an `undocumented` one. */
  files: string[];
}

interface TableGroup {
  paths: Set<string>;
  functions: Set<string>;
  file: string;
}

/** The page whose namespace is the longest dot-boundary prefix of `name`, else
 * the first page. */
function pageOf(name: string, pages: DocPage[]): string {
  const owners = pages.filter(
    ({ namespace }) => name === namespace || name.startsWith(`${namespace}.`),
  );
  const owner = owners.sort((a, b) => b.namespace.length - a.namespace.length)[0] ?? pages[0];
  if (owner === undefined) throw new Error(`registration parity: ${name} has no page to belong to`);
  return owner.page;
}

/**
 * The findings of one survey source: its pages against its tables, each table
 * compared under every path it is mapped to.
 */
export function registrationFindings(
  pages: DocPage[],
  tables: RegisteredTable[],
): RegistrationFinding[] {
  const groups = new Map<string, TableGroup>();
  for (const { file, table, path, functions } of tables) {
    const id = `${file}\u0000${table}`;
    const group = groups.get(id) ?? { paths: new Set(), functions: new Set(functions), file };
    group.paths.add(path);
    groups.set(id, group);
  }
  const documented = new Set(pages.flatMap(({ functions }) => functions));
  const findings = new Map<string, RegistrationFinding>();
  const report = (kind: RegistrationFinding["kind"], name: string, files: string[]) => {
    const page = pageOf(name, pages);
    const key = `${page}:${kind}:${name}`;
    const found = findings.get(key);
    const merged = [...new Set([...(found?.files ?? []), ...files])].sort();
    findings.set(key, { key, kind, page, name, files: merged });
  };

  for (const name of documented) {
    const dot = name.lastIndexOf(".");
    const parent = dot === -1 ? "" : name.slice(0, dot);
    const field = name.slice(dot + 1);
    const covering = [...groups.values()].filter(({ paths }) => paths.has(parent));
    const lacking = covering.filter(({ functions }) => !functions.has(field));
    if (covering.length === 0 || lacking.length > 0) {
      report(
        "unregistered",
        name,
        lacking.map(({ file }) => file),
      );
    }
  }
  for (const group of groups.values()) {
    for (const field of group.functions) {
      const paths = [...group.paths];
      if (paths.some((path) => documented.has(`${path}.${field}`))) continue;
      for (const path of paths) report("undocumented", `${path}.${field}`, [group.file]);
    }
  }
  return [...findings.values()].sort((a, b) => compareKeys(a.key, b.key));
}

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Every finding over the survey in `dataDir`, measured against the sources
 * vendored under `upstreamRoot`, sorted by key. A survey library with no
 * vendored tables or Lua throws, since it would otherwise read as having none. */
export function surveyRegistrationFindings(
  upstreamRoot: string,
  dataDir: string,
): RegistrationFinding[] {
  const sources = readVendoredSources(upstreamRoot);
  return readSurveyLibraries(dataDir)
    .flatMap((library) => {
      const source = sources[library.key];
      if (source?.tables === undefined && source?.lua === undefined) {
        throw new Error(
          `registration parity: ${library.key} is surveyed, but sources.json vendors no tables or lua at that pin.`,
        );
      }
      if (source.lua !== undefined) return [];
      return registrationFindings(
        readSurveyPages(dataDir, library),
        readRegisteredTables(upstreamRoot, library.key, source),
      );
    })
    .sort((a, b) => compareKeys(a.key, b.key));
}

/** A verdict holds only for the finding it was judged on: the files the survey
 * reported under its key. */
export interface RegistrationVerdict {
  verdict: "accepted" | "open";
  reason?: string;
  files: string[];
}

export function parseRegistrationVerdicts(
  raw: unknown,
  source: string,
): Record<string, RegistrationVerdict> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${source}: expected an object of verdicts`);
  }
  for (const [key, value] of Object.entries(raw)) {
    const entry = (value ?? {}) as Record<string, unknown>;
    if (entry.verdict !== "accepted" && entry.verdict !== "open") {
      throw new Error(`${source}: ${key} has no accepted or open verdict`);
    }
    if (
      entry.verdict === "accepted" &&
      (typeof entry.reason !== "string" || entry.reason.trim() === "")
    ) {
      throw new Error(`${source}: ${key} is accepted with no reason`);
    }
    if (!Array.isArray(entry.files) || entry.files.some((file) => typeof file !== "string")) {
      throw new Error(
        `${source}: ${key} records no files; a verdict holds only for the finding it was judged on`,
      );
    }
  }
  return raw as Record<string, RegistrationVerdict>;
}

export function readRegistrationVerdicts(
  path: string = REGISTRATION_VERDICTS_FILE,
): Record<string, RegistrationVerdict> {
  return parseRegistrationVerdicts(JSON.parse(readFileSync(path, "utf8")), path);
}

export function openRegistrationVerdictSlots(
  manifestFile: string,
  verdicts: Record<string, unknown>,
): string[] {
  return Object.entries(verdicts as Record<string, RegistrationVerdict>)
    .filter(([, verdict]) => verdict.verdict === "open")
    .map(
      ([key, verdict]) =>
        `${manifestFile}: ${key} open (files ${verdict.files.join(", ") || "none"})`,
    );
}
