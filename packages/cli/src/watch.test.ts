import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Writable } from "node:stream";
import { runBuild } from "./build";
import { GENERATED_BANNER } from "./build-output";
import { readCliVersion } from "./cli-version";
import { CURRENT_STABLE_DEFOLD_VERSION } from "./defold-version";
import { dispatch } from "./dispatch";
import {
  type CommandResult,
  type CompileAnswer,
  EDITOR_API_TITLE,
  EDITOR_PORT_FILE,
  type EditorTransport,
  type ReloadOutcome,
} from "./editor-attach";
import type {
  EditorReloadCommand as PublicEditorReloadCommand,
  RunWatchOptions as PublicRunWatchOptions,
  WatchEditorClient as PublicWatchEditorClient,
} from "./index";
import { surfaceDirName } from "./materialize";
import {
  runSceneTypes,
  SCENE_ADDRESSES_DECLARATION,
  scriptWorldsForBuild,
} from "./scene-types-command";
import { canLinkFiles, linkDir, linkFile, unlinkDir } from "./symlink.test-support";
import {
  createWatchEditorClient,
  type EditorReloadCommand,
  type EditorVersionNotice,
  type RunWatchOptions,
  runWatch,
  type WatchEditorClient,
  type WatchEvent,
  type Watcher,
  type WatcherFactory,
} from "./watch";

// The materialized surface directory carries the generating toolchain version;
// these tests defend other behavior, so they derive the name from production
// rather than restating it.
function surfaceDir(surfaceId: string): string {
  return surfaceDirName(surfaceId, readCliVersion());
}

function captureStreams() {
  const outChunks: Buffer[] = [];
  const errChunks: Buffer[] = [];
  const stdout = new Writable({
    write(chunk, _enc, cb) {
      outChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      cb();
    },
  });
  const stderr = new Writable({
    write(chunk, _enc, cb) {
      errChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      cb();
    },
  });
  return {
    stdout,
    stderr,
    out: () => Buffer.concat(outChunks).toString("utf8"),
    err: () => Buffer.concat(errChunks).toString("utf8"),
  };
}

interface OpenedWatcher {
  readonly root: string;
  readonly onEvent: (e: WatchEvent) => void;
  closed: boolean;
}

interface ControllableFactory {
  readonly factory: WatcherFactory;
  readonly opened: boolean;
  /** Whether the project-root watcher, the first one opened, is closed. */
  readonly closed: boolean;
  readonly observedRoot: string | null;
  /** Every watcher opened so far, in order. */
  readonly watchers: readonly OpenedWatcher[];
  /** Fires the project-root watcher. */
  trigger(kind: "change" | "rename", relPath: string): void;
  /** Fires the most recently opened watcher on `root` that is still open. */
  triggerAt(root: string, kind: "change" | "rename", relPath: string): void;
}

function makeFactory(): ControllableFactory {
  const watchers: OpenedWatcher[] = [];
  const factory: WatcherFactory = (root, cb): Watcher => {
    const opened: OpenedWatcher = { root, onEvent: cb, closed: false };
    watchers.push(opened);
    return {
      close() {
        opened.closed = true;
      },
    };
  };
  return {
    factory,
    watchers,
    get opened() {
      return watchers.length > 0;
    },
    get closed() {
      return watchers[0]?.closed ?? false;
    },
    get observedRoot() {
      return watchers[0]?.root ?? null;
    },
    trigger(kind, relPath) {
      const project = watchers[0];
      if (!project) throw new Error("watcher not opened");
      project.onEvent({ kind, path: relPath });
    },
    triggerAt(root, kind, relPath) {
      const target = watchers.findLast((w) => w.root === root && !w.closed);
      if (!target) throw new Error(`no open watcher on ${root}`);
      target.onEvent({ kind, path: relPath });
    },
  };
}

const DEFAULT_TSCONFIG = JSON.stringify(
  {
    compilerOptions: { target: "ES2022", module: "ESNext", strict: true },
    include: ["src/**/*.ts"],
  },
  null,
  2,
);

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-watch-"));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

function writeProjectFile(rel: string, contents: string): void {
  const abs = path.join(cwd, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, contents);
}

function countMatches(haystack: string, needle: RegExp): number {
  return haystack.match(needle)?.length ?? 0;
}

// Editor attach/detach is a status channel that now reports on every watch,
// including one with no editor. Strip it so an assertion aimed at build failures
// still fails on any real failure line.
const EDITOR_STATUS = /^defold-typescript watch: (attached to Defold editor|no Defold editor)/;

function failureOutput(stderrText: string): string {
  return stderrText
    .split("\n")
    .filter((line) => line !== "" && !EDITOR_STATUS.test(line))
    .join("\n");
}

function scriptSource(value: number): string {
  return `import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() { vmath.vector3(${value}, 0, 0); } });\n`;
}

describe("runWatch", () => {
  test("initial build runs once and writes Lua", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(readFileSync(path.join(cwd, "src/main.ts.script"), "utf8").length).toBeGreaterThan(0);
    expect(out()).toMatch(/wrote 1 files/);
    expect(factory.opened).toBe(true);

    handle.stop();
    const code = await handle.done;
    expect(code).toBe(0);
  });

  test("the startup build names the runtime files it deleted", async () => {
    const bundleRel = "lib/defold_typescript/lualib_bundle.lua";
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile(bundleRel, `return {}\n${GENERATED_BANNER}\n`);
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(existsSync(path.join(cwd, bundleRel))).toBe(false);
    expect(out()).toContain(
      `defold-typescript build: removed 1 unused runtime files: ${bundleRel}\n`,
    );

    handle.stop();
    await handle.done;
  });

  test("single FS event triggers exactly one rebuild", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(countMatches(out(), /wrote 1 files/g)).toBe(2);

    handle.stop();
    await handle.done;
  });

  test("generated .ts.script/.ts.script.map events trigger no rebuild and print no failure", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);

    factory.trigger("rename", "src/main.ts.script");
    factory.trigger("change", "src/main.ts.script");
    factory.trigger("rename", "src/main.ts.script.map");
    factory.trigger("change", "src/main.ts.script.map");
    await handle.waitForIdle();

    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);
    expect(failureOutput(err())).toBe("");
    expect(err()).not.toContain("unsupported extension");

    handle.stop();
    await handle.done;
  });

  test("startup warns about a sourceless orphan; an incremental edit adds no new orphan warning", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile("src/old.lua", `return 1\n${GENERATED_BANNER}\n`);
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(err()).toContain("src/old.lua");
    expect(countMatches(err(), /src\/old\.lua/g)).toBe(1);

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    // The incremental rebuild path runs no orphan scan, so the warning count is unchanged.
    expect(countMatches(err(), /src\/old\.lua/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("burst of events within debounce window coalesces to one rebuild", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 50,
    });
    await handle.waitForIdle();

    for (let i = 0; i < 5; i++) factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(countMatches(out(), /wrote \d+ files/g)).toBe(2);

    handle.stop();
    await handle.done;
  });

  test("build error mid-session is logged and watcher stays alive; recovers on next event", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", 'const x: number = "oops";\n');
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(err()).toContain("src/main.ts");
    const settled = await Promise.race([
      handle.done.then(() => "resolved" as const).catch(() => "rejected" as const),
      new Promise<"pending">((r) => setTimeout(() => r("pending"), 10)),
    ]);
    expect(settled).toBe("pending");

    writeProjectFile("src/main.ts", scriptSource(3));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(countMatches(out(), /wrote 1 files/g)).toBe(2);

    handle.stop();
    const code = await handle.done;
    expect(code).toBe(0);
  });

  test("a failed rebuild leads its located lines with an error headline", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", 'const x: number = "oops";\n');
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const lines = err().split("\n");
    const located = lines.findIndex((line) => /^ {2}src\/main\.ts:\d+:\d+: /.test(line));
    expect(located).toBeGreaterThan(0);
    expect(lines[located - 1]).toBe("defold-typescript watch: error: 1 file(s) failed:");

    handle.stop();
    await handle.done;
  });

  test("color wraps only the error word of a rebuild failure headline", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", 'const x: number = "oops";\n');
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, color: true, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(err()).toContain(
      "defold-typescript watch: \x1b[1;31merror\x1b[0m: 1 file(s) failed:\n  src/main.ts:",
    );

    handle.stop();
    await handle.done;
  });

  test("missing tsconfig.json at startup rejects and never opens a watcher", async () => {
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });

    let caught: Error | undefined;
    try {
      await handle.done;
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    expect(caught?.message).toContain("defold-typescript watch");
    expect(caught?.message).toContain("tsconfig.json");
    expect(factory.opened).toBe(false);
  });

  test("initial build compile error keeps the watcher open, reports each located error, and recovers", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/a.ts", 'const x: number = "oops";\n');
    writeProjectFile("src/b.ts", 'const y: number = "nope";\n');
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(factory.opened).toBe(true);
    expect(err()).toMatch(/ {2}src\/a\.ts:\d+:\d+: /);
    expect(err()).toMatch(/ {2}src\/b\.ts:\d+:\d+: /);
    expect(countMatches(err(), /^ {2}\S.*?:\d+:\d+: /gm)).toBe(2);

    const settled = await Promise.race([
      handle.done.then(() => "resolved" as const).catch(() => "rejected" as const),
      new Promise<"pending">((r) => setTimeout(() => r("pending"), 10)),
    ]);
    expect(settled).toBe("pending");

    writeProjectFile("src/a.ts", scriptSource(1));
    writeProjectFile("src/b.ts", scriptSource(2));
    factory.trigger("change", "src/a.ts");
    factory.trigger("change", "src/b.ts");
    await handle.waitForIdle();

    expect(out()).toMatch(/wrote \d+ files/);

    handle.stop();
    const code = await handle.done;
    expect(code).toBe(0);
  });

  test("non-json mode frames each build cycle with begin and end sentinel lines", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    const initial = out();
    const beginIdx = initial.indexOf("defold-typescript watch: build started");
    const wroteIdx = initial.indexOf("wrote 1 files");
    const endIdx = initial.indexOf("defold-typescript watch: build finished");
    expect(beginIdx).toBeGreaterThanOrEqual(0);
    expect(beginIdx).toBeLessThan(wroteIdx);
    expect(wroteIdx).toBeLessThan(endIdx);

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(countMatches(out(), /defold-typescript watch: build started/g)).toBe(2);
    expect(countMatches(out(), /defold-typescript watch: build finished/g)).toBe(2);

    handle.stop();
    await handle.done;
  });

  test("json mode emits the initial-build compile error as a structured build event with a per-diagnostic list", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/a.ts", 'const x: number = "oops";\n');
    writeProjectFile("src/b.ts", 'const y: number = "nope";\n');
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, json: true, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(factory.opened).toBe(true);
    const lines = out().trimEnd().split("\n");
    const build = JSON.parse(lines[lines.length - 1] as string) as Record<string, unknown>;
    expect(build.event).toBe("build");
    expect(build.ok).toBe(false);
    expect(Array.isArray(build.errors)).toBe(true);
    const errors = build.errors as Array<Record<string, unknown>>;
    expect(errors.length).toBe(2);
    expect(typeof errors[0]?.file).toBe("string");
    expect(typeof errors[0]?.message).toBe("string");
    expect(err()).toBe("");

    handle.stop();
    await handle.done;
  });

  test("a change event rewrites only the event-bearing file, not an un-triggered sibling", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    // A sibling appears on disk after the initial build but never fires an event.
    writeProjectFile("src/other.ts", "export const b = 2;\n");
    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(readFileSync(path.join(cwd, "src/main.ts.script"), "utf8")).toContain("2");
    expect(existsSync(path.join(cwd, "src/other.ts.script"))).toBe(false);

    handle.stop();
    await handle.done;
  });

  test("stop() closes the watcher and resolves done with 0", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    handle.stop();
    const code = await handle.done;

    expect(factory.closed).toBe(true);
    expect(code).toBe(0);
  });

  test("syncSurface runs once at startup before the first idle, even with no events", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    let syncCount = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      syncSurface: () => {
        syncCount++;
      },
    });
    await handle.waitForIdle();

    expect(syncCount).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("the component watcher is opened over cwd (not src/) and closed on stop()", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      syncSurface: () => {},
    });
    await handle.waitForIdle();

    expect(component.opened).toBe(true);
    expect(component.observedRoot).toBe(cwd);
    expect(main.observedRoot).toBe(cwd);

    handle.stop();
    await handle.done;
    expect(component.closed).toBe(true);
  });

  test("a component-file rename re-syncs the surface; a src change does not", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();
    let syncCount = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      syncSurface: () => {
        syncCount++;
      },
    });
    await handle.waitForIdle();
    expect(syncCount).toBe(1);

    component.trigger("rename", "main.gui_script");
    await handle.waitForIdle();
    expect(syncCount).toBe(2);

    writeProjectFile("src/main.ts", scriptSource(2));
    main.trigger("change", "src/main.ts");
    await handle.waitForIdle();
    expect(syncCount).toBe(2);

    handle.stop();
    await handle.done;
  });

  test("component watcher ignores .defold-types, build, and node_modules events", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();
    let syncCount = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      syncSurface: () => {
        syncCount++;
      },
    });
    await handle.waitForIdle();
    expect(syncCount).toBe(1);

    component.trigger("rename", `.defold-types/${surfaceDir("defold-1.12.4")}/index.d.ts`);
    component.trigger("rename", "build/default/copy.script");
    component.trigger("rename", "node_modules/dep/example.script");
    await handle.waitForIdle();
    expect(syncCount).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("backslash skip-segment component events do not re-sync; a backslash real component does", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();
    let syncCount = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      syncSurface: () => {
        syncCount++;
      },
    });
    await handle.waitForIdle();
    expect(syncCount).toBe(1);

    component.trigger("rename", "node_modules\\dep\\example.script");
    component.trigger("rename", "build\\default\\copy.script");
    component.trigger("rename", ".defold-types\\defold-1.12.4\\index.d.ts");
    await handle.waitForIdle();
    expect(syncCount).toBe(1);

    component.trigger("rename", "ui\\hud.gui_script");
    await handle.waitForIdle();
    expect(syncCount).toBe(2);

    handle.stop();
    await handle.done;
  });

  test("json mode emits a start line then a build NDJSON line at startup and no human line", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, json: true, watcherFactory: factory.factory });
    await handle.waitForIdle();

    const lines = out().trimEnd().split("\n");
    expect(lines.length).toBe(2);
    const start = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(start).toEqual({ command: "watch", event: "start", ok: true, written: [] });
    const build = JSON.parse(lines[1] as string) as Record<string, unknown>;
    expect(build.command).toBe("watch");
    expect(build.event).toBe("build");
    expect(build.ok).toBe(true);
    expect(out()).not.toMatch(/wrote \d+ files/);

    handle.stop();
    await handle.done;
  });

  test("json mode calls to stop() append a stop NDJSON line as the last line and resolve done with 0", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, json: true, watcherFactory: factory.factory });
    await handle.waitForIdle();

    handle.stop();
    const code = await handle.done;
    expect(code).toBe(0);

    const lines = out().trimEnd().split("\n");
    expect(lines.length).toBe(3);
    const stop = JSON.parse(lines[lines.length - 1] as string) as Record<string, unknown>;
    expect(stop).toEqual({ command: "watch", event: "stop", ok: true, written: [] });
  });

  test("without json, startup and stop() produce no extra lines beyond the human formatBuildLine output", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(out()).toMatch(/wrote 1 files/);
    const beforeStop = out();

    handle.stop();
    await handle.done;

    expect(out()).toBe(beforeStop);
    expect(out()).not.toContain('"event"');
  });

  test("json mode emits a rebuild event carrying changed and removed src keys", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile("src/gone.ts", "export const b = 2;\n");
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, json: true, watcherFactory: factory.factory });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    rmSync(path.join(cwd, "src/gone.ts"));
    factory.trigger("change", "src/main.ts");
    factory.trigger("rename", "src/gone.ts");
    await handle.waitForIdle();

    const lines = out().trimEnd().split("\n");
    const rebuild = JSON.parse(lines[lines.length - 1] as string) as Record<string, unknown>;
    expect(rebuild.event).toBe("rebuild");
    expect(rebuild.ok).toBe(true);
    expect(rebuild.changed).toContain("src/main.ts");
    expect(rebuild.removed).toContain("src/gone.ts");

    handle.stop();
    await handle.done;
  });

  test("json mode writes a failing rebuild as an ok:false line to stdout, nothing to stderr", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, json: true, watcherFactory: factory.factory });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", 'const x: number = "oops";\n');
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const lines = out().trimEnd().split("\n");
    const last = JSON.parse(lines[lines.length - 1] as string) as Record<string, unknown>;
    expect(last.event).toBe("rebuild");
    expect(last.ok).toBe(false);
    expect(typeof last.error).toBe("string");
    expect(err()).toBe("");

    handle.stop();
    await handle.done;
  });

  test("without json, startup and rebuild keep the human formatBuildLine output", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(countMatches(out(), /wrote 1 files/g)).toBe(2);
    expect(out()).not.toContain('"event"');

    handle.stop();
    await handle.done;
  });

  test("a non-src include layout watches cwd and writes the configured source's component", async () => {
    const tsconfig = JSON.stringify({ include: ["scripts/**/*.ts"] }, null, 2);
    writeProjectFile("tsconfig.json", tsconfig);
    writeProjectFile("scripts/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(factory.observedRoot).toBe(cwd);
    expect(readFileSync(path.join(cwd, "scripts/main.ts.script"), "utf8").length).toBeGreaterThan(
      0,
    );

    handle.stop();
    await handle.done;
  });

  test("a change under a non-src include rebuilds with the unprefixed project-relative key", async () => {
    const tsconfig = JSON.stringify({ include: ["scripts/**/*.ts"] }, null, 2);
    writeProjectFile("tsconfig.json", tsconfig);
    writeProjectFile("scripts/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, json: true, watcherFactory: factory.factory });
    await handle.waitForIdle();

    writeProjectFile("scripts/main.ts", scriptSource(2));
    factory.trigger("change", "scripts/main.ts");
    await handle.waitForIdle();

    const lines = out().trimEnd().split("\n");
    const rebuild = JSON.parse(lines[lines.length - 1] as string) as Record<string, unknown>;
    expect(rebuild.event).toBe("rebuild");
    expect(rebuild.changed).toContain("scripts/main.ts");
    expect(readFileSync(path.join(cwd, "scripts/main.ts.script"), "utf8")).toContain("2");

    handle.stop();
    await handle.done;
  });

  test("events outside the include patterns enqueue no rebuild", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();
    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);

    factory.trigger("change", "node_modules/foo/index.ts");
    factory.trigger("change", "test/main.test.ts");
    await handle.waitForIdle();

    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);

    handle.stop();
    await handle.done;
  });
});

describe("runWatch resolve surface", () => {
  test("a game.project change invokes resolveSurface exactly once after the debounce window", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    let resolveCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: () => {
        resolveCalls++;
      },
    });
    await handle.waitForIdle();
    expect(resolveCalls).toBe(0);

    factory.trigger("change", "game.project");
    await new Promise((r) => setTimeout(r, 20));
    expect(resolveCalls).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("two game.project events inside one debounce window coalesce to a single resolveSurface call", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    let resolveCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 30,
      resolveSurface: () => {
        resolveCalls++;
      },
    });
    await handle.waitForIdle();

    factory.trigger("change", "game.project");
    factory.trigger("change", "game.project");
    await new Promise((r) => setTimeout(r, 60));
    expect(resolveCalls).toBe(1);

    handle.stop();
    await handle.done;
  });

  // Defold's Fetch Libraries rewrites this manifest once the archives it lists
  // are in place, so it is the one event that says `resolve` has new input.
  test("a .internal/lib/dependencies.json change invokes resolveSurface once after the debounce window", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    let resolveCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: () => {
        resolveCalls++;
      },
    });
    await handle.waitForIdle();

    factory.trigger("change", ".internal/lib/dependencies.json");
    await new Promise((r) => setTimeout(r, 20));
    expect(resolveCalls).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("a fetched .internal/lib zip invokes neither resolveSurface nor a rebuild", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    let resolveCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: () => {
        resolveCalls++;
      },
    });
    await handle.waitForIdle();
    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);

    factory.trigger(
      "change",
      ".internal/lib/f7a4a6e51f23d741a5f233b044f3c47395025345-ImUxIg==.zip",
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(resolveCalls).toBe(0);
    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("a non-game.project, non-transpiler path invokes neither resolveSurface nor a rebuild", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    let resolveCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: () => {
        resolveCalls++;
      },
    });
    await handle.waitForIdle();
    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);

    factory.trigger("change", "README.md");
    await new Promise((r) => setTimeout(r, 20));
    expect(resolveCalls).toBe(0);
    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("a game.project event does not trigger a transpiler rebuild", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    let resolveCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: () => {
        resolveCalls++;
      },
    });
    await handle.waitForIdle();
    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);

    factory.trigger("change", "game.project");
    await new Promise((r) => setTimeout(r, 20));
    expect(resolveCalls).toBe(1);
    expect(countMatches(out(), /wrote 1 files/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("json mode writes one resolve NDJSON line after the re-resolve settles", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: () => {},
    });
    await handle.waitForIdle();

    const before = out();
    factory.trigger("change", "game.project");
    await new Promise((r) => setTimeout(r, 20));
    await handle.waitForIdle();

    const newLines = out()
      .slice(before.length)
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const resolved = newLines.filter((entry) => entry.event === "resolve");
    expect(resolved).toEqual([{ command: "watch", event: "resolve", ok: true, written: [] }]);

    handle.stop();
    await handle.done;
  });

  test("stop() before the debounce fires cancels the pending re-resolve", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    let resolveCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 50,
      resolveSurface: () => {
        resolveCalls++;
      },
    });
    await handle.waitForIdle();

    factory.trigger("change", "game.project");
    handle.stop();
    await handle.done;
    await new Promise((r) => setTimeout(r, 80));
    expect(resolveCalls).toBe(0);
  });

  test("waitForIdle() resolves only after an async resolveSurface settles", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    let release: (() => void) | undefined;
    const pending = new Promise<void>((r) => {
      release = r;
    });

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: () => pending,
    });
    await handle.waitForIdle();

    factory.trigger("change", "game.project");
    await new Promise((r) => setTimeout(r, 20));

    let settled = false;
    const idleProbe = handle.waitForIdle().then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);

    release?.();
    await idleProbe;
    expect(settled).toBe(true);

    handle.stop();
    await handle.done;
  });
});

const EDITOR_SCRIPT_SOURCE = [
  'import { defineEditorScript } from "@defold-typescript/types/editor-script";',
  "export default defineEditorScript({",
  '  get_commands: () => [{ label: "Say Hi", locations: ["Edit"], run: () => print("hi") }],',
  "});",
  "",
].join("\n");

function moduleSource(value: number): string {
  return `export const answer = ${value};\n`;
}

/**
 * A hand-driven console stream. `settled()` resolves once every pushed item has
 * been pulled *and* the consumer has parked again, which is what makes an
 * assertion on surfaced output deterministic without a sleep.
 */
interface FakeConsole {
  readonly items: AsyncIterable<string>;
  push(...items: string[]): void;
  end(): void;
  settled(): Promise<void>;
  /** Resolves once the consumer's loop has actually left the iterator. */
  closed(): Promise<void>;
  /**
   * Resolves once a consumer calls `return()` on an iterator taken from `items`.
   * `closed()` cannot stand in: production discards a stream it never began
   * draining, and a never-started generator's `finally` -- so `markFinished` --
   * never runs.
   */
  released(): Promise<void>;
  /** Whether the signal production handed this stream has been aborted. */
  isAborted(): boolean;
}

function makeConsole(seed: readonly string[] = [], signal?: AbortSignal): FakeConsole {
  const queue: string[] = [...seed];
  let wake: (() => void) | null = null;
  let onPark: (() => void) | null = null;
  let ended = false;
  let parked = false;
  let markFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    markFinished = resolve;
  });
  let markReleased!: () => void;
  const released = new Promise<void>((resolve) => {
    markReleased = resolve;
  });

  async function* iterate(): AsyncGenerator<string> {
    try {
      for (;;) {
        while (queue.length > 0) yield queue.shift() as string;
        if (ended) return;
        parked = true;
        const announce = onPark;
        onPark = null;
        announce?.();
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    } finally {
      markFinished();
    }
  }

  // Clearing `parked` here rather than after the await keeps `settled()` from
  // observing a stale park from before the push it is meant to wait on.
  const resume = (): void => {
    parked = false;
    const pending = wake;
    wake = null;
    pending?.();
  };

  // A real `/console/stream` ends only when its request is cancelled, so the
  // fake unparks on the signal alone: dropping the abort wiring leaves this
  // stream parked forever, exactly as it would in production.
  signal?.addEventListener("abort", () => {
    ended = true;
    resume();
  });

  // The iterator is wrapped rather than handed over bare so a `return()` is
  // observable even on a generator that was never started.
  function open(): AsyncIterator<string> {
    const inner = iterate();
    return {
      next: () => inner.next(),
      return(value) {
        markReleased();
        return inner.return(value as never);
      },
      throw: (reason) => inner.throw(reason),
    };
  }

  return {
    items: { [Symbol.asyncIterator]: open },
    push(...items) {
      queue.push(...items);
      resume();
    },
    end() {
      ended = true;
      resume();
    },
    settled() {
      if (ended) return finished;
      if (parked) return Promise.resolve();
      return new Promise<void>((resolve) => {
        onPark = resolve;
      });
    },
    closed: () => finished,
    released: () => released,
    isAborted: () => signal?.aborted === true,
  };
}

interface FakeEditor {
  readonly client: WatchEditorClient;
  readonly posts: EditorReloadCommand[];
  readonly consoles: FakeConsole[];
  resolveCount(): number;
  setBaseUrl(url: string | null): void;
  setOutcome(outcome: ReloadOutcome): void;
  setResult(result: CommandResult | null): void;
  /** Suspend every post opened from now until the returned release is called. */
  hold(): () => void;
  /** Suspend every resolve started from now until the returned release is called. */
  holdResolve(): () => void;
  /**
   * While false, `openConsole` resolves `null` and records no stream -- the
   * production state that leaves the next attach with no running console.
   */
  setConsoleOpen(open: boolean): void;
  /** Suspend every openConsole started from now until the returned release is called. */
  holdConsole(): () => void;
  /** The signal production passed to the most recent resolve, if any. */
  lastResolveSignal(): AbortSignal | undefined;
  /** The signal production passed to the most recent post, if any. */
  lastPostSignal(): AbortSignal | undefined;
  /** How many compiles production has asked for, held ones included. */
  compileCount(): number;
  setCompileAnswer(answer: CompileAnswer): void;
  /** Suspend every compile started from now until the returned release is called. */
  holdCompile(): () => void;
}

function makeEditor(baseUrl: string | null = "http://localhost:4242"): FakeEditor {
  const posts: EditorReloadCommand[] = [];
  const consoles: FakeConsole[] = [];
  const state = {
    resolves: 0,
    url: baseUrl,
    outcome: "accepted" as ReloadOutcome,
    result: null as CommandResult | null,
    resolveSignal: undefined as AbortSignal | undefined,
    postSignal: undefined as AbortSignal | undefined,
    consoleOpen: true,
    compiles: 0,
    compileAnswer: {
      outcome: "compiled",
      result: { success: true, issues: [] },
    } as CompileAnswer,
  };
  let gate: Promise<void> | null = null;
  let compileGate: Promise<void> | null = null;
  let resolveGate: Promise<void> | null = null;
  let consoleGate: Promise<void> | null = null;
  const client: WatchEditorClient = {
    async resolve(_cwd, signal) {
      state.resolves += 1;
      state.resolveSignal = signal;
      const open = resolveGate;
      if (open) await open;
      return state.url === null ? null : { baseUrl: state.url };
    },
    async postCommand(_cwd, name, signal) {
      posts.push(name);
      // Recorded before parking so a held post is observable from the test.
      state.postSignal = signal;
      const open = gate;
      if (open) await open;
      return { outcome: state.outcome, result: state.result };
    },
    async compile() {
      state.compiles += 1;
      const open = compileGate;
      if (open) await open;
      return state.compileAnswer;
    },
    async openConsole(_endpoint, signal) {
      if (!state.consoleOpen) return null;
      const stream = makeConsole([], signal);
      // Recorded before parking so a held open is observable from the test.
      consoles.push(stream);
      const open = consoleGate;
      if (open) await open;
      return stream.items;
    },
  };
  return {
    client,
    posts,
    consoles,
    resolveCount: () => state.resolves,
    setBaseUrl(url) {
      state.url = url;
    },
    setOutcome(outcome) {
      state.outcome = outcome;
    },
    setResult(result) {
      state.result = result;
    },
    hold() {
      let release!: () => void;
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        gate = null;
        release();
      };
    },
    holdResolve() {
      let release!: () => void;
      resolveGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        resolveGate = null;
        release();
      };
    },
    setConsoleOpen(open) {
      state.consoleOpen = open;
    },
    holdConsole() {
      let release!: () => void;
      consoleGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        consoleGate = null;
        release();
      };
    },
    lastResolveSignal: () => state.resolveSignal,
    lastPostSignal: () => state.postSignal,
    compileCount: () => state.compiles,
    setCompileAnswer(answer) {
      state.compileAnswer = answer;
    },
    holdCompile() {
      let release!: () => void;
      compileGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        compileGate = null;
        release();
      };
    },
  };
}

describe("runWatch hot reload", () => {
  test("a rebuild that emits files posts exactly one hot reload", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();
    const afterStartup = editor.posts.length;

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(editor.posts.length - afterStartup).toBe(1);
    expect(editor.posts[editor.posts.length - 1]).toBe("hot-reload");

    handle.stop();
    await handle.done;
  });

  test("a re-save with identical bytes rebuilds, lists nothing and posts no reload", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    const rebuildEvents = () =>
      out()
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((event) => event.event === "rebuild");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();
    const afterStartup = editor.posts.length;

    writeProjectFile("src/main.ts", scriptSource(1));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(rebuildEvents()).toHaveLength(1);
    expect(rebuildEvents()[0]?.changed).toEqual(["src/main.ts"]);
    expect(rebuildEvents()[0]?.written).toEqual([]);
    expect(editor.posts.length).toBe(afterStartup);

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(editor.posts.slice(afterStartup)).toEqual(["hot-reload"]);

    handle.stop();
    await handle.done;
  });

  test("a rebuild whose build fails posts no reload", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();
    const afterStartup = editor.posts.length;

    writeProjectFile("src/main.ts", 'const x: number = "oops";\n');
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(editor.posts.length).toBe(afterStartup);

    handle.stop();
    await handle.done;
  });

  test("a rebuild after a failed batch reloads what the failed batch wrote", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/a.ts", scriptSource(1));
    writeProjectFile("src/b.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    const rebuildEvents = () =>
      out()
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((event) => event.event === "rebuild");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();
    const afterStartup = editor.posts.length;

    writeProjectFile("src/a.ts", scriptSource(2));
    writeProjectFile("src/b.ts", 'const x: number = "oops";\n');
    factory.trigger("change", "src/a.ts");
    factory.trigger("change", "src/b.ts");
    await handle.waitForIdle();

    expect(editor.posts.slice(afterStartup)).toEqual([]);
    expect(readFileSync(path.join(cwd, "src/a.ts.script"), "utf8")).toContain("vector3(2");

    writeProjectFile("src/b.ts", scriptSource(1));
    factory.trigger("change", "src/b.ts");
    await handle.waitForIdle();

    expect(rebuildEvents().at(-1)?.written).toEqual([]);
    expect(editor.posts.slice(afterStartup)).toEqual(["hot-reload"]);

    writeProjectFile("src/b.ts", scriptSource(1));
    factory.trigger("change", "src/b.ts");
    await handle.waitForIdle();

    expect(editor.posts.slice(afterStartup)).toEqual(["hot-reload"]);

    handle.stop();
    await handle.done;
  });

  test("a rebuild that succeeds but writes no files posts no reload", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile("src/helper.ts", moduleSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();
    const afterStartup = editor.posts.length;

    rmSync(path.join(cwd, "src/helper.ts"));
    factory.trigger("rename", "src/helper.ts");
    await handle.waitForIdle();

    expect(failureOutput(err())).toBe("");
    expect(editor.posts.length).toBe(afterStartup);

    handle.stop();
    await handle.done;
  });

  test("without hotReload the editor is still read, but nothing is ever posted to it", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(editor.posts.length).toBe(0);
    expect(editor.resolveCount()).toBeGreaterThan(0);

    handle.stop();
    await handle.done;
  });

  test("an editor-script-only emit posts reload-extensions, a runtime emit posts hot-reload, a mixed emit posts both", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile("src/tools.ts", EDITOR_SCRIPT_SOURCE);
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    editor.posts.length = 0;
    writeProjectFile("src/tools.ts", EDITOR_SCRIPT_SOURCE.replace("Say Hi", "Say Hello"));
    factory.trigger("change", "src/tools.ts");
    await handle.waitForIdle();
    expect([...editor.posts]).toEqual(["reload-extensions"]);

    editor.posts.length = 0;
    writeProjectFile("src/main.ts", scriptSource(3));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();
    expect([...editor.posts]).toEqual(["hot-reload"]);

    editor.posts.length = 0;
    writeProjectFile("src/main.ts", scriptSource(4));
    writeProjectFile("src/tools.ts", EDITOR_SCRIPT_SOURCE.replace("Say Hi", "Say Howdy"));
    factory.trigger("change", "src/main.ts");
    factory.trigger("change", "src/tools.ts");
    await handle.waitForIdle();
    expect([...editor.posts].sort()).toEqual(["hot-reload", "reload-extensions"]);

    handle.stop();
    await handle.done;
  });

  test("a skipped reload outcome writes nothing to stdout or stderr", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    editor.setOutcome("skipped");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const beforeReload = out();
    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(editor.posts.length).toBeGreaterThan(0);
    expect(out().slice(beforeReload.length)).not.toMatch(/skipped|reload/i);
    // The attach transition is reported once; the 403 itself stays silent.
    expect(err()).not.toMatch(/skip|error|fail/i);

    handle.stop();
    await handle.done;
  });
});

async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("condition not reached in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("runWatch hot reload coalescing and diagnostics", () => {
  test("rebuilds landing during an in-flight reload collapse into exactly one trailing reload", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const release = editor.hold();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await until(() => editor.posts.length === 1);

    writeProjectFile("src/main.ts", scriptSource(3));
    factory.trigger("change", "src/main.ts");
    await until(() => countMatches(out(), /wrote 1 files/g) === 3);

    writeProjectFile("src/main.ts", scriptSource(4));
    factory.trigger("change", "src/main.ts");
    await until(() => countMatches(out(), /wrote 1 files/g) === 4);

    expect(editor.posts.length).toBe(1);

    release();
    await handle.waitForIdle();

    expect(editor.posts.length).toBe(2);

    handle.stop();
    await handle.done;
  });

  test("the attached-editor diagnostic naming the port is printed once, not once per rebuild", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor("http://localhost:4242");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    for (const value of [2, 3, 4]) {
      writeProjectFile("src/main.ts", scriptSource(value));
      factory.trigger("change", "src/main.ts");
      await handle.waitForIdle();
    }

    expect(err()).toContain("http://localhost:4242");
    expect(countMatches(err(), /http:\/\/localhost:4242/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("the no-editor notice is printed at most once across many rebuilds", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor(null);

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    for (const value of [2, 3, 4]) {
      writeProjectFile("src/main.ts", scriptSource(value));
      factory.trigger("change", "src/main.ts");
      await handle.waitForIdle();
    }

    expect(countMatches(err(), /no Defold editor/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("an editor that appears after the watch started attaches on the next rebuild", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor(null);

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();
    expect(editor.posts.length).toBe(0);
    expect(err()).not.toContain("http://localhost:7777");

    editor.setBaseUrl("http://localhost:7777");
    writeProjectFile("src/main.ts", scriptSource(3));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(editor.posts).toEqual(["hot-reload"]);
    expect(err()).toContain("http://localhost:7777");

    handle.stop();
    await handle.done;
  });

  test("json mode emits a reload event per outcome and keeps the attach diagnostics out of the stream", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const readReloadEvents = (): Array<Record<string, unknown>> =>
      out()
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((event) => event.event === "reload");

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(readReloadEvents()).toEqual([
      { command: "watch", event: "reload", ok: true, written: [] },
    ]);

    editor.setOutcome("skipped");
    writeProjectFile("src/main.ts", scriptSource(3));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();
    expect(readReloadEvents().length).toBe(1);

    editor.setBaseUrl(null);
    writeProjectFile("src/main.ts", scriptSource(4));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const events = readReloadEvents();
    expect(events.length).toBe(2);
    const unavailable = events[1] as Record<string, unknown>;
    expect(unavailable.ok).toBe(false);
    expect(typeof unavailable.error).toBe("string");

    expect(err()).toBe("");

    handle.stop();
    await handle.done;
  });
});

describe("runWatch hot reload failure reporting", () => {
  test("a rebuild whose post is refused reports the endpoint and claims no new attachment", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor("http://localhost:4242");
    editor.setOutcome("unavailable");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const beforeReload = err();
    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const afterReload = err().slice(beforeReload.length);
    expect(afterReload).toContain("http://localhost:4242");
    expect(afterReload).toMatch(/did not accept the reload/);
    expect(afterReload).not.toContain("attached to Defold editor");

    handle.stop();
    await handle.done;
  });

  test("a persistently refused reload writes its notice once, not once per rebuild", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    editor.setOutcome("unavailable");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    for (const value of [2, 3, 4]) {
      writeProjectFile("src/main.ts", scriptSource(value));
      factory.trigger("change", "src/main.ts");
      await handle.waitForIdle();
    }

    expect(countMatches(err(), /did not accept the reload/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("a reload accepted after a refusal re-announces the attachment", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor("http://localhost:4242");
    editor.setOutcome("unavailable");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const beforeRecovery = err();
    editor.setOutcome("accepted");
    writeProjectFile("src/main.ts", scriptSource(3));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(err().slice(beforeRecovery.length)).toContain(
      "attached to Defold editor at http://localhost:4242",
    );

    handle.stop();
    await handle.done;
  });

  test("a skipped reload is a success: one attach line and no refusal notice", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    editor.setOutcome("skipped");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    for (const value of [2, 3]) {
      writeProjectFile("src/main.ts", scriptSource(value));
      factory.trigger("change", "src/main.ts");
      await handle.waitForIdle();
    }

    expect(countMatches(err(), /attached to Defold editor/g)).toBe(1);
    expect(err()).not.toMatch(/did not accept the reload/);

    handle.stop();
    await handle.done;
  });

  test("json mode reports a refused post as a reload event and writes nothing to stderr", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    editor.setOutcome("unavailable");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const reloads = out()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((event) => event.event === "reload");
    expect(reloads.length).toBe(1);
    expect((reloads[0] as Record<string, unknown>).ok).toBe(false);
    expect(typeof (reloads[0] as Record<string, unknown>).error).toBe("string");
    expect(err()).toBe("");

    handle.stop();
    await handle.done;
  });

  test("a compile failure after a refused reload does not re-announce the attachment", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor("http://localhost:4242");
    editor.setOutcome("unavailable");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const beforeFailure = err();
    writeProjectFile("src/main.ts", 'const x: number = "oops";\n');
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(err().slice(beforeFailure.length)).not.toContain("attached to Defold editor");

    handle.stop();
    await handle.done;
  });

  test("a rebuild that writes nothing after a refused reload does not re-announce the attachment", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile("src/helper.ts", moduleSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor("http://localhost:4242");
    editor.setOutcome("unavailable");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const beforeEmptyEmit = err();
    rmSync(path.join(cwd, "src/helper.ts"));
    factory.trigger("rename", "src/helper.ts");
    await handle.waitForIdle();

    expect(err().slice(beforeEmptyEmit.length)).not.toContain("attached to Defold editor");

    handle.stop();
    await handle.done;
  });

  test("a post-less rebuild between two refusals does not repeat the refusal notice", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile("src/helper.ts", moduleSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor("http://localhost:4242");
    editor.setOutcome("unavailable");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    rmSync(path.join(cwd, "src/helper.ts"));
    factory.trigger("rename", "src/helper.ts");
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(3));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(countMatches(err(), /did not accept the reload/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("a reload accepted after a post-less rebuild still re-announces the attachment", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile("src/helper.ts", moduleSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor("http://localhost:4242");
    editor.setOutcome("unavailable");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    rmSync(path.join(cwd, "src/helper.ts"));
    factory.trigger("rename", "src/helper.ts");
    await handle.waitForIdle();

    const beforeRecovery = err();
    editor.setOutcome("accepted");
    writeProjectFile("src/main.ts", scriptSource(3));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(err().slice(beforeRecovery.length)).toContain(
      "attached to Defold editor at http://localhost:4242",
    );

    handle.stop();
    await handle.done;
  });

  test("an editor that quits and returns after a refusal is announced as a new session", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile("src/helper.ts", moduleSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor("http://localhost:4242");
    editor.setOutcome("unavailable");

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    editor.setBaseUrl(null);
    writeProjectFile("src/main.ts", scriptSource(3));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const beforeReturn = err();
    editor.setBaseUrl("http://localhost:4242");
    rmSync(path.join(cwd, "src/helper.ts"));
    factory.trigger("rename", "src/helper.ts");
    await handle.waitForIdle();

    expect(err().slice(beforeReturn.length)).toContain(
      "attached to Defold editor at http://localhost:4242",
    );

    handle.stop();
    await handle.done;
  });
});

function makeEditorTransport(historyLines: number, stream: FakeConsole): EditorTransport {
  const ok = (text: string): Promise<{ status: number; text(): Promise<string> }> =>
    Promise.resolve({ status: 200, text: () => Promise.resolve(text) });
  return (url) => {
    if (url.endsWith("/openapi.json"))
      return ok(JSON.stringify({ info: { title: EDITOR_API_TITLE } }));
    if (url.endsWith("/console/stream")) {
      return Promise.resolve({
        status: 200,
        text: () => Promise.resolve(""),
        body: stream.items,
      });
    }
    if (url.endsWith("/console")) {
      return ok(JSON.stringify({ lines: Array.from({ length: historyLines }, (_, i) => `${i}`) }));
    }
    return Promise.resolve({ status: 404, text: () => Promise.resolve("") });
  };
}

describe("runWatch console surfacing", () => {
  test("ERROR and WARNING console lines reach the terminal and ordinary frame logging does not", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const stream = editor.consoles[0] as FakeConsole;
    stream.push(
      "INFO:ENGINE: Defold Engine 1.9.8",
      "DEBUG:SCRIPT: player position updated",
      "ERROR:SCRIPT: main/main.script:5: attempt to index a nil value",
      "WARNING:SCRIPT: main/main.script:7: a deprecated call",
      "INFO:RESOURCE: main/main.luac successfully reloaded",
    );
    await stream.settled();

    expect(err()).toContain(
      "defold-typescript watch: editor: ERROR:SCRIPT: main/main.script:5: attempt to index a nil value",
    );
    expect(err()).toContain(
      "defold-typescript watch: editor: WARNING:SCRIPT: main/main.script:7: a deprecated call",
    );
    expect(err()).not.toContain("Defold Engine 1.9.8");
    expect(err()).not.toContain("player position updated");
    expect(err()).not.toContain("successfully reloaded");

    handle.stop();
    await handle.done;
  });

  test("a traceback following an error header is surfaced with it", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const stream = editor.consoles[0] as FakeConsole;
    stream.push(
      "ERROR:SCRIPT: main/main.script:5: attempt to call a nil value",
      "stack traceback:",
      "\tmain/main.script:5: in function <main/main.script:4>",
      "INFO:ENGINE: the next frame is not part of the error",
    );
    await stream.settled();

    expect(err()).toContain("stack traceback:");
    expect(err()).toContain("in function <main/main.script:4>");
    expect(err()).not.toContain("the next frame is not part of the error");

    handle.stop();
    await handle.done;
  });

  test("color tints only the leading level tag of a mapped line, never its traceback", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
      color: true,
    });
    await handle.waitForIdle();

    const lua = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8").split("\n");
    const chunkLine = lua.findIndex((text) => text.includes("vmath.vector3")) + 1;
    expect(chunkLine).toBeGreaterThan(0);

    const stream = editor.consoles[0] as FakeConsole;
    stream.push(
      `ERROR:SCRIPT: /src/main.ts.script:${chunkLine}: attempt to index a nil value`,
      "stack traceback:",
      "\tmain/main.script:5: in function <main/main.script:4>",
      "WARNING:SCRIPT: main/main.script:7: a deprecated call",
    );
    await stream.settled();

    const lines = err()
      .split("\n")
      .filter((line) => line.startsWith("defold-typescript watch: editor: "));
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(
      new RegExp(
        `^defold-typescript watch: editor: \\x1b\\[1;31mERROR\\x1b\\[0m:SCRIPT: src/main\\.ts:\\d+:\\d+ \\(/src/main\\.ts\\.script:${chunkLine}\\): attempt to index a nil value$`,
      ),
    );
    expect(lines[1]).toBe("defold-typescript watch: editor: stack traceback:");
    expect(lines[2]).toBe(
      "defold-typescript watch: editor: \tmain/main.script:5: in function <main/main.script:4>",
    );
    expect(lines[3]).toBe(
      "defold-typescript watch: editor: \x1b[1;33mWARNING\x1b[0m:SCRIPT: main/main.script:7: a deprecated call",
    );

    handle.stop();
    await handle.done;
  });

  test("without color a forwarded console line is written unchanged", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const stream = editor.consoles[0] as FakeConsole;
    stream.push("ERROR:SCRIPT: main/main.script:5: attempt to index a nil value");
    await stream.settled();

    expect(err()).toContain(
      "defold-typescript watch: editor: ERROR:SCRIPT: main/main.script:5: attempt to index a nil value\n",
    );
    expect(err()).not.toContain("\x1b[");

    handle.stop();
    await handle.done;
  });

  test("a drained error line names the authored TypeScript beside the generated chunk", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const lua = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8").split("\n");
    const chunkLine = lua.findIndex((text) => text.includes("vmath.vector3")) + 1;
    expect(chunkLine).toBeGreaterThan(0);

    const stream = editor.consoles[0] as FakeConsole;
    stream.push(
      `ERROR:SCRIPT: /src/main.ts.script:${chunkLine}: attempt to index a nil value`,
      "ERROR:SCRIPT: /main/main.script:12: an unmappable chunk",
    );
    await stream.settled();

    expect(err()).toContain(`(/src/main.ts.script:${chunkLine})`);
    expect(err()).toMatch(/src\/main\.ts:\d+:\d+/);
    expect(err()).toContain(
      "defold-typescript watch: editor: ERROR:SCRIPT: /main/main.script:12: an unmappable chunk\n",
    );

    handle.stop();
    await handle.done;
  });

  test("attaching to an editor whose console already holds errors replays none of them", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile(EDITOR_PORT_FILE, "4242\n");
    const history = [
      "ERROR:SCRIPT: main/old.script:1: an error from before this watch started",
      "INFO:ENGINE: an old info line",
    ];
    const stream = makeConsole(history.map((line) => `${line}\n`));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: createWatchEditorClient(makeEditorTransport(history.length, stream)),
    });
    await handle.waitForIdle();
    await stream.settled();

    expect(err()).not.toContain("an error from before this watch started");

    stream.push("ERROR:SCRIPT: main/main.script:9: a live error arrived after attach\n");
    await stream.settled();

    expect(err()).toContain("a live error arrived after attach");

    handle.stop();
    await handle.done;
  });

  test("the editor quitting mid-watch ends surfacing without failing the watch, and a later editor re-attaches", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const first = editor.consoles[0] as FakeConsole;
    first.end();
    await first.settled();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(editor.consoles.length).toBe(2);
    const second = editor.consoles[1] as FakeConsole;
    second.push("ERROR:SCRIPT: main/main.script:2: surfaced after re-attach");
    await second.settled();

    expect(err()).toContain("surfaced after re-attach");

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("json mode keeps surfaced editor errors out of the event stream", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const stream = editor.consoles[0] as FakeConsole;
    stream.push("ERROR:SCRIPT: main/main.script:5: runtime boom");
    await stream.settled();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();
    stream.push("ERROR:SCRIPT: main/main.script:6: runtime boom again");
    await stream.settled();

    for (const line of out().trimEnd().split("\n")) {
      expect(() => JSON.parse(line) as unknown).not.toThrow();
    }
    expect(out()).not.toContain("runtime boom");
    expect(err()).toContain("runtime boom");

    handle.stop();
    await handle.done;
  });
});

describe("runWatch editor discovery while unattached", () => {
  const DISCOVERY_MS = 5;

  function pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function startWatch(
    editor: FakeEditor,
    streams: ReturnType<typeof captureStreams>,
    json = false,
    extra: Partial<RunWatchOptions> = {},
  ) {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    return runWatch({
      cwd,
      stdout: streams.stdout,
      stderr: streams.stderr,
      json,
      watcherFactory: makeFactory().factory,
      editorClient: editor.client,
      editorDiscoveryMs: DISCOVERY_MS,
      ...extra,
    });
  }

  const LATE_NOTICE: EditorVersionNotice = {
    message: "late notice",
    editor: "1.13.0",
    target: "1.12.4",
    targetSource: "pin",
  };

  type EditorAttached = NonNullable<RunWatchOptions["editorAttached"]>;

  function recordVersionChecks(gate: Promise<void> | null = null) {
    const baseUrls: string[] = [];
    const reported: boolean[] = [];
    const editorAttached: EditorAttached = async (baseUrl, _signal, report) => {
      baseUrls.push(baseUrl);
      if (gate) await gate;
      reported.push(report(LATE_NOTICE));
    };
    return { baseUrls, reported, editorAttached };
  }

  interface GatedVersionCheck {
    readonly baseUrl: string;
    readonly signal: AbortSignal;
    readonly settled: Promise<void>;
    release(): void;
    reported(): boolean | undefined;
  }

  // Each call parks on its own gate and reports `late notice <n>`, so overlapping
  // checks can be settled in a chosen order and told apart on the stream.
  function gatedVersionChecks() {
    const calls: GatedVersionCheck[] = [];
    const editorAttached: EditorAttached = (baseUrl, signal, report) => {
      const n = calls.length + 1;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let reported: boolean | undefined;
      const settled = gate.then(() => {
        reported = report({ ...LATE_NOTICE, message: `late notice ${n}` });
      });
      calls.push({ baseUrl, signal, settled, release, reported: () => reported });
      return settled;
    };
    return { calls, editorAttached };
  }

  // Leaves call 1 pending against an attachment that has ended and call 2
  // pending against the re-attachment that replaced it.
  async function supersedeVersionCheck(
    editor: FakeEditor,
    streams: ReturnType<typeof captureStreams>,
    checks: ReturnType<typeof gatedVersionChecks>,
  ): Promise<[GatedVersionCheck, GatedVersionCheck]> {
    editor.setBaseUrl("http://localhost:7777");
    await until(() => editor.consoles.length === 1 && checks.calls.length === 1, 1000);
    const noticesBefore = countMatches(streams.err(), /no Defold editor detected/g);

    editor.setBaseUrl(null);
    (editor.consoles[0] as FakeConsole).end();
    await until(
      () => countMatches(streams.err(), /no Defold editor detected/g) > noticesBefore,
      1000,
    );

    editor.setBaseUrl("http://localhost:7777");
    await until(() => checks.calls.length === 2, 1000);
    return checks.calls as [GatedVersionCheck, GatedVersionCheck];
  }

  test("a version check superseded by a re-attach writes nothing", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const checks = gatedVersionChecks();
    const handle = startWatch(editor, streams, false, { editorAttached: checks.editorAttached });
    await handle.waitForIdle();

    const [first, second] = await supersedeVersionCheck(editor, streams, checks);
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);

    first.release();
    await first.settled;
    second.release();
    await second.settled;

    expect(first.reported()).toBe(false);
    expect(second.reported()).toBe(true);
    expect(countMatches(streams.err(), /late notice 2/g)).toBe(1);
    expect(streams.err()).not.toContain("late notice 1");

    handle.stop();
    await handle.done;
  });

  test("waitForIdle waits for every overlapping version check", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const checks = gatedVersionChecks();
    const handle = startWatch(editor, streams, false, { editorAttached: checks.editorAttached });
    await handle.waitForIdle();

    const [first, second] = await supersedeVersionCheck(editor, streams, checks);
    let idle = false;
    const idled = handle.waitForIdle().then(() => {
      idle = true;
    });

    first.release();
    await first.settled;
    await pause(5 * DISCOVERY_MS);
    expect(idle).toBe(false);

    second.release();
    await second.settled;
    await idled;

    handle.stop();
    await handle.done;
  });

  test("a console settling after its editor was replaced leaves the replacement attached", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const checks = gatedVersionChecks();
    const watcher = makeFactory();
    const handle = startWatch(editor, streams, false, {
      hotReload: true,
      watcherFactory: watcher.factory,
      editorAttached: checks.editorAttached,
    });
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    await until(() => editor.consoles.length === 1 && checks.calls.length === 1, 1000);

    editor.setBaseUrl("http://localhost:8888");
    writeProjectFile("src/main.ts", scriptSource(2));
    watcher.trigger("change", "src/main.ts");
    await until(() => editor.posts.length === 1 && checks.calls.length === 2, 1000);
    const [first, second] = checks.calls as [GatedVersionCheck, GatedVersionCheck];
    expect(second.baseUrl).toBe("http://localhost:8888");
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);

    (editor.consoles[0] as FakeConsole).end();
    await until(() => editor.consoles.length === 2, 1000);
    expect(second.signal.aborted).toBe(false);

    first.release();
    await first.settled;
    second.release();
    await second.settled;

    expect(second.reported()).toBe(true);
    expect(countMatches(streams.err(), /late notice 2/g)).toBe(1);
    expect(streams.err()).not.toContain("late notice 1");
    expect(
      countMatches(streams.err(), /attached to Defold editor at http:\/\/localhost:8888/g),
    ).toBe(1);
    expect(checks.calls.length).toBe(2);

    handle.stop();
    await handle.done;
  });

  test("a console opened by a reload detaches its editor when it ends", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const checks = gatedVersionChecks();
    const watcher = makeFactory();
    const handle = startWatch(editor, streams, false, {
      hotReload: true,
      watcherFactory: watcher.factory,
      editorAttached: checks.editorAttached,
      editorDiscoveryTicker: () => () => {},
    });
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    writeProjectFile("src/main.ts", scriptSource(2));
    watcher.trigger("change", "src/main.ts");
    await until(() => editor.posts.length === 1 && checks.calls.length === 1, 1000);
    const [first] = checks.calls as [GatedVersionCheck];
    expect(first.signal.aborted).toBe(false);

    (editor.consoles[0] as FakeConsole).end();
    await until(() => first.signal.aborted, 1000);

    first.release();
    await first.settled;
    handle.stop();
    await handle.done;
  });

  test("an attach transition runs the version check once and prints its notices", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const checks = recordVersionChecks();
    const watcher = makeFactory();
    const handle = startWatch(editor, streams, false, {
      editorAttached: checks.editorAttached,
      watcherFactory: watcher.factory,
    });
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    await until(
      () => streams.err().includes("defold-typescript watch: warning: late notice"),
      1000,
    );
    await handle.waitForIdle();

    // A rebuild re-runs discovery against the attached editor; that is not a
    // new attachment, so it must not ask the editor its version again.
    writeProjectFile("src/main.ts", scriptSource(2));
    watcher.trigger("change", "src/main.ts");
    await until(() => countMatches(streams.out(), /build finished/g) === 2, 1000);
    await handle.waitForIdle();
    await pause(10 * DISCOVERY_MS);

    expect(checks.baseUrls).toEqual(["http://localhost:7777"]);
    expect(countMatches(streams.err(), /late notice/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("a re-attach after the editor quits runs the version check again", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const checks = recordVersionChecks();
    const handle = startWatch(editor, streams, false, { editorAttached: checks.editorAttached });
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    await until(() => editor.consoles.length === 1 && checks.baseUrls.length === 1, 1000);
    const noticesBefore = countMatches(streams.err(), /no Defold editor detected/g);

    editor.setBaseUrl(null);
    (editor.consoles[0] as FakeConsole).end();
    await until(
      () => countMatches(streams.err(), /no Defold editor detected/g) > noticesBefore,
      1000,
    );

    editor.setBaseUrl("http://localhost:7777");
    await until(() => checks.baseUrls.length === 2, 1000);
    await handle.waitForIdle();

    expect(checks.baseUrls).toEqual(["http://localhost:7777", "http://localhost:7777"]);

    handle.stop();
    await handle.done;
  });

  test("--json writes one editorVersion event per notice and nothing on stderr", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const checks = recordVersionChecks();
    const handle = startWatch(editor, streams, true, { editorAttached: checks.editorAttached });
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    await until(() => streams.out().includes('"editorVersion"'), 1000);
    await handle.waitForIdle();
    handle.stop();
    await handle.done;

    const events = streams
      .out()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((event) => event.event === "editorVersion");
    expect(events).toEqual([
      {
        command: "watch",
        event: "editorVersion",
        ok: true,
        written: [],
        editor: "1.13.0",
        target: "1.12.4",
        targetSource: "pin",
      },
    ]);
    expect(streams.err()).not.toContain("late notice");
  });

  test("a version check settling after stop writes nothing", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const checks = recordVersionChecks(gate);
    const handle = startWatch(editor, streams, false, { editorAttached: checks.editorAttached });
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    await until(() => checks.baseUrls.length === 1, 1000);

    handle.stop();
    let idle = false;
    await handle.waitForIdle().then(() => {
      idle = true;
    });
    expect(idle).toBe(true);

    release();
    await handle.done;
    await pause(5 * DISCOVERY_MS);

    expect(checks.reported).toEqual([false]);
    expect(streams.err()).not.toContain("late notice");
    expect(streams.out()).not.toContain("late notice");
  });

  test("the version check stays busy until it settles", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const checks = recordVersionChecks(gate);
    const handle = startWatch(editor, streams, false, { editorAttached: checks.editorAttached });
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    await until(() => checks.baseUrls.length === 1, 1000);
    let idle = false;
    const idled = handle.waitForIdle().then(() => {
      idle = true;
    });
    await pause(5 * DISCOVERY_MS);
    expect(idle).toBe(false);

    release();
    await idled;
    expect(streams.err()).toContain("defold-typescript watch: warning: late notice");

    handle.stop();
    await handle.done;
  });

  test("an editor opened after the watch started attaches and surfaces errors without a file change", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const handle = startWatch(editor, streams);
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    await until(() => editor.consoles.length === 1, 1000);
    await until(() => streams.err().includes("attached to Defold editor"), 1000);

    const stream = editor.consoles[0] as FakeConsole;
    stream.push("ERROR:SCRIPT: main/main.script:2: surfaced late");
    await stream.settled();

    expect(
      countMatches(streams.err(), /attached to Defold editor at http:\/\/localhost:7777/g),
    ).toBe(1);
    expect(streams.err()).toContain("defold-typescript watch: editor: ERROR:SCRIPT:");
    expect(streams.err()).toContain("surfaced late");

    handle.stop();
    await handle.done;
  });

  test("an attached watch with a live console does not probe again", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const handle = startWatch(editor, streams);
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    await until(() => editor.consoles.length === 1, 1000);
    await handle.waitForIdle();

    const before = editor.resolveCount();
    await pause(10 * DISCOVERY_MS);
    expect(editor.resolveCount()).toBe(before);

    handle.stop();
    await handle.done;
  });

  async function attachWithClosedConsole(streams: ReturnType<typeof captureStreams>) {
    const editor = makeEditor(null);
    editor.setConsoleOpen(false);
    const handle = startWatch(editor, streams);
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    await until(
      () => streams.err().includes("attached to Defold editor at http://localhost:7777"),
      1000,
    );
    await handle.waitForIdle();
    expect(editor.consoles.length).toBe(0);
    return { editor, handle };
  }

  test("a console that failed to open is read once it opens, without a file save", async () => {
    const streams = captureStreams();
    const { editor, handle } = await attachWithClosedConsole(streams);

    editor.setConsoleOpen(true);
    await until(() => editor.consoles.length === 1, 1000);
    const stream = editor.consoles[0] as FakeConsole;
    stream.push("ERROR:SCRIPT: main/main.script:2: surfaced after retry");
    await stream.settled();

    expect(streams.err()).toContain("defold-typescript watch: editor: ERROR:SCRIPT:");
    expect(streams.err()).toContain("surfaced after retry");
    expect(
      countMatches(streams.err(), /attached to Defold editor at http:\/\/localhost:7777/g),
    ).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("an attached editor whose console never opened is reported when it quits", async () => {
    const streams = captureStreams();
    const { editor, handle } = await attachWithClosedConsole(streams);
    // The startup probe found no editor, so one notice precedes the attach.
    const noticesBefore = countMatches(streams.err(), /no Defold editor detected/g);

    editor.setBaseUrl(null);
    await until(
      () => countMatches(streams.err(), /no Defold editor detected/g) > noticesBefore,
      1000,
    );
    await pause(10 * DISCOVERY_MS);

    expect(countMatches(streams.err(), /no Defold editor detected/g)).toBe(noticesBefore + 1);

    handle.stop();
    await handle.done;
  });

  test("console retries wait 1, 2, 4, 8, 16, 30, 30 ticks while the console stays closed", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    editor.setConsoleOpen(false);
    let manualTick: () => void = () => {
      throw new Error("the discovery ticker was never started");
    };
    const handle = startWatch(editor, streams, false, {
      editorDiscoveryTicker: (tick) => {
        manualTick = tick;
        return () => {};
      },
    });
    await handle.waitForIdle();

    editor.setBaseUrl("http://localhost:7777");
    manualTick();
    await handle.waitForIdle();
    expect(streams.err()).toContain("attached to Defold editor at http://localhost:7777");
    expect(editor.consoles.length).toBe(0);

    const gaps: number[] = [];
    for (let retry = 0; retry < 7; retry += 1) {
      const before = editor.resolveCount();
      let ticks = 0;
      // Bounded so a missing or raised cap reds on the recorded gap, not a hang.
      while (editor.resolveCount() === before && ticks < 64) {
        manualTick();
        await handle.waitForIdle();
        ticks += 1;
      }
      gaps.push(ticks);
    }

    expect(gaps).toEqual([1, 2, 4, 8, 16, 30, 30]);
    expect(
      countMatches(streams.err(), /attached to Defold editor at http:\/\/localhost:7777/g),
    ).toBe(1);
    expect(editor.consoles.length).toBe(0);

    handle.stop();
    await handle.done;
  });

  test("an editor that quits is reported without a rebuild, and one that returns is attached again", async () => {
    const streams = captureStreams();
    const editor = makeEditor("http://localhost:7777");
    const handle = startWatch(editor, streams);
    await handle.waitForIdle();
    await until(() => editor.consoles.length === 1, 1000);

    editor.setBaseUrl(null);
    (editor.consoles[0] as FakeConsole).end();
    await until(() => streams.err().includes("no Defold editor detected"), 1000);

    editor.setBaseUrl("http://localhost:7777");
    await until(() => editor.consoles.length === 2, 1000);
    await until(() => countMatches(streams.err(), /attached to Defold editor/g) === 2, 1000);

    expect(countMatches(streams.err(), /no Defold editor detected/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("a console stream that drops while the editor stays reachable does not re-announce it", async () => {
    const streams = captureStreams();
    const editor = makeEditor("http://localhost:7777");
    const checks = recordVersionChecks();
    const handle = startWatch(editor, streams, false, { editorAttached: checks.editorAttached });
    await handle.waitForIdle();
    await until(() => editor.consoles.length === 1, 1000);

    (editor.consoles[0] as FakeConsole).end();
    await until(() => editor.consoles.length === 2, 1000);
    await handle.waitForIdle();

    expect(countMatches(streams.err(), /attached to Defold editor/g)).toBe(1);
    expect(streams.err()).not.toContain("no Defold editor detected");
    expect(checks.baseUrls).toEqual(["http://localhost:7777"]);

    handle.stop();
    await handle.done;
  });

  test("a console stream that drops while the editor moves to another port announces the new one", async () => {
    const streams = captureStreams();
    const editor = makeEditor("http://localhost:7777");
    const checks = recordVersionChecks();
    const handle = startWatch(editor, streams, false, { editorAttached: checks.editorAttached });
    await handle.waitForIdle();
    await until(() => editor.consoles.length === 1, 1000);

    editor.setBaseUrl("http://localhost:8888");
    (editor.consoles[0] as FakeConsole).end();
    await until(() => editor.consoles.length === 2, 1000);
    await handle.waitForIdle();

    expect(
      countMatches(streams.err(), /attached to Defold editor at http:\/\/localhost:7777/g),
    ).toBe(1);
    expect(
      countMatches(streams.err(), /attached to Defold editor at http:\/\/localhost:8888/g),
    ).toBe(1);
    expect(checks.baseUrls).toEqual(["http://localhost:7777", "http://localhost:8888"]);

    handle.stop();
    await handle.done;
  });

  test("repeated discovery with no editor prints the no-editor notice once", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const handle = startWatch(editor, streams);
    await handle.waitForIdle();

    const startupResolves = editor.resolveCount();
    await until(() => editor.resolveCount() >= startupResolves + 10, 1000);

    expect(countMatches(streams.err(), /no Defold editor detected/g)).toBe(1);

    handle.stop();
    await handle.done;
  });

  test("json mode: discovery attaching a late editor adds no event to stdout", async () => {
    const readEvents = (text: string): unknown[] =>
      text
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown);

    // Both compared sessions then find every output current, so their startup
    // events agree.
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    runBuild({ cwd });

    const absentStreams = captureStreams();
    const absent = makeEditor(null);
    const absentHandle = startWatch(absent, absentStreams, true);
    await absentHandle.waitForIdle();
    const absentStartup = absent.resolveCount();
    await until(() => absent.resolveCount() >= absentStartup + 10, 1000);
    absentHandle.stop();
    await absentHandle.done;

    const lateStreams = captureStreams();
    const late = makeEditor(null);
    const lateHandle = startWatch(late, lateStreams, true);
    await lateHandle.waitForIdle();
    late.setBaseUrl("http://localhost:7777");
    await until(() => late.consoles.length === 1, 1000);
    await pause(10 * DISCOVERY_MS);
    lateHandle.stop();
    await lateHandle.done;

    expect(readEvents(lateStreams.out())).toEqual(readEvents(absentStreams.out()));
    expect(lateStreams.err()).toBe("");
  });

  test("a stopped watch probes nothing and writes nothing", async () => {
    const streams = captureStreams();
    const editor = makeEditor(null);
    const handle = startWatch(editor, streams);
    await handle.waitForIdle();
    const startupResolves = editor.resolveCount();
    await until(() => editor.resolveCount() > startupResolves, 1000);

    handle.stop();
    await handle.done;
    await handle.waitForIdle();
    const resolves = editor.resolveCount();
    const out = streams.out();
    const err = streams.err();

    await pause(10 * DISCOVERY_MS);

    expect(editor.resolveCount()).toBe(resolves);
    expect(streams.out()).toBe(out);
    expect(streams.err()).toBe(err);
  });
});

describe("runWatch stop lifecycle", () => {
  test("stopping a watch releases an idle console stream instead of parking on it", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const stream = editor.consoles[0] as FakeConsole;
    await stream.settled();

    handle.stop();
    expect(await handle.done).toBe(0);

    await stream.closed();
    expect(stream.isAborted()).toBe(true);
  });

  test("stopping while discovery is in flight announces no attachment and opens no stream", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    const release = editor.holdResolve();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });

    handle.stop();
    release();
    expect(await handle.done).toBe(0);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(editor.resolveCount()).toBe(1);
    expect(err()).not.toContain("attached to Defold editor");
    expect(editor.consoles.length).toBe(0);
  });

  test("a console line already queued when the stop lands is never written", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    const stream = editor.consoles[0] as FakeConsole;
    await stream.settled();

    // Queued and then stopped in the same synchronous turn: the drain wakes with
    // a real line to write and `stopped` already true, which is the race the
    // post-stop guard exists for.
    stream.push("ERROR:SCRIPT: main/main.script:1: raced the stop");
    handle.stop();
    expect(await handle.done).toBe(0);
    await stream.closed();

    expect(err()).not.toContain("raced the stop");
  });

  test("stopping twice resolves once and emits a single stop event", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    handle.stop();
    expect(await handle.done).toBe(0);
    handle.stop();
    expect(await handle.done).toBe(0);

    const stops = out()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as { event?: string })
      .filter((event) => event.event === "stop");
    expect(stops.length).toBe(1);
  });

  test("a watch stopped while a reload's console open is in flight posts nothing afterwards", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    // Startup leaves no console running, so the reload's own attach is the one
    // that opens a stream -- and the one the stop has to cancel.
    editor.setConsoleOpen(false);

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    editor.posts.length = 0;
    editor.setConsoleOpen(true);
    const releaseConsole = editor.holdConsole();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await until(() => editor.consoles.length === 1);

    const beforeStop = err().length;
    handle.stop();
    expect(await handle.done).toBe(0);

    releaseConsole();
    const stream = editor.consoles[0] as FakeConsole;
    await stream.released();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(editor.posts.length).toBe(0);
    const afterStop = err().slice(beforeStop);
    expect(afterStop).not.toContain("attached to Defold editor");
    expect(afterStop).not.toContain("did not accept the reload");
  });

  test("json mode reports no reload after the stop event when the stop cancels a reload", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    editor.setConsoleOpen(false);

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    editor.setConsoleOpen(true);
    const releaseConsole = editor.holdConsole();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await until(() => editor.consoles.length === 1);

    handle.stop();
    expect(await handle.done).toBe(0);

    releaseConsole();
    await (editor.consoles[0] as FakeConsole).released();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const events = out()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as { event?: string; error?: string });
    const stopAt = events.findIndex((event) => event.event === "stop");
    expect(stopAt).toBeGreaterThanOrEqual(0);
    expect(events.slice(stopAt + 1)).toEqual([]);
    // A cancelled reload is not a refused one, so neither arm reports.
    expect(events.filter((event) => event.event === "reload")).toEqual([]);
  });

  test("a stop landing between a mixed emit's two commands posts only the first", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile("src/tools.ts", EDITOR_SCRIPT_SOURCE);
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    editor.posts.length = 0;
    // The refusal wording is the discriminating one here: `noteAttached` is
    // latched from startup, so only a failing outcome makes a post-stop note
    // visible on stderr.
    editor.setOutcome("unavailable");
    const releasePost = editor.hold();

    writeProjectFile("src/main.ts", scriptSource(2));
    writeProjectFile("src/tools.ts", EDITOR_SCRIPT_SOURCE.replace("Say Hi", "Say Hello"));
    factory.trigger("change", "src/main.ts");
    factory.trigger("change", "src/tools.ts");
    await until(() => editor.posts.length === 1);

    const beforeStop = err().length;
    handle.stop();
    expect(await handle.done).toBe(0);

    releasePost();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(editor.posts.length).toBe(1);
    expect(err().slice(beforeStop)).not.toContain("did not accept the reload");
  });

  test("stopping a watch aborts the reload post it left in flight", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    editor.posts.length = 0;
    const releasePost = editor.hold();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await until(() => editor.posts.length === 1);

    expect(editor.lastPostSignal()?.aborted).toBe(false);

    handle.stop();
    expect(await handle.done).toBe(0);

    // The fake resolves its gate on release either way, so only the recorded
    // signal proves the watch's own controller reached the call.
    expect(editor.lastPostSignal()?.aborted).toBe(true);
    releasePost();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });

  test("json mode reports no reload when the stop cancels a post already in flight", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    editor.posts.length = 0;
    // An aborted post maps to `unavailable`, so the refusal arm is the one that
    // would report if the post-stop guard let it through.
    editor.setOutcome("unavailable");
    const releasePost = editor.hold();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await until(() => editor.posts.length === 1);

    handle.stop();
    expect(await handle.done).toBe(0);

    releasePost();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const events = out()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as { event?: string });
    const stopAt = events.findIndex((event) => event.event === "stop");
    expect(stopAt).toBeGreaterThanOrEqual(0);
    expect(events.slice(stopAt + 1)).toEqual([]);
  });

  test("a resolve that settles after the stop writes no resolve event", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    let started = false;
    let release!: () => void;
    const settled = new Promise<void>((resolve) => {
      release = resolve;
    });

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: async () => {
        started = true;
        await settled;
      },
    });
    await handle.waitForIdle();

    factory.trigger("change", "game.project");
    await until(() => started);

    handle.stop();
    expect(await handle.done).toBe(0);

    release();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const events = out()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as { event?: string });
    const stopAt = events.findIndex((event) => event.event === "stop");
    expect(stopAt).toBeGreaterThanOrEqual(0);
    expect(events.slice(stopAt + 1)).toEqual([]);
  });

  test("a resolve that rejects after the stop writes no error event", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    let started = false;
    let fail!: (err: Error) => void;
    const settled = new Promise<void>((_resolve, reject) => {
      fail = reject;
    });

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: async () => {
        started = true;
        await settled;
      },
    });
    await handle.waitForIdle();

    factory.trigger("change", "game.project");
    await until(() => started);

    handle.stop();
    expect(await handle.done).toBe(0);

    fail(new Error("surface resolution collapsed after the stop"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const events = out()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as { event?: string });
    const stopAt = events.findIndex((event) => event.event === "stop");
    expect(stopAt).toBeGreaterThanOrEqual(0);
    expect(events.slice(stopAt + 1)).toEqual([]);
  });

  test("a resolve that rejects after the stop writes nothing to stderr", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    let started = false;
    let fail!: (err: Error) => void;
    const settled = new Promise<void>((_resolve, reject) => {
      fail = reject;
    });

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      debounceMs: 5,
      resolveSurface: async () => {
        started = true;
        await settled;
      },
    });
    await handle.waitForIdle();

    factory.trigger("change", "game.project");
    await until(() => started);

    const beforeStop = err().length;
    handle.stop();
    expect(await handle.done).toBe(0);

    fail(new Error("surface resolution collapsed after the stop"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(err().slice(beforeStop)).not.toContain("surface resolution collapsed");
  });
});

describe("runWatch hot reload editor result", () => {
  const ISSUE = {
    message: "attempt to call a nil value (global 'undefined_fn')",
    severity: "error",
    resource: "/main/main.script",
    range: { start: { line: 11, character: 4 }, end: { line: 11, character: 16 } },
  };

  const readReloadEvents = (out: string): Array<Record<string, unknown>> =>
    out
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((event) => event.event === "reload");

  test("a successful result emits a clean reload event and keeps the editor attached", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    editor.setResult({ success: true, issues: [] });

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    for (const value of [2, 3]) {
      writeProjectFile("src/main.ts", scriptSource(value));
      factory.trigger("change", "src/main.ts");
      await handle.waitForIdle();
    }

    expect(editor.posts).toEqual(["hot-reload", "hot-reload"]);
    expect(readReloadEvents(out())).toEqual([
      { command: "watch", event: "reload", ok: true, written: [] },
      { command: "watch", event: "reload", ok: true, written: [] },
    ]);
    expect(err()).toBe("");

    handle.stop();
    await handle.done;
  });

  test("json mode carries a failed result's issues on the reload event", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    editor.setResult({ success: false, issues: [ISSUE] });

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    const [event] = readReloadEvents(out());
    expect(event?.ok).toBe(false);
    expect(event?.error).toBe("the Defold editor rejected the reload");
    expect(event?.editorIssues).toEqual([ISSUE]);
    expect(err()).toBe("");

    handle.stop();
    await handle.done;
  });

  test("a failed result prints its issues and does not detach the editor", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();
    editor.setResult({ success: false, issues: [ISSUE] });

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(err()).toContain(
      "defold-typescript watch: editor: /main/main.script:12: error: attempt to call a nil value (global 'undefined_fn')\n",
    );
    expect(err()).toContain("the Defold editor rejected the reload");
    expect(err()).not.toMatch(/did not accept the reload/);
    expect(err()).not.toMatch(/no Defold editor detected/);

    handle.stop();
    await handle.done;
  });
});

describe("runWatch editor compile", () => {
  const ROOT_TSCONFIG = JSON.stringify(
    {
      compilerOptions: { target: "ES2022", module: "ESNext", strict: true },
      include: ["main/**/*.ts", "lib/**/*.ts"],
    },
    null,
    2,
  );
  const CLEARED = "defold-typescript watch: the Defold editor compiles the project cleanly again";

  function scaffoldResourceProject(): void {
    writeProjectFile("tsconfig.json", ROOT_TSCONFIG);
    writeProjectFile("main/hero.ts", scriptSource(1));
    writeProjectFile("lib/util.ts", moduleSource(1));
    writeProjectFile("lib/other.lua", "return {}\n");
    writeProjectFile("main/main.collection", 'name: "main"\n');
  }

  function startCompileWatch(editor: FakeEditor, extra: Partial<RunWatchOptions> = {}) {
    const streams = captureStreams();
    const factory = makeFactory();
    const handle = runWatch({
      cwd,
      stdout: streams.stdout,
      stderr: streams.stderr,
      watcherFactory: factory.factory,
      editorClient: editor.client,
      editorCompile: true,
      ...extra,
    });
    return { ...streams, factory, handle };
  }

  /** Fires `rel` and waits until every compile it asked for has answered. */
  async function fire(
    watch: ReturnType<typeof startCompileWatch>,
    rel: string,
    kind: "change" | "rename" = "change",
  ): Promise<void> {
    watch.factory.trigger(kind, rel);
    await watch.handle.waitForIdle();
  }

  test("a resource change compiles once, and not at all without the flag", async () => {
    scaffoldResourceProject();
    for (const editorCompile of [true, false]) {
      const editor = makeEditor();
      const watch = startCompileWatch(editor, { editorCompile });
      await watch.handle.waitForIdle();
      const base = editor.compileCount();

      await fire(watch, "main/main.collection");

      expect(editor.compileCount() - base).toBe(editorCompile ? 1 : 0);
      watch.handle.stop();
      await watch.handle.done;
    }
  });

  test("own outputs and tool paths compile nothing, an authored .lua compiles once", async () => {
    scaffoldResourceProject();
    writeProjectFile(".defignore", "/assets/raw\n");
    const editor = makeEditor();
    const watch = startCompileWatch(editor);
    await watch.handle.waitForIdle();
    const base = editor.compileCount();

    for (const rel of [
      "main/hero.ts.script",
      "main/hero.ts.script.map",
      "lib/util.lua",
      "build/default/x",
      ".internal/editor.port",
      ".git/index",
      "node_modules/pkg/index.lua",
      "assets/node_modules/pkg/index.lua",
      ".defold-types/sample.lua",
      "assets/raw/a.png",
    ]) {
      await fire(watch, rel);
    }
    expect(editor.compileCount() - base).toBe(0);

    await fire(watch, "lib/other.lua");
    expect(editor.compileCount() - base).toBe(1);

    watch.handle.stop();
    await watch.handle.done;
  });

  test(".defignore edits change which paths compile", async () => {
    scaffoldResourceProject();
    const editor = makeEditor();
    const watch = startCompileWatch(editor);
    await watch.handle.waitForIdle();
    const base = editor.compileCount();

    writeProjectFile(".defignore", "/node_modules\n/assets/raw\n");
    await fire(watch, ".defignore");
    await fire(watch, "assets/raw/a.png");
    expect(editor.compileCount() - base).toBe(0);

    writeProjectFile(".defignore", "/node_modules\n");
    await fire(watch, ".defignore");
    await fire(watch, "assets/raw/a.png");
    expect(editor.compileCount() - base).toBe(1);

    watch.handle.stop();
    await watch.handle.done;
  });

  test("changes landing during a compile collapse into one follow-up", async () => {
    scaffoldResourceProject();
    const editor = makeEditor();
    const watch = startCompileWatch(editor, { debounceMs: 5 });
    await watch.handle.waitForIdle();
    const base = editor.compileCount();

    const release = editor.holdCompile();
    watch.factory.trigger("change", "main/main.collection");
    await until(() => editor.compileCount() - base === 1);

    for (const rel of [
      "main/a.png",
      "main/b.atlas",
      "main/c.go",
      "lib/other.lua",
      "game.project",
    ]) {
      watch.factory.trigger("change", rel);
    }
    writeProjectFile("main/hero.ts", scriptSource(2));
    watch.factory.trigger("change", "main/hero.ts");
    await until(() => countMatches(watch.out(), /wrote \d+ files/g) === 2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(editor.compileCount() - base).toBe(1);

    release();
    await watch.handle.waitForIdle();
    expect(editor.compileCount() - base).toBe(2);

    watch.handle.stop();
    await watch.handle.done;
  });

  test("a rebuild that fails to transpile compiles nothing, the next good one compiles once", async () => {
    scaffoldResourceProject();
    const editor = makeEditor();
    const watch = startCompileWatch(editor);
    await watch.handle.waitForIdle();
    const base = editor.compileCount();

    writeProjectFile("main/hero.ts", 'const x: number = "oops";\n');
    await fire(watch, "main/hero.ts");
    expect(editor.compileCount() - base).toBe(0);

    writeProjectFile("main/hero.ts", scriptSource(3));
    await fire(watch, "main/hero.ts");
    expect(editor.compileCount() - base).toBe(1);

    watch.handle.stop();
    await watch.handle.done;
  });

  test("a failed initial build announces the editor without compiling", async () => {
    scaffoldResourceProject();
    writeProjectFile("main/hero.ts", 'const x: number = "oops";\n');
    const editor = makeEditor();
    const watch = startCompileWatch(editor, { editorDiscoveryTicker: () => () => {} });
    await watch.handle.waitForIdle();
    expect(watch.err()).toContain("attached to Defold editor at http://localhost:4242");
    expect(watch.err()).toContain("file(s) failed:");
    expect(editor.compileCount()).toBe(0);

    writeProjectFile("main/hero.ts", scriptSource(2));
    await fire(watch, "main/hero.ts");
    expect(editor.compileCount()).toBe(1);

    watch.handle.stop();
    await watch.handle.done;
  });

  test("a successful initial build compiles once when the editor is announced", async () => {
    scaffoldResourceProject();
    const editor = makeEditor();
    const watch = startCompileWatch(editor, { editorDiscoveryTicker: () => () => {} });
    await watch.handle.waitForIdle();
    expect(watch.err()).toContain("attached to Defold editor at http://localhost:4242");
    expect(editor.compileCount()).toBe(1);

    watch.handle.stop();
    await watch.handle.done;
  });

  function manualTicker(): {
    tick: () => void;
    ticker: NonNullable<RunWatchOptions["editorDiscoveryTicker"]>;
  } {
    let tick: () => void = () => {
      throw new Error("the discovery ticker was never started");
    };
    return {
      tick: () => tick(),
      ticker: (next) => {
        tick = next;
        return () => {};
      },
    };
  }

  test("an editor found after valid output compiles once on arrival", async () => {
    scaffoldResourceProject();
    const editor = makeEditor(null);
    const discovery = manualTicker();
    const watch = startCompileWatch(editor, { editorDiscoveryTicker: discovery.ticker });
    await watch.handle.waitForIdle();
    expect(editor.compileCount()).toBe(0);

    editor.setBaseUrl("http://localhost:7777");
    discovery.tick();
    await watch.handle.waitForIdle();
    expect(watch.err()).toContain("attached to Defold editor at http://localhost:7777");
    expect(editor.compileCount()).toBe(1);

    watch.handle.stop();
    await watch.handle.done;
  });

  test("an editor found after a repaired initial build compiles once on arrival", async () => {
    scaffoldResourceProject();
    writeProjectFile("main/hero.ts", 'const x: number = "oops";\n');
    const editor = makeEditor(null);
    const discovery = manualTicker();
    const watch = startCompileWatch(editor, { editorDiscoveryTicker: discovery.ticker });
    await watch.handle.waitForIdle();

    writeProjectFile("main/hero.ts", scriptSource(2));
    await fire(watch, "main/hero.ts");
    const base = editor.compileCount();

    editor.setBaseUrl("http://localhost:7777");
    discovery.tick();
    await watch.handle.waitForIdle();
    expect(watch.err()).toContain("attached to Defold editor at http://localhost:7777");
    expect(editor.compileCount() - base).toBe(1);

    watch.handle.stop();
    await watch.handle.done;
  });

  test("an editor first announced right after a failed rebuild compiles only after the fix", async () => {
    scaffoldResourceProject();
    const editor = makeEditor(null);
    const watch = startCompileWatch(editor, { editorDiscoveryTicker: () => () => {} });
    await watch.handle.waitForIdle();
    expect(editor.compileCount()).toBe(0);

    writeProjectFile("main/hero.ts", 'const x: number = "oops";\n');
    editor.setBaseUrl("http://localhost:4242");
    await fire(watch, "main/hero.ts");
    expect(watch.err()).toContain("attached to Defold editor at http://localhost:4242");
    expect(editor.compileCount()).toBe(0);

    writeProjectFile("main/hero.ts", scriptSource(2));
    await fire(watch, "main/hero.ts");
    expect(editor.compileCount()).toBe(1);

    watch.handle.stop();
    await watch.handle.done;
  });

  test("a hot reload's verdict stands in for the compile; a skipped reload compiles after it", async () => {
    scaffoldResourceProject();
    const editor = makeEditor();
    editor.setResult({ success: true, issues: [] });
    const watch = startCompileWatch(editor, { hotReload: true });
    await watch.handle.waitForIdle();
    const base = editor.compileCount();

    writeProjectFile("main/hero.ts", scriptSource(2));
    await fire(watch, "main/hero.ts");
    expect(editor.posts).toContain("hot-reload");
    expect(editor.compileCount() - base).toBe(0);

    editor.setOutcome("skipped");
    editor.setResult(null);
    const posts = editor.posts.length;
    writeProjectFile("main/hero.ts", scriptSource(3));
    await fire(watch, "main/hero.ts");
    expect(editor.posts.length - posts).toBe(1);
    expect(editor.compileCount() - base).toBe(1);

    watch.handle.stop();
    await watch.handle.done;
  });

  test("notices print once per state and the verdict never ends the watch", async () => {
    scaffoldResourceProject();
    const editor = makeEditor(null);
    editor.setCompileAnswer({ outcome: "unavailable", result: null });
    const watch = startCompileWatch(editor);
    await watch.handle.waitForIdle();

    for (let i = 0; i < 3; i++) await fire(watch, "main/main.collection");
    expect(editor.compileCount()).toBe(3);
    expect(
      countMatches(
        watch.err(),
        /defold-typescript watch: editor compile skipped: no Defold editor is attached\n/g,
      ),
    ).toBe(1);

    editor.setCompileAnswer({
      outcome: "compiled",
      result: {
        success: false,
        issues: [{ message: "Build failed", severity: "error", resource: "/main/main.collection" }],
      },
    });
    await fire(watch, "main/main.collection");
    expect(watch.err()).toContain(
      "defold-typescript watch: editor: /main/main.collection: error: Build failed\n",
    );
    expect(watch.err()).toContain("the Defold editor failed to compile the project with 1 issue");
    expect(watch.err()).not.toContain(CLEARED);

    editor.setCompileAnswer({ outcome: "compiled", result: { success: true, issues: [] } });
    await fire(watch, "main/main.collection");
    await fire(watch, "main/main.collection");
    expect(countMatches(watch.err(), new RegExp(`${CLEARED}\n`, "g"))).toBe(1);

    let settled = false;
    void watch.handle.done.then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    watch.handle.stop();
    expect(await watch.handle.done).toBe(0);
  });

  test("--json carries the same editorCompile object build --editor-compile --json returns", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    runBuild({ cwd });
    const lua = readFileSync(path.join(cwd, "src/main.ts.script"), "utf8").split("\n");
    const line = lua.findIndex((text) => text.includes("vmath.vector3"));
    expect(line).toBeGreaterThan(-1);
    const editor = makeEditor();
    editor.setCompileAnswer({
      outcome: "compiled",
      result: {
        success: false,
        issues: [
          {
            message: "attempt to call a nil value",
            severity: "error",
            resource: "/src/main.ts.script",
            range: { start: { line, character: 4 }, end: { line, character: 17 } },
          },
        ],
      },
    });
    const internals = {
      editorClient: editor.client,
      detectEditorVersion: () => null,
      runningEditorVersion: async () => null,
    };

    const built = captureStreams();
    await dispatch(["build", cwd, "--editor-compile", "--json"], built, internals);
    const buildPayload = JSON.parse(built.out()) as { editorCompile: unknown; error: string };

    const watched = captureStreams();
    const factory = makeFactory();
    let started: ((h: { stop(): void; waitForIdle(): Promise<void> }) => void) | null = null;
    const ready = new Promise<{ stop(): void; waitForIdle(): Promise<void> }>((resolve) => {
      started = resolve;
    });
    const result = dispatch(["watch", cwd, "--editor-compile", "--json"], watched, {
      ...internals,
      watcherFactory: factory.factory,
      onWatchStart: (h) => started?.(h),
    });
    const handle = await Promise.race([
      ready,
      Promise.resolve(result).then((code) => {
        throw new Error(`watch exited with ${code} before it started: ${watched.err()}`);
      }),
    ]);
    await handle.waitForIdle();
    handle.stop();
    expect(await result).toBe(0);

    const events = watched
      .out()
      .trimEnd()
      .split("\n")
      .map((text) => JSON.parse(text) as Record<string, unknown>)
      .filter((event) => event.event === "editorCompile");
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]?.ok).toBe(false);
    expect(events[0]?.error).toBe(buildPayload.error);
    expect(events[0]?.editorCompile).toEqual(buildPayload.editorCompile);
  });
});

describe("runWatch console support is optional", () => {
  test("a client declaring only resolve and postCommand drives a hot-reloading watch", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    const posts: PublicEditorReloadCommand[] = [];

    // Declared against the exported type rather than inferred structurally, so
    // re-tightening `openConsole` back to required reds the type-check.
    const client: PublicWatchEditorClient = {
      resolve: () => Promise.resolve({ baseUrl: "http://localhost:4242" }),
      postCommand: (_cwd, name) => {
        posts.push(name);
        return Promise.resolve({ outcome: "accepted" as const, result: null });
      },
    };
    const opts: PublicRunWatchOptions = {
      cwd,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: client,
    };

    const handle = runWatch(opts);
    await handle.waitForIdle();

    writeProjectFile("src/main.ts", scriptSource(2));
    factory.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(posts).toEqual(["hot-reload"]);
    expect(err()).toContain("attached to Defold editor at http://localhost:4242");
    expect(err()).not.toContain("defold-typescript watch: editor: ");

    handle.stop();
    expect(await handle.done).toBe(0);
  });
});

describe("runWatch scene-address regeneration", () => {
  const PLAYER_ONLY = 'instances {\n  id: "player"\n  prototype: "/game/player.go"\n}\n';
  const PLAYER_AND_ENEMY = `${PLAYER_ONLY}instances {\n  id: "enemy"\n  prototype: "/game/enemy.go"\n}\n`;

  function writeScenes(collection: string): void {
    writeProjectFile(
      "game.project",
      "[bootstrap]\nmain_collection = /game/player.collectionc\n\n[project]\n",
    );
    writeProjectFile("game/player.collection", collection);
    writeProjectFile(
      "game/player.go",
      'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n',
    );
  }

  function scaffold(collection = PLAYER_ONLY): void {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeScenes(collection);
  }

  function declarationPath(): string {
    return path.join(cwd, SCENE_ADDRESSES_DECLARATION);
  }

  // The closure `dispatch` builds, reduced to the part these tests own: the
  // generator itself, run against the same project the watcher observes.
  function realSceneSurface(): () => void {
    return () => {
      runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION });
    };
  }

  test("a .collection save regenerates the declaration, and waitForIdle covers the regeneration", async () => {
    scaffold();
    const { stdout, stderr } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      sceneTypesSurface: realSceneSurface(),
    });
    await handle.waitForIdle();
    expect(readFileSync(declarationPath(), "utf8")).not.toContain('"/enemy"');

    writeScenes(PLAYER_AND_ENEMY);
    writeProjectFile(
      "game/enemy.go",
      'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n',
    );
    component.trigger("change", "game/player.collection");
    await handle.waitForIdle();

    // Read straight after idle, with no settling delay: a regeneration outside
    // `waitForIdle`'s membership would leave this assertion racing the timer.
    expect(readFileSync(declarationPath(), "utf8")).toContain('"/enemy"');

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("a deleted .go regenerates too, because the trigger reads the event path", async () => {
    scaffold(PLAYER_AND_ENEMY);
    writeProjectFile(
      "game/enemy.go",
      'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n',
    );
    const { stdout, stderr } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      sceneTypesSurface: realSceneSurface(),
    });
    await handle.waitForIdle();
    expect(readFileSync(declarationPath(), "utf8")).toContain('"/enemy"');

    rmSync(path.join(cwd, "game/enemy.go"), { force: true });
    writeScenes(PLAYER_ONLY);
    expect(existsSync(path.join(cwd, "game/enemy.go"))).toBe(false);
    component.trigger("rename", "game/enemy.go");
    await handle.waitForIdle();

    expect(readFileSync(declarationPath(), "utf8")).not.toContain('"/enemy"');

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("a .ts source save does not regenerate the declaration", async () => {
    scaffold();
    const { stdout, stderr } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      sceneTypesSurface: realSceneSurface(),
    });
    await handle.waitForIdle();
    const before = statSync(declarationPath()).mtimeMs;

    // A scene edit is on disk but only the source event fires, so a regeneration
    // here can only come from the filter having been widened past scenes.
    writeScenes(PLAYER_AND_ENEMY);
    writeProjectFile("src/main.ts", scriptSource(2));
    main.trigger("change", "src/main.ts");
    await handle.waitForIdle();

    expect(statSync(declarationPath()).mtimeMs).toBe(before);

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("a scene save whose content changes nothing leaves the declaration untouched", async () => {
    scaffold();
    const { stdout, stderr } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      sceneTypesSurface: realSceneSurface(),
    });
    await handle.waitForIdle();
    const before = statSync(declarationPath()).mtimeMs;

    component.trigger("change", "game/player.collection");
    await handle.waitForIdle();

    expect(statSync(declarationPath()).mtimeMs).toBe(before);

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("json mode emits one sceneTypes event per scene save", async () => {
    scaffold();
    const { stdout, stderr, out } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      sceneTypesSurface: realSceneSurface(),
    });
    await handle.waitForIdle();
    const atStartup = countMatches(out(), /"event":"sceneTypes"/g);

    writeScenes(PLAYER_AND_ENEMY);
    component.trigger("change", "game/player.collection");
    await handle.waitForIdle();

    expect(countMatches(out(), /"event":"sceneTypes"/g)).toBe(atStartup + 1);
    for (const line of out().trimEnd().split("\n")) {
      expect(() => JSON.parse(line) as unknown).not.toThrow();
    }

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("a throwing regeneration reports the error under --json and the watcher stays alive", async () => {
    scaffold();
    const { stdout, stderr, out } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();
    let failNext = false;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      sceneTypesSurface: () => {
        if (failNext) throw new Error("scene read failed");
        runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION });
      },
    });
    await handle.waitForIdle();

    failNext = true;
    component.trigger("change", "game/player.collection");
    await handle.waitForIdle();

    const failure = out()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.event === "sceneTypes" && entry.ok === false);
    expect(failure).toEqual({
      command: "watch",
      event: "sceneTypes",
      ok: false,
      error: "scene read failed",
    });

    // Still serving: a source rebuild after the failed regeneration still emits.
    writeProjectFile("src/main.ts", scriptSource(2));
    main.trigger("change", "src/main.ts");
    await handle.waitForIdle();
    expect(countMatches(out(), /"event":"rebuild"/g)).toBe(1);

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("stop() during a pending scene debounce cancels it and emits no late event", async () => {
    scaffold();
    const { stdout, stderr, out } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      debounceMs: 50,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      sceneTypesSurface: realSceneSurface(),
    });
    await handle.waitForIdle();
    const atStartup = countMatches(out(), /"event":"sceneTypes"/g);

    writeScenes(PLAYER_AND_ENEMY);
    component.trigger("change", "game/player.collection");
    handle.stop();
    await handle.waitForIdle();
    expect(await handle.done).toBe(0);

    await new Promise((r) => setTimeout(r, 150));

    // An uncleared debounce timer regenerates after the watch is gone, which the
    // suppressed event alone would not reveal.
    expect(readFileSync(declarationPath(), "utf8")).not.toContain('"/enemy"');
    expect(countMatches(out(), /"event":"sceneTypes"/g)).toBe(atStartup);
  });

  describe("the Box2D backend each build checks against", () => {
    const FIXTURES = path.resolve(import.meta.dir, "..", "test", "fixtures", "app-manifest");
    const BACKEND_TSCONFIG = JSON.stringify(
      {
        compilerOptions: { target: "ES2022", module: "ESNext", strict: true },
        include: ["src/**/*.ts", SCENE_ADDRESSES_DECLARATION],
      },
      null,
      2,
    );
    // Type-checks only under v2: a v3 hit has no fixture, and a hit of an
    // unknown backend may be either.
    const READS_V2_FIXTURE = `import { defineScript } from "@defold-typescript/types";
export default defineScript({
  init() {
    const world = b2d.get_world();
    if (world === undefined) return;
    const [hits] = b2d.world.cast_ray(world, vmath.vector3(0, 0, 0), vmath.vector3(1, 0, 0));
    for (const hit of hits) print(hit.fixture);
  },
});
`;
    const OUTPUT = "src/main.ts.script";

    function scaffold(manifest?: string): void {
      writeProjectFile("tsconfig.json", BACKEND_TSCONFIG);
      writeProjectFile("src/main.ts", READS_V2_FIXTURE);
      const nativeExtension =
        manifest === undefined ? "" : `\n[native_extension]\napp_manifest = /physics.appmanifest\n`;
      writeProjectFile("game.project", `[project]\ntitle = watch\n${nativeExtension}`);
      if (manifest !== undefined) {
        copyFileSync(path.join(FIXTURES, manifest), path.join(cwd, "physics.appmanifest"));
      }
    }

    test("the startup build checks against the declaration generated before it", async () => {
      scaffold();
      expect(existsSync(path.join(cwd, ".defold-types"))).toBe(false);
      const { stdout, stderr, err } = captureStreams();
      const main = makeFactory();
      const component = makeFactory();

      const handle = runWatch({
        cwd,
        stdout,
        stderr,
        debounceMs: 5,
        watcherFactory: main.factory,
        componentWatcherFactory: component.factory,
        sceneTypesSurface: realSceneSurface(),
      });
      await handle.waitForIdle();

      expect(err()).not.toContain("failed");
      expect(existsSync(path.join(cwd, OUTPUT))).toBe(true);

      handle.stop();
      expect(await handle.done).toBe(0);
    });

    test("an app manifest save writes a script it lets type-check, though the script never changed", async () => {
      scaffold("editor-1.14.1-box2d-v3.appmanifest");
      const { stdout, stderr, err } = captureStreams();
      const main = makeFactory();
      const component = makeFactory();

      const handle = runWatch({
        cwd,
        stdout,
        stderr,
        debounceMs: 5,
        watcherFactory: main.factory,
        componentWatcherFactory: component.factory,
        sceneTypesSurface: realSceneSurface(),
      });
      await handle.waitForIdle();

      expect(err()).toContain("1 file(s) failed:\n  src/main.ts:");
      expect(existsSync(path.join(cwd, OUTPUT))).toBe(false);

      copyFileSync(
        path.join(FIXTURES, "template-1.14.1.appmanifest"),
        path.join(cwd, "physics.appmanifest"),
      );
      component.trigger("change", "physics.appmanifest");
      await handle.waitForIdle();
      main.trigger("change", SCENE_ADDRESSES_DECLARATION);
      await handle.waitForIdle();

      expect(existsSync(path.join(cwd, OUTPUT))).toBe(true);

      handle.stop();
      expect(await handle.done).toBe(0);
    });
  });
});

// `[bootstrap] main_collection` decides which world's addresses are bare, and
// the dependency surface a resolve materializes decides which libraries the
// walk can read at all — so the regeneration a `game.project` save needs is the
// one that runs *after* the resolve, not beside it.
describe("runWatch game.project scene regeneration", () => {
  const PLAYER_ONLY = 'instances {\n  id: "player"\n  prototype: "/game/player.go"\n}\n';

  function scaffold(): void {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile("src/main.ts", scriptSource(1));
    writeProjectFile(
      "game.project",
      "[bootstrap]\nmain_collection = /game/player.collectionc\n\n[project]\n",
    );
    writeProjectFile("game/player.collection", PLAYER_ONLY);
    writeProjectFile(
      "game/player.go",
      'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n',
    );
  }

  test("a game.project event runs the resolve first and the regeneration second", async () => {
    scaffold();
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    const order: string[] = [];

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: factory.factory,
      resolveSurface: async () => {
        order.push("resolve:start");
        await new Promise((r) => setTimeout(r, 10));
        order.push("resolve:end");
      },
      sceneTypesSurface: () => {
        order.push("scene");
      },
    });
    await handle.waitForIdle();
    order.length = 0;

    factory.trigger("change", "game.project");
    await handle.waitForIdle();

    expect(order).toEqual(["resolve:start", "resolve:end", "scene"]);

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("waitForIdle covers the pair, so it never settles between the halves", async () => {
    scaffold();
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    let releaseResolve: (() => void) | undefined;
    const resolvePending = new Promise<void>((r) => {
      releaseResolve = r;
    });
    let resolveStarted = false;
    let regenerations = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: factory.factory,
      resolveSurface: () => {
        resolveStarted = true;
        return resolvePending;
      },
      sceneTypesSurface: () => {
        regenerations += 1;
      },
    });
    await handle.waitForIdle();
    const atStartup = regenerations;

    factory.trigger("change", "game.project");
    await new Promise((r) => setTimeout(r, 20));
    expect(resolveStarted).toBe(true);

    // What the regeneration count was when idle settled: a regeneration that
    // runs after the resolve but outside `waitForIdle` leaves it unchanged.
    let regeneratedAtIdle: number | undefined;
    const idleProbe = handle.waitForIdle().then(() => {
      regeneratedAtIdle = regenerations;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(regeneratedAtIdle).toBeUndefined();

    releaseResolve?.();
    await idleProbe;
    expect(regeneratedAtIdle).toBe(atStartup + 1);

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("with no resolveSurface the game.project event still regenerates and still emits resolve", async () => {
    scaffold();
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    let sceneCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      debounceMs: 5,
      watcherFactory: factory.factory,
      sceneTypesSurface: () => {
        sceneCalls++;
      },
    });
    await handle.waitForIdle();
    const atStartup = sceneCalls;
    const sceneEventsAtStartup = countMatches(out(), /"event":"sceneTypes"/g);

    factory.trigger("change", "game.project");
    await handle.waitForIdle();

    expect(sceneCalls).toBe(atStartup + 1);
    expect(countMatches(out(), /"event":"resolve"/g)).toBe(1);
    expect(countMatches(out(), /"event":"sceneTypes"/g)).toBe(sceneEventsAtStartup + 1);

    handle.stop();
    expect(await handle.done).toBe(0);
  });

  test("a game.project event on a stopped watch regenerates nothing and emits nothing", async () => {
    scaffold();
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();
    let sceneCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      json: true,
      debounceMs: 5,
      watcherFactory: factory.factory,
      resolveSurface: () => {},
      sceneTypesSurface: () => {
        sceneCalls++;
      },
    });
    await handle.waitForIdle();
    const atStartup = sceneCalls;
    const resolveAtStartup = countMatches(out(), /"event":"resolve"/g);
    const sceneAtStartup = countMatches(out(), /"event":"sceneTypes"/g);

    factory.trigger("change", "game.project");
    handle.stop();
    expect(await handle.done).toBe(0);
    await new Promise((r) => setTimeout(r, 40));

    expect(sceneCalls).toBe(atStartup);
    expect(countMatches(out(), /"event":"resolve"/g)).toBe(resolveAtStartup);
    expect(countMatches(out(), /"event":"sceneTypes"/g)).toBe(sceneAtStartup);
  });

  test("a rejecting resolveSurface still clears both flags, so waitForIdle never parks", async () => {
    scaffold();
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();
    let sceneCalls = 0;

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: factory.factory,
      resolveSurface: () => Promise.reject(new Error("resolve blew up")),
      sceneTypesSurface: () => {
        sceneCalls++;
      },
    });
    await handle.waitForIdle();
    const atStartup = sceneCalls;

    factory.trigger("change", "game.project");
    await handle.waitForIdle();

    expect(err()).toContain("resolve blew up");
    // The regeneration is not conditional on the resolve succeeding: the
    // bootstrap setting the save changed is readable either way.
    expect(sceneCalls).toBe(atStartup + 1);

    handle.stop();
    expect(await handle.done).toBe(0);
  });
});

describe("runWatch cross-world address reporting", () => {
  function writeLevel(socket: string): void {
    writeProjectFile(
      "game/level1.collection",
      `name: "${socket}"\n` +
        'instances {\n  id: "home"\n  prototype: "/game/home.go"\n}\n' +
        'instances {\n  id: "enemy"\n  prototype: "/game/enemy.go"\n}\n',
    );
  }

  // The script runs inside the proxy world it addresses, so the startup build is
  // clean and only the scene save below can make the literal foreign.
  function scaffold(): void {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile(
      "src/main.ts",
      'import { defineScript } from "@defold-typescript/types";\n' +
        'export default defineScript({ init() { go.get_position("mylevel:/enemy"); } });\n',
    );
    writeProjectFile(
      "game.project",
      "[bootstrap]\nmain_collection = /game/main.collectionc\n\n[project]\n",
    );
    writeProjectFile(
      "game/main.collection",
      'instances {\n  id: "loader"\n  prototype: "/game/loader.go"\n}\n',
    );
    writeProjectFile(
      "game/loader.go",
      'embedded_components {\n  id: "loader"\n  type: "collectionproxy"\n' +
        '  data: "collection: \\"/game/level1.collection\\"\\n"\n}\n',
    );
    writeLevel("mylevel");
    writeProjectFile(
      "game/home.go",
      'components {\n  id: "brain"\n  component: "/src/main.ts.script"\n}\n',
    );
    writeProjectFile("game/enemy.go", 'embedded_components {\n  id: "body"\n  type: "sprite"\n}\n');
  }

  test("a scene save refreshes the resolver, so the rescan reports the moved world", async () => {
    scaffold();
    const { stdout, stderr, err } = captureStreams();
    const main = makeFactory();
    const component = makeFactory();
    // The closure `dispatch` builds, reduced to the part this test owns: the
    // resolver is re-read after every regeneration, never snapshotted.
    let scriptWorlds = scriptWorldsForBuild(
      runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
      cwd,
    );

    const handle = runWatch({
      cwd,
      stdout,
      stderr,
      debounceMs: 5,
      watcherFactory: main.factory,
      componentWatcherFactory: component.factory,
      sceneTypesSurface: () => {
        scriptWorlds = scriptWorldsForBuild(
          runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
          cwd,
        );
      },
      scriptWorlds: () => scriptWorlds,
    });
    await handle.waitForIdle();
    expect(err()).not.toContain('the world "mylevel"');

    writeLevel("otherlevel");
    component.trigger("change", "game/level1.collection");
    await handle.waitForIdle();

    handle.stop();
    expect(await handle.done).toBe(0);

    expect(err()).toContain('the world "mylevel"');
    expect(err()).toContain("src/main.ts");
  });
});

describe("runWatch writes only inside the project", () => {
  test.skipIf(!canLinkFiles)(
    "an incremental build refuses a link that appeared at an output path",
    async () => {
      const outside = realpathSync(
        mkdtempSync(path.join(os.tmpdir(), "defold-typescript-outside-")),
      );
      try {
        writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
        writeProjectFile("src/main.ts", "export const main = 1;\n");
        const { stdout, stderr, err } = captureStreams();
        const factory = makeFactory();

        const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
        await handle.waitForIdle();
        expect(failureOutput(err())).toBe("");

        rmSync(path.join(cwd, "src/main.lua"));
        linkFile(path.join(outside, "new.txt"), path.join(cwd, "src/main.lua"));
        writeProjectFile("src/main.ts", "export const main = 2;\n");
        factory.trigger("change", "src/main.ts");
        await handle.waitForIdle();

        expect(failureOutput(err())).toContain("src/main.lua");
        expect(existsSync(path.join(outside, "new.txt"))).toBe(false);

        handle.stop();
        await handle.done;
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
    },
  );
});

describe("runWatch with symlinked source folders", () => {
  let tmp: string;
  let proj: string;
  let target: string;

  const MAIN_MODULE = 'import { save } from "./core/save";\nexport const saved = save();\n';

  function saveSource(value: number): string {
    return `export function save(): number {\n  return ${value};\n}\n`;
  }

  beforeEach(() => {
    tmp = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), "defold-typescript-watch-linked-")),
    );
    const repo = path.join(tmp, "repo");
    mkdirSync(path.join(repo, ".git"), { recursive: true });
    mkdirSync(path.join(repo, "factory-core", "src"), { recursive: true });
    writeFileSync(path.join(repo, "factory-core", "src", "save.ts"), saveSource(1));
    proj = path.join(repo, "game");
    mkdirSync(path.join(proj, "src"), { recursive: true });
    writeFileSync(
      path.join(proj, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir: "out" },
        include: ["src/**/*.ts"],
      }),
    );
    writeFileSync(path.join(proj, "src", "main.ts"), MAIN_MODULE);
    linkDir("../../factory-core/src", path.join(proj, "src", "core"));
    target = realpathSync.native(path.join(repo, "factory-core", "src"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  function openOn(factory: ControllableFactory, root: string): OpenedWatcher[] {
    return factory.watchers.filter((w) => w.root === root && !w.closed);
  }

  test("opens a watcher on each linked folder's real target, and stop closes it", async () => {
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd: proj, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(failureOutput(err())).toBe("");
    expect(factory.observedRoot).toBe(proj);
    expect(openOn(factory, target)).toHaveLength(1);

    handle.stop();
    await handle.done;
    expect(factory.watchers.every((w) => w.closed)).toBe(true);
  });

  test("an edit inside a linked folder rebuilds its output at the link path", async () => {
    const { stdout, stderr, out, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd: proj, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();
    const afterStartup = out().length;

    writeFileSync(path.join(target, "save.ts"), saveSource(2));
    factory.triggerAt(target, "change", "save.ts");
    await handle.waitForIdle();

    expect(failureOutput(err())).toBe("");
    expect(readFileSync(path.join(proj, "out", "core", "save.lua"), "utf8")).toContain("return 2");
    expect(out().slice(afterStartup)).toMatch(/wrote \d+ files: .*out\/core\/save\.lua/);

    handle.stop();
    await handle.done;
  });

  test("an edit inside a linked folder hot-reloads the editor", async () => {
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();
    const editor = makeEditor();

    const handle = runWatch({
      cwd: proj,
      stdout,
      stderr,
      watcherFactory: factory.factory,
      hotReload: true,
      editorClient: editor.client,
    });
    await handle.waitForIdle();
    const afterStartup = editor.posts.length;

    writeFileSync(path.join(target, "save.ts"), saveSource(2));
    factory.triggerAt(target, "change", "save.ts");
    await handle.waitForIdle();

    expect(editor.posts.slice(afterStartup)).toEqual(["hot-reload"]);

    handle.stop();
    await handle.done;
  });

  test("removing a link closes its target watcher, and adding it back opens a new one", async () => {
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd: proj, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();
    const first = openOn(factory, target);
    expect(first).toHaveLength(1);

    unlinkDir(path.join(proj, "src", "core"));
    factory.trigger("rename", "src/core");
    await handle.waitForIdle();

    expect(first[0]?.closed).toBe(true);
    expect(openOn(factory, target)).toHaveLength(0);

    linkDir("../../factory-core/src", path.join(proj, "src", "core"));
    factory.trigger("rename", "src/core");
    await handle.waitForIdle();

    const reopened = openOn(factory, target);
    expect(reopened).toHaveLength(1);
    expect(reopened[0]).not.toBe(first[0]);

    handle.stop();
    await handle.done;
  });

  test("a link added mid-watch that leads outside the repository is never watched, and the others still sync", async () => {
    const outside = path.join(tmp, "elsewhere");
    mkdirSync(outside);
    writeFileSync(path.join(outside, "extra.ts"), "export const extra = 1;\n");
    const { stdout, stderr } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd: proj, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    linkDir("../../../elsewhere", path.join(proj, "src", "ext"));
    factory.trigger("rename", "src/ext");
    await handle.waitForIdle();
    unlinkDir(path.join(proj, "src", "core"));
    factory.trigger("rename", "src/core");
    await handle.waitForIdle();

    expect(factory.watchers.map((w) => w.root)).not.toContain(realpathSync.native(outside));
    expect(openOn(factory, target)).toHaveLength(0);

    handle.stop();
    await handle.done;
  });

  test("an event inside a linked folder for a file the include pattern skips starts no rebuild", async () => {
    const { stdout, stderr, out } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd: proj, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();
    const afterStartup = out().length;

    writeFileSync(path.join(target, "notes.md"), "notes\n");
    factory.triggerAt(target, "change", "notes.md");
    await handle.waitForIdle();

    expect(out().slice(afterStartup)).toBe("");

    handle.stop();
    await handle.done;
  });

  test("an edit inside a folder two links reach rebuilds its output at every link path", async () => {
    writeFileSync(path.join(target, "one.ts"), "export const one = 1;\n");
    writeFileSync(path.join(target, "two.ts"), "export const two = 1;\n");
    linkDir("../../factory-core/src", path.join(proj, "src", "a"));
    linkDir("../../factory-core/src", path.join(proj, "src", "b"));
    writeFileSync(
      path.join(proj, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { target: "ES2022", module: "ESNext", strict: true, outDir: "out" },
        include: ["src/a/one.ts", "src/b/two.ts"],
      }),
    );
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd: proj, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();
    expect(openOn(factory, target)).toHaveLength(1);

    writeFileSync(path.join(target, "one.ts"), "export const one = 2;\n");
    writeFileSync(path.join(target, "two.ts"), "export const two = 2;\n");
    factory.triggerAt(target, "change", "one.ts");
    factory.triggerAt(target, "change", "two.ts");
    await handle.waitForIdle();

    // An exact include pattern roots its output at its own folder, so each
    // file lands directly under `out/` whichever link it came through.
    expect(failureOutput(err())).toBe("");
    expect(readFileSync(path.join(proj, "out", "one.lua"), "utf8")).toContain("one = 2");
    expect(readFileSync(path.join(proj, "out", "two.lua"), "utf8")).toContain("two = 2");

    handle.stop();
    await handle.done;
  });

  test("renaming the folder that holds a link moves its target watcher to the new link path", async () => {
    unlinkDir(path.join(proj, "src", "core"));
    writeFileSync(path.join(proj, "src", "main.ts"), "export const main = 1;\n");
    mkdirSync(path.join(proj, "src", "pack"));
    linkDir("../../../factory-core/src", path.join(proj, "src", "pack", "core"));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd: proj, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();
    const first = openOn(factory, target);
    expect(first).toHaveLength(1);

    // A real watcher reports both sides of a move inside the project but only
    // one side of a move across its edge, so each rename here delivers one side.
    renameSync(path.join(proj, "src", "pack"), path.join(proj, "src", "moved"));
    factory.trigger("rename", "src/pack");
    await handle.waitForIdle();

    expect(first[0]?.closed).toBe(true);
    const second = openOn(factory, target);
    expect(second).toHaveLength(1);

    writeFileSync(path.join(target, "save.ts"), saveSource(2));
    factory.triggerAt(target, "change", "save.ts");
    await handle.waitForIdle();

    expect(failureOutput(err())).toBe("");
    expect(readFileSync(path.join(proj, "out", "moved", "core", "save.lua"), "utf8")).toContain(
      "return 2",
    );

    renameSync(path.join(proj, "src", "moved"), path.join(proj, "src", "pack"));
    factory.trigger("rename", "src/pack");
    await handle.waitForIdle();

    expect(second[0]?.closed).toBe(true);
    expect(openOn(factory, target)).toHaveLength(1);

    handle.stop();
    await handle.done;
  });
});

describe("runWatch path aliases", () => {
  const ALIASED_TSCONFIG = JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        strict: true,
        paths: { "@lib/*": ["./src/lib/*"] },
      },
      include: ["src/**/*.ts"],
    },
    null,
    2,
  );

  function scriptReading(specifier: string, name: string, expression: string): string {
    return [
      'import { defineScript } from "@defold-typescript/types";',
      `import { ${name} } from "${specifier}";`,
      `export default defineScript({ init() { vmath.vector3(${expression}, 0, 0); } });`,
      "",
    ].join("\n");
  }

  test("an alias written into tsconfig.json applies on the next pass, with no restart", async () => {
    writeProjectFile("tsconfig.json", DEFAULT_TSCONFIG);
    writeProjectFile(
      "src/lib/math.ts",
      "export function double(n: number): number {\n  return n * 2;\n}\n",
    );
    writeProjectFile("src/main.ts", scriptReading("@lib/math", "double", "double(2)"));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    expect(failureOutput(err())).toContain("Cannot find module '@lib/math'");
    expect(existsSync(path.join(cwd, "src/main.ts.script"))).toBe(false);

    writeProjectFile("tsconfig.json", ALIASED_TSCONFIG);
    factory.trigger("change", "tsconfig.json");
    await handle.waitForIdle();

    expect(readFileSync(path.join(cwd, "src/main.ts.script"), "utf8")).toContain(
      'require("src.lib.math")',
    );

    handle.stop();
    await handle.done;
  });

  test("a const enum edit behind an alias rewrites the script that reads it", async () => {
    const modeSource = (fast: number): string => `export const enum Mode {\n  Fast = ${fast},\n}\n`;
    writeProjectFile("tsconfig.json", ALIASED_TSCONFIG);
    writeProjectFile("src/lib/mode.ts", modeSource(3));
    writeProjectFile("src/main.ts", scriptReading("@lib/mode", "Mode", "Mode.Fast"));
    const { stdout, stderr, err } = captureStreams();
    const factory = makeFactory();

    const handle = runWatch({ cwd, stdout, stderr, watcherFactory: factory.factory });
    await handle.waitForIdle();

    const script = path.join(cwd, "src/main.ts.script");
    expect(readFileSync(script, "utf8")).toContain("vmath.vector3(3, 0, 0)");

    writeProjectFile("src/lib/mode.ts", modeSource(7));
    factory.trigger("change", "src/lib/mode.ts");
    await handle.waitForIdle();

    expect(failureOutput(err())).toBe("");
    expect(readFileSync(script, "utf8")).toContain("vmath.vector3(7, 0, 0)");

    handle.stop();
    await handle.done;
  });
});
