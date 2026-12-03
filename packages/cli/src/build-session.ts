import { readFileSync } from "node:fs";
import * as path from "node:path";
import {
  bundledModuleOfRequire,
  createTranspileSession,
  requireLibrarySourceDir,
  rewriteEmittedRequires,
  type SceneComponentIndex,
  type SceneObjectComponents,
  type TranspileProjectResult,
  type TranspileSession,
} from "@defold-typescript/transpiler";
import {
  addSourcesInsideOutDir,
  type BuildConfig,
  builtinRuntimeRels,
  collectFailures,
  computeOutputRel,
  detectSourceOutputKind,
  formatTranspileWarnings,
  isTranspilerSource,
  type LiveOutputs,
  LUALIB_BUNDLE_LABEL,
  libraryModuleRels,
  liveOutputs,
  lualibBundleRel,
  outputRelsForSource,
  producedRuntimeRels,
  pruneAlternativeOutputs,
  pruneLegacyRuntimeOutputs,
  pruneRemovedSourceOutputs,
  pruneUnusedRuntimeOutputs,
  readBuildConfig,
  retargetLibrarySourceMap,
  retargetSourceRoot,
  TIMERS_RUNTIME_LABEL,
  throwIfFailures,
  throwOnLinkedAlongsideSources,
  timersModuleRel,
  withoutOtherSourcesOutputs,
  writeScriptFile,
  writtenOutputsOnDisk,
} from "./build-output";
import { findCompanionExports, throwOnCompanionViolations } from "./companion-violations";
import { scanOrphanOutputs } from "./orphan-scan";
import {
  companionClaimant,
  companionOutputRels,
  createOutputClaimRegistry,
  runtimeArtifactClaimant,
} from "./output-claims";
import { readProjectPathAliases } from "./path-aliases";
import {
  type RuntimeArtifactRels,
  requireRewrites,
  rewriteAll,
  runtimeRequireNames,
  throwOnRuntimeRequireShadowing,
  throwOnUnaddressableArtifacts,
  throwOnUnresolvedRequires,
} from "./require-resolution";
import { collectResolvedDeclarations } from "./resolved-declarations";
import { discoverSources } from "./scan";
import { scanSceneResourceRefs } from "./scene-resource-scan";
import { mergeTextPropertyFailures } from "./text-property-gate";
import { loadUrlParameterTable } from "./url-parameter-table";
import {
  type CrossWorldAddressEntry,
  type MissingFragmentEntry,
  scanCrossWorldAddresses,
  scanMissingComponentFragments,
  scanUrlFragmentReachability,
  type UnreachableAddressEntry,
} from "./url-reachability-scan";

export interface CreateBuildSessionOptions {
  readonly cwd: string;
  /**
   * The component-id universe `#fragment` addresses are checked against, or
   * `undefined` when there is nothing to check against.
   *
   * A getter rather than a value: a watch regenerates the universe whenever a
   * `.go`/`.collection` is saved, and a snapshot taken when the session was
   * created would keep reporting a fragment the author has since declared.
   */
  readonly sceneIndex?: () => SceneComponentIndex | undefined;
  /**
   * Which worlds each source file's script runs in, or `undefined` when the
   * caller has read no scenes.
   *
   * A getter for the same reason `sceneIndex` is: a `.collection` save can move
   * the world a script runs in, and a snapshot taken when the session was
   * created would keep reporting an address the author has since made correct.
   */
  readonly scriptWorlds?: () => ((fileName: string) => readonly (string | undefined)[]) | undefined;
  /**
   * Which objects exist in which world and what each declares, so an absolute
   * `#fragment` is checked against the object it names.
   *
   * A getter for the same reason `sceneIndex` is: a `.go` save changes which
   * components an object owns, and a snapshot would keep reporting a component
   * the author has since added.
   */
  readonly sceneObjects?: () => SceneObjectComponents | undefined;
  /**
   * The Defold version the build targets, which gates source features the
   * engine gained later; `undefined` means no target is known and no gate runs.
   */
  readonly defoldVersion?: string;
}

export interface BuildResult {
  readonly written: string[];
  readonly warnings: string[];
  /** The unreachable addresses `warnings` also names in prose. */
  readonly unreachableAddresses: UnreachableAddressEntry[];
  /** The foreign-world addresses `warnings` also names in prose. */
  readonly crossWorldAddresses: CrossWorldAddressEntry[];
  /** The component-slot literals naming no `#fragment` that `warnings` also names in prose. */
  readonly missingFragmentAddresses: MissingFragmentEntry[];
  /** The runtime files this build deleted, sorted; only `buildAll` deletes any. */
  readonly removed: string[];
}

export interface BuildSession {
  buildAll(): BuildResult;
  applyEvents(changed: string[], removed: string[]): BuildResult;
  /**
   * Re-check the standing program's addresses against the current universe
   * without building: a scene save changes the universe but advances no
   * program, so there is nothing to compile and nothing to emit.
   */
  rescanReachability(): Pick<
    BuildResult,
    "warnings" | "unreachableAddresses" | "crossWorldAddresses" | "missingFragmentAddresses"
  >;
  /**
   * Whether `rel` is a path this session writes or has written: a runtime
   * artifact, or any output (or map) of a source it has held. A suffix rule
   * cannot answer this, since an authored `.lua` sits beside the emitted ones
   * and `outDir` relocates the latter.
   */
  isOwnOutput(rel: string): boolean;
  /**
   * Re-read the project's tsconfig `paths` aliases for the next pass, and say
   * whether they changed. A changed map changes what every import resolves to,
   * so the caller rebuilds the whole program.
   */
  reloadPathAliases(): boolean;
}

export function createBuildSession(opts: CreateBuildSessionOptions): BuildSession {
  const { cwd } = opts;
  const config: BuildConfig = readBuildConfig(cwd);
  // Replaced on every full rebuild, before the session reads it. `applyEvents`
  // never re-reads the resolved declarations, so it keeps the last marks.
  let runtimeOnly: ReadonlySet<string> = new Set();
  let pathAliases = readProjectPathAliases(cwd);
  const session: TranspileSession = createTranspileSession({
    isRuntimeOnly: (name) => runtimeOnly.has(name),
    pathAliases: () => pathAliases,
  });

  // The whole program's source text, carried across rebuilds. `applyEvents`
  // holds only the changed files, and the require check gets a false negative
  // from a partial inventory in either direction: an untouched script-kind
  // target reads as external library Lua, and an output written on an earlier
  // rebuild reads as never written.
  const sourceTexts = new Map<string, string>();
  // Only grows: a removed source's pruned outputs still come back as watcher
  // events after the source is gone, and they are this session's own writes.
  const heldSources = new Set<string>();
  // Each source's own outputs when its other-kind outputs were last pruned.
  // Every prune keeps each live output of its pass, by string or by the file it
  // reaches, so it never deletes another source's file; pruning only once a
  // source's outputs move, as a kind switch or a companion arriving or going
  // moves them, keeps a rebuild from deleting files on every pass.
  const prunedAgainst = new Map<string, string>();
  // Removed sources whose outputs no pass has pruned yet. The prune waits for
  // the pass's write set, so a surviving source's planned path stays live, and a
  // pass that throws before its prune leaves them for the next one. It deletes
  // only the files in the source's `lastWrittenBySource` record that are still
  // the source's, so a hand-written file put in place of one while the removal
  // waited stays.
  const unprunedRemovals = new Set<string>();
  // The outputs each source last wrote and no other source has written since,
  // kept live while a pass does not write that source: a failing source that
  // switched kind plans a path it never wrote, so its plan alone would leave its
  // last good output unprotected. A path another source writes, by string or by
  // the file it reaches, leaves the record, so the new owner's output goes when
  // the new owner does. `buildAll` seeds it from the outputs each source's maps
  // name on disk. A removed source keeps its record until a pass prunes its
  // removal, which reads it; one that returns first keeps it as a failing source
  // does, so its last good outputs stay protected while it fails. Only held
  // sources' records shield anything, so a removed source's record keeps no
  // file live.
  const lastWrittenBySource = new Map<string, readonly string[]>();

  function plannedOutputBySource(): Record<string, string> {
    const outputs: Record<string, string> = {};
    for (const [rel, text] of sourceTexts) {
      outputs[rel] = computeOutputRel(rel, config, detectSourceOutputKind(text));
    }
    return outputs;
  }

  // Each written source's planned output and companion, and for each held
  // source the pass does not write, its planned paths that hold no other
  // source's output plus its last written outputs: a rebuild keeps a failing
  // source's output as an earlier build wrote it, and a kind switch or removal
  // beside it must not delete it, while another root's stale output at its
  // planned path still goes. A source the pass writes is protected by its plan
  // alone, so its own prune still drops the output it wrote before a kind
  // switch.
  function liveOutputsOf(
    result: TranspileProjectResult,
    writing: ReadonlySet<string>,
  ): LiveOutputs {
    const planned = plannedOutputBySource();
    const companions = companionOutputRels(result, config);
    const rels: string[] = [];
    for (const rel of sourceTexts.keys()) {
      const paths = [planned[rel], companions[rel]].filter(
        (output): output is string => output !== undefined,
      );
      if (writing.has(rel)) {
        rels.push(...paths);
      } else {
        rels.push(
          ...withoutOtherSourcesOutputs(cwd, rel, paths),
          ...(lastWrittenBySource.get(rel) ?? []),
        );
      }
    }
    return liveOutputs(cwd, rels);
  }

  // Over the whole program rather than the rebuild's event batch, for the same
  // reason the reachability scan is: an edit to one source can make another's
  // split unsound, and a narrowed scan would report it as still fine.
  function scriptKindSources(): string[] {
    const scripts: string[] = [];
    for (const [rel, text] of sourceTexts) {
      if (detectSourceOutputKind(text) !== "module") {
        scripts.push(rel);
      }
    }
    return scripts;
  }

  // Deliberately over the whole program rather than over the files an
  // incremental rebuild happened to touch: a fragment goes bad when the scenes
  // change as readily as when its own file does, and narrowing the scan would
  // report a still-broken address as fixed because nobody edited it.
  function scanReachability(): { warnings: string[]; entries: UnreachableAddressEntry[] } {
    const index = opts.sceneIndex?.();
    const program = session.getProgram();
    if (!index || !program) {
      return { warnings: [], entries: [] };
    }
    const sceneObjects = opts.sceneObjects?.();
    return scanUrlFragmentReachability({
      program,
      index,
      table: loadUrlParameterTable(),
      ...(sceneObjects !== undefined ? { sceneObjects } : {}),
    });
  }

  // Its own scan, walked over the whole program for the reason above: the
  // fragment check suppresses on an incomplete component universe, and a shared
  // early return would silence this one on a hole it does not depend on.
  function scanCrossWorld(): { warnings: string[]; entries: CrossWorldAddressEntry[] } {
    const worldsOf = opts.scriptWorlds?.();
    const program = session.getProgram();
    if (!worldsOf || !program) {
      return { warnings: [], entries: [] };
    }
    return scanCrossWorldAddresses({ program, worldsOf, table: loadUrlParameterTable() });
  }

  // Gated on the program alone: the check reads no scene, so a project without
  // any still gets it.
  function scanMissingFragment(): { warnings: string[]; entries: MissingFragmentEntry[] } {
    const program = session.getProgram();
    if (!program) {
      return { warnings: [], entries: [] };
    }
    return scanMissingComponentFragments({ program, table: loadUrlParameterTable() });
  }

  function pruneOutputs(rel: string, live: LiveOutputs): void {
    pruneAlternativeOutputs(cwd, rel, config, live);
  }

  // Every rel is judged by its text in `sourceTexts`, which already holds the
  // standing program and is what the claim inventory and the write loop below
  // walk.
  function writeOutputs(result: TranspileProjectResult): {
    readonly written: string[];
    readonly runtimeRels: RuntimeArtifactRels;
    readonly sourceOutputs: string[];
  } {
    const failures = collectFailures(result.diagnostics);
    // Every held source, not only the ones this rebuild was handed: a source
    // left inside `outDir` fails each rebuild until it moves.
    addSourcesInsideOutDir(failures, sourceTexts.keys(), config);
    const companionBySource = companionOutputRels(result, config);
    const scriptSources = scriptKindSources();
    const outputs = plannedOutputBySource();

    // The watch path rewrites the same chunks `runBuild` does, and for the same
    // reason: an incremental rebuild writes companions and generated runtimes
    // that the resolution check never scans.
    const libraryRels = libraryModuleRels(config, Object.keys(result.libraryModules ?? {}));
    const runtimeRels: RuntimeArtifactRels = {
      ...(result.lualib !== undefined ? { lualibRel: lualibBundleRel(config) } : {}),
      ...(result.timersRuntime !== undefined ? { timersRel: timersModuleRel(config) } : {}),
      libraryRels,
    };
    const rewrites = requireRewrites({
      sources: outputs,
      companions: companionBySource,
      ...runtimeRels,
    });
    const luaBySource = rewriteAll(result.lua, rewrites);
    const companionLuaBySource = rewriteAll(result.companions ?? {}, rewrites);
    const lualib =
      result.lualib === undefined ? undefined : rewriteEmittedRequires(result.lualib, rewrites);
    const timersRuntime =
      result.timersRuntime === undefined
        ? undefined
        : rewriteEmittedRequires(result.timersRuntime, rewrites);
    const libraryLua = rewriteAll(result.libraryModules ?? {}, rewrites);

    if (failures.size === 0) {
      // Violations first, for the reason `runBuild` runs them first: an
      // unsplittable source emits no companion, and its importer's unresolvable
      // require is the symptom rather than the diagnosis.
      const program = session.getProgram();
      if (program) {
        throwOnCompanionViolations({ program, scriptSources });
      }
      throwOnUnresolvedRequires({
        lua: luaBySource,
        sources: outputs,
        plannedOutputs: Object.entries(outputs).flatMap(([rel, outputRel]) => {
          if (luaBySource[rel] === undefined) {
            return [];
          }
          const companionRel = companionBySource[rel];
          return companionRel === undefined ? [outputRel] : [outputRel, companionRel];
        }),
      });
      throwOnUnaddressableArtifacts([
        ...(lualib !== undefined
          ? [{ label: LUALIB_BUNDLE_LABEL, outputRel: lualibBundleRel(config) }]
          : []),
        ...(timersRuntime !== undefined
          ? [{ label: TIMERS_RUNTIME_LABEL, outputRel: timersModuleRel(config) }]
          : []),
        ...Object.entries(libraryRels).flatMap(([requireName, outputRel]) => {
          const module = bundledModuleOfRequire(requireName);
          return module === undefined ? [] : [{ label: module.library.label, outputRel }];
        }),
      ]);
      throwOnRuntimeRequireShadowing([...sourceTexts.keys()], runtimeRequireNames(runtimeRels));
    }

    // Outside the clean-program check, for the reason `runBuild` gates there: a
    // script the target cannot load is never written beside another failure.
    const gateProgram = session.getProgram();
    if (gateProgram) {
      mergeTextPropertyFailures(failures, {
        program: gateProgram,
        scriptSources,
        defoldVersion: opts.defoldVersion,
      });
    }

    // Claimed before anything is written, for the reason `runBuild` claims
    // first: a contested path must fail with its own file byte-unchanged.
    const claims = createOutputClaimRegistry(cwd);
    const claimProgram = session.getProgram();
    const exportsBySource = claimProgram
      ? findCompanionExports({ program: claimProgram, scriptSources })
      : new Map<string, readonly string[]>();

    // Ahead of the source claims, so a source landing on an artifact's rel is
    // reported against the artifact as the incumbent.
    if (lualib !== undefined) {
      claims.claim(lualibBundleRel(config), runtimeArtifactClaimant(LUALIB_BUNDLE_LABEL));
    }
    if (timersRuntime !== undefined) {
      claims.claim(timersModuleRel(config), runtimeArtifactClaimant(TIMERS_RUNTIME_LABEL));
    }
    for (const [requireName, outputRel] of Object.entries(libraryRels)) {
      const module = bundledModuleOfRequire(requireName);
      if (module !== undefined) {
        claims.claim(outputRel, runtimeArtifactClaimant(module.library.label));
      }
    }

    // Over the whole standing program rather than this rebuild's event batch,
    // for the same reason the reachability scan is: another source's output is
    // contested by what this rebuild compiles, and `session.update` re-emits
    // every source, so `result` already carries the Lua to judge it by. The
    // write loop below walks the same sources.
    const outputRelBySource = new Map<string, string>();
    for (const [rel, text] of sourceTexts) {
      if (failures.has(rel) || luaBySource[rel] === undefined) {
        continue;
      }
      const outputRel = computeOutputRel(rel, config, detectSourceOutputKind(text));
      outputRelBySource.set(rel, outputRel);
      claims.claim(outputRel, { source: rel });
      const companionRel = companionBySource[rel];
      if (companionRel !== undefined) {
        claims.claim(companionRel, companionClaimant(rel, result, exportsBySource));
      }
    }
    claims.throwOnCollisions();

    const keepBySource = new Map<string, readonly string[]>();
    for (const [rel, outputRel] of outputRelBySource) {
      const companionRel = companionBySource[rel];
      keepBySource.set(rel, companionRel === undefined ? [outputRel] : [outputRel, companionRel]);
    }
    // Every prune precedes every write, so the lookup's identities cover each
    // file a prune reaches. Built on the first prune, so a pass where no
    // source's outputs moved and no source was removed reads nothing.
    let live: LiveOutputs | undefined;
    for (const rel of unprunedRemovals) {
      if (!sourceTexts.has(rel)) {
        live ??= liveOutputsOf(result, new Set(outputRelBySource.keys()));
        pruneRemovedSourceOutputs(cwd, rel, config, lastWrittenBySource.get(rel) ?? [], live);
        lastWrittenBySource.delete(rel);
      }
    }
    unprunedRemovals.clear();
    for (const [rel, keep] of keepBySource) {
      const keepKey = keep.join("\n");
      if (prunedAgainst.get(rel) !== keepKey) {
        live ??= liveOutputsOf(result, new Set(outputRelBySource.keys()));
        pruneOutputs(rel, live);
        prunedAgainst.set(rel, keepKey);
      }
    }

    // Every held source that passes, not only the ones this rebuild was handed,
    // so a source is written without a save of its own when its Lua reads
    // another file's declarations, such as an inlined enum value, or when it
    // type-checks again, including after a check above threw before writing.
    // `writeScriptFile` leaves identical bytes untouched and out of `written`.
    const written: string[] = [];
    for (const [rel, outputRel] of outputRelBySource) {
      const lua = luaBySource[rel];
      if (lua === undefined) {
        continue;
      }
      const companionRel = companionBySource[rel];
      const companion = companionLuaBySource[rel];
      if (
        writeScriptFile(
          cwd,
          outputRel,
          lua,
          retargetSourceRoot(result.sourceMaps[rel], outputRel, rel),
        )
      ) {
        written.push(outputRel);
      }
      if (
        companionRel !== undefined &&
        companion !== undefined &&
        writeScriptFile(cwd, companionRel, companion, undefined)
      ) {
        written.push(companionRel);
      }
      lastWrittenBySource.set(rel, keepBySource.get(rel) ?? [outputRel]);
    }
    // Every source the loop handled counts, changed bytes or not: the claim moves
    // the path. Built after every write, so its identities are the files as
    // written, and only once a source outside the write set has a record.
    let taken: LiveOutputs | undefined;
    for (const [rel, record] of lastWrittenBySource) {
      if (outputRelBySource.has(rel)) {
        continue;
      }
      taken ??= liveOutputs(cwd, [...keepBySource.values()].flat());
      const lookup = taken;
      const kept = record.filter((outputRel) => !lookup.has(outputRel));
      if (kept.length === 0) {
        lastWrittenBySource.delete(rel);
      } else if (kept.length !== record.length) {
        lastWrittenBySource.set(rel, kept);
      }
    }
    if (lualib !== undefined) {
      const bundleRel = lualibBundleRel(config);
      if (writeScriptFile(cwd, bundleRel, lualib, undefined)) {
        written.push(bundleRel);
      }
    }
    if (timersRuntime !== undefined) {
      const runtimeRel = timersModuleRel(config);
      if (writeScriptFile(cwd, runtimeRel, timersRuntime, undefined)) {
        written.push(runtimeRel);
      }
    }
    // Each map points at the library `.ts` the module was compiled from, so a
    // debugger steps through the library's TypeScript.
    for (const [requireName, lua] of Object.entries(libraryLua)) {
      const moduleRel = libraryRels[requireName];
      const module = bundledModuleOfRequire(requireName);
      if (
        moduleRel !== undefined &&
        module !== undefined &&
        writeScriptFile(
          cwd,
          moduleRel,
          lua,
          retargetLibrarySourceMap(
            cwd,
            moduleRel,
            result.librarySourceMaps?.[requireName],
            requireLibrarySourceDir(module.library),
          ),
        )
      ) {
        written.push(moduleRel);
      }
    }
    written.sort();
    throwIfFailures(failures, written);
    const sourceOutputs = [...outputRelBySource].flatMap(([rel, outputRel]) => {
      const companionRel = companionBySource[rel];
      return companionRel === undefined ? [outputRel] : [outputRel, companionRel];
    });
    return { written, runtimeRels, sourceOutputs };
  }

  function buildAll(): BuildResult {
    const sources = discoverSources(cwd, config.include);
    throwOnLinkedAlongsideSources(cwd, sources, config);
    if (sources.length === 0) {
      return {
        written: [],
        warnings: [],
        unreachableAddresses: [],
        crossWorldAddresses: [],
        missingFragmentAddresses: [],
        removed: [],
      };
    }

    const files: Record<string, string> = {};
    for (const rel of sources) {
      files[rel] = readFileSync(path.join(cwd, rel), "utf8");
    }

    // Declaration-only, as `runBuild` loads them: `sourceTexts` never holds them.
    const resolved = collectResolvedDeclarations(cwd);
    runtimeOnly = resolved.runtimeOnly;
    const result = session.update({ ...files, ...resolved.files });
    sourceTexts.clear();
    prunedAgainst.clear();
    lastWrittenBySource.clear();
    for (const rel of sources) {
      sourceTexts.set(rel, files[rel] ?? "");
      heldSources.add(rel);
      const onDisk = writtenOutputsOnDisk(cwd, rel, config);
      if (onDisk.length > 0) {
        lastWrittenBySource.set(rel, onDisk);
      }
    }
    const built = writeOutputs(result);
    pruneLegacyRuntimeOutputs(cwd, config, sources);
    // Here and not in `writeOutputs`, which a rebuild also runs: a rebuild keeps
    // a failing source's output as an earlier build wrote it, so that output may
    // be older than the program and still require a file this one does not.
    // `writeOutputs` has already thrown on any failure.
    const removed = pruneUnusedRuntimeOutputs(cwd, config, [
      ...producedRuntimeRels(built.runtimeRels),
      ...built.sourceOutputs,
    ]);
    const reachability = scanReachability();
    const crossWorld = scanCrossWorld();
    const missingFragment = scanMissingFragment();
    return {
      written: built.written,
      warnings: [
        ...formatTranspileWarnings(result.diagnostics),
        ...scanOrphanOutputs(cwd, sources, config),
        ...scanSceneResourceRefs(cwd),
        ...reachability.warnings,
        ...crossWorld.warnings,
        ...missingFragment.warnings,
      ],
      unreachableAddresses: reachability.entries,
      crossWorldAddresses: crossWorld.entries,
      missingFragmentAddresses: missingFragment.entries,
      removed,
    };
  }

  function applyEvents(changed: string[], removed: string[]): BuildResult {
    const sourceChanged = changed.filter(isTranspilerSource);
    const sourceRemoved = removed.filter(isTranspilerSource);
    const changes: Record<string, string | null> = {};
    for (const rel of sourceChanged) {
      changes[rel] = readFileSync(path.join(cwd, rel), "utf8");
    }
    for (const rel of sourceRemoved) {
      changes[rel] = null;
    }

    const result = session.update(changes);

    for (const rel of sourceChanged) {
      sourceTexts.set(rel, changes[rel] ?? "");
      heldSources.add(rel);
      unprunedRemovals.delete(rel);
    }
    for (const rel of sourceRemoved) {
      sourceTexts.delete(rel);
      prunedAgainst.delete(rel);
      unprunedRemovals.add(rel);
    }

    const built = writeOutputs(result);
    const reachability = scanReachability();
    const crossWorld = scanCrossWorld();
    const missingFragment = scanMissingFragment();
    return {
      written: built.written,
      warnings: [
        ...formatTranspileWarnings(result.diagnostics),
        ...reachability.warnings,
        ...crossWorld.warnings,
        ...missingFragment.warnings,
      ],
      unreachableAddresses: reachability.entries,
      crossWorldAddresses: crossWorld.entries,
      missingFragmentAddresses: missingFragment.entries,
      removed: [],
    };
  }

  function rescanReachability(): Pick<
    BuildResult,
    "warnings" | "unreachableAddresses" | "crossWorldAddresses" | "missingFragmentAddresses"
  > {
    const reachability = scanReachability();
    const crossWorld = scanCrossWorld();
    const missingFragment = scanMissingFragment();
    return {
      warnings: [...reachability.warnings, ...crossWorld.warnings, ...missingFragment.warnings],
      unreachableAddresses: reachability.entries,
      crossWorldAddresses: crossWorld.entries,
      missingFragmentAddresses: missingFragment.entries,
    };
  }

  function isOwnOutput(rel: string): boolean {
    for (const runtimeRel of builtinRuntimeRels(config)) {
      if (rel === runtimeRel || rel === `${runtimeRel}.map`) return true;
    }
    for (const source of heldSources) {
      if (outputRelsForSource(source, config).includes(rel)) return true;
    }
    return false;
  }

  function reloadPathAliases(): boolean {
    const next = readProjectPathAliases(cwd);
    const changed = JSON.stringify(next) !== JSON.stringify(pathAliases);
    pathAliases = next;
    return changed;
  }

  return { buildAll, applyEvents, rescanReachability, isOwnOutput, reloadPathAliases };
}
