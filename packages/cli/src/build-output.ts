import { type Dirent, existsSync, lstatSync, readdirSync, readFileSync, rmdirSync } from "node:fs";
import * as path from "node:path";
import {
  BUNDLED_LIBRARIES,
  type BundledModule,
  bundledModuleOfRequire,
  bundledModules,
  computeOutputRel,
  HSM_LIBRARY,
  isBunTestSource,
  parseBuildConfig,
  requirePathForRel,
  type ScriptKind,
  type SourceOutputKind,
  stripIncludeBase,
  type TranspileDiagnostic,
  type BuildConfig as TsconfigBuildConfig,
} from "@defold-typescript/transpiler";
import {
  assertContained,
  escapesProject,
  fileIdentity,
  firstLinkOnPath,
  removeContained,
  writeContainedFile,
} from "./contained-fs";
import { compileIncludeGlob } from "./include-glob";
import {
  editorHiddenFolder,
  isNonResourcePath,
  readDefignoreLines,
} from "./project-resource-paths";
import type { RuntimeArtifactRels } from "./require-resolution";
import { isTestFolderSource } from "./test-folder";

export type { SourceOutputKind };
export { computeOutputRel, parseBuildConfig, stripIncludeBase };

/**
 * The output layout `tsconfig.json` decides, plus the folder `package.json`
 * picks for the Lua the build writes on its own behalf.
 */
export interface BuildConfig extends TsconfigBuildConfig {
  readonly runtimeDir?: string;
}

export const PROJECT_BUCKET = "<project>";

export function toPosix(p: string, sep: string = path.sep): string {
  return p.split(sep).join("/");
}

/**
 * A tsconfig `paths` target declared against the folder `base`, rebased onto
 * `cwd` as a `./`-led forward-slash path; a target outside `cwd` keeps its `../`.
 */
export function rebasePathsTarget(cwd: string, base: string, target: string): string {
  // A target on another drive has no relative form and stays rooted.
  const relative = toPosix(path.relative(cwd, path.resolve(base, target)));
  return relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)
    ? relative
    : `./${relative}`;
}

const TRANSPILER_SOURCE_RE = /\.(ts|tsx|cts|mts)$/;

export function isTranspilerSource(rel: string): boolean {
  return (
    TRANSPILER_SOURCE_RE.test(toPosix(rel)) && !isBunTestSource(rel) && !isTestFolderSource(rel)
  );
}

export const RUNTIME_DEFAULT_DIR = "lib/defold_typescript";

// A dot is rejected in every folder name, not only `..`: Lua reads a dot in a
// require name as a folder separator, so a dotted folder is written where no
// require can reach it.
function isValidRuntimeDir(value: string): boolean {
  if (value.startsWith("/") || /[\\:]/.test(value)) {
    return false;
  }
  return value.split("/").every((segment) => segment !== "" && !segment.includes("."));
}

// The parsed `package.json`, or undefined when there is none or it does not parse.
function readPackageJson(cwd: string): unknown {
  try {
    return JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * The `package.json` `"defold-typescript"."runtime-dir"` setting, or undefined
 * when there is no `package.json`, it does not parse, or it sets no folder.
 */
export function readRuntimeDir(cwd: string): string | undefined {
  const pkg = readPackageJson(cwd);
  if (typeof pkg !== "object" || pkg === null) {
    return undefined;
  }
  const namespace = (pkg as Record<string, unknown>)["defold-typescript"];
  if (typeof namespace !== "object" || namespace === null || !("runtime-dir" in namespace)) {
    return undefined;
  }
  const value = (namespace as Record<string, unknown>)["runtime-dir"];
  if (typeof value !== "string" || !isValidRuntimeDir(value)) {
    throw new Error(
      `defold-typescript: package.json "defold-typescript"."runtime-dir" is ${JSON.stringify(value)}; it must be a folder under the output root with no leading slash, no "..", and no dot in any folder name, because Lua reads a dot in a require name as a folder separator.`,
    );
  }
  return value;
}

// Checked on the first folder only: `src/build` is an ordinary resource folder.
// Letter case folds, because macOS and Windows write `Build` into `build/`.
function throwIfEditorHidden(outDir: string, defignoreLines: readonly string[]): void {
  const normalized = path.posix.normalize(outDir);
  const hidden = editorHiddenFolder(normalized, defignoreLines, true);
  if (hidden === undefined) {
    return;
  }
  const reason = hidden.startsWith("/")
    ? `.defignore lists ${hidden}, so Defold never loads files under it`
    : `the Defold editor keeps ${hidden}/ for itself and never loads files under it`;
  const hiddenFolder = hidden.replace(/^\//, "");
  const spelled = normalized.split("/").slice(0, hiddenFolder.split("/").length).join("/");
  const caseNote =
    spelled === hiddenFolder
      ? ""
      : `; macOS and Windows treat ${JSON.stringify(spelled)} and ${JSON.stringify(hiddenFolder)} as the same folder`;
  throw new Error(
    `defold-typescript: tsconfig.json "compilerOptions"."outDir" is ${JSON.stringify(outDir)}; ${reason}${caseNote}. Pick another folder, such as "out".`,
  );
}

/** A file's text, or undefined when it cannot be read: the reader TypeScript's config parser takes. */
export function readTextFile(filePath: string): string | undefined {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return undefined;
  }
}

export function readBuildConfig(cwd: string): BuildConfig {
  const tsconfigPath = path.join(cwd, "tsconfig.json");
  if (readTextFile(tsconfigPath) === undefined) {
    throw new Error(
      `defold-typescript build: no tsconfig.json at ${cwd}; run 'defold-typescript init' first.`,
    );
  }
  return validatedBuildConfig(cwd, parseBuildConfig(tsconfigPath, readTextFile));
}

/**
 * The build config, or undefined when `tsconfig.json` cannot be read or parsed.
 * A setting `readBuildConfig` rejects still throws its error.
 */
export function readBuildConfigIfPresent(cwd: string): BuildConfig | undefined {
  let config: TsconfigBuildConfig;
  try {
    config = parseBuildConfig(path.join(cwd, "tsconfig.json"), readTextFile);
  } catch {
    return undefined;
  }
  return validatedBuildConfig(cwd, config);
}

function validatedBuildConfig(cwd: string, config: TsconfigBuildConfig): BuildConfig {
  if (config.outDir !== undefined && escapesProject(config.outDir)) {
    throw new Error(
      `defold-typescript: tsconfig.json "compilerOptions"."outDir" is ${JSON.stringify(config.outDir)}; it must be a folder inside the project, with no leading slash, no drive and no "..", because the build writes only inside the project folder.`,
    );
  }
  if (config.outDir !== undefined && config.outDir !== "" && config.outDir !== ".") {
    throwIfEditorHidden(config.outDir, readDefignoreLines(cwd));
  }
  const runtimeDir = readRuntimeDir(cwd);
  return { ...config, ...(runtimeDir !== undefined ? { runtimeDir } : {}) };
}

/**
 * The human line `build` and `watch` print after a build, and a second line
 * naming the runtime files it deleted when there are any.
 */
export function formatBuildLine(
  written: readonly string[],
  removed: readonly string[] = [],
): string {
  const list = written.length === 0 ? "" : `: ${written.join(", ")}`;
  const wrote = `defold-typescript build: wrote ${written.length} files${list}\n`;
  if (removed.length === 0) {
    return wrote;
  }
  return `${wrote}defold-typescript build: removed ${removed.length} unused runtime files: ${removed.join(", ")}\n`;
}

export function isFileIncluded(rel: string, include: readonly string[]): boolean {
  // Watch events can carry either separator regardless of host OS, so normalize
  // both before matching the posix-shaped include globs.
  const posix = rel.replace(/\\/g, "/");
  return include.some((pattern) => compileIncludeGlob(pattern).matches(posix));
}

// Excluding parens from the type-argument body keeps a later call expression on
// the same line from being swallowed into it; one nesting level covers `Box<T>`.
const TYPE_ARGS = String.raw`(?:<(?:[^<>()]|<[^<>()]*>)*>\s*)?`;

function factoryCall(name: string): RegExp {
  return new RegExp(String.raw`\b${name}\s*${TYPE_ARGS}\(`);
}

// A `.ts` source carries no Defold component kind of its own; the lifecycle
// factory it calls is the signal. The call is matched (trailing `(`, with or
// without an explicit type-argument list) so a bare import of the factories does
// not decide the kind. `editor-script` is a disjoint marker, so its order
// relative to the runtime three is irrelevant; precedence among the runtime
// kinds is render > gui > script; a source using no factory emits as a Lua
// module.
const FACTORY_KINDS: ReadonlyArray<readonly [ScriptKind, RegExp]> = [
  ["editor-script", factoryCall("defineEditorScript")],
  ["render-script", factoryCall("defineRenderScript")],
  ["gui-script", factoryCall("defineGuiScript")],
  ["script", factoryCall("defineScript")],
];

export function detectSourceOutputKind(source: string): SourceOutputKind {
  for (const [kind, re] of FACTORY_KINDS) {
    if (re.test(source)) {
      return kind;
    }
  }
  return "module";
}

// How each runtime artifact names itself when it contends for its own output
// path. No source produced it, so a contested-path failure has no source rel to
// print and says what the file is instead.
export const LUALIB_BUNDLE_LABEL = "the TypeScript standard-library bundle";
export const TIMERS_RUNTIME_LABEL = "the timers polyfill runtime";

// Every file the build writes on its own behalf sits in one folder under the
// output root, so the project root holds none of them and one ignore line
// covers them all. The transpiler emits each artifact's internal require name;
// the build respells every require to the path joined here.
function runtimeRel(config: BuildConfig, file: string): string {
  const { outDir } = config;
  const root = outDir === undefined || outDir === "" || outDir === "." ? "" : outDir;
  return path.posix.join(root, config.runtimeDir ?? RUNTIME_DEFAULT_DIR, file);
}

// The synthesized lualib bundle lands once in the runtime folder, so every
// script reaches the same copy whichever subfolder it lives in.
export function lualibBundleRel(config: BuildConfig): string {
  return runtimeRel(config, "lualib_bundle.lua");
}

// The timers polyfill runtime lands once in the runtime folder next to the
// lualib bundle, which it requires.
export function timersModuleRel(config: BuildConfig): string {
  return runtimeRel(config, "timers.lua");
}

// Each bundled library module lands at `<id>/<module>.lua` in the runtime
// folder, beside the bundle hsm's `async` requires.
export function libraryModuleRel(
  config: BuildConfig,
  module: Pick<BundledModule, "library" | "name">,
): string {
  return runtimeRel(config, `${module.library.id}/${module.name}.lua`);
}

/** Where each named bundled library module lands, keyed by require name. */
export function libraryModuleRels(
  config: BuildConfig,
  requireNames: Iterable<string>,
): Record<string, string> {
  const rels: Record<string, string> = {};
  for (const requireName of requireNames) {
    const module = bundledModuleOfRequire(requireName);
    if (module !== undefined) {
      rels[requireName] = libraryModuleRel(config, module);
    }
  }
  return rels;
}

// Every path the build writes on its own behalf rather than for a source: the
// lualib bundle, the timers runtime, and every bundled library module. Each is
// written only when a program needs it, but any of them may be on disk from an
// earlier build, so watch and the orphan scan treat the whole set as the build's
// own.
export function builtinRuntimeRels(config: BuildConfig): string[] {
  return [
    lualibBundleRel(config),
    timersModuleRel(config),
    ...BUNDLED_LIBRARIES.flatMap((library) =>
      bundledModules(library).map((module) => libraryModuleRel(config, module)),
    ),
  ];
}

/** The runtime files a build produced: each artifact its requires were respelled to. */
export function producedRuntimeRels(rels: RuntimeArtifactRels): string[] {
  return [
    ...(rels.lualibRel !== undefined ? [rels.lualibRel] : []),
    ...(rels.timersRel !== undefined ? [rels.timersRel] : []),
    ...Object.values(rels.libraryRels ?? {}),
  ];
}

const SCRIPT_KINDS: readonly ScriptKind[] = [
  "script",
  "gui-script",
  "render-script",
  "editor-script",
];

export function outputRelsForSource(rel: string, config: BuildConfig): string[] {
  const outputs = [
    computeOutputRel(rel, config, "module"),
    ...SCRIPT_KINDS.map((kind) => computeOutputRel(rel, config, kind)),
  ];
  return outputs.flatMap((output) => [output, `${output}.map`]);
}

const SOURCE_MAPPING_URL_PREFIX = "--# sourceMappingURL=";

// Whether the output ends with the trailer that references a map. Only the
// trailer's presence counts, not the map name it carries: on a disk that ignores
// case, a path's spelling differs from the name another root's write put there.
function referencesMap(cwd: string, outputRel: string): boolean {
  const text = readTextFile(path.join(cwd, outputRel));
  if (text === undefined) {
    return false;
  }
  const lines = text.replace(/\n$/, "").split("\n");
  return lines[lines.length - 1]?.startsWith(SOURCE_MAPPING_URL_PREFIX) ?? false;
}

// The source a map names: its first `sources` entry under its `sourceRoot`,
// resolved against the map's folder, as a debugger reads it. A missing,
// unreadable or malformed map names nothing.
function sourceNamedByMap(cwd: string, mapRel: string): string | undefined {
  const text = readTextFile(path.join(cwd, mapRel));
  if (text === undefined) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }
  const { sourceRoot, sources } = parsed as Record<string, unknown>;
  const [source] = Array.isArray(sources) ? sources : [];
  if (typeof source !== "string" || (sourceRoot !== undefined && typeof sourceRoot !== "string")) {
    return undefined;
  }
  return path.posix.join(path.posix.dirname(toPosix(mapRel)), sourceRoot ?? "", source);
}

// The source the map an output references names. A map the output does not
// reference names nothing: an earlier release left it beside a companion that
// replaced the output it was written for.
function mapSourceOf(cwd: string, outputRel: string): string | undefined {
  return referencesMap(cwd, outputRel) ? sourceNamedByMap(cwd, `${outputRel}.map`) : undefined;
}

/**
 * The outputs on disk that `rel` wrote, without their maps, read back from the
 * maps they reference: a failing source plans the path its current text would
 * produce, which after a kind switch is not the path it wrote. An output belongs
 * to `rel` when it references its map and the map names `rel`. A module-kind
 * file that references no map belongs to `rel` as a companion once one of
 * `rel`'s script-kind outputs does. A missing, unreadable or malformed map
 * attributes nothing.
 */
export function writtenOutputsOnDisk(cwd: string, rel: string, config: BuildConfig): string[] {
  const source = path.posix.normalize(toPosix(rel));
  const moduleRel = computeOutputRel(rel, config, "module");
  const scripts = SCRIPT_KINDS.map((kind) => computeOutputRel(rel, config, kind)).filter(
    (output) => mapSourceOf(cwd, output) === source,
  );
  if (mapSourceOf(cwd, moduleRel) === source) {
    return [moduleRel, ...scripts];
  }
  const companion =
    scripts.length > 0 && existsSync(path.join(cwd, moduleRel)) && !referencesMap(cwd, moduleRel);
  return companion ? [...scripts, moduleRel] : scripts;
}

/**
 * `outputs`, the paths a source the build does not write plans, without each
 * one whose output on disk references a map naming another source: that file is
 * the other source's, so the plan must not keep it from that source's prune. A
 * path with no file, no trailer, or no readable map stays.
 */
export function withoutOtherSourcesOutputs(
  cwd: string,
  rel: string,
  outputs: readonly string[],
): string[] {
  const source = path.posix.normalize(toPosix(rel));
  return outputs.filter((output) => {
    const owner = mapSourceOf(cwd, output);
    return owner === undefined || owner === source;
  });
}

// A trailer banner stamped on every generated artifact so the orphan scan can
// tell tool output from hand-authored Lua. It is a trailer (never a leading
// line) because the source map is line-indexed: a leading banner would shift
// every mapped line and break debugging. When a sourceMappingURL directive is
// also written it stays the file's last line (debuggers only honor it at
// end-of-file), so the banner precedes it. The orphan scan matches the banner
// on any line, so its position never matters to detection.
export const GENERATED_BANNER = "--# defold-typescript:generated";

function carriesGeneratedBanner(content: string): boolean {
  return content.split("\n").some((line) => line.trim() === GENERATED_BANNER);
}

export function hasGeneratedBanner(cwd: string, rel: string): boolean {
  let content: string;
  try {
    content = readFileSync(path.join(cwd, rel), "utf8");
  } catch {
    return false;
  }
  return carriesGeneratedBanner(content);
}

// Remove the folder `rel` once nothing is left in it.
function removeFolderIfEmpty(cwd: string, rel: string): void {
  const abs = path.join(cwd, rel);
  let entries: string[];
  try {
    // Only a real folder: the build never makes a link there, so a link is
    // someone else's and stays.
    if (!lstatSync(abs).isDirectory()) {
      return;
    }
    entries = readdirSync(abs);
  } catch {
    // No folder: nothing to remove.
    return;
  }
  if (entries.length === 0) {
    rmdirSync(assertContained(cwd, rel));
  }
}

const HAND_WRITTEN_LUA_RE = /\.(lua|script|gui_script|render_script|editor_script)$/;

// Which of `requireNames` a Lua or script file the editor loads names in quotes.
// A file carrying the banner is the build's own and is left out. A plain text
// match rather than a require scan, because hand-written Lua often writes
// `require "x"`; a name matched anywhere, even in a comment, only keeps a file.
function requireNamesInHandWrittenLua(cwd: string, requireNames: readonly string[]): Set<string> {
  const defignoreLines = readDefignoreLines(cwd);
  const found = new Set<string>();
  const visit = (rel: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(rel === "" ? cwd : path.join(cwd, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (isNonResourcePath(child, defignoreLines)) continue;
      if (entry.isDirectory()) {
        visit(child);
        continue;
      }
      if (!entry.isFile() || !HAND_WRITTEN_LUA_RE.test(entry.name)) continue;
      const text = readTextFile(path.join(cwd, child));
      if (text === undefined || carriesGeneratedBanner(text)) continue;
      quotedRequireNames(text, requireNames, found);
    }
  };
  visit("");
  return found;
}

// Add to `found` each of `requireNames` that `text` names in quotes.
function quotedRequireNames(
  text: string,
  requireNames: readonly string[],
  found: Set<string>,
): void {
  for (const name of requireNames) {
    if (text.includes(`"${name}"`) || text.includes(`'${name}'`)) {
      found.add(name);
    }
  }
}

// Grow `kept` with every candidate a kept candidate requires, until nothing
// more is added. Generated runtime Lua already names each require by the
// project's runtime path, so the quoted match finds every edge.
function addRuntimeDependencies(
  cwd: string,
  kept: Set<string>,
  candidates: readonly string[],
): void {
  let pending = [...kept];
  while (pending.length > 0) {
    const others = candidates.filter((rel) => !kept.has(rel));
    const names = others.map(requirePathForRel);
    const found = new Set<string>();
    for (const rel of pending) {
      const text = readTextFile(path.join(cwd, rel));
      if (text !== undefined) {
        quotedRequireNames(text, names, found);
      }
    }
    pending = others.filter((rel) => found.has(requirePathForRel(rel)));
    for (const rel of pending) {
      kept.add(rel);
    }
  }
}

/**
 * The outputs one prune pass keeps: each live path and its map, under any
 * spelling. `hasPath` compares text alone, while `has` also matches the file a
 * path reaches and follows a link to do so, so a caller that must refuse a link
 * checks containment between the two.
 */
export interface LiveOutputs {
  has(rel: string): boolean;
  hasPath(rel: string): boolean;
}

// A live path matches by string or by the file it reaches: a disk that ignores
// case or normalizes Unicode reads two spellings as one file, so a string
// compare alone would delete a live output through another name. The live
// paths' identities are read once, on the first candidate that exists and
// misses the strings, so one lookup serves a whole pass only while the pass
// writes nothing between its first prune and its last.
export function liveOutputs(cwd: string, rels: readonly string[]): LiveOutputs {
  const paths = new Set(rels.flatMap((rel) => [rel, `${rel}.map`]));
  let identities: ReadonlySet<string> | undefined;
  return {
    has(rel) {
      if (paths.has(rel)) {
        return true;
      }
      const identity = fileIdentity(path.join(cwd, rel));
      if (identity === undefined) {
        return false;
      }
      identities ??= identitiesOf(cwd, paths);
      return identities.has(identity);
    },
    hasPath(rel) {
      return paths.has(rel);
    },
  };
}

function identitiesOf(cwd: string, rels: Iterable<string>): Set<string> {
  const identities = new Set<string>();
  for (const rel of rels) {
    const identity = fileIdentity(path.join(cwd, rel));
    if (identity !== undefined) {
      identities.add(identity);
    }
  }
  return identities;
}

// `rels` without each path `live` holds, by string or by the file it reaches,
// through the same lookup every other prune uses.
function withoutLiveFiles(cwd: string, rels: readonly string[], live: readonly string[]): string[] {
  const lookup = liveOutputs(cwd, live);
  return rels.filter((rel) => !lookup.has(rel));
}

/**
 * Remove each runtime file a build with no failures did not produce, with its
 * map, and each library folder that leaves empty. `live` is every path this
 * build owns: the runtime files it produced and each source and companion
 * output. A file stays when it lacks the generated banner, when it is the file
 * at a path in `live`, under any spelling the disk reads as that file, or when
 * a hand-written Lua or script file in the project requires it
 * by name; a file kept for hand-written Lua also keeps every runtime file it
 * requires. Returns the removed files, sorted.
 */
export function pruneUnusedRuntimeOutputs(
  cwd: string,
  config: BuildConfig,
  live: readonly string[],
): string[] {
  const owned = new Set(live);
  const candidates = withoutLiveFiles(
    cwd,
    builtinRuntimeRels(config).filter((rel) => !owned.has(rel) && hasGeneratedBanner(cwd, rel)),
    live,
  );
  if (candidates.length === 0) {
    return [];
  }
  const required = requireNamesInHandWrittenLua(cwd, candidates.map(requirePathForRel));
  const kept = new Set(candidates.filter((rel) => required.has(requirePathForRel(rel))));
  addRuntimeDependencies(cwd, kept, candidates);
  const removed = candidates.filter((rel) => !kept.has(rel));
  for (const rel of removed) {
    removeContained(cwd, rel);
    removeContained(cwd, `${rel}.map`);
  }
  for (const library of BUNDLED_LIBRARIES) {
    const folderRel = runtimeRel(config, library.id);
    if (removed.some((rel) => rel.startsWith(`${folderRel}/`))) {
      removeFolderIfEmpty(cwd, folderRel);
    }
  }
  return removed.sort();
}

// The output-root paths earlier releases wrote the build's own Lua to, each
// named after the artifact's internal require name. Only hsm shipped there.
function legacyRuntimeRels(config: BuildConfig): string[] {
  const { outDir } = config;
  const root = outDir === undefined || outDir === "" || outDir === "." ? "" : outDir;
  return [
    "lualib_bundle.lua",
    "defold_typescript_timers.lua",
    ...bundledModules(HSM_LIBRARY).map(({ name }) => `${HSM_LIBRARY.requireRoot}/${name}.lua`),
  ].map((rel) => path.posix.join(root, rel));
}

/**
 * Remove the runtime files an earlier build wrote at the output root, so an
 * upgraded project keeps one copy of each, in the runtime folder. A file goes
 * only when it carries the generated banner and nothing this build writes —
 * a runtime file or a live source's output — lands on it; the old hsm folder
 * goes only once that leaves it empty.
 */
export function pruneLegacyRuntimeOutputs(
  cwd: string,
  config: BuildConfig,
  liveSources: readonly string[],
): void {
  const live = new Set([
    ...builtinRuntimeRels(config),
    ...liveSources.flatMap((rel) => outputRelsForSource(rel, config)),
  ]);
  const stale = legacyRuntimeRels(config).filter(
    (rel) => !live.has(rel) && hasGeneratedBanner(cwd, rel),
  );
  for (const rel of withoutLiveFiles(cwd, stale, [...live])) {
    removeContained(cwd, rel);
    removeContained(cwd, `${rel}.map`);
  }
  const { outDir } = config;
  removeFolderIfEmpty(cwd, path.posix.join(outDir ?? "", HSM_LIBRARY.requireRoot));
}

// Delete every output a source could have produced that `live` does not hold.
// `live` holds every output a held source maps to, not only the pruned
// source's: two include roots under one `outDir` give two sources the same
// alternative paths, so one source's output is among the other's alternatives.
// A live path matches by string first, and every other path is checked for
// containment before it is matched by the file it reaches, since that match
// follows a link; one lookup serves every prune of a pass. Every other generated
// path the source could produce is stale, so a kind switch never leaves the prior
// artifact behind. A file there without the generated banner is hand-written
// and stays, while a map there goes, since only the build writes maps. A set
// rather than one rel: a script-kind source that exports values writes both its
// component resource and its companion module, and the module-kind path is one
// of its own alternatives. With no `live`, removes the source's generated
// outputs and every map. Containment is checked before anything there is read,
// so a link at an alternative path fails the build as at a written path; and
// only a regular file is read or removed, since the build writes nothing else
// and a named pipe there would block the read.
export function pruneAlternativeOutputs(
  cwd: string,
  rel: string,
  config: BuildConfig,
  live?: LiveOutputs,
): void {
  for (const outputRel of outputRelsForSource(rel, config)) {
    if (live?.hasPath(outputRel)) {
      continue;
    }
    const abs = assertContained(cwd, outputRel);
    if (live?.has(outputRel) || !lstatSync(abs, { throwIfNoEntry: false })?.isFile()) {
      continue;
    }
    if (outputRel.endsWith(".map") || hasGeneratedBanner(cwd, outputRel)) {
      removeContained(cwd, outputRel);
    }
  }
}

/**
 * The removal counterpart of `pruneAlternativeOutputs`: delete the files that
 * removed source `rel` left, out of `outputs`, the outputs it last wrote. A path
 * `live` holds stays. An output goes only while `writtenOutputsOnDisk` still
 * lists it as `rel`'s and it carries the generated banner, since the companion
 * rule alone would claim a hand-written file beside a script output that
 * references no map. An output's map goes while it names `rel`, whoever owns
 * the output, so a hand-written replacement keeps no stale map. Every path is
 * decided before any is removed, because the companion rule reads a script
 * output's map.
 */
export function pruneRemovedSourceOutputs(
  cwd: string,
  rel: string,
  config: BuildConfig,
  outputs: readonly string[],
  live: LiveOutputs,
): void {
  const source = path.posix.normalize(toPosix(rel));
  const owned = new Set(writtenOutputsOnDisk(cwd, rel, config));
  const stale: string[] = [];
  for (const outputRel of outputs) {
    if (!live.has(outputRel) && owned.has(outputRel) && hasGeneratedBanner(cwd, outputRel)) {
      stale.push(outputRel);
    }
    const mapRel = `${outputRel}.map`;
    if (!live.has(mapRel) && sourceNamedByMap(cwd, mapRel) === source) {
      stale.push(mapRel);
    }
  }
  for (const staleRel of stale) {
    removeContained(cwd, staleRel);
  }
}

export interface FailureEntry {
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
}

// A build failure carrying one structured entry per diagnostic (position kept),
// so callers can surface located `file:line:column` rows instead of parsing the
// combined message string. `written` lists the outputs the failed build still
// wrote for its sources without errors, so `watch` can reload them later.
export class BuildFailureError extends Error {
  readonly entries: ReadonlyArray<{
    readonly file: string;
    readonly message: string;
    readonly line?: number;
    readonly column?: number;
  }>;
  readonly written: readonly string[];

  constructor(
    message: string,
    entries: ReadonlyArray<{
      readonly file: string;
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    }>,
    written: readonly string[] = [],
  ) {
    super(message);
    this.name = "BuildFailureError";
    this.entries = entries;
    this.written = written;
  }
}

export function collectFailures(
  diagnostics: readonly TranspileDiagnostic[],
): Map<string, FailureEntry[]> {
  const failures = new Map<string, FailureEntry[]>();
  for (const diag of diagnostics) {
    // Advisory diagnostics (e.g. the deprecated direct `go.property` call) warn
    // but never fail the build — the call still registers at runtime.
    if (diag.category === "warning") {
      continue;
    }
    const bucket = diag.file ?? PROJECT_BUCKET;
    const entry: FailureEntry = {
      message: diag.message,
      ...(diag.line !== undefined ? { line: diag.line } : {}),
      ...(diag.column !== undefined ? { column: diag.column } : {}),
    };
    const list = failures.get(bucket);
    if (list) {
      list.push(entry);
    } else {
      failures.set(bucket, [entry]);
    }
  }
  return failures;
}

/**
 * The advisory transpile diagnostics as `warnings` lines: `<file>:<line>:<column>: <message>`,
 * or `<file>: <message>` when the diagnostic carries no position.
 */
export function formatTranspileWarnings(diagnostics: readonly TranspileDiagnostic[]): string[] {
  return diagnostics
    .filter((diag) => diag.category === "warning")
    .map((diag) => {
      const file = diag.file ?? PROJECT_BUCKET;
      const where =
        diag.line !== undefined && diag.column !== undefined
          ? `${file}:${diag.line}:${diag.column}`
          : file;
      return `${where}: ${diag.message}`;
    });
}

/**
 * Fails each source inside `outDir`: `tsc` leaves that folder out of the
 * program, so the editor never type-checks it. Case folds, so one project
 * fails the same way on every OS.
 */
export function addSourcesInsideOutDir(
  failures: Map<string, FailureEntry[]>,
  sources: Iterable<string>,
  config: BuildConfig,
): void {
  const { outDir } = config;
  if (outDir === undefined || outDir === "" || outDir === ".") {
    return;
  }
  const folder = path.posix.normalize(outDir).replace(/\/$/, "");
  if (folder === "" || folder === ".") {
    return;
  }
  const prefix = `${folder.toLowerCase()}/`;
  for (const rel of sources) {
    if (!rel.toLowerCase().startsWith(prefix)) {
      continue;
    }
    const entry: FailureEntry = {
      message: `${rel} is inside tsconfig.json "compilerOptions"."outDir" (${JSON.stringify(outDir)}), which tsc and the editor leave out of the program, so it is never type-checked; move it out of that folder.`,
    };
    const list = failures.get(rel);
    if (list) {
      list.push(entry);
    } else {
      failures.set(rel, [entry]);
    }
  }
}

export function throwIfFailures(
  failures: ReadonlyMap<string, FailureEntry[]>,
  written: readonly string[] = [],
): void {
  if (failures.size === 0) {
    return;
  }
  const entries = [...failures.entries()].flatMap(([file, list]) =>
    list.map((entry) => ({ file, ...entry })),
  );
  const formatted = entries
    .map(({ file, message, line, column }) =>
      line !== undefined && column !== undefined
        ? `  ${file}:${line}:${column}: ${message}`
        : `  ${file}: ${message}`,
    )
    .join("\n");
  throw new BuildFailureError(
    `defold-typescript build: ${failures.size} file(s) failed:\n${formatted}`,
    entries,
    written,
  );
}

/**
 * Refuses an alongside build holding a source under a linked folder: its output
 * would land in the link's target, which other projects may link as well. A
 * file link is not refused, since its output is written in the project's own
 * folder.
 */
export function throwOnLinkedAlongsideSources(
  cwd: string,
  sources: readonly string[],
  config: BuildConfig,
): void {
  const { outDir } = config;
  if (outDir !== undefined && outDir !== "" && outDir !== ".") {
    return;
  }
  const textByLink = new Map<string, string>();
  for (const rel of sources) {
    const link = firstLinkOnPath(cwd, path.posix.dirname(rel));
    if (link !== undefined && !textByLink.has(link.linkRel)) {
      textByLink.set(link.linkRel, link.text);
    }
  }
  if (textByLink.size === 0) {
    return;
  }
  const entries = [...textByLink].map(([file, text]) => ({
    file,
    message: `${file} is a symbolic link to ${text}; output cannot be written next to its sources. Set "compilerOptions"."outDir" in tsconfig.json so they compile under it.`,
  }));
  const formatted = entries.map(({ file, message }) => `  ${file}: ${message}`).join("\n");
  throw new BuildFailureError(
    `defold-typescript build: ${entries.length} linked source folder(s) need an outDir:\n${formatted}`,
    entries,
  );
}

/**
 * Rewrites a map's `sourceRoot` to reach the authored source from the output
 * file, which is the one relation only the build knows. `sources` is left as the
 * bare basename the Local Lua Debugger's `scriptRoots` resolution expects.
 *
 * The map comes back untouched — byte for byte, so an alongside build's output
 * never moves — whenever the correction is empty or cannot be trusted: a map
 * that does not parse, and a map naming more than one source, which no single
 * `sourceRoot` can relocate.
 */
export function retargetSourceRoot(
  map: string | undefined,
  scriptRel: string,
  sourceRel: string,
): string | undefined {
  if (map === undefined) return undefined;
  const sourceRoot = path.posix.relative(
    path.posix.dirname(toPosix(scriptRel)),
    path.posix.dirname(toPosix(sourceRel)),
  );
  return withSourceRoot(map, sourceRoot);
}

/**
 * Points a bundled library module's map at the `.ts` it was compiled from, which
 * sits in `sourceDir` outside the output tree: the workspace source, or the copy
 * under `node_modules`. The root is taken between absolute paths, since a cwd-relative
 * path that climbs out of the project resolves against the process's directory.
 * The map comes back unchanged when no relative root reaches the source (another
 * drive on Windows): the Local Lua Debugger joins `sourceRoot` after the map's
 * folder, so it cannot name one.
 */
export function retargetLibrarySourceMap(
  cwd: string,
  moduleRel: string,
  map: string | undefined,
  sourceDir: string,
): string | undefined {
  if (map === undefined) return undefined;
  const sourceRoot = path.relative(path.dirname(path.join(cwd, moduleRel)), sourceDir);
  if (path.isAbsolute(sourceRoot)) return map;
  return withSourceRoot(map, toPosix(sourceRoot));
}

function withSourceRoot(map: string, sourceRoot: string): string {
  if (sourceRoot === "") return map;
  let parsed: unknown;
  try {
    parsed = JSON.parse(map);
  } catch {
    return map;
  }
  if (typeof parsed !== "object" || parsed === null) return map;
  const { sources } = parsed as Record<string, unknown>;
  if (!Array.isArray(sources) || sources.length !== 1) return map;
  return JSON.stringify({ ...(parsed as Record<string, unknown>), sourceRoot });
}

/**
 * Writes the script and its map, and resolves whether the script itself was
 * created or changed. A map-only change does not count: `written` never lists
 * maps. With no map, removes the map an earlier write left beside the script,
 * which the script no longer references.
 */
export function writeScriptFile(
  cwd: string,
  scriptRel: string,
  lua: string,
  map: string | undefined,
): boolean {
  if (map) {
    const mapBasename = `${path.posix.basename(scriptRel)}.map`;
    writeContainedFile(cwd, `${scriptRel}.map`, map);
    // The sourceMappingURL directive must stay the file's last line: the Local
    // Lua Debugger only honors it at end-of-file (its matcher anchors `%s*$`),
    // so the banner is appended before it, not after.
    return writeContainedFile(
      cwd,
      scriptRel,
      `${lua}\n${GENERATED_BANNER}\n${SOURCE_MAPPING_URL_PREFIX}${mapBasename}\n`,
    );
  }
  const changed = writeContainedFile(cwd, scriptRel, `${lua}\n${GENERATED_BANNER}\n`);
  removeContained(cwd, `${scriptRel}.map`);
  return changed;
}
