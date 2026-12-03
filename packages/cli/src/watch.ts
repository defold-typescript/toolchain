import { existsSync, watch as fsWatch, lstatSync } from "node:fs";
import * as path from "node:path";
import {
  SCRIPT_SUFFIX_BY_KIND,
  type SceneComponentIndex,
  type SceneObjectComponents,
} from "@defold-typescript/transpiler";
import {
  BuildFailureError,
  formatBuildLine,
  isFileIncluded,
  isTranspilerSource,
  readBuildConfig,
  toPosix,
} from "./build-output";
import { type BuildSession, createBuildSession } from "./build-session";
import { mapConsoleLine } from "./console-source-map";
import { DEFOLD_DEPENDENCIES_MANIFEST } from "./defold-library-cache";
import {
  type CommandAnswer,
  type CommandResult,
  type CompileAnswer,
  type CompileOutcome,
  compileInEditor,
  consoleLines,
  consoleWatermark,
  type EditorEndpoint,
  type EditorTransport,
  editorIssues,
  formatEditorIssue,
  isConsoleContinuation,
  isConsoleErrorHeader,
  openConsoleStream,
  postCommand,
  type ReloadOutcome,
  type RunAnswer,
  resolveEditor,
  runInEditor,
} from "./editor-attach";
import { editorCompileReport } from "./editor-compile";
import { renderWatchEvent } from "./json-output";
import { isNonResourcePath, readDefignoreLines } from "./project-resource-paths";
import { followedFolderLinks } from "./scan";
import { isComponentPath, isScenePath, isSkipped } from "./script-kind";
import { colorConsoleTag, severityLine } from "./terminal-style";

export interface WatchEvent {
  readonly kind: "change" | "rename";
  readonly path: string;
}

export interface Watcher {
  close(): void;
}

export type WatcherFactory = (root: string, onEvent: (e: WatchEvent) => void) => Watcher;

/**
 * `hot-reload` swaps the running game's Lua; `reload-extensions` reloads the
 * editor's own extension scripts. They are disjoint targets, so an emit that
 * touched both kinds posts both.
 */
export type EditorReloadCommand = "hot-reload" | "reload-extensions";

export interface WatchEditorClient {
  resolve(cwd: string, signal?: AbortSignal): Promise<EditorEndpoint | null>;
  postCommand(cwd: string, name: EditorReloadCommand, signal?: AbortSignal): Promise<CommandAnswer>;
  /**
   * Live console lines with the replayed history already dropped, or null when
   * the stream will not open. Optional: console streaming is additive, so a
   * client that only resolves and posts still drives a watch.
   */
  openConsole?(
    endpoint: EditorEndpoint,
    signal?: AbortSignal,
  ): Promise<AsyncIterable<string> | null>;
  /**
   * Asks the editor to compile the project. Optional for the same reason as
   * `openConsole`: only `--editor-compile` (on `build` and `watch`) calls it,
   * and a client without it reads as no editor.
   */
  compile?(cwd: string, signal?: AbortSignal): Promise<CompileAnswer>;
  /**
   * Asks the editor to build and launch the game. Optional like `compile`: only
   * `build --editor-run` calls it, and a client without it reads as no editor.
   */
  run?(cwd: string, options: { readonly focus: boolean }, signal?: AbortSignal): Promise<RunAnswer>;
}

export function createWatchEditorClient(transport?: EditorTransport): WatchEditorClient {
  return {
    resolve: (cwd, signal) => resolveEditor(cwd, transport, signal),
    postCommand: (cwd, name, signal) => postCommand(cwd, name, transport, signal),
    compile: (cwd, signal) => compileInEditor(cwd, transport, signal),
    run: (cwd, options, signal) => runInEditor(cwd, options, transport, signal),
    async openConsole(endpoint, signal) {
      // The watermark is read before the stream opens: /console/stream replays
      // the whole session, so without it every attach reprints history as news.
      const skip = await consoleWatermark(endpoint, transport, signal);
      const chunks = await openConsoleStream(endpoint, transport, signal);
      return chunks === null ? null : consoleLines(chunks, skip);
    },
  };
}

export const defaultEditorClient: WatchEditorClient = createWatchEditorClient();

const EDITOR_SCRIPT_SUFFIX = SCRIPT_SUFFIX_BY_KIND["editor-script"];

const RELOAD_UNAVAILABLE = "no running Defold editor accepted the reload";
const COMPILE_CLEARED = "the Defold editor compiles the project cleanly again";
const RELOAD_REJECTED = "the Defold editor rejected the reload";

function reloadCommandsFor(written: readonly string[]): EditorReloadCommand[] {
  const commands: EditorReloadCommand[] = [];
  if (written.some((rel) => !rel.endsWith(EDITOR_SCRIPT_SUFFIX))) commands.push("hot-reload");
  if (written.some((rel) => rel.endsWith(EDITOR_SCRIPT_SUFFIX))) commands.push("reload-extensions");
  return commands;
}

export interface EditorVersionNotice {
  readonly message: string;
  readonly editor: string;
  readonly target: string;
  readonly targetSource: "pin" | "detected" | "default";
}

export interface RunWatchOptions {
  readonly cwd: string;
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
  readonly debounceMs?: number;
  readonly watcherFactory?: WatcherFactory;
  readonly syncSurface?: () => void;
  readonly componentWatcherFactory?: WatcherFactory;
  readonly resolveSurface?: () => void | Promise<void>;
  readonly sceneTypesSurface?: () => void;
  /**
   * The component-id universe every build in this watch checks `#fragment`
   * addresses against. Read afresh per build, so the regeneration
   * `sceneTypesSurface` performs is visible to the next rebuild.
   */
  readonly sceneIndex?: () => SceneComponentIndex | undefined;
  /**
   * Which worlds each source file's script runs in, re-read on every use so a
   * scene save that moves a script between worlds is picked up.
   */
  readonly scriptWorlds?: () => ((fileName: string) => readonly (string | undefined)[]) | undefined;
  /**
   * Which objects exist in which world and what each declares, re-read on every
   * use so a `.go` save that adds a component is picked up.
   */
  readonly sceneObjects?: () => SceneObjectComponents | undefined;
  /** The Defold version every build in this watch targets; see `runBuild`. */
  readonly defoldVersion?: string;
  readonly json?: boolean;
  /** Whether stderr's severity words carry color; dispatch decides it from the stream. */
  readonly color?: boolean;
  readonly pinDiagnostics?: readonly string[];
  readonly pinMismatch?: { readonly installed: string; readonly pinned: string };
  readonly upstreamRelease?: { readonly current: string; readonly latest: string };
  readonly hotReload?: boolean;
  /**
   * Ask the editor to compile after every successful rebuild and every change
   * to a project file the build did not write itself. Its verdict is reported
   * and never ends the watch or changes its exit status.
   */
  readonly editorCompile?: boolean;
  readonly editorClient?: WatchEditorClient;
  readonly editorDiscoveryMs?: number;
  /** Receives the discovery tick and returns the function that stops it. */
  readonly editorDiscoveryTicker?: (tick: () => void) => () => void;
  /**
   * Diagnostic-only: asked once per attach transition, so an editor opened after
   * startup can report a version the watch's fixed API surface disagrees with.
   * Its notices never change the exit status or stop the watch. `signal` aborts
   * when that attachment ends; `report` writes a notice and returns `true` only
   * while the attachment is current, so a caller can record exactly what it
   * delivered.
   */
  readonly editorAttached?: (
    baseUrl: string,
    signal: AbortSignal,
    report: (notice: EditorVersionNotice) => boolean,
  ) => Promise<void>;
}

export interface RunWatchHandle {
  readonly stop: () => void;
  readonly done: Promise<number>;
  readonly waitForIdle: () => Promise<void>;
}

const DEFAULT_DEBOUNCE_MS = 50;
const EDITOR_DISCOVERY_INTERVAL_MS = 1000;
const CONSOLE_RETRY_MAX_TICKS = 30;

export const recursiveWatcherFactory: WatcherFactory = (root, onEvent) => {
  const w = fsWatch(root, { recursive: true }, (eventType, filename) => {
    onEvent({
      kind: eventType === "rename" ? "rename" : "change",
      path: filename ?? "",
    });
  });
  return { close: () => w.close() };
};

// Cycle sentinels the VS Code background problemMatcher keys off to clear stale
// problems and re-anchor them per rebuild (see vscode-tasks.ts).
const BUILD_STARTED_LINE = "defold-typescript watch: build started\n";
const BUILD_FINISHED_LINE = "defold-typescript watch: build finished\n";

function formatFailureLine(entry: {
  readonly file: string;
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
}): string {
  return entry.line !== undefined && entry.column !== undefined
    ? `  ${entry.file}:${entry.line}:${entry.column}: ${entry.message}`
    : `  ${entry.file}: ${entry.message}`;
}

const CONSOLE_PREFIX = "defold-typescript watch: editor: ";

function rewrapInitError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  return new Error(message.replace(/^defold-typescript build:/, "defold-typescript watch:"));
}

export function runWatch(opts: RunWatchOptions): RunWatchHandle {
  const { cwd, stdout, stderr } = opts;
  const debounceMs = opts.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const factory = opts.watcherFactory ?? recursiveWatcherFactory;

  let resolveDone!: (code: number) => void;
  let rejectDone!: (err: Error) => void;
  const done = new Promise<number>((res, rej) => {
    resolveDone = res;
    rejectDone = rej;
  });

  const writeError = (message: string): void => {
    stderr.write(`${severityLine(message, "error", opts.color === true)}\n`);
  };
  const writeWarning = (message: string): void => {
    stderr.write(`${severityLine(message, "warning", opts.color === true)}\n`);
  };

  // A BuildFailureError is a compile failure: report a headline plus every
  // located line (human) or a structured `errors` event (json), keeping the
  // watcher alive. Any other error keeps today's single-message behavior.
  function reportFailure(err: unknown, event: "build" | "rebuild"): void {
    if (err instanceof BuildFailureError) {
      if (opts.json) {
        stdout.write(renderWatchEvent({ event, error: err.message, errors: err.entries }));
      } else {
        const files = new Set(err.entries.map((entry) => entry.file)).size;
        writeError(`defold-typescript watch: ${files} file(s) failed:`);
        for (const entry of err.entries) {
          stderr.write(`${formatFailureLine(entry)}\n`);
        }
      }
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    if (opts.json) {
      stdout.write(renderWatchEvent({ event, error: message }));
    } else {
      writeError(message);
    }
  }

  let session: BuildSession;
  let config: ReturnType<typeof readBuildConfig>;
  // Whether the Lua on disk came from the latest transpile, so an editor's
  // compile judges this watch's output rather than a failed build's leftovers.
  let outputCurrent = false;
  // Ahead of the startup build, which regenerates the scene declaration.
  let stopped = false;
  if (opts.json) {
    // The diagnostics ride `start`, not the initial `build` event: a compile
    // failure routes to reportFailure, whose payload carries no warnings, so
    // hanging them on `build` would lose them for a project that has both a bad
    // pin key and a broken source file. The non-JSON stderr line comes from the
    // dispatch choke point, so nothing is written here for a normal run.
    stdout.write(
      renderWatchEvent({
        event: "start",
        ...(opts.pinDiagnostics?.length ? { warnings: opts.pinDiagnostics } : {}),
        ...(opts.pinMismatch ? { pinMismatch: opts.pinMismatch } : {}),
        ...(opts.upstreamRelease ? { upstreamRelease: opts.upstreamRelease } : {}),
      }),
    );
  }
  try {
    opts.syncSurface?.();
    session = createBuildSession({
      cwd,
      ...(opts.sceneIndex ? { sceneIndex: opts.sceneIndex } : {}),
      ...(opts.scriptWorlds ? { scriptWorlds: opts.scriptWorlds } : {}),
      ...(opts.sceneObjects ? { sceneObjects: opts.sceneObjects } : {}),
      ...(opts.defoldVersion !== undefined ? { defoldVersion: opts.defoldVersion } : {}),
    });
    config = readBuildConfig(cwd);
    // Before the initial build, never after it: the first compile checks against
    // the addresses and Box2D backend the project's scenes and app manifest
    // declare now. A failed regeneration is reported and the build still runs.
    if (opts.sceneTypesSurface) regenerateSceneTypes(false);
    if (!opts.json) stdout.write(BUILD_STARTED_LINE);
    try {
      const {
        written,
        warnings,
        unreachableAddresses,
        crossWorldAddresses,
        missingFragmentAddresses,
        removed,
      } = session.buildAll();
      outputCurrent = true;
      if (opts.json) {
        stdout.write(
          renderWatchEvent({
            event: "build",
            written,
            warnings,
            ...(unreachableAddresses.length > 0 ? { unreachableAddresses } : {}),
            ...(crossWorldAddresses.length > 0 ? { crossWorldAddresses } : {}),
            ...(missingFragmentAddresses.length > 0 ? { missingFragmentAddresses } : {}),
          }),
        );
      } else {
        stdout.write(formatBuildLine(written, removed));
        for (const warning of warnings) {
          writeWarning(`defold-typescript watch: ${warning}`);
        }
      }
    } catch (buildErr) {
      // A compile failure is non-fatal: report it and fall through to open the
      // watcher. A genuine setup failure (thrown above) still rejects.
      if (!(buildErr instanceof BuildFailureError)) throw buildErr;
      outputCurrent = false;
      reportFailure(buildErr, "build");
    }
    if (!opts.json) stdout.write(BUILD_FINISHED_LINE);
  } catch (err) {
    rejectDone(rewrapInitError(err));
    return {
      stop: () => {},
      done,
      waitForIdle: () => Promise.resolve(),
    };
  }

  let scheduled: ReturnType<typeof setTimeout> | null = null;
  let syncScheduled: ReturnType<typeof setTimeout> | null = null;
  let resolveScheduled: ReturnType<typeof setTimeout> | null = null;
  let sceneScheduled: ReturnType<typeof setTimeout> | null = null;
  let compileScheduled: ReturnType<typeof setTimeout> | null = null;
  let stopDiscovery: (() => void) | null = null;
  let rebuildBusy = false;
  let syncBusy = false;
  let resolveBusy = false;
  let sceneBusy = false;
  let reloadBusy = false;
  let attachBusy = false;
  let compileBusy = false;
  let compilePending = false;
  // A set, not a flag: a superseded check can still be settling when the next
  // attachment starts its own, and the first to settle must not clear the other.
  const versionChecks = new Set<AbortController>();
  let idleResolvers: Array<() => void> = [];
  const pending = new Set<string>();

  function notifyIdle(): void {
    if (
      rebuildBusy ||
      syncBusy ||
      resolveBusy ||
      sceneBusy ||
      reloadBusy ||
      attachBusy ||
      compileBusy ||
      compileScheduled !== null ||
      versionChecks.size > 0
    )
      return;
    const resolvers = idleResolvers;
    idleResolvers = [];
    for (const resolve of resolvers) resolve();
  }

  const pendingReload = new Set<EditorReloadCommand>();
  // Outputs a failed rebuild still wrote. They wait for the next successful
  // rebuild, which reloads them even when it writes nothing itself.
  const unreloaded = new Set<string>();
  // Whether the queued `hot-reload` stands in for a compile: its verdict is the
  // same one, so a compile follows only when the reload returned none.
  let reloadCompileWish = false;
  let defignoreLines: readonly string[] = opts.editorCompile ? readDefignoreLines(cwd) : [];
  // A notice repeats only when the state changes: a missing editor would
  // otherwise print on every save. A verdict resets it.
  let noticedCompileOutcome: CompileOutcome | null = null;
  let editorFailing = false;
  // The editor this watch is live against: it pauses discovery and scopes the
  // attachment's work, and clears whenever that attachment ends.
  let attachedBaseUrl: string | null = null;
  // Attach is a transition, not a per-rebuild fact: the editor may start, stop
  // or restart at any point during a watch, and only the change is worth a line.
  // Outlives an attachment a dropped console stream ended, since the editor is
  // usually still there; only a notice that told the user otherwise clears it.
  let announcedBaseUrl: string | null = null;
  // Kept apart from `announcedBaseUrl` on purpose: a refusal has to clear the
  // announced URL so a later recovery re-announces, so "is this endpoint's
  // reload landing" needs a key of its own.
  let refusedBaseUrl: string | null = null;
  let detachNoticed = false;
  let consoleRunning = false;
  let consoleFailures = 0;
  let consoleRetryTicks = 0;
  // A parked async iterator cannot be closed from the consumer side, so
  // cancellation has to reach the transport: this is what unparks an idle
  // console stream when the watch stops.
  const editorAbort = new AbortController();
  let consoleReader: AsyncIterator<string> | null = null;
  // Scopes work that belongs to one attachment rather than to the watch: it
  // aborts whenever `attachedBaseUrl` stops naming the editor it was made for.
  let attachment: AbortController | null = null;

  function endAttachment(): void {
    attachedBaseUrl = null;
    attachment?.abort();
    attachment = null;
  }

  function noteAttached(baseUrl: string): void {
    refusedBaseUrl = null;
    if (attachedBaseUrl === baseUrl) return;
    attachment?.abort();
    attachment = new AbortController();
    attachedBaseUrl = baseUrl;
    detachNoticed = false;
    if (announcedBaseUrl === baseUrl) return;
    announcedBaseUrl = baseUrl;
    if (!opts.json)
      stderr.write(`defold-typescript watch: attached to Defold editor at ${baseUrl}\n`);
    checkEditorVersion(baseUrl, attachment);
  }

  function checkEditorVersion(baseUrl: string, owner: AbortController): void {
    const check = opts.editorAttached;
    if (check === undefined) return;
    versionChecks.add(owner);
    const report = (notice: EditorVersionNotice): boolean => {
      if (stopped || owner.signal.aborted) return false;
      if (opts.json) {
        stdout.write(
          renderWatchEvent({
            event: "editorVersion",
            editor: notice.editor,
            target: notice.target,
            targetSource: notice.targetSource,
          }),
        );
      } else {
        writeWarning(`defold-typescript watch: ${notice.message}`);
      }
      return true;
    };
    void (async () => {
      try {
        await check(baseUrl, owner.signal, report);
      } catch {
        // A failed version probe is only a missing diagnostic; the attachment it
        // was asked about is unaffected.
      } finally {
        versionChecks.delete(owner);
        notifyIdle();
      }
    })();
  }

  function noteDetached(): void {
    endAttachment();
    announcedBaseUrl = null;
    refusedBaseUrl = null;
    consoleFailures = 0;
    consoleRetryTicks = 0;
    if (detachNoticed) return;
    detachNoticed = true;
    if (!opts.json) stderr.write("defold-typescript watch: no Defold editor detected\n");
  }

  /**
   * A refused reload is not a vanished editor -- discovery just probed this
   * endpoint -- so the wording names it, but both states leave hot reload idle
   * and share the one-notice latch.
   */
  function noteReloadFailed(baseUrl: string): void {
    endAttachment();
    announcedBaseUrl = null;
    refusedBaseUrl = baseUrl;
    if (detachNoticed) return;
    detachNoticed = true;
    if (!opts.json)
      writeError(`defold-typescript watch: Defold editor at ${baseUrl} did not accept the reload`);
  }

  /**
   * Runtime failures from the running game are content, not status, so they go
   * to stderr in both modes: under `--json` stdout is the machine stream and
   * must stay pure NDJSON, and dropping the errors there instead would leave
   * `--json` strictly less informative with nothing put in their place.
   */
  async function drainConsole(reader: AsyncIterator<string>, baseUrl: string): Promise<void> {
    try {
      let inError = false;
      for (;;) {
        const next = await reader.next();
        if (next.done === true) break;
        if (stopped) return;
        const line = next.value;
        if (isConsoleErrorHeader(line)) {
          inError = true;
        } else if (!inError || !isConsoleContinuation(line)) {
          inError = false;
          continue;
        }
        stderr.write(
          `${CONSOLE_PREFIX}${colorConsoleTag(mapConsoleLine(cwd, line), opts.color === true)}\n`,
        );
      }
    } catch {
      // An aborted stream rejects rather than ending; that is the ordinary stop
      // path, not a watch failure.
    } finally {
      // The stream ending is the editor quitting or its connection dropping, not a
      // watch failure: fall back to unattached so the next tick can attach to
      // whatever answers next, silently when it is the editor already announced.
      // Only the editor the stream was read from is detached; one that already
      // replaced it stays attached and gets its own console on the next tick.
      if (consoleReader === reader) consoleReader = null;
      consoleRunning = false;
      consoleFailures = 0;
      consoleRetryTicks = 0;
      if (attachedBaseUrl === baseUrl) endAttachment();
      refusedBaseUrl = null;
    }
  }

  /**
   * A rejected result is the editor's verdict on this reload, not a lost
   * attachment: the editor answered, so it stays attached and the issues are
   * reported instead.
   */
  function emitReloadEvent(outcome: ReloadOutcome, result: CommandResult | null = null): void {
    if (outcome === "skipped") return;
    const rejected = outcome === "accepted" && result !== null && !result.success;
    if (!opts.json) {
      if (!rejected) return;
      for (const issue of editorIssues(result)) {
        stderr.write(`${CONSOLE_PREFIX}${mapConsoleLine(cwd, formatEditorIssue(issue))}\n`);
      }
      writeError(`defold-typescript watch: ${RELOAD_REJECTED}`);
      return;
    }
    stdout.write(
      outcome === "unavailable"
        ? renderWatchEvent({ event: "reload", error: RELOAD_UNAVAILABLE })
        : rejected
          ? renderWatchEvent({
              event: "reload",
              error: RELOAD_REJECTED,
              editorIssues: editorIssues(result),
            })
          : renderWatchEvent({ event: "reload" }),
    );
  }

  // Reading the editor is unconditional -- `--hot-reload` governs whether a
  // reload is *posted*, not whether the editor's console is watched.
  async function ensureAttached(announce = true): Promise<EditorEndpoint | null> {
    const client = opts.editorClient ?? defaultEditorClient;
    const endpoint = await client.resolve(cwd, editorAbort.signal);
    // Every await below re-checks: a watch stopped mid-discovery must claim no
    // attachment and acquire no stream.
    if (stopped) return null;
    if (endpoint === null) {
      noteDetached();
      return null;
    }
    // Guarded here rather than inside `noteAttached`: `pushReload`'s success
    // path calls it directly and is exactly the recovery that must announce.
    if (announce && endpoint.baseUrl !== refusedBaseUrl) {
      const announcedBefore = announcedBaseUrl;
      noteAttached(endpoint.baseUrl);
      // A newly found editor has compiled nothing this watch wrote. After a
      // failed transpile it would judge stale Lua, so the announcement is spent
      // and the next successful rebuild's own compile covers it.
      if (announcedBefore !== endpoint.baseUrl && outputCurrent) requestCompile();
    }
    if (client.openConsole !== undefined && !consoleRunning) {
      consoleRunning = true;
      const lines = await client.openConsole(endpoint, editorAbort.signal);
      if (lines === null || stopped) {
        consoleRunning = false;
        if (lines !== null) void lines[Symbol.asyncIterator]().return?.(undefined);
        // A client whose console never opened is still attached, just silent
        // until the discovery tick's retry opens it; a stopped watch is not,
        // and callers read this value as permission to post.
        if (stopped) return null;
        consoleFailures += 1;
        consoleRetryTicks = Math.min(2 ** (consoleFailures - 1), CONSOLE_RETRY_MAX_TICKS);
      } else {
        consoleFailures = 0;
        const reader = lines[Symbol.asyncIterator]();
        consoleReader = reader;
        void drainConsole(reader, endpoint.baseUrl);
      }
    }
    return endpoint;
  }

  function scheduleAttach(): void {
    if (attachBusy) return;
    attachBusy = true;
    void ensureAttached().finally(() => {
      attachBusy = false;
      notifyIdle();
    });
  }

  /** Resolves whether the `hot-reload` post came back with the editor's verdict. */
  async function pushReload(commands: readonly EditorReloadCommand[]): Promise<boolean> {
    const client = opts.editorClient ?? defaultEditorClient;
    // On this path attachment is the post's outcome, not the probe's: announcing
    // it up front would claim an attachment a refused reload cannot back.
    const endpoint = await ensureAttached(false);
    if (endpoint === null) {
      // Guarded here rather than inside `emitReloadEvent`, which the post
      // outcomes also reach: a cancelled reload is not a refused one.
      if (!stopped) emitReloadEvent("unavailable");
      return false;
    }
    let verdict = false;
    for (const name of commands) {
      const { outcome, result } = await client.postCommand(cwd, name, editorAbort.signal);
      if (stopped) return false;
      if (outcome === "unavailable") {
        noteReloadFailed(endpoint.baseUrl);
      } else {
        noteAttached(endpoint.baseUrl);
      }
      emitReloadEvent(outcome, result);
      if (name === "hot-reload" && result !== null) {
        verdict = true;
        noteEditorVerdict(result.success);
      }
    }
    return verdict;
  }

  // A latch, not a timer: a burst landing while a reload is in flight collapses
  // into exactly one trailing reload, and a lone save pays no added latency.
  async function drainReloads(): Promise<void> {
    try {
      while (pendingReload.size > 0) {
        const commands = [...pendingReload];
        pendingReload.clear();
        const wantsCompile = reloadCompileWish;
        reloadCompileWish = false;
        const answered = await pushReload(commands);
        if (wantsCompile && !answered) requestCompile();
      }
    } finally {
      reloadBusy = false;
      notifyIdle();
    }
  }

  /** Resolves whether a `hot-reload` was queued, which then owns the compile. */
  function scheduleReload(written: readonly string[]): boolean {
    if (!opts.hotReload || written.length === 0) return false;
    const commands = reloadCommandsFor(written);
    for (const command of commands) pendingReload.add(command);
    const hot = commands.includes("hot-reload");
    if (hot && opts.editorCompile) reloadCompileWish = true;
    if (!reloadBusy) {
      reloadBusy = true;
      void drainReloads();
    }
    return hot;
  }

  /**
   * Failing to clean is the one transition worth a line: a clean compile after
   * a clean compile says nothing new. A `hot-reload` verdict counts, since it is
   * the same verdict a compile would return.
   */
  function noteEditorVerdict(success: boolean): void {
    if (!opts.editorCompile) return;
    if (!success) {
      editorFailing = true;
      return;
    }
    if (!editorFailing) return;
    editorFailing = false;
    if (!opts.json) stderr.write(`defold-typescript watch: ${COMPILE_CLEARED}\n`);
  }

  function reportCompile(answer: CompileAnswer): void {
    const report = editorCompileReport(cwd, answer);
    const verdict = answer.outcome === "compiled" ? answer.result : null;
    if (opts.json) {
      stdout.write(
        renderWatchEvent({
          event: "editorCompile",
          ...(report.error === undefined ? {} : { error: report.error }),
          editorCompile: report.json,
        }),
      );
    } else if (verdict !== null || noticedCompileOutcome !== answer.outcome) {
      noticedCompileOutcome = verdict === null ? answer.outcome : null;
      for (const line of report.lines) stderr.write(`defold-typescript watch: ${line}\n`);
      if (report.error !== undefined) writeError(`defold-typescript watch: ${report.error}`);
    }
    if (verdict !== null) noteEditorVerdict(verdict.success);
  }

  // The same latch as `drainReloads`: one compile in flight, and everything
  // asked for meanwhile collapses into exactly one follow-up.
  async function drainCompiles(): Promise<void> {
    const client = opts.editorClient ?? defaultEditorClient;
    try {
      while (compilePending && !stopped) {
        compilePending = false;
        const answer: CompileAnswer =
          client.compile === undefined
            ? { outcome: "unavailable", result: null }
            : await client.compile(cwd, editorAbort.signal);
        if (stopped) return;
        reportCompile(answer);
      }
    } catch {
      // An aborted post rejects rather than answering; that is the ordinary
      // stop path, not a watch failure.
    } finally {
      compileBusy = false;
      notifyIdle();
    }
  }

  function requestCompile(): void {
    if (!opts.editorCompile || stopped) return;
    compilePending = true;
    if (compileBusy) return;
    compileBusy = true;
    void drainCompiles();
  }

  /** Debounced like a rebuild, so a burst of saved files asks once. */
  function scheduleCompile(): void {
    if (!opts.editorCompile) return;
    if (compileScheduled) clearTimeout(compileScheduled);
    compileScheduled = setTimeout(() => {
      compileScheduled = null;
      requestCompile();
      notifyIdle();
    }, debounceMs);
  }

  /**
   * Whether a change to `rel` can alter what the editor compiles. The build's
   * own writes are excluded so a compile never feeds itself, and only the
   * session knows which `.lua` it wrote: an authored one sits beside them.
   */
  function changeTriggersCompile(rel: string): boolean {
    if (isNonResourcePath(rel, defignoreLines)) return false;
    return !session.isOwnOutput(rel);
  }

  function rebuild(): void {
    scheduled = null;
    const drained = [...pending];
    pending.clear();
    const changed: string[] = [];
    const removed: string[] = [];
    for (const key of drained) {
      if (existsSync(path.join(cwd, key))) {
        changed.push(key);
      } else {
        removed.push(key);
      }
    }
    if (!opts.json) stdout.write(BUILD_STARTED_LINE);
    try {
      const {
        written,
        warnings,
        unreachableAddresses,
        crossWorldAddresses,
        missingFragmentAddresses,
      } = session.applyEvents(changed, removed);
      outputCurrent = true;
      if (opts.json) {
        stdout.write(
          renderWatchEvent({
            event: "rebuild",
            written,
            changed,
            removed,
            warnings,
            ...(unreachableAddresses.length > 0 ? { unreachableAddresses } : {}),
            ...(crossWorldAddresses.length > 0 ? { crossWorldAddresses } : {}),
            ...(missingFragmentAddresses.length > 0 ? { missingFragmentAddresses } : {}),
          }),
        );
      } else {
        stdout.write(formatBuildLine(written));
        for (const warning of warnings) {
          writeWarning(`defold-typescript watch: ${warning}`);
        }
      }
      // Inside the success branch on purpose: reloading after a failed build
      // would push the previous emit's Lua into the running game, and compiling
      // after one would judge that same stale Lua.
      const toReload = [...new Set([...unreloaded, ...written])];
      unreloaded.clear();
      if (!scheduleReload(toReload)) requestCompile();
    } catch (err) {
      outputCurrent = false;
      if (err instanceof BuildFailureError) {
        for (const rel of err.written) unreloaded.add(rel);
      }
      reportFailure(err, "rebuild");
    }
    if (!opts.json) stdout.write(BUILD_FINISHED_LINE);
    syncLinkWatchers();
    // A posted reload attaches on its own; this covers the rebuilds that post
    // nothing, so an editor started mid-watch is still picked up.
    if (!reloadBusy) scheduleAttach();
    rebuildBusy = false;
    notifyIdle();
  }

  function onEvent(e: WatchEvent): void {
    if (stopped) return;
    if (!e.path) return;
    const key = toPosix(e.path);
    if (e.kind === "rename" && mayMoveLink(key)) syncLinkWatchers();
    // Defold's Fetch Libraries rewrites its manifest once the archives it
    // lists are in place, which changes what `resolve` reads as surely as a
    // `game.project` edit does.
    if (key === "game.project" || key === DEFOLD_DEPENDENCIES_MANIFEST) {
      resolveBusy = true;
      // The resolve chains a scene regeneration, so `waitForIdle` has to cover
      // the pair from the moment the event lands — not from the moment the
      // second half starts.
      sceneBusy = true;
      if (resolveScheduled) clearTimeout(resolveScheduled);
      resolveScheduled = setTimeout(runResolveSurface, debounceMs);
      scheduleCompile();
      return;
    }
    if (key === ".defignore") {
      if (opts.editorCompile) defignoreLines = readDefignoreLines(cwd);
      return;
    }
    // Only `paths` applies live; any other tsconfig edit still needs a restart.
    if (key === "tsconfig.json") {
      let aliasesChanged = false;
      try {
        aliasesChanged = session.reloadPathAliases();
      } catch (err) {
        reportFailure(err, "rebuild");
      }
      if (aliasesChanged) {
        rebuildBusy = true;
        if (scheduled) clearTimeout(scheduled);
        scheduled = setTimeout(rebuild, debounceMs);
      }
    }
    if (!isTranspilerSource(e.path)) {
      if (opts.editorCompile && changeTriggersCompile(key)) scheduleCompile();
      return;
    }
    if (!isFileIncluded(key, config.include)) return;
    rebuildBusy = true;
    pending.add(key);
    if (scheduled) clearTimeout(scheduled);
    scheduled = setTimeout(rebuild, debounceMs);
  }

  // A recursive watch on the project misses edits inside a linked folder on
  // some hosts, so each followed folder link's real target gets a watcher of
  // its own, keyed by that target, whose events re-enter once per link path
  // that reaches it.
  const linkWatchers = new Map<
    string,
    { readonly linkRels: readonly string[]; readonly watcher: Watcher }
  >();

  // A link moves when it is renamed itself or when a folder above it is, and
  // a watcher reports a folder move by one side only when it crosses the
  // watched tree's edge, so both the old side (an ancestor of a followed link)
  // and the new side (a folder now on disk) count. A renamed file never does,
  // which keeps atomic saves from walking for links.
  function mayMoveLink(key: string): boolean {
    for (const { linkRels } of linkWatchers.values()) {
      for (const linkRel of linkRels) {
        if (linkRel === key || linkRel.startsWith(`${key}/`)) return true;
      }
    }
    try {
      const stat = lstatSync(path.join(cwd, key));
      return stat.isSymbolicLink() || stat.isDirectory();
    } catch {
      return false;
    }
  }

  function syncLinkWatchers(): void {
    if (stopped) return;
    let links: Map<string, string>;
    try {
      links = followedFolderLinks(cwd, config.include);
    } catch {
      // Only an unreadable `link-roots` setting or a vanished project gets
      // here; a build reports both, so the watchers stay as they were.
      return;
    }
    const relsByTarget = new Map<string, string[]>();
    for (const [linkRel, target] of links) {
      const rels = relsByTarget.get(target);
      if (rels) rels.push(linkRel);
      else relsByTarget.set(target, [linkRel]);
    }
    // Sorted because the scan follows readdir order, which differs by host.
    for (const rels of relsByTarget.values()) rels.sort();
    for (const [target, entry] of linkWatchers) {
      const rels = relsByTarget.get(target);
      if (!rels || rels.join("\n") !== entry.linkRels.join("\n")) {
        entry.watcher.close();
        linkWatchers.delete(target);
      }
    }
    for (const [target, linkRels] of relsByTarget) {
      if (linkWatchers.has(target)) continue;
      let linkWatcher: Watcher;
      try {
        linkWatcher = factory(target, (e) => {
          if (!e.path) return;
          const rel = toPosix(e.path);
          for (const linkRel of linkRels) onEvent({ kind: e.kind, path: `${linkRel}/${rel}` });
        });
      } catch {
        // The target went away after the scan; the next sync sees that.
        continue;
      }
      linkWatchers.set(target, { linkRels, watcher: linkWatcher });
    }
  }

  const watcher = factory(cwd, onEvent);
  syncLinkWatchers();

  function runSync(): void {
    syncScheduled = null;
    try {
      opts.syncSurface?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      writeError(message);
    }
    syncBusy = false;
    notifyIdle();
  }

  function onComponentEvent(e: WatchEvent): void {
    if (stopped) return;
    if (!e.path || isSkipped(e.path)) return;
    // Keyed on the event path, never on the file: a renamed or deleted scene
    // changes the address universe exactly as a saved one does, and it is
    // already gone from disk by the time the event arrives.
    if (isScenePath(e.path)) {
      sceneBusy = true;
      if (sceneScheduled) clearTimeout(sceneScheduled);
      // Wrapped rather than passed by reference: `setTimeout` supplies no
      // argument, and the scene-event route is the one that reports.
      sceneScheduled = setTimeout(() => runSceneTypesSurface(true), debounceMs);
      return;
    }
    if (!isComponentPath(e.path)) return;
    syncBusy = true;
    if (syncScheduled) clearTimeout(syncScheduled);
    syncScheduled = setTimeout(runSync, debounceMs);
  }

  const componentWatcher = opts.componentWatcherFactory
    ? opts.componentWatcherFactory(cwd, onComponentEvent)
    : null;

  async function runResolveSurface(): Promise<void> {
    resolveScheduled = null;
    try {
      await opts.resolveSurface?.();
      if (!stopped && opts.json) {
        stdout.write(renderWatchEvent({ event: "resolve" }));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // The rejecting path has two writers of its own, so the guard covers both:
      // a stopped watch is silent whichever way a late resolve settles.
      if (!stopped) {
        if (opts.json) {
          stdout.write(renderWatchEvent({ event: "resolve", error: message }));
        } else {
          writeError(message);
        }
      }
    }
    // `game.project` decides both which collection is the bootstrap world and
    // which libraries the walk can read, so the declaration is stale until the
    // resolve it just ran has settled. Chained here rather than debounced
    // alongside so the regeneration reads the surface the resolve materialized,
    // and held inside `resolveBusy` so `notifyIdle` cannot fire between the two.
    if (!stopped) {
      // A scene save already pending is subsumed by this run; its timer would
      // otherwise regenerate a second time, and outlive `stop`.
      if (sceneScheduled) {
        clearTimeout(sceneScheduled);
        sceneScheduled = null;
      }
      runSceneTypesSurface(true);
    } else {
      sceneBusy = false;
    }
    // Unconditional: the guard suppresses the reporting, never the bookkeeping,
    // so a late settle cannot leave `waitForIdle` parked.
    resolveBusy = false;
    notifyIdle();
  }

  function runSceneTypesSurface(reportReachability: boolean): void {
    sceneScheduled = null;
    regenerateSceneTypes(reportReachability);
    // Unconditional: the `stopped` guard suppresses the reporting, never the
    // bookkeeping, so a stopped watch cannot leave `waitForIdle` parked.
    sceneBusy = false;
    notifyIdle();
  }

  // Reads only `stopped` of the watch's later state, so startup can run it
  // before the first build.
  function regenerateSceneTypes(reportReachability: boolean): void {
    try {
      opts.sceneTypesSurface?.();
      if (!stopped) {
        // Advisory only: the universe moved but no program did, so nothing is
        // compiled, emitted, reloaded, or sentinel-wrapped here.
        const findings = reportReachability ? session.rescanReachability() : null;
        if (opts.json) {
          stdout.write(
            renderWatchEvent({
              event: "sceneTypes",
              ...(findings
                ? {
                    warnings: findings.warnings,
                    ...(findings.unreachableAddresses.length > 0
                      ? { unreachableAddresses: findings.unreachableAddresses }
                      : {}),
                    ...(findings.crossWorldAddresses.length > 0
                      ? { crossWorldAddresses: findings.crossWorldAddresses }
                      : {}),
                    ...(findings.missingFragmentAddresses.length > 0
                      ? { missingFragmentAddresses: findings.missingFragmentAddresses }
                      : {}),
                  }
                : {}),
            }),
          );
        } else if (findings) {
          for (const warning of findings.warnings) {
            writeWarning(`defold-typescript watch: ${warning}`);
          }
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // The failing path has two writers of its own, so the guard covers both:
      // a stopped watch is silent whichever way a regeneration ends.
      if (!stopped) {
        if (opts.json) {
          stdout.write(renderWatchEvent({ event: "sceneTypes", error: message }));
        } else {
          writeError(message);
        }
      }
    }
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (scheduled) {
      clearTimeout(scheduled);
      scheduled = null;
    }
    if (syncScheduled) {
      clearTimeout(syncScheduled);
      syncScheduled = null;
    }
    if (resolveScheduled) {
      clearTimeout(resolveScheduled);
      resolveScheduled = null;
    }
    if (sceneScheduled) {
      clearTimeout(sceneScheduled);
      sceneScheduled = null;
    }
    if (compileScheduled) {
      clearTimeout(compileScheduled);
      compileScheduled = null;
    }
    if (stopDiscovery) {
      stopDiscovery();
      stopDiscovery = null;
    }
    watcher.close();
    for (const { watcher: linkWatcher } of linkWatchers.values()) linkWatcher.close();
    linkWatchers.clear();
    componentWatcher?.close();
    // Order matters: the abort is what unparks a stream waiting on the socket,
    // and `return()` is the ordinary close for one that is mid-chunk.
    editorAbort.abort();
    attachment?.abort();
    const reader = consoleReader;
    consoleReader = null;
    void reader?.return?.(undefined);
    if (opts.json) {
      stdout.write(renderWatchEvent({ event: "stop" }));
    }
    rebuildBusy = false;
    syncBusy = false;
    resolveBusy = false;
    sceneBusy = false;
    reloadBusy = false;
    attachBusy = false;
    compileBusy = false;
    compilePending = false;
    versionChecks.clear();
    notifyIdle();
    resolveDone(0);
  }

  function waitForIdle(): Promise<void> {
    if (
      !rebuildBusy &&
      !syncBusy &&
      !resolveBusy &&
      !sceneBusy &&
      !reloadBusy &&
      !attachBusy &&
      !compileBusy &&
      compileScheduled === null &&
      versionChecks.size === 0
    ) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      idleResolvers.push(resolve);
    });
  }

  scheduleAttach();

  // Rebuilds alone would leave an editor opened between saves invisible. An
  // attachment pauses the probe: a live console reports its own end, and
  // `drainConsole` clearing the state is what resumes it -- including the end
  // of a replaced editor's console, which leaves its replacement attached with
  // no console of its own. An attachment whose console failed to open has no
  // end to report, so it keeps retrying, with a doubling gap that caps a
  // persistently closed console's request budget.
  function discoveryTick(): void {
    if (attachBusy || reloadBusy || rebuildBusy || consoleRunning) return;
    if (attachedBaseUrl !== null) {
      const client = opts.editorClient ?? defaultEditorClient;
      if (client.openConsole === undefined) return;
      if (consoleFailures > 0) {
        consoleRetryTicks -= 1;
        if (consoleRetryTicks > 0) return;
      }
    }
    scheduleAttach();
  }
  const startDiscovery =
    opts.editorDiscoveryTicker ??
    ((tick: () => void) => {
      const timer = setInterval(tick, opts.editorDiscoveryMs ?? EDITOR_DISCOVERY_INTERVAL_MS);
      return () => clearInterval(timer);
    });
  stopDiscovery = startDiscovery(discoveryTick);

  return { stop, done, waitForIdle };
}
