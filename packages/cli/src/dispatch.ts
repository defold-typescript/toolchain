import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import type { SceneComponentIndex, SceneObjectComponents } from "@defold-typescript/transpiler";
import { type RegistryTarget, resolvableTargetVersions } from "./api-registry";
import { CURRENT_STABLE_SURFACE_ID, selectApiSurface } from "./api-surface";
import {
  type DefoldIo,
  defaultDefoldIo,
  isBobSubcommand,
  prepareBobRun,
  reportBobStatus,
  runBobCommand,
} from "./bob-command";
import type { RunBuildResult } from "./build";
import { readCliVersion } from "./cli-version";
import { libraryDataFromFlag } from "./data-folder-flag";
import {
  type DefoldChannel,
  type DefoldTargetSource,
  describeDetectedPinMismatch,
  describeTargetOverride,
  describeUpstreamReleaseNotice,
  diagnoseDefoldNamespace,
  fetchChannelInfo,
  fetchVersionInfo,
  type ResolvedTargetHead,
  readDefoldTargetPin,
  resolveDefoldTarget,
  resolveTargetHead,
} from "./defold-target";
import type { CompileAnswer, EditorTransport, RunAnswer, RunOutcome } from "./editor-attach";
import type { EditorCompileReport } from "./editor-compile";
import {
  defaultRunEngine,
  launchEngine,
  type RunEngine,
  type Runnable,
  resolveRunnable,
} from "./engine-launch";
import type { DownloadExtensionArchive, ReadExtensionZip } from "./extension-archive";
import { COMMAND_NAMES, renderHelp, renderHelpJson } from "./help";
import type { HsmViewServer, ServeHsmViewOptions } from "./hsm-view-server";
import { runInit } from "./init";
import { runInitAgents } from "./init-agents";
import { installHint } from "./install-reminder";
import {
  type EditorProbe,
  editorLaneFallback,
  probeEditorConfigFiles,
  probeInstalledEditor,
  runningEditorDeclines,
  runningEditorVersion,
} from "./installed-editor-version";
import { type RenderResultInput, renderResult } from "./json-output";
import { createLateEditorVersionCheck } from "./late-editor-version";
import type { UpdateForge } from "./library/library-update";
import type { VendoredLibrary } from "./library-match";
import { LLDEBUGGER_MODULE, LLDEBUGGER_URL } from "./lldebugger";
import type { RefDocResolveOptions } from "./materialize";
import {
  createIncompleteReporter,
  runSceneTypes,
  sceneIndexForBuild,
  sceneObjectsForBuild,
  scriptWorldsForBuild,
} from "./scene-types-command";
import { compareSemver } from "./semver";
import { runSetTarget } from "./set-target";
import { runSetupDebug } from "./setup-debug";
import { colorEnabled, severityLine } from "./terminal-style";
import { runUpgrade, type UpgradeIo } from "./upgrade";
import {
  readUpstreamCache,
  refreshUpstreamCache,
  upstreamNoticeCacheDir,
  upstreamNoticeCachePath,
  upstreamRefreshDue,
} from "./upstream-notice";
import type { CheckboxPrompt } from "./wall-interactive";
import type { RunWatchHandle, RunWatchOptions, WatchEditorClient, WatcherFactory } from "./watch";

export interface DispatchIo {
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
}

export interface DispatchInternals {
  readonly watcherFactory?: WatcherFactory;
  readonly editorClient?: WatchEditorClient;
  readonly editorProbeTimeoutMs?: number;
  // What `watch` asks an editor it attaches to after startup. The default reads
  // `editor.version` over `/eval` from the project's port file.
  readonly runningEditorVersion?: (signal: AbortSignal) => Promise<string | null>;
  readonly componentWatcherFactory?: WatcherFactory;
  readonly debounceMs?: number;
  readonly onWatchStart?: (handle: RunWatchHandle) => void;
  readonly sourceGeneratedDir?: string;
  readonly resolveOpts?: RefDocResolveOptions;
  readonly refDocRegistry?: readonly RegistryTarget[];
  readonly cliVersion?: string;
  readonly defoldIo?: Partial<DefoldIo>;
  readonly resolveInternals?: {
    readonly download?: DownloadExtensionArchive;
    readonly readZip?: ReadExtensionZip;
    readonly cacheDir?: string;
    readonly libraryRegistry?: readonly VendoredLibrary[];
    readonly libraryDataDir?: string | null;
    readonly forge?: (repo: string) => UpdateForge;
  };
  // Reads the detected Defold editor's `config` and returns its `version` key,
  // or null when no editor is detected. The default is the live
  // filesystem probe; tests inject a fixed value to keep the dispatch path
  // deterministic. Detection is the lowest-precedence Defold version source
  // (below the package.json pin, above the hardcoded default).
  readonly detectEditorVersion?: () => string | null;
  // `set-target --detected` needs the *report* as well as the version — the
  // failure message names every path read and why — so it takes the wider probe
  // rather than `detectEditorVersion`, which stays the drift-notice seam above.
  readonly probeEditor?: (signal?: AbortSignal) => Promise<EditorProbe>;
  // The socket the default probe's `/eval` adapter talks to, injected strictly
  // *beneath* `probeEditor` so the source the probe chooses stays production's
  // own. When `probeEditor` is supplied it wins and this is simply unreached: a
  // replaced probe has no socket left to inject.
  readonly editorTransport?: EditorTransport;
  // `wall` takes its target directories as positionals (not a cwd path arg like
  // the other commands), so tests inject the project root and TTY state here.
  readonly cwd?: string;
  readonly isTty?: boolean;
  readonly wallCheckbox?: CheckboxPrompt;
  // Resolves a channel (stable/beta/alpha) to its head `{version, sha1}` via
  // `d.defold.com/<channel>/info.json`. Injected by tests so the `--defold-target`
  // head probe stays deterministic and offline. Version targets never call it.
  readonly fetchChannelInfo?: (
    channel: DefoldChannel,
  ) => Promise<{ version: string; sha1: string }>;
  // Resolves a pinned version to its archive sha via the Defold git tag. Injected
  // by tests so the bob artifact probe stays deterministic and offline. Channel
  // targets never call it.
  readonly fetchVersionInfo?: (version: string) => Promise<{ sha1: string }>;
  // The upstream-release notice's cache file and clock. Tests point them at a
  // temp path and a fixed `now` so the once-a-day throttle is exercised without
  // touching the user's real cache or the wall clock.
  readonly upstreamCachePath?: string;
  readonly upstreamNow?: () => number;
  // Launch seams for the top-level `run` command: platform/arch/probe drive the
  // pure `resolveRunnable`, and spawn/copyAside/chmod drive `launchEngine`. Tests
  // inject a deterministic subset over `defaultRunEngine`, mirroring `defoldIo`.
  readonly runInternals?: Partial<RunEngine>;
  // Seams for the only verb that goes online: `fetch` resolves the latest release
  // from the npm registry, `spawn` runs the hand-off and the install, and `env`
  // carries the `npm_config_user_agent` the runner is detected from.
  readonly upgradeInternals?: Partial<UpgradeIo>;
  // The environment the color policy reads (`NO_COLOR`, `TERM`). Tests pass a
  // fixed one so the host shell's variables never decide an assertion.
  readonly env?: Readonly<Record<string, string | undefined>>;
  // `view` seams: `serve` stands in for the network listen so a bind failure
  // and the started lifecycle run offline, and `stopped` replaces the SIGINT wait.
  readonly view?: {
    readonly serve?: (options: ServeHsmViewOptions) => Promise<HsmViewServer>;
    readonly stopped?: Promise<void>;
  };
}

// Derived from the help registry so a verb can never ship with a usage line
// that omits it; `update` is absent there on purpose, as an alias of `upgrade`.
const USAGE = `Usage: defold-typescript <${[...COMMAND_NAMES].join("|")}> [path]
Run \`defold-typescript --help\` for per-command usage and flags.
`;
const BOB_USAGE = "Usage: defold-typescript bob <resolve|build|bundle|status|run> [path]\n";
const LIBRARY_USAGE =
  "Usage: defold-typescript library check --data <dir> [--api-doc-out <dir>]\n       defold-typescript library add <url> --data <dir>\n       defold-typescript library review [<name>] --data <dir>\n       defold-typescript library update [<name>] --data <dir>\n";

/** How long `build` waits for an editor to identify itself before giving up on it. */
const EDITOR_PROBE_TIMEOUT_MS = 2000;

/** The one line `build --editor-run` prints when the editor returned no verdict. */
const EDITOR_RUN_NOTICES: Readonly<Record<RunOutcome, string>> = {
  ran: "the Defold editor ran the project but returned no result to read",
  unsupported:
    "editor run skipped: the attached Defold editor has no run command; --editor-run needs Defold 1.13.2 or later",
  skipped: "editor run skipped: the Defold editor refused the request",
  unavailable: "editor run skipped: no Defold editor is attached",
};

const BUILD_ONLY_EDITOR_FLAGS = ["--editor-compile", "--editor-run", "--editor-focus"] as const;

function parseScriptFlag(argv: string[]): { script: string | undefined; rest: string[] } {
  let script: string | undefined;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--script") {
      script = argv[i + 1];
      i++;
    } else if (arg?.startsWith("--script=")) {
      script = arg.slice("--script=".length);
    } else if (arg !== undefined) {
      rest.push(arg);
    }
  }
  return { script, rest };
}

function parseValueFlag(
  argv: string[],
  name: string,
): { value: string | undefined; rest: string[] } {
  const long = `--${name}`;
  const eq = `${long}=`;
  let value: string | undefined;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === long) {
      value = argv[i + 1];
      i++;
    } else if (arg?.startsWith(eq)) {
      value = arg.slice(eq.length);
    } else if (arg !== undefined) {
      rest.push(arg);
    }
  }
  return { value, rest };
}

function readPackageJson(cwd: string): unknown {
  const pkgPath = path.join(cwd, "package.json");
  if (!existsSync(pkgPath)) {
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(pkgPath, "utf8"));
  } catch {
    return undefined;
  }
}

// A pin or `--defold-target` naming a version the API registry does not carry
// materializes no surface at all, so without a notice the project keeps
// compiling against the *newer* default surface — accepting APIs the pinned
// engine lacks — and still exits 0. `detected` and `default` sources stay out:
// neither is a declared intent, and a detected editor ahead of the registry
// would otherwise nag on every build.
function unresolvableTargetNotice(
  target: string | undefined,
  source: DefoldTargetSource,
  available: readonly string[],
): readonly string[] {
  if (target === undefined) {
    return [];
  }
  const origin =
    source === "flag" ? `--defold-target ${target}` : `the "defold-target" pin (${target})`;
  return [
    `${origin} names a version the API registry cannot provide; no API surface was materialized, so the default surface (${CURRENT_STABLE_SURFACE_ID}) stays active and accepts APIs that target may lack. Resolvable targets: ${available.join(", ")}. Pin one of them to build against a matching surface.`,
  ];
}

// `--fail-on-drift` escalates once, here, rather than at each command's report
// site: the drift verdict is computed at a single choke point below, so applying
// it to the whole command's result covers every current and future drift-emitting
// command and can only turn success into failure — a real failure code is never
// masked.
export function dispatch(
  argv: string[],
  io: DispatchIo,
  internals?: DispatchInternals,
): number | Promise<number> {
  const drift: DriftHolder = { escalate: false };
  const escalated = (code: number): number => (code === 0 && drift.escalate ? 1 : code);
  const result = dispatchCommand(argv, io, internals, drift);
  // `bin.ts` ends with `process.exit(code)`, which kills a pending fetch outright,
  // so the cache refresh is awaited rather than voided -- a fire-and-forget one
  // would never write the file and the notice would never appear. The throttle
  // means a user pays this bound at most once per interval, after their real
  // output is already written.
  const settle = (code: number): number | Promise<number> =>
    drift.refresh === undefined
      ? escalated(code)
      : drift.refresh.then(
          () => escalated(code),
          () => escalated(code),
        );
  return typeof result === "number" ? settle(result) : result.then(settle);
}

interface DriftHolder {
  escalate: boolean;
  refresh?: Promise<void>;
}

function dispatchCommand(
  argv: string[],
  io: DispatchIo,
  internals: DispatchInternals | undefined,
  drift: DriftHolder,
): number | Promise<number> {
  // end-of-options-delimiter: `--` closes the CLI's own flag preamble, so every
  // scan below reads `head` alone. Scanning the whole argv let a post-delimiter
  // token that happened to share a CLI flag's name be consumed before `run`
  // computed `extraArgs`, and let `run . -- --json` switch this dispatcher into
  // JSON mode -- both contradict the documented engine passthrough.
  const dashIndex = argv.indexOf("--");
  const head = dashIndex === -1 ? argv : argv.slice(0, dashIndex);
  const tail = dashIndex === -1 ? [] : argv.slice(dashIndex + 1);

  const json = head.includes("--json");
  // Decided from stderr alone: every severity line goes there, and stdout can
  // be piped while stderr is still a terminal.
  const stderrColor = colorEnabled({
    stream: io.stderr as { isTTY?: boolean },
    env: internals?.env ?? process.env,
    noColor: head.includes("--no-color"),
    json,
  });
  const writeError = (message: string): void => {
    io.stderr.write(`${severityLine(message, "error", stderrColor)}\n`);
  };
  const writeWarning = (message: string): void => {
    io.stderr.write(`${severityLine(message, "warning", stderrColor)}\n`);
  };
  // Advice with no severity word, carried by the envelope under `--json`.
  const writeResolveNotices = (notices: readonly string[] | undefined): void => {
    if (json) {
      return;
    }
    for (const notice of notices ?? []) {
      io.stderr.write(`defold-typescript resolve: ${notice}\n`);
    }
  };

  if (head.includes("--version") || head.includes("-v")) {
    const version = internals?.cliVersion ?? readCliVersion();
    io.stdout.write(
      json
        ? `{"command":"version","ok":true,"version":${JSON.stringify(version)}}\n`
        : `defold-typescript ${version}\n`,
    );
    return 0;
  }

  if (head.includes("--help") || head.includes("-h")) {
    const subject = head.find((a) => COMMAND_NAMES.has(a)) ?? null;
    io.stdout.write(json ? renderHelpJson(subject) : renderHelp(subject));
    return 0;
  }

  // `--wait` and `--extensions` belong to `reload` alone, so the command token is
  // resolved before they are parsed: every other command must see them as the
  // ordinary positionals they are. `update` dispatches as an alias of `upgrade`
  // and has no help entry, so it is not in `COMMAND_NAMES`.
  const commandToken = head.find((a) => COMMAND_NAMES.has(a) || a === "update");
  const isReload = commandToken === "reload";
  const isResolve = commandToken === "resolve";
  const isLibrary = commandToken === "library";

  const force = head.includes("--force");
  const suppressInstallReminder = head.includes("--suppress-install-reminder");
  const wallRemove = head.includes("--remove");
  const wallList = head.includes("--list");
  const wallCheck = head.includes("--check");
  const frozen = head.includes("--frozen");
  // Takes `=`, never a space: `resolve` has a project path as its positional, so
  // `--update monarch` could not be told from a directory.
  const updateFlag = head.find((a) => a === "--update" || a.startsWith("--update="));
  const update: true | readonly string[] | undefined = !isResolve
    ? undefined
    : updateFlag === undefined
      ? undefined
      : updateFlag === "--update"
        ? true
        : updateFlag.slice("--update=".length).split(",");
  const pinUrls = isResolve && head.includes("--pin-urls");
  const failOnDrift = head.includes("--fail-on-drift");
  const noUpdateCheck =
    head.includes("--no-update-check") || Boolean(process.env.DEFOLD_TYPESCRIPT_NO_UPDATE_CHECK);
  const hotReload = head.includes("--hot-reload");
  const editorCompile = head.includes("--editor-compile");
  const editorRun = head.includes("--editor-run");
  const editorFocus = head.includes("--editor-focus");
  const reloadExtensions = isReload && head.includes("--extensions");
  const { value: waitFlag, rest: afterWaitArgs } = isReload
    ? parseValueFlag(head, "wait")
    : { value: undefined, rest: head };
  const { value: defoldTargetFlag, rest: afterTargetArgs } = parseValueFlag(
    afterWaitArgs,
    "defold-target",
  );
  const { script: scriptFlag, rest: afterScriptArgs } = parseScriptFlag(afterTargetArgs);
  const { value: javaFlag, rest: afterJavaArgs } = parseValueFlag(afterScriptArgs, "java");
  const { value: buildServerFlag, rest: afterBuildServerArgs } = parseValueFlag(
    afterJavaArgs,
    "build-server",
  );
  const { value: templateFlag, rest: afterTemplateArgs } = parseValueFlag(
    afterBuildServerArgs,
    "template",
  );
  const libraryDataGiven =
    isResolve && head.some((a) => a === "--library-data" || a.startsWith("--library-data="));
  const { value: libraryDataFlag, rest: afterLibraryDataArgs } = libraryDataGiven
    ? parseValueFlag(afterTemplateArgs, "library-data")
    : { value: undefined, rest: afterTemplateArgs };
  const { value: dataFlag, rest: afterDataArgs } = isLibrary
    ? parseValueFlag(afterLibraryDataArgs, "data")
    : { value: undefined, rest: afterLibraryDataArgs };
  const apiDocOutGiven =
    isLibrary && head.some((a) => a === "--api-doc-out" || a.startsWith("--api-doc-out="));
  const { value: apiDocOutFlag, rest: nonFlagArgs } = apiDocOutGiven
    ? parseValueFlag(afterDataArgs, "api-doc-out")
    : { value: undefined, rest: afterDataArgs };
  const positional = nonFlagArgs.filter(
    (a) =>
      a !== "--json" &&
      a !== "--no-color" &&
      a !== "--force" &&
      a !== "--suppress-install-reminder" &&
      a !== "--remove" &&
      a !== "--list" &&
      a !== "--check" &&
      a !== "--frozen" &&
      a !== "--update" &&
      !a.startsWith("--update=") &&
      a !== "--pin-urls" &&
      a !== "--fail-on-drift" &&
      a !== "--no-update-check" &&
      a !== "--hot-reload" &&
      a !== "--editor-compile" &&
      a !== "--editor-run" &&
      a !== "--editor-focus" &&
      !(isReload && a === "--extensions") &&
      a !== "--detected" &&
      a !== "--detect",
  );
  const [command, ...headRest] = positional;
  // The tail is re-appended verbatim so `runDashIndex`/`extraArgs` below keep the
  // exact math they had when the delimiter was still an ordinary positional.
  const rest = dashIndex === -1 ? headRest : [...headRest, "--", ...tail];
  // bob-cwd-is-second-positional: bob's leading positional is its subcommand, so
  // its project dir is `rest[1]`, as is `export-types`'s after its library; `run` takes
  // its project dir from the first positional *before* `--` (engine args follow
  // `--`, so `rest[0]` may be `--` itself); every other command takes it from
  // `rest[0]`. Resolving it uniformly here keeps the pin, its namespace
  // diagnostics, and the drift check all pointed at the project actually being
  // built.
  const runDashIndex = rest.indexOf("--");
  const runProjectArg = (runDashIndex === -1 ? rest : rest.slice(0, runDashIndex))[0];
  const cwdArg =
    command === "bob" || command === "export-types"
      ? rest[1]
      : command === "run"
        ? runProjectArg
        : rest[0];
  const cwd = cwdArg ? path.resolve(cwdArg) : process.cwd();

  // Hard cutover: the two-flag surface collapsed into `--defold-target`. Reject
  // the removed flags before any resolution so the pointer is unambiguous.
  // On `head` too: a removed flag written after `--` is an engine argument, not
  // this CLI's to reject.
  const removedTargetFlag = head.find(
    (a) =>
      a === "--defold-version" ||
      a === "--channel" ||
      a.startsWith("--defold-version=") ||
      a.startsWith("--channel="),
  );
  if (removedTargetFlag !== undefined) {
    const message =
      "defold-typescript: --defold-version/--channel were removed; use --defold-target <version|stable|beta|alpha>";
    if (json) {
      io.stdout.write(renderResult({ command: "build", error: message }));
    } else {
      writeError(message);
    }
    return 1;
  }

  // Only `build` drives the attached editor, and `watch` its compile; any other
  // command would drop the flag silently. Scanned on `head` so an engine
  // argument after `run ... --` still reaches the engine.
  const misplacedEditorFlag =
    command === "build"
      ? undefined
      : BUILD_ONLY_EDITOR_FLAGS.find(
          (flag) => head.includes(flag) && !(command === "watch" && flag === "--editor-compile"),
        );
  if (misplacedEditorFlag !== undefined) {
    const message =
      misplacedEditorFlag === "--editor-compile"
        ? "defold-typescript: --editor-compile is a build or watch flag; use: defold-typescript build --editor-compile or defold-typescript watch --editor-compile"
        : `defold-typescript: ${misplacedEditorFlag} is a build flag; use: defold-typescript build ${misplacedEditorFlag}`;
    if (json) {
      io.stdout.write(renderResult({ command: "build", error: message }));
    } else {
      writeError(message);
    }
    return 1;
  }

  if (update !== undefined && (frozen || libraryDataGiven)) {
    const other = frozen ? "--frozen" : "--library-data";
    const message = `defold-typescript resolve: --update moves library data pins, which ${other} rules out; use one or the other`;
    if (json) {
      io.stdout.write(renderResult({ command: "resolve", error: message }));
    } else {
      writeError(message);
    }
    return 1;
  }

  if (pinUrls && frozen) {
    const message =
      "defold-typescript resolve: --pin-urls rewrites game.project, which --frozen rules out; use one or the other";
    if (json) {
      io.stdout.write(renderResult({ command: "resolve", error: message }));
    } else {
      writeError(message);
    }
    return 1;
  }

  // Settled before the target resolves, so a directory with no usable data
  // folder fails before anything is fetched.
  let libraryDataDir: string | undefined;
  if (libraryDataGiven) {
    const selected =
      libraryDataFlag === undefined || libraryDataFlag === "" || libraryDataFlag.startsWith("-")
        ? {
            error:
              "defold-typescript resolve: --library-data needs a directory; use: defold-typescript resolve [path] --library-data <dir>",
          }
        : libraryDataFromFlag(
            "resolve: --library-data",
            libraryDataFlag,
            process.cwd(),
            internals?.cliVersion ?? readCliVersion(),
          );
    if ("error" in selected) {
      if (json) {
        io.stdout.write(renderResult({ command: "resolve", error: selected.error }));
      } else {
        writeError(selected.error);
      }
      return 1;
    }
    libraryDataDir = selected.dir;
  }

  // Every lane that asks the running editor waits under one deadline, so the
  // command that writes the pin cannot outlast the build loop it races.
  const timeoutMs = internals?.editorProbeTimeoutMs ?? EDITOR_PROBE_TIMEOUT_MS;

  if (command === "set-target") {
    // Pin writer, not a target resolver: it never runs the resolution machinery
    // below. With `--detected` the sole positional is the path; otherwise the
    // token leads and the path trails.
    const detectedMode = head.includes("--detected") || head.includes("--detect");
    const usageError = (): number => {
      const message =
        "defold-typescript set-target: pass a version|stable|beta|alpha token, or --detected, and an optional path.";
      if (json) {
        io.stdout.write(renderResult({ command: "set-target", error: message }));
      } else {
        writeError(message);
      }
      return 1;
    };
    if (detectedMode && rest.length > 1) {
      return usageError();
    }
    if (!detectedMode && rest[0] === undefined) {
      return usageError();
    }
    const token = detectedMode ? undefined : rest[0];
    const pathArg = detectedMode ? rest[0] : rest[1];
    const setTargetCwd = pathArg ? path.resolve(pathArg) : process.cwd();
    // A stale port file can name a process that accepts and never answers, and
    // the probe owns no deadline of its own, so the wait is bounded here — the
    // only layer that knows what this command can afford. The signal rides along
    // for a transport that does honor it; the race is what ends one that does
    // not. On abandonment the report is the same assembly the probe's own
    // no-answer arm returns, so the miss reads identically either way.
    const boundedEditorProbe = async (): Promise<EditorProbe> => {
      const probeOpts = {
        cwd: setTargetCwd,
        ...(internals?.editorTransport !== undefined
          ? { transport: internals.editorTransport }
          : {}),
      };
      const probeEditor =
        internals?.probeEditor ??
        ((signal?: AbortSignal) =>
          probeInstalledEditor({
            ...probeOpts,
            ...(signal !== undefined ? { signal } : {}),
          }));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const probed = await Promise.race([
        probeEditor(controller.signal).catch(() => null),
        new Promise<null>((resolve) => {
          controller.signal.addEventListener("abort", () => resolve(null));
        }),
      ]);
      clearTimeout(timer);
      return probed ?? editorLaneFallback("no-answer", probeOpts);
    };
    return (async () => {
      const result = await runSetTarget({
        cwd: setTargetCwd,
        ...(token !== undefined ? { token } : {}),
        ...(detectedMode
          ? {
              detected: true,
              probe: boundedEditorProbe,
            }
          : {}),
      });
      if (json) {
        io.stdout.write(
          renderResult({
            command: "set-target",
            ...(result.error !== undefined ? { error: result.error } : {}),
            written: result.written,
            ...(result.from !== undefined ? { from: result.from } : {}),
            ...(result.to !== undefined ? { to: result.to } : {}),
          }),
        );
      } else if (!result.ok) {
        writeError(`${result.error}`);
      } else if (result.written.length === 0) {
        io.stdout.write(`defold-typescript set-target: already ${result.to}\n`);
      } else {
        io.stdout.write(
          `defold-typescript set-target: ${result.from ?? "(unset)"} -> ${result.to}\n`,
        );
      }
      return result.ok ? 0 : 1;
    })();
  }

  if (command === "view") {
    // A viewer over one source file, not a project command: no target resolution.
    return (async () => {
      const { runView } = await import("./view");
      return runView({
        cwd: process.cwd(),
        file: rest[0],
        ...(rest[1] !== undefined ? { name: rest[1] } : {}),
        json,
        io,
        writeError,
        ...(internals?.view?.serve !== undefined ? { serve: internals.view.serve } : {}),
        ...(internals?.view?.stopped !== undefined ? { stopped: internals.view.stopped } : {}),
      });
    })();
  }

  if (command === "export-types") {
    // Runs in a library's own repository, not a Defold project: no target resolution.
    return (async () => {
      const fail = (message: string): number => {
        if (json) {
          io.stdout.write(renderResult({ command: "export-types", error: message }));
        } else {
          writeError(`defold-typescript export-types: ${message}`);
        }
        return 1;
      };
      const library = rest[0];
      if (library === undefined) {
        return fail(
          "pass a library; usage: bunx @defold-typescript/cli export-types <library> [path]",
        );
      }
      const { runExportTypes } = await import("./export-types");
      const seams = internals?.resolveInternals;
      try {
        const { sourceId, written } = await runExportTypes({
          library,
          cwd,
          cliVersion: internals?.cliVersion ?? readCliVersion(),
          ...(seams?.cacheDir !== undefined ? { cacheDir: seams.cacheDir } : {}),
          ...(seams?.download ? { download: seams.download } : {}),
          ...(seams?.readZip ? { readZip: seams.readZip } : {}),
          ...(seams?.libraryDataDir !== undefined ? { libraryDataDir: seams.libraryDataDir } : {}),
        });
        if (json) {
          io.stdout.write(renderResult({ command: "export-types", library: sourceId, written }));
        } else {
          for (const file of written) {
            io.stdout.write(`defold-typescript export-types: wrote ${file}\n`);
          }
        }
        return 0;
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    })();
  }

  if (command === "library") {
    // Runs on a directory of library data, not a Defold project: no target resolution.
    const subcommand = rest[0];
    if (
      subcommand !== "check" &&
      subcommand !== "add" &&
      subcommand !== "review" &&
      subcommand !== "update"
    ) {
      io.stderr.write(LIBRARY_USAGE);
      return 1;
    }
    return (async () => {
      const fail = (message: string, fields: { dataFolder?: string } = {}): number => {
        if (json) {
          io.stdout.write(
            renderResult({
              command: "library",
              error: message.replace(/^defold-typescript /, ""),
              subcommand,
              ...fields,
            }),
          );
        } else {
          writeError(message);
        }
        return 1;
      };
      if (
        apiDocOutGiven &&
        (apiDocOutFlag === undefined || apiDocOutFlag === "" || apiDocOutFlag.startsWith("-"))
      ) {
        return fail(
          "defold-typescript library check: --api-doc-out needs a directory; use: defold-typescript library check --data <dir> --api-doc-out <dir>",
        );
      }
      const cliVersion = internals?.cliVersion ?? readCliVersion();
      const selected =
        dataFlag === undefined || dataFlag === "" || dataFlag.startsWith("-")
          ? {
              error: `defold-typescript library ${subcommand}: --data needs a directory; use: defold-typescript library ${subcommand}${subcommand === "add" ? " <url>" : subcommand === "review" || subcommand === "update" ? " [<name>]" : ""} --data <dir>`,
            }
          : libraryDataFromFlag(
              `library ${subcommand}: --data`,
              dataFlag,
              process.cwd(),
              cliVersion,
            );
      if ("error" in selected) return fail(selected.error);
      const dataFolder = selected.dir;
      if (subcommand === "add") {
        const url = rest[1];
        if (url === undefined) {
          return fail(
            "defold-typescript library add: needs a URL; use: defold-typescript library add <url> --data <dir>",
          );
        }
        const { addLibrary } = await import("./library/library-add");
        const seams = internals?.resolveInternals;
        let added: Awaited<ReturnType<typeof addLibrary>>;
        try {
          added = await addLibrary(url, dataFolder, {
            ...(seams?.cacheDir !== undefined ? { cacheDir: seams.cacheDir } : {}),
            ...(seams?.download ? { download: seams.download } : {}),
          });
        } catch (err) {
          return fail(
            `defold-typescript library add: ${err instanceof Error ? err.message : String(err)}`,
            { dataFolder },
          );
        }
        const folder = path.join(dataFolder, added.folder);
        if (json) {
          io.stdout.write(
            renderResult({
              command: "library",
              subcommand,
              library: added.folder,
              dataFolder,
              written: [folder],
              warnings: added.notes,
            }),
          );
        } else {
          io.stdout.write(`defold-typescript library add: wrote ${folder}\n`);
          for (const note of added.notes) io.stdout.write(`${note}\n`);
          io.stdout.write(`next: defold-typescript library check --data ${dataFlag}\n`);
        }
        return 0;
      }
      if (subcommand === "review") {
        const { reviewLibraries } = await import("./library/library-review");
        const seams = internals?.resolveInternals;
        let result: Awaited<ReturnType<typeof reviewLibraries>>;
        try {
          result = await reviewLibraries(dataFolder, rest[1] === undefined ? [] : [rest[1]], {
            cliVersion,
            ...(seams?.cacheDir !== undefined ? { cacheDir: seams.cacheDir } : {}),
            ...(seams?.download ? { download: seams.download } : {}),
          });
        } catch (err) {
          return fail(
            `defold-typescript library review: ${err instanceof Error ? err.message : String(err)}`,
            { dataFolder },
          );
        }
        const { reviewed, failed } = result;
        if (json) {
          io.stdout.write(
            renderResult({
              command: "library",
              ...(failed.length > 0
                ? { error: `library review: ${failed.length} failed in ${dataFolder}` }
                : {}),
              subcommand,
              dataFolder,
              written: reviewed
                .filter(({ added }) => added)
                .map(({ library }) => path.join(dataFolder, library, "reviewed.json")),
              reviewed,
              failed,
            }),
          );
        } else {
          for (const { library, commit, added } of reviewed) {
            io.stdout.write(
              `${library}: ${added ? `recorded ${commit ?? "an archive with no commit"}` : "already recorded"}\n`,
            );
          }
          for (const { library, message } of failed) {
            writeError(`defold-typescript library review: ${library}: ${message}`);
          }
          io.stdout.write(
            `defold-typescript library review: ${dataFolder}: ${reviewed.length} reviewed, ${failed.length} failed\n`,
          );
        }
        return failed.length > 0 ? 1 : 0;
      }
      if (subcommand === "update") {
        const { reportedLibraryPath, updateLibraries } = await import("./library/library-update");
        const seams = internals?.resolveInternals;
        const reportedFolder = dataFolder.split(path.sep).join("/");
        let result: Awaited<ReturnType<typeof updateLibraries>>;
        try {
          result = await updateLibraries(dataFolder, rest[1] === undefined ? [] : [rest[1]], {
            cliVersion,
            ...(seams?.cacheDir !== undefined ? { cacheDir: seams.cacheDir } : {}),
            ...(seams?.download ? { download: seams.download } : {}),
            ...(seams?.forge ? { forge: seams.forge } : {}),
          });
        } catch (err) {
          return fail(
            `defold-typescript library update: ${err instanceof Error ? err.message : String(err)}`,
            { dataFolder: reportedFolder },
          );
        }
        const { updated, failed } = result;
        if (json) {
          io.stdout.write(
            renderResult({
              command: "library",
              ...(failed.length > 0
                ? { error: `library update: ${failed.length} failed in ${reportedFolder}` }
                : {}),
              subcommand,
              dataFolder: reportedFolder,
              written: updated.flatMap(({ library, written }) =>
                written.map((file) => reportedLibraryPath(dataFolder, library, file)),
              ),
              updated,
              failed,
            }),
          );
        } else {
          for (const { library, status, recorded, differs, ref, change } of updated) {
            if (status === "held" || status === "current") {
              io.stdout.write(`${library}: ${status}\n`);
            }
            for (const commit of recorded) io.stdout.write(`${library}: recorded ${commit}\n`);
            for (const commit of differs) io.stdout.write(`${library}: differs at ${commit}\n`);
            if (status === "regenerated") {
              io.stdout.write(`${library}: moved to ${ref} (${change})\n`);
            }
          }
          for (const { library, message } of failed) {
            writeError(`defold-typescript library update: ${library}: ${message}`);
          }
          io.stdout.write(
            `defold-typescript library update: ${reportedFolder}: ${updated.length} checked, ${failed.length} failed\n`,
          );
        }
        return failed.length > 0 ? 1 : 0;
      }
      const { checkLibraryData, docNoticeLine, forkDocNotices } = await import(
        "./library/library-check"
      );
      let problems: Awaited<ReturnType<typeof checkLibraryData>>;
      try {
        problems = await checkLibraryData(dataFolder, { cliVersion });
      } catch (err) {
        return fail(
          `defold-typescript library check: ${err instanceof Error ? err.message : String(err)}`,
          { dataFolder },
        );
      }
      let notices: ReturnType<typeof forkDocNotices>;
      try {
        notices = forkDocNotices(dataFolder, { cliVersion });
      } catch (err) {
        // Only a folder the reader refuses throws here; it is already a problem, and
        // has no notices to read.
        if (problems.length === 0) {
          return fail(
            `defold-typescript library check: ${err instanceof Error ? err.message : String(err)}`,
            { dataFolder },
          );
        }
        notices = [];
      }
      if (problems.length > 0) {
        const summary = `library check: ${problems.length} problem${problems.length === 1 ? "" : "s"} in ${dataFolder}`;
        if (json) {
          io.stdout.write(
            renderResult({
              command: "library",
              error: summary,
              subcommand,
              dataFolder,
              problems,
              notices,
            }),
          );
        } else {
          for (const { library, check, message } of problems) {
            io.stdout.write(`${library}: ${check}: ${message}\n`);
          }
          for (const notice of notices) io.stdout.write(`${docNoticeLine(notice)}\n`);
          writeError(`defold-typescript ${summary}`);
        }
        return 1;
      }
      const written: string[] = [];
      if (apiDocOutFlag !== undefined) {
        const { libraryApiDocs } = await import("./library/library-api-doc");
        const outDir = path.resolve(process.cwd(), apiDocOutFlag);
        try {
          for (const [file, contents] of await libraryApiDocs(dataFolder)) {
            const dest = path.join(outDir, file);
            mkdirSync(path.dirname(dest), { recursive: true });
            writeFileSync(dest, contents);
            written.push(dest);
          }
        } catch (err) {
          return fail(
            `defold-typescript library check: ${err instanceof Error ? err.message : String(err)}`,
            { dataFolder },
          );
        }
      }
      const { readLibraryData } = await import("./library/library-data");
      const libraryCount = readLibraryData(dataFolder, { cliVersion }).length;
      if (json) {
        io.stdout.write(
          renderResult({
            command: "library",
            subcommand,
            dataFolder,
            libraryCount,
            problems,
            notices,
            written,
          }),
        );
      } else {
        io.stdout.write(
          `defold-typescript library check: ${dataFolder}: ${libraryCount} ${libraryCount === 1 ? "library" : "libraries"}, no problems\n`,
        );
        if (apiDocOutFlag !== undefined) {
          io.stdout.write(
            `defold-typescript library check: wrote ${written.length} API ${written.length === 1 ? "model" : "models"} to ${apiDocOutFlag}\n`,
          );
        }
        for (const notice of notices) io.stdout.write(`${docNoticeLine(notice)}\n`);
      }
      return 0;
    })();
  }

  // One read of package.json feeds both the pin and its diagnostics, so every
  // target-resolving command reports a bad namespace key from the same place.
  // A JSON run folds these into its `warnings` payload instead (see below).
  const pkg = readPackageJson(cwd);
  const pin = readDefoldTargetPin(pkg);
  const targetDiagnostics = [
    ...diagnoseDefoldNamespace(pkg),
    ...describeTargetOverride(defoldTargetFlag, pin),
  ];
  if (!json && command !== undefined) {
    for (const diagnostic of targetDiagnostics) {
      writeWarning(`defold-typescript ${command}: ${diagnostic}`);
    }
  }
  // The editor feeds two sites below -- the no-flag/no-pin resolution fallback
  // and the pin-drift check after `target` resolves -- so it is read at most
  // once per command and that one answer is reused.
  let installedEditorRead = false;
  let installedEditorVersion: string | null = null;
  const syncEditorVersion = (): string | null => {
    if (!installedEditorRead) {
      installedEditorVersion = (
        internals?.detectEditorVersion ?? (() => probeEditorConfigFiles().version)
      )();
      installedEditorRead = true;
    }
    return installedEditorVersion;
  };

  // One body, two entries. The declining path calls it with the synchronous
  // lane's reader and returns whatever it returns; the running-editor path
  // awaits the probe first and calls the same body with the answer. A second
  // copy of this tail would drift, and the drift would only ever show up for
  // users who have the editor open.
  const withEditorVersion = (
    detectInstalled: () => string | null,
    fromRunningEditor: boolean,
  ): number | Promise<number> => {
    let detected: string | undefined;
    if (defoldTargetFlag === undefined && pin === undefined) {
      const result = detectInstalled();
      if (result !== null) {
        detected = result;
      }
    }
    let target: ReturnType<typeof resolveDefoldTarget>;
    try {
      target = resolveDefoldTarget({
        ...(defoldTargetFlag !== undefined ? { flag: defoldTargetFlag } : {}),
        ...(pin !== undefined ? { pin } : {}),
        ...(detected !== undefined ? { detected } : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (json) {
        io.stdout.write(renderResult({ command: "build", error: message }));
      } else {
        writeError(message);
      }
      return 1;
    }
    const targetSource = target.source;
    // A concrete-version pin can silently lag the detected editor after an upgrade;
    // warn across the build-the-project loop so the user knows `set-target --detected`
    // exists. That loop is `build`/`upgrade`/`update` plus the heads-down commands
    // `watch`/`run` and `bob build|bundle|run` — the developer who keeps a watcher
    // running, only ever `run`s, or drives builds through `bob` never crosses the
    // first three. `bob status`/`bob resolve` inspect rather than build, so they stay
    // out. A channel pin tracks its head, and a flag override is covered by the
    // override notice, so both stay out of this gate — leaving `pinnedVersion`
    // undefined keeps the editor undetected for them.
    const bobBuildsProject =
      command === "bob" && (rest[0] === "build" || rest[0] === "bundle" || rest[0] === "run");
    const driftCheckedCommand =
      command === "build" ||
      command === "upgrade" ||
      command === "update" ||
      command === "watch" ||
      command === "run" ||
      bobBuildsProject;
    const pinnedVersion =
      driftCheckedCommand && target.kind === "version" && target.source === "pin"
        ? target.version
        : undefined;
    const installedForDrift =
      pinnedVersion !== undefined ? (detectInstalled() ?? undefined) : undefined;
    const driftNotice = describeDetectedPinMismatch(installedForDrift, pinnedVersion);
    const pinMismatch =
      installedForDrift !== undefined && pinnedVersion !== undefined && driftNotice.length > 0
        ? { installed: installedForDrift, pinned: pinnedVersion }
        : undefined;
    // A channel target tracks a moving head, so "the registry does not carry it"
    // is not a statement about anything the user declared; only a concrete version
    // the user pinned or passed can be unprovidable.
    const unresolvableTarget =
      driftCheckedCommand &&
      target.kind === "version" &&
      (targetSource === "pin" || targetSource === "flag") &&
      !selectApiSurface(target.version).available
        ? target.version
        : undefined;
    const resolvableTargets = unresolvableTarget === undefined ? [] : resolvableTargetVersions();
    const unresolvableNotice = unresolvableTargetNotice(
      unresolvableTarget,
      targetSource,
      resolvableTargets,
    );
    // The no-surface outcome is stated outright rather than left to be inferred
    // from a null `materializedSurface` the non-build commands never report.
    const unresolvableTargetField =
      unresolvableTarget === undefined
        ? {}
        : { unresolvableTarget: { target: unresolvableTarget, available: resolvableTargets } };
    // One array for both pin verdicts: every stderr loop and `warnings` spread
    // below carries them together, so neither can gain a channel the other lacks.
    const pinNotices = [...driftNotice, ...unresolvableNotice];
    // `driftNotice` is already empty for undetected editors, matching versions,
    // channel pins, and every command outside `driftCheckedCommand`, so the
    // escalation inherits that gate exactly rather than re-deriving it;
    // `unresolvableNotice` carries the same command gate.
    drift.escalate = failOnDrift && pinNotices.length > 0;
    // Read strictly *after* `drift.escalate` is computed from `pinNotices` alone:
    // being behind upstream is advisory and must never turn a `--fail-on-drift`
    // run red. That split is why `notices` and `pinNotices` stay separate arrays.
    const upstreamCacheFile =
      internals?.upstreamCachePath ?? upstreamNoticeCachePath("stable", upstreamNoticeCacheDir());
    const upstreamNow = internals?.upstreamNow ?? Date.now;
    const upstreamCache =
      !noUpdateCheck && pinnedVersion !== undefined
        ? readUpstreamCache(upstreamCacheFile)
        : undefined;
    const upstreamNotice =
      noUpdateCheck || pinnedVersion === undefined
        ? []
        : describeUpstreamReleaseNotice(pinnedVersion, upstreamCache?.latestVersion);
    const upstreamRelease: { upstreamRelease?: { current: string; latest: string } } =
      pinnedVersion !== undefined && upstreamCache !== undefined && upstreamNotice.length > 0
        ? {
            upstreamRelease: { current: pinnedVersion, latest: upstreamCache.latestVersion },
          }
        : {};
    const notices = [...pinNotices, ...upstreamNotice];
    const channelFetch =
      internals?.fetchChannelInfo ?? internals?.resolveOpts?.fetchChannelInfo ?? fetchChannelInfo;
    const versionFetch = internals?.fetchVersionInfo ?? fetchVersionInfo;
    if (!noUpdateCheck && pinnedVersion !== undefined) {
      const now = upstreamNow();
      if (upstreamRefreshDue(upstreamCache, now)) {
        drift.refresh = refreshUpstreamCache({
          channel: "stable",
          path: upstreamCacheFile,
          now,
          fetchChannelInfo: channelFetch,
        });
      }
    }
    // A version target's head is synchronous (no channel info.json probe); a
    // channel target resolves its head — `{version, sha}` — via the fetch above.
    const syncHead: ResolvedTargetHead | undefined =
      target.kind === "version" ? { version: target.version, channel: null, sha: null } : undefined;
    const resolveHead = (): Promise<ResolvedTargetHead> =>
      resolveTargetHead(target, { fetchChannelInfo: channelFetch, fetchVersionInfo: versionFetch });
    // Ref-doc resolution addresses the channel head; the fetch seam in
    // `internals.resolveOpts` (spread last) still wins for tests.
    const refDocOptsFor = (head: ResolvedTargetHead): RefDocResolveOptions => ({
      ...(head.channel ? { channel: head.channel } : {}),
      ...internals?.resolveOpts,
    });

    if (command === "init") {
      const runInitFlow = (head: ResolvedTargetHead): number => {
        try {
          if (rest[0] === undefined) {
            throw new Error(
              'defold-typescript init: a destination folder is required. Pass "." for the current folder, or a path like "path/to/project".',
            );
          }
          const { written, operations, warnings } = runInit({
            cwd,
            force,
            ...(templateFlag !== undefined ? { template: templateFlag } : {}),
          });
          const initWarnings = [...targetDiagnostics, ...warnings];
          if (json) {
            io.stdout.write(
              renderResult({
                command: "init",
                written,
                operations,
                ...(initWarnings.length > 0 ? { warnings: initWarnings } : {}),
                defoldVersion: head.version,
                defoldVersionSource: targetSource,
                defoldChannel: head.channel,
                defoldSha: head.sha,
                apiSurface: selectApiSurface(head.version).surfaceId,
                installCommand: installHint(),
              }),
            );
          } else {
            io.stdout.write(
              `defold-typescript init: wrote ${written.length} files: ${written.join(", ")}\n`,
            );
            for (const op of operations) {
              io.stdout.write(
                `  ${op.target}: ${op.status}${op.detail ? ` — ${op.detail}` : ""}\n`,
              );
            }
            for (const warning of warnings) {
              writeWarning(`defold-typescript init: ${warning}`);
            }
            if (!suppressInstallReminder) {
              io.stdout.write(`Next: run \`${installHint()}\` to install dependencies.\n`);
            }
          }
          return 0;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (json) {
            io.stdout.write(renderResult({ command: "init", error: message }));
          } else {
            writeError(message);
          }
          return 1;
        }
      };
      return syncHead !== undefined
        ? runInitFlow(syncHead)
        : (async (): Promise<number> => runInitFlow(await resolveHead()))();
    }

    if (command === "init-agents") {
      try {
        if (rest[0] === undefined) {
          throw new Error(
            'defold-typescript init-agents: a destination folder is required. Pass "." for the current folder, or a path like "path/to/project".',
          );
        }
        const { written } = runInitAgents({ cwd });
        if (json) {
          io.stdout.write(renderResult({ command: "init-agents", written }));
        } else {
          io.stdout.write(
            `defold-typescript init-agents: wrote ${written.length} files: ${written.join(", ")}\n`,
          );
        }
        return 0;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (json) {
          io.stdout.write(renderResult({ command: "init-agents", error: message }));
        } else {
          writeError(message);
        }
        return 1;
      }
    }

    if (command === "scene-types") {
      const reportSceneTypesError = (err: unknown): number => {
        const message = err instanceof Error ? err.message : String(err);
        if (json) {
          io.stdout.write(renderResult({ command: "scene-types", error: message }));
        } else {
          writeError(message);
        }
        return 1;
      };
      const runSceneTypesFlow = (head: ResolvedTargetHead): number => {
        let result: ReturnType<typeof runSceneTypes>;
        try {
          result = runSceneTypes({ cwd, defoldVersion: head.version });
        } catch (err) {
          return reportSceneTypesError(err);
        }
        const { declaration, wrote, incomplete } = result;
        const written = wrote ? [declaration] : [];
        if (json) {
          io.stdout.write(
            renderResult({ command: "scene-types", declaration, written, warnings: incomplete }),
          );
        } else {
          // A hole in the address universe is a warning, never a failure: the
          // declaration is still written from whatever did resolve, and the
          // exit code stays 0.
          for (const reason of incomplete) {
            writeWarning(`defold-typescript scene-types: ${reason}`);
          }
          if (wrote) {
            io.stdout.write(`defold-typescript scene-types: wrote ${declaration}\n`);
          } else {
            io.stdout.write(
              `defold-typescript scene-types: ${declaration} is already up to date.\n`,
            );
          }
        }
        return 0;
      };
      return syncHead !== undefined
        ? runSceneTypesFlow(syncHead)
        : resolveHead().then(runSceneTypesFlow, reportSceneTypesError);
    }

    if (command === "setup-debug") {
      return (async (): Promise<number> => {
        const result = await runSetupDebug({
          cwd,
          json,
          ...(scriptFlag !== undefined ? { script: scriptFlag } : {}),
        });
        if (json) {
          io.stdout.write(
            renderResult(
              result.ok
                ? {
                    command: "setup-debug",
                    written: result.written,
                    actions: result.actions,
                    manualSteps: result.manualSteps,
                    ...(result.addedTo !== undefined ? { addedTo: result.addedTo } : {}),
                    removedFrom: result.removedFrom ?? [],
                    bootPath: result.bootPath ?? [],
                  }
                : { command: "setup-debug", error: result.error ?? "setup-debug failed" },
            ),
          );
        } else if (result.ok) {
          io.stdout.write(
            `defold-typescript setup-debug: wrote ${result.written.length} files: ${result.written.join(", ")}\n`,
          );
          if (result.addedTo !== undefined) {
            io.stdout.write(`Debugger bootstrap added to: ${result.addedTo}\n`);
          }
          if (result.removedFrom !== undefined && result.removedFrom.length > 0) {
            io.stdout.write(`Removed stale bootstrap from: ${result.removedFrom.join(", ")}\n`);
          }
          if (result.bootPath !== undefined && result.bootPath.length > 0) {
            io.stdout.write(`Boot path: ${result.bootPath.join(" -> ")}\n`);
          }
          io.stdout.write("Remaining manual steps:\n");
          for (const step of result.manualSteps) {
            io.stdout.write(`  - ${step}\n`);
          }
        } else {
          writeError(`${result.error}`);
        }
        return result.ok ? 0 : 1;
      })();
    }

    if (command === "build") {
      return (async (): Promise<number> => {
        const { runBuild } = await import("./build");
        const { BuildFailureError, formatBuildLine, readGlobalShadows } = await import(
          "./build-output"
        );
        const {
          ensureMaterializedReference,
          materializeApiSurface,
          materializeRefDocSurface,
          resolveRegisteredSurfaceGeneratedDir,
        } = await import("./materialize");

        let head: ResolvedTargetHead;
        try {
          // Ahead of `runSceneTypes` and surface materialization, the build's
          // first project writes: an unknown value must leave the project as it was.
          readGlobalShadows(cwd);
          head = syncHead ?? (await resolveHead());
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (json) {
            io.stdout.write(renderResult({ command: "build", error: message }));
          } else {
            writeError(message);
          }
          return 1;
        }
        // One-shot: resolve, name the editor, move on. No console stream and no
        // retry -- `build` finishes in under a second, replaying a console that
        // predates the command would say nothing about it, and a missing editor is
        // the ordinary case in CI. Under `--json` the probe is skipped outright,
        // since its only product is a human line the machine stream must not carry.
        if (!json) {
          const { resolveEditor } = await import("./editor-attach");
          const editorClient = internals?.editorClient;
          // Bounded: a stale port file can name a process that listens but never
          // answers, and this probe's only product is one human status line -- it
          // must never be able to hold the build. A timed-out probe is silent,
          // exactly as a missing editor is.
          const probe = new AbortController();
          let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
            timer = null;
            probe.abort();
          }, timeoutMs);
          const endpoint = await Promise.race([
            editorClient
              ? editorClient.resolve(cwd, probe.signal)
              : resolveEditor(cwd, undefined, probe.signal),
            new Promise<null>((resolve) => {
              probe.signal.addEventListener("abort", () => resolve(null));
            }),
          ]).catch(() => null);
          if (timer !== null) clearTimeout(timer);
          if (endpoint !== null) {
            io.stderr.write(
              `defold-typescript build: attached to Defold editor at ${endpoint.baseUrl}\n`,
            );
          }
        }

        const surface = selectApiSurface(head.version);
        const apiSurface = surface.surfaceId;
        const refDocResolveOpts = refDocOptsFor(head);
        const sourceGeneratedDir =
          internals?.sourceGeneratedDir ?? resolveRegisteredSurfaceGeneratedDir(surface.surfaceId);

        // Only a failed verdict fails the build. No editor, an editor before
        // 1.13.2 and a refused request are all states a build in CI meets, and
        // none of them says the project is broken.
        const compileWithEditor = async (): Promise<EditorCompileReport> => {
          const { compileInEditor } = await import("./editor-attach");
          const { editorCompileReport } = await import("./editor-compile");
          const client = internals?.editorClient;
          const answer: CompileAnswer =
            client === undefined
              ? await compileInEditor(cwd)
              : client.compile === undefined
                ? { outcome: "unavailable", result: null }
                : await client.compile(cwd);
          return editorCompileReport(cwd, answer);
        };
        const runWithEditor = async (): Promise<{
          readonly json: NonNullable<RenderResultInput["editorRun"]>;
          readonly lines: readonly string[];
          readonly error?: string;
        }> => {
          const { runInEditor } = await import("./editor-attach");
          const client = internals?.editorClient;
          const options = { focus: editorFocus };
          const answer: RunAnswer =
            client === undefined
              ? await runInEditor(cwd, options)
              : client.run === undefined
                ? { outcome: "unavailable", result: null }
                : await client.run(cwd, options);
          const { outcome, result } = answer;
          if (outcome !== "ran" || result === null) {
            return { json: { outcome }, lines: [EDITOR_RUN_NOTICES[outcome]] };
          }
          const { editorVerdict } = await import("./editor-compile");
          const verdict = editorVerdict(cwd, result, "run the project");
          const { targetUrl } = result;
          const json = {
            outcome,
            ...verdict.json,
            ...(targetUrl === undefined ? {} : { targetUrl }),
          };
          if (!result.success) return { ...verdict, json };
          const status =
            targetUrl === undefined
              ? "editor: no target URL reported; the game may not have started"
              : `editor: running at ${targetUrl}`;
          return { ...verdict, json, lines: [...verdict.lines, status] };
        };
        const reportBuild = async (
          written: readonly string[],
          warnings: readonly string[],
          materializedDir: string | null,
          findings: Pick<
            RunBuildResult,
            | "unreachableAddresses"
            | "crossWorldAddresses"
            | "missingFragmentAddresses"
            | "lualibRequiredBy"
            | "removed"
          >,
        ): Promise<number> => {
          const {
            unreachableAddresses,
            crossWorldAddresses,
            missingFragmentAddresses,
            lualibRequiredBy,
            removed,
          } = findings;
          ensureMaterializedReference(cwd, materializedDir);
          // Posted only once every output is on disk: the editor compiles what
          // this run wrote, never the previous run's Lua. `run` builds before it
          // launches, so with both flags only the run is posted.
          const ran = editorRun ? await runWithEditor() : null;
          const compiled = editorCompile && !editorRun ? await compileWithEditor() : null;
          const editor = ran ?? compiled;
          // walls are opt-in via the wall command
          if (json) {
            io.stdout.write(
              renderResult({
                command: "build",
                ...(editor?.error === undefined ? {} : { error: editor.error }),
                ...(compiled === null ? {} : { editorCompile: compiled.json }),
                ...(ran === null ? {} : { editorRun: ran.json }),
                written,
                warnings: [...notices, ...targetDiagnostics, ...warnings],
                // Absent rather than empty when there is nothing to report: a
                // suppressed check has no entries either, and only `warnings`
                // separates the two.
                ...(unreachableAddresses.length > 0 ? { unreachableAddresses } : {}),
                ...(crossWorldAddresses.length > 0 ? { crossWorldAddresses } : {}),
                ...(missingFragmentAddresses.length > 0 ? { missingFragmentAddresses } : {}),
                lualibRequiredBy,
                removed,
                defoldVersion: head.version,
                defoldVersionSource: targetSource,
                defoldChannel: head.channel,
                defoldSha: head.sha,
                apiSurface,
                materializedSurface: materializedDir,
                ...(pinMismatch ? { pinMismatch } : {}),
                ...upstreamRelease,
                ...unresolvableTargetField,
              }),
            );
          } else {
            io.stdout.write(formatBuildLine(written, removed));
            for (const notice of notices) {
              io.stderr.write(`defold-typescript build: ${notice}\n`);
            }
            for (const warning of warnings) {
              writeWarning(`defold-typescript build: ${warning}`);
            }
            for (const line of editor?.lines ?? []) {
              io.stderr.write(`defold-typescript build: ${line}\n`);
            }
            if (editor?.error !== undefined) {
              writeError(`defold-typescript build: ${editor.error}`);
            }
          }
          return editor?.error === undefined ? 0 : 1;
        };
        const reportError = (err: unknown): number => {
          const message = err instanceof Error ? err.message : String(err);
          if (json) {
            io.stdout.write(
              renderResult({
                command: "build",
                error: message,
                ...(err instanceof BuildFailureError ? { errors: err.entries } : {}),
              }),
            );
          } else {
            writeError(message);
          }
          return 1;
        };

        const isRefDocSurface =
          surface.available &&
          surface.surfaceId !== null &&
          surface.surfaceId !== CURRENT_STABLE_SURFACE_ID &&
          sourceGeneratedDir === null;

        if (isRefDocSurface) {
          const surfaceId = surface.surfaceId as string;
          try {
            const sceneTypes = runSceneTypes({ cwd, defoldVersion: head.version });
            const { incomplete } = sceneTypes;
            const sceneIndex = sceneIndexForBuild(sceneTypes);
            const sceneObjects = sceneObjectsForBuild(sceneTypes);
            const scriptWorlds = scriptWorldsForBuild(sceneTypes, cwd);
            const { written, warnings, ...findings } = runBuild({
              cwd,
              defoldVersion: head.version,
              ...(sceneIndex !== undefined ? { sceneIndex } : {}),
              ...(sceneObjects !== undefined ? { sceneObjects } : {}),
              ...(scriptWorlds !== undefined ? { scriptWorlds } : {}),
            });
            const { materializedDir } = await materializeRefDocSurface({
              cwd,
              surfaceId,
              resolveOpts: refDocResolveOpts,
              ...(internals?.refDocRegistry ? { registry: internals.refDocRegistry } : {}),
            });
            if (!json && materializedDir === null) {
              writeWarning(
                `defold-typescript build: could not materialize ${surfaceId}; the default surface stays active`,
              );
            }
            return await reportBuild(
              written,
              [...incomplete, ...warnings],
              materializedDir,
              findings,
            );
          } catch (err) {
            return reportError(err);
          }
        }

        try {
          // Ahead of the transpile, not after it: the declaration is inside
          // `include`, so a build that regenerated afterwards would type-check
          // against the previous run's address universe.
          // A hole in the address universe is reported ahead of the build's own
          // warnings, because it explains findings that follow it.
          const sceneTypes = runSceneTypes({ cwd, defoldVersion: head.version });
          const { incomplete } = sceneTypes;
          const sceneIndex = sceneIndexForBuild(sceneTypes);
          const sceneObjects = sceneObjectsForBuild(sceneTypes);
          const scriptWorlds = scriptWorldsForBuild(sceneTypes, cwd);
          const { written, warnings, ...findings } = runBuild({
            cwd,
            defoldVersion: head.version,
            ...(sceneIndex !== undefined ? { sceneIndex } : {}),
            ...(sceneObjects !== undefined ? { sceneObjects } : {}),
            ...(scriptWorlds !== undefined ? { scriptWorlds } : {}),
          });
          const { materializedDir } = materializeApiSurface({
            cwd,
            surface,
            sourceGeneratedDir,
          });
          return await reportBuild(
            written,
            [...incomplete, ...warnings],
            materializedDir,
            findings,
          );
        } catch (err) {
          return reportError(err);
        }
      })();
    }

    if (command === "watch") {
      return (async (): Promise<number> => {
        const { recursiveWatcherFactory, runWatch } = await import("./watch");
        const {
          ensureMaterializedReference,
          materializeApiSurface,
          materializeRefDocSurface,
          resolveRegisteredSurfaceGeneratedDir,
        } = await import("./materialize");
        const { runResolve } = await import("./resolve");
        const { readGlobalShadows } = await import("./build-output");

        let head: ResolvedTargetHead;
        try {
          // Ahead of the pinned surface's materialization below and of
          // `runWatch`, whose `syncSurface` writes before its build session reads
          // the setting: an unknown value must leave the project as it was.
          readGlobalShadows(cwd);
          head = syncHead ?? (await resolveHead());
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          writeError(message);
          return 1;
        }
        const surface = selectApiSurface(head.version);
        const refDocResolveOpts = refDocOptsFor(head);
        const sourceGeneratedDir =
          internals?.sourceGeneratedDir ?? resolveRegisteredSurfaceGeneratedDir(surface.surfaceId);

        const isRefDocSurface =
          surface.available &&
          surface.surfaceId !== null &&
          surface.surfaceId !== CURRENT_STABLE_SURFACE_ID &&
          sourceGeneratedDir === null;

        // The two scene surfaces are wired on every target: a pinned ref-doc
        // project's addresses change on a scene save exactly as an unpinned
        // one's do. Only `syncSurface` and `resolveSurface` are target-shaped.
        const componentWatcherFactory = internals
          ? internals.componentWatcherFactory
          : recursiveWatcherFactory;
        // The reporting `scene-types` does, minus the up-to-date line: a watch
        // regenerates on every scene save, and most of them write nothing.
        // `watch.ts` emits the `sceneTypes` watch event around this closure.
        const reportIncomplete = createIncompleteReporter();
        // The address universe this watch's builds check `#fragment` addresses
        // against. `runWatch` runs the scene surface at startup, before the first
        // build, and again on every scene save, so every build reads the current
        // value.
        let sceneIndex: SceneComponentIndex | undefined;
        // The worlds each script runs in, refreshed beside the index for the
        // same reason: a `.collection` save can move a script between worlds.
        let scriptWorlds: ((fileName: string) => readonly (string | undefined)[]) | undefined;
        // Which objects own which components, refreshed beside the two above: a
        // `.go` save adds or removes the very components a fragment is scoped to.
        let sceneObjects: SceneObjectComponents | undefined;
        const sceneTypesSurface = (): void => {
          const result = runSceneTypes({ cwd, defoldVersion: head.version });
          const { declaration, wrote, incomplete } = result;
          sceneIndex = sceneIndexForBuild(result);
          sceneObjects = sceneObjectsForBuild(result);
          scriptWorlds = scriptWorldsForBuild(result, cwd);
          const fresh = reportIncomplete(incomplete);
          if (json) {
            io.stdout.write(
              renderResult({
                command: "scene-types",
                declaration,
                written: wrote ? [declaration] : [],
                warnings: fresh,
              }),
            );
          } else {
            for (const reason of fresh) {
              writeWarning(`defold-typescript scene-types: ${reason}`);
            }
            if (wrote) {
              io.stdout.write(`defold-typescript scene-types: wrote ${declaration}\n`);
            }
          }
        };

        let syncSurface: (() => void) | undefined;
        let resolveSurface: (() => void | Promise<void>) | undefined;
        if (!isRefDocSurface) {
          syncSurface = (): void => {
            const { materializedDir } = materializeApiSurface({
              cwd,
              surface,
              sourceGeneratedDir,
            });
            ensureMaterializedReference(cwd, materializedDir);
            // walls are opt-in via the wall command
          };
          const resolveSeams = internals?.resolveInternals;
          resolveSurface = async (): Promise<void> => {
            const result = await runResolve({
              cwd,
              cliVersion: internals?.cliVersion ?? readCliVersion(),
              ...(resolveSeams?.cacheDir !== undefined ? { cacheDir: resolveSeams.cacheDir } : {}),
              ...(resolveSeams?.download ? { download: resolveSeams.download } : {}),
              ...(resolveSeams?.readZip ? { readZip: resolveSeams.readZip } : {}),
              ...(resolveSeams?.libraryRegistry
                ? { libraryRegistry: resolveSeams.libraryRegistry }
                : {}),
              ...(resolveSeams?.libraryDataDir !== undefined
                ? { libraryDataDir: resolveSeams.libraryDataDir }
                : {}),
            });
            for (const warning of result.warnings) {
              writeWarning(`defold-typescript resolve: ${warning}`);
            }
            writeResolveNotices(result.notices);
            if (json) {
              io.stdout.write(
                renderResult(
                  result.ok
                    ? {
                        command: "resolve",
                        materializedSurface: result.materializedSurface,
                        extensions: result.extensions,
                        libraries: result.libraries,
                        ...(result.sharedNamespaces.length > 0
                          ? { sharedNamespaces: result.sharedNamespaces }
                          : {}),
                        ...(result.notices === undefined ? {} : { notices: result.notices }),
                      }
                    : { command: "resolve", error: result.error ?? "resolve failed" },
                ),
              );
            } else if (!result.ok) {
              writeError(result.error ?? "resolve failed");
            } else if (result.materializedSurface !== null) {
              io.stdout.write(`defold-typescript resolve: wrote ${result.materializedSurface}\n`);
            }
          };
        }

        // The surface is fixed for the whole watch, so an editor that attaches
        // later is only diagnosed, under the same source gate as the startup
        // drift check: a channel pin tracks its head and a flag override is
        // already announced, so neither is probed. `drift.escalate` stays the
        // startup verdict alone.
        const lateEditorVersionCheck = (): RunWatchOptions["editorAttached"] => {
          if (target.kind !== "version") return undefined;
          const targetVersion = target.version;
          const source = target.source;
          if (source !== "pin" && source !== "detected" && source !== "default") return undefined;
          return createLateEditorVersionCheck({
            source,
            targetVersion,
            startupVersion: source === "pin" ? installedForDrift : detected,
            // Startup already asked this very editor, so its first attach would
            // repeat the question and, on a mismatch, the notice.
            skipFirst: fromRunningEditor,
            readVersion:
              internals?.runningEditorVersion ??
              ((signal: AbortSignal) =>
                runningEditorVersion(cwd, signal, internals?.editorTransport)),
            timeoutMs,
          });
        };

        const launchWatch = (): Promise<number> => {
          // The JSON `start` event carries pin diagnostics; prepend the drift notice
          // so `--json` surfaces it there once. The non-JSON stderr line has no such
          // startup channel (watch.ts prints `pinDiagnostics` only in JSON mode), so
          // emit it here, once, before the watcher opens — never per rebuild.
          const pinDiagnostics = [...notices, ...targetDiagnostics];
          if (!json) {
            for (const notice of notices) {
              io.stderr.write(`defold-typescript watch: ${notice}\n`);
            }
          }
          const editorAttached = lateEditorVersionCheck();
          const watchOpts: RunWatchOptions = {
            cwd,
            defoldVersion: head.version,
            stdout: io.stdout,
            stderr: io.stderr,
            ...(internals?.watcherFactory ? { watcherFactory: internals.watcherFactory } : {}),
            ...(internals?.debounceMs !== undefined ? { debounceMs: internals.debounceMs } : {}),
            ...(syncSurface ? { syncSurface } : {}),
            ...(componentWatcherFactory ? { componentWatcherFactory } : {}),
            ...(resolveSurface ? { resolveSurface } : {}),
            sceneTypesSurface,
            sceneIndex: () => sceneIndex,
            sceneObjects: () => sceneObjects,
            scriptWorlds: () => scriptWorlds,
            ...(json ? { json: true } : {}),
            ...(stderrColor ? { color: true } : {}),
            ...(pinDiagnostics.length > 0 ? { pinDiagnostics } : {}),
            ...(pinMismatch ? { pinMismatch } : {}),
            ...upstreamRelease,
            ...(hotReload ? { hotReload: true } : {}),
            ...(editorCompile ? { editorCompile: true } : {}),
            ...(internals?.editorClient ? { editorClient: internals.editorClient } : {}),
            ...(editorAttached ? { editorAttached } : {}),
          };
          const handle = runWatch(watchOpts);
          if (internals) {
            internals.onWatchStart?.(handle);
          } else {
            process.once("SIGINT", () => handle.stop());
          }
          return handle.done.catch((err: unknown) => {
            const message = err instanceof Error ? err.message : String(err);
            writeError(message);
            return 1;
          });
        };

        // A pinned ref-doc surface is generated on the fly, so it has no
        // `syncSurface`; generate it once at startup the same way `build` does,
        // then start the watcher. The full surface materializes; walls are opt-in
        // via the wall command.
        if (isRefDocSurface) {
          const surfaceId = surface.surfaceId as string;
          const { materializedDir } = await materializeRefDocSurface({
            cwd,
            surfaceId,
            resolveOpts: refDocResolveOpts,
            ...(internals?.refDocRegistry ? { registry: internals.refDocRegistry } : {}),
          });
          ensureMaterializedReference(cwd, materializedDir);
          return launchWatch();
        }

        return launchWatch();
      })();
    }

    if (command === "wall") {
      return (async (): Promise<number> => {
        const { applyWallSelection, currentWalledDirs, eligibleWalls } = await import("./wall");
        const { resolveSourceWalls } = await import("./directory-walls");
        const wallCwd = internals?.cwd ?? process.cwd();
        const dirs = rest;
        const toJsonWall = (w: { dir: string; kind: string }): { dir: string; kind: string } => ({
          dir: w.dir,
          kind: w.kind,
        });
        const reportWalls = (walls: { dir: string; kind: string }[]): void => {
          if (json) {
            io.stdout.write(
              renderResult({ command: "wall", directoryWalls: walls.map(toJsonWall) }),
            );
          } else if (walls.length === 0) {
            io.stdout.write("defold-typescript wall: no directories walled\n");
          } else {
            io.stdout.write(
              `defold-typescript wall: walled ${walls.map((w) => w.dir).join(", ")}\n`,
            );
          }
        };

        if (wallCheck) {
          const { runWallCheck } = await import("./wall-check");
          const result = runWallCheck(wallCwd);
          const count = result.programs.reduce((n, p) => n + p.diagnostics.length, 0);
          if (json) {
            io.stdout.write(
              renderResult({
                command: "wall",
                wallCheck: result,
                ...(count > 0 ? { error: `${count} type error(s)` } : {}),
              }),
            );
          } else {
            for (const program of result.programs) {
              for (const d of program.diagnostics) {
                io.stdout.write(`${program.dir}: ${d.file}:${d.line}:${d.column}: ${d.message}\n`);
              }
            }
            io.stdout.write(
              count > 0
                ? `defold-typescript wall --check: ${count} type error(s)\n`
                : `defold-typescript wall --check: ${result.programs.length} program(s) clean\n`,
            );
          }
          return count > 0 ? 1 : 0;
        }

        if (wallList) {
          const current = currentWalledDirs(wallCwd);
          const eligible = eligibleWalls(wallCwd);
          const currentWalls = eligible.filter((w) => current.includes(w.dir));
          const resolved = resolveSourceWalls(wallCwd, current);
          if (json) {
            io.stdout.write(
              renderResult({
                command: "wall",
                directoryWalls: currentWalls.map(toJsonWall),
                eligible: eligible.map(toJsonWall),
                resolved: resolved.map((r) => ({
                  dir: r.dir,
                  kind: r.kind,
                  declaredIn: r.declaredIn,
                  origin: r.origin,
                })),
              }),
            );
          } else {
            const inherited = resolved.filter((r) => r.origin === "inherited");
            const inheritedNote =
              inherited.length === 0
                ? ""
                : `; inherited [${inherited.map((r) => `${r.dir} <- ${r.declaredIn}`).join(", ")}]`;
            io.stdout.write(
              `defold-typescript wall: walled [${current.join(", ")}]; eligible [${eligible
                .map((w) => w.dir)
                .join(", ")}]${inheritedNote}\n`,
            );
          }
          return 0;
        }

        if (dirs.length > 0) {
          try {
            const current = currentWalledDirs(wallCwd);
            const desired = wallRemove
              ? current.filter((d) => !dirs.includes(d))
              : [...current, ...dirs];
            reportWalls(applyWallSelection(wallCwd, desired));
            return 0;
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (json) {
              io.stdout.write(renderResult({ command: "wall", error: message }));
            } else {
              writeError(message);
            }
            return 1;
          }
        }

        // `--json` is machine-driven intent, so it never prompts even on a TTY.
        const interactive = !json && (internals?.isTty ?? Boolean(process.stdout.isTTY));
        if (!interactive) {
          writeError(
            "defold-typescript wall: no directory given; pass <dir> or run in a terminal for the interactive menu",
          );
          return 1;
        }
        const { runWallInteractive } = await import("./wall-interactive");
        try {
          reportWalls(
            await runWallInteractive(
              wallCwd,
              internals?.wallCheckbox ? { checkbox: internals.wallCheckbox } : {},
            ),
          );
          return 0;
        } catch (err) {
          writeError(err instanceof Error ? err.message : String(err));
          return 1;
        }
      })();
    }

    if (command === "resolve") {
      const seams = internals?.resolveInternals;
      return (async (): Promise<number> => {
        const { describePinDrift, runResolve, unknownUpdateNames } = await import("./resolve");
        // Ahead of the target, so a mistyped name requests nothing.
        const unknownUpdate = unknownUpdateNames(cwd, update);
        if (unknownUpdate !== null) {
          if (json) {
            io.stdout.write(renderResult({ command: "resolve", error: unknownUpdate }));
          } else {
            writeError(unknownUpdate);
          }
          return 1;
        }
        let head: ResolvedTargetHead;
        try {
          head = syncHead ?? (await resolveHead());
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (json) {
            io.stdout.write(renderResult({ command: "resolve", error: message }));
          } else {
            writeError(message);
          }
          return 1;
        }
        const result = await runResolve({
          cwd,
          cliVersion: internals?.cliVersion ?? readCliVersion(),
          ...(seams?.cacheDir !== undefined ? { cacheDir: seams.cacheDir } : {}),
          ...(seams?.download ? { download: seams.download } : {}),
          ...(seams?.readZip ? { readZip: seams.readZip } : {}),
          ...(seams?.libraryRegistry ? { libraryRegistry: seams.libraryRegistry } : {}),
          ...(libraryDataDir !== undefined
            ? { libraryDataDir }
            : seams?.libraryDataDir !== undefined
              ? { libraryDataDir: seams.libraryDataDir }
              : {}),
          ...(frozen ? { freeze: true } : {}),
          ...(update === undefined ? {} : { update }),
          ...(pinUrls ? { pinUrls } : {}),
        });
        for (const warning of result.warnings) {
          writeWarning(`defold-typescript resolve: ${warning}`);
        }
        writeResolveNotices(result.notices);
        if (json) {
          io.stdout.write(
            renderResult(
              result.ok
                ? {
                    command: "resolve",
                    ...(targetDiagnostics.length > 0 ? { warnings: targetDiagnostics } : {}),
                    defoldVersion: head.version,
                    defoldVersionSource: targetSource,
                    defoldChannel: head.channel,
                    defoldSha: head.sha,
                    apiSurface: selectApiSurface(head.version).surfaceId,
                    materializedSurface: result.materializedSurface,
                    extensions: result.extensions,
                    libraries: result.libraries,
                    ...(result.sharedNamespaces.length > 0
                      ? { sharedNamespaces: result.sharedNamespaces }
                      : {}),
                    ...(result.notices === undefined ? {} : { notices: result.notices }),
                  }
                : { command: "resolve", error: result.error ?? "resolve failed" },
            ),
          );
          if (frozen && result.ok) {
            const drifted = result.extensions.filter((e) => e.pinStatus === "drift");
            if (drifted.length > 0) {
              // This branch always exits non-zero below, so the header is an error.
              writeError(`defold-typescript resolve: ${drifted.length} extension pin(s) drifted:`);
              for (const ext of drifted) {
                io.stderr.write(`  ${ext.url}: ${describePinDrift(ext)}\n`);
              }
            }
          }
        } else if (result.ok) {
          if (result.extensions.length === 0) {
            io.stdout.write("defold-typescript resolve: no extension dependencies declared\n");
          } else {
            for (const ext of result.extensions) {
              // A confirmed corpus match decides the surface, so look for the
              // library before branching on `assetOnly` — a self-documenting
              // library is not asset-only yet still prints as a library. Shipped
              // types outrank both, so they are checked first.
              const library = result.libraries.find((lib) => lib.url === ext.url);
              if (ext.typeSurface === "shipped") {
                io.stdout.write(`  ${ext.namespaces.join(", ")} <- ${ext.url} (shipped types)\n`);
              } else if (library?.verified) {
                io.stdout.write(
                  `  ${library.modules.join(", ")} <- ${ext.url} (vendored library)\n`,
                );
              } else if (ext.typeSurface === "vendored-native") {
                io.stdout.write(
                  `  ${ext.namespaces.join(", ")} <- ${ext.url} (native extension)\n`,
                );
              } else if (ext.url === LLDEBUGGER_URL) {
                io.stdout.write(
                  `  ${LLDEBUGGER_MODULE} <- ${ext.url} (debugger, declared by setup-debug)\n`,
                );
              } else if (ext.assetOnly) {
                if (library !== undefined) {
                  writeWarning(
                    `defold-typescript resolve: unverified library match for ${ext.url}: repo name matched but no shipped module path was found in the archive; not materialized`,
                  );
                } else {
                  io.stdout.write(`  ${ext.url}: asset-only, skipped\n`);
                }
              } else {
                io.stdout.write(
                  `  ${ext.namespaces.join(", ")} <- ${ext.url} (${ext.scriptApiCount} .script_api, ${ext.provenance})\n`,
                );
              }
            }
            for (const shared of result.sharedNamespaces) {
              io.stdout.write(
                `defold-typescript resolve: merged ${shared.namespace} from ${shared.urls.join(", ")}\n`,
              );
            }
            if (result.materializedSurface !== null) {
              io.stdout.write(`defold-typescript resolve: wrote ${result.materializedSurface}\n`);
            }
          }
          const drifted = result.extensions.filter((e) => e.pinStatus === "drift");
          const report = frozen ? writeError : writeWarning;
          for (const ext of drifted) {
            report(`defold-typescript resolve: pin drift for ${ext.url}: ${describePinDrift(ext)}`);
          }
        } else {
          writeError(`${result.error}`);
        }
        if (!result.ok) {
          return 1;
        }
        const drifted = result.extensions.filter((e) => e.pinStatus === "drift");
        return frozen && drifted.length > 0 ? 1 : 0;
      })();
    }

    if (command === "reload") {
      return (async (): Promise<number> => {
        const { runReload } = await import("./reload");
        const parsedWait = waitFlag === undefined ? undefined : Number(waitFlag);
        if (parsedWait !== undefined && (!Number.isFinite(parsedWait) || parsedWait < 0)) {
          writeError(`defold-typescript reload: --wait expects milliseconds, got ${waitFlag}`);
          return 1;
        }
        return runReload({
          cwd,
          stdout: io.stdout,
          stderr: io.stderr,
          ...(json ? { json: true } : {}),
          ...(stderrColor ? { color: true } : {}),
          ...(reloadExtensions ? { extensions: true } : {}),
          ...(parsedWait === undefined ? {} : { waitMs: parsedWait }),
          ...(internals?.editorClient ? { editorClient: internals.editorClient } : {}),
        });
      })();
    }

    if (command === "bob") {
      const subcommand = rest[0];
      const bobCwd = cwd;
      const defoldIo: DefoldIo = { ...defaultDefoldIo(), ...internals?.defoldIo };

      if (subcommand === "status") {
        const javaOverride = javaFlag ?? process.env.DEFOLD_JAVA;
        return (async (): Promise<number> => {
          const status = await reportBobStatus({
            target,
            cacheDir: defoldIo.cacheDir,
            ...(javaOverride !== undefined ? { java: javaOverride } : {}),
            io: {
              fetchChannelInfo: channelFetch,
              fetchVersionInfo: versionFetch,
              probe: defoldIo.probe,
              javaProbe: defoldIo.javaProbe,
              ...(defoldIo.bundledJava !== undefined ? { bundledJava: defoldIo.bundledJava } : {}),
            },
          });
          if (json) {
            io.stdout.write(
              renderResult(
                status.ok
                  ? {
                      command: "bob",
                      subcommand: "status",
                      ...(status.version !== null ? { defoldVersion: status.version } : {}),
                      defoldVersionSource: targetSource,
                      defoldChannel: status.channel,
                      defoldSha: status.sha,
                      bobJar: status.bobJar,
                      java: status.java,
                    }
                  : {
                      command: "bob",
                      subcommand: "status",
                      error: status.error ?? "bob status failed",
                    },
              ),
            );
          } else {
            const selector = target.kind === "version" ? target.version : target.channel;
            io.stdout.write("defold-typescript bob status:\n");
            io.stdout.write(`  target: ${selector} (${targetSource})\n`);
            io.stdout.write(`  version: ${status.version ?? "(unresolved)"}\n`);
            io.stdout.write(`  channel: ${status.channel ?? "(none)"}\n`);
            io.stdout.write(`  sha: ${status.sha ?? "(unresolved)"}\n`);
            io.stdout.write(
              `  bob.jar: ${status.bobJar.path ?? "(unresolved)"} ${status.bobJar.cached ? "(cached)" : "(not cached)"}\n`,
            );
            io.stdout.write(`  java: ${status.java ?? "(not found)"}\n`);
            if (!status.ok) {
              writeError(status.error ?? "bob status failed");
            }
          }
          return status.ok ? 0 : 1;
        })();
      }

      if (subcommand === "run") {
        const runEngine: RunEngine = { ...defaultRunEngine(), ...internals?.runInternals };
        const javaOverride = javaFlag ?? process.env.DEFOLD_JAVA;
        return (async (): Promise<number> => {
          try {
            // Emitted before the first network call: the pin verdict is already
            // known here, so a run that dies in `resolveHead()` still reports it.
            // This puts the pin verdict ahead of `runnable.warnings` on stderr,
            // which is the intended order — the verdict qualifies the run.
            if (!json) {
              for (const notice of notices) {
                io.stderr.write(`defold-typescript bob run: ${notice}\n`);
              }
            }
            const head = await resolveHead();
            if (head.sha === null) {
              throw new Error(
                `defold-typescript bob: could not resolve an artifact sha for Defold ${head.version}.`,
              );
            }
            const prepared = await prepareBobRun({
              cwd: bobCwd,
              head: { version: head.version, channel: head.channel, sha: head.sha },
              ...(javaOverride !== undefined ? { java: javaOverride } : {}),
              ...(buildServerFlag !== undefined ? { buildServer: buildServerFlag } : {}),
              io: { ...defoldIo, platform: runEngine.platform, arch: runEngine.arch },
            });
            if (!prepared.ok || prepared.runnable === undefined) {
              // A failed build short-circuits with Bob's exit code; an engine-ensure
              // failure (download offline, no engine) returns 1 with its error.
              const failedBuild = prepared.buildExitCode !== 0;
              if (json) {
                io.stdout.write(
                  renderResult({
                    command: "bob",
                    subcommand: "run",
                    build: { exitCode: prepared.buildExitCode },
                    error: prepared.error ?? `bob build exited with code ${prepared.buildExitCode}`,
                    ...(notices.length > 0 ? { warnings: notices } : {}),
                    ...(pinMismatch ? { pinMismatch } : {}),
                    ...upstreamRelease,
                    ...unresolvableTargetField,
                  }),
                );
              } else {
                writeError(
                  prepared.error ??
                    `defold-typescript bob run: bob build exited with code ${prepared.buildExitCode}`,
                );
              }
              return failedBuild ? prepared.buildExitCode : 1;
            }
            const { runnable } = prepared;
            for (const warning of runnable.warnings) {
              writeWarning(`defold-typescript bob run: ${warning}`);
            }
            const exitCode = await launchEngine(runnable, {
              platform: runEngine.platform,
              spawn: runEngine.spawn,
              copyAside: runEngine.copyAside,
              chmod: runEngine.chmod,
            });
            if (json) {
              io.stdout.write(
                renderResult({
                  command: "bob",
                  subcommand: "run",
                  build: { exitCode: prepared.buildExitCode },
                  launch: { enginePath: runnable.enginePath, exitCode },
                  ...(notices.length > 0 ? { warnings: notices } : {}),
                  ...(pinMismatch ? { pinMismatch } : {}),
                  ...upstreamRelease,
                  ...unresolvableTargetField,
                }),
              );
            }
            return exitCode;
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (json) {
              io.stdout.write(
                renderResult({
                  command: "bob",
                  subcommand: "run",
                  error: message,
                  ...(notices.length > 0 ? { warnings: notices } : {}),
                  ...(pinMismatch ? { pinMismatch } : {}),
                  ...upstreamRelease,
                  ...unresolvableTargetField,
                }),
              );
            } else {
              writeError(message);
            }
            return 1;
          }
        })();
      }

      if (!isBobSubcommand(subcommand)) {
        io.stderr.write(BOB_USAGE);
        return 1;
      }
      const javaOverride = javaFlag ?? process.env.DEFOLD_JAVA;
      return (async (): Promise<number> => {
        try {
          // Emitted before the first network call, for the same reason as the
          // `bob run` branch above: the verdict is knowable without it.
          if (!json) {
            for (const notice of notices) {
              io.stderr.write(`defold-typescript bob ${subcommand}: ${notice}\n`);
            }
          }
          const head = await resolveHead();
          if (head.sha === null) {
            throw new Error(
              `defold-typescript bob: could not resolve an artifact sha for Defold ${head.version}.`,
            );
          }
          const result = await runBobCommand({
            cwd: bobCwd,
            subcommand,
            capture: json,
            ...(javaOverride !== undefined ? { java: javaOverride } : {}),
            ...(buildServerFlag !== undefined ? { buildServer: buildServerFlag } : {}),
            head: { version: head.version, channel: head.channel, sha: head.sha },
            io: defoldIo,
          });
          if (json) {
            const withOutput = result.output !== undefined ? { output: result.output } : {};
            const driftFields = {
              ...(notices.length > 0 ? { warnings: notices } : {}),
              ...(pinMismatch ? { pinMismatch } : {}),
              ...upstreamRelease,
              ...unresolvableTargetField,
            };
            const headFields = {
              defoldVersion: result.defoldVersion,
              defoldVersionSource: targetSource,
              defoldChannel: result.defoldChannel,
              defoldSha: result.defoldSha,
            };
            io.stdout.write(
              renderResult(
                result.ok
                  ? {
                      command: "bob",
                      subcommand: result.subcommand,
                      exitCode: result.exitCode,
                      ...driftFields,
                      ...headFields,
                      ...withOutput,
                    }
                  : {
                      command: "bob",
                      subcommand: result.subcommand,
                      exitCode: result.exitCode,
                      error: `bob ${result.subcommand} exited with code ${result.exitCode}`,
                      ...driftFields,
                      ...headFields,
                      ...withOutput,
                    },
              ),
            );
          } else if (!result.ok) {
            writeError(
              `defold-typescript bob ${result.subcommand}: bob exited with code ${result.exitCode}`,
            );
          }
          return result.exitCode;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (json) {
            io.stdout.write(
              renderResult({
                command: "bob",
                subcommand,
                error: message,
                ...(notices.length > 0 ? { warnings: notices } : {}),
                ...(pinMismatch ? { pinMismatch } : {}),
                ...upstreamRelease,
                ...unresolvableTargetField,
              }),
            );
          } else {
            writeError(message);
          }
          return 1;
        }
      })();
    }

    if (command === "run") {
      const engine: RunEngine = { ...defaultRunEngine(), ...internals?.runInternals };
      const dashIndex = rest.indexOf("--");
      const extraArgs = dashIndex === -1 ? [] : rest.slice(dashIndex + 1);

      let runnable: Runnable;
      try {
        runnable = resolveRunnable({
          cwd,
          platform: engine.platform,
          arch: engine.arch,
          probe: engine.probe,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (json) {
          io.stdout.write(renderResult({ command: "run", error: message }));
        } else {
          writeError(message);
        }
        return 1;
      }

      for (const warning of runnable.warnings) {
        writeWarning(`defold-typescript run: ${warning}`);
      }
      // The drift notice is mutually exclusive with its JSON form: stderr here,
      // folded into `warnings`/`pinMismatch` below under `--json` (as `build` does).
      if (!json) {
        for (const notice of notices) {
          io.stderr.write(`defold-typescript run: ${notice}\n`);
        }
      }

      return launchEngine(runnable, {
        platform: engine.platform,
        spawn: engine.spawn,
        extraArgs,
        copyAside: engine.copyAside,
        chmod: engine.chmod,
      }).then((exitCode) => {
        if (json) {
          io.stdout.write(
            renderResult({
              command: "run",
              enginePath: runnable.enginePath,
              projectc: runnable.projectcPath,
              exitCode,
              ...(notices.length > 0 ? { warnings: notices } : {}),
              ...(pinMismatch ? { pinMismatch } : {}),
              ...upstreamRelease,
              ...unresolvableTargetField,
            }),
          );
        }
        return exitCode;
      });
    }

    if (command === "upgrade" || command === "update") {
      return (async (): Promise<number> => {
        const running = internals?.cliVersion ?? readCliVersion();
        try {
          const outcome = await runUpgrade({
            cwd,
            running,
            capture: json,
            ...(internals?.upgradeInternals ? { io: internals.upgradeInternals } : {}),
          });
          // A scaffold decision the re-init took belongs beside this route's own
          // notices: the user never saw the `init` that raised it.
          const upgradeNotices = [...notices, ...outcome.warnings];
          if (json) {
            io.stdout.write(
              renderResult({
                command: "upgrade",
                written: outcome.written,
                ...(outcome.from !== undefined ? { from: outcome.from } : {}),
                to: outcome.to,
                handedOff: outcome.handedOff,
                ...(upgradeNotices.length > 0 ? { warnings: upgradeNotices } : {}),
                ...(pinMismatch ? { pinMismatch } : {}),
                ...upstreamRelease,
                ...unresolvableTargetField,
                ...(outcome.error !== undefined ? { error: outcome.error } : {}),
                ...(outcome.output !== undefined ? { output: outcome.output } : {}),
              }),
            );
          } else {
            for (const notice of upgradeNotices) {
              io.stderr.write(`defold-typescript upgrade: ${notice}\n`);
            }
            if (outcome.error !== undefined) {
              writeError(outcome.error);
            } else {
              const from = outcome.from ?? "none";
              const alreadyLatest =
                outcome.from !== undefined && compareSemver(outcome.from, outcome.to) === 0;
              io.stdout.write(
                `defold-typescript upgrade: ${from} -> ${outcome.to}${
                  alreadyLatest ? " (already latest; re-scaffolded managed files)" : ""
                }\n`,
              );
            }
          }
          return outcome.exitCode;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (json) {
            io.stdout.write(renderResult({ command: "upgrade", error: message }));
          } else {
            writeError(message);
          }
          return 1;
        }
      })();
    }

    io.stderr.write(USAGE);
    return 1;
  };

  // Asking the running editor costs an HTTP round trip, so it is asked only
  // when one is actually open on this project. That decline is a single
  // `stat`, which is what keeps every command in an editor-less project --
  // every CI run, every test -- on the synchronous return it has today.
  if (runningEditorDeclines(cwd)) {
    return withEditorVersion(syncEditorVersion, false);
  }
  return (async () => {
    const probe = new AbortController();
    const timer = setTimeout(() => probe.abort(), timeoutMs);
    const probeEditor =
      internals?.probeEditor ??
      ((signal?: AbortSignal) =>
        probeInstalledEditor({
          cwd,
          ...(signal !== undefined ? { signal } : {}),
          ...(internals?.editorTransport !== undefined
            ? { transport: internals.editorTransport }
            : {}),
        }));
    // A stale port file can name a process that listens but never answers, so
    // the deadline has to be able to end the wait even when the probe cannot.
    const probed = await Promise.race([
      probeEditor(probe.signal).catch(() => null),
      new Promise<null>((resolve) => {
        probe.signal.addEventListener("abort", () => resolve(null));
      }),
    ]);
    clearTimeout(timer);
    // A silent editor is not an answer: fall back to the lane that needs no
    // network, exactly as if none were open.
    return withEditorVersion(
      probed === null ? syncEditorVersion : () => probed.version,
      probed?.probed[0]?.reason === "found",
    );
  })();
}
