// Pure parse->emit core of the `[dependencies]`-driven extension typing pipeline.
// Given one extension `.script_api` (YAML) text it produces one `.d.ts`
// declaration per top-level table — a `@globalTable` module, or an engine
// namespace's ambient form — lowering each table through `convertChunks`, the
// survey's own per-table lowering (`splitTopLevelEntries` then
// `scriptApiToFixtureJson`, YAML -> core ref-doc JSON), and feeding it to
// `generateGlobalTableDeclaration`, the same call regen uses to write the
// committed extension goldens (`packages/types/extension-goldens/`). Each
// namespace is read from its table's own `name`, never a caller argument.
// Reading bytes out of a resolved archive, writing into `.defold-types/`, and the
// CLI `resolve` verb live elsewhere; this stays text-pure and IO-free.

import type { LibraryIndexSlotClassifications, SymbolSignature } from "@defold-typescript/types";
import { loadApiTargetsRegistry, type RegistryTargetModule } from "./api-registry";

// Shared with the committed extension goldens, which import branded engine
// handles from the types package's core-types via this relative path. Only
// emitted when the declaration actually references one.
const EXTENSION_CORE_TYPES_IMPORT = "../src/core-types";

export interface EmittedExtension {
  namespace: string;
  contents: string;
  dropped: string[];
}

// The `cli-runtime` functions that lower a `.script_api` table by table.
export interface ScriptApiLowering {
  scriptApiToFixtureJson: (text: string) => string;
  splitTopLevelEntries: (text: string) => string[];
}

export interface ApiDocJson {
  info: { namespace: string };
}

interface RegenEntry {
  namespace: string;
  doc: unknown;
  outFile: string;
  importsFrom?: string;
  indexBaseSource?: {
    pages: readonly string[];
    classifications: LibraryIndexSlotClassifications;
  };
  ownsConstantUnionAliases?: boolean;
}

interface RegenModule {
  generateModuleDeclaration: (entry: RegenEntry) => { contents: string; dropped: string[] };
  generateGlobalTableDeclaration: (entry: RegenEntry) => { contents: string; dropped: string[] };
  generateModuleSignatures: (entry: RegenEntry) => SymbolSignature[];
}

// Every namespace a registered engine target declares. A doc adding members to
// one (Spine's `gui`) stays ambient: a module cannot extend the engine's global.
export function engineNamespaces(): ReadonlySet<string> {
  return new Set(
    loadApiTargetsRegistry().flatMap((target) =>
      ((target.modules ?? []) as readonly RegistryTargetModule[]).map((m) => m.namespace),
    ),
  );
}

// Imported by specifier (mirrors `extension-archive.ts`): Node's loader reads a
// path as a URL and never strips types under `node_modules`, so the emitter is
// reached through the types package's `cli-runtime` export, which each runtime
// resolves to the entry its condition names. The import stays dynamic so
// `regen.ts`'s fixture-reading module graph loads only when a verb needs it.
async function loadEmitter(): Promise<ScriptApiLowering & RegenModule> {
  return (await import("@defold-typescript/types/cli-runtime")) as ScriptApiLowering & RegenModule;
}

// Lower every top-level table in one `.script_api` to ref-doc JSON, each its own
// doc as `b2d` and `b2d.body` are, skipping chunks that declare no table and
// naming the `label` and `source` on any other error. `resolve`, the survey and
// registration parity all lower through here, so a survey page shows what
// `resolve` declares for its table.
export function convertChunks(
  text: string,
  source: string,
  lowering: ScriptApiLowering,
  label: string,
): ApiDocJson[] {
  const docs: ApiDocJson[] = [];
  for (const chunk of lowering.splitTopLevelEntries(text)) {
    try {
      docs.push(JSON.parse(lowering.scriptApiToFixtureJson(chunk)));
    } catch (error) {
      if (/no top-level `type: table`/.test((error as Error).message)) continue;
      throw new Error(`${label}: ${source}: ${(error as Error).message}`);
    }
  }
  return docs;
}

// The regen entry for one extension doc, shared by its declaration and its
// signatures so the two cannot be emitted from different preparations. The
// declaration owns no constant-union alias: an extension declaring an engine
// namespace (`gui`) would otherwise re-declare the engine module's aliases.
function extensionEntry(
  doc: { info: { namespace: string } },
  pages: readonly string[] = [],
  classifications: LibraryIndexSlotClassifications = new Map(),
): RegenEntry {
  const namespace = doc.info.namespace;
  return {
    namespace,
    doc,
    outFile: `${namespace}.d.ts`,
    importsFrom: EXTENSION_CORE_TYPES_IMPORT,
    indexBaseSource: { pages, classifications },
    ownsConstantUnionAliases: false,
  };
}

// Doc-level core shared by the YAML entrypoint and the extension golden parity
// guard. The doc is the post-`scriptApiToFixtureJson` ref-doc JSON, so passing a
// committed `fixtures/<ns>_doc.json` reproduces the committed
// `extension-goldens/<ns>.d.ts` byte-for-byte (regen writes the same
// `generateGlobalTableDeclaration` output with no formatting pass). `pages` are the
// curated library pages documenting this doc, whose indexes `classifications`
// classifies and the declaration notes; an uncurated extension has none and
// gains no note. A namespace an engine target declares stays ambient; any other
// is a `@globalTable` module.
export async function emitExtensionDeclarationFromDoc(
  doc: { info: { namespace: string } },
  pages: readonly string[] = [],
  classifications: LibraryIndexSlotClassifications = new Map(),
  engine: ReadonlySet<string> = engineNamespaces(),
): Promise<EmittedExtension> {
  const { generateGlobalTableDeclaration, generateModuleDeclaration } = await loadEmitter();
  const entry = extensionEntry(doc, pages, classifications);
  const { contents, dropped } = engine.has(entry.namespace)
    ? generateModuleDeclaration(entry)
    : generateGlobalTableDeclaration(entry);
  return { namespace: entry.namespace, contents, dropped };
}

// Each symbol's signature and slot types as the declaration above writes them,
// for a reference page to show. The ambient and `@globalTable` forms wrap one
// emitted module body, so the signatures need no engine-namespace branch.
export async function emitExtensionSignaturesFromDoc(doc: {
  info: { namespace: string };
}): Promise<SymbolSignature[]> {
  const { generateModuleSignatures } = await loadEmitter();
  return generateModuleSignatures(extensionEntry(doc));
}

// One declaration per top-level table of `scriptApiYaml`, in file order; a file
// with no table declares nothing. `source` names the file in an error. Each
// table is handed every curated page of the file: an index classification is
// keyed by its element's full name, so a table notes only its own slots.
export async function emitExtensionDeclarations(
  scriptApiYaml: string,
  source: string,
  pages: readonly string[] = [],
  classifications: LibraryIndexSlotClassifications = new Map(),
  engine: ReadonlySet<string> = engineNamespaces(),
): Promise<EmittedExtension[]> {
  const docs = convertChunks(scriptApiYaml, source, await loadEmitter(), "resolve");
  const emitted: EmittedExtension[] = [];
  for (const doc of docs) {
    emitted.push(await emitExtensionDeclarationFromDoc(doc, pages, classifications, engine));
  }
  return emitted;
}
