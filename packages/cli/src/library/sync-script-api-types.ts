import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type {
  ApiSymbolIdentity,
  LibraryIndexSlotClassifications,
  SymbolSignature,
} from "@defold-typescript/types";
import { isKnownDefoldTypeToken } from "@defold-typescript/types/library-runtime";
import { readLibraryIndexSlotClassifications } from "./index-slot-classifications";
import { type ReadLibraryOptions, readLibraryData } from "./library-data";
import type { FidelityReport } from "./luals-fidelity";
import type { LibrarySourceTree } from "./source-tree";

/**
 * The script_api ingestion front-end: a third `library-types` corpus mode beside
 * the ts-defold codemod (`sync-library-types.ts`) and the LuaLS front-end
 * (`sync-luals-types.ts`). It ingests a library's own committed `.script_api`
 * snapshot and routes it through the *shared ref-doc emitter* — the exact path
 * the committed extension goldens and the resolve-time extension emitter use — rather
 * than the LuaLS `emitLibraryDeclarations` (which consumes a `LibraryModel`).
 *
 * Each target pins its exact output paths. Like the LuaLS libraries, a migrated
 * script_api library is the sole maintainer of its namespace, so its goldens are
 * named for the target's `namespace` verbatim (`api-doc/<namespace>.json`,
 * `fidelity/<namespace>.json` — so `bridge` lands at
 * `api-doc/bridge.json`) at the canonical roots,
 * rather than the require `moduleId`, keeping the docs tree and file layout
 * uniform with druid.
 */
export interface ScriptApiTarget {
  repo: string;
  ref: string;
  scriptApi: string;
  moduleId: string;
  namespace: string;
  apiDoc: string;
  // Defaults to `fidelity/<namespace>.json` when omitted.
  fidelity: string;
  // SPDX-style license id, surfaced by the docs-site provenance block. Optional
  // in the config; defaults to "".
  license?: string;
  // Slots upstream documents as omittable in prose only, emitted as a second overload.
  omittableSlots?: OmittableSlot[];
  // The data-folder-relative path of the vendored `.script_api` snapshot.
  sourceFile: string;
}

/**
 * A parameter upstream's prose says may be left out while the `.script_api` does
 * not mark it optional. An interior one has the later arguments shift left into
 * its place, which the format has no way to say (a trailing `optional: true`
 * cannot express the shift); a trailing one is simply left unmarked. Either way
 * the emitted declaration carries one overload with the slot and one without.
 * `element` is the parsed element name; `evidence` quotes the upstream text that
 * allows it.
 */
export interface OmittableSlot {
  element: string;
  slot: string;
  evidence: string;
}

/**
 * Every library's script_api targets, in library-folder order, read from its
 * `recipe.json` with the repo, ref and license its library holds once; `fidelity`
 * defaults to `fidelity/<namespace>.json` and `license` to "". Throws on the
 * first missing field naming both the field and the offending entry (its
 * `moduleId`, or its index when `moduleId` itself is absent). No network.
 */
export function readScriptApiTargets(dataDir: string): ScriptApiTarget[] {
  return readLibraryData(dataDir).flatMap((library) => library.scriptApi);
}

/** Fetch the raw text at a URL. Network seam — mirrors `sync-luals-types.ts`. */
export type FetchText = (url: string) => Promise<string>;

/**
 * A GitHub repo URL reduced to the bare `<owner>/<repo>` slug used to address
 * raw content. Mirrors `repoSlug` in the LuaLS front-end.
 */
function repoSlug(repo: string): string {
  return repo
    .replace(/^https:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
}

function rawUrl(target: ScriptApiTarget): string {
  return `https://raw.githubusercontent.com/${repoSlug(target.repo)}/${target.ref}/${target.scriptApi}`;
}

function fixturePath(packageRoot: string, target: ScriptApiTarget): string {
  return join(packageRoot, target.sourceFile);
}

/**
 * Snapshot the pinned `.script_api` into the target's `sourceFile`
 * via the raw-content URL. Snapshot only — no codemod. The `fetchText` seam keeps
 * the pass offline-testable; only the CLI `--fetch` arm wires the real network.
 */
export async function fetchScriptApiFixture(
  packageRoot: string,
  target: ScriptApiTarget,
  seams: { fetchText: FetchText },
): Promise<void> {
  const text = await seams.fetchText(rawUrl(target));
  const dest = fixturePath(packageRoot, target);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, text);
}

/** A single ref-doc `doc` type slot — a parameter or a return value. */
export interface ScriptApiDocSlot {
  name?: string;
  types: string[];
}

export interface ScriptApiDocElement {
  type: string;
  name: string;
  description: string;
  parameters: ScriptApiDocSlot[];
  returnvalues: ScriptApiDocSlot[];
}

/** The core ref-doc JSON shape `scriptApiToFixtureJson` produces. */
export interface ScriptApiDoc {
  info: { namespace: string };
  elements: ScriptApiDocElement[];
}

/** Reports whether a single ref-doc type token maps to a real TS type. */
export interface TypeResolver {
  resolves(token: string): boolean;
}

interface SyncApiDocsModule {
  scriptApiToFixtureJson: (text: string) => string;
}

interface RegenEntry {
  namespace: string;
  doc: unknown;
  outFile: string;
  importsFrom?: string;
  moduleId?: string;
  indexBaseSource?: {
    pages: readonly string[];
    classifications: LibraryIndexSlotClassifications;
  };
}

type IdentityKey = (identity: ApiSymbolIdentity) => string;

interface RegenModule {
  generateModuleDeclaration: (entry: RegenEntry) => { contents: string; dropped: string[] };
  generateModuleSignatures: (entry: RegenEntry) => SymbolSignature[];
  symbolIdentityKey: IdentityKey;
}

interface TypesModules {
  scriptApiToFixtureJson: (text: string) => string;
  generateModuleDeclaration: RegenModule["generateModuleDeclaration"];
  generateModuleSignatures: RegenModule["generateModuleSignatures"];
  symbolIdentityKey: IdentityKey;
  resolver: TypeResolver;
}

// bridge references no branded engine handle, so `generateModuleDeclaration`
// emits no core-types import and this value never reaches the golden; it mirrors
// the resolve emitter's import (and the extension goldens') for the day a
// script_api target does reference one.
const SCRIPT_API_CORE_TYPES_IMPORT = "../src/core-types";

/**
 * Load the shared ref-doc emitter from the types package's `cli-runtime` export,
 * mirroring `extension-emit.ts`'s `loadEmitter`: Node's loader reads a path as a
 * URL and never strips types under `node_modules`, so `resolve` reaches
 * `scriptApiToFixtureJson` (YAML -> ref-doc JSON) and `generateModuleDeclaration`
 * by specifier, and the import stays dynamic so `regen.ts`'s registry-reading
 * module graph loads only when a print needs it.
 *
 * Resolution delegates to the emitter's own exported `isKnownDefoldTypeToken` —
 * the predicate the engine-release importer already trusts — rather than
 * re-deriving it here, so fidelity mirrors the emitter's real output. That
 * includes `nil`, which is absent from `DEFOLD_TYPE_MAP` because the emitter
 * lowers it structurally (parameter-side optionality, return-side `undefined`)
 * rather than by lookup.
 */
async function loadTypesModules(): Promise<TypesModules> {
  const runtime = (await import("@defold-typescript/types/cli-runtime")) as SyncApiDocsModule &
    RegenModule;
  return {
    scriptApiToFixtureJson: runtime.scriptApiToFixtureJson,
    generateModuleDeclaration: runtime.generateModuleDeclaration,
    generateModuleSignatures: runtime.generateModuleSignatures,
    symbolIdentityKey: runtime.symbolIdentityKey,
    resolver: { resolves: (token) => isKnownDefoldTypeToken(token) },
  };
}

/** The emitter's type-mapping predicate, isolated for direct assertion. */
export async function loadTypeResolver(): Promise<TypeResolver> {
  return (await loadTypesModules()).resolver;
}

/** The target's vendored `sourceFile`, at the path its archive ships it. */
export function scriptApiFixtureTree(
  packageRoot: string,
  target: ScriptApiTarget,
): LibrarySourceTree {
  return {
    list: () => [target.scriptApi],
    read: (path) => {
      if (path !== target.scriptApi) {
        throw new Error(`library data vendors only ${target.scriptApi} for ${target.moduleId}`);
      }
      return readFileSync(fixturePath(packageRoot, target), "utf8");
    },
  };
}

function parseFixtureDoc(
  packageRoot: string,
  target: ScriptApiTarget,
  scriptApiToFixtureJson: (text: string) => string,
): ScriptApiDoc {
  const text = readFileSync(fixturePath(packageRoot, target), "utf8");
  return JSON.parse(scriptApiToFixtureJson(text)) as ScriptApiDoc;
}

/**
 * The parsed doc for a target's committed fixture — the same parse
 * `emitScriptApiDeclaration` runs, exposed so a guard can read the script_api
 * surface without duplicating the `scriptApiToFixtureJson` wiring.
 */
export async function committedScriptApiDoc(
  packageRoot: string,
  target: ScriptApiTarget,
): Promise<ScriptApiDoc> {
  const { scriptApiToFixtureJson } = await loadTypesModules();
  return parseFixtureDoc(packageRoot, target, scriptApiToFixtureJson);
}

/**
 * Follow each element named by an omittable slot with a same-named copy that
 * lacks that slot; the emitter renders the pair as two TypeScript overloads.
 * Throws when the element or slot is no longer in the doc, so a correction cannot
 * outlive the upstream shape it was written for.
 */
export function applyOmittableSlots(
  doc: ScriptApiDoc,
  slots: readonly OmittableSlot[],
): ScriptApiDoc {
  for (const { element, slot } of slots) {
    const found = doc.elements.find((e) => e.name === element);
    if (!found?.parameters.some((p) => p.name === slot)) {
      throw new Error(
        `omittableSlots: ${element} has no parameter "${slot}" in the fixture; remove or update the entry.`,
      );
    }
  }
  const elements = doc.elements.flatMap((element) => {
    const variants = slots
      .filter((s) => s.element === element.name)
      .map((s) => ({
        ...element,
        parameters: element.parameters.filter((p) => p.name !== s.slot),
      }));
    return [element, ...variants];
  });
  return { ...doc, elements };
}

// The library page key the docs site gives this target: its api-doc file name, so
// the declaration's index notes read the same map entries the page renders.
export function scriptApiPage(target: ScriptApiTarget): string {
  return basename(target.apiDoc, ".json");
}

// The regen entry for one target's doc, shared by its declaration and its
// signatures so the two cannot be emitted from different preparations.
function scriptApiEntry(
  packageRoot: string,
  target: ScriptApiTarget,
  doc: ScriptApiDoc,
  read: ReadLibraryOptions,
): RegenEntry {
  return {
    namespace: target.namespace,
    doc,
    outFile: `${target.moduleId}.d.ts`,
    importsFrom: SCRIPT_API_CORE_TYPES_IMPORT,
    moduleId: target.moduleId,
    indexBaseSource: {
      pages: [scriptApiPage(target)],
      classifications: readLibraryIndexSlotClassifications(packageRoot, read),
    },
  };
}

function readTreeDoc(
  target: ScriptApiTarget,
  tree: LibrarySourceTree,
  scriptApiToFixtureJson: (text: string) => string,
): ScriptApiDoc {
  return JSON.parse(scriptApiToFixtureJson(tree.read(target.scriptApi))) as ScriptApiDoc;
}

/**
 * `.script_api` -> `scriptApiToFixtureJson` -> `generateModuleDeclaration`, reading
 * the doc from `tree` — the vendored fixture unless a dependency's archive is
 * passed. Returns an importable module keyed by `moduleId`
 * (`declare module '<moduleId>'`), with one-level nested sub-namespaces intact per
 * the nested-namespace parser slice.
 */
export async function emitScriptApiDeclaration(
  packageRoot: string,
  target: ScriptApiTarget,
  tree: LibrarySourceTree = scriptApiFixtureTree(packageRoot, target),
  read: ReadLibraryOptions = {},
): Promise<string> {
  const { scriptApiToFixtureJson, generateModuleDeclaration } = await loadTypesModules();
  const doc = applyOmittableSlots(
    readTreeDoc(target, tree, scriptApiToFixtureJson),
    target.omittableSlots ?? [],
  );
  return generateModuleDeclaration(scriptApiEntry(packageRoot, target, doc, read)).contents;
}

/**
 * Each symbol's signature and slot types as `emitScriptApiDeclaration` writes
 * them, for the target's reference page. The page lists the doc as upstream
 * wrote it, so an overload an `omittableSlots` entry adds is folded into its
 * documented element's signature as a later arm (see `foldOmittableVariants`).
 */
export async function emitScriptApiSignatures(
  packageRoot: string,
  target: ScriptApiTarget,
  tree: LibrarySourceTree = scriptApiFixtureTree(packageRoot, target),
  read: ReadLibraryOptions = {},
): Promise<SymbolSignature[]> {
  const { scriptApiToFixtureJson, generateModuleSignatures, symbolIdentityKey } =
    await loadTypesModules();
  const asWritten = readTreeDoc(target, tree, scriptApiToFixtureJson);
  const applied = applyOmittableSlots(asWritten, target.omittableSlots ?? []);
  return foldOmittableVariants(
    generateModuleSignatures(scriptApiEntry(packageRoot, target, asWritten, read)),
    generateModuleSignatures(scriptApiEntry(packageRoot, target, applied, read)),
    symbolIdentityKey,
  );
}

/**
 * The `applied` signatures with each omittable variant folded into its
 * documented element. An applied entry is documented while `asWritten` still
 * holds an unclaimed entry of its identity; any other entry is a variant, whose
 * signature line is appended to the one documented `FUNCTION` of the same name,
 * so the documented form stays arm 0 and keeps its own slot types. Entries keep
 * the applied order. Throws naming the function when a variant has no documented
 * element of its name, or several, since its arm would then sit under a row it
 * may not belong to.
 */
export function foldOmittableVariants(
  asWritten: readonly SymbolSignature[],
  applied: readonly SymbolSignature[],
  identityKey: IdentityKey,
): SymbolSignature[] {
  const unclaimed = new Map<string, number>();
  for (const { identity } of asWritten) {
    const key = identityKey(identity);
    unclaimed.set(key, (unclaimed.get(key) ?? 0) + 1);
  }
  const documented: SymbolSignature[] = [];
  const variants: SymbolSignature[] = [];
  for (const entry of applied) {
    const key = identityKey(entry.identity);
    const left = unclaimed.get(key) ?? 0;
    if (left > 0) {
      unclaimed.set(key, left - 1);
      documented.push(entry);
    } else {
      variants.push(entry);
    }
  }
  const arms = new Map<SymbolSignature, string[]>();
  for (const variant of variants) {
    const primaries = documented.filter(
      (entry) =>
        entry.identity.kind === "FUNCTION" && entry.identity.name === variant.identity.name,
    );
    const [primary] = primaries;
    if (primary === undefined || primaries.length > 1) {
      throw new Error(
        `omittableSlots: ${variant.identity.name} has ${primaries.length} documented forms to fold an overload under; expected one.`,
      );
    }
    arms.set(primary, [...(arms.get(primary) ?? []), variant.tsSignature]);
  }
  return documented.map((entry) => {
    const extra = arms.get(entry);
    return extra === undefined
      ? entry
      : { ...entry, tsSignature: [entry.tsSignature, ...extra].join("\n") };
  });
}

/**
 * The api-doc golden is the parsed ref-doc `doc` itself, pretty-printed — the same
 * `{ info, elements }` shape the extension goldens' `<ns>_doc.json` fixtures and
 * every engine fixture feed through `parseDefoldApiDoc`, so the shape stays
 * uniform.
 */
export async function lowerScriptApiApiDoc(
  packageRoot: string,
  target: ScriptApiTarget,
): Promise<string> {
  const { scriptApiToFixtureJson } = await loadTypesModules();
  const doc = parseFixtureDoc(packageRoot, target, scriptApiToFixtureJson);
  return `${JSON.stringify(doc, null, 2)}\n`;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

const UNTYPED_SLOT = "(untyped)";

/**
 * Build the `FidelityReport` (same shape as the LuaLS `fidelity/<ns>.json`) over a
 * parsed ref-doc `doc`. Every function element's param/return type tokens are run
 * through `resolver`; a token the emitter cannot map (`resolver.resolves` false)
 * is counted in `unknownFallbacks` and surfaced in `unknownTokens` rather than
 * hidden behind the coverage number. A slot the parser left with no token at all
 * would otherwise contribute nothing and read as fully covered, so it counts as
 * one unknown fallback listed as `UNTYPED_SLOT`. `undocumentedMembers` counts
 * function elements with an empty description. Deterministic; no I/O.
 */
export function computeScriptApiFidelity(
  namespace: string,
  doc: ScriptApiDoc,
  resolver: TypeResolver,
): FidelityReport {
  let totalMembers = 0;
  let totalTypeTokens = 0;
  let unknownFallbacks = 0;
  let undocumentedMembers = 0;
  const unknownTokens = new Set<string>();

  for (const element of doc.elements) {
    if (element.type !== "FUNCTION") continue;
    totalMembers++;
    if ((element.description ?? "").trim() === "") undocumentedMembers++;
    for (const slot of [...element.parameters, ...element.returnvalues]) {
      for (const token of slot.types.length > 0 ? slot.types : [UNTYPED_SLOT]) {
        totalTypeTokens++;
        if (token === UNTYPED_SLOT || !resolver.resolves(token)) {
          unknownFallbacks++;
          unknownTokens.add(token);
        }
      }
    }
  }

  const coverage =
    totalTypeTokens === 0
      ? 1
      : round3(Math.max(0, Math.min(1, (totalTypeTokens - unknownFallbacks) / totalTypeTokens)));

  return {
    namespace,
    totalMembers,
    totalTypeTokens,
    unknownFallbacks,
    unknownTokens: [...unknownTokens].sort(),
    undocumentedMembers,
    coverage,
  };
}

export async function buildScriptApiFidelity(
  packageRoot: string,
  target: ScriptApiTarget,
): Promise<FidelityReport> {
  const { scriptApiToFixtureJson, resolver } = await loadTypesModules();
  const doc = parseFixtureDoc(packageRoot, target, scriptApiToFixtureJson);
  return computeScriptApiFidelity(target.namespace, doc, resolver);
}

const defaultFetchText: FetchText = async (url) => {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`fetch failed: ${url} -> ${res.status} ${res.statusText}`);
  }
  return res.text();
};

if (import.meta.main) {
  const { toolDataOrExit } = await import("./tool-data-flag");
  const { dataDir: data, reportRoot: root } = toolDataOrExit(
    "packages/cli/src/library/sync-script-api-types.ts",
  );
  const argv = process.argv.slice(2);
  if (argv.includes("--fetch")) {
    for (const target of readScriptApiTargets(data)) {
      await fetchScriptApiFixture(data, target, { fetchText: defaultFetchText });
      console.log(`snapshotted ${target.moduleId} from ${repoSlug(target.repo)}@${target.ref}`);
    }
  }
  if (argv.includes("--fidelity")) {
    for (const target of readScriptApiTargets(data)) {
      const report = await buildScriptApiFidelity(data, target);
      const dest = join(root, target.fidelity);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, `${JSON.stringify(report, null, 2)}\n`);
      console.log(
        `${target.moduleId}: coverage ${(report.coverage * 100).toFixed(1)}% (${report.unknownFallbacks} unknown, ${report.undocumentedMembers} undocumented)`,
      );
    }
  }
}
