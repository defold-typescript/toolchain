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
 * (`<function>()`) does not say where the C++ stores it. Each mapping is checked
 * against the C++: a named module's path is its module name, and a nameless plain
 * table's paths pair one to one with the register calls that fill it, each matched
 * by where the call's store installs its table: the field it is stored under and,
 * where the same function names it, the table it is stored into. A call whose store
 * names only the field pairs only with the one path left that ends in it. A mapping
 * the C++ disagrees with throws, and so do a store the reader cannot verify and a
 * field-only store more than one mapped path could take. Each plain
 * table path is then compared with its own call's functions and guards, so one
 * function that fills several plain tables never lends one call's entries to
 * another's path.
 *
 * A finding is a documented function a covering table does not register
 * (`unregistered`), a registered function no page documents under any of its
 * table's paths (`undocumented`), or a registered function its table registers
 * only under a preprocessor guard narrower than the table's own (`conditional`,
 * carrying that guard). Each finding carries a verdict in
 * `registration-parity-verdicts.json`; a finding with none, a verdict whose
 * finding is gone, or one recorded for other files or another guard reds the
 * gate. A verdict may quote its `doc`: text the documented element's description
 * must still contain, such as the sentence limiting a function to one platform,
 * which an accepted `conditional` verdict requires.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { RefDoc, RefDocFunctionElement } from "@defold-typescript/types";
import { type ApiDocJson, lowerScriptApiTables, type ScriptApiLowering } from "../extension-emit";
import { API_DOC_DIR, DEFOLD_EXTENSIONS_FILE } from "./library-data";
import {
  type NestedTableInstall,
  type PlainTableCall,
  parseNativeMethodTables,
  parseNativeRegistration,
  parsePlainTableCalls,
  parseRegistrationConditions,
  parseRegistrationEntries,
  type RegistrationEntry,
} from "./parse-native-registration";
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
 * A vendored upstream source, keyed `github.com/defold/<repo>@<ref>`. A survey
 * pin maps its registering files in `tables`, or names in `lua` the Lua that
 * implements an extension with no C or C++. A source with a `scriptApi` is one a
 * correction can list, and its doc is measured against exactly one account of
 * the C++ that registers it: a survey pin's `tables`, or, at a pin the survey
 * does not list, the one `registration` file. A source with a `scriptApi` may
 * also vendor `implementations`: files that define a C function a registering
 * file binds but does not define, read only as a correction's evidence, and
 * `callbacks`: files that call the Lua callbacks a registered function stores.
 * The Rive callback dispatch check (`riveListener` in `script-api-corrections.ts`)
 * reads `callbacks`, and no test does. They are not `implementations`, which
 * `boundBody` searches for the C function a registered name binds. Every file is
 * relative to the vendored root, sits under the key's
 * `github.com/defold/<repo>/<ref>/`, and has its digest in `sha256`.
 */
export interface VendoredSource {
  scriptApi?: string;
  registration?: string;
  tables?: MappedTable[];
  implementations?: string[];
  callbacks?: string[];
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
    const hasTables = entry.tables !== undefined;
    if (hasRegistration && !hasScriptApi) fail("names a registration file with no scriptApi");
    if (hasScriptApi && !hasRegistration && !hasTables) {
      fail("names a scriptApi with neither a registration file nor tables to measure it against");
    }
    if (hasScriptApi && hasRegistration && hasTables) {
      fail(
        "names a scriptApi with both a registration file and tables; a survey pin is measured by its tables",
      );
    }
    for (const field of ["scriptApi", "registration"] as const) {
      if (entry[field] === undefined) continue;
      if (typeof entry[field] !== "string") fail(`has a ${field} that is not a path`);
      named.push(entry[field] as string);
    }
    if (hasTables && entry.lua !== undefined) {
      fail("has both tables and lua; a pin is measured by its C++ tables or by its Lua, not both");
    }
    if (hasTables) {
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
    if (entry.implementations !== undefined) {
      if (!hasScriptApi) fail("names implementations with no scriptApi they are evidence for");
      const implementations = entry.implementations;
      if (
        !Array.isArray(implementations) ||
        implementations.length === 0 ||
        implementations.some((path) => typeof path !== "string")
      ) {
        fail("has implementations that are not a non-empty list of paths");
      }
      named.push(...(implementations as string[]));
    }
    if (entry.callbacks !== undefined) {
      if (!hasScriptApi) fail("names callbacks with no scriptApi whose functions store them");
      const callbacks = entry.callbacks;
      if (
        !Array.isArray(callbacks) ||
        callbacks.length === 0 ||
        callbacks.some((path) => typeof path !== "string")
      ) {
        fail("has callbacks that are not a non-empty list of paths");
      }
      named.push(...(callbacks as string[]));
    }
    if (entry.lua !== undefined && typeof entry.lua !== "string") {
      fail("has a lua that is not text");
    }
    if (!hasScriptApi && !hasTables && entry.lua === undefined) {
      fail("has neither a scriptApi, nor tables, nor lua");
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
// tables are the ones those calls fill. adpf's two calls share the `LuaInit()`
// key, whose methods here are both calls' functions merged; each mapped path
// reads its own call through `parsePlainTableCalls`.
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
  return tablesRead(readRegistration(text, file));
}

function tablesRead({ moduleName, methods }: ReaderOutput): string[] {
  return [...(moduleName === undefined ? [] : [moduleName]), ...Object.keys(methods)].sort();
}

/** The functions the reader reads in one of a file's tables, sorted. */
export function registeredFunctions(text: string, file: string, table: string): string[] {
  return tableFunctions(readRegistration(text, file), file, table);
}

function tableFunctions(reading: ReaderOutput, file: string, table: string): string[] {
  const { moduleName, functions, methods } = reading;
  if (table === moduleName) return functions;
  const listed = methods[table];
  if (listed === undefined || !Object.hasOwn(methods, table)) {
    throw new Error(
      `registration parity: ${file} registers no table ${table}; the reader reads ${tablesRead(reading).join(", ") || "none"}.`,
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
  /** Each page, with the `.script_api` it is lowered from, relative to the repo. */
  docs: { page: string; namespace: string; path: string }[];
}

function readManifestLibraries(dataDir: string): SurveyLibrary[] {
  const { libraries } = JSON.parse(
    readFileSync(join(dataDir, DEFOLD_EXTENSIONS_FILE), "utf8"),
  ) as DefoldExtensionsManifest;
  return libraries.map(({ repo, ref, docs }) => {
    const name = repo.replace(/^https:\/\//, "");
    return {
      key: `${name}@${ref}`,
      repo: name,
      ref,
      docs: docs.map(({ page, namespace, path }) => ({ page, namespace, path })),
    };
  });
}

/** The survey libraries that ship a `.script_api`, in manifest order. */
export function readSurveyLibraries(dataDir: string): SurveyLibrary[] {
  return readManifestLibraries(dataDir).filter(({ docs }) => docs.length > 0);
}

export interface DocPage {
  page: string;
  namespace: string;
  /** Full Lua paths of the documented functions. */
  functions: string[];
  /** Each documented function's description, keyed by its full Lua path. */
  descriptions: Record<string, string>;
}

export function readSurveyPages(dataDir: string, library: SurveyLibrary): DocPage[] {
  return library.docs.map(({ page, namespace }) => {
    const doc = JSON.parse(
      readFileSync(join(dataDir, "defold-extensions", API_DOC_DIR, `${page}.json`), "utf8"),
    ) as RefDoc;
    const functions = doc.elements.filter(
      (element): element is RefDocFunctionElement => element.type === "FUNCTION",
    );
    return {
      page,
      namespace,
      functions: functions.map(({ name }) => name),
      descriptions: Object.fromEntries(
        functions.map(({ name, description }) => [name, description]),
      ),
    };
  });
}

/**
 * Each survey page lowered from the `.script_api` its library vendors at the
 * survey pin, lowered from that copy the way the survey lowers it: what the
 * committed `defold-extensions/api-doc/<page>.json` must be. Every library the
 * manifest lists is checked, including one with no pages. A page lowered from
 * another of the library's files is left out. A vendored copy no page is lowered
 * from, or a kept page whose namespace the copy does not declare, throws naming
 * it.
 */
export function vendoredSurveyPages(
  upstreamRoot: string,
  dataDir: string,
  lowering: ScriptApiLowering,
): { page: string; doc: ApiDocJson }[] {
  const sources = readVendoredSources(upstreamRoot);
  return readManifestLibraries(dataDir).flatMap((library) => {
    const scriptApi = sources[library.key]?.scriptApi;
    if (scriptApi === undefined) return [];
    const vendoredPath = scriptApi.slice(`${library.repo}/${library.ref}/`.length);
    const kept = library.docs.filter(({ path }) => path === vendoredPath);
    if (kept.length === 0) {
      throw new Error(
        `registration parity: ${library.key} vendors ${vendoredPath}, which no survey page of it is lowered from.`,
      );
    }
    const tables = lowerScriptApiTables(
      readFileSync(join(upstreamRoot, scriptApi), "utf8"),
      library.key,
      lowering,
      "defold-extensions",
    );
    return kept.map(({ page, namespace }) => {
      const doc = tables.find((table) => table.info.namespace === namespace);
      if (doc === undefined) {
        throw new Error(
          `registration parity: page ${page} is the ${namespace} table, which ${scriptApi} does not declare.`,
        );
      }
      return { page, doc };
    });
  });
}

export interface RegisteredTable extends MappedTable {
  /** The functions the reader reads in the table, sorted. */
  functions: string[];
  /** The guard each function its table registers only conditionally carries beyond
   * the table's own, keyed by function name. */
  conditions: Record<string, string>;
  /** Each `luaL_reg` entry the table registers, as written, in source order. */
  entries: RegistrationEntry[];
  /** Where a nameless plain table's register call installs it; set only for a plain
   * table, whose functions, conditions and entries are that one call's. */
  install?: NestedTableInstall;
}

interface FileReading extends ReaderOutput {
  conditions: Record<string, Record<string, string>>;
  entries: Record<string, RegistrationEntry[]>;
  plainCalls: Record<string, PlainTableCall[]>;
}

/** The tables a survey source maps, read from its vendored files, with each file
 * relative to the extension's repo. Each file is read once, and a mapped path the
 * file's C++ does not install its table at throws. A plain table's path reads the
 * functions, guards and entries of the one call whose store installs it there. */
export function readRegisteredTables(
  upstreamRoot: string,
  key: string,
  source: VendoredSource,
): RegisteredTable[] {
  const pin = SOURCE_KEY.exec(key);
  if (pin === null) throw new Error(`registration parity: ${key} is not a vendored source key`);
  const prefix = `${pin[1]}/${pin[2]}/`;
  const mapped = source.tables ?? [];
  const readings = new Map<string, FileReading>();
  for (const { file } of mapped) {
    if (readings.has(file)) continue;
    const text = readFileSync(join(upstreamRoot, file), "utf8");
    readings.set(file, {
      ...readRegistration(text, file),
      conditions: parseRegistrationConditions(text, file),
      entries: parseRegistrationEntries(text, file),
      plainCalls: parsePlainTableCalls(text, file),
    });
  }
  const paired = pairMappedPaths(mapped, readings);
  return mapped.map(({ file, table, path }) => {
    const reading = readings.get(file) as FileReading;
    const relative = file.startsWith(prefix) ? file.slice(prefix.length) : file;
    const call = paired.get(mappedId(file, table, path));
    if (call !== undefined) {
      const { functions, conditions, entries, install } = call;
      return { file: relative, table, path, functions, conditions, entries, install };
    }
    return {
      file: relative,
      table,
      path,
      functions: tableFunctions(reading, file, table),
      conditions: reading.conditions[table] ?? {},
      entries: Object.hasOwn(reading.entries, table)
        ? (reading.entries[table] as RegistrationEntry[])
        : [],
    };
  });
}

function mappedId(file: string, table: string, path: string): string {
  return `${file}\u0000${table}\u0000${path}`;
}

/** Each `(file, table)` the source maps against the C++ that installs it: a named
 * module at its own name, a nameless plain table at the places its calls store it,
 * paired one to one. Returns the call each plain-table path pairs with, keyed by
 * `mappedId`. Any other table is not checked. */
function pairMappedPaths(
  mapped: MappedTable[],
  readings: Map<string, FileReading>,
): Map<string, PlainTableCall> {
  const groups = new Map<string, { file: string; table: string; paths: string[] }>();
  for (const { file, table, path } of mapped) {
    const id = `${file}\u0000${table}`;
    const group = groups.get(id) ?? { file, table, paths: [] };
    if (!group.paths.includes(path)) group.paths.push(path);
    groups.set(id, group);
  }
  const paired = new Map<string, PlainTableCall>();
  for (const { file, table, paths } of groups.values()) {
    const reading = readings.get(file) as FileReading;
    if (table === reading.moduleName) {
      const moved = paths.find((path) => path !== table);
      if (moved !== undefined) throw mappedPathMismatch(file, table, moved, table);
    } else if (Object.hasOwn(reading.plainCalls, table)) {
      const calls = reading.plainCalls[table] ?? [];
      for (const [path, call] of pairInstalls(file, table, paths, calls)) {
        paired.set(mappedId(file, table, path), call);
      }
    }
  }
  return paired;
}

function renderInstall({ field, parent }: NestedTableInstall): string {
  return `${parent ?? "*"}.${field}`;
}

function installMatches({ field, parent }: NestedTableInstall, path: string): boolean {
  return parent === undefined ? path.split(".").at(-1) === field : path === `${parent}.${field}`;
}

/** Pairs each mapped path with the call whose install it matches. An install with a
 * parent matches one path exactly, so those calls claim their paths first. An
 * install known only by its field then pairs only with its one unclaimed
 * candidate, and throws when more than one remains, so manifest order never
 * decides which call a path reads. */
function pairInstalls(
  file: string,
  table: string,
  paths: string[],
  calls: PlainTableCall[],
): Map<string, PlainTableCall> {
  const ordered = [
    ...calls.filter(({ install }) => install.parent !== undefined),
    ...calls.filter(({ install }) => install.parent === undefined),
  ];
  const claimed = new Map<string, PlainTableCall>();
  const unmapped: NestedTableInstall[] = [];
  for (const call of ordered) {
    const candidates = paths.filter(
      (candidate) => !claimed.has(candidate) && installMatches(call.install, candidate),
    );
    const [path] = candidates;
    if (candidates.length > 1) {
      throw new Error(
        `registration parity: ${file} installs ${table} as ${renderInstall(call.install)}, which matches more than one path sources.json maps: ${candidates.sort().join(", ")}.`,
      );
    }
    if (path === undefined) unmapped.push(call.install);
    else claimed.set(path, call);
  }
  const moved = paths.find((path) => !claimed.has(path));
  if (moved !== undefined) {
    throw mappedPathMismatch(
      file,
      table,
      moved,
      calls.map(({ install }) => renderInstall(install)).join(", "),
    );
  }
  const install = unmapped[0];
  if (install !== undefined) {
    throw new Error(
      `registration parity: ${file} installs ${table} as ${renderInstall(install)}, which sources.json does not map.`,
    );
  }
  return claimed;
}

function mappedPathMismatch(file: string, table: string, path: string, installed: string): Error {
  return new Error(
    `registration parity: ${file} maps ${table} to ${path}, but its C++ installs it as ${installed}.`,
  );
}

export interface RegistrationFinding {
  /** `<page>:<kind>:<name>`. */
  key: string;
  kind: "unregistered" | "undocumented" | "conditional";
  page: string;
  /** The full Lua path of the function. */
  name: string;
  /** The files the finding rests on, relative to the extension's repo, sorted:
   * the covering files that lack an `unregistered` function, or the files that
   * register an `undocumented` or `conditional` one. */
  files: string[];
  /** A `conditional` finding's guard; several files' distinct guards join with
   * ` || `. */
  condition?: string;
  /** The documented element's description, when the function is documented. */
  description?: string;
}

interface TableGroup {
  paths: Set<string>;
  functions: Set<string>;
  conditions: Record<string, string>;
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
 * The findings of one survey source: its pages against its tables. A named module
 * or a metatable is compared under every path it is mapped to; a plain table's path
 * carries its own call's functions and guards, so it is compared alone.
 */
export function registrationFindings(
  pages: DocPage[],
  tables: RegisteredTable[],
): RegistrationFinding[] {
  const groups = new Map<string, TableGroup>();
  for (const { file, table, path, functions, conditions, install } of tables) {
    const id =
      install === undefined ? `${file}\u0000${table}` : `${file}\u0000${table}\u0000${path}`;
    const group = groups.get(id) ?? {
      paths: new Set(),
      functions: new Set(functions),
      conditions,
      file,
    };
    group.paths.add(path);
    groups.set(id, group);
  }
  const documented = new Set(pages.flatMap(({ functions }) => functions));
  const descriptions = new Map<string, string>();
  for (const page of pages) {
    for (const name of page.functions) {
      const description = page.descriptions[name];
      if (description !== undefined) descriptions.set(name, description);
    }
  }
  const findings = new Map<string, RegistrationFinding>();
  const guards = new Map<string, string[]>();
  const report = (
    kind: RegistrationFinding["kind"],
    name: string,
    files: string[],
    condition?: string,
  ) => {
    const page = pageOf(name, pages);
    const key = `${page}:${kind}:${name}`;
    const found = findings.get(key);
    const merged = [...new Set([...(found?.files ?? []), ...files])].sort();
    const finding: RegistrationFinding = { key, kind, page, name, files: merged };
    if (condition !== undefined) {
      const distinct = guards.get(key) ?? [];
      if (!distinct.includes(condition)) distinct.push(condition);
      guards.set(key, distinct);
      finding.condition = distinct.join(" || ");
    }
    const description = descriptions.get(name);
    if (description !== undefined) finding.description = description;
    findings.set(key, finding);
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
    for (const [field, condition] of Object.entries(group.conditions)) {
      for (const path of group.paths) {
        report("conditional", `${path}.${field}`, [group.file], condition);
      }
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
 * reported under its key and, for a `conditional` one, the guard. */
export interface RegistrationVerdict {
  verdict: "accepted" | "open";
  reason?: string;
  files: string[];
  /** A `conditional` finding's guard, as the survey read it. */
  condition?: string;
  /** Text the documented element's description must contain: the doc's own
   * statement of the limit the verdict rests on. */
  doc?: string;
}

const FINDING_KINDS = new Set<string>(["unregistered", "undocumented", "conditional"]);

export function parseRegistrationVerdicts(
  raw: unknown,
  source: string,
): Record<string, RegistrationVerdict> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${source}: expected an object of verdicts`);
  }
  for (const [key, value] of Object.entries(raw)) {
    const entry = (value ?? {}) as Record<string, unknown>;
    const kind = /^[^:]+:([^:]+):[^:]+$/.exec(key)?.[1];
    if (kind === undefined || !FINDING_KINDS.has(kind)) {
      throw new Error(
        `${source}: ${key} is not a <page>:<kind>:<name> key with an unregistered, undocumented or conditional kind`,
      );
    }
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
    if (kind === "conditional") {
      if (typeof entry.condition !== "string" || entry.condition.trim() === "") {
        throw new Error(
          `${source}: ${key} is conditional with no condition; a verdict holds only for the guard it was judged on`,
        );
      }
    } else if (entry.condition !== undefined) {
      throw new Error(
        `${source}: ${key} records a condition, which only a conditional verdict holds`,
      );
    }
    if (entry.doc !== undefined && (typeof entry.doc !== "string" || entry.doc.trim() === "")) {
      throw new Error(`${source}: ${key} quotes an empty doc`);
    }
    if (kind === "conditional" && entry.verdict === "accepted" && entry.doc === undefined) {
      throw new Error(
        `${source}: ${key} is accepted as conditional with no doc quote stating the platform limit`,
      );
    }
  }
  return raw as Record<string, RegistrationVerdict>;
}

/**
 * Where the findings and the verdicts disagree, as sorted `<key>: <problem>`
 * lines: a finding with no verdict, a verdict with no finding, a verdict recorded
 * for other files or another guard, and a `doc` quote the finding's description no
 * longer contains.
 */
export function registrationVerdictMismatches(
  findings: RegistrationFinding[],
  verdicts: Record<string, RegistrationVerdict>,
): string[] {
  const lines: string[] = [];
  const found = new Set<string>();
  for (const { key, files, condition, description } of findings) {
    found.add(key);
    const verdict = Object.hasOwn(verdicts, key) ? verdicts[key] : undefined;
    if (verdict === undefined) {
      lines.push(`${key}: no verdict recorded`);
      continue;
    }
    if (
      files.length !== verdict.files.length ||
      files.some((file, index) => file !== verdict.files[index])
    ) {
      lines.push(`${key}: files ${listed(files)} recorded as ${listed(verdict.files)}`);
    }
    if (condition !== verdict.condition) {
      lines.push(
        `${key}: condition ${condition ?? "none"} recorded as ${verdict.condition ?? "none"}`,
      );
    }
    if (verdict.doc !== undefined && !(description ?? "").includes(verdict.doc)) {
      lines.push(`${key}: doc quote "${verdict.doc}" is not in its description`);
    }
  }
  for (const key of Object.keys(verdicts)) {
    if (!found.has(key)) lines.push(`${key}: verdict recorded with no finding`);
  }
  return lines.sort();
}

function listed(files: string[]): string {
  return files.join(", ") || "none";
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
