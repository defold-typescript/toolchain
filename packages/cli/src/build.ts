import { readFileSync } from "node:fs";
import * as path from "node:path";
import {
  bundledModuleOfRequire,
  createTranspileSession,
  requireLibrarySourceDir,
  requiresLualib,
  rewriteEmittedRequires,
  type SceneComponentIndex,
  type SceneObjectComponents,
} from "@defold-typescript/transpiler";
import {
  addSourcesInsideOutDir,
  collectFailures,
  computeOutputRel,
  detectSourceOutputKind,
  formatTranspileWarnings,
  LUALIB_BUNDLE_LABEL,
  libraryModuleRels,
  liveOutputs,
  lualibBundleRel,
  producedRuntimeRels,
  pruneAlternativeOutputs,
  pruneLegacyRuntimeOutputs,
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
import { findWallImportViolations } from "./wall-import-guardrail";

function throwOnWallImportViolations(cwd: string, files: Record<string, string>): void {
  const violations = findWallImportViolations(cwd, files);
  if (violations.length === 0) {
    return;
  }
  const lines = violations.map(
    (v) =>
      `  ${v.file}: imports ${v.factory} from "@defold-typescript/types" — a walled ${v.kind} source must import it from "${v.expected}"`,
  );
  throw new Error(
    `defold-typescript build: wall bypass — a walled source imports a lifecycle factory off the main entry, which re-pulls the cross-kind ambient globals the wall removes:\n${lines.join(
      "\n",
    )}`,
  );
}

export interface RunBuildOptions {
  readonly cwd: string;
  /**
   * The component-id universe the build checks `#fragment` addresses against,
   * with every hole the caller knows about folded into its `incomplete`.
   * Optional: a caller that has not read the project's scenes gets the build it
   * always got, with no reachability warnings either way.
   */
  readonly sceneIndex?: SceneComponentIndex;
  /**
   * Which worlds each source file's script runs in. Optional for the same
   * reason `sceneIndex` is: a caller that has not read the project's scenes
   * cannot say where a script runs, and gets no cross-world warnings either way.
   */
  readonly scriptWorlds?: (fileName: string) => readonly (string | undefined)[];
  /**
   * Which objects exist in which world and what each declares, so an absolute
   * `#fragment` address is checked against the object it names. Optional for the
   * same reason `sceneIndex` is.
   */
  readonly sceneObjects?: SceneObjectComponents;
  /**
   * The Defold version the build targets, which gates source features the
   * engine gained later. Optional for the same reason `sceneIndex` is: a caller
   * that knows no target gets no version gate.
   */
  readonly defoldVersion?: string;
}

export interface RunBuildResult {
  readonly written: string[];
  readonly warnings: string[];
  /** The unreachable addresses `warnings` also names in prose. */
  readonly unreachableAddresses: UnreachableAddressEntry[];
  /** The foreign-world addresses `warnings` also names in prose. */
  readonly crossWorldAddresses: CrossWorldAddressEntry[];
  /** The component-slot literals naming no `#fragment` that `warnings` also names in prose. */
  readonly missingFragmentAddresses: MissingFragmentEntry[];
  /**
   * Every output whose Lua requires the lualib bundle, sorted, whether or not
   * this run rewrote it.
   */
  readonly lualibRequiredBy: string[];
  /** The runtime files this build deleted, sorted, because nothing requires them. */
  readonly removed: string[];
}

function plannedPaths(
  rel: string,
  outputBySource: Readonly<Record<string, string>>,
  companionBySource: Readonly<Record<string, string>>,
): string[] {
  return [outputBySource[rel], companionBySource[rel]].filter(
    (output): output is string => output !== undefined,
  );
}

export function runBuild(opts: RunBuildOptions): RunBuildResult {
  const { cwd, sceneIndex, sceneObjects, scriptWorlds, defoldVersion } = opts;
  const config = readBuildConfig(cwd);

  const sources = discoverSources(cwd, config.include);
  throwOnLinkedAlongsideSources(cwd, sources, config);

  if (sources.length === 0) {
    return {
      written: [],
      warnings: [],
      unreachableAddresses: [],
      crossWorldAddresses: [],
      missingFragmentAddresses: [],
      lualibRequiredBy: [],
      removed: [],
    };
  }

  const files: Record<string, string> = {};
  for (const rel of sources) {
    files[rel] = readFileSync(path.join(cwd, rel), "utf8");
  }

  throwOnWallImportViolations(cwd, files);

  // A session rather than `transpileProject`: the one-shot entry never surfaces
  // a `ts.Program`, and the reachability check needs one. `transpileProject` is a
  // one-shot session, so both check a source against the same surface. The
  // declarations `resolve` installed join the program only: `sources` never
  // names them, so nothing below checks or writes them.
  const resolved = collectResolvedDeclarations(cwd);
  const aliases = readProjectPathAliases(cwd);
  const session = createTranspileSession({
    isRuntimeOnly: (name) => resolved.runtimeOnly.has(name),
    pathAliases: () => aliases,
  });
  const result = session.update({ ...files, ...resolved.files });
  const failures = collectFailures(result.diagnostics);
  addSourcesInsideOutDir(failures, sources, config);

  const outputBySource: Record<string, string> = {};
  const scriptSources: string[] = [];
  for (const rel of sources) {
    const kind = detectSourceOutputKind(files[rel] ?? "");
    outputBySource[rel] = computeOutputRel(rel, config, kind);
    if (kind !== "module") {
      scriptSources.push(rel);
    }
  }
  const companionBySource = companionOutputRels(result, config);

  // Every chunk the build writes is respelled to the paths the build writes,
  // before the resolution check reads it: a require the map does not cover keeps
  // its source-rooted spelling, so the check still catches it.
  const libraryRels = libraryModuleRels(config, Object.keys(result.libraryModules ?? {}));
  const runtimeRels: RuntimeArtifactRels = {
    ...(result.lualib !== undefined ? { lualibRel: lualibBundleRel(config) } : {}),
    ...(result.timersRuntime !== undefined ? { timersRel: timersModuleRel(config) } : {}),
    libraryRels,
  };
  const rewrites = requireRewrites({
    sources: outputBySource,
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

  // Before the write loop, so a build whose requires cannot resolve leaves no
  // half-correct output behind. Skipped while the program has type errors: the
  // emit is already untrustworthy there and the diagnostics are the real report.
  if (failures.size === 0) {
    // Violations first: an unsplittable source emits no companion, so an
    // importer of it also reports an unresolvable require. The violation names
    // the member and both positions, which is the diagnosis; the require error
    // would only name the symptom.
    const preEmitProgram = session.getProgram();
    if (preEmitProgram) {
      throwOnCompanionViolations({ program: preEmitProgram, scriptSources });
    }
    throwOnUnresolvedRequires({
      lua: luaBySource,
      sources: outputBySource,
      plannedOutputs: sources.flatMap((rel) => {
        const outputRel = outputBySource[rel];
        if (outputRel === undefined || luaBySource[rel] === undefined) {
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
    throwOnRuntimeRequireShadowing(sources, runtimeRequireNames(runtimeRels));
  }

  // Outside the clean-program check, so a script the target cannot load is never
  // written beside another source's type error; it joins `failures` and so
  // drops out of the write set while clean sources are still written.
  const gateProgram = session.getProgram();
  if (gateProgram) {
    mergeTextPropertyFailures(failures, { program: gateProgram, scriptSources, defoldVersion });
  }

  // Every output path is claimed before anything is written, so a contested path
  // fails the build with its own file byte-unchanged rather than half a tree
  // behind.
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
  const writable = sources.filter((rel) => !failures.has(rel) && Boolean(luaBySource[rel]));
  for (const rel of writable) {
    const outputRel = outputBySource[rel];
    if (outputRel !== undefined) {
      claims.claim(outputRel, { source: rel });
    }
    const companionRel = companionBySource[rel];
    if (companionRel !== undefined) {
      claims.claim(companionRel, companionClaimant(rel, result, exportsBySource));
    }
  }
  claims.throwOnCollisions();

  // Read before the require rewrite, where every chunk still names the bundle
  // `lualib_bundle` whatever the project's out and runtime folders respell it to.
  const lualibRequiredBy: string[] = [];
  for (const rel of writable) {
    const outputRel = outputBySource[rel];
    const lua = result.lua[rel];
    if (outputRel !== undefined && lua !== undefined && requiresLualib(lua)) {
      lualibRequiredBy.push(outputRel);
    }
    const companionRel = companionBySource[rel];
    const companion = result.companions?.[rel];
    if (companionRel !== undefined && companion !== undefined && requiresLualib(companion)) {
      lualibRequiredBy.push(companionRel);
    }
  }
  if (result.timersRuntime !== undefined && requiresLualib(result.timersRuntime)) {
    lualibRequiredBy.push(timersModuleRel(config));
  }
  for (const [requireName, lua] of Object.entries(result.libraryModules ?? {})) {
    const moduleRel = libraryRels[requireName];
    if (moduleRel !== undefined && requiresLualib(lua)) {
      lualibRequiredBy.push(moduleRel);
    }
  }

  // Each written source's planned output and companion, and for each source this
  // build does not write, its planned paths that hold no other source's output
  // plus the outputs on disk it produced: a failing source keeps the output an
  // earlier build wrote, even after a kind switch moved its plan, and two include
  // roots under one `outDir` put one source's output among another's
  // alternatives, so on-disk ownership decides whose plan keeps a path.
  const writing = new Set(writable);
  const live = liveOutputs(cwd, [
    ...writable.flatMap((rel) => plannedPaths(rel, outputBySource, companionBySource)),
    ...sources
      .filter((rel) => !writing.has(rel))
      .flatMap((rel) => [
        ...withoutOtherSourcesOutputs(
          cwd,
          rel,
          plannedPaths(rel, outputBySource, companionBySource),
        ),
        ...writtenOutputsOnDisk(cwd, rel, config),
      ]),
  ]);
  // Every prune precedes every write, so the lookup's identities cover each file a prune reaches.
  for (const rel of writable) {
    pruneAlternativeOutputs(cwd, rel, config, live);
  }
  const written: string[] = [];
  for (const rel of writable) {
    const lua = luaBySource[rel];
    const outputRel = outputBySource[rel];
    if (lua === undefined || outputRel === undefined) {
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
    if (companionRel !== undefined && companion !== undefined) {
      // No map: the companion is assembled from statements the script no longer
      // holds, so a map would point a debugger at a chunk that does not exist.
      if (writeScriptFile(cwd, companionRel, companion, undefined)) {
        written.push(companionRel);
      }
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
  pruneLegacyRuntimeOutputs(cwd, config, sources);
  // Only with no failures: a failed source's earlier output stays on disk and
  // may still require a runtime file this build did not produce. Every claimed
  // source output counts, not only `written`, which leaves out unchanged files.
  const liveSourceOutputs = writable.flatMap((rel) => {
    const outputRel = outputBySource[rel];
    const companionRel = companionBySource[rel];
    return [
      ...(outputRel !== undefined ? [outputRel] : []),
      ...(companionRel !== undefined ? [companionRel] : []),
    ];
  });
  const removed =
    failures.size === 0
      ? pruneUnusedRuntimeOutputs(cwd, config, [
          ...producedRuntimeRels(runtimeRels),
          ...liveSourceOutputs,
        ])
      : [];

  throwIfFailures(failures);
  const program = session.getProgram();
  const reachability =
    sceneIndex && program
      ? scanUrlFragmentReachability({
          program,
          index: sceneIndex,
          table: loadUrlParameterTable(),
          ...(sceneObjects !== undefined ? { sceneObjects } : {}),
        })
      : { warnings: [], entries: [] };
  const crossWorld =
    scriptWorlds && program
      ? scanCrossWorldAddresses({ program, worldsOf: scriptWorlds, table: loadUrlParameterTable() })
      : { warnings: [], entries: [] };
  const missingFragment = program
    ? scanMissingComponentFragments({ program, table: loadUrlParameterTable() })
    : { warnings: [], entries: [] };
  const warnings = [
    ...formatTranspileWarnings(result.diagnostics),
    ...scanOrphanOutputs(cwd, sources, config),
    ...scanSceneResourceRefs(cwd),
    ...reachability.warnings,
    ...crossWorld.warnings,
    ...missingFragment.warnings,
  ];
  return {
    written: written.sort(),
    warnings,
    unreachableAddresses: reachability.entries,
    crossWorldAddresses: crossWorld.entries,
    missingFragmentAddresses: missingFragment.entries,
    lualibRequiredBy: lualibRequiredBy.sort(),
    removed,
  };
}
