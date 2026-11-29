import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Writable } from "node:stream";
import { writeZipArchive } from "../../types/test/zip-fixture";
import {
  EVAL_AUTH_SCHEME,
  EVAL_REQUEST_MEDIA_TYPE,
  EVAL_ROUTE,
  evalSuccessBody,
  SPEC_BODY,
} from "../test/fixtures/editor-openapi";
import { loadApiTargetsRegistry } from "./api-registry";
import { CURRENT_STABLE_SURFACE_ID } from "./api-surface";
import type { DefoldIo } from "./bob-command";
import { GENERATED_BANNER } from "./build-output";
import { readCliVersion } from "./cli-version";
import { targetPlatform } from "./debug-launcher";
import { describeDetectedPinMismatch } from "./defold-target";
import { CURRENT_STABLE_DEFOLD_VERSION } from "./defold-version";
import { dispatch } from "./dispatch";
import { EDITOR_PORT_FILE, EDITOR_TOKEN_FILE, type EditorTransport } from "./editor-attach";
import {
  type DownloadExtensionArchive,
  defaultReadZip,
  type ExtensionZip,
  extensionArchiveKey,
} from "./extension-archive";
import { archiveIdentity, archiveVersion } from "./extension-version";
import type { HsmViewServer, ServeHsmViewOptions } from "./hsm-view-server";
import { EDITOR_ROOT_ENV } from "./installed-editor-version";
import { writeReviewedJson } from "./library/library-data";
import { archiveFingerprint, recordReview } from "./library/library-fingerprint";
import { libraryStatusMessages } from "./library/library-status";
import { LIBRARY_DATA_DIR } from "./library/package-root";
import { LIBRARY_DATA_MAIN_URL } from "./library-data-archive";
import {
  addUnprintableFixtureFork,
  copyFixtureDataWithFlushDoc,
  fixtureFlushPin,
  writeAuthoredLibraryData,
  writeLibraryTargets,
} from "./library-data-fixture";
import { librariesDirName } from "./library-materialize";
import { loadVendoredNativeRegistry } from "./library-registry";
import { LLDEBUGGER_URL } from "./lldebugger";
import { MATERIALIZED_ROOT, surfaceDirName } from "./materialize";
import { PROJECT_LOCK_FILE, readProjectLock, writeProjectLock } from "./project-lock";
import {
  labelRefDocResolveOpts,
  multiKindRefDocResolveOpts,
  multiKindRefDocTarget,
  noDownload,
} from "./ref-doc-test-fixture";
import { runResolve } from "./resolve";
import { SCENE_ADDRESSES_DECLARATION } from "./scene-types-command";
import {
  scaffoldUnresolvedDependency,
  scaffoldUnresolvedDependencyManifest,
  UNRESOLVED_DEPENDENCY_URL,
} from "./unresolved-dependency-fixture";
import { defaultUpgradeIo } from "./upgrade";
import type {
  EditorReloadCommand,
  RunWatchHandle,
  WatchEditorClient,
  Watcher,
  WatcherFactory,
} from "./watch";

// The materialized surface directory carries the generating toolchain version;
// these tests defend other behavior, so they derive the name from production
// rather than restating it.
function surfaceDir(surfaceId: string): string {
  return surfaceDirName(surfaceId, readCliVersion());
}

// The folder bob writes an Apple Silicon build engine to; only
// debug-launcher.test.ts pins its name.
const MAC_BUILD_FOLDER = targetPlatform("darwin", "arm64").buildFolder;

function captureStreams(): {
  io: { stdout: NodeJS.WritableStream; stderr: NodeJS.WritableStream };
  out: () => string;
  err: () => string;
} {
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
    io: { stdout, stderr },
    out: () => Buffer.concat(outChunks).toString("utf8"),
    err: () => Buffer.concat(errChunks).toString("utf8"),
  };
}

// Editor attach/detach is a status channel every watch reports on, including one
// running with no editor. Strip it so an assertion aimed at command failures
// still fails on any real failure line.
const EDITOR_STATUS = /^defold-typescript watch: (attached to Defold editor|no Defold editor)/;
// A hole in the scene address universe rides stderr as a non-fatal warning, so
// a fixture that declares a dependency it never resolves reports one without
// having failed at anything.
const SCENE_TYPES_WARNING = /^defold-typescript scene-types: warning: /;
// Every non-fatal problem line carries the `warning` word, so the same reasoning
// covers a fixture archive that ships no scene source during a re-resolve.
const WARNING_LINE = /^defold-typescript [a-z -]+: warning: /;

function failureOutput(stderrText: string): string {
  return stderrText
    .split("\n")
    .filter((line) => line !== "" && !EDITOR_STATUS.test(line) && !WARNING_LINE.test(line))
    .join("\n");
}

// The watch branch lazy-imports its transpiler-bearing modules, so its
// `onWatchStart` callback fires on a later microtask than the synchronous
// dispatch() return. This bridges that gap: pass `onWatchStart` into dispatch,
// then `await ready` to get the handle before driving the watcher.
interface FakeEditorClient {
  readonly client: WatchEditorClient;
  readonly posts: EditorReloadCommand[];
  resolveCount(): number;
}

function makeEditorClient(baseUrl = "http://localhost:4242"): FakeEditorClient {
  const posts: EditorReloadCommand[] = [];
  let resolves = 0;
  return {
    client: {
      resolve() {
        resolves += 1;
        return Promise.resolve({ baseUrl });
      },
      postCommand(_cwd, name) {
        posts.push(name);
        return Promise.resolve({ outcome: "accepted", result: null });
      },
      openConsole() {
        return Promise.resolve(null);
      },
    },
    posts,
    resolveCount: () => resolves,
  };
}

// `build` regenerates the scene-address declaration under `.defold-types`, so
// the directory's existence no longer answers whether a surface materialized.
// Its contents still do.
function materializedSurfaceEntries(): string[] {
  const root = path.join(cwd, MATERIALIZED_ROOT);
  if (!existsSync(root)) return [];
  const declaration = path.posix.basename(SCENE_ADDRESSES_DECLARATION);
  return readdirSync(root).filter((entry) => entry !== declaration);
}

function watchHandle(): {
  onWatchStart: (h: RunWatchHandle) => void;
  ready: Promise<RunWatchHandle>;
} {
  let resolve: (h: RunWatchHandle) => void = () => {};
  const ready = new Promise<RunWatchHandle>((r) => {
    resolve = r;
  });
  return { onWatchStart: (h) => resolve(h), ready };
}

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-dispatch-"));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

function expectedWallTsconfig(typesEntrypoint: string): unknown {
  return {
    extends: "../../tsconfig.json",
    compilerOptions: { typeRoots: null, types: [typesEntrypoint] },
    include: ["**/*.ts"],
    exclude: [],
  };
}

const ALPHA = `
- name: alpha
  type: table
  desc: Alpha extension.
  members:
  - name: do_alpha
    type: function
    desc: does alpha
    parameters:
      - name: self
        type: object
        desc: the script self
`;

// A version the registry has never carried, so the surface lookup misses no
// matter which targets ship. The precondition assertion below keeps it honest
// if the registry ever grows toward it.
const UNREGISTERED_TARGET = "1.0.0";
const PINNED = { commit: "1".repeat(40), files: "a".repeat(64) };
const STALE = { commit: "2".repeat(40), files: "a".repeat(64) };

function registeredTargetVersions(): string[] {
  return loadApiTargetsRegistry().map((target) => target.id.replace(/^defold-/, ""));
}

describe("dispatch", () => {
  test("init <path> runs runInit and returns 0 on success", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(out()).toMatch(/defold-typescript init: wrote/);
  });

  test("init prints the install reminder after the wrote-files line", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    const text = out();
    expect(text).toMatch(/install/);
    expect(text.indexOf("install")).toBeGreaterThan(text.indexOf("wrote"));
  });

  test("init --suppress-install-reminder writes wrote-files but no reminder", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd, "--suppress-install-reminder"], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    const text = out();
    expect(text).toMatch(/wrote/);
    expect(text).not.toMatch(/Next: run/);
  });

  test("--suppress-install-reminder is stripped from positionals", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd, "--suppress-install-reminder"], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(out()).toMatch(/defold-typescript init: wrote/);
  });

  test("init --json emits installCommand even with --suppress-install-reminder", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out } = captureStreams();

    const code = dispatch(["init", cwd, "--json", "--suppress-install-reminder"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { installCommand?: string };
    expect(typeof parsed.installCommand).toBe("string");
    expect(parsed.installCommand).toMatch(/install$/);
  });

  test("init failure writes error message to stderr and returns 1", () => {
    writeFileSync(path.join(cwd, "README.md"), "stray\n");
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toMatch(/--force/);
    expect(err()).not.toMatch(/not yet implemented/);
  });

  test("init --force overwrites a conflicting tsconfig.json and returns 0", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(path.join(cwd, "tsconfig.json"), '{ "exclude": ["src/test"] }\n');
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd, "--force"], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(out()).toMatch(/defold-typescript init: wrote/);
    expect(out()).toContain("tsconfig.json");
    const tsconfig = JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8")) as {
      compilerOptions: { types: string[] };
    };
    expect(tsconfig.compilerOptions.types).toContain("@defold-typescript/types");
  });

  test("init --force composes with --json on a conflicting dir", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(path.join(cwd, "tsconfig.json"), "{}\n");
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd, "--force", "--json"], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    const parsed = JSON.parse(out()) as { ok: boolean; command: string; written: string[] };
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe("init");
    expect(parsed.written).toContain("tsconfig.json");
  });

  test("init <missing-path> runs new-project mode and reports the scaffold files", () => {
    const target = path.join(cwd, "fresh");
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", target], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(out()).toMatch(/wrote 19 files/);
    expect(out()).toContain("game.project");
    expect(out()).toContain("AGENTS.md");
    expect(out()).toContain("CLAUDE.md");
    expect(out()).toContain("main/main.collection");
    expect(out()).toContain("input/game.input_binding");
    expect(out()).not.toContain("main/main.script");
  });

  test("init with no destination folder returns 1 and writes nothing", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["init"], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain("a destination folder is required");
    expect(existsSync(path.join(cwd, "game.project"))).toBe(false);
  });

  test("init with no destination folder --json emits an error envelope", () => {
    const { io, out } = captureStreams();

    const code = dispatch(["init", "--json"], io);

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as { command: string; ok: boolean; error: string };
    expect(parsed.command).toBe("init");
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain("a destination folder is required");
  });

  test('init "." scaffolds into the current folder', () => {
    const { io, err } = captureStreams();
    const previous = process.cwd();
    process.chdir(cwd);
    try {
      const code = dispatch(["init", "."], io);

      expect(code).toBe(0);
      expect(err()).toBe("");
      expect(existsSync(path.join(cwd, "game.project"))).toBe(true);
    } finally {
      process.chdir(previous);
    }
  });

  test("init-agents writes both files and returns 0", () => {
    const { io, err } = captureStreams();

    const code = dispatch(["init-agents", cwd], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(existsSync(path.join(cwd, "AGENTS.md"))).toBe(true);
    expect(existsSync(path.join(cwd, "CLAUDE.md"))).toBe(true);
  });

  test("init-agents --json emits the written envelope", () => {
    const { io, out } = captureStreams();

    const code = dispatch(["init-agents", cwd, "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { command: string; ok: boolean; written: string[] };
    expect(parsed.command).toBe("init-agents");
    expect(parsed.ok).toBe(true);
    expect(parsed.written).toEqual(["AGENTS.md", "CLAUDE.md"]);
  });

  test("init-agents with no destination folder returns 1 and writes nothing", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["init-agents"], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain("a destination folder is required");
    expect(existsSync(path.join(cwd, "AGENTS.md"))).toBe(false);
  });

  test("vendor is not a command: hsm is imported, never copied into a project", () => {
    const { io } = captureStreams();

    const code = dispatch(["vendor", "hsm", cwd], io);

    expect(code).toBe(1);
    expect(existsSync(path.join(cwd, "src", "vendor"))).toBe(false);
  });

  describe("scaffold verbs never load the transpiler graph", () => {
    const dispatchSource = readFileSync(path.join(import.meta.dir, "dispatch.ts"), "utf8");
    const LAZY_SPECIFIERS = ["./build", "./watch", "./materialize", "./resolve", "./wall"] as const;

    // A value (runtime) import of a transpiler-bearing module at module scope is
    // what makes the pure-scaffold verbs inherit a broken toolchain, so the guard
    // is structural: none of LAZY_SPECIFIERS may appear as a top-level value
    // import (type-only imports are erased at build and load nothing).
    function topLevelValueImports(src: string): string[] {
      return [...src.matchAll(/^import\s+(type\s+)?[\s\S]*?from\s*"([^"]+)";/gm)]
        .filter((m) => m[1] === undefined)
        .map((m) => m[2] as string);
    }

    test("dispatch.ts imports no transpiler-bearing module at module scope", () => {
      const valueImports = topLevelValueImports(dispatchSource);
      for (const spec of LAZY_SPECIFIERS) {
        expect(valueImports).not.toContain(spec);
      }
    });

    test("dispatch.ts loads the transpiler-bearing modules via await import()", () => {
      for (const spec of LAZY_SPECIFIERS) {
        expect(dispatchSource).toContain(`await import("${spec}")`);
      }
    });

    test("init-agents dispatches with no transpiler import required", () => {
      const { io, err } = captureStreams();

      const code = dispatch(["init-agents", cwd], io);

      expect(code).toBe(0);
      expect(err()).toBe("");
      expect(existsSync(path.join(cwd, "AGENTS.md"))).toBe(true);
      expect(existsSync(path.join(cwd, "CLAUDE.md"))).toBe(true);
    });

    test("init dispatches with no transpiler import required", () => {
      writeFileSync(path.join(cwd, "game.project"), "[project]\n");
      const { io, err } = captureStreams();

      const code = dispatch(["init", cwd], io);

      expect(code).toBe(0);
      expect(err()).toBe("");
    });
  });

  test("empty argv prints usage to stderr and returns 1", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch([], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toBe(
      "Usage: defold-typescript <init|init-agents|upgrade|set-target|build|watch|reload|wall|setup-debug|resolve|scene-types|bob|run|view|export-types|library> [path]\n" +
        "Run `defold-typescript --help` for per-command usage and flags.\n",
    );
  });

  test("unknown command prints usage to stderr and returns 1", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["unknown"], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toBe(
      "Usage: defold-typescript <init|init-agents|upgrade|set-target|build|watch|reload|wall|setup-debug|resolve|scene-types|bob|run|view|export-types|library> [path]\n" +
        "Run `defold-typescript --help` for per-command usage and flags.\n",
    );
  });

  test("--version prints the CLI version to stdout and returns 0", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["--version"], io, { cliVersion: "1.2.3" });

    expect(code).toBe(0);
    expect(out()).toBe("defold-typescript 1.2.3\n");
    expect(err()).toBe("");
  });

  test("-v behaves identically to --version", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["-v"], io, { cliVersion: "1.2.3" });

    expect(code).toBe(0);
    expect(out()).toBe("defold-typescript 1.2.3\n");
    expect(err()).toBe("");
  });

  test("--version --json emits the machine-readable shape", () => {
    const { io, out } = captureStreams();

    const code = dispatch(["--version", "--json"], io, { cliVersion: "1.2.3" });

    expect(code).toBe(0);
    expect(out()).toBe('{"command":"version","ok":true,"version":"1.2.3"}\n');
  });

  test("--version short-circuits before command resolution and does not print usage", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["--version"], io, { cliVersion: "1.2.3" });

    expect(code).toBe(0);
    expect(out()).not.toContain("Usage:");
    expect(err()).not.toContain("Usage:");
  });

  test("--help prints top-level help to stdout and returns 0", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["--help"], io);

    expect(code).toBe(0);
    const text = out();
    expect(text).toContain("Usage: bunx @defold-typescript/cli");
    expect(text).toContain("build");
    expect(text).toContain("watch");
    expect(err()).toBe("");
  });

  test("-h behaves identically to --help", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["-h"], io);

    expect(code).toBe(0);
    expect(out()).toContain("Usage: bunx @defold-typescript/cli");
    expect(err()).toBe("");
  });

  test("build --help prints build help and never treats --help as a path", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["build", "--help"], io);

    expect(code).toBe(0);
    const text = out();
    expect(text).toContain("build");
    expect(text).not.toContain("tsconfig");
    expect(err()).toBe("");
  });

  test("build --help --json emits the machine-readable help shape", () => {
    const { io, out } = captureStreams();

    const code = dispatch(["build", "--help", "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out());
    expect(parsed.command).toBe("help");
    expect(parsed.ok).toBe(true);
    expect(parsed.subject).toBe("build");
  });

  test("--help short-circuits before command resolution and writes no usage error", () => {
    const { io, err } = captureStreams();

    const code = dispatch(["--help"], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
  });

  test("build <path> runs runBuild and returns 0 on success", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(
      path.join(srcDir, "main.ts"),
      'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({});\n',
    );

    const { io, out, err } = captureStreams();
    const code = await dispatch(["build", cwd], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(out()).toMatch(/defold-typescript build: wrote 1 files/);
    expect(out()).toContain("src/main.ts.script");
  });

  test("build failure writes error message to stderr and returns 1", async () => {
    const { io, out, err } = captureStreams();
    const code = await dispatch(["build", cwd], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toMatch(/defold-typescript build/);
  });

  test("init --json writes a success JSON object to stdout and returns 0", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd, "--json"], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    const parsed = JSON.parse(out()) as { ok: boolean; command: string; written: string[] };
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe("init");
    expect(parsed.written.length).toBeGreaterThan(0);
  });

  test("build --json before the path resolves the path and emits ok:true JSON", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(
      path.join(srcDir, "main.ts"),
      'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({});\n',
    );

    const { io, out, err } = captureStreams();
    const code = await dispatch(["build", "--json", cwd], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    const parsed = JSON.parse(out()) as {
      ok: boolean;
      command: string;
      written: string[];
      lualibRequiredBy: string[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe("build");
    expect(parsed.written).toContain("src/main.ts.script");
    expect(parsed.lualibRequiredBy).toEqual([]);
  });

  test("build --json lists the outputs that require lualib_bundle", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(
      path.join(srcDir, "main.ts"),
      'import { defineScript } from "@defold-typescript/types";\nexport default defineScript({});\n',
    );
    writeFileSync(path.join(srcDir, "util.ts"), "export const keys = Object.keys({ a: 1 });\n");

    const { io, out } = captureStreams();
    const code = await dispatch(["build", "--json", cwd], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { lualibRequiredBy: string[] };
    expect(parsed.lualibRequiredBy).toEqual(["src/util.lua"]);
  });

  test("build reports deleted runtime files in --json and in its human output", async () => {
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }),
    );
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    const mainPath = path.join(cwd, "src", "main.ts");
    const keysSource = "export const ks = Object.keys({ a: 1 });\n";
    const plainSource = "export const answer = 42;\n";
    const bundleRel = "lib/defold_typescript/lualib_bundle.lua";
    const buildJson = async (): Promise<{ removed?: string[] }> => {
      const { io, out } = captureStreams();
      expect(await dispatch(["build", "--json", cwd], io)).toBe(0);
      return JSON.parse(out()) as { removed?: string[] };
    };
    const buildHuman = async (): Promise<string> => {
      const { io, out } = captureStreams();
      expect(await dispatch(["build", cwd], io)).toBe(0);
      return out();
    };

    writeFileSync(mainPath, keysSource);
    expect((await buildJson()).removed).toEqual([]);
    writeFileSync(mainPath, plainSource);
    expect((await buildJson()).removed).toEqual([bundleRel]);

    writeFileSync(mainPath, keysSource);
    expect(await buildHuman()).not.toContain("removed");
    writeFileSync(mainPath, plainSource);
    expect(await buildHuman()).toBe(
      `defold-typescript build: wrote 1 files: src/main.lua\ndefold-typescript build: removed 1 unused runtime files: ${bundleRel}\n`,
    );
  });

  test("build --json on failure writes error JSON to stdout, nothing to stderr, returns 1", async () => {
    const { io, out, err } = captureStreams();
    const code = await dispatch(["build", cwd, "--json"], io);

    expect(code).toBe(1);
    expect(err()).toBe("");
    const parsed = JSON.parse(out()) as { ok: boolean; command: string; error: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.command).toBe("build");
    expect(parsed.error.length).toBeGreaterThan(0);
  });

  function scaffoldBuildProject(pkg?: Record<string, unknown>): void {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");
    if (pkg) {
      writeFileSync(path.join(cwd, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
    }
  }

  test("build --json reports the package.json pin as defoldVersion", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.9.8" } });
    const resolveOpts = labelRefDocResolveOpts();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { resolveOpts });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string };
    expect(parsed.defoldVersion).toBe("1.9.8");

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("build --json on a ref-doc surface lists the outputs that require lualib_bundle", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.9.8" } });
    writeFileSync(path.join(cwd, "src", "util.ts"), "export const keys = Object.keys({ a: 1 });\n");
    const resolveOpts = labelRefDocResolveOpts();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { resolveOpts });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { lualibRequiredBy: string[] };
    expect(parsed.lualibRequiredBy).toEqual(["src/util.lua"]);

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  describe('an unknown "global-shadows" value', () => {
    const SETTING_ERROR =
      'package.json "defold-typescript"."global-shadows" is "loud"; it must be "warn" or "error".';
    const STALE_SCENE_DECLARATION = "// stale\n";
    // The default target materializes its surface inside `runWatch` and after
    // the build; a ref-doc pin materializes it in `dispatch`, ahead of both.
    const TARGETS = [
      { target: "the default target", pin: {} },
      { target: "a ref-doc pin", pin: { "defold-target": "1.9.8" } },
    ];
    const idleWatcher: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    function scaffold(globalShadows: string, pin: Record<string, string>): void {
      scaffoldBuildProject({ "defold-typescript": { ...pin, "global-shadows": globalShadows } });
      const declaration = path.join(cwd, SCENE_ADDRESSES_DECLARATION);
      mkdirSync(path.dirname(declaration), { recursive: true });
      writeFileSync(declaration, STALE_SCENE_DECLARATION);
    }

    // Latin-1 maps each byte to one character, so equal strings are equal bytes.
    function projectFiles(): Record<string, string> {
      const files: [string, string][] = [];
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else {
            files.push([
              path.relative(cwd, full).split(path.sep).join("/"),
              readFileSync(full, "latin1"),
            ]);
          }
        }
      };
      walk(cwd);
      return Object.fromEntries(files.sort(([a], [b]) => a.localeCompare(b)));
    }

    test.each(TARGETS)(
      "build --json on $target fails before any project write",
      async ({ pin }) => {
        scaffold("loud", pin);
        const resolveOpts = labelRefDocResolveOpts();
        const before = projectFiles();
        const { io, out } = captureStreams();

        const code = await dispatch(["build", cwd, "--json"], io, {
          resolveOpts,
          detectEditorVersion: () => null,
        });

        expect(code).toBe(1);
        const parsed = JSON.parse(out()) as { ok: boolean; error: string };
        expect(parsed.ok).toBe(false);
        expect(parsed.error).toContain(SETTING_ERROR);
        expect(projectFiles()).toEqual(before);

        rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
      },
    );

    test.each(TARGETS)("watch on $target fails before any project write", async ({ pin }) => {
      scaffold("loud", pin);
      const resolveOpts = labelRefDocResolveOpts();
      const before = projectFiles();
      const { io, err } = captureStreams();
      let started = false;

      const code = await dispatch(["watch", cwd], io, {
        watcherFactory: idleWatcher,
        resolveOpts,
        detectEditorVersion: () => null,
        onWatchStart: (handle) => {
          started = true;
          handle.stop();
        },
      });

      expect(code).toBe(1);
      expect(started).toBe(false);
      expect(err()).toContain(SETTING_ERROR);
      expect(projectFiles()).toEqual(before);

      rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
    });

    test.each(TARGETS)(
      'build --json on $target under "warn" rewrites the scene declaration',
      async ({ pin }) => {
        scaffold("warn", pin);
        const resolveOpts = labelRefDocResolveOpts();
        const { io } = captureStreams();

        const code = await dispatch(["build", cwd, "--json"], io, {
          resolveOpts,
          detectEditorVersion: () => null,
        });

        expect(code).toBe(0);
        expect(readFileSync(path.join(cwd, SCENE_ADDRESSES_DECLARATION), "utf8")).not.toBe(
          STALE_SCENE_DECLARATION,
        );

        rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
      },
    );

    test.each(TARGETS)(
      'watch on $target under "warn" materializes the surface',
      async ({ pin }) => {
        scaffold("warn", pin);
        const resolveOpts = labelRefDocResolveOpts();
        const { io } = captureStreams();
        const { onWatchStart, ready } = watchHandle();

        const result = dispatch(["watch", cwd], io, {
          watcherFactory: idleWatcher,
          resolveOpts,
          detectEditorVersion: () => null,
          onWatchStart,
        });
        const handle = await ready;
        await handle.waitForIdle();

        expect(materializedSurfaceEntries()).not.toEqual([]);
        handle.stop();
        expect(await result).toBe(0);

        rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
      },
    );
  });

  const TEXT_PROPERTY_SCRIPT = [
    'import { defineScript } from "@defold-typescript/types";',
    "",
    "defineScript({",
    '  properties: { greeting: "Hello!\\nWelcome", speed: 1 },',
    "});",
    "",
  ].join("\n");

  function scaffoldTextPropertyBuild(target: string): void {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": target } });
    writeFileSync(path.join(cwd, "src", "greeter.ts"), TEXT_PROPERTY_SCRIPT);
  }

  test("build refuses a text property on a pre-1.13.2 bundled target", async () => {
    scaffoldTextPropertyBuild("1.12.4");
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(1);
    expect(err()).toContain("src/greeter.ts:4:27");
    expect(err()).toContain("1.13.2");
    expect(err()).toContain("1.12.4");
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(false);
  });

  test("build --json refuses a text property on a pre-1.13.2 ref-doc target", async () => {
    scaffoldTextPropertyBuild("1.9.8");
    const resolveOpts = labelRefDocResolveOpts();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { resolveOpts });

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as { ok: boolean; error: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain("src/greeter.ts:4:27");
    expect(parsed.error).toContain("1.9.8");
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(false);

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("watch --json refuses a text property on a pre-1.13.2 target and keeps watching", async () => {
    scaffoldTextPropertyBuild("1.12.4");
    const { io, out } = captureStreams();
    const factory: WatcherFactory = (_srcDir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      watcherFactory: factory,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();
    let settled = false;
    void Promise.resolve(result).then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);

    const build = out()
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((event) => event.event === "build");
    expect(build?.ok).toBe(false);
    expect(build?.errors).toContainEqual(
      expect.objectContaining({ file: "src/greeter.ts", line: 4, column: 27 }),
    );
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(false);

    handle.stop();
    expect(await result).toBe(0);
  });

  test("build writes a text property on a 1.13.2 target", async () => {
    scaffoldTextPropertyBuild("1.13.2");
    const { io } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(existsSync(path.join(cwd, "src/greeter.ts.script"))).toBe(true);
  });

  test("build warns on a legacy defold-version pin key and still succeeds", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-version": "1.12.4" } });
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(err()).toContain("defold-version");
    expect(err()).toContain("defold-target");
  });

  test("build --json reports the bad pin key as a warning and stays ok", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-version": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { ok: boolean; warnings: string[] };
    expect(parsed.ok).toBe(true);
    const warning = parsed.warnings.find((w) => w.includes("defold-version"));
    expect(warning).toBeDefined();
    expect(warning).toContain("defold-target");
  });

  test("a bad pin key does not become a pin: resolution is unchanged", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-version": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string; defoldVersionSource: string };
    expect(parsed.defoldVersionSource).toBe("default");
    expect(parsed.defoldVersion).toBe(CURRENT_STABLE_DEFOLD_VERSION);
  });

  test("a valid pin produces no pin-key warning", async () => {
    scaffoldBuildProject({
      "defold-typescript": { "defold-target": CURRENT_STABLE_DEFOLD_VERSION },
    });
    const { io, out, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { warnings: string[] };
    expect(parsed.warnings.some((w) => w.includes("defold-typescript"))).toBe(false);
    expect(err()).toBe("");
  });

  // A hole in the address universe explains the findings that follow it, so
  // both build branches print it ahead of the build's own warnings. The orphan
  // is a real `scanOrphanOutputs` finding over on-disk state, not a string the
  // test hands to production.
  function scaffoldUnresolvedDependencyBuild(pkg?: Record<string, unknown>): void {
    scaffoldBuildProject(pkg);
    scaffoldUnresolvedDependency(cwd);
    writeFileSync(path.join(cwd, "src", "stale.lua"), `return 1\n${GENERATED_BANNER}\n`);
  }

  function expectHoleBeforeOrphan(warnings: readonly string[]): void {
    const hole = warnings.findIndex((w) => w.includes(UNRESOLVED_DEPENDENCY_URL));
    const orphan = warnings.findIndex((w) => w.includes("stale.lua"));
    expect(hole).toBeGreaterThanOrEqual(0);
    expect(orphan).toBeGreaterThanOrEqual(0);
    expect(hole).toBeLessThan(orphan);
  }

  test("build reports an unresolved dependency ahead of its own warnings", async () => {
    scaffoldUnresolvedDependencyBuild();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expectHoleBeforeOrphan((JSON.parse(out()) as { warnings: string[] }).warnings);

    const plain = captureStreams();
    const plainCode = await dispatch(["build", cwd], plain.io, {
      detectEditorVersion: () => null,
    });

    expect(plainCode).toBe(0);
    const lines = plain
      .err()
      .split("\n")
      .filter((line) => line !== "");
    const holeAt = lines.findIndex((line) => line.includes(UNRESOLVED_DEPENDENCY_URL));
    const orphanAt = lines.findIndex((line) => line.includes("stale.lua"));
    expect(holeAt).toBeGreaterThanOrEqual(0);
    expect(orphanAt).toBeGreaterThanOrEqual(0);
    expect(holeAt).toBeLessThan(orphanAt);
    expect(lines[holeAt]?.startsWith("defold-typescript build: warning: ")).toBe(true);
    expect(lines[orphanAt]?.startsWith("defold-typescript build: warning: ")).toBe(true);
  });

  test("scene-types writes an unresolved dependency as a warning and exits 0", async () => {
    scaffoldUnresolvedDependencyBuild();
    const { io, err } = captureStreams();

    const code = await dispatch(["scene-types", cwd], io);

    expect(code).toBe(0);
    const lines = err()
      .split("\n")
      .filter((line) => line !== "");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.startsWith("defold-typescript scene-types: warning: ")).toBe(true);
    }
    expect(lines.some((line) => line.includes(UNRESOLVED_DEPENDENCY_URL))).toBe(true);
  });

  test("a ref-doc-surface build keeps the same order", async () => {
    scaffoldUnresolvedDependencyBuild({ "defold-typescript": { "defold-target": "1.9.8" } });
    const resolveOpts = labelRefDocResolveOpts();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      resolveOpts,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    expectHoleBeforeOrphan((JSON.parse(out()) as { warnings: string[] }).warnings);

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  // Both build branches hand `runBuild` the *composed* index — the scene
  // walk's `unreadable` reasons folded into the component index's own
  // `incomplete` — so a fragment declared only by an unresolved library reports
  // the check as suppressed rather than reporting the fragment unreachable.
  function scaffoldReachabilityBuild(pkg?: Record<string, unknown>): void {
    scaffoldBuildProject(pkg);
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    mkdirSync(path.join(cwd, "game"), { recursive: true });
    writeFileSync(
      path.join(cwd, "game", "player.go"),
      'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n',
    );
    writeFileSync(path.join(cwd, "src", "main.ts"), 'msg.post("#nobody", "hello");\n');
  }

  test("an unreachable fragment reaches stderr from the ordinary build branch", async () => {
    scaffoldReachabilityBuild();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(err()).toContain("nobody");
    expect(err()).toContain("src/main.ts");
  });

  test("an unreachable fragment reaches stderr from the ref-doc-surface branch", async () => {
    scaffoldReachabilityBuild({ "defold-typescript": { "defold-target": "1.9.8" } });
    const resolveOpts = labelRefDocResolveOpts();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, {
      resolveOpts,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    expect(err()).toContain("nobody");
    expect(err()).toContain("src/main.ts");

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("a declared-but-unresolved dependency suppresses the check on the ordinary branch", async () => {
    scaffoldReachabilityBuild();
    scaffoldUnresolvedDependency(cwd);
    writeFileSync(path.join(cwd, "src", "main.ts"), 'msg.post("#nobody", "hello");\n');
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(err()).toContain("did not run");
    expect(err()).not.toContain("nobody");
  });

  test("a declared-but-unresolved dependency suppresses the check on the ref-doc branch", async () => {
    scaffoldReachabilityBuild({ "defold-typescript": { "defold-target": "1.9.8" } });
    scaffoldUnresolvedDependency(cwd);
    writeFileSync(path.join(cwd, "src", "main.ts"), 'msg.post("#nobody", "hello");\n');
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.9.8" } }, null, 2)}\n`,
    );
    const resolveOpts = labelRefDocResolveOpts();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, {
      resolveOpts,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    expect(err()).toContain("did not run");
    expect(err()).not.toContain("nobody");

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  // A project whose scenes are missing *because* its dependency is missing has
  // no scene sources at all, so the suppression the two cases above prove never
  // reaches it: `hasScenes` is false there and true here.
  test("a scene-less project with an unresolved dependency suppresses the check on the ordinary branch", async () => {
    scaffoldBuildProject();
    scaffoldUnresolvedDependencyManifest(cwd);
    writeFileSync(path.join(cwd, "src", "main.ts"), 'msg.post("#nobody", "hello");\n');
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(err()).toContain("did not run");
    expect(err()).not.toContain("nobody");
  });

  test("a scene-less project with an unresolved dependency suppresses the check on the ref-doc branch", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.9.8" } });
    scaffoldUnresolvedDependencyManifest(cwd);
    writeFileSync(path.join(cwd, "src", "main.ts"), 'msg.post("#nobody", "hello");\n');
    const resolveOpts = labelRefDocResolveOpts();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, {
      resolveOpts,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    expect(err()).toContain("did not run");
    expect(err()).not.toContain("nobody");

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("build --json reports an unreachable fragment as prose and as an entry", async () => {
    scaffoldReachabilityBuild();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      ok: boolean;
      warnings: readonly string[];
      unreachableAddresses?: readonly { file: string; fragment: string; message: string }[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.warnings.some((w) => w.includes("nobody"))).toBe(true);
    expect(parsed.unreachableAddresses).toHaveLength(1);
    expect(parsed.unreachableAddresses?.[0]?.file).toBe("src/main.ts");
    expect(parsed.unreachableAddresses?.[0]?.fragment).toBe("nobody");
    expect(parsed.unreachableAddresses?.[0]?.message).toContain("nobody");
  });

  // A whole object universe whose two objects own *different* ids, both of them
  // in the project-wide set. Only a check scoped to the addressed object can
  // report `/player#sprit`, so each assertion below fails the moment its branch
  // stops forwarding `sceneObjects` and the project-wide test answers instead.
  function scaffoldScopedReachabilityBuild(pkg?: Record<string, unknown>): void {
    scaffoldBuildProject(pkg);
    writeFileSync(
      path.join(cwd, "game.project"),
      "[bootstrap]\nmain_collection = /game/main.collectionc\n\n[project]\n",
    );
    mkdirSync(path.join(cwd, "game"), { recursive: true });
    writeFileSync(
      path.join(cwd, "game", "main.collection"),
      'instances {\n  id: "player"\n  prototype: "/game/player.go"\n}\n' +
        'instances {\n  id: "hud"\n  prototype: "/game/hud.go"\n}\n',
    );
    writeFileSync(
      path.join(cwd, "game", "player.go"),
      'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n',
    );
    writeFileSync(
      path.join(cwd, "game", "hud.go"),
      'embedded_components {\n  id: "sprit"\n  type: "sprite"\n}\n',
    );
    writeFileSync(path.join(cwd, "src", "main.ts"), 'msg.post("/player#sprit", "hello");\n');
  }

  test("the ordinary build branch reports a scoped finding", async () => {
    scaffoldScopedReachabilityBuild();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(err()).toContain("src/main.ts");
    expect(err()).toContain('the game object "/player"');
    expect(err()).toContain('"sprite"');
  });

  test("the ref-doc-surface branch reports the same scoped finding", async () => {
    scaffoldScopedReachabilityBuild({ "defold-typescript": { "defold-target": "1.9.8" } });
    const resolveOpts = labelRefDocResolveOpts();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, {
      resolveOpts,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    expect(err()).toContain("src/main.ts");
    expect(err()).toContain('the game object "/player"');
    expect(err()).toContain('"sprite"');

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("build --json carries the scoped message as an entry", async () => {
    scaffoldScopedReachabilityBuild();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      unreachableAddresses?: readonly { file: string; fragment: string; message: string }[];
    };
    expect(parsed.unreachableAddresses).toHaveLength(1);
    expect(parsed.unreachableAddresses?.[0]?.fragment).toBe("sprit");
    expect(parsed.unreachableAddresses?.[0]?.message).toContain('the game object "/player"');
  });

  test("a project whose object universe has a hole keeps the project-wide result", async () => {
    scaffoldScopedReachabilityBuild();
    // Reached by no bootstrap, proxy, instance or factory edge, so the role walk
    // cannot say which world its objects live in — and a world it never placed
    // could be the one `/player` names.
    writeFileSync(
      path.join(cwd, "game", "orphan.collection"),
      'instances {\n  id: "player"\n  prototype: "/game/hud.go"\n}\n',
    );
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(err()).not.toContain('the game object "/player"');
    expect(err()).not.toContain("sprit");
  });

  // The one failure a `--json` consumer could not recover from: a check that
  // could not run rendering as a check that found nothing.
  test("build --json emits no entries for a suppressed check and says so in warnings", async () => {
    scaffoldReachabilityBuild();
    scaffoldUnresolvedDependency(cwd);
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      warnings: readonly string[];
      unreachableAddresses?: readonly unknown[];
    };
    expect(parsed.unreachableAddresses).toBeUndefined();
    expect(parsed.warnings.some((w) => w.includes("did not run"))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes("nobody"))).toBe(false);
  });

  // A bootstrap world hosting the built script beside a proxy world named
  // `mylevel`, so the socket a literal names is decided by these files.
  function scaffoldCrossWorldBuild(address: string): void {
    scaffoldBuildProject();
    writeFileSync(
      path.join(cwd, "game.project"),
      "[bootstrap]\nmain_collection = /game/main.collectionc\n\n[project]\n",
    );
    mkdirSync(path.join(cwd, "game"), { recursive: true });
    writeFileSync(
      path.join(cwd, "game", "main.collection"),
      'instances {\n  id: "loader"\n  prototype: "/game/loader.go"\n}\n' +
        'instances {\n  id: "home"\n  prototype: "/game/home.go"\n}\n',
    );
    writeFileSync(
      path.join(cwd, "game", "loader.go"),
      'embedded_components {\n  id: "loader"\n  type: "collectionproxy"\n' +
        '  data: "collection: \\"/game/level1.collection\\"\\n"\n}\n',
    );
    writeFileSync(
      path.join(cwd, "game", "home.go"),
      'components {\n  id: "brain"\n  component: "/src/main.ts.script"\n}\n',
    );
    writeFileSync(
      path.join(cwd, "game", "level1.collection"),
      'name: "mylevel"\ninstances {\n  id: "enemy"\n  prototype: "/game/enemy.go"\n}\n',
    );
    writeFileSync(
      path.join(cwd, "game", "enemy.go"),
      'embedded_components {\n  id: "body"\n  type: "sprite"\n}\n',
    );
    writeFileSync(path.join(cwd, "src", "main.ts"), `go.get_position("${address}");\n`);
  }

  type CrossWorldJson = {
    ok?: boolean;
    warnings?: readonly string[];
    crossWorldAddresses?: readonly {
      file: string;
      address: string;
      socket: string;
      message: string;
    }[];
  };

  test("a cross-world address reaches stderr from the ordinary build branch", async () => {
    scaffoldCrossWorldBuild("mylevel:/enemy");
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(err()).toContain("mylevel");
    expect(err()).toContain("src/main.ts");
  });

  test("build --json reports a cross-world address as prose and as an entry", async () => {
    scaffoldCrossWorldBuild("mylevel:/enemy");
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as CrossWorldJson;
    expect(parsed.ok).toBe(true);
    expect(parsed.crossWorldAddresses).toHaveLength(1);
    expect(parsed.crossWorldAddresses?.[0]?.file).toBe("src/main.ts");
    expect(parsed.crossWorldAddresses?.[0]?.address).toBe("mylevel:/enemy");
    expect(parsed.crossWorldAddresses?.[0]?.socket).toBe("mylevel");
    const message = parsed.crossWorldAddresses?.[0]?.message ?? "";
    expect(parsed.warnings?.some((w) => w.includes(message))).toBe(true);
  });

  test("build --json omits crossWorldAddresses entirely when nothing is found", async () => {
    scaffoldCrossWorldBuild("/enemy");
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as CrossWorldJson;
    expect(Object.hasOwn(parsed as object, "crossWorldAddresses")).toBe(false);
  });

  test("a project the caller read no scenes for reports nothing and carries no field", async () => {
    scaffoldBuildProject();
    writeFileSync(path.join(cwd, "src", "main.ts"), 'go.get_position("mylevel:/enemy");\n');
    const { io, out, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(Object.hasOwn(JSON.parse(out()) as object, "crossWorldAddresses")).toBe(false);
    expect(err()).not.toContain("mylevel");
  });

  type MissingFragmentJson = {
    ok?: boolean;
    warnings?: readonly string[];
    missingFragmentAddresses?: readonly {
      file: string;
      call: string;
      address: string;
      message: string;
    }[];
  };

  test("build --json reports a component literal naming no fragment with no scenes", async () => {
    scaffoldBuildProject();
    writeFileSync(path.join(cwd, "src", "main.ts"), 'factory.create("/spawner");\n');
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as MissingFragmentJson;
    expect(parsed.ok).toBe(true);
    expect(parsed.missingFragmentAddresses).toEqual([
      {
        file: "src/main.ts",
        call: "factory.create",
        address: "/spawner",
        message: expect.stringContaining("/spawner") as unknown as string,
      },
    ]);
    const message = parsed.missingFragmentAddresses?.[0]?.message ?? "";
    expect(parsed.warnings?.some((w) => w.includes(message))).toBe(true);
  });

  test("build --json omits missingFragmentAddresses when every literal names its component", async () => {
    scaffoldBuildProject();
    writeFileSync(path.join(cwd, "src", "main.ts"), 'factory.create("/spawner#factory");\n');
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(Object.hasOwn(JSON.parse(out()) as object, "missingFragmentAddresses")).toBe(false);
  });

  test("a component literal naming no fragment reaches stderr from the ordinary build branch", async () => {
    scaffoldBuildProject();
    writeFileSync(path.join(cwd, "src", "main.ts"), 'factory.create("/spawner");\n');
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(err()).toContain("src/main.ts");
    expect(err()).toContain('"/spawner"');
  });

  test("a cross-world address reaches stderr from the ref-doc-surface branch", async () => {
    scaffoldCrossWorldBuild("mylevel:/enemy");
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.9.8" } }, null, 2)}\n`,
    );
    const resolveOpts = labelRefDocResolveOpts();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, {
      resolveOpts,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    expect(err()).toContain("mylevel");
    expect(err()).toContain("src/main.ts");

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("build --defold-target overrides the pin", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.9.8" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.10.0", "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string };
    expect(parsed.defoldVersion).toBe("1.10.0");
  });

  test("build --defold-target=<v> form is honored", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.9.8" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target=1.10.0", "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string };
    expect(parsed.defoldVersion).toBe("1.10.0");
  });

  test("build --json with no pin reports current-stable", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string };
    expect(parsed.defoldVersion).toBe(CURRENT_STABLE_DEFOLD_VERSION);
  });

  test("build --json resolves a channel-target pin's head and reports channel/version/sha", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "beta" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      fetchChannelInfo: async () => ({ version: "1.10.0", sha1: "abc123" }),
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      defoldVersion: string;
      defoldChannel: string | null;
      defoldSha: string | null;
    };
    expect(parsed.defoldChannel).toBe("beta");
    expect(parsed.defoldVersion).toBe("1.10.0");
    expect(parsed.defoldSha).toBe("abc123");
  });

  test("build --defold-target flag overrides a channel pin", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "beta" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "alpha", "--json"], io, {
      fetchChannelInfo: async (channel) => ({ version: "1.10.0", sha1: `sha-${channel}` }),
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldChannel: string; defoldSha: string };
    expect(parsed.defoldChannel).toBe("alpha");
    expect(parsed.defoldSha).toBe("sha-alpha");
  });

  test("build --defold-target overriding a live pin writes a stderr override notice", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.13.0"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    expect(err()).toContain("1.13.0");
    expect(err()).toContain("1.12.4");
  });

  test("build --json override notice rides warnings without changing resolution", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.13.0", "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      ok: boolean;
      warnings: string[];
      defoldVersion: string;
      defoldVersionSource: string;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.defoldVersion).toBe("1.13.0");
    expect(parsed.defoldVersionSource).toBe("flag");
    const notice = parsed.warnings.find((w) => w.includes("1.13.0") && w.includes("1.12.4"));
    expect(notice).toBeDefined();
  });

  test("--defold-target materializes beside the pinned surface and leaves it intact", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    writeFileSync(path.join(sourceGeneratedDir, "label.d.ts"), "declare const __label: unknown;\n");

    const pinned = captureStreams();
    expect(
      await dispatch(["build", cwd, "--json"], pinned.io, {
        sourceGeneratedDir,
        detectEditorVersion: () => null,
      }),
    ).toBe(0);
    const pinnedDir = path.join(cwd, ".defold-types", surfaceDir("defold-1.12.4"));
    writeFileSync(path.join(pinnedDir, "sentinel.txt"), "pinned\n");

    const overridden = captureStreams();
    const code = await dispatch(
      ["build", cwd, "--defold-target", "1.13.0", "--json"],
      overridden.io,
      {
        sourceGeneratedDir,
        detectEditorVersion: () => null,
      },
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(overridden.out()) as { materializedSurface: string | null };
    expect(parsed.materializedSurface).toBe(`.defold-types/${surfaceDir("defold-1.13.0")}`);
    expect(readFileSync(path.join(pinnedDir, "sentinel.txt"), "utf8")).toBe("pinned\n");
    expect(existsSync(path.join(pinnedDir, "label.d.ts"))).toBe(true);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("build --defold-target equal to the pin produces no override notice", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.12.4", "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { warnings: string[] };
    expect(parsed.warnings.some((w) => w.includes("overrides the package.json pin"))).toBe(false);
  });

  test("build --defold-target with no pin produces no override notice", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.13.0", "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { warnings: string[] };
    expect(parsed.warnings.some((w) => w.includes("overrides the package.json pin"))).toBe(false);
  });

  test("a pin-key diagnostic and an override notice compose", async () => {
    scaffoldBuildProject({
      "defold-typescript": { "defold-version": "1.9.0", "defold-target": "1.12.4" },
    });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.13.0", "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { warnings: string[] };
    expect(parsed.warnings.some((w) => w.includes("defold-version"))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes("1.13.0") && w.includes("1.12.4"))).toBe(true);
  });

  test("build warns on stderr when the detected editor drifts from a version pin", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => "1.13.0" });

    expect(code).toBe(0);
    expect(err()).toContain("1.13.0");
    expect(err()).toContain("1.12.4");
    expect(err()).toContain("set-target --detected");
  });

  test("build --json folds the drift notice into warnings and adds pinMismatch, resolution unchanged", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      ok: boolean;
      warnings: string[];
      defoldVersion: string;
      defoldVersionSource: string;
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.defoldVersion).toBe("1.12.4");
    expect(parsed.defoldVersionSource).toBe("pin");
    expect(parsed.warnings.some((w) => w.includes("set-target --detected"))).toBe(true);
    expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
  });

  test("build produces no drift notice when the editor matches the pin or is undetected", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });

    const matched = captureStreams();
    const matchCode = await dispatch(["build", cwd, "--json"], matched.io, {
      detectEditorVersion: () => "1.12.4",
    });
    expect(matchCode).toBe(0);
    const matchParsed = JSON.parse(matched.out()) as {
      warnings: string[];
      pinMismatch?: unknown;
    };
    expect(matchParsed.warnings.some((w) => w.includes("set-target --detected"))).toBe(false);
    expect("pinMismatch" in matchParsed).toBe(false);

    const undetected = captureStreams();
    const undetectedCode = await dispatch(["build", cwd, "--json"], undetected.io, {
      detectEditorVersion: () => null,
    });
    expect(undetectedCode).toBe(0);
    const undetectedParsed = JSON.parse(undetected.out()) as {
      warnings: string[];
      pinMismatch?: unknown;
    };
    expect(undetectedParsed.warnings.some((w) => w.includes("set-target --detected"))).toBe(false);
    expect("pinMismatch" in undetectedParsed).toBe(false);
  });

  test("build --defold-target emits only the override notice, not the drift notice", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.13.0", "--json"], io, {
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { warnings: string[]; pinMismatch?: unknown };
    expect(parsed.warnings.some((w) => w.includes("overrides the package.json pin"))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes("set-target --detected"))).toBe(false);
    expect("pinMismatch" in parsed).toBe(false);
  });

  test("build produces no drift notice for a channel pin even when the editor differs", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "stable" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      detectEditorVersion: () => "1.13.0",
      fetchChannelInfo: async () => ({ version: "1.10.0", sha1: "abc123" }),
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { warnings: string[]; pinMismatch?: unknown };
    expect(parsed.warnings.some((w) => w.includes("set-target --detected"))).toBe(false);
    expect("pinMismatch" in parsed).toBe(false);
  });

  test("build --fail-on-drift exits non-zero when the detected editor drifts from the pin", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io } = captureStreams();

    const code = await dispatch(["build", cwd, "--fail-on-drift"], io, {
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(1);
  });

  test("build --fail-on-drift exits 0 when the detected editor matches the pin", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io } = captureStreams();

    const code = await dispatch(["build", cwd, "--fail-on-drift"], io, {
      detectEditorVersion: () => "1.12.4",
    });

    expect(code).toBe(0);
  });

  test("build without the flag still exits 0 on the same drift", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => "1.13.0" });

    expect(code).toBe(0);
    expect(err()).toContain("set-target --detected");
  });

  test("build --fail-on-drift exits 0 for a channel pin even when the editor differs", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "stable" } });
    const { io } = captureStreams();

    const code = await dispatch(["build", cwd, "--fail-on-drift"], io, {
      detectEditorVersion: () => "1.13.0",
      fetchChannelInfo: async () => ({ version: "1.10.0", sha1: "abc123" }),
    });

    expect(code).toBe(0);
  });

  test("build --fail-on-drift writes the same stderr notice as build alone", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });

    const advisory = captureStreams();
    const advisoryCode = await dispatch(["build", cwd], advisory.io, {
      detectEditorVersion: () => "1.13.0",
    });
    const failing = captureStreams();
    const failingCode = await dispatch(["build", cwd, "--fail-on-drift"], failing.io, {
      detectEditorVersion: () => "1.13.0",
    });

    expect(advisoryCode).toBe(0);
    expect(failingCode).toBe(1);
    expect(advisory.err()).toContain("set-target --detected");
    expect(failing.err()).toBe(advisory.err());
  });

  test("build --fail-on-drift --json exits 1 with a byte-identical payload", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    // Both compared runs then find every output current, so `written` agrees.
    await dispatch(["build", cwd, "--json"], captureStreams().io, {
      detectEditorVersion: () => "1.13.0",
    });

    const advisory = captureStreams();
    const advisoryCode = await dispatch(["build", cwd, "--json"], advisory.io, {
      detectEditorVersion: () => "1.13.0",
    });
    const failing = captureStreams();
    const failingCode = await dispatch(["build", cwd, "--fail-on-drift", "--json"], failing.io, {
      detectEditorVersion: () => "1.13.0",
    });

    expect(advisoryCode).toBe(0);
    expect(failingCode).toBe(1);
    expect(failing.out()).toBe(advisory.out());
    const parsed = JSON.parse(failing.out()) as {
      warnings: string[];
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
    expect(parsed.warnings.some((w) => w.includes("set-target --detected"))).toBe(true);
  });

  test("build reports a pin the API registry cannot provide, naming the resolvable targets", async () => {
    expect(registeredTargetVersions()).not.toContain(UNREGISTERED_TARGET);
    scaffoldBuildProject({ "defold-typescript": { "defold-target": UNREGISTERED_TARGET } });
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    expect(err()).toContain(UNREGISTERED_TARGET);
    for (const version of registeredTargetVersions()) {
      expect(err()).toContain(version);
    }
  });

  test("build --json carries the unresolvable-target notice in warnings and states no surface was materialized", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": UNREGISTERED_TARGET } });
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      warnings: string[];
      materializedSurface: string | null;
      unresolvableTarget?: { target: string; available: string[] };
    };
    expect(parsed.warnings.some((w) => w.includes(UNREGISTERED_TARGET))).toBe(true);
    expect(parsed.materializedSurface).toBeNull();
    expect(parsed.unresolvableTarget).toEqual({
      target: UNREGISTERED_TARGET,
      available: registeredTargetVersions(),
    });
    expect(materializedSurfaceEntries()).toEqual([]);
  });

  test("build --fail-on-drift escalates an unresolvable pin and leaves the notice unchanged", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": UNREGISTERED_TARGET } });

    const advisory = captureStreams();
    const advisoryCode = await dispatch(["build", cwd], advisory.io, {
      detectEditorVersion: () => null,
    });
    const failing = captureStreams();
    const failingCode = await dispatch(["build", cwd, "--fail-on-drift"], failing.io, {
      detectEditorVersion: () => null,
    });

    expect(advisoryCode).toBe(0);
    expect(failingCode).toBe(1);
    expect(failing.err()).toBe(advisory.err());
  });

  test("an unresolvable --defold-target override reports the same way and still does not write the pin", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", UNREGISTERED_TARGET], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    // The override notice already names the flag value, so the registry-miss
    // notice is identified by the resolvable targets it lists instead.
    expect(err()).toContain("API registry");
    for (const version of registeredTargetVersions()) {
      expect(err()).toContain(version);
    }
    const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8")) as {
      "defold-typescript": { "defold-target": string };
    };
    expect(pkg["defold-typescript"]["defold-target"]).toBe("1.12.4");
  });

  test("a resolvable pin is unaffected: no notice, surface materialized, tsconfig repointed", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, out, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      warnings: string[];
      materializedSurface: string | null;
      unresolvableTarget?: unknown;
    };
    expect("unresolvableTarget" in parsed).toBe(false);
    expect(parsed.warnings.some((w) => w.includes("API registry"))).toBe(false);
    expect(parsed.materializedSurface).toBe(`.defold-types/${surfaceDir("defold-1.12.4")}`);
    expect(err()).toBe("");
    const tsconfig = JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8")) as {
      compilerOptions: { types?: string[] };
    };
    expect(tsconfig.compilerOptions.types).toContain(surfaceDir("defold-1.12.4"));
  });

  test("watch --fail-on-drift exits non-zero on the same drift the notice reports", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, err } = captureStreams();
    const factory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const code = await dispatch(["watch", cwd, "--fail-on-drift"], io, {
      watcherFactory: factory,
      onWatchStart: (h) => h.stop(),
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(1);
    expect(err()).toContain("set-target --detected");
  });

  test("watch warns on stderr once at startup when the detected editor drifts from a version pin", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    writeFileSync(path.join(cwd, "main.script"), "");
    const resolveOpts = multiKindRefDocResolveOpts();
    const { io, err } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const code = await dispatch(["watch", cwd], io, {
      watcherFactory: main,
      resolveOpts,
      refDocRegistry: [multiKindRefDocTarget()],
      onWatchStart: (h) => h.stop(),
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(0);
    const stderr = err();
    expect(stderr).toContain("1.13.0");
    expect(stderr).toContain("1.12.4");
    expect(stderr).toContain("set-target --detected");
    // Once at startup, never repeated on rebuilds.
    expect(stderr.split("set-target --detected").length - 1).toBe(1);

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("watch --json surfaces the drift notice and pinMismatch on its start event exactly once", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, out } = captureStreams();
    const factory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      watcherFactory: factory,
      onWatchStart,
      detectEditorVersion: () => "1.13.0",
    });

    const handle = await ready;
    await handle.waitForIdle();
    handle.stop();
    const code = await result;

    expect(code).toBe(0);
    const lines = out().trimEnd().split("\n");
    const start = JSON.parse(lines[0] as string) as {
      event: string;
      warnings?: string[];
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(start.event).toBe("start");
    expect(start.warnings?.some((w) => w.includes("set-target --detected"))).toBe(true);
    expect(start.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
    // The notice rides `start` alone — exactly once across the whole stream.
    expect(out().split("set-target --detected").length - 1).toBe(1);
  });

  // The watch attaches to the injected editor on its first discovery, which is
  // after dispatch's startup version check: that is the late editor.
  async function watchLateEditor(
    args: readonly string[],
    lateVersion: string | null,
    internals: Parameters<typeof dispatch>[2] = {},
  ) {
    const streams = captureStreams();
    const editor = makeEditorClient("http://localhost:7777");
    const factory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    let probes = 0;
    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, ...args], streams.io, {
      watcherFactory: factory,
      onWatchStart,
      editorClient: editor.client,
      runningEditorVersion: async () => {
        probes += 1;
        return lateVersion;
      },
      ...internals,
    });
    const handle = await ready;
    await handle.waitForIdle();
    handle.stop();
    const code = await result;
    return {
      code,
      out: streams.out(),
      err: streams.err(),
      probes,
      resolves: editor.resolveCount(),
    };
  }

  test("watch reports a pin mismatch for an editor attached after startup", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });

    const run = await watchLateEditor(["--fail-on-drift"], "1.13.0", {
      detectEditorVersion: () => null,
    });

    expect(run.code).toBe(0);
    expect(run.probes).toBe(1);
    expect(run.err).toContain(
      `defold-typescript watch: warning: ${describeDetectedPinMismatch("1.13.0", "1.12.4")[0]}`,
    );
    expect(run.err.split("set-target --detected").length - 1).toBe(1);
  });

  test("watch --json reports a late editor's pin mismatch as one editorVersion event", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });

    const run = await watchLateEditor(["--json"], "1.13.0", { detectEditorVersion: () => null });

    expect(run.code).toBe(0);
    const events = run.out
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((event) => event.command === "watch");
    const start = events.find((event) => event.event === "start");
    expect(start !== undefined && "pinMismatch" in start).toBe(false);
    expect(events.filter((event) => event.event === "editorVersion")).toEqual([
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
    expect(run.err).not.toContain("set-target --detected");
  });

  test("a late editor matching startup's detected version prints nothing", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });

    const run = await watchLateEditor([], "1.13.0", { detectEditorVersion: () => "1.13.0" });

    expect(run.code).toBe(0);
    expect(run.probes).toBe(1);
    expect(run.err.split("set-target --detected").length - 1).toBe(1);
  });

  test("an inferred target names the late editor and asks for a restart", async () => {
    scaffoldBuildProject();
    const lateVersion = "9.9.9";
    expect(lateVersion).not.toBe(CURRENT_STABLE_DEFOLD_VERSION);

    const run = await watchLateEditor([], lateVersion, { detectEditorVersion: () => null });

    expect(run.code).toBe(0);
    expect(run.err).toContain(
      `defold-typescript watch: warning: the Defold editor at http://localhost:7777 runs ${lateVersion}, but this watch resolved its API surface for ${CURRENT_STABLE_DEFOLD_VERSION}; restart watch to follow the editor.`,
    );
  });

  test("a channel pin and a --defold-target override never probe the late editor", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "stable" } });
    const channel = await watchLateEditor([], "1.13.0", {
      detectEditorVersion: () => null,
      fetchChannelInfo: async () => ({ version: CURRENT_STABLE_DEFOLD_VERSION, sha1: "abc123" }),
    });
    expect(channel.code).toBe(0);
    expect(channel.resolves).toBeGreaterThan(0);
    expect(channel.probes).toBe(0);

    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const override = await watchLateEditor(["--defold-target", "1.12.4"], "1.13.0", {
      detectEditorVersion: () => null,
    });
    expect(override.code).toBe(0);
    expect(override.resolves).toBeGreaterThan(0);
    expect(override.probes).toBe(0);
  });

  test("a startup version read from the running editor is not probed again on first attach", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    mkdirSync(path.join(cwd, ".internal"), { recursive: true });
    writeFileSync(path.join(cwd, EDITOR_PORT_FILE), "58433");

    const run = await watchLateEditor([], "1.13.0", {
      probeEditor: async () => ({
        version: "1.13.0",
        probed: [{ path: path.join(cwd, EDITOR_PORT_FILE), reason: "found" }],
      }),
    });

    expect(run.code).toBe(0);
    expect(run.resolves).toBeGreaterThan(0);
    expect(run.probes).toBe(0);
    expect(run.err.split("set-target --detected").length - 1).toBe(1);
  });

  test("watch carries the unresolvable-target notice on stderr and its --json start event", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": UNREGISTERED_TARGET } });
    const plain = captureStreams();
    const plainFactory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const plainCode = await dispatch(["watch", cwd], plain.io, {
      watcherFactory: plainFactory,
      onWatchStart: (h) => h.stop(),
      detectEditorVersion: () => null,
    });

    expect(plainCode).toBe(0);
    expect(plain.err()).toContain("the API registry cannot provide");

    const jsonRun = captureStreams();
    const jsonFactory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], jsonRun.io, {
      watcherFactory: jsonFactory,
      onWatchStart,
      detectEditorVersion: () => null,
    });
    const handle = await ready;
    await handle.waitForIdle();
    handle.stop();

    expect(await result).toBe(0);
    const start = JSON.parse(jsonRun.out().trimEnd().split("\n")[0] as string) as {
      event: string;
      warnings?: string[];
    };
    expect(start.event).toBe("start");
    expect(start.warnings?.some((w) => w.includes("the API registry cannot provide"))).toBe(true);
  });

  test("watch stays silent when the editor matches the pin or the pin is a channel", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    const matched = captureStreams();
    const matchFactory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    const matchCode = await dispatch(["watch", cwd, "--json"], matched.io, {
      watcherFactory: matchFactory,
      onWatchStart: (h) => h.stop(),
      detectEditorVersion: () => "1.12.4",
    });
    expect(matchCode).toBe(0);
    expect(matched.out()).not.toContain("set-target --detected");
    expect(matched.out()).not.toContain("pinMismatch");

    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "stable" } }, null, 2)}\n`,
    );
    const channel = captureStreams();
    const channelFactory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    const channelCode = await dispatch(["watch", cwd, "--json"], channel.io, {
      watcherFactory: channelFactory,
      onWatchStart: (h) => h.stop(),
      detectEditorVersion: () => "1.13.0",
      fetchChannelInfo: async () => ({ version: "1.10.0", sha1: "abc123" }),
    });
    expect(channelCode).toBe(0);
    expect(channel.out()).not.toContain("set-target --detected");
    expect(channel.out()).not.toContain("pinMismatch");
  });

  test("build --json with a version target reports a null channel and sha", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldChannel: string | null; defoldSha: string | null };
    expect(parsed.defoldChannel).toBeNull();
    expect(parsed.defoldSha).toBeNull();
  });

  test("build --json reports defoldVersion alongside a null channel for the default target", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string; defoldChannel: string | null };
    expect(parsed.defoldVersion).toBe(CURRENT_STABLE_DEFOLD_VERSION);
    expect(parsed.defoldChannel).toBeNull();
  });

  test("init --json reports a null channel and sha for the default version target", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out } = captureStreams();

    const code = dispatch(["init", cwd, "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldChannel: string | null; defoldSha: string | null };
    expect(parsed.defoldChannel).toBeNull();
    expect(parsed.defoldSha).toBeNull();
    const pkgPath = path.join(cwd, "package.json");
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
        "defold-typescript"?: Record<string, unknown>;
      };
      expect(pkg["defold-typescript"]?.channel).toBeUndefined();
    }
  });

  test("build --defold-version is rejected with a pointer to --defold-target", async () => {
    scaffoldBuildProject();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-version", "1.12.4"], io);

    expect(code).toBe(1);
    expect(err()).toContain("--defold-target");
  });

  test("build --channel is rejected with a pointer to --defold-target", async () => {
    scaffoldBuildProject();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--channel", "beta"], io);

    expect(code).toBe(1);
    expect(err()).toContain("--defold-target");
  });

  test("build --json --defold-version rejection reports the error in the JSON envelope", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-version=1.12.4", "--json"], io);

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as { ok: boolean; error: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain("--defold-target");
  });

  describe("build-only editor flags", () => {
    function buildFlagLine(flag: string): string {
      return `${flag} is a build flag; use: defold-typescript build ${flag}`;
    }

    function recordingRunInternals(spawned: string[][]) {
      const projectc = path.join(cwd, "build/default/game.projectc");
      const engine = path.join(cwd, "build/x86_64-linux/dmengine");
      return {
        platform: "linux" as const,
        arch: "x64" as const,
        probe: (p: string) => p === projectc || p === engine,
        spawn: (argv: string[]) => {
          spawned.push(argv);
          return { kill: () => {}, exited: Promise.resolve(0) };
        },
        copyAside: (p: string) => p,
        chmod: () => {},
      };
    }

    test("run --editor-run is rejected before the engine spawns", async () => {
      const spawned: string[][] = [];
      const { io, err } = captureStreams();

      const code = await dispatch(["run", cwd, "--editor-run"], io, {
        detectEditorVersion: () => null,
        runInternals: recordingRunInternals(spawned),
      });

      expect(code).toBe(1);
      expect(err()).toContain(buildFlagLine("--editor-run"));
      expect(spawned).toEqual([]);
    });

    test("watch --editor-compile starts the watch with the compile loop on", async () => {
      scaffoldBuildProject();
      const editor = makeEditorClient();
      let compiles = 0;
      const client: WatchEditorClient = {
        ...editor.client,
        compile() {
          compiles += 1;
          return Promise.resolve({ outcome: "compiled", result: { success: true, issues: [] } });
        },
      };
      let watchers = 0;
      const factory: WatcherFactory = (_srcDir, _onEvent): Watcher => {
        watchers++;
        return { close() {} };
      };
      const { io, err } = captureStreams();
      const { onWatchStart, ready } = watchHandle();

      const result = dispatch(["watch", cwd, "--editor-compile"], io, {
        watcherFactory: factory,
        onWatchStart,
        editorClient: client,
        detectEditorVersion: () => null,
        runningEditorVersion: async () => null,
      });
      const handle = await Promise.race([
        ready,
        Promise.resolve(result).then((code) => {
          throw new Error(`watch exited with ${code} before it started: ${err()}`);
        }),
      ]);
      await handle.waitForIdle();
      handle.stop();

      expect(await result).toBe(0);
      expect(err()).not.toContain("--editor-compile");
      expect(watchers).toBeGreaterThan(0);
      // The newly attached editor is asked once, which only a forwarded flag does.
      expect(compiles).toBe(1);
    });

    test.each(["--editor-run", "--editor-focus"])(
      "watch %s is rejected before a watcher starts",
      async (flag) => {
        scaffoldBuildProject();
        let watchers = 0;
        const factory: WatcherFactory = (_srcDir, _onEvent): Watcher => {
          watchers++;
          return { close() {} };
        };
        const { io, err } = captureStreams();

        const code = await dispatch(["watch", cwd, flag], io, {
          watcherFactory: factory,
          onWatchStart: (handle) => handle.stop(),
          detectEditorVersion: () => null,
        });

        expect(code).toBe(1);
        expect(err()).toContain(buildFlagLine(flag));
        expect(watchers).toBe(0);
      },
    );

    test("run --editor-compile names it as a build or watch flag", async () => {
      const spawned: string[][] = [];
      const { io, err } = captureStreams();

      const code = await dispatch(["run", cwd, "--editor-compile"], io, {
        detectEditorVersion: () => null,
        runInternals: recordingRunInternals(spawned),
      });

      expect(code).toBe(1);
      expect(err()).toContain(
        "--editor-compile is a build or watch flag; use: defold-typescript build --editor-compile or defold-typescript watch --editor-compile",
      );
      expect(spawned).toEqual([]);
    });

    test("scene-types --editor-focus is rejected", async () => {
      const { io, err } = captureStreams();

      const code = await dispatch(["scene-types", cwd, "--editor-focus"], io);

      expect(code).toBe(1);
      expect(err()).toContain(buildFlagLine("--editor-focus"));
    });

    test("a bare --editor-run with no command is rejected", async () => {
      const { io, err } = captureStreams();

      const code = await dispatch(["--editor-run"], io);

      expect(code).toBe(1);
      expect(err()).toContain(buildFlagLine("--editor-run"));
    });

    test("run --editor-run --json reports the rejection in the JSON envelope", async () => {
      const spawned: string[][] = [];
      const { io, out, err } = captureStreams();

      const code = await dispatch(["run", cwd, "--editor-run", "--json"], io, {
        detectEditorVersion: () => null,
        runInternals: recordingRunInternals(spawned),
      });

      expect(code).toBe(1);
      const parsed = JSON.parse(out()) as { ok: boolean; error: string };
      expect(parsed.ok).toBe(false);
      expect(parsed.error).toContain("--editor-run");
      expect(err()).toBe("");
      expect(spawned).toEqual([]);
    });
  });

  test("build --defold-target with a fixed version reports version with null channel and sha", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.12.4", "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      defoldVersion: string;
      defoldChannel: string | null;
      defoldSha: string | null;
      materializedSurface: string | null;
    };
    expect(parsed.defoldVersion).toBe("1.12.4");
    expect(parsed.defoldChannel).toBeNull();
    expect(parsed.defoldSha).toBeNull();
    expect(parsed.materializedSurface).toBe(`.defold-types/${surfaceDir("defold-1.12.4")}`);
    const camera = readFileSync(
      path.join(cwd, ".defold-types", surfaceDir("defold-1.12.4"), "camera.d.ts"),
      "utf8",
    );
    expect(camera).toContain('from "./core-types"');
    expect(camera).not.toContain("get_orthographic_auto_zoom");
  });

  test("init --json reports the seeded current-stable defoldVersion", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out } = captureStreams();

    const code = dispatch(["init", cwd, "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string };
    expect(parsed.defoldVersion).toBe(CURRENT_STABLE_DEFOLD_VERSION);
  });

  test("build --json with no pin reports the installed-editor detection when no flag/pin", async () => {
    scaffoldBuildProject();
    const resolveOpts = labelRefDocResolveOpts();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      detectEditorVersion: () => "1.9.8",
      resolveOpts,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string; defoldVersionSource: string };
    expect(parsed.defoldVersion).toBe("1.9.8");
    expect(parsed.defoldVersionSource).toBe("detected");

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("init --json with no pin reports the installed-editor detection when no flag/pin", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out } = captureStreams();

    const code = dispatch(["init", cwd, "--json"], io, {
      detectEditorVersion: () => "1.9.8",
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string; defoldVersionSource: string };
    expect(parsed.defoldVersion).toBe("1.9.8");
    expect(parsed.defoldVersionSource).toBe("detected");
  });

  test("build --defold-target overrides the installed-editor detection (source: flag)", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.11.0", "--json"], io, {
      detectEditorVersion: () => "1.9.8",
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string; defoldVersionSource: string };
    expect(parsed.defoldVersion).toBe("1.11.0");
    expect(parsed.defoldVersionSource).toBe("flag");
  });

  test("build --json with no pin and no detection reports source: default", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string; defoldVersionSource: string };
    expect(parsed.defoldVersion).toBe(CURRENT_STABLE_DEFOLD_VERSION);
    expect(parsed.defoldVersionSource).toBe("default");
  });

  test("build --json with no pin reports the current-stable apiSurface", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string; apiSurface: string | null };
    expect(parsed.defoldVersion).toBe(CURRENT_STABLE_DEFOLD_VERSION);
    expect(parsed.apiSurface).toBe(CURRENT_STABLE_SURFACE_ID);
  });

  test("build --defold-target with no pre-baked surface reports apiSurface null", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.10.0", "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { apiSurface: string | null };
    expect(parsed.apiSurface).toBeNull();
  });

  test("init --json reports the current-stable apiSurface", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out } = captureStreams();

    const code = dispatch(["init", cwd, "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { apiSurface: string | null };
    expect(parsed.apiSurface).toBe(CURRENT_STABLE_SURFACE_ID);
  });

  test("init --json carries no scriptKind field even for a single-gui_script project", () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(path.join(cwd, "hud.gui_script"), "");
    const { io, out } = captureStreams();

    const code = dispatch(["init", cwd, "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as Record<string, unknown>;
    expect("scriptKind" in parsed).toBe(false);
  });

  test("build --json materializes the selected surface and reports the dir", async () => {
    scaffoldBuildProject();
    const pkgRoot = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-pkg-"));
    const sourceGeneratedDir = path.join(pkgRoot, "generated");
    const pkgSrcDir = path.join(pkgRoot, "src");
    mkdirSync(sourceGeneratedDir, { recursive: true });
    mkdirSync(pkgSrcDir, { recursive: true });
    writeFileSync(path.join(sourceGeneratedDir, "label.d.ts"), "declare const __label: unknown;\n");
    writeFileSync(path.join(pkgSrcDir, "msg-overloads.d.ts"), "export {};\n");
    writeFileSync(path.join(pkgSrcDir, "go-overloads.d.ts"), "export {};\n");
    writeFileSync(path.join(pkgSrcDir, "core-types.ts"), "export interface Hash {}\n");
    writeFileSync(
      path.join(pkgSrcDir, "engine-globals.d.ts"),
      'import type * as Core from "./core-types";\ndeclare global {\n  type Hash = Core.Hash;\n}\nexport {};\n',
    );

    const { io, out } = captureStreams();
    const code = await dispatch(["build", cwd, "--json"], io, {
      sourceGeneratedDir,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { materializedSurface: string | null };
    expect(parsed.materializedSurface).toBe(
      `.defold-types/${surfaceDir(CURRENT_STABLE_SURFACE_ID)}`,
    );
    const pinnedDir = path.join(cwd, ".defold-types", surfaceDir(CURRENT_STABLE_SURFACE_ID));
    expect(existsSync(path.join(pinnedDir, "label.d.ts"))).toBe(true);
    expect(existsSync(path.join(pinnedDir, "engine-globals.d.ts"))).toBe(true);
    expect(readFileSync(path.join(pinnedDir, "index.d.ts"), "utf8")).toContain(
      'import "./engine-globals";',
    );

    rmSync(pkgRoot, { recursive: true, force: true });
  });

  test("build --json on a single-.script project keeps the full surface and no scriptKind", async () => {
    scaffoldBuildProject();
    writeFileSync(path.join(cwd, "main.script"), "");
    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    for (const mod of ["label", "gui", "render"]) {
      writeFileSync(
        path.join(sourceGeneratedDir, `${mod}.d.ts`),
        `declare const __${mod}: unknown;\n`,
      );
    }

    const { io, out } = captureStreams();
    const code = await dispatch(["build", cwd, "--json"], io, {
      sourceGeneratedDir,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as Record<string, unknown>;
    expect("scriptKind" in parsed).toBe(false);

    const index = readFileSync(
      path.join(cwd, ".defold-types", surfaceDir(CURRENT_STABLE_SURFACE_ID), "index.d.ts"),
      "utf8",
    );
    expect(index).toContain('"./gui"');
    expect(index).toContain('"./render"');
    expect(index).toContain('"./label"');

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("build --json on a mixed-kind project keeps the full surface and no scriptKind", async () => {
    scaffoldBuildProject();
    writeFileSync(path.join(cwd, "main.script"), "");
    writeFileSync(path.join(cwd, "hud.gui_script"), "");
    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    for (const mod of ["label", "gui", "render"]) {
      writeFileSync(
        path.join(sourceGeneratedDir, `${mod}.d.ts`),
        `declare const __${mod}: unknown;\n`,
      );
    }

    const { io, out } = captureStreams();
    const code = await dispatch(["build", cwd, "--json"], io, {
      sourceGeneratedDir,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as Record<string, unknown>;
    expect("scriptKind" in parsed).toBe(false);

    const index = readFileSync(
      path.join(cwd, ".defold-types", surfaceDir(CURRENT_STABLE_SURFACE_ID), "index.d.ts"),
      "utf8",
    );
    expect(index).toContain('"./gui"');
    expect(index).toContain('"./render"');
    expect(index).toContain('"./label"');

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("build --json on a mixed-kind project writes no per-directory wall tsconfigs", async () => {
    scaffoldBuildProject();
    rmSync(path.join(cwd, "src", "main.ts"));
    mkdirSync(path.join(cwd, "src", "ui"), { recursive: true });
    mkdirSync(path.join(cwd, "src", "render"), { recursive: true });
    writeFileSync(
      path.join(cwd, "src", "ui", "hud.ts"),
      'import { defineGuiScript } from "@defold-typescript/types";\nexport default defineGuiScript({});\n',
    );
    writeFileSync(
      path.join(cwd, "src", "render", "cam.ts"),
      'import { defineRenderScript } from "@defold-typescript/types";\nexport default defineRenderScript({});\n',
    );
    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    for (const mod of ["label", "gui", "render"]) {
      writeFileSync(
        path.join(sourceGeneratedDir, `${mod}.d.ts`),
        `declare const __${mod}: unknown;\n`,
      );
    }

    const { io, out } = captureStreams();
    const code = await dispatch(["build", cwd, "--json"], io, { sourceGeneratedDir });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as Record<string, unknown>;
    expect("scriptKind" in parsed).toBe(false);
    expect("directoryWalls" in parsed).toBe(false);
    expect(existsSync(path.join(cwd, "src/ui/tsconfig.json"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/render/tsconfig.json"))).toBe(false);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("build does not mutate root tsconfig wall wiring written by hand", async () => {
    scaffoldBuildProject();
    rmSync(path.join(cwd, "src", "main.ts"));
    mkdirSync(path.join(cwd, "src", "ui"), { recursive: true });
    writeFileSync(
      path.join(cwd, "src", "ui", "hud.ts"),
      'import { defineGuiScript } from "@defold-typescript/types/gui-script";\nexport default defineGuiScript({});\n',
    );
    // A manually-written wall: root tsconfig carries the exclude and src/ui has
    // its own standalone tsconfig. A build must leave all of it intact.
    const rootTsconfig = {
      compilerOptions: { strict: true, types: ["@defold-typescript/types"] },
      include: ["src/**/*.ts"],
      exclude: ["src/ui"],
    };
    writeFileSync(path.join(cwd, "tsconfig.json"), `${JSON.stringify(rootTsconfig, null, 2)}\n`);
    const wallTsconfig = expectedWallTsconfig("@defold-typescript/types/gui-script");
    writeFileSync(
      path.join(cwd, "src", "ui", "tsconfig.json"),
      `${JSON.stringify(wallTsconfig, null, 2)}\n`,
    );

    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    for (const mod of ["label", "gui", "render"]) {
      writeFileSync(
        path.join(sourceGeneratedDir, `${mod}.d.ts`),
        `declare const __${mod}: unknown;\n`,
      );
    }

    const { io } = captureStreams();
    const code = await dispatch(["build", cwd, "--json"], io, { sourceGeneratedDir });

    expect(code).toBe(0);
    const root = JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8")) as {
      exclude?: string[];
      include?: string[];
    };
    expect(root.exclude).toEqual(["src/ui"]);
    expect(root.include).toEqual(["src/**/*.ts"]);
    expect(JSON.parse(readFileSync(path.join(cwd, "src/ui/tsconfig.json"), "utf8"))).toEqual(
      wallTsconfig,
    );

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("build --json on a pinned unavailable version reports materializedSurface null", async () => {
    scaffoldBuildProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "1.10.0", "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { materializedSurface: string | null };
    expect(parsed.materializedSurface).toBeNull();
    expect(materializedSurfaceEntries()).toEqual([]);
  });

  test("build --json on a pinned ref-doc version generates the surface on the fly", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.9.8" } });
    const resolveOpts = labelRefDocResolveOpts();
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { resolveOpts });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { materializedSurface: string | null };
    expect(parsed.materializedSurface).toBe(`.defold-types/${surfaceDir("defold-1.9.8")}`);

    const dir = path.join(cwd, ".defold-types", surfaceDir("defold-1.9.8"));
    expect(existsSync(path.join(dir, "label.d.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "index.d.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "package.json"))).toBe(true);
    expect(existsSync(path.join(dir, "engine-globals.d.ts"))).toBe(true);
    expect(readFileSync(path.join(dir, "index.d.ts"), "utf8")).toContain(
      'import "./engine-globals";',
    );

    const tsconfig = JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8")) as {
      compilerOptions: { typeRoots: string[]; types: string[] };
    };
    expect(tsconfig.compilerOptions.typeRoots).toEqual([".defold-types"]);
    expect(tsconfig.compilerOptions.types).toEqual([surfaceDir("defold-1.9.8")]);

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("build --defold-target beta materializes the ref-doc surface off the resolved head", async () => {
    scaffoldBuildProject();
    const base = labelRefDocResolveOpts();
    let downloadedUrl: string | undefined;
    let infoChannel: string | undefined;
    const resolveOpts = {
      cacheDir: base.cacheDir,
      readZip: base.readZip,
      fetchChannelInfo: async (channel: "stable" | "beta" | "alpha") => {
        infoChannel = channel;
        return { version: "1.9.8", sha1: "deadbeef" };
      },
      download: async (url: string): Promise<Uint8Array> => {
        downloadedUrl = url;
        return new TextEncoder().encode("beta-bytes");
      },
    };
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--defold-target", "beta", "--json"], io, {
      resolveOpts,
    });

    expect(code).toBe(0);
    expect(infoChannel).toBe("beta");
    expect(downloadedUrl).toContain("/archive/beta/deadbeef/");
    const parsed = JSON.parse(out()) as {
      materializedSurface: string | null;
      defoldVersion: string;
      defoldChannel: string | null;
      defoldSha: string | null;
    };
    expect(parsed.materializedSurface).toBe(`.defold-types/${surfaceDir("defold-1.9.8")}`);
    expect(parsed.defoldVersion).toBe("1.9.8");
    expect(parsed.defoldChannel).toBe("beta");
    expect(parsed.defoldSha).toBe("deadbeef");

    rmSync(base.cacheDir, { recursive: true, force: true });
  });

  test("build --json at current-stable still uses the pre-baked copy path", async () => {
    scaffoldBuildProject();
    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    writeFileSync(path.join(sourceGeneratedDir, "label.d.ts"), "declare const __label: unknown;\n");
    let downloadCalled = false;
    const resolveOpts = {
      cacheDir: mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ref-doc-")),
      download: async (): Promise<Uint8Array> => {
        downloadCalled = true;
        throw new Error("ref-doc resolution must not run for current-stable");
      },
    };
    const { io, out } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      sourceGeneratedDir,
      resolveOpts,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { materializedSurface: string | null };
    expect(parsed.materializedSurface).toBe(
      `.defold-types/${surfaceDir(CURRENT_STABLE_SURFACE_ID)}`,
    );
    expect(downloadCalled).toBe(false);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("build --json on a ref-doc version whose generation fails reports null and exits 0", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.9.8" } });
    const emptyCache = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ref-doc-"));
    const resolveOpts = { cacheDir: emptyCache, download: noDownload };
    const { io, out, err } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, { resolveOpts });

    expect(code).toBe(0);
    expect(err()).toBe("");
    const parsed = JSON.parse(out()) as { materializedSurface: string | null };
    expect(parsed.materializedSurface).toBeNull();
    expect(materializedSurfaceEntries()).toEqual([]);

    rmSync(emptyCache, { recursive: true, force: true });
  });

  test("build keeps the full pinned ref-doc surface for a single-.script project", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.9.8" } });
    writeFileSync(path.join(cwd, "main.script"), "");
    const resolveOpts = multiKindRefDocResolveOpts();
    const { io } = captureStreams();

    const code = await dispatch(["build", cwd, "--json"], io, {
      resolveOpts,
      refDocRegistry: [multiKindRefDocTarget()],
    });

    expect(code).toBe(0);
    const dir = path.join(cwd, ".defold-types", surfaceDir("defold-1.9.8"));
    expect(existsSync(path.join(dir, "sprite.d.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "gui.d.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "render.d.ts"))).toBe(true);

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("watch keeps the full pinned ref-doc surface at startup for a single-.script project", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-target": "1.9.8" } });
    writeFileSync(path.join(cwd, "main.script"), "");
    const resolveOpts = multiKindRefDocResolveOpts();

    const { io, err } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const result = dispatch(["watch", cwd], io, {
      watcherFactory: main,
      resolveOpts,
      refDocRegistry: [multiKindRefDocTarget()],
      onWatchStart: (h) => h.stop(),
      detectEditorVersion: () => null,
    });

    const code = await result;
    expect(code).toBe(0);
    expect(failureOutput(err())).toBe("");

    const dir = path.join(cwd, ".defold-types", surfaceDir("defold-1.9.8"));
    expect(existsSync(path.join(dir, "sprite.d.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "gui.d.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "render.d.ts"))).toBe(true);

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  test("watch returns a Promise<number> resolving to 0 on graceful stop", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");

    const { io, out, err } = captureStreams();

    const factory: WatcherFactory = (_srcDir, _onEvent): Watcher => ({
      close() {},
    });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      watcherFactory: factory,
      onWatchStart,
    });

    expect(result).toBeInstanceOf(Promise);
    const captured = await ready;
    await captured.waitForIdle();
    captured.stop();
    const code = await result;

    expect(code).toBe(0);
    expect(failureOutput(err())).toBe("");
    expect(out()).toMatch(/wrote 1 files/);
  });

  test("watch --json threads json into runWatch and streams a build NDJSON line", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");

    const { io, out, err } = captureStreams();

    const factory: WatcherFactory = (_srcDir, _onEvent): Watcher => ({
      close() {},
    });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      watcherFactory: factory,
      onWatchStart,
    });

    const captured = await ready;
    await captured.waitForIdle();
    captured.stop();
    await result;

    expect(err()).toBe("");
    const lines = out().trimEnd().split("\n");
    const start = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(start).toEqual({ command: "watch", event: "start", ok: true, written: [] });
    // The declaration is regenerated before the initial build, which checks
    // against it.
    const events = lines
      .slice(1, 4)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .map(({ command, event }) => [command, event]);
    expect(events).toEqual([
      ["scene-types", undefined],
      ["watch", "sceneTypes"],
      ["watch", "build"],
    ]);
    const build = JSON.parse(lines[3] as string) as Record<string, unknown>;
    expect(build.ok).toBe(true);
  });

  test("watch --hot-reload posts one reload through the injected editor client", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");

    const { io } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const factory: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const editor = makeEditorClient();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--hot-reload"], io, {
      debounceMs: 5,
      watcherFactory: factory,
      editorClient: editor.client,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();
    const afterStartup = editor.posts.length;

    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 2;\n");
    triggerMain?.("change", "src/main.ts");
    await handle.waitForIdle();

    expect(editor.posts.slice(afterStartup)).toEqual(["hot-reload"]);

    handle.stop();
    await result;
  });

  test("watch without --hot-reload reads the editor but posts nothing to it", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");

    const { io } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const factory: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const editor = makeEditorClient();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: factory,
      editorClient: editor.client,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 2;\n");
    triggerMain?.("change", "src/main.ts");
    await handle.waitForIdle();

    expect(editor.posts).toEqual([]);
    expect(editor.resolveCount()).toBeGreaterThan(0);

    handle.stop();
    await result;
  });

  test("watch keeps the full materialized surface at startup for a single-.script project", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");
    writeFileSync(path.join(cwd, "main.script"), "");

    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    for (const mod of ["label", "gui", "render"]) {
      writeFileSync(
        path.join(sourceGeneratedDir, `${mod}.d.ts`),
        `declare const __${mod}: unknown;\n`,
      );
    }

    const { io, err } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();

    const index = readFileSync(
      path.join(cwd, ".defold-types", surfaceDir(CURRENT_STABLE_SURFACE_ID), "index.d.ts"),
      "utf8",
    );
    expect(index).toContain('"./gui"');
    expect(index).toContain('"./render"');
    expect(index).toContain('"./label"');

    handle?.stop();
    const code = await result;
    expect(code).toBe(0);
    expect(failureOutput(err())).toBe("");

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("watch keeps the full surface when a .gui_script is added mid-session", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");

    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    for (const mod of ["label", "gui", "render"]) {
      writeFileSync(
        path.join(sourceGeneratedDir, `${mod}.d.ts`),
        `declare const __${mod}: unknown;\n`,
      );
    }

    const { io } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    let triggerComponent: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const component: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerComponent = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();

    const indexPath = path.join(
      cwd,
      ".defold-types",
      surfaceDir(CURRENT_STABLE_SURFACE_ID),
      "index.d.ts",
    );
    expect(readFileSync(indexPath, "utf8")).toContain('"./render"');

    writeFileSync(path.join(cwd, "hud.gui_script"), "");
    triggerComponent?.("rename", "hud.gui_script");
    await handle?.waitForIdle();

    const index = readFileSync(indexPath, "utf8");
    expect(index).toContain('"./gui"');
    expect(index).toContain('"./render"');
    expect(index).toContain('"./label"');

    handle?.stop();
    const code = await result;
    expect(code).toBe(0);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("watch on a mixed-kind project writes no per-directory wall tsconfigs", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(path.join(srcDir, "ui"), { recursive: true });
    mkdirSync(path.join(srcDir, "render"), { recursive: true });
    writeFileSync(
      path.join(srcDir, "ui", "hud.ts"),
      'import { defineGuiScript } from "@defold-typescript/types";\nexport default defineGuiScript({});\n',
    );
    writeFileSync(
      path.join(srcDir, "render", "cam.ts"),
      'import { defineRenderScript } from "@defold-typescript/types";\nexport default defineRenderScript({});\n',
    );

    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    for (const mod of ["label", "gui", "render"]) {
      writeFileSync(
        path.join(sourceGeneratedDir, `${mod}.d.ts`),
        `declare const __${mod}: unknown;\n`,
      );
    }

    const { io } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    expect(existsSync(path.join(cwd, "src/ui/tsconfig.json"))).toBe(false);
    expect(existsSync(path.join(cwd, "src/render/tsconfig.json"))).toBe(false);

    handle?.stop();
    const code = await result;
    expect(code).toBe(0);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("watch resolves to 1 and writes stderr when the initial build throws", async () => {
    const { io, out, err } = captureStreams();
    let opened = false;
    const factory: WatcherFactory = (_srcDir, _onEvent): Watcher => {
      opened = true;
      return { close() {} };
    };

    const result = dispatch(["watch", cwd], io, { watcherFactory: factory });
    expect(result).toBeInstanceOf(Promise);
    const code = await result;

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toMatch(/tsconfig\.json/);
    expect(opened).toBe(false);
  });

  test("watch re-resolves the extension surface when game.project changes", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");
    writeFileSync(path.join(cwd, "main.script"), "");

    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    writeFileSync(path.join(sourceGeneratedDir, "label.d.ts"), `declare const __label: unknown;\n`);

    const url = "https://example.com/alpha.zip";
    writeFileSync(path.join(cwd, "game.project"), `[project]\ndependencies#0 = ${url}\n`);

    const { io, err } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const main: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      detectEditorVersion: () => null,
      resolveInternals: {
        libraryDataDir: null,
        cacheDir,
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: (zipPath: string) => {
          if (path.basename(path.dirname(zipPath)) !== extensionArchiveKey(url)) {
            throw new Error(`no fake archive for ${zipPath}`);
          }
          return {
            entries: () => ["ext/api/alpha.script_api"],
            comment: () => "",
            bytes: () => new Uint8Array(0),
            read: () => ALPHA,
          };
        },
      },
      onWatchStart,
    });

    const handle = await ready;
    await handle?.waitForIdle();

    const extPath = path.join(cwd, ".defold-types", "extensions", "alpha.d.ts");
    expect(existsSync(extPath)).toBe(false);

    writeFileSync(path.join(cwd, "game.project"), `[project]\ndependencies#0 = ${url}\n`);
    triggerMain?.("change", "game.project");
    await handle?.waitForIdle();

    expect(existsSync(extPath)).toBe(true);
    const contents = readFileSync(extPath, "utf8");
    expect(contents).toContain("do_alpha");

    expect(failureOutput(err())).toBe("");

    handle?.stop();
    const code = await result;
    expect(code).toBe(0);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
    rmSync(cacheDir, { recursive: true, force: true });
  });

  test("watch prints an invalid lockfile's error and resolves again once it is fixed", async () => {
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src", "main.ts"), "export const a = 1;\n");
    writeFileSync(path.join(cwd, "main.script"), "");
    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    writeFileSync(path.join(sourceGeneratedDir, "label.d.ts"), "declare const __label: unknown;\n");
    const url = "https://example.com/alpha.zip";
    writeFileSync(path.join(cwd, "game.project"), `[project]\ndependencies#0 = ${url}\n`);
    const lockPath = path.join(cwd, PROJECT_LOCK_FILE);
    writeFileSync(lockPath, "<<<<<<< HEAD\n");

    const { io, err } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const main: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      detectEditorVersion: () => null,
      resolveInternals: {
        libraryDataDir: null,
        cacheDir,
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: () => ({
          entries: () => ["ext/api/alpha.script_api"],
          comment: () => "",
          bytes: () => new Uint8Array(0),
          read: () => ALPHA,
        }),
      },
      onWatchStart,
    });
    const handle = await ready;
    await handle?.waitForIdle();
    const extPath = path.join(cwd, ".defold-types", "extensions", "alpha.d.ts");

    triggerMain?.("change", "game.project");
    await handle?.waitForIdle();

    expect(err()).toContain(PROJECT_LOCK_FILE);
    expect(existsSync(extPath)).toBe(false);
    expect(readFileSync(lockPath, "utf8")).toBe("<<<<<<< HEAD\n");

    rmSync(lockPath);
    triggerMain?.("change", "game.project");
    await handle?.waitForIdle();

    expect(existsSync(extPath)).toBe(true);
    expect(existsSync(lockPath)).toBe(true);

    handle?.stop();
    expect(await result).toBe(0);
    rmSync(sourceGeneratedDir, { recursive: true, force: true });
    rmSync(cacheDir, { recursive: true, force: true });
  });

  test("watch re-resolves a game.project with no [dependencies] without writing an extension surface", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");
    writeFileSync(path.join(cwd, "main.script"), "");
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");

    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    writeFileSync(path.join(sourceGeneratedDir, "label.d.ts"), `declare const __label: unknown;\n`);

    const { io, err } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const main: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      resolveInternals: {
        libraryDataDir: null,
        cacheDir,
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: (): ExtensionZip => ({
          entries: () => [],
          comment: () => "",
          bytes: () => new Uint8Array(0),
          read: () => "",
        }),
      },
      onWatchStart,
    });

    const handle = await ready;
    await handle?.waitForIdle();

    triggerMain?.("change", "game.project");
    await handle?.waitForIdle();

    const extDir = path.join(cwd, ".defold-types", "extensions");
    expect(existsSync(extDir)).toBe(false);
    expect(failureOutput(err())).toBe("");

    handle?.stop();
    const code = await result;
    expect(code).toBe(0);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
    rmSync(cacheDir, { recursive: true, force: true });
  });

  test("watch builds resolveSurface without injected resolveInternals and emits a --json resolve line on game.project change", async () => {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    const srcDir = path.join(cwd, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(path.join(srcDir, "main.ts"), "export const a = 1;\n");
    writeFileSync(path.join(cwd, "main.script"), "");
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");

    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    writeFileSync(path.join(sourceGeneratedDir, "label.d.ts"), `declare const __label: unknown;\n`);

    const { io, out, err } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const main: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      detectEditorVersion: () => null,
      // No `resolveInternals` — production wiring must still build the
      // resolveSurface closure and run it on a game.project change.
      onWatchStart,
    });

    const handle = await ready;
    await handle?.waitForIdle();

    triggerMain?.("change", "game.project");
    await handle?.waitForIdle();

    const lines = out()
      .split("\n")
      .filter((l) => l.length > 0);
    const resolveLines = lines.filter((l) => {
      try {
        return (JSON.parse(l) as { command?: string }).command === "resolve";
      } catch {
        return false;
      }
    });
    expect(resolveLines).toHaveLength(1);
    const parsed = JSON.parse(resolveLines[0] as string) as {
      command: string;
      ok: boolean;
      written: string[];
      materializedSurface: string | null;
      extensions: unknown[];
      libraries: unknown[];
    };
    expect(parsed).toEqual({
      command: "resolve",
      ok: true,
      written: [],
      materializedSurface: null,
      extensions: [],
      libraries: [],
    });

    const extDir = path.join(cwd, ".defold-types", "extensions");
    expect(existsSync(extDir)).toBe(false);
    expect(err()).toBe("");

    handle?.stop();
    const code = await result;
    expect(code).toBe(0);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("watch --json reports the bad pin key on its start event", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-version": "1.12.4" } });
    const { io, out } = captureStreams();
    const factory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      watcherFactory: factory,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();
    handle.stop();
    const code = await result;

    expect(code).toBe(0);
    const lines = out().trimEnd().split("\n");
    const start = JSON.parse(lines[0] as string) as { event: string; warnings: string[] };
    expect(start.event).toBe("start");
    const warning = start.warnings.find((w) => w.includes("defold-version"));
    expect(warning).toBeDefined();
    expect(warning).toContain("defold-target");
  });

  test("watch --json reports the bad pin key exactly once across the stream", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-version": "1.12.4" } });
    const { io, out } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const main: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();

    // The embedded resolve fires on a game.project change and emits its own
    // `command: "resolve"` payload; it must not repeat the pin diagnostic.
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    triggerMain?.("change", "game.project");
    await handle.waitForIdle();

    handle.stop();
    const code = await result;

    expect(code).toBe(0);
    const stdout = out();
    expect(stdout).toContain('"event":"resolve"');
    expect(stdout.split("defold-version").length - 1).toBe(1);
  });

  test("watch --json keeps the bad pin key on start when the initial build fails", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-version": "1.12.4" } });
    writeFileSync(path.join(cwd, "src", "main.ts"), "export const a: number = 'nope';\n");
    const { io, out } = captureStreams();
    const factory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      watcherFactory: factory,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();
    handle.stop();
    await result;

    const lines = out().trimEnd().split("\n");
    const start = JSON.parse(lines[0] as string) as { event: string; warnings: string[] };
    expect(start.event).toBe("start");
    expect(start.warnings.some((w) => w.includes("defold-target"))).toBe(true);
    const build = lines
      .map((line) => JSON.parse(line) as { event?: string; ok: boolean })
      .find((line) => line.event === "build");
    expect(build?.ok).toBe(false);
  });

  test("watch --json on a valid pin emits a start event with no warnings", async () => {
    scaffoldBuildProject({
      "defold-typescript": { "defold-target": CURRENT_STABLE_DEFOLD_VERSION },
    });
    const { io, out, err } = captureStreams();
    const factory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      watcherFactory: factory,
      onWatchStart,
      // Stubbed, not left to the host: an unstubbed probe reads whatever editor
      // this machine has installed, so "a valid pin" would emit a pin-mismatch
      // warning on any machine whose editor is not the pinned version.
      detectEditorVersion: () => CURRENT_STABLE_DEFOLD_VERSION,
    });

    const handle = await ready;
    await handle.waitForIdle();
    handle.stop();
    const code = await result;

    expect(code).toBe(0);
    const lines = out().trimEnd().split("\n");
    const start = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(start).toEqual({ command: "watch", event: "start", ok: true, written: [] });
    expect(err()).toBe("");
  });

  test("non-JSON watch writes the bad pin key to stderr once", async () => {
    scaffoldBuildProject({ "defold-typescript": { "defold-version": "1.12.4" } });
    const { io, err } = captureStreams();
    const factory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      watcherFactory: factory,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();
    handle.stop();
    const code = await result;

    expect(code).toBe(0);
    const stderr = err();
    expect(stderr).toContain("defold-target");
    expect(stderr.split("defold-version").length - 1).toBe(1);
  });
});

describe("dispatch wall command", () => {
  function scaffoldWallProject(): void {
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      `${JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2)}\n`,
    );
    mkdirSync(path.join(cwd, "src", "ui"), { recursive: true });
    mkdirSync(path.join(cwd, "src", "render"), { recursive: true });
    writeFileSync(
      path.join(cwd, "src", "ui", "hud.ts"),
      'import { defineGuiScript } from "@defold-typescript/types/gui-script";\nexport default defineGuiScript({});\n',
    );
    writeFileSync(
      path.join(cwd, "src", "render", "cam.ts"),
      'import { defineRenderScript } from "@defold-typescript/types/render-script";\nexport default defineRenderScript({});\n',
    );
  }

  function readRoot(): { exclude?: string[] } {
    return JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8"));
  }

  test("wall <dir...> walls exactly those and --json reports directoryWalls", async () => {
    scaffoldWallProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["wall", "src/ui", "src/render", "--json"], io, { cwd });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      directoryWalls: { dir: string; kind: string }[];
    };
    expect(parsed.directoryWalls).toEqual([
      { dir: "src/render", kind: "render-script" },
      { dir: "src/ui", kind: "gui-script" },
    ]);
    expect(existsSync(path.join(cwd, "src/ui/tsconfig.json"))).toBe(true);
    expect(existsSync(path.join(cwd, "src/render/tsconfig.json"))).toBe(true);
    expect(readRoot().exclude).toEqual(["src/render", "src/ui"]);
  });

  test("wall --remove drops that wall and leaves others intact", async () => {
    scaffoldWallProject();
    const { io } = captureStreams();
    dispatch(["wall", "src/ui", "src/render"], io, { cwd });

    const { io: io2, out } = captureStreams();
    const code = await dispatch(["wall", "--remove", "src/ui", "--json"], io2, { cwd });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { directoryWalls: { dir: string; kind: string }[] };
    expect(parsed.directoryWalls).toEqual([{ dir: "src/render", kind: "render-script" }]);
    expect(existsSync(path.join(cwd, "src/ui/tsconfig.json"))).toBe(false);
    expect(readRoot().exclude).toEqual(["src/render"]);
  });

  test("wall --list --json reports current and eligible walls and writes nothing", async () => {
    scaffoldWallProject();
    const { io } = captureStreams();
    dispatch(["wall", "src/ui"], io, { cwd });
    const renderTsconfigBefore = existsSync(path.join(cwd, "src/render/tsconfig.json"));

    const { io: io2, out } = captureStreams();
    const code = await dispatch(["wall", "--list", "--json"], io2, { cwd });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      directoryWalls: { dir: string; kind: string }[];
      eligible: { dir: string; kind: string }[];
    };
    expect(parsed.directoryWalls).toEqual([{ dir: "src/ui", kind: "gui-script" }]);
    expect(parsed.eligible).toEqual([
      { dir: "src/render", kind: "render-script" },
      { dir: "src/ui", kind: "gui-script" },
    ]);
    expect(existsSync(path.join(cwd, "src/render/tsconfig.json"))).toBe(renderTsconfigBefore);
  });

  function scaffoldNestedWallProject(): void {
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      `${JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2)}\n`,
    );
    for (const leaf of ["hud", "menu"]) {
      mkdirSync(path.join(cwd, "src", "gui", leaf), { recursive: true });
      writeFileSync(
        path.join(cwd, "src", "gui", leaf, "a.ts"),
        'import { defineGuiScript } from "@defold-typescript/types/gui-script";\nexport default defineGuiScript({});\n',
      );
    }
  }

  test("wall --list --json reports each narrowed directory's origin and declaring ancestor", async () => {
    scaffoldNestedWallProject();
    const { io } = captureStreams();
    await dispatch(["wall", "src/gui"], io, { cwd });

    const { io: io2, out } = captureStreams();
    const code = await dispatch(["wall", "--list", "--json"], io2, { cwd });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      directoryWalls: { dir: string; kind: string }[];
      resolved: { dir: string; kind: string; declaredIn: string; origin: string }[];
    };
    expect(parsed.directoryWalls).toEqual([{ dir: "src/gui", kind: "gui-script" }]);
    expect(parsed.resolved).toEqual([
      { dir: "src/gui/hud", kind: "gui-script", declaredIn: "src/gui", origin: "inherited" },
      { dir: "src/gui/menu", kind: "gui-script", declaredIn: "src/gui", origin: "inherited" },
    ]);
  });

  test("wall --list names the inherited directories and their declaring wall", async () => {
    scaffoldNestedWallProject();
    const { io } = captureStreams();
    await dispatch(["wall", "src/gui"], io, { cwd });

    const { io: io2, out } = captureStreams();
    await dispatch(["wall", "--list"], io2, { cwd });

    expect(out()).toContain("inherited [src/gui/hud <- src/gui, src/gui/menu <- src/gui]");
  });

  test("wall with no dir and no TTY exits non-zero and writes nothing", async () => {
    scaffoldWallProject();
    const { io, out, err } = captureStreams();

    const code = await dispatch(["wall"], io, { cwd, isTty: false });

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain("no directory given");
    expect(existsSync(path.join(cwd, "src/ui/tsconfig.json"))).toBe(false);
  });

  test("wall on a mixed-kind directory errors and writes nothing", async () => {
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      `${JSON.stringify({ include: ["src/**/*.ts"] }, null, 2)}\n`,
    );
    mkdirSync(path.join(cwd, "src", "mix"), { recursive: true });
    writeFileSync(
      path.join(cwd, "src", "mix", "a.ts"),
      'import { defineScript } from "@defold-typescript/types/script";\nexport default defineScript({});\n',
    );
    writeFileSync(
      path.join(cwd, "src", "mix", "b.ts"),
      'import { defineGuiScript } from "@defold-typescript/types/gui-script";\nexport default defineGuiScript({});\n',
    );
    const { io, err } = captureStreams();

    const code = await dispatch(["wall", "src/mix"], io, { cwd });

    expect(code).toBe(1);
    expect(err()).toContain("single-kind source directory");
    expect(existsSync(path.join(cwd, "src/mix/tsconfig.json"))).toBe(false);
    expect("exclude" in readRoot()).toBe(false);
  });

  test("bare wall on a TTY without --json runs the injected menu", async () => {
    scaffoldWallProject();
    const { io, out } = captureStreams();

    const code = await dispatch(["wall"], io, {
      cwd,
      isTty: true,
      wallCheckbox: async () => ["src/ui"],
    });

    expect(code).toBe(0);
    expect(out()).toContain("src/ui");
    expect(existsSync(path.join(cwd, "src/ui/tsconfig.json"))).toBe(true);
    expect(readRoot().exclude).toEqual(["src/ui"]);
  });

  test("bare wall --json on a TTY does not prompt — it errors like the non-TTY path", async () => {
    scaffoldWallProject();
    const { io, out, err } = captureStreams();

    const code = await dispatch(["wall", "--json"], io, { cwd, isTty: true });

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain("no directory given");
    expect(existsSync(path.join(cwd, "src/ui/tsconfig.json"))).toBe(false);
  });

  // A render wall whose imported helper calls a function that needs a game object.
  async function scaffoldRenderHelperViolation(): Promise<void> {
    const scope = path.join(cwd, "node_modules", "@defold-typescript");
    mkdirSync(scope, { recursive: true });
    symlinkSync(
      path.resolve(import.meta.dir, "..", "..", "types"),
      path.join(scope, "types"),
      "dir",
    );
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      `${JSON.stringify(
        {
          compilerOptions: {
            module: "ESNext",
            moduleResolution: "bundler",
            lib: ["ES2022"],
            skipLibCheck: true,
            strict: true,
            noEmit: true,
            types: ["@defold-typescript/types"],
          },
          include: ["src/**/*.ts"],
        },
        null,
        2,
      )}\n`,
    );
    mkdirSync(path.join(cwd, "src", "rendering"), { recursive: true });
    mkdirSync(path.join(cwd, "src", "shared"), { recursive: true });
    writeFileSync(
      path.join(cwd, "src", "rendering", "camera.ts"),
      'import { defineRenderScript } from "@defold-typescript/types/render-script";\nimport { pos } from "../shared/pos";\nexport default defineRenderScript({ update() { pos(); } });\n',
    );
    writeFileSync(
      path.join(cwd, "src", "shared", "pos.ts"),
      "export function pos(): void {\n  void go.get_position();\n}\n",
    );
    const { io } = captureStreams();
    expect(await dispatch(["wall", "src/rendering"], io, { cwd })).toBe(0);
  }

  test("wall --check --json exits 1 and carries the helper's diagnostic under its wall", async () => {
    await scaffoldRenderHelperViolation();
    const { io, out } = captureStreams();

    const code = await dispatch(["wall", "--check", "--json"], io, { cwd });

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as {
      ok: boolean;
      error: string;
      wallCheck: {
        programs: {
          dir: string;
          kind: string;
          diagnostics: { file: string; line: number; column: number; message: string }[];
        }[];
      };
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe("1 type error(s)");
    const rendering = parsed.wallCheck.programs.find((p) => p.dir === "src/rendering");
    expect(rendering?.kind).toBe("render-script");
    expect(rendering?.diagnostics.map((d) => [d.file, d.line])).toEqual([["src/shared/pos.ts", 2]]);
    expect(rendering?.diagnostics[0]?.message).toContain("get_position");
  });

  test("wall --check prints each diagnostic with its program and exits 1", async () => {
    await scaffoldRenderHelperViolation();
    const { io, out } = captureStreams();

    const code = await dispatch(["wall", "--check"], io, { cwd });

    expect(code).toBe(1);
    expect(out()).toMatch(/^src\/rendering: src\/shared\/pos\.ts:2:\d+: .*get_position/m);
    expect(out()).toContain("1 type error(s)");
  });
});

const SETUP_DEBUG_SCRIPT = `import { defineScript } from "@defold-typescript/types";

export default defineScript({
  init() {},
});
`;

describe("dispatch setup-debug", () => {
  test("routes to runSetupDebug, wiring the sole candidate and returning 0", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\ntitle = demo\n");
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src", "player.ts"), SETUP_DEBUG_SCRIPT);
    const { io, out, err } = captureStreams();

    const code = await dispatch(["setup-debug", cwd], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(out()).toContain("src/player.ts");
    expect(out()).toMatch(/Fetch Libraries/i);
    expect(readFileSync(path.join(cwd, "game.project"), "utf8")).toContain("lldebugger");
  });

  test("--json emits the structured setup-debug result", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\ntitle = demo\n");
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src", "player.ts"), SETUP_DEBUG_SCRIPT);
    const { io, out } = captureStreams();

    const code = await dispatch(["setup-debug", cwd, "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      command: string;
      ok: boolean;
      written: string[];
      manualSteps: string[];
    };
    expect(parsed.command).toBe("setup-debug");
    expect(parsed.ok).toBe(true);
    expect(parsed.written).toContain("game.project");
    expect(parsed.manualSteps.length).toBeGreaterThan(0);
  });

  test("--script targets the named file", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\ntitle = demo\n");
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src", "player.ts"), SETUP_DEBUG_SCRIPT);
    writeFileSync(path.join(cwd, "src", "hud.ts"), SETUP_DEBUG_SCRIPT);
    const { io, out } = captureStreams();

    const code = await dispatch(["setup-debug", cwd, "--script", "src/hud.ts"], io);

    expect(code).toBe(0);
    expect(out()).toContain("src/hud.ts");
    expect(readFileSync(path.join(cwd, "src", "hud.ts"), "utf8")).toContain("lldebugger");
    expect(readFileSync(path.join(cwd, "src", "player.ts"), "utf8")).not.toContain("lldebugger");
  });

  test("multiple candidates without --script in --json mode errors with exit 1", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\ntitle = demo\n");
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src", "player.ts"), SETUP_DEBUG_SCRIPT);
    writeFileSync(path.join(cwd, "src", "hud.ts"), SETUP_DEBUG_SCRIPT);
    const { io, out } = captureStreams();

    const code = await dispatch(["setup-debug", cwd, "--json"], io);

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as { command: string; ok: boolean; error: string };
    expect(parsed.command).toBe("setup-debug");
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain("src/hud.ts");
  });

  test("--json carries addedTo, removedFrom, and the boot-path trace", async () => {
    writeFileSync(
      path.join(cwd, "game.project"),
      "[project]\ntitle = demo\n\n[bootstrap]\nmain_collection = /main.collectionc\n",
    );
    writeFileSync(
      path.join(cwd, "main.collection"),
      'name: "main"\nembedded_instances {\n  id: "player"\n  data: "components {\\n"\n  "  component: \\"/src/player.ts.script\\"\\n"\n  "}\\n"\n  ""\n}\n',
    );
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src", "player.ts"), SETUP_DEBUG_SCRIPT);
    const { io, out } = captureStreams();

    const code = await dispatch(["setup-debug", cwd, "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      command: string;
      ok: boolean;
      addedTo: string;
      removedFrom: string[];
      bootPath: string[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.addedTo).toBe("src/player.ts");
    expect(parsed.removedFrom).toEqual([]);
    expect(parsed.bootPath).toEqual([
      "game.project",
      "main.collection",
      "player",
      "/src/player.ts.script",
    ]);
  });
});

describe("dispatch bob", () => {
  const SHA = "8fd9f9f5c6e1bd91b8c0f0a3a7d2e1c4b5a60798";

  function defoldInternals(overrides: Partial<DefoldIo> = {}): {
    internals: {
      defoldIo: Partial<DefoldIo>;
      fetchVersionInfo: (version: string) => Promise<{ sha1: string }>;
    };
    spawned: string[][];
    captures: boolean[];
    downloaded: string[];
  } {
    const spawned: string[][] = [];
    const captures: boolean[] = [];
    const downloaded: string[] = [];
    return {
      spawned,
      captures,
      downloaded,
      internals: {
        fetchVersionInfo: async () => ({ sha1: SHA }),
        defoldIo: {
          cacheDir: "/c",
          probe: () => true,
          javaProbe: () => true,
          spawn: async (argv, _cwd, opts) => {
            spawned.push(argv);
            captures.push(opts?.capture ?? false);
            return { exitCode: 0 };
          },
          download: async (url) => {
            downloaded.push(url);
          },
          ...overrides,
        },
      },
    };
  }

  test("bob resolve spawns bob and returns 0", async () => {
    const { io } = captureStreams();
    const { internals, spawned } = defoldInternals();

    const code = await dispatch(["bob", "resolve", cwd], io, internals);

    expect(code).toBe(0);
    expect(spawned[0]).toContain("resolve");
    expect(spawned[0]).toContain("-jar");
  });

  test("bob build composes a debug-variant build", async () => {
    const { io } = captureStreams();
    const { internals, spawned } = defoldInternals();

    await dispatch(["bob", "build", cwd], io, internals);

    expect(spawned[0]).toContain("--variant");
    expect(spawned[0]).toContain("debug");
    expect(spawned[0]).toContain("build");
  });

  test("--build-server is threaded into bob's argv", async () => {
    const { io } = captureStreams();
    const { internals, spawned } = defoldInternals();

    await dispatch(["bob", "build", cwd, "--build-server", "https://build.example"], io, internals);

    expect(spawned[0]).toContain("--build-server");
    expect(spawned[0]).toContain("https://build.example");
  });

  test("a non-zero bob exit becomes the CLI exit code", async () => {
    const { io, err } = captureStreams();
    const { internals } = defoldInternals({ spawn: async () => ({ exitCode: 17 }) });

    const code = await dispatch(["bob", "bundle", cwd], io, internals);

    expect(code).toBe(17);
    expect(err()).not.toContain("\n    at ");
  });

  test("--json keeps stdout to exactly one JSON object with bob chatter in the envelope", async () => {
    const { io, out } = captureStreams();
    const { internals } = defoldInternals({
      spawn: async () => ({ exitCode: 0, output: "bob: building\nbob: done" }),
    });

    const code = await dispatch(["bob", "resolve", cwd, "--json"], io, internals);

    expect(code).toBe(0);
    const lines = out().trim().split("\n");
    expect(lines.length).toBe(1);
    const parsed = JSON.parse(lines[0] as string) as {
      command: string;
      subcommand: string;
      ok: boolean;
      exitCode: number;
      output: string;
    };
    expect(parsed).toMatchObject({
      command: "bob",
      subcommand: "resolve",
      ok: true,
      exitCode: 0,
    });
    expect(parsed.output).toBe("bob: building\nbob: done");
  });

  test("--json surfaces a failing bob's captured output and marks ok:false", async () => {
    const { io, out } = captureStreams();
    const { internals } = defoldInternals({
      spawn: async () => ({ exitCode: 5, output: "bob: fatal error" }),
    });

    const code = await dispatch(["bob", "build", cwd, "--json"], io, internals);

    expect(code).toBe(5);
    const parsed = JSON.parse(out().trim()) as {
      ok: boolean;
      exitCode: number;
      error: string;
      output: string;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.exitCode).toBe(5);
    expect(parsed.error).toBeDefined();
    expect(parsed.output).toBe("bob: fatal error");
  });

  test("--json runs bob in capture mode", async () => {
    const { io } = captureStreams();
    const { internals, captures } = defoldInternals();

    await dispatch(["bob", "resolve", cwd, "--json"], io, internals);

    expect(captures).toEqual([true]);
  });

  test("without --json bob runs in inherit mode and no JSON is written", async () => {
    const { io, out } = captureStreams();
    const { internals, captures } = defoldInternals();

    const code = await dispatch(["bob", "resolve", cwd], io, internals);

    expect(code).toBe(0);
    expect(captures).toEqual([false]);
    expect(out()).toBe("");
  });

  test("--json emits a bob result via renderResult", async () => {
    const { io, out } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "resolve", cwd, "--json"], io, internals);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      command: string;
      ok: boolean;
      subcommand: string;
      exitCode: number;
    };
    expect(parsed.command).toBe("bob");
    expect(parsed.subcommand).toBe("resolve");
    expect(parsed.ok).toBe(true);
    expect(parsed.exitCode).toBe(0);
  });

  test("--defold-target beta drives the head sha into the bob.jar download and --json report", async () => {
    const { io, out } = captureStreams();
    const { internals, downloaded } = defoldInternals({ probe: () => false });

    const code = await dispatch(["bob", "build", cwd, "--defold-target", "beta", "--json"], io, {
      ...internals,
      fetchChannelInfo: async () => ({ version: "1.13.0", sha1: "abc" }),
    });

    expect(code).toBe(0);
    expect(downloaded).toEqual(["https://d.defold.com/archive/stable/abc/bob/bob.jar"]);
    const parsed = JSON.parse(out().trim()) as {
      defoldVersion: string;
      defoldChannel: string | null;
      defoldSha: string | null;
    };
    expect(parsed.defoldVersion).toBe("1.13.0");
    expect(parsed.defoldChannel).toBe("beta");
    expect(parsed.defoldSha).toBe("abc");
  });

  test("--defold-target with a fixed version resolves that version's artifact sha", async () => {
    const { io, out } = captureStreams();
    const { internals, downloaded } = defoldInternals({ probe: () => false });

    const code = await dispatch(["bob", "build", cwd, "--defold-target", "1.12.4", "--json"], io, {
      ...internals,
      fetchVersionInfo: async () => ({ sha1: "fixed-sha" }),
    });

    expect(code).toBe(0);
    expect(downloaded).toEqual(["https://d.defold.com/archive/stable/fixed-sha/bob/bob.jar"]);
    const parsed = JSON.parse(out().trim()) as {
      defoldVersion: string;
      defoldChannel: string | null;
      defoldSha: string | null;
    };
    expect(parsed.defoldVersion).toBe("1.12.4");
    expect(parsed.defoldChannel).toBeNull();
    expect(parsed.defoldSha).toBe("fixed-sha");
  });

  test("bob status reports the resolved state, returns 0, and runs neither download nor bob", async () => {
    const { io, out } = captureStreams();
    const { internals, spawned, downloaded } = defoldInternals();

    const code = await dispatch(["bob", "status", cwd, "--defold-target", "1.12.4"], io, internals);

    expect(code).toBe(0);
    expect(spawned).toEqual([]);
    expect(downloaded).toEqual([]);
    expect(out()).toContain("1.12.4");
    expect(out()).toContain(SHA);
  });

  test("bob status --json emits a status envelope and runs nothing", async () => {
    const { io, out } = captureStreams();
    const { internals, spawned, downloaded } = defoldInternals();

    const code = await dispatch(
      ["bob", "status", cwd, "--defold-target", "1.12.4", "--json"],
      io,
      internals,
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(out().trim()) as {
      command: string;
      subcommand: string;
      ok: boolean;
    };
    expect(parsed).toMatchObject({ command: "bob", subcommand: "status", ok: true });
    expect(spawned).toEqual([]);
    expect(downloaded).toEqual([]);
  });

  test("bob status honors the --java override", async () => {
    const { io, out } = captureStreams();
    const { internals, spawned, downloaded } = defoldInternals();

    const code = await dispatch(
      ["bob", "status", cwd, "--defold-target", "1.12.4", "--java", "/jdk/bin/java", "--json"],
      io,
      internals,
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(out().trim()) as { java: string };
    expect(parsed.java).toBe("/jdk/bin/java");
    expect(spawned).toEqual([]);
    expect(downloaded).toEqual([]);
  });

  test("bob status --json on an offline channel exits non-zero with an error", async () => {
    const { io, out } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "status", cwd, "--defold-target", "beta", "--json"], io, {
      ...internals,
      fetchChannelInfo: async () => {
        throw new Error("offline: could not resolve the beta Defold head");
      },
    });

    expect(code).toBe(1);
    const parsed = JSON.parse(out().trim()) as { ok: boolean; error?: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBeDefined();
  });

  test("unknown bob subcommand prints usage listing resolve|build|bundle", async () => {
    const { io, err } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "frobnicate", cwd], io, internals);

    expect(code).toBe(1);
    expect(err()).toMatch(/resolve\|build\|bundle/);
  });

  test("a missing bob subcommand prints the bob usage string", async () => {
    const { io, err } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob"], io, internals);

    expect(code).toBe(1);
    expect(err()).toBe("Usage: defold-typescript bob <resolve|build|bundle|status|run> [path]\n");
  });

  test("bob run builds then launches and returns the engine exit code with a composite --json envelope", async () => {
    const { io, out } = captureStreams();
    const { internals } = defoldInternals();
    const engineSpawned: string[][] = [];

    const code = await dispatch(["bob", "run", cwd, "--defold-target", "1.12.4", "--json"], io, {
      ...internals,
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: () => true,
        spawn: (argv) => {
          engineSpawned.push(argv);
          return { kill: () => {}, exited: Promise.resolve(0) };
        },
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(0);
    expect(engineSpawned).toHaveLength(1);
    const parsed = JSON.parse(out().trim()) as {
      command: string;
      subcommand: string;
      ok: boolean;
      build: { exitCode: number };
      launch: { enginePath: string; exitCode: number };
    };
    expect(parsed).toMatchObject({
      command: "bob",
      subcommand: "run",
      ok: true,
      build: { exitCode: 0 },
      launch: { exitCode: 0 },
    });
    expect(parsed.launch.enginePath).toBe(path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine"));
  });

  test("bob run with a failing build returns the bob exit code and never launches", async () => {
    const { io, err } = captureStreams();
    const { internals } = defoldInternals({ spawn: async () => ({ exitCode: 5 }) });
    const engineSpawned: string[][] = [];

    const code = await dispatch(["bob", "run", cwd, "--defold-target", "1.12.4"], io, {
      ...internals,
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: () => true,
        spawn: (argv) => {
          engineSpawned.push(argv);
          return { kill: () => {}, exited: Promise.resolve(0) };
        },
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(5);
    expect(engineSpawned).toEqual([]);
    expect(err()).toContain("5");
  });

  function pinProject(target: string): void {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": target } }, null, 2)}\n`,
    );
  }

  test("bob build warns on stderr when the detected editor drifts from a version pin", async () => {
    pinProject("1.12.4");
    const { io, err } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "build", cwd], io, {
      ...internals,
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(0);
    const stderr = err();
    expect(stderr).toContain("1.13.0");
    expect(stderr).toContain("1.12.4");
    expect(stderr).toContain("set-target --detected");
  });

  test("bob build --json adds pinMismatch on drift, subcommand and exitCode intact", async () => {
    pinProject("1.12.4");
    const { io, out } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "build", cwd, "--json"], io, {
      ...internals,
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out().trim()) as {
      command: string;
      subcommand: string;
      exitCode: number;
      warnings?: string[];
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(parsed.command).toBe("bob");
    expect(parsed.subcommand).toBe("build");
    expect(parsed.exitCode).toBe(0);
    expect(parsed.warnings?.some((w) => w.includes("set-target --detected"))).toBe(true);
    expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
  });

  test("bob bundle warns on stderr and folds pinMismatch into --json on drift", async () => {
    pinProject("1.12.4");
    const stderrRun = captureStreams();
    const { internals } = defoldInternals();
    const stderrCode = await dispatch(["bob", "bundle", cwd], stderrRun.io, {
      ...internals,
      detectEditorVersion: () => "1.13.0",
    });
    expect(stderrCode).toBe(0);
    expect(stderrRun.err()).toContain("set-target --detected");

    const jsonRun = captureStreams();
    const { internals: internals2 } = defoldInternals();
    const jsonCode = await dispatch(["bob", "bundle", cwd, "--json"], jsonRun.io, {
      ...internals2,
      detectEditorVersion: () => "1.13.0",
    });
    expect(jsonCode).toBe(0);
    const parsed = JSON.parse(jsonRun.out().trim()) as {
      subcommand: string;
      exitCode: number;
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(parsed.subcommand).toBe("bundle");
    expect(parsed.exitCode).toBe(0);
    expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
  });

  test("bob run warns on stderr on drift, launch exit code intact", async () => {
    pinProject("1.12.4");
    const { io, err } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "run", cwd], io, {
      ...internals,
      detectEditorVersion: () => "1.13.0",
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: () => true,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(0);
    const stderr = err();
    expect(stderr).toContain("1.13.0");
    expect(stderr).toContain("1.12.4");
    expect(stderr).toContain("set-target --detected");
  });

  test("bob run --json adds pinMismatch on drift, launch envelope intact", async () => {
    pinProject("1.12.4");
    const { io, out } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "run", cwd, "--json"], io, {
      ...internals,
      detectEditorVersion: () => "1.13.0",
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: () => true,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out().trim()) as {
      subcommand: string;
      launch: { enginePath: string; exitCode: number };
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(parsed.subcommand).toBe("run");
    expect(parsed.launch.exitCode).toBe(0);
    expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
  });

  test("bob build stays silent when the editor matches the pin or the pin is a channel", async () => {
    pinProject("1.12.4");
    const matched = captureStreams();
    const { internals } = defoldInternals();
    const matchCode = await dispatch(["bob", "build", cwd, "--json"], matched.io, {
      ...internals,
      detectEditorVersion: () => "1.12.4",
    });
    expect(matchCode).toBe(0);
    expect(matched.out()).not.toContain("pinMismatch");
    expect(matched.err()).not.toContain("set-target --detected");

    pinProject("stable");
    const channel = captureStreams();
    const { internals: internals2 } = defoldInternals();
    const channelCode = await dispatch(["bob", "build", cwd, "--json"], channel.io, {
      ...internals2,
      detectEditorVersion: () => "1.13.0",
      fetchChannelInfo: async () => ({ version: "1.10.0", sha1: "abc123" }),
    });
    expect(channelCode).toBe(0);
    expect(channel.out()).not.toContain("pinMismatch");
    expect(channel.err()).not.toContain("set-target --detected");
  });

  test("bob bundle stays silent when the editor matches the pin or the pin is a channel", async () => {
    pinProject("1.12.4");
    const matched = captureStreams();
    const { internals } = defoldInternals();
    const matchCode = await dispatch(["bob", "bundle", cwd, "--json"], matched.io, {
      ...internals,
      detectEditorVersion: () => "1.12.4",
    });
    expect(matchCode).toBe(0);
    expect(matched.out()).not.toContain("pinMismatch");
    expect(matched.err()).not.toContain("set-target --detected");

    pinProject("stable");
    const channel = captureStreams();
    const { internals: internals2 } = defoldInternals();
    const channelCode = await dispatch(["bob", "bundle", cwd, "--json"], channel.io, {
      ...internals2,
      detectEditorVersion: () => "1.13.0",
      fetchChannelInfo: async () => ({ version: "1.10.0", sha1: "abc123" }),
    });
    expect(channelCode).toBe(0);
    expect(channel.out()).not.toContain("pinMismatch");
    expect(channel.err()).not.toContain("set-target --detected");
  });

  test("bob run stays silent when the editor matches the pin or the pin is a channel", async () => {
    const runInternals = {
      platform: "darwin" as const,
      arch: "arm64" as const,
      probe: () => true,
      spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
      copyAside: (p: string) => p,
      chmod: () => {},
    };

    pinProject("1.12.4");
    const matched = captureStreams();
    const { internals } = defoldInternals();
    const matchCode = await dispatch(["bob", "run", cwd, "--json"], matched.io, {
      ...internals,
      detectEditorVersion: () => "1.12.4",
      runInternals,
    });
    expect(matchCode).toBe(0);
    expect(matched.out()).not.toContain("pinMismatch");
    expect(matched.err()).not.toContain("set-target --detected");

    pinProject("stable");
    const channel = captureStreams();
    const { internals: internals2 } = defoldInternals();
    const channelCode = await dispatch(["bob", "run", cwd, "--json"], channel.io, {
      ...internals2,
      detectEditorVersion: () => "1.13.0",
      fetchChannelInfo: async () => ({ version: "1.10.0", sha1: "abc123" }),
      runInternals,
    });
    expect(channelCode).toBe(0);
    expect(channel.out()).not.toContain("pinMismatch");
    expect(channel.err()).not.toContain("set-target --detected");
  });

  test("bob status and bob resolve stay silent even when the editor drifts", async () => {
    pinProject("1.12.4");
    const status = captureStreams();
    const { internals } = defoldInternals();
    const statusCode = await dispatch(["bob", "status", cwd], status.io, {
      ...internals,
      detectEditorVersion: () => "1.13.0",
    });
    expect(statusCode).toBe(0);
    expect(status.out()).not.toContain("pinMismatch");
    expect(status.err()).not.toContain("set-target --detected");

    const resolve = captureStreams();
    const { internals: internals2 } = defoldInternals();
    const resolveCode = await dispatch(["bob", "resolve", cwd], resolve.io, {
      ...internals2,
      detectEditorVersion: () => "1.13.0",
    });
    expect(resolveCode).toBe(0);
    expect(resolve.out()).not.toContain("pinMismatch");
    expect(resolve.err()).not.toContain("set-target --detected");
  });

  test("bob build --fail-on-drift exits non-zero on drift without reaching bob's arguments", async () => {
    pinProject("1.12.4");
    const { io, err } = captureStreams();
    const { internals, spawned } = defoldInternals();

    const code = await dispatch(["bob", "build", cwd, "--fail-on-drift"], io, {
      ...internals,
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(1);
    expect(err()).toContain("set-target --detected");
    expect(spawned.flat()).not.toContain("--fail-on-drift");
  });

  test("bob status --fail-on-drift exits unchanged — the gate excludes it", async () => {
    pinProject("1.12.4");
    const { io } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "status", cwd, "--fail-on-drift"], io, {
      ...internals,
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(0);
  });

  // The pin verdict is knowable before any network call, so a run that dies in
  // `resolveHead()` must still report it. `fetchVersionInfo` rejecting is the
  // real shape of that failure: an unregistered pin has no `refs/tags/<version>`
  // to dereference, so the tag lookup is exactly what fails first.
  const TAG_LOOKUP_ERROR =
    "defold-typescript: could not resolve the Defold version tag (https://api.github.com/repos/defold/defold/git/refs/tags/1.0.0 -> 404 Not Found).";
  const TAG_LOOKUP_ERROR_LINE =
    "defold-typescript: error: could not resolve the Defold version tag (https://api.github.com/repos/defold/defold/git/refs/tags/1.0.0 -> 404 Not Found).\n";

  function rejectingVersionFetch(): { fetchVersionInfo: () => Promise<{ sha1: string }> } {
    return {
      fetchVersionInfo: async () => {
        throw new Error(TAG_LOOKUP_ERROR);
      },
    };
  }

  test("bob build retains the unresolvable-target diagnostic when the tag lookup fails", async () => {
    expect(registeredTargetVersions()).not.toContain(UNREGISTERED_TARGET);
    pinProject(UNREGISTERED_TARGET);
    const { io, err } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "build", cwd], io, {
      ...internals,
      ...rejectingVersionFetch(),
      detectEditorVersion: () => null,
    });

    expect(code).toBe(1);
    const stderr = err();
    // `1.0.0` alone also appears inside the tag-lookup URL, so the notice is
    // identified by its own wording and the resolvable set it lists.
    expect(stderr).toContain("the API registry cannot provide");
    for (const version of registeredTargetVersions()) {
      expect(stderr).toContain(version);
    }
    expect(stderr).toContain(TAG_LOOKUP_ERROR_LINE);
  });

  test("bob build --json folds the notice and unresolvableTarget into the failing payload", async () => {
    pinProject(UNREGISTERED_TARGET);
    const { io, out } = captureStreams();
    const { internals } = defoldInternals();

    const code = await dispatch(["bob", "build", cwd, "--json"], io, {
      ...internals,
      ...rejectingVersionFetch(),
      detectEditorVersion: () => null,
    });

    expect(code).toBe(1);
    const parsed = JSON.parse(out().trim()) as {
      command: string;
      subcommand: string;
      error: string;
      warnings?: string[];
      unresolvableTarget?: { target: string; available: string[] };
    };
    expect(parsed.command).toBe("bob");
    expect(parsed.subcommand).toBe("build");
    expect(parsed.error).toBe(TAG_LOOKUP_ERROR);
    expect(parsed.warnings?.some((w) => w.includes(UNREGISTERED_TARGET))).toBe(true);
    expect(parsed.unresolvableTarget).toEqual({
      target: UNREGISTERED_TARGET,
      available: registeredTargetVersions(),
    });
  });

  test("bob run reports the same diagnostic on stderr and under --json when the tag lookup fails", async () => {
    pinProject(UNREGISTERED_TARGET);
    const runInternals = {
      platform: "darwin" as const,
      arch: "arm64" as const,
      probe: () => true,
      spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
      copyAside: (p: string) => p,
      chmod: () => {},
    };

    const plain = captureStreams();
    const { internals } = defoldInternals();
    const plainCode = await dispatch(["bob", "run", cwd], plain.io, {
      ...internals,
      ...rejectingVersionFetch(),
      detectEditorVersion: () => null,
      runInternals,
    });

    expect(plainCode).toBe(1);
    expect(plain.err()).toContain("the API registry cannot provide");
    for (const version of registeredTargetVersions()) {
      expect(plain.err()).toContain(version);
    }
    expect(plain.err()).toContain(TAG_LOOKUP_ERROR_LINE);

    const jsonRun = captureStreams();
    const { internals: internals2 } = defoldInternals();
    const jsonCode = await dispatch(["bob", "run", cwd, "--json"], jsonRun.io, {
      ...internals2,
      ...rejectingVersionFetch(),
      detectEditorVersion: () => null,
      runInternals,
    });

    expect(jsonCode).toBe(1);
    const parsed = JSON.parse(jsonRun.out().trim()) as {
      subcommand: string;
      error: string;
      warnings?: string[];
      unresolvableTarget?: { target: string; available: string[] };
    };
    expect(parsed.subcommand).toBe("run");
    expect(parsed.error).toBe(TAG_LOOKUP_ERROR);
    expect(parsed.warnings?.some((w) => w.includes(UNREGISTERED_TARGET))).toBe(true);
    expect(parsed.unresolvableTarget).toEqual({
      target: UNREGISTERED_TARGET,
      available: registeredTargetVersions(),
    });
  });

  // The pin is unresolvable, so `--fail-on-drift` really does arm the
  // escalation; Bob then exits 5 on its own. A resolvable pin would leave the
  // escalation disarmed and prove nothing about masking.
  test("bob build --fail-on-drift returns Bob's own failure code, never masking it", async () => {
    pinProject(UNREGISTERED_TARGET);
    const { io } = captureStreams();
    const { internals } = defoldInternals({
      spawn: async () => ({ exitCode: 5 }),
    });

    const code = await dispatch(["bob", "build", cwd, "--fail-on-drift"], io, {
      ...internals,
      detectEditorVersion: () => null,
    });

    expect(code).toBe(5);
  });

  test("bob build carries the unresolvable-target notice on a successful Bob run", async () => {
    pinProject(UNREGISTERED_TARGET);

    const plain = captureStreams();
    const { internals } = defoldInternals();
    const plainCode = await dispatch(["bob", "build", cwd], plain.io, {
      ...internals,
      detectEditorVersion: () => null,
    });

    expect(plainCode).toBe(0);
    expect(plain.err()).toContain("the API registry cannot provide");

    const jsonRun = captureStreams();
    const { internals: internals2 } = defoldInternals();
    const jsonCode = await dispatch(["bob", "build", cwd, "--json"], jsonRun.io, {
      ...internals2,
      detectEditorVersion: () => null,
    });

    expect(jsonCode).toBe(0);
    const parsed = JSON.parse(jsonRun.out().trim()) as {
      exitCode: number;
      warnings?: string[];
      unresolvableTarget?: { target: string; available: string[] };
    };
    expect(parsed.exitCode).toBe(0);
    expect(parsed.warnings?.some((w) => w.includes("the API registry cannot provide"))).toBe(true);
    expect(parsed.unresolvableTarget).toEqual({
      target: UNREGISTERED_TARGET,
      available: registeredTargetVersions(),
    });
  });

  test("the removed defold command is unknown and falls through to top-level usage", async () => {
    const { io, err } = captureStreams();

    const code = await dispatch(["defold", "resolve", cwd], io);

    expect(code).toBe(1);
    expect(err()).toBe(
      "Usage: defold-typescript <init|init-agents|upgrade|set-target|build|watch|reload|wall|setup-debug|resolve|scene-types|bob|run|view|export-types|library> [path]\n" +
        "Run `defold-typescript --help` for per-command usage and flags.\n",
    );
  });
});

describe("dispatch resolve", () => {
  const noSceneSource = (url: string): string =>
    `defold-typescript resolve: warning: no scene source from ${url}: ships no game.project, so it declares no [library] include_dirs\n`;
  const withoutDigests = (text: string): string =>
    text.replace(/sha256:[0-9a-f]{64}/g, "sha256:<digest>");

  function resolveInternals(
    url: string,
    entries: readonly string[] = ["ext/api/alpha.script_api"],
  ): {
    resolveInternals: {
      libraryDataDir: null;
      download: DownloadExtensionArchive;
      readZip: (zipPath: string) => ExtensionZip;
      cacheDir: string;
    };
  } {
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const key = extensionArchiveKey(url);
    return {
      resolveInternals: {
        libraryDataDir: null,
        cacheDir,
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: (zipPath: string) => {
          if (path.basename(path.dirname(zipPath)) !== key) {
            throw new Error(`no fake archive for ${zipPath}`);
          }
          return {
            entries: () => [...entries],
            comment: () => "",
            bytes: () => new Uint8Array(0),
            read: () => ALPHA,
          };
        },
      },
    };
  }

  function writeProject(body: string): void {
    writeFileSync(path.join(cwd, "game.project"), body);
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      `${JSON.stringify({ compilerOptions: { types: ["@defold-typescript/types"] } }, null, 2)}\n`,
    );
  }

  test("resolves the declared extension and writes the materialized surface", async () => {
    const { io } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(["resolve", cwd], io, resolveInternals(url));

    expect(code).toBe(0);
    expect(existsSync(path.join(cwd, ".defold-types", "extensions", "alpha.d.ts"))).toBe(true);
  });

  test("--json emits one line carrying the per-extension report", async () => {
    const { io, out } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(["resolve", cwd, "--json"], io, resolveInternals(url));

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      command: string;
      ok: boolean;
      extensions: {
        url: string;
        namespaces: string[];
        scriptApiCount: number;
        sceneSources: number;
        resolvedVersion?: string;
        pinnedVersion?: string;
        pinStatus?: "unpinned" | "match" | "drift";
      }[];
    };
    expect(parsed.command).toBe("resolve");
    expect(parsed.ok).toBe(true);
    expect(parsed.extensions).toEqual([
      {
        url,
        ref: "unknown",
        provenance: "download",
        namespaces: ["alpha"],
        typeSurface: "extension",
        scriptApiCount: 1,
        sceneSources: 0,
        assetOnly: false,
        resolvedVersion: expect.stringMatching(/^files-sha256:[0-9a-f]{64}$/) as unknown as string,
        resolvedFiles: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown as string,
        pinStatus: "unpinned",
      },
    ] as unknown as typeof parsed.extensions);
    expect(parsed).not.toHaveProperty("sharedNamespaces");
  });

  test("the human path lists the setup-debug dependency as the debugger", async () => {
    const { io, out } = captureStreams();
    writeProject(`[project]\ndependencies#0 = ${LLDEBUGGER_URL}\n`);

    const code = await dispatch(
      ["resolve", cwd],
      io,
      resolveInternals(LLDEBUGGER_URL, ["lldebugger/debug.lua"]),
    );

    expect(code).toBe(0);
    expect(out()).toContain(
      `  lldebugger.debug <- ${LLDEBUGGER_URL} (debugger, declared by setup-debug)\n`,
    );
    expect(out()).not.toContain("asset-only, skipped");
  });

  describe("a namespace two dependencies share", () => {
    const coreUrl = "https://example.com/firebase-core.zip";
    const analyticsUrl = "https://example.com/firebase-analytics.zip";
    const docs: Record<string, string> = {
      [extensionArchiveKey(coreUrl)]:
        "- name: firebase\n  type: table\n  desc: Firebase core.\n  members:\n  - name: initialize\n    type: function\n    desc: starts firebase\n",
      [extensionArchiveKey(analyticsUrl)]:
        "- name: firebase\n  type: table\n  desc: Firebase analytics.\n  members:\n  - name: analytics\n    type: table\n    desc: analytics events\n",
    };

    function sharedInternals(): {
      resolveInternals: {
        libraryDataDir: null;
        download: DownloadExtensionArchive;
        readZip: (zipPath: string) => ExtensionZip;
        cacheDir: string;
      };
    } {
      return {
        resolveInternals: {
          libraryDataDir: null,
          cacheDir: mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-")),
          download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
          readZip: (zipPath: string) => {
            const doc = docs[path.basename(path.dirname(zipPath))];
            if (doc === undefined) {
              throw new Error(`no fake archive for ${zipPath}`);
            }
            return {
              entries: () => ["ext/api/firebase.script_api"],
              read: () => doc,
              comment: () => "",
              bytes: () => new Uint8Array(0),
            };
          },
        },
      };
    }

    beforeEach(() => {
      writeProject(`[project]\ndependencies#0 = ${coreUrl}\ndependencies#1 = ${analyticsUrl}\n`);
    });

    test("prints which dependencies were merged after the per-dependency lines", async () => {
      const { io, out } = captureStreams();

      const code = await dispatch(["resolve", cwd], io, sharedInternals());

      expect(code).toBe(0);
      expect(out()).toBe(
        `  firebase <- ${coreUrl} (1 .script_api, download)\n` +
          `  firebase <- ${analyticsUrl} (1 .script_api, download)\n` +
          `defold-typescript resolve: merged firebase from ${coreUrl}, ${analyticsUrl}\n` +
          "defold-typescript resolve: wrote .defold-types/extensions\n",
      );
    });

    test("--json carries sharedNamespaces", async () => {
      const { io, out } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--json"], io, sharedInternals());

      expect(code).toBe(0);
      const parsed = JSON.parse(out()) as { sharedNamespaces?: unknown };
      expect(parsed.sharedNamespaces).toEqual([
        { namespace: "firebase", urls: [coreUrl, analyticsUrl] },
      ]);
    });
  });

  test("--json reports the resolved head version/channel/sha for a channel target", async () => {
    const { io, out } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(["resolve", cwd, "--defold-target", "beta", "--json"], io, {
      ...resolveInternals(url),
      // A head that resolves to a *registered* surface, so the assertion below
      // distinguishes "derived from the head" from "fell back to null".
      fetchChannelInfo: async () => ({ version: CURRENT_STABLE_DEFOLD_VERSION, sha1: "abc123" }),
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      defoldVersion: string;
      defoldChannel: string | null;
      defoldSha: string | null;
      apiSurface: string | null;
    };
    expect(parsed.defoldVersion).toBe(CURRENT_STABLE_DEFOLD_VERSION);
    expect(parsed.defoldChannel).toBe("beta");
    expect(parsed.defoldSha).toBe("abc123");
    // The surface derives from the resolved head version, never from the channel
    // pin token — `beta` would otherwise leak through as the surface id.
    expect(parsed.apiSurface).toBe(CURRENT_STABLE_SURFACE_ID);
  });

  test("--json includes pinnedVersion when the project pins the url", async () => {
    const { io, out } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);
    writeProjectLock(cwd, { extensions: { [url]: PINNED } });

    const code = await dispatch(["resolve", cwd, "--json"], io, resolveInternals(url));

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      extensions: { resolvedVersion: string; pinnedVersion?: string }[];
    };
    expect(parsed.extensions).toHaveLength(1);
    expect(parsed.extensions[0]?.resolvedVersion).toMatch(/^files-sha256:[0-9a-f]{64}$/);
    expect(parsed.extensions[0]?.pinnedVersion).toBe(archiveVersion(PINNED));
  });

  function libraryResolveInternals(url: string): {
    resolveInternals: {
      download: DownloadExtensionArchive;
      readZip: (zipPath: string) => ExtensionZip;
      cacheDir: string;
      libraryRegistry: { sourceId: string; modules: string[] }[];
      libraryDataDir: string;
    };
  } {
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const libraryData = writeAuthoredLibraryData({
      "mylib.core": "declare module 'mylib.core' {}\n",
    });
    const key = extensionArchiveKey(url);
    return {
      resolveInternals: {
        cacheDir,
        libraryRegistry: [{ sourceId: "github.com/owner/mylib", modules: ["mylib.core"] }],
        libraryDataDir: libraryData,
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: (zipPath: string) => {
          if (path.basename(path.dirname(zipPath)) !== key) {
            throw new Error(`no fake archive for ${zipPath}`);
          }
          return {
            entries: () => ["mylib-main/mylib/core.lua", "mylib-main/asset/foo.png"],
            comment: () => "",
            bytes: () => new Uint8Array(0),
            read: () => "",
          };
        },
      },
    };
  }

  // The repo name matches the registry, but the archive ships a different module
  // folder, so the match cannot be verified against `mylib.core`.
  function unverifiedLibraryResolveInternals(url: string): {
    resolveInternals: {
      download: DownloadExtensionArchive;
      readZip: (zipPath: string) => ExtensionZip;
      cacheDir: string;
      libraryRegistry: { sourceId: string; modules: string[] }[];
      libraryDataDir: string;
    };
  } {
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const libraryData = writeAuthoredLibraryData({
      "mylib.core": "declare module 'mylib.core' {}\n",
    });
    const key = extensionArchiveKey(url);
    return {
      resolveInternals: {
        cacheDir,
        libraryRegistry: [{ sourceId: "github.com/owner/mylib", modules: ["mylib.core"] }],
        libraryDataDir: libraryData,
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: (zipPath: string) => {
          if (path.basename(path.dirname(zipPath)) !== key) {
            throw new Error(`no fake archive for ${zipPath}`);
          }
          return {
            entries: () => ["mylib-main/somethingelse/init.lua"],
            read: () => "",
            comment: () => "",
            bytes: () => new Uint8Array(0),
          };
        },
      },
    };
  }

  test("--json includes a verified libraries report for a matched asset-only dependency", async () => {
    const { io, out } = captureStreams();
    const url = "https://github.com/owner/mylib/archive/main.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(["resolve", cwd, "--json"], io, libraryResolveInternals(url));

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      libraries: {
        url: string;
        source: string;
        modules: string[];
        provenance: string;
        verified: boolean;
      }[];
    };
    expect(parsed.libraries).toEqual([
      {
        url,
        source: "github.com/owner/mylib",
        modules: ["mylib.core"],
        provenance: "vendored",
        verified: true,
      },
    ]);
  });

  test("the human path prints matched library modules instead of asset-only, skipped", async () => {
    const { io, out } = captureStreams();
    const url = "https://github.com/owner/mylib/archive/main.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(["resolve", cwd], io, libraryResolveInternals(url));

    expect(code).toBe(0);
    expect(out()).toContain("mylib.core");
    expect(out()).not.toContain("asset-only, skipped");
  });

  test("the human path prints a confirmed curated native extension instead of asset-only, skipped", async () => {
    const { io, out } = captureStreams();
    const url = "https://github.com/selimanac/defold-daabbcc/archive/refs/tags/v3.0.8.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);
    const key = extensionArchiveKey(url);

    const code = await dispatch(["resolve", cwd], io, {
      resolveInternals: {
        libraryDataDir: LIBRARY_DATA_DIR,
        cacheDir: mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-")),
        libraryRegistry: [],
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: (zipPath: string) => {
          if (path.basename(path.dirname(zipPath)) !== key) {
            throw new Error(`no fake archive for ${zipPath}`);
          }
          return {
            entries: () => [
              "defold-daabbcc-3.0.8/daabbcc/ext.manifest",
              "defold-daabbcc-3.0.8/daabbcc/annotation.lua",
            ],
            read: () => "",
            comment: () => "",
            bytes: () => new Uint8Array(0),
          };
        },
      },
    });

    expect(code).toBe(0);
    expect(out()).toContain(`  daabbcc <- ${url} (native extension)\n`);
    expect(out()).not.toContain("asset-only, skipped");
  });

  test("the human path prints the declarations a dependency ships as shipped types", async () => {
    const { io, out } = captureStreams();
    const url = "https://github.com/king8fisher/defold-pixels/archive/refs/heads/main.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);
    const key = extensionArchiveKey(url);
    const contents: Record<string, string> = {
      "defold-pixels-main/types/pixels.d.ts":
        'declare module "pixels" {\n  export function fill(): void;\n}\n',
      "defold-pixels-main/types/pixels.global.d.ts":
        'declare const pixels: typeof import("pixels");\n',
    };

    const code = await dispatch(["resolve", cwd], io, {
      resolveInternals: {
        cacheDir: mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-")),
        libraryRegistry: [],
        libraryDataDir: null,
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: (zipPath: string) => {
          if (path.basename(path.dirname(zipPath)) !== key) {
            throw new Error(`no fake archive for ${zipPath}`);
          }
          return {
            entries: () => [
              "defold-pixels-main/defold-pixels/ext.manifest",
              ...Object.keys(contents),
            ],
            read: (entry: string) => contents[entry] ?? "",
            comment: () => "",
            bytes: () => new Uint8Array(0),
          };
        },
      },
    });

    expect(code).toBe(0);
    expect(out()).toContain(`  pixels <- ${url} (shipped types)\n`);
    expect(out()).not.toContain("asset-only, skipped");
  });

  test("--json reports an unverified match with verified:false and no modules", async () => {
    const { io, out } = captureStreams();
    const url = "https://github.com/other-owner/mylib/archive/main.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(
      ["resolve", cwd, "--json"],
      io,
      unverifiedLibraryResolveInternals(url),
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      libraries: { url: string; source: string; modules: string[]; verified: boolean }[];
    };
    expect(parsed.libraries).toEqual([
      {
        url,
        source: "github.com/owner/mylib",
        modules: [],
        provenance: "vendored",
        verified: false,
      },
    ] as unknown as typeof parsed.libraries);
  });

  test("the human path warns for an unverified match instead of printing modules", async () => {
    const { io, out, err } = captureStreams();
    const url = "https://github.com/other-owner/mylib/archive/main.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(["resolve", cwd], io, unverifiedLibraryResolveInternals(url));

    expect(code).toBe(0);
    expect(out()).not.toContain("mylib.core");
    expect(err()).toBe(
      `defold-typescript resolve: warning: ${url} follows a branch, so it can change without notice: run \`defold-typescript resolve --pin-urls\` to pin it to a commit\n${noSceneSource(url)}defold-typescript resolve: warning: unverified library match for ${url}: repo name matched but no shipped module path was found in the archive; not materialized\n`,
    );
  });

  // A self-documenting pure-Lua library: it ships the corpus module and its own
  // `.script_api` for the `alpha` namespace the module is published under, so the
  // confirmed corpus match decides its type surface.
  function selfDocumentingResolveInternals(url: string): {
    resolveInternals: {
      download: DownloadExtensionArchive;
      readZip: (zipPath: string) => ExtensionZip;
      cacheDir: string;
      libraryRegistry: {
        sourceId: string;
        modules: string[];
        namespaces: Record<string, string>;
      }[];
      libraryDataDir: string;
    };
  } {
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const libraryData = writeAuthoredLibraryData({
      "mylib.core": "declare module 'mylib.core' {}\n",
    });
    const key = extensionArchiveKey(url);
    return {
      resolveInternals: {
        cacheDir,
        libraryRegistry: [
          {
            sourceId: "github.com/owner/mylib",
            modules: ["mylib.core"],
            namespaces: { "mylib.core": "alpha" },
          },
        ],
        libraryDataDir: libraryData,
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: (zipPath: string) => {
          if (path.basename(path.dirname(zipPath)) !== key) {
            throw new Error(`no fake archive for ${zipPath}`);
          }
          return {
            entries: () => ["mylib-main/mylib/core.lua", "mylib-main/ext/api/alpha.script_api"],
            comment: () => "",
            bytes: () => new Uint8Array(0),
            read: () => ALPHA,
          };
        },
      },
    };
  }

  test("the human path prints the vendored-library form for a self-documenting library", async () => {
    const { io, out } = captureStreams();
    const url = "https://github.com/owner/mylib/archive/main.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(["resolve", cwd], io, selfDocumentingResolveInternals(url));

    expect(code).toBe(0);
    expect(out()).toContain(`  mylib.core <- ${url} (vendored library)\n`);
    expect(out()).not.toContain(".script_api,");
  });

  test("--json reports a superseded dependency once, as a vendored-library type surface", async () => {
    const { io, out } = captureStreams();
    const url = "https://github.com/owner/mylib/archive/main.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(
      ["resolve", cwd, "--json"],
      io,
      selfDocumentingResolveInternals(url),
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      extensions: {
        url: string;
        namespaces: string[];
        scriptApiCount: number;
        typeSurface: string;
        resolvedVersion: string;
        pinStatus: string;
      }[];
      libraries: { url: string; modules: string[] }[];
    };
    const entry = parsed.extensions[0];
    expect(entry?.typeSurface).toBe("vendored-library");
    expect(entry?.namespaces).toEqual([]);
    // The archive really does carry one `.script_api`; only the surface changed.
    expect(entry?.scriptApiCount).toBe(1);
    expect(entry?.resolvedVersion).toMatch(/^files-sha256:[0-9a-f]{64}$/);
    expect(entry?.pinStatus).toBe("unpinned");
    // Summing the two arrays yields each module exactly once.
    expect([
      ...parsed.extensions.flatMap((e) => e.namespaces),
      ...parsed.libraries.flatMap((l) => l.modules),
    ]).toEqual(["mylib.core"]);
  });

  test("--json marks a genuine native extension as an extension type surface", async () => {
    const { io, out } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(["resolve", cwd, "--json"], io, resolveInternals(url));

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      extensions: { typeSurface: string; namespaces: string[] }[];
    };
    expect(parsed.extensions[0]?.typeSurface).toBe("extension");
    expect(parsed.extensions[0]?.namespaces).toEqual(["alpha"]);
  });

  test("--json marks an asset-only dependency matching no corpus entry as no type surface", async () => {
    const { io, out } = captureStreams();
    const url = "https://example.com/unknown-asset.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const key = extensionArchiveKey(url);

    const code = await dispatch(["resolve", cwd, "--json"], io, {
      resolveInternals: {
        cacheDir,
        libraryRegistry: [],
        libraryDataDir: null,
        download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
        readZip: (zipPath: string) => {
          if (path.basename(path.dirname(zipPath)) !== key) {
            throw new Error(`no fake archive for ${zipPath}`);
          }
          return {
            entries: () => ["asset/foo.png"],
            read: () => "",
            comment: () => "",
            bytes: () => new Uint8Array(0),
          };
        },
      },
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      extensions: { typeSurface: string; namespaces: string[]; pinStatus: string }[];
    };
    expect(parsed.extensions[0]?.typeSurface).toBe("none");
    expect(parsed.extensions[0]?.namespaces).toEqual([]);
    // A content archive is still pinnable.
    expect(parsed.extensions[0]?.pinStatus).toBe("unpinned");
  });

  test("a missing game.project returns 1 and, under --json, reports ok:false", async () => {
    const { io, out } = captureStreams();

    const code = await dispatch(
      ["resolve", cwd, "--json"],
      io,
      resolveInternals("https://x/0.zip"),
    );

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as { command: string; ok: boolean; error: string };
    expect(parsed.command).toBe("resolve");
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBeDefined();
  });

  test("the human path warns on drift without a flag and exits 0", async () => {
    const { io, err } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);
    writeProjectLock(cwd, { extensions: { [url]: PINNED } });

    const code = await dispatch(["resolve", cwd], io, resolveInternals(url));

    expect(code).toBe(0);
    expect(withoutDigests(err())).toBe(
      `${noSceneSource(url)}defold-typescript resolve: warning: pin drift for ${url}: ${archiveVersion(PINNED)} -> files-sha256:<digest>\n`,
    );
  });

  test("--frozen fails on drift and leaves the lockfile alone", async () => {
    const { io, err } = captureStreams();
    const driftedUrl = "https://example.com/drifted.zip";
    const freshUrl = "https://example.com/fresh.zip";
    const freshPin = archiveIdentity({
      entries: () => ["asset/foo.png"],
      read: () => "",
      comment: () => "",
      bytes: () => new Uint8Array(0),
    });
    writeProject(`[project]\ndependencies#0 = ${driftedUrl}\ndependencies#1 = ${freshUrl}\n`);
    const lockPath = path.join(cwd, PROJECT_LOCK_FILE);
    writeProjectLock(cwd, { extensions: { [driftedUrl]: STALE, [freshUrl]: freshPin } });
    const originalLock = readFileSync(lockPath, "utf8");

    // Custom readZip that returns ALPHA for the drifted url and a no-op archive
    // for the fresh one (no entries -> asset-only branch).
    const internals = (() => {
      const base = resolveInternals(driftedUrl);
      const cacheDir = base.resolveInternals.cacheDir;
      const freshKey = extensionArchiveKey(freshUrl);
      return {
        resolveInternals: {
          libraryDataDir: null,
          cacheDir,
          download: base.resolveInternals.download,
          readZip: (zipPath: string) => {
            const key = path.basename(path.dirname(zipPath));
            if (key === extensionArchiveKey(driftedUrl)) {
              return base.resolveInternals.readZip(zipPath);
            }
            if (key === freshKey) {
              return {
                entries: () => ["asset/foo.png"],
                read: () => "",
                comment: () => "",
                bytes: () => new Uint8Array(0),
              };
            }
            throw new Error(`unexpected readZip for ${zipPath}`);
          },
        },
      };
    })();

    const code = await dispatch(["resolve", cwd, "--frozen"], io, internals);

    expect(code).toBe(1);
    expect(withoutDigests(err())).toBe(
      `${noSceneSource(driftedUrl)}${noSceneSource(freshUrl)}defold-typescript resolve: error: pin drift for ${driftedUrl}: ${archiveVersion(STALE)} -> files-sha256:<digest>\n`,
    );
    // lockfile byte-unchanged: no drift clobber
    expect(readFileSync(lockPath, "utf8")).toBe(originalLock);
  });

  describe("--frozen over Defold's library folder", () => {
    const url = "https://github.com/owner/lib/archive/refs/heads/main.zip";
    const commit = "5c33c398e3c1d3ab3c0ee0d5f8f45c4c7c4e0b21";
    const zipBytes = (lua: string) =>
      writeZipArchive(
        [
          { name: "lib-main/game.project", text: "[library]\ninclude_dirs = lib\n" },
          { name: "lib-main/lib/core.lua", text: lua },
        ],
        { comment: commit },
      );

    // The real zip reader, so a run reads the bytes the folder holds.
    function realZipInternals(): {
      resolveInternals: {
        libraryDataDir: null;
        cacheDir: string;
        download: DownloadExtensionArchive;
      };
    } {
      return {
        resolveInternals: {
          libraryDataDir: null,
          cacheDir: mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-")),
          download: async (requested) => {
            throw new Error(`no request expected: ${requested}`);
          },
        },
      };
    }

    function seedFolder(lua: string): void {
      const lib = path.join(cwd, ".internal", "lib");
      mkdirSync(lib, { recursive: true });
      writeFileSync(
        path.join(lib, "dependencies.json"),
        JSON.stringify([{ url, "commit-sha1": commit }]),
      );
      const prefix = createHash("sha1").update(url).digest("hex");
      writeFileSync(path.join(lib, `${prefix}-ZXRhZw.zip`), zipBytes(lua));
    }

    async function seedPin(): Promise<void> {
      const pinned = path.join(mkdtempSync(path.join(os.tmpdir(), "pin-")), "pin.zip");
      writeFileSync(pinned, zipBytes("return 1\n"));
      writeProjectLock(cwd, {
        extensions: { [url]: archiveIdentity(await defaultReadZip(pinned)) },
      });
    }

    test("--json reports each URL it read as coming from Defold", async () => {
      const { io, out } = captureStreams();
      writeProject(`[project]\ndependencies#0 = ${url}\n`);
      seedFolder("return 1\n");
      await seedPin();

      const code = await dispatch(["resolve", cwd, "--frozen", "--json"], io, realZipInternals());

      expect(code).toBe(0);
      expect(JSON.parse(out()).extensions[0]).toMatchObject({
        url,
        provenance: "defold",
        pinStatus: "match",
      });
    });

    test("exits 1 on drift when included files changed under an unchanged comment", async () => {
      const { io, err } = captureStreams();
      writeProject(`[project]\ndependencies#0 = ${url}\n`);
      seedFolder("return 2\n");
      await seedPin();

      const code = await dispatch(["resolve", cwd, "--frozen"], io, realZipInternals());

      expect(code).toBe(1);
      expect(err()).toContain(`pin drift for ${url}: files changed under commit:${commit}`);
    });

    test("exits 1 naming the URL when the folder holds no archive for it", async () => {
      const { io, err } = captureStreams();
      writeProject(`[project]\ndependencies#0 = ${url}\n`);
      seedFolder("return 1\n");
      await seedPin();
      for (const name of readdirSync(path.join(cwd, ".internal", "lib"))) {
        if (name.endsWith(".zip")) {
          rmSync(path.join(cwd, ".internal", "lib", name));
        }
      }

      const code = await dispatch(["resolve", cwd, "--frozen"], io, realZipInternals());

      expect(code).toBe(1);
      expect(err()).toContain(url);
      expect(err()).toContain("bob resolve");
    });
  });

  test("--frozen passes when all pins match", async () => {
    const { io, err } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    // Resolve once to learn the real digest, then pin it
    const first = await runResolve({
      cwd,
      cacheDir: mkdtempSync(path.join(os.tmpdir(), "frozen-precache-")),
      download: async () => ({ status: "ok", bytes: new TextEncoder().encode("z") }),
      readZip: resolveInternals(url).resolveInternals.readZip,
    });
    expect(first.ok).toBe(true);
    const matchingDigest = first.extensions[0]?.resolvedVersion as string;
    expect(matchingDigest).toMatch(/^files-sha256:[0-9a-f]{64}$/);
    writeProjectLock(cwd, {
      extensions: { [url]: { files: first.extensions[0]?.resolvedFiles as string } },
    });
    const lockPath = path.join(cwd, PROJECT_LOCK_FILE);
    const originalLock = readFileSync(lockPath, "utf8");

    const code = await dispatch(["resolve", cwd, "--frozen"], io, resolveInternals(url));

    expect(code).toBe(0);
    // No drift warning expected
    expect(err()).not.toContain("drift");
    expect(readFileSync(lockPath, "utf8")).toBe(originalLock);
  });

  test("--frozen fails with no lockfile and records nothing", async () => {
    const { io, err } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);

    const code = await dispatch(["resolve", cwd, "--frozen"], io, resolveInternals(url));

    expect(code).toBe(1);
    expect(err()).toContain(PROJECT_LOCK_FILE);
    expect(existsSync(path.join(cwd, PROJECT_LOCK_FILE))).toBe(false);
  });

  test("a lockfile that does not parse fails a plain resolve and stays as it was", async () => {
    const { io, err } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);
    const lockPath = path.join(cwd, PROJECT_LOCK_FILE);
    writeFileSync(lockPath, "<<<<<<< HEAD\n");

    const code = await dispatch(["resolve", cwd], io, resolveInternals(url));

    expect(code).toBe(1);
    expect(err()).toContain(PROJECT_LOCK_FILE);
    expect(readFileSync(lockPath, "utf8")).toBe("<<<<<<< HEAD\n");
  });

  test("--json carries pinStatus and --frozen still exits 1 on drift", async () => {
    const { io, out, err } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);
    writeProjectLock(cwd, { extensions: { [url]: STALE } });

    const code = await dispatch(["resolve", cwd, "--json", "--frozen"], io, resolveInternals(url));

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as {
      command: string;
      ok: boolean;
      extensions: { url: string; pinStatus: string }[];
    };
    expect(parsed.command).toBe("resolve");
    expect(parsed.ok).toBe(true);
    expect(parsed.extensions).toHaveLength(1);
    expect(parsed.extensions[0]?.url).toBe(url);
    expect(parsed.extensions[0]?.pinStatus).toBe("drift");
    expect(withoutDigests(err())).toBe(
      `${noSceneSource(url)}defold-typescript resolve: error: 1 extension pin(s) drifted:\n  ${url}: ${archiveVersion(STALE)} -> files-sha256:<digest>\n`,
    );
  });

  describe("drift between two real archives", () => {
    const url = "https://github.com/owner/mylib/archive/main.zip";
    const COMMIT = "1".repeat(40);
    const OTHER_COMMIT = "2".repeat(40);
    const archive = (commit: string, lua: string): Uint8Array =>
      writeZipArchive(
        [
          {
            name: "mylib-main/game.project",
            text: "[project]\ntitle = mylib\n\n[library]\ninclude_dirs = mylib\n",
          },
          { name: "mylib-main/mylib/core.lua", text: lua },
        ],
        { comment: commit },
      );
    const serving = (bytes: Uint8Array) => ({
      resolveInternals: {
        libraryDataDir: null,
        cacheDir: mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-")),
        download: async () => ({ status: "ok" as const, bytes }),
      },
    });
    const BASE = archive(COMMIT, "return {}\n");
    const EDITED = archive(COMMIT, "return { edited = true }\n");

    async function pinnedProject(): Promise<void> {
      writeProject(`[project]\ndependencies#0 = ${url}\n`);
      expect(await dispatch(["resolve", cwd], captureStreams().io, serving(BASE))).toBe(0);
    }

    test("a plain run warns that the files changed under the commit", async () => {
      await pinnedProject();
      const { io, err } = captureStreams();

      const code = await dispatch(["resolve", cwd], io, serving(EDITED));

      expect(code).toBe(0);
      expect(err()).toContain(
        `warning: pin drift for ${url}: files changed under commit:${COMMIT}\n`,
      );
    });

    test("--frozen exits with the same line as an error", async () => {
      await pinnedProject();
      const { io, err } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--frozen"], io, serving(EDITED));

      expect(code).toBe(1);
      expect(err()).toContain(
        `error: pin drift for ${url}: files changed under commit:${COMMIT}\n`,
      );
    });

    test("--frozen --json names the same case and reports both hashes", async () => {
      await pinnedProject();
      const { io, out, err } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--frozen", "--json"], io, serving(EDITED));

      expect(code).toBe(1);
      expect(err()).toContain(`  ${url}: files changed under commit:${COMMIT}\n`);
      const { extensions } = JSON.parse(out()) as {
        extensions: { pinStatus: string; pinnedFiles: string; resolvedFiles: string }[];
      };
      expect(extensions[0]?.pinStatus).toBe("drift");
      expect(extensions[0]?.pinnedFiles).toMatch(/^[0-9a-f]{64}$/);
      expect(extensions[0]?.resolvedFiles).toMatch(/^[0-9a-f]{64}$/);
      expect(extensions[0]?.pinnedFiles).not.toBe(extensions[0]?.resolvedFiles as string);
    });

    test("a changed commit names the two commits, even over identical files", async () => {
      await pinnedProject();
      const { io, err } = captureStreams();

      const code = await dispatch(
        ["resolve", cwd],
        io,
        serving(archive(OTHER_COMMIT, "return {}\n")),
      );

      expect(code).toBe(0);
      expect(err()).toContain(
        `warning: pin drift for ${url}: commit:${COMMIT} -> commit:${OTHER_COMMIT}\n`,
      );
    });
  });

  test("--library-data reads library data from the data folder its directory holds for this CLI", async () => {
    const { io, out } = captureStreams();
    const url = "https://github.com/owner/mylib/archive/main.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);
    const { resolveInternals: seams } = libraryResolveInternals(url);
    const localData = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-local-data-"));
    renameSync(seams.libraryDataDir, path.join(localData, "0.1.0"));

    const code = await dispatch(["resolve", cwd, "--json", "--library-data", localData], io, {
      cliVersion: "0.1.5",
      resolveInternals: {
        libraryDataDir: null,
        cacheDir: seams.cacheDir,
        download: seams.download,
        readZip: seams.readZip,
      },
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { libraries: { source: string; modules: string[] }[] };
    expect(parsed.libraries.map(({ source, modules }) => ({ source, modules }))).toEqual([
      { source: "github.com/owner/mylib", modules: ["mylib.core"] },
    ]);
  });

  test("--library-data with no data folder for this CLI fails before any download", async () => {
    const { io, err } = captureStreams();
    const url = "https://example.com/alpha.zip";
    writeProject(`[project]\ndependencies#0 = ${url}\n`);
    const empty = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-empty-data-"));
    let downloads = 0;
    const { resolveInternals: seams } = resolveInternals(url);

    const code = await dispatch(["resolve", cwd, "--library-data", empty], io, {
      cliVersion: "0.1.5",
      resolveInternals: {
        ...seams,
        download: async (...args) => {
          downloads++;
          return seams.download(...args);
        },
      },
    });

    expect(code).toBe(1);
    expect(err()).toContain(empty);
    expect(err()).toContain("0.1.5");
    expect(downloads).toBe(0);
    expect(existsSync(path.join(cwd, ".defold-types"))).toBe(false);
  });

  test("--library-data without a directory is a usage error", async () => {
    const { io, err } = captureStreams();
    writeProject("[project]\n");

    const code = await dispatch(["resolve", cwd, "--library-data"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(1);
    expect(err()).toContain("--library-data <dir>");
    expect(existsSync(path.join(cwd, ".defold-types"))).toBe(false);
  });

  function writePin(pkg: Record<string, unknown>): void {
    writeFileSync(path.join(cwd, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  }

  test("resolve --json reports the bad pin key as a warning and stays ok", async () => {
    writeProject("[project]\n");
    writePin({ "defold-typescript": { "defold-version": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["resolve", cwd, "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { ok: boolean; warnings: string[] };
    expect(parsed.ok).toBe(true);
    const warning = parsed.warnings.find((w) => w.includes("defold-version"));
    expect(warning).toBeDefined();
    expect(warning).toContain("defold-target");
  });

  test("a bad pin key does not become a resolve pin: resolution is unchanged", async () => {
    writeProject("[project]\n");
    writePin({ "defold-typescript": { "defold-version": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["resolve", cwd, "--json"], io, {
      detectEditorVersion: () => null,
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as { defoldVersion: string; defoldVersionSource: string };
    expect(parsed.defoldVersionSource).toBe("default");
    expect(parsed.defoldVersion).toBe(CURRENT_STABLE_DEFOLD_VERSION);
  });

  test("a valid pin produces no pin-key warning on the resolve payload", async () => {
    writeProject("[project]\n");
    writePin({ "defold-typescript": { "defold-target": CURRENT_STABLE_DEFOLD_VERSION } });
    const { io, out, err } = captureStreams();

    const code = await dispatch(["resolve", cwd, "--json"], io);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as Record<string, unknown>;
    expect(parsed.warnings).toBeUndefined();
    expect(err()).toBe("");
  });

  test("non-JSON resolve writes the bad pin key to stderr once", async () => {
    writeProject("[project]\n");
    writePin({ "defold-typescript": { "defold-version": "1.12.4" } });
    const { io, err } = captureStreams();

    const code = await dispatch(["resolve", cwd], io, { detectEditorVersion: () => null });

    expect(code).toBe(0);
    const stderr = err();
    expect(stderr).toContain("defold-target");
    expect(stderr.split("defold-version").length - 1).toBe(1);
  });
});

describe("dispatch init --template", () => {
  test("--template minimal writes the minimal scaffold and returns 0", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd, "--template", "minimal"], io);

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(out()).toMatch(/defold-typescript init: wrote/);
    expect(existsSync(path.join(cwd, "src", "main.ts"))).toBe(true);
    expect(readFileSync(path.join(cwd, "src", "main.ts"), "utf8")).not.toContain("vmath");
  });

  test("--template=minimal behaves identically to the spaced form", () => {
    const { io, out } = captureStreams();

    const code = dispatch(["init", cwd, "--template=minimal"], io);

    expect(code).toBe(0);
    expect(out()).toMatch(/defold-typescript init: wrote/);
    expect(readFileSync(path.join(cwd, "src", "main.ts"), "utf8")).not.toContain("vmath");
  });

  test("an unknown template returns 1 and names the valid templates on stderr", () => {
    const { io, out, err } = captureStreams();

    const code = dispatch(["init", cwd, "--template", "nope"], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toMatch(/default/);
    expect(err()).toMatch(/minimal/);
  });

  test("an unknown template under --json emits the init error result shape", () => {
    const { io, out } = captureStreams();

    const code = dispatch(["init", cwd, "--template", "nope", "--json"], io);

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as { command: string; ok: boolean; error?: string };
    expect(parsed.command).toBe("init");
    expect(parsed.ok).toBe(false);
    expect(typeof parsed.error).toBe("string");
  });

  test("--template value is consumed and never leaks into the positional path", () => {
    const target = path.join(cwd, "fresh");
    const { io, out } = captureStreams();

    const code = dispatch(["init", target, "--template", "minimal"], io);

    expect(code).toBe(0);
    expect(out()).toMatch(/defold-typescript init: wrote/);
    expect(existsSync(path.join(target, "game.project"))).toBe(true);
    expect(existsSync(path.join(cwd, "minimal"))).toBe(false);
  });

  test("run propagates the engine exit code", async () => {
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const { io, err } = captureStreams();

    const code = await dispatch(["run", cwd], io, {
      detectEditorVersion: () => null,
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: (p) => p === projectc || p === engine,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(7) }),
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(7);
    expect(err()).toBe("");
  });

  test("run with no compiled project returns 1 with an actionable error", async () => {
    const { io, err } = captureStreams();

    const code = await dispatch(["run", cwd], io, {
      detectEditorVersion: () => null,
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: () => false,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(1);
    expect(err()).toContain("build/default");
    expect(err()).toMatch(/bob build|bob run/);
  });

  test("run --json on a missing build emits ok:false with the error", async () => {
    const { io, out } = captureStreams();

    const code = await dispatch(["run", cwd, "--json"], io, {
      detectEditorVersion: () => null,
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: () => false,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as { command: string; ok: boolean; error: string };
    expect(parsed.command).toBe("run");
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain("build/default");
  });

  test("run passes post-`--` args through and emits the run envelope on --json", async () => {
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build/x86_64-linux/dmengine");
    const spawned: string[][] = [];
    const { io, out } = captureStreams();

    const code = await dispatch(["run", cwd, "--json", "--", "--windowed"], io, {
      detectEditorVersion: () => null,
      runInternals: {
        platform: "linux",
        arch: "x64",
        probe: (p) => p === projectc || p === engine,
        spawn: (argv) => {
          spawned.push(argv);
          return { kill: () => {}, exited: Promise.resolve(0) };
        },
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(0);
    expect(spawned[0]).toEqual([engine, projectc, "--windowed"]);
    const parsed = JSON.parse(out()) as {
      command: string;
      ok: boolean;
      enginePath: string;
      projectc: string;
      exitCode: number;
    };
    expect(parsed.command).toBe("run");
    expect(parsed.ok).toBe(true);
    expect(parsed.enginePath).toBe(engine);
    expect(parsed.projectc).toBe(projectc);
    expect(parsed.exitCode).toBe(0);
  });

  for (const engineArgs of [["--wait", "100"], ["--extensions"]]) {
    test(`run hands the engine post-\`--\` ${engineArgs[0]} instead of parsing it as a CLI flag`, async () => {
      const projectc = path.join(cwd, "build/default/game.projectc");
      const engine = path.join(cwd, "build/x86_64-linux/dmengine");
      const spawned: string[][] = [];
      const { io } = captureStreams();

      const code = await dispatch(["run", cwd, "--", ...engineArgs], io, {
        detectEditorVersion: () => null,
        runInternals: {
          platform: "linux",
          arch: "x64",
          probe: (p) => p === projectc || p === engine,
          spawn: (argv) => {
            spawned.push(argv);
            return { kill: () => {}, exited: Promise.resolve(0) };
          },
          copyAside: (p) => p,
          chmod: () => {},
        },
      });

      expect(code).toBe(0);
      expect(spawned[0]).toEqual([engine, projectc, ...engineArgs]);
    });
  }

  test("run forwards a post-`--` --json to the engine without switching the CLI to JSON", async () => {
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build/x86_64-linux/dmengine");
    const spawned: string[][] = [];
    const { io, out } = captureStreams();

    const code = await dispatch(["run", cwd, "--", "--json"], io, {
      detectEditorVersion: () => null,
      runInternals: {
        platform: "linux",
        arch: "x64",
        probe: (p) => p === projectc || p === engine,
        spawn: (argv) => {
          spawned.push(argv);
          return { kill: () => {}, exited: Promise.resolve(0) };
        },
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(0);
    expect(spawned[0]).toEqual([engine, projectc, "--json"]);
    expect(out()).not.toContain('"command"');
  });

  // The scans these cover read `head` *before* the flag preamble, so widening one
  // back to `argv` returns without ever spawning -- a failure shape the three
  // preamble cases above cannot see. The short aliases carry their own rows
  // because each short alias is scanned separately from its long form -- the
  // early exits are two `head.includes` calls joined by `||`, so one operand can
  // be widened back to `argv` while the other stays correct and keeps the
  // long-form row green.
  const POST_DELIMITER_EARLY_EXIT_ARGS = [
    ["--help"],
    ["-h"],
    ["--version"],
    ["-v"],
    ["--channel", "beta"],
    ["--defold-version=1.9.0"],
    ["--editor-run"],
  ];

  for (const engineArgs of POST_DELIMITER_EARLY_EXIT_ARGS) {
    test(`run hands the engine post-\`--\` ${engineArgs[0]} instead of exiting early`, async () => {
      const projectc = path.join(cwd, "build/default/game.projectc");
      const engine = path.join(cwd, "build/x86_64-linux/dmengine");
      const spawned: string[][] = [];
      const { io, out } = captureStreams();

      const code = await dispatch(["run", cwd, "--", ...engineArgs], io, {
        detectEditorVersion: () => null,
        runInternals: {
          platform: "linux",
          arch: "x64",
          probe: (p) => p === projectc || p === engine,
          spawn: (argv) => {
            spawned.push(argv);
            return { kill: () => {}, exited: Promise.resolve(0) };
          },
          copyAside: (p) => p,
          chmod: () => {},
        },
      });

      expect(code).toBe(0);
      expect(spawned[0]).toEqual([engine, projectc, ...engineArgs]);
      expect(out()).toBe("");
    });
  }

  test("run warns on stderr when the detected editor drifts from a version pin, exit code intact", async () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const { io, err } = captureStreams();

    const code = await dispatch(["run", cwd], io, {
      detectEditorVersion: () => "1.13.0",
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: (p) => p === projectc || p === engine,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(7) }),
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(7);
    const stderr = err();
    expect(stderr).toContain("1.13.0");
    expect(stderr).toContain("1.12.4");
    expect(stderr).toContain("set-target --detected");
  });

  test("run --json adds warnings and pinMismatch on drift, leaving enginePath and exitCode intact", async () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const { io, out } = captureStreams();

    const code = await dispatch(["run", cwd, "--json"], io, {
      detectEditorVersion: () => "1.13.0",
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: (p) => p === projectc || p === engine,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      command: string;
      enginePath: string;
      exitCode: number;
      warnings?: string[];
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(parsed.command).toBe("run");
    expect(parsed.enginePath).toBe(engine);
    expect(parsed.exitCode).toBe(0);
    expect(parsed.warnings?.some((w) => w.includes("set-target --detected"))).toBe(true);
    expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
  });

  test("run --fail-on-drift exits non-zero when a clean engine run drifts from the pin", async () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const { io, err } = captureStreams();

    const code = await dispatch(["run", cwd, "--fail-on-drift"], io, {
      detectEditorVersion: () => "1.13.0",
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: (p) => p === projectc || p === engine,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(1);
    expect(err()).toContain("set-target --detected");
  });

  test("run --fail-on-drift returns the engine's own failure code, never masking it", async () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const { io } = captureStreams();

    const code = await dispatch(["run", cwd, "--fail-on-drift"], io, {
      detectEditorVersion: () => "1.13.0",
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: (p) => p === projectc || p === engine,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(7) }),
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(7);
  });

  test("run --fail-on-drift is never forwarded to the engine after --", async () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const spawnedArgs: string[][] = [];
    const { io } = captureStreams();

    const code = await dispatch(["run", cwd, "--fail-on-drift", "--", "--verbose"], io, {
      detectEditorVersion: () => "1.13.0",
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: (p) => p === projectc || p === engine,
        spawn: (argv: string[]) => {
          spawnedArgs.push(argv);
          return { kill: () => {}, exited: Promise.resolve(0) };
        },
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(1);
    expect(spawnedArgs.flat()).toContain("--verbose");
    expect(spawnedArgs.flat()).not.toContain("--fail-on-drift");
  });

  test("run carries the unresolvable-target notice on stderr and in its --json envelope", async () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": UNREGISTERED_TARGET } }, null, 2)}\n`,
    );
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const runInternals = {
      platform: "darwin" as const,
      arch: "arm64" as const,
      probe: (candidate: string) => candidate === projectc || candidate === engine,
      spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
      copyAside: (candidate: string) => candidate,
      chmod: () => {},
    };

    const plain = captureStreams();
    const plainCode = await dispatch(["run", cwd], plain.io, {
      detectEditorVersion: () => null,
      runInternals,
    });

    expect(plainCode).toBe(0);
    expect(plain.err()).toContain("the API registry cannot provide");

    const jsonRun = captureStreams();
    const jsonCode = await dispatch(["run", cwd, "--json"], jsonRun.io, {
      detectEditorVersion: () => null,
      runInternals,
    });

    expect(jsonCode).toBe(0);
    const parsed = JSON.parse(jsonRun.out()) as {
      warnings?: string[];
      unresolvableTarget?: { target: string; available: string[] };
    };
    expect(parsed.warnings?.some((w) => w.includes("the API registry cannot provide"))).toBe(true);
    expect(parsed.unresolvableTarget).toEqual({
      target: UNREGISTERED_TARGET,
      available: registeredTargetVersions(),
    });
  });

  test("run stays silent when the editor matches the pin or the pin is a channel", async () => {
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const runInternals = {
      platform: "darwin" as const,
      arch: "arm64" as const,
      probe: (p: string) => p === projectc || p === engine,
      spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
      copyAside: (p: string) => p,
      chmod: () => {},
    };

    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const matched = captureStreams();
    const matchCode = await dispatch(["run", cwd, "--json"], matched.io, {
      detectEditorVersion: () => "1.12.4",
      runInternals,
    });
    expect(matchCode).toBe(0);
    expect(matched.out()).not.toContain("set-target --detected");
    expect(matched.out()).not.toContain("pinMismatch");

    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "stable" } }, null, 2)}\n`,
    );
    const channel = captureStreams();
    const channelCode = await dispatch(["run", cwd, "--json"], channel.io, {
      detectEditorVersion: () => "1.13.0",
      runInternals,
    });
    expect(channelCode).toBe(0);
    expect(channel.out()).not.toContain("set-target --detected");
    expect(channel.out()).not.toContain("pinMismatch");
  });

  test("run with no project path derives the project dir from args before -- so drift still fires", async () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const spawned: string[][] = [];
    const { io, err } = captureStreams();
    const previous = process.cwd();
    process.chdir(cwd);
    const resolved = process.cwd();
    const projectc = path.join(resolved, "build/default/game.projectc");
    const engine = path.join(resolved, "build", MAC_BUILD_FOLDER, "dmengine");
    try {
      const code = await dispatch(["run", "--", "--windowed"], io, {
        detectEditorVersion: () => "1.13.0",
        runInternals: {
          platform: "darwin",
          arch: "arm64",
          probe: (p) => p === projectc || p === engine,
          spawn: (argv) => {
            spawned.push(argv);
            return { kill: () => {}, exited: Promise.resolve(7) };
          },
          copyAside: (p) => p,
          chmod: () => {},
        },
      });

      expect(code).toBe(7);
      const stderr = err();
      expect(stderr).toContain("1.13.0");
      expect(stderr).toContain("1.12.4");
      expect(stderr).toContain("set-target --detected");
      expect(spawned[0]?.[spawned[0].length - 1]).toBe("--windowed");
    } finally {
      process.chdir(previous);
    }
  });

  test("run --json with no project path emits pinMismatch and passes args through", async () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const spawned: string[][] = [];
    const { io, out } = captureStreams();
    const previous = process.cwd();
    process.chdir(cwd);
    const resolved = process.cwd();
    const projectc = path.join(resolved, "build/default/game.projectc");
    const engine = path.join(resolved, "build", MAC_BUILD_FOLDER, "dmengine");
    try {
      const code = await dispatch(["run", "--json", "--", "--windowed"], io, {
        detectEditorVersion: () => "1.13.0",
        runInternals: {
          platform: "darwin",
          arch: "arm64",
          probe: (p) => p === projectc || p === engine,
          spawn: (argv) => {
            spawned.push(argv);
            return { kill: () => {}, exited: Promise.resolve(0) };
          },
          copyAside: (p) => p,
          chmod: () => {},
        },
      });

      expect(code).toBe(0);
      const parsed = JSON.parse(out()) as {
        enginePath: string;
        exitCode: number;
        warnings?: string[];
        pinMismatch?: { installed: string; pinned: string };
      };
      expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
      expect(parsed.warnings?.some((w) => w.includes("set-target --detected"))).toBe(true);
      expect(parsed.enginePath).toBe(engine);
      expect(parsed.exitCode).toBe(0);
      expect(spawned[0]?.[spawned[0].length - 1]).toBe("--windowed");
    } finally {
      process.chdir(previous);
    }
  });

  test("run with an explicit project path before -- still drifts and passes args through", async () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const spawned: string[][] = [];
    const { io, out } = captureStreams();

    const code = await dispatch(["run", cwd, "--json", "--", "--windowed"], io, {
      detectEditorVersion: () => "1.13.0",
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: (p) => p === projectc || p === engine,
        spawn: (argv) => {
          spawned.push(argv);
          return { kill: () => {}, exited: Promise.resolve(0) };
        },
        copyAside: (p) => p,
        chmod: () => {},
      },
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as {
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
    expect(spawned[0]?.[spawned[0].length - 1]).toBe("--windowed");
  });
});

describe("dispatch upgrade", () => {
  const USAGE =
    "Usage: defold-typescript <init|init-agents|upgrade|set-target|build|watch|reload|wall|setup-debug|resolve|scene-types|bob|run|view|export-types|library> [path]\n" +
    "Run `defold-typescript --help` for per-command usage and flags.\n";

  function upgradeHarness(opts?: {
    latest?: string;
    running?: string;
    exitCodes?: number[];
    outputs?: string[];
    stdouts?: string[];
    offline?: boolean;
    env?: NodeJS.ProcessEnv;
  }): {
    internals: Parameters<typeof dispatch>[2];
    spawned: { argv: string[]; cwd: string; capture: boolean }[];
  } {
    const spawned: { argv: string[]; cwd: string; capture: boolean }[] = [];
    const exitCodes = [...(opts?.exitCodes ?? [])];
    const outputs = [...(opts?.outputs ?? [])];
    const stdouts = [...(opts?.stdouts ?? [])];
    return {
      spawned,
      internals: {
        cliVersion: opts?.running ?? "1.2.0",
        detectEditorVersion: () => null,
        upgradeInternals: {
          fetch: async () => {
            if (opts?.offline) {
              throw new Error("getaddrinfo ENOTFOUND registry.npmjs.org");
            }
            return new Response(JSON.stringify({ version: opts?.latest ?? "1.3.0" }));
          },
          spawn: (argv, spawnCwd, spawnOpts) => {
            spawned.push({ argv, cwd: spawnCwd, capture: spawnOpts?.capture === true });
            const output = outputs.shift();
            const stdout = stdouts.shift();
            return {
              exited: Promise.resolve(exitCodes.shift() ?? 0),
              ...(output !== undefined ? { output: Promise.resolve(output) } : {}),
              ...(stdout !== undefined ? { stdout: Promise.resolve(stdout) } : {}),
            };
          },
          env: opts?.env ?? { npm_config_user_agent: "bun/1.2.0 npm/? node/?" },
        },
      },
    };
  }

  const delegatedInit = (written: readonly string[]): string =>
    `${JSON.stringify({ command: "init", ok: true, written })}\n`;

  const seedInstalledCli = (version: string): void => {
    const dir = path.join(cwd, "node_modules", "@defold-typescript", "cli");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version }));
  };

  const handOffs = (spawned: { argv: string[] }[]): string[][] =>
    spawned
      .map((s) => s.argv)
      .filter((argv) => argv.some((a) => a.startsWith("@defold-typescript/cli@")));

  test("a behind CLI hands off to the resolved version, exactly once", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io } = captureStreams();
    const { internals, spawned } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });

    const code = await dispatch(["upgrade", cwd], io, internals);

    expect(code).toBe(0);
    expect(handOffs(spawned)).toEqual([
      [
        "bunx",
        "@defold-typescript/cli@1.3.0",
        "init",
        ".",
        "--force",
        "--suppress-install-reminder",
      ],
    ]);
    expect(spawned[0]?.cwd).toBe(cwd);
  });

  test("a scaffold decision the upgrade took reaches stderr and the --json envelope", async () => {
    const seedSkippedClaim = (): void => {
      writeFileSync(path.join(cwd, "game.project"), "[project]\n");
      writeFileSync(
        path.join(cwd, "tsconfig.json"),
        `${JSON.stringify({ compilerOptions: {}, include: ["game/**/*.ts"] })}\n`,
      );
      mkdirSync(path.join(cwd, "game"), { recursive: true });
      writeFileSync(path.join(cwd, "game", "main.ts"), "// entry\n");
      writeFileSync(path.join(cwd, "game", "helper.lua"), "return {}\n");
    };

    seedSkippedClaim();
    const plain = captureStreams();
    const plainRun = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });
    expect(await dispatch(["upgrade", cwd], plain.io, plainRun.internals)).toBe(0);
    expect(plain.err()).toContain("game");

    const jsonRun = captureStreams();
    const jsonInternals = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });
    expect(await dispatch(["upgrade", cwd, "--json"], jsonRun.io, jsonInternals.internals)).toBe(0);
    const parsed = JSON.parse(jsonRun.out().trim()) as { warnings?: string[] };
    expect((parsed.warnings ?? []).some((w) => w.includes("game"))).toBe(true);
  });

  test("a preserved debug launcher reaches stderr and the upgrade JSON warnings", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    mkdirSync(path.join(cwd, ".vscode"), { recursive: true });
    const launcherPath = path.join(cwd, ".vscode", "defold-debug.ts");
    writeFileSync(launcherPath, 'console.log("custom launcher");\n');

    const plain = captureStreams();
    const plainRun = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });
    expect(await dispatch(["upgrade", cwd], plain.io, plainRun.internals)).toBe(0);
    expect(plain.err()).toContain("defold-typescript upgrade: .vscode/defold-debug.ts");
    expect(plain.err()).toContain("normalized-content checksum");

    const jsonRun = captureStreams();
    const jsonInternals = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });
    expect(await dispatch(["upgrade", cwd, "--json"], jsonRun.io, jsonInternals.internals)).toBe(0);
    const parsed = JSON.parse(jsonRun.out().trim()) as { warnings: string[]; written: string[] };
    expect(parsed.warnings.some((warning) => warning.includes("normalized-content checksum"))).toBe(
      true,
    );
    expect(parsed.written).not.toContain(".vscode/defold-debug.ts");
    expect(readFileSync(launcherPath, "utf8")).toBe('console.log("custom launcher");\n');
  });

  test("a scaffold decision survives the install that fails after it", async () => {
    const seedSkippedClaim = (): void => {
      writeFileSync(path.join(cwd, "game.project"), "[project]\n");
      writeFileSync(
        path.join(cwd, "tsconfig.json"),
        `${JSON.stringify({ compilerOptions: {}, include: ["game/**/*.ts"] })}\n`,
      );
      mkdirSync(path.join(cwd, "game"), { recursive: true });
      writeFileSync(path.join(cwd, "game", "main.ts"), "// entry\n");
      writeFileSync(path.join(cwd, "game", "helper.lua"), "return {}\n");
    };

    seedSkippedClaim();
    const failing = captureStreams();
    const failingRun = upgradeHarness({ running: "1.3.0", latest: "1.3.0", exitCodes: [9] });

    expect(await dispatch(["upgrade", cwd], failing.io, failingRun.internals)).toBe(9);
    expect(failing.err()).toContain("game");
    expect(failing.err()).toContain("exited with code 9");
    expect(failing.out()).not.toContain("1.3.0 -> 1.3.0");

    const ok = captureStreams();
    const okRun = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });

    expect(await dispatch(["upgrade", cwd], ok.io, okRun.internals)).toBe(0);
    expect(
      ok
        .err()
        .split("\n")
        .filter((line) => line.includes("game")),
    ).toHaveLength(1);
    expect(
      ok
        .out()
        .split("\n")
        .filter((line) => line.includes("->")),
    ).toHaveLength(1);

    const jsonRun = captureStreams();
    const jsonInternals = upgradeHarness({ running: "1.3.0", latest: "1.3.0", exitCodes: [9] });

    expect(await dispatch(["upgrade", cwd, "--json"], jsonRun.io, jsonInternals.internals)).toBe(9);
    const parsed = JSON.parse(jsonRun.out().trim()) as { warnings?: string[]; error?: string };
    expect((parsed.warnings ?? []).some((w) => w.includes("game"))).toBe(true);
    expect(parsed.error).toContain("exited with code 9");
    expect(jsonRun.err()).toBe("");
  });

  test("a failing plain hand-off writes only its error", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, err } = captureStreams();
    const { internals } = upgradeHarness({
      running: "1.2.0",
      latest: "1.3.0",
      exitCodes: [7],
    });

    expect(await dispatch(["upgrade", cwd], io, internals)).toBe(7);
    expect(
      err()
        .split("\n")
        .filter((line) => line.length > 0),
    ).toHaveLength(1);
  });

  test("a successful hand-off is followed by the install command and reports from -> to", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    seedInstalledCli("1.1.0");
    const { io, out } = captureStreams();
    const { internals, spawned } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });

    const code = await dispatch(["upgrade", cwd], io, internals);

    expect(code).toBe(0);
    expect(spawned.map((s) => s.argv).at(-1)).toEqual(["bun", "install"]);
    expect(out()).toBe("defold-typescript upgrade: 1.1.0 -> 1.3.0\n");
  });

  test("the summary line names the project's prior version, under the latest binary", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    seedInstalledCli("1.2.0");
    const { io, out } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });

    expect(await dispatch(["upgrade", cwd], io, internals)).toBe(0);
    expect(out()).toBe("defold-typescript upgrade: 1.2.0 -> 1.3.0\n");
  });

  test("the summary line claims already latest only when the project was", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    seedInstalledCli("1.3.0");
    const { io, out } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });

    expect(await dispatch(["upgrade", cwd], io, internals)).toBe(0);
    expect(out()).toBe(
      "defold-typescript upgrade: 1.3.0 -> 1.3.0 (already latest; re-scaffolded managed files)\n",
    );
  });

  test("the summary line tells distinct digit-led prereleases apart", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    seedInstalledCli("1.3.0-1alpha");
    const { io, out } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.3.0-1beta", latest: "1.3.0-1beta" });

    expect(await dispatch(["upgrade", cwd], io, internals)).toBe(0);
    expect(out()).toBe("defold-typescript upgrade: 1.3.0-1alpha -> 1.3.0-1beta\n");
  });

  test("the summary line reads none when no earlier version is found", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });

    expect(await dispatch(["upgrade", cwd], io, internals)).toBe(0);
    expect(out()).toBe("defold-typescript upgrade: none -> 1.3.0\n");
  });

  test("the install command follows the detected package manager", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io } = captureStreams();
    const { internals, spawned } = upgradeHarness({
      running: "1.2.0",
      latest: "1.3.0",
      env: { npm_config_user_agent: "pnpm/9.0.0" },
    });

    await dispatch(["upgrade", cwd], io, internals);

    expect(spawned.map((s) => s.argv).at(-1)).toEqual(["pnpm", "install"]);
    expect(spawned[0]?.argv[0]).toBe("pnpm");
  });

  test("an already-latest CLI re-scaffolds in process and installs, spawning no hand-off", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io } = captureStreams();
    const { internals, spawned } = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });

    const code = await dispatch(["upgrade", cwd], io, internals);

    expect(code).toBe(0);
    expect(handOffs(spawned)).toEqual([]);
    expect(spawned.map((s) => s.argv)).toEqual([["bun", "install"]]);
    expect(existsSync(path.join(cwd, "tsconfig.json"))).toBe(true);
  });

  test("a failing hand-off propagates its exit code and never installs", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, err } = captureStreams();
    const { internals, spawned } = upgradeHarness({
      running: "1.2.0",
      latest: "1.3.0",
      exitCodes: [7],
    });

    const code = await dispatch(["upgrade", cwd], io, internals);

    expect(code).toBe(7);
    expect(spawned.map((s) => s.argv)).toEqual([
      [
        "bunx",
        "@defold-typescript/cli@1.3.0",
        "init",
        ".",
        "--force",
        "--suppress-install-reminder",
      ],
    ]);
    expect(err()).toContain("7");
  });

  test("offline exits 1 with an actionable message, spawning nothing and writing nothing", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, err } = captureStreams();
    const { internals, spawned } = upgradeHarness({ offline: true });

    const code = await dispatch(["upgrade", cwd], io, internals);

    expect(code).toBe(1);
    expect(spawned).toEqual([]);
    expect(err()).toMatch(/network connection/i);
    expect(existsSync(path.join(cwd, "tsconfig.json"))).toBe(false);
    expect(existsSync(path.join(cwd, "mise.toml"))).toBe(false);
  });

  test("update is a strict alias for upgrade", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io } = captureStreams();
    const { internals, spawned } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });

    const code = await dispatch(["update", cwd], io, internals);

    expect(code).toBe(0);
    expect(handOffs(spawned)).toEqual([
      [
        "bunx",
        "@defold-typescript/cli@1.3.0",
        "init",
        ".",
        "--force",
        "--suppress-install-reminder",
      ],
    ]);
  });

  test("--json carries ok, from/to and handedOff, and writes nothing to stderr", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    seedInstalledCli("1.1.0");
    const { io, out, err } = captureStreams();
    const { internals, spawned } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });

    const code = await dispatch(["upgrade", cwd, "--json"], io, internals);

    expect(code).toBe(0);
    // Both children must be captured, or their prose would share stdout with the
    // envelope; the seam assertion is what makes the single-document check real.
    expect(spawned).toHaveLength(2);
    expect(spawned.every((s) => s.capture)).toBe(true);
    expect(out().trim()).not.toContain("\n");
    const parsed = JSON.parse(out().trim()) as {
      command: string;
      ok: boolean;
      from: string;
      to: string;
      handedOff: boolean;
    };
    expect(parsed).toMatchObject({
      command: "upgrade",
      ok: true,
      from: "1.1.0",
      to: "1.3.0",
      handedOff: true,
    });
    expect(err()).toBe("");
  });

  test("--json leaves from out when the project had no earlier version", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });

    expect(await dispatch(["upgrade", cwd, "--json"], io, internals)).toBe(0);
    const parsed = JSON.parse(out().trim()) as object;
    expect(parsed).toMatchObject({ ok: true, to: "1.3.0", handedOff: true });
    expect("from" in parsed).toBe(false);
  });

  test("upgrade warns on stderr when the detected editor drifts from a version pin", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const { io, err } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });
    const drifting = { ...internals, detectEditorVersion: (): string => "1.13.0" };

    const code = await dispatch(["upgrade", cwd], io, drifting);

    expect(code).toBe(0);
    expect(err()).toContain("1.13.0");
    expect(err()).toContain("1.12.4");
    expect(err()).toContain("set-target --detected");
  });

  test("upgrade --json folds the drift notice into warnings and adds pinMismatch", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const { io, out } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });
    const drifting = { ...internals, detectEditorVersion: (): string => "1.13.0" };

    const code = await dispatch(["upgrade", cwd, "--json"], io, drifting);

    expect(code).toBe(0);
    const parsed = JSON.parse(out().trim()) as {
      ok: boolean;
      warnings?: string[];
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.warnings?.some((w) => w.includes("set-target --detected"))).toBe(true);
    expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
  });

  test("upgrade carries the unresolvable-target notice on stderr and in --json warnings", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": UNREGISTERED_TARGET } }, null, 2)}\n`,
    );

    const plain = captureStreams();
    const { internals } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });
    const plainCode = await dispatch(["upgrade", cwd], plain.io, internals);

    expect(plainCode).toBe(0);
    expect(plain.err()).toContain("the API registry cannot provide");

    const jsonRun = captureStreams();
    const { internals: internals2 } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });
    const jsonCode = await dispatch(["upgrade", cwd, "--json"], jsonRun.io, internals2);

    expect(jsonCode).toBe(0);
    const parsed = JSON.parse(jsonRun.out().trim()) as {
      ok: boolean;
      warnings?: string[];
      unresolvableTarget?: { target: string; available: string[] };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.warnings?.some((w) => w.includes("the API registry cannot provide"))).toBe(true);
    expect(parsed.unresolvableTarget).toEqual({
      target: UNREGISTERED_TARGET,
      available: registeredTargetVersions(),
    });
  });

  test("update warns on stderr when the detected editor drifts from a version pin", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const { io, err } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });
    const drifting = { ...internals, detectEditorVersion: (): string => "1.13.0" };

    const code = await dispatch(["update", cwd], io, drifting);

    expect(code).toBe(0);
    expect(err()).toContain("1.13.0");
    expect(err()).toContain("1.12.4");
    expect(err()).toContain("set-target --detected");
  });

  test("update --json folds the drift notice into warnings and adds pinMismatch", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const { io, out } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });
    const drifting = { ...internals, detectEditorVersion: (): string => "1.13.0" };

    const code = await dispatch(["update", cwd, "--json"], io, drifting);

    expect(code).toBe(0);
    const parsed = JSON.parse(out().trim()) as {
      ok: boolean;
      warnings?: string[];
      pinMismatch?: { installed: string; pinned: string };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.warnings?.some((w) => w.includes("set-target --detected"))).toBe(true);
    expect(parsed.pinMismatch).toEqual({ installed: "1.13.0", pinned: "1.12.4" });
  });

  test("update stays silent when the detected editor matches the version pin", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.12.4" } }, null, 2)}\n`,
    );
    const { io, out, err } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });
    const matching = { ...internals, detectEditorVersion: (): string => "1.12.4" };

    const code = await dispatch(["update", cwd, "--json"], io, matching);

    expect(code).toBe(0);
    expect(err()).not.toContain("set-target --detected");
    expect("pinMismatch" in (JSON.parse(out().trim()) as object)).toBe(false);
  });

  test("update produces no drift notice for a channel pin even when the editor differs", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": "stable" } }, null, 2)}\n`,
    );
    const { io, out, err } = captureStreams();
    const { internals } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });
    const channelDrift = {
      ...internals,
      detectEditorVersion: (): string => "1.13.0",
      fetchChannelInfo: async () => ({ version: "1.10.0", sha1: "abc123" }),
    };

    const code = await dispatch(["update", cwd, "--json"], io, channelDrift);

    expect(code).toBe(0);
    expect(err()).not.toContain("set-target --detected");
    expect("pinMismatch" in (JSON.parse(out().trim()) as object)).toBe(false);
  });

  test("--json captures the install on the already-latest path too", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();
    const { internals, spawned } = upgradeHarness({ running: "1.3.0", latest: "1.3.0" });

    const code = await dispatch(["upgrade", cwd, "--json"], io, internals);

    expect(code).toBe(0);
    expect(spawned.map((s) => s.argv)).toEqual([["bun", "install"]]);
    expect(spawned[0]?.capture).toBe(true);
    expect(JSON.parse(out().trim())).toMatchObject({ ok: true, handedOff: false });
    expect(err()).toBe("");
  });

  test("without --json nothing is captured: humans keep the inherited child output", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io } = captureStreams();
    const { internals, spawned } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });

    await dispatch(["upgrade", cwd], io, internals);

    expect(spawned).toHaveLength(2);
    expect(spawned.some((s) => s.capture)).toBe(false);
  });

  test("--json with a failing install carries the captured child text in output", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();
    const { internals, spawned } = upgradeHarness({
      running: "1.2.0",
      latest: "1.3.0",
      exitCodes: [0, 5],
      outputs: ["hand-off log", "error: lockfile is frozen"],
    });

    const code = await dispatch(["upgrade", cwd, "--json"], io, internals);

    expect(code).toBe(5);
    expect(spawned.every((s) => s.capture)).toBe(true);
    const parsed = JSON.parse(out().trim()) as { ok: boolean; error: string; output: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain("bun install");
    expect(parsed.output).toBe("error: lockfile is frozen");
    expect(err()).toBe("");
  });

  test("update --json does not diverge from upgrade --json", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();
    const { internals, spawned } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });

    const code = await dispatch(["update", cwd, "--json"], io, internals);

    expect(code).toBe(0);
    expect(spawned.every((s) => s.capture)).toBe(true);
    expect(JSON.parse(out().trim())).toMatchObject({ command: "upgrade", ok: true });
    expect(err()).toBe("");
  });

  test("--json on an offline failure writes an ok:false payload with the error", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();
    const { internals, spawned } = upgradeHarness({ offline: true });

    const code = await dispatch(["upgrade", cwd, "--json"], io, internals);

    expect(code).toBe(1);
    // The clean stderr below is earned by resolving nothing, not by a silent seam.
    expect(spawned).toEqual([]);
    const parsed = JSON.parse(out().trim()) as { command: string; ok: boolean; error: string };
    expect(parsed.command).toBe("upgrade");
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toMatch(/network connection/i);
    expect(err()).toBe("");
  });

  // Every seam above resolves, which is what hid the orphan: drive the real capture
  // seam with an argv that cannot spawn, so the whole path runs for real and only
  // `fetch` is stubbed.
  test("--json survives a child that cannot be spawned: one envelope, clean stderr, no orphaned rejection", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();
    const missing = "definitely-not-a-real-command-xyz";
    const internals: Parameters<typeof dispatch>[2] = {
      cliVersion: "1.2.0",
      detectEditorVersion: () => null,
      upgradeInternals: {
        fetch: async () => new Response(JSON.stringify({ version: "1.3.0" })),
        spawn: (_argv, spawnCwd, spawnOpts) =>
          defaultUpgradeIo().spawn([missing], spawnCwd, spawnOpts),
        env: { npm_config_user_agent: "bun/1.2.0 npm/? node/?" },
      },
    };

    const orphans: unknown[] = [];
    const onOrphan = (reason: unknown): void => {
      orphans.push(reason);
    };
    process.on("unhandledRejection", onOrphan);
    try {
      const code = await dispatch(["upgrade", cwd, "--json"], io, internals);
      // The orphan surfaces after dispatch returns, so a microtask tick is not enough.
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(orphans).toEqual([]);
      expect(code).not.toBe(0);
      const text = out().trim();
      expect(text).not.toContain("\n");
      const parsed = JSON.parse(text) as { command: string; ok: boolean; error: string };
      expect(parsed.command).toBe("upgrade");
      expect(parsed.ok).toBe(false);
      expect(parsed.error).toContain(missing);
      expect(err()).toBe("");
    } finally {
      process.off("unhandledRejection", onOrphan);
    }
  });

  test("--json on a hand-off prints the documented pair: handedOff true with a populated written", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();
    const { internals, spawned } = upgradeHarness({
      running: "1.2.0",
      latest: "1.3.0",
      stdouts: [delegatedInit(["package.json", "tsconfig.json"])],
    });

    const code = await dispatch(["upgrade", cwd, "--json"], io, internals);

    expect(code).toBe(0);
    expect(handOffs(spawned)[0]).toContain("--json");
    expect(out().trim()).not.toContain("\n");
    expect(JSON.parse(out().trim())).toMatchObject({
      command: "upgrade",
      ok: true,
      handedOff: true,
      written: ["package.json", "tsconfig.json"],
    });
    expect(err()).toBe("");
  });

  test("update --json reports the delegated files too", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io, out, err } = captureStreams();
    const { internals } = upgradeHarness({
      running: "1.2.0",
      latest: "1.3.0",
      stdouts: [delegatedInit(["package.json", "tsconfig.json"])],
    });

    const code = await dispatch(["update", cwd, "--json"], io, internals);

    expect(code).toBe(0);
    expect(JSON.parse(out().trim())).toMatchObject({
      command: "upgrade",
      ok: true,
      handedOff: true,
      written: ["package.json", "tsconfig.json"],
    });
    expect(err()).toBe("");
  });

  test("a human upgrade hands off without --json, so the delegated CLI still prints prose", async () => {
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
    const { io } = captureStreams();
    const { internals, spawned } = upgradeHarness({ running: "1.2.0", latest: "1.3.0" });

    await dispatch(["upgrade", cwd], io, internals);

    expect(handOffs(spawned)[0]).not.toContain("--json");
  });

  test("the usage fallback is untouched: only upgrade/update are claimed", () => {
    const bare = captureStreams();
    expect(dispatch([], bare.io)).toBe(1);
    expect(bare.err()).toBe(USAGE);

    const unknown = captureStreams();
    expect(dispatch(["upgradez"], unknown.io)).toBe(1);
    expect(unknown.err()).toBe(USAGE);
  });
});

function writePkg(value: unknown): void {
  writeFileSync(path.join(cwd, "package.json"), `${JSON.stringify(value, null, 2)}\n`);
}

function pinOf(): string {
  const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8")) as {
    "defold-typescript": { "defold-target": string };
  };
  return pkg["defold-typescript"]["defold-target"];
}

const EDITOR_TOKEN = "6ee9f0b3-3f5e-4a1e-9a0f-2c7d4b8e1a55";

function openEditorOn(dir: string): void {
  mkdirSync(path.join(dir, ".internal"), { recursive: true });
  writeFileSync(path.join(dir, EDITOR_PORT_FILE), "58433");
  writeFileSync(path.join(dir, EDITOR_TOKEN_FILE), EDITOR_TOKEN);
}

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly body: string | undefined;
}

// Answers the handshake from the recorded spec and hands `/eval` to the case,
// which decides from the posted body.
function recordingTransport(evalBody: (posted: string) => string): {
  readonly transport: EditorTransport;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const transport: EditorTransport = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET", headers: init?.headers, body: init?.body });
    const body = url.endsWith("/openapi.json") ? SPEC_BODY : evalBody(init?.body ?? "");
    return { status: 200, text: async () => body };
  };
  return { transport, calls };
}

// Dispatch hands the probe nothing but a cwd, so the config lane is steered
// the way a user steers it. The override is read ahead of every per-OS path,
// which is what keeps these deterministic on a machine that has Defold
// installed. One copy serves every `--detected` describe below: a second
// independently-maintained steering helper is exactly the drift these cases
// exist to rule out.
let editorRoots: string[] = [];
function configLaneAnswers(version: string): void {
  const root = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-editor-root-"));
  writeFileSync(path.join(root, "config"), `version = ${version}\n`);
  editorRoots.push(root);
  process.env[EDITOR_ROOT_ENV] = root;
}

const savedEditorRoot = process.env[EDITOR_ROOT_ENV];

afterEach(() => {
  if (savedEditorRoot === undefined) {
    delete process.env[EDITOR_ROOT_ENV];
  } else {
    process.env[EDITOR_ROOT_ENV] = savedEditorRoot;
  }
  for (const root of editorRoots) {
    rmSync(root, { recursive: true, force: true });
  }
  editorRoots = [];
});

describe("dispatch set-target", () => {
  test("set-target <token> writes the pin and reports from -> to", async () => {
    writePkg({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["set-target", "1.13.1", cwd], io);

    expect(code).toBe(0);
    expect(out()).toContain("1.12.4 -> 1.13.1");
    expect(pinOf()).toBe("1.13.1");
  });

  test("set-target --json emits the command/ok/written/from/to payload", async () => {
    writePkg({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, out } = captureStreams();

    const code = await dispatch(["set-target", "1.13.1", cwd, "--json"], io);

    expect(code).toBe(0);
    expect(JSON.parse(out())).toMatchObject({
      command: "set-target",
      ok: true,
      written: ["package.json"],
      from: "1.12.4",
      to: "1.13.1",
    });
  });

  test("neither a token nor --detected is a usage error", async () => {
    const { io, err } = captureStreams();

    const code = await dispatch(["set-target"], io);

    expect(code).toBe(1);
    expect(err()).toContain("set-target");
  });

  test("--detected together with a positional token is a usage error", async () => {
    writePkg({ "defold-typescript": { "defold-target": "1.12.4" } });
    const { io, err } = captureStreams();

    const code = await dispatch(["set-target", "--detected", "1.13.1", cwd], io, {
      probeEditor: async () => ({ version: "1.13.1", probed: [] }),
    });

    expect(code).toBe(1);
    expect(err()).toContain("set-target");
    expect(pinOf()).toBe("1.12.4");
  });
});

// These replace the probe *including its choice of source*, which is the seam
// the shared dispatch tail already selects on. The config lane is steered to a
// different resolvable version in every case, so the pin they expect is one
// only the injected probe can produce — never a coincidence of the host's
// installed editor.
describe("dispatch set-target --detected with an injected probe", () => {
  test("--detected writes the version only the injected probe can supply", async () => {
    writePkg({ "defold-typescript": { "defold-target": "1.12.4" } });
    configLaneAnswers("1.12.4");
    const { io } = captureStreams();

    const code = await dispatch(["set-target", "--detected", cwd], io, {
      probeEditor: async () => ({ version: "1.13.0", probed: [] }),
    });

    expect(code).toBe(0);
    expect(pinOf()).toBe("1.13.0");
  });

  test("--detect is a synonym of --detected", async () => {
    writePkg({ "defold-typescript": { "defold-target": "1.12.4" } });
    configLaneAnswers("1.12.4");
    const { io } = captureStreams();

    const code = await dispatch(["set-target", "--detect", cwd], io, {
      probeEditor: async () => ({ version: "1.13.0", probed: [] }),
    });

    expect(code).toBe(0);
    expect(pinOf()).toBe("1.13.0");
  });

  test("probeEditor wins over editorTransport, which is never called", async () => {
    writePkg({ "defold-typescript": { "defold-target": "1.12.4" } });
    // A real editor is open on the project, so the default probe would reach
    // the transport: an empty recording is what proves it was never built.
    openEditorOn(cwd);
    configLaneAnswers("1.12.4");
    const { transport, calls } = recordingTransport(() => evalSuccessBody("1.12.4"));
    const { io } = captureStreams();

    const code = await dispatch(["set-target", "--detected", cwd], io, {
      probeEditor: async () => ({ version: "1.13.0", probed: [] }),
      editorTransport: transport,
    });

    expect(code).toBe(0);
    expect(pinOf()).toBe("1.13.0");
    expect(calls).toEqual([]);
  });
});

// The `--detected` cases above inject `probeEditor`, which replaces the probe
// *including its choice of source*. These drive the default expression instead,
// injecting only the socket beneath it, so what the command asks and where it
// asks it are production's own.
describe("dispatch set-target --detected through the default probe", () => {
  test("--detected takes the version the running editor answered", async () => {
    writePkg({ "defold-typescript": { "defold-target": "1.12.4" } });
    openEditorOn(cwd);
    // The config lane answers a *different* version on purpose: a default
    // narrowed to the filesystem then writes 1.12.4 and cannot pass by
    // coincidence on a machine that has an editor installed.
    configLaneAnswers("1.12.4");
    const { transport, calls } = recordingTransport((posted) =>
      posted === "return editor.version" ? evalSuccessBody("1.13.1") : evalSuccessBody("nil"),
    );
    const { io } = captureStreams();

    const code = await dispatch(["set-target", "--detected", cwd], io, {
      editorTransport: transport,
    });

    expect(code).toBe(0);
    expect(pinOf()).toBe("1.13.1");
    expect(calls[1]).toEqual({
      url: `http://localhost:58433${EVAL_ROUTE}`,
      method: "POST",
      headers: {
        Authorization: `${EVAL_AUTH_SCHEME.replace(/^./, (c) => c.toUpperCase())} ${EDITOR_TOKEN}`,
        "Content-Type": EVAL_REQUEST_MEDIA_TYPE,
      },
      body: "return editor.version",
    });
  });

  test("--detected with no editor open asks nothing and reads the config lane", async () => {
    writePkg({ "defold-typescript": { "defold-target": "1.13.1" } });
    configLaneAnswers("1.12.4");
    const { transport, calls } = recordingTransport(() => evalSuccessBody("1.13.1"));
    const { io } = captureStreams();

    const code = await dispatch(["set-target", "--detected", cwd], io, {
      editorTransport: transport,
    });

    expect(code).toBe(0);
    expect(calls).toEqual([]);
    expect(pinOf()).toBe("1.12.4");
  });

  test("an editor that never answers cannot hold --detected", async () => {
    writePkg({ "defold-typescript": { "defold-target": "1.13.1" } });
    openEditorOn(cwd);
    configLaneAnswers("1.12.4");
    // Ignores abort on purpose: a stale port file can name a process that
    // accepts and then says nothing, so the deadline — not the signal — is what
    // has to be able to end this wait.
    const transport: EditorTransport = () => new Promise(() => {});
    const { io } = captureStreams();

    const code = await dispatch(["set-target", "--detected", cwd], io, {
      editorTransport: transport,
      editorProbeTimeoutMs: 20,
    });

    expect(code).toBe(0);
    expect(pinOf()).toBe("1.12.4");
  });
});

describe("dispatch reload", () => {
  test("reload posts one hot-reload through the injected editor client and exits 0", async () => {
    const { io, out } = captureStreams();
    const editor = makeEditorClient();

    const code = await dispatch(["reload", cwd, "--wait", "0"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(editor.posts).toEqual(["hot-reload"]);
    expect(out()).toContain("no error observed");
    expect(out()).not.toContain('"command"');
  });

  test("reload --wait 0 reaches runReload as a zero window, opening no console", async () => {
    const { io } = captureStreams();
    const editor = makeEditorClient();
    let opened = 0;
    const client: WatchEditorClient = {
      ...editor.client,
      openConsole: () => {
        opened += 1;
        return Promise.resolve(null);
      },
    };

    const zero = await dispatch(["reload", cwd, "--wait", "0"], io, { editorClient: client });
    expect(zero).toBe(0);
    expect(opened).toBe(0);

    // A window that was asked for and could not be opened is a failure, not a
    // quiet console: the flag still reaches `runReload`, and the exit says so.
    const waited = await dispatch(["reload", cwd, "--wait", "10"], io, { editorClient: client });
    expect(waited).toBe(1);
    expect(opened).toBe(1);
  });

  test("reload still parses its own flags when no delimiter is present", async () => {
    const { io } = captureStreams();
    const editor = makeEditorClient();
    let opened = 0;
    const client: WatchEditorClient = {
      ...editor.client,
      openConsole: () => {
        opened += 1;
        return Promise.resolve(null);
      },
    };

    const code = await dispatch(["reload", cwd, "--wait", "0", "--extensions"], io, {
      editorClient: client,
    });

    expect(code).toBe(0);
    expect(editor.posts).toEqual(["reload-extensions"]);
    expect(opened).toBe(0);
  });

  test("reload --extensions forwards the flag instead of dropping it", async () => {
    const { io } = captureStreams();
    const editor = makeEditorClient();

    const code = await dispatch(["reload", cwd, "--extensions", "--wait", "0"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(editor.posts).toEqual(["reload-extensions"]);
  });

  test("reload --json writes one result line carrying command and outcome", async () => {
    const { io, out, err } = captureStreams();
    const editor = makeEditorClient();

    const code = await dispatch(["reload", cwd, "--wait", "0", "--json"], io, {
      editorClient: editor.client,
    });

    expect(code).toBe(0);
    expect(err()).toBe("");
    const lines = out().trimEnd().split("\n");
    expect(lines.length).toBe(1);
    const payload = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(payload.command).toBe("reload");
    expect(payload.outcome).toBe("accepted");
    expect(payload.ok).toBe(true);
  });

  test("reload propagates a non-zero exit when no editor is running", async () => {
    const { io, err } = captureStreams();
    const editor = makeEditorClient();
    const client: WatchEditorClient = { ...editor.client, resolve: () => Promise.resolve(null) };

    const code = await dispatch(["reload", cwd, "--wait", "0"], io, { editorClient: client });

    expect(code).toBe(1);
    expect(err()).toContain("no running Defold editor");
  });
});

describe("dispatch running-editor precedence", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-running-editor-"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  function writePortFile(port = 4242): void {
    mkdirSync(path.join(cwd, ".internal"), { recursive: true });
    writeFileSync(path.join(cwd, ".internal", "editor.port"), `${port}\n`);
  }

  function scaffoldProject(pkg: Record<string, unknown>): void {
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src", "main.ts"), "export const a = 1;\n");
    writeFileSync(path.join(cwd, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  }

  test("with no editor open the shared tail stays synchronous", () => {
    // The value dispatch actually returned, not an awaited view of it: an
    // `await` hoisted above the decline branch turns this into a Promise and
    // converts every command's return type with it.
    const { io } = captureStreams();

    const result = dispatch(["init", cwd], io);

    expect(typeof result).toBe("number");
    expect(result).not.toBeInstanceOf(Promise);
  });

  test("with an editor open the same command resolves through a promise", async () => {
    writePortFile();
    let probed = false;
    const { io } = captureStreams();

    const result = dispatch(["init", cwd], io, {
      probeEditor: async () => {
        probed = true;
        return { version: null, probed: [] };
      },
    });

    expect(result).toBeInstanceOf(Promise);
    expect(typeof (await result)).toBe("number");
    expect(probed).toBe(true);
  });

  test("an open editor is probed once for the whole command", async () => {
    scaffoldProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    writePortFile();
    let probes = 0;
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, {
      probeEditor: async () => {
        probes += 1;
        return { version: "1.13.0", probed: [] };
      },
    });

    expect(code).toBe(0);
    expect(probes).toBe(1);
    // The drift notice is rendered from the probed version, so the count above
    // is a count of the reads production actually needed.
    expect(err()).toContain("1.13.0");
    expect(err()).toContain("1.12.4");
  });

  test("the running editor outranks the installed-editor lane", async () => {
    scaffoldProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    writePortFile();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, {
      probeEditor: async () => ({ version: "1.13.1", probed: [] }),
      detectEditorVersion: () => "1.9.8",
    });

    expect(code).toBe(0);
    expect(err()).toContain("1.13.1");
    expect(err()).not.toContain("1.9.8");
  });

  test("an editor that never answers cannot stall the command", async () => {
    scaffoldProject({ "defold-typescript": { "defold-target": "1.12.4" } });
    writePortFile();
    const { io, err } = captureStreams();

    const code = await dispatch(["build", cwd], io, {
      // Never settles, exactly as a stale port file naming a listening but mute
      // process behaves. Only production's own deadline can end this.
      probeEditor: () => new Promise<never>(() => {}),
      editorProbeTimeoutMs: 5,
      detectEditorVersion: () => "1.13.0",
    });

    expect(code).toBe(0);
    expect(err()).toContain("1.13.0");
  });
});

describe("watch scene-address surface wiring", () => {
  const PLAYER_ONLY = 'instances {\n  id: "player"\n  prototype: "/game/player.go"\n}\n';
  const PLAYER_AND_ENEMY = `${PLAYER_ONLY}instances {\n  id: "enemy"\n  prototype: "/game/enemy.go"\n}\n`;

  function write(rel: string, contents: string): void {
    const abs = path.join(cwd, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, contents);
  }

  test("a scene save through the real watch wiring rewrites the declaration", async () => {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("src/main.ts", "export const a = 1;\n");
    write("game.project", "[bootstrap]\nmain_collection = /game/player.collectionc\n\n[project]\n");
    write("game/player.collection", PLAYER_ONLY);
    write("game/player.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');

    const { io } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    let triggerComponent: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const component: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerComponent = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();

    const declarationPath = path.join(cwd, SCENE_ADDRESSES_DECLARATION);
    expect(readFileSync(declarationPath, "utf8")).not.toContain('"/enemy"');

    write("game/player.collection", PLAYER_AND_ENEMY);
    write("game/enemy.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
    triggerComponent?.("change", "game/player.collection");
    await handle.waitForIdle();

    expect(readFileSync(declarationPath, "utf8")).toContain('"/enemy"');

    handle.stop();
    expect(await result).toBe(0);
  });

  test("watch on a pinned ref-doc target regenerates the scene declaration", async () => {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("src/main.ts", "export const a = 1;\n");
    write(
      "package.json",
      `${JSON.stringify({ "defold-typescript": { "defold-target": "1.9.8" } }, null, 2)}\n`,
    );
    write("game.project", "[bootstrap]\nmain_collection = /game/player.collectionc\n\n[project]\n");
    write("main.script", "");
    write("game/player.collection", PLAYER_ONLY);
    write("game/player.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');

    const resolveOpts = multiKindRefDocResolveOpts();
    const { io, err } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    let triggerComponent: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const component: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerComponent = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      resolveOpts,
      refDocRegistry: [multiKindRefDocTarget()],
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();

    const declarationPath = path.join(cwd, SCENE_ADDRESSES_DECLARATION);
    expect(existsSync(declarationPath)).toBe(true);
    expect(readFileSync(declarationPath, "utf8")).not.toContain('"/enemy"');

    write("game/player.collection", PLAYER_AND_ENEMY);
    write("game/enemy.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
    triggerComponent?.("change", "game/player.collection");
    await handle.waitForIdle();

    expect(readFileSync(declarationPath, "utf8")).toContain('"/enemy"');

    // The pinned surface has no `syncSurface`; a component save must leave the
    // tsconfig mapping the startup materialization wrote exactly as it is.
    const tsconfigPath = path.join(cwd, "tsconfig.json");
    const pinnedPaths = (
      JSON.parse(readFileSync(tsconfigPath, "utf8")) as {
        compilerOptions: { paths?: Record<string, string[]> };
      }
    ).compilerOptions.paths;
    expect(pinnedPaths).toBeDefined();

    triggerComponent?.("change", "main.script");
    await handle.waitForIdle();

    expect(
      (
        JSON.parse(readFileSync(tsconfigPath, "utf8")) as {
          compilerOptions: { paths?: Record<string, string[]> };
        }
      ).compilerOptions.paths,
    ).toEqual(pinnedPaths);

    const dir = path.join(cwd, ".defold-types", surfaceDir("defold-1.9.8"));
    expect(existsSync(path.join(dir, "sprite.d.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "gui.d.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "render.d.ts"))).toBe(true);
    expect(failureOutput(err())).toBe("");

    handle.stop();
    expect(await result).toBe(0);

    rmSync(resolveOpts.cacheDir, { recursive: true, force: true });
  });

  // The address universe a watch reports on is the project's plus its
  // libraries'; a declared-but-unmaterialized dependency is a hole in it, and
  // the reporter names each hole once per appearance.
  function unresolvedReasonCount(stderrText: string): number {
    return stderrText
      .split("\n")
      .filter((line) => SCENE_TYPES_WARNING.test(line) && line.includes(UNRESOLVED_DEPENDENCY_URL))
      .length;
  }

  function scaffoldWatchableProject(): string {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("src/main.ts", "export const a = 1;\n");
    scaffoldUnresolvedDependency(cwd);
    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    writeFileSync(path.join(sourceGeneratedDir, "label.d.ts"), "declare const __label: unknown;\n");
    return sourceGeneratedDir;
  }

  function sceneWatcherPair(): {
    main: WatcherFactory;
    component: WatcherFactory;
    trigger: () => void;
  } {
    let onComponent: ((kind: "change" | "rename", rel: string) => void) | undefined;
    return {
      main: (_dir, _onEvent): Watcher => ({ close() {} }),
      component: (_dir, onEvent): Watcher => {
        onComponent = (kind, rel) => onEvent({ kind, path: rel });
        return { close() {} };
      },
      trigger: () => onComponent?.("change", "game/player.collection"),
    };
  }

  const RESOLVED_GAME_PROJECT =
    "[bootstrap]\nmain_collection = /game/game.collectionc\n\n[project]\ntitle = demo\n";

  test("watch names an unresolved dependency once, and again after it comes back", async () => {
    const sourceGeneratedDir = scaffoldWatchableProject();
    const { io, err } = captureStreams();
    const { main, component, trigger } = sceneWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    expect(unresolvedReasonCount(err())).toBe(1);

    trigger();
    await handle.waitForIdle();

    expect(unresolvedReasonCount(err())).toBe(1);

    write("game.project", RESOLVED_GAME_PROJECT);
    trigger();
    await handle.waitForIdle();

    expect(unresolvedReasonCount(err())).toBe(1);

    scaffoldUnresolvedDependency(cwd);
    trigger();
    await handle.waitForIdle();

    expect(unresolvedReasonCount(err())).toBe(2);

    handle.stop();
    expect(await result).toBe(0);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("watch --json carries the same reason on the scene-types warnings channel", async () => {
    const sourceGeneratedDir = scaffoldWatchableProject();
    const { io, out } = captureStreams();
    const { main, component, trigger } = sceneWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    trigger();
    await handle.waitForIdle();

    write("game.project", RESOLVED_GAME_PROJECT);
    trigger();
    await handle.waitForIdle();

    scaffoldUnresolvedDependency(cwd);
    trigger();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const lines = out()
      .split("\n")
      .filter((line) => line !== "")
      .map(
        (line) =>
          JSON.parse(line) as {
            command: string;
            event?: string;
            warnings?: readonly string[];
          },
      );
    const surfaced = lines.filter((line) => line.command === "scene-types");

    expect(surfaced.length).toBe(4);
    expect(surfaced[0]?.warnings?.some((w) => w.includes(UNRESOLVED_DEPENDENCY_URL))).toBe(true);
    expect(surfaced[1]?.warnings).toEqual([]);
    expect(surfaced[2]?.warnings).toEqual([]);
    expect(surfaced[3]?.warnings?.some((w) => w.includes(UNRESOLVED_DEPENDENCY_URL))).toBe(true);
    expect(
      lines.filter((line) => line.command === "watch" && line.event === "sceneTypes").length,
    ).toBe(4);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  const getPositionSource = (address: string): string =>
    `import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() { go.get_position("${address}"); } });\n`;

  const postToSource = (fragment: string): string =>
    `import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() { msg.post("#${fragment}", "hello"); } });\n`;

  // A project whose one scene declares `sprite` and whose one source addresses
  // it, so the address universe is complete and the first rebuild decides the
  // fragment on its own.
  function scaffoldReachableWatchProject(): void {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("game.project", "[bootstrap]\nmain_collection = /game/player.collectionc\n\n[project]\n");
    write("game/player.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
    write("src/main.ts", postToSource("sprite"));
  }

  function reachabilityWatcherPair(): {
    main: WatcherFactory;
    component: WatcherFactory;
    triggerMain: () => void;
    triggerScene: () => void;
  } {
    let onMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    let onComponent: ((kind: "change" | "rename", rel: string) => void) | undefined;
    return {
      main: (_dir, onEvent): Watcher => {
        onMain = (kind, rel) => onEvent({ kind, path: rel });
        return { close() {} };
      },
      component: (_dir, onEvent): Watcher => {
        onComponent = (kind, rel) => onEvent({ kind, path: rel });
        return { close() {} };
      },
      triggerMain: () => onMain?.("change", "src/main.ts"),
      triggerScene: () => onComponent?.("change", "game/player.go"),
    };
  }

  test("watch prints a rebuild's unreachable fragment on stderr", async () => {
    scaffoldReachableWatchProject();
    const { io, out, err } = captureStreams();
    const { main, component, triggerMain } = reachabilityWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();
    expect(err()).not.toContain("nobody");

    write("src/main.ts", postToSource("nobody"));
    triggerMain();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const reported = err()
      .split("\n")
      .filter((line) => line.includes("nobody"));
    expect(reported.length).toBeGreaterThan(0);
    expect(reported.every((line) => line.startsWith("defold-typescript watch: warning: "))).toBe(
      true,
    );
    expect(reported.some((line) => line.includes("src/main.ts"))).toBe(true);
    // The findings are advisory: the cycle sentinel still closes the rebuild.
    expect(out()).toContain("defold-typescript watch: build finished");
  });

  test("watch --json carries a rebuild's finding as prose and as an entry", async () => {
    scaffoldReachableWatchProject();
    const { io, out } = captureStreams();
    const { main, component, triggerMain } = reachabilityWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    write("src/main.ts", postToSource("nobody"));
    triggerMain();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const rebuild = out()
      .split("\n")
      .filter((line) => line !== "")
      .map(
        (line) =>
          JSON.parse(line) as {
            command: string;
            event?: string;
            ok?: boolean;
            warnings?: readonly string[];
            unreachableAddresses?: readonly {
              file: string;
              fragment: string;
              message: string;
            }[];
          },
      )
      .find((line) => line.command === "watch" && line.event === "rebuild");

    expect(rebuild?.ok).toBe(true);
    expect(rebuild?.warnings?.some((w) => w.includes("nobody"))).toBe(true);
    expect(rebuild?.unreachableAddresses).toEqual([
      {
        file: "src/main.ts",
        fragment: "nobody",
        message: expect.stringContaining("nobody") as unknown as string,
      },
    ]);
  });

  const playerGoSource = (id: string): string =>
    `embedded_components {\n  id: "${id}"\n  type: "sprite"\n}\n`;

  type SceneTypesEvent = {
    command: string;
    event?: string;
    ok?: boolean;
    warnings?: readonly string[];
    unreachableAddresses?: readonly { file: string; fragment: string; message: string }[];
  };

  function sceneTypesEvents(text: string): SceneTypesEvent[] {
    return text
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as SceneTypesEvent)
      .filter((line) => line.command === "watch" && line.event === "sceneTypes");
  }

  function watchWarningLines(text: string): string[] {
    return text.split("\n").filter((line) => line.startsWith("defold-typescript watch: "));
  }

  test("watch reports a fragment a scene save made unreachable, with no source event", async () => {
    scaffoldReachableWatchProject();
    const { io, err } = captureStreams();
    const { main, component, triggerScene } = reachabilityWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();
    expect(watchWarningLines(err()).some((line) => line.includes("sprite"))).toBe(false);

    write("game/player.go", playerGoSource("body"));
    triggerScene();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const reported = watchWarningLines(err()).filter((line) => line.includes("sprite"));
    expect(reported.length).toBeGreaterThan(0);
    expect(reported.some((line) => line.includes("src/main.ts"))).toBe(true);
  });

  test("a scene save reports without rebuilding", async () => {
    scaffoldReachableWatchProject();
    const { io, out, err } = captureStreams();
    const { main, component, triggerScene } = reachabilityWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();
    const afterStartup = out().length;

    write("game/player.go", playerGoSource("body"));
    triggerScene();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    expect(watchWarningLines(err()).some((line) => line.includes("sprite"))).toBe(true);
    const added = out().slice(afterStartup);
    expect(added).not.toContain("defold-typescript build: wrote");
    expect(added).not.toContain("defold-typescript watch: build started");
    expect(added).not.toContain("defold-typescript watch: build finished");
  });

  test("declaring the component again clears the finding", async () => {
    scaffoldReachableWatchProject();
    const { io, err } = captureStreams();
    const { main, component, triggerScene } = reachabilityWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    write("game/player.go", playerGoSource("body"));
    triggerScene();
    await handle.waitForIdle();
    expect(watchWarningLines(err()).some((line) => line.includes("sprite"))).toBe(true);
    const afterBreak = err().length;

    write("game/player.go", playerGoSource("sprite"));
    triggerScene();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    expect(watchWarningLines(err().slice(afterBreak)).some((line) => line.includes("sprite"))).toBe(
      false,
    );
  });

  const postToAddressSource = (address: string): string =>
    `import { defineScript } from "@defold-typescript/types";\nexport default defineScript({ init() { msg.post("${address}", "hello"); } });\n`;

  // `/player` owns "sprite" and `/hud` owns "sprit", so both ids are in the
  // project-wide set and only a check scoped to the addressed object can report
  // `/player#sprit`. The source starts reachable because `sceneObjects` is
  // deliberately behind for watch's very first build (`dispatch.ts`), so the
  // scoped answer is one a rebuild gives, never the startup build.
  function scaffoldScopedWatchProject(): void {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("game.project", "[bootstrap]\nmain_collection = /game/main.collectionc\n\n[project]\n");
    write(
      "game/main.collection",
      'instances {\n  id: "player"\n  prototype: "/game/player.go"\n}\n' +
        'instances {\n  id: "hud"\n  prototype: "/game/hud.go"\n}\n',
    );
    write("game/player.go", playerGoSource("sprite"));
    write("game/hud.go", playerGoSource("sprit"));
    write("src/main.ts", postToAddressSource("/player#sprite"));
  }

  function scopedFindingLines(text: string): string[] {
    return watchWarningLines(text).filter((line) => line.includes('the game object "/player"'));
  }

  test("watch reports the scoped finding on a rebuild", async () => {
    scaffoldScopedWatchProject();
    const { io, err } = captureStreams();
    const { main, component, triggerMain } = reachabilityWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();
    expect(scopedFindingLines(err())).toEqual([]);

    write("src/main.ts", postToAddressSource("/player#sprit"));
    triggerMain();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const reported = scopedFindingLines(err());
    expect(reported.length).toBeGreaterThan(0);
    expect(reported.some((line) => line.includes("src/main.ts"))).toBe(true);
    expect(reported.some((line) => line.includes('"sprite"'))).toBe(true);
  });

  test("a scene save re-reads which object owns what", async () => {
    scaffoldScopedWatchProject();
    const { io, err } = captureStreams();
    const { main, component, triggerMain, triggerScene } = reachabilityWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    write("src/main.ts", postToAddressSource("/player#sprit"));
    triggerMain();
    await handle.waitForIdle();
    expect(scopedFindingLines(err()).length).toBeGreaterThan(0);
    const afterBreak = err().length;

    // No source edit: the object the address names now owns the id it names.
    write("game/player.go", playerGoSource("sprit"));
    triggerScene();
    await handle.waitForIdle();
    expect(scopedFindingLines(err().slice(afterBreak))).toEqual([]);
    const afterFix = err().length;

    // And back: a finding that reappears can only have come from a re-read
    // index, which a cleared finding alone would not prove.
    write("game/player.go", playerGoSource("sprite"));
    triggerScene();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    expect(scopedFindingLines(err().slice(afterFix)).length).toBeGreaterThan(0);
  });

  test("watch --json carries the finding on the sceneTypes event", async () => {
    scaffoldReachableWatchProject();
    const { io, out } = captureStreams();
    const { main, component, triggerScene } = reachabilityWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    write("game/player.go", playerGoSource("body"));
    triggerScene();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const events = sceneTypesEvents(out());
    const last = events.at(-1);
    expect(last?.ok).toBe(true);
    expect(last?.warnings?.some((w) => w.includes("sprite"))).toBe(true);
    expect(last?.unreachableAddresses).toEqual([
      {
        file: "src/main.ts",
        fragment: "sprite",
        message: expect.stringContaining("sprite") as unknown as string,
      },
    ]);
    expect(
      out()
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as { command: string; event?: string })
        .some((line) => line.command === "watch" && line.event === "rebuild"),
    ).toBe(false);
  });

  test("a clean scene save emits no entries", async () => {
    scaffoldReachableWatchProject();
    const { io, out } = captureStreams();
    const { main, component, triggerScene } = reachabilityWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    write("game/player.go", playerGoSource("sprite"));
    triggerScene();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const events = sceneTypesEvents(out());
    expect(events.length).toBeGreaterThan(1);
    // The startup regeneration deliberately reports nothing, so it carries no
    // `warnings` key at all — the scene-save event carries an empty one.
    expect(Object.hasOwn(events[0] as object, "warnings")).toBe(false);
    const last = events.at(-1);
    expect(last?.warnings).toEqual([]);
    expect(Object.hasOwn(last as object, "unreachableAddresses")).toBe(false);
  });

  // The built script runs *inside* the proxy world, so the address it writes is
  // correct at startup: only a later edit — to the source, or to the scene that
  // decides which world it runs in — can make it foreign.
  function scaffoldCrossWorldWatchProject(address = "mylevel:/enemy"): void {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("game.project", "[bootstrap]\nmain_collection = /game/main.collectionc\n\n[project]\n");
    write(
      "game/main.collection",
      'instances {\n  id: "loader"\n  prototype: "/game/loader.go"\n}\n',
    );
    write(
      "game/loader.go",
      'embedded_components {\n  id: "loader"\n  type: "collectionproxy"\n' +
        '  data: "collection: \\"/game/level1.collection\\"\\n"\n}\n',
    );
    writeLevel("mylevel");
    write("game/home.go", 'components {\n  id: "brain"\n  component: "/src/main.ts.script"\n}\n');
    write("game/enemy.go", 'embedded_components {\n  id: "body"\n  type: "sprite"\n}\n');
    write("src/main.ts", getPositionSource(address));
  }

  function writeLevel(socket: string): void {
    write(
      "game/level1.collection",
      `name: "${socket}"\n` +
        'instances {\n  id: "home"\n  prototype: "/game/home.go"\n}\n' +
        'instances {\n  id: "enemy"\n  prototype: "/game/enemy.go"\n}\n',
    );
  }

  function crossWorldWatcherPair(): {
    main: WatcherFactory;
    component: WatcherFactory;
    triggerMain: () => void;
    triggerScene: () => void;
  } {
    let onMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    let onComponent: ((kind: "change" | "rename", rel: string) => void) | undefined;
    return {
      main: (_dir, onEvent): Watcher => {
        onMain = (kind, rel) => onEvent({ kind, path: rel });
        return { close() {} };
      },
      component: (_dir, onEvent): Watcher => {
        onComponent = (kind, rel) => onEvent({ kind, path: rel });
        return { close() {} };
      },
      triggerMain: () => onMain?.("change", "src/main.ts"),
      triggerScene: () => onComponent?.("change", "game/level1.collection"),
    };
  }

  type CrossWorldEvent = {
    command: string;
    event?: string;
    ok?: boolean;
    warnings?: readonly string[];
    crossWorldAddresses?: readonly {
      file: string;
      address: string;
      socket: string;
      message: string;
    }[];
    missingFragmentAddresses?: readonly {
      file: string;
      call: string;
      address: string;
      message: string;
    }[];
  };

  function watchEvents(text: string): CrossWorldEvent[] {
    return text
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as CrossWorldEvent)
      .filter((line) => line.command === "watch");
  }

  test("watch --json carries a rebuild's cross-world address as prose and as an entry", async () => {
    scaffoldCrossWorldWatchProject();
    const { io, out } = captureStreams();
    const { main, component, triggerMain } = crossWorldWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();
    const startup = watchEvents(out()).find((e) => e.event === "build");
    expect(Object.hasOwn(startup as object, "crossWorldAddresses")).toBe(false);

    write("src/main.ts", getPositionSource("other:/enemy"));
    triggerMain();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const rebuild = watchEvents(out()).find((e) => e.event === "rebuild");
    expect(rebuild?.ok).toBe(true);
    expect(rebuild?.crossWorldAddresses).toEqual([
      {
        file: "src/main.ts",
        address: "other:/enemy",
        socket: "other",
        message: expect.stringContaining("other") as unknown as string,
      },
    ]);
    expect(
      rebuild?.warnings?.some((w) => w.includes(rebuild?.crossWorldAddresses?.[0]?.message ?? "")),
    ).toBe(true);
  });

  test("a scene save that moves the script's world reports without rebuilding", async () => {
    scaffoldCrossWorldWatchProject();
    const { io, out } = captureStreams();
    const { main, component, triggerScene } = crossWorldWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    writeLevel("otherlevel");
    triggerScene();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const events = watchEvents(out());
    const last = events.filter((e) => e.event === "sceneTypes").at(-1);
    expect(last?.crossWorldAddresses).toEqual([
      {
        file: "src/main.ts",
        address: "mylevel:/enemy",
        socket: "mylevel",
        message: expect.stringContaining("mylevel") as unknown as string,
      },
    ]);
    expect(events.some((e) => e.event === "rebuild")).toBe(false);
  });

  test("watch --json carries a missing fragment on a rebuild and on a later scene save", async () => {
    scaffoldCrossWorldWatchProject();
    const { io, out } = captureStreams();
    const { main, component, triggerMain, triggerScene } = crossWorldWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();
    const startup = watchEvents(out()).find((e) => e.event === "build");
    expect(Object.hasOwn(startup as object, "missingFragmentAddresses")).toBe(false);

    write("src/main.ts", 'factory.create("/spawner");\n');
    triggerMain();
    await handle.waitForIdle();

    writeLevel("mylevel");
    triggerScene();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const expected = [
      {
        file: "src/main.ts",
        call: "factory.create",
        address: "/spawner",
        message: expect.stringContaining("/spawner") as unknown as string,
      },
    ];
    const events = watchEvents(out());
    const rebuild = events.find((e) => e.event === "rebuild");
    expect(rebuild?.missingFragmentAddresses).toEqual(expected);
    const message = rebuild?.missingFragmentAddresses?.[0]?.message ?? "";
    expect(rebuild?.warnings?.some((w) => w.includes(message))).toBe(true);
    const sceneSave = events.filter((e) => e.event === "sceneTypes").at(-1);
    expect(sceneSave?.missingFragmentAddresses).toEqual(expected);
  });

  test("watch --json carries a missing fragment already in the source on its startup build with no scenes", async () => {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("src/main.ts", 'factory.create("/spawner");\n');
    const { io, out } = captureStreams();
    const { main, component } = crossWorldWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();
    handle.stop();
    expect(await result).toBe(0);

    const startup = watchEvents(out()).find((e) => e.event === "build");
    expect(startup?.missingFragmentAddresses).toEqual([
      {
        file: "src/main.ts",
        call: "factory.create",
        address: "/spawner",
        message: expect.stringContaining("/spawner") as unknown as string,
      },
    ]);
    const message = startup?.missingFragmentAddresses?.[0]?.message ?? "";
    expect(startup?.warnings?.some((w) => w.includes(message))).toBe(true);
  });

  test("watch prints a rebuild's cross-world address on stderr", async () => {
    scaffoldCrossWorldWatchProject();
    const { io, err } = captureStreams();
    const { main, component, triggerMain } = crossWorldWatcherPair();

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();
    expect(err()).not.toContain("other:/enemy");

    write("src/main.ts", getPositionSource("other:/enemy"));
    triggerMain();
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const reported = err()
      .split("\n")
      .filter((line) => line.includes('the world "other"'));
    expect(reported.length).toBeGreaterThan(0);
    expect(reported.every((line) => line.startsWith("defold-typescript watch: warning: "))).toBe(
      true,
    );
    expect(reported.some((line) => line.includes("src/main.ts"))).toBe(true);
  });

  // A bootstrap world holding the object that opens a proxy world, so the
  // reference document alone decides which collection the socket addresses.
  function scaffoldProxiedProject(target: string): void {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("src/main.ts", "export const a = 1;\n");
    write("game.project", "[bootstrap]\nmain_collection = /game/game.collectionc\n\n[project]\n");
    write(
      "game/game.collection",
      'instances {\n  id: "loader"\n  prototype: "/game/loader.go"\n}\n',
    );
    write(
      "game/loader.go",
      'components {\n  id: "loader"\n  component: "/levels/level.collectionproxy"\n}\n',
    );
    write("levels/level.collectionproxy", `collection: "${target}"\n`);
    write(
      "levels/level1.collection",
      'name: "mylevel"\ninstances {\n  id: "enemy"\n  prototype: "/game/enemy.go"\n}\n',
    );
    write(
      "levels/level2.collection",
      'name: "otherlevel"\ninstances {\n  id: "boss"\n  prototype: "/game/enemy.go"\n}\n',
    );
    write("game/enemy.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
  }

  test("retargeting a standalone .collectionproxy moves the world the declaration offers", async () => {
    scaffoldProxiedProject("/levels/level1.collection");

    const { io } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    let triggerComponent: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const component: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerComponent = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();

    const declarationPath = path.join(cwd, SCENE_ADDRESSES_DECLARATION);
    expect(readFileSync(declarationPath, "utf8")).toContain('"mylevel:/enemy"');
    expect(readFileSync(declarationPath, "utf8")).not.toContain('"otherlevel:/boss"');

    write("levels/level.collectionproxy", 'collection: "/levels/level2.collection"\n');
    triggerComponent?.("change", "levels/level.collectionproxy");
    await handle.waitForIdle();

    const retargeted = readFileSync(declarationPath, "utf8");
    expect(retargeted).toContain('"otherlevel:/boss"');
    expect(retargeted).not.toContain('"mylevel:/enemy"');

    handle.stop();
    expect(await result).toBe(0);
  });

  // A collection reached by nothing is a named hole; a `.collectionfactory`
  // naming it as a prototype is what closes that hole. The declaration's keys
  // are the same either way — a factory prototype has no static path — so the
  // classification is what a save has to reach.
  function scaffoldFactoryProject(): void {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("src/main.ts", "export const a = 1;\n");
    write("game.project", "[bootstrap]\nmain_collection = /game/game.collectionc\n\n[project]\n");
    write(
      "game/game.collection",
      'instances {\n  id: "spawner"\n  prototype: "/game/spawner.go"\n}\n',
    );
    write(
      "game/spawner.go",
      'components {\n  id: "spawner"\n  component: "/game/enemy.collectionfactory"\n}\n',
    );
    write(
      "game/enemy.collection",
      'instances {\n  id: "enemy"\n  prototype: "/game/enemy.go"\n}\n',
    );
    write("game/enemy.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
  }

  function unclassifiedReasonCount(stderrText: string): number {
    return stderrText
      .split("\n")
      .filter(
        (line) =>
          SCENE_TYPES_WARNING.test(line) &&
          line.includes("game/enemy.collection: is reached by no"),
      ).length;
  }

  test("a .collectionfactory save classifies its prototype, and unclassifies it when removed", async () => {
    scaffoldFactoryProject();

    const { io, err } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    let triggerComponent: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const component: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerComponent = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();

    const declarationPath = path.join(cwd, SCENE_ADDRESSES_DECLARATION);
    const factoryDeclarationAtStartup = readFileSync(declarationPath, "utf8");
    expect(factoryDeclarationAtStartup).toContain('"/spawner"');
    expect(factoryDeclarationAtStartup).not.toContain('"/enemy"');

    // No reference document yet: the prototype collection is reached by nothing.
    expect(unclassifiedReasonCount(err())).toBe(1);

    write("game/enemy.collectionfactory", 'prototype: "/game/enemy.collection"\n');
    triggerComponent?.("change", "game/enemy.collectionfactory");
    await handle.waitForIdle();

    // The reporter only repeats a reason that went away and came back, so the
    // count holding at one is what says the hole closed.
    expect(unclassifiedReasonCount(err())).toBe(1);
    expect(readFileSync(declarationPath, "utf8")).toBe(factoryDeclarationAtStartup);

    rmSync(path.join(cwd, "game/enemy.collectionfactory"));
    triggerComponent?.("rename", "game/enemy.collectionfactory");
    await handle.waitForIdle();

    expect(unclassifiedReasonCount(err())).toBe(2);
    expect(readFileSync(declarationPath, "utf8")).toBe(factoryDeclarationAtStartup);

    handle.stop();
    expect(await result).toBe(0);
  });

  test("a reference-document save regenerates without rebuilding or resyncing", async () => {
    scaffoldProxiedProject("/levels/level1.collection");

    const { io, out } = captureStreams();
    const main: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    let triggerComponent: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const component: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerComponent = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      onWatchStart,
      detectEditorVersion: () => null,
    });

    const handle = await ready;
    await handle.waitForIdle();

    const tsconfigPath = path.join(cwd, "tsconfig.json");
    const beforeTsconfig = readFileSync(tsconfigPath, "utf8");
    const atStartup = sceneTypesEvents(out()).length;

    write("levels/level.collectionproxy", 'collection: "/levels/level2.collection"\n');
    triggerComponent?.("change", "levels/level.collectionproxy");
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    expect(sceneTypesEvents(out()).length).toBe(atStartup + 1);
    expect(
      out()
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as { command: string; event?: string })
        .some((line) => line.command === "watch" && line.event === "rebuild"),
    ).toBe(false);
    expect(readFileSync(tsconfigPath, "utf8")).toBe(beforeTsconfig);
  });

  // Two candidate worlds, so the only thing deciding which one's paths are bare
  // is the `[bootstrap] main_collection` line the save rewrites.
  function scaffoldTwoWorldProject(bootstrap: string): void {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("src/main.ts", "export const a = 1;\n");
    write("game.project", `[bootstrap]\nmain_collection = ${bootstrap}\n\n[project]\n`);
    write(
      "game/alpha.collection",
      'instances {\n  id: "alpha"\n  prototype: "/game/thing.go"\n}\n',
    );
    write("game/beta.collection", 'instances {\n  id: "beta"\n  prototype: "/game/thing.go"\n}\n');
    write("game/thing.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');
  }

  test("switching [bootstrap] main_collection rewrites the declaration on that save", async () => {
    scaffoldTwoWorldProject("/game/alpha.collectionc");

    const { io } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const main: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      resolveInternals: {
        libraryDataDir: null,
        cacheDir,
        download: async () => {
          throw new Error("this project declares no dependencies");
        },
      },
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    const declarationPath = path.join(cwd, SCENE_ADDRESSES_DECLARATION);
    expect(readFileSync(declarationPath, "utf8")).toContain('"/alpha"');
    expect(readFileSync(declarationPath, "utf8")).not.toContain('"/beta"');

    write("game.project", "[bootstrap]\nmain_collection = /game/beta.collectionc\n\n[project]\n");
    triggerMain?.("change", "game.project");
    await handle.waitForIdle();

    const switched = readFileSync(declarationPath, "utf8");
    expect(switched).toContain('"/beta"');
    expect(switched).not.toContain('"/alpha"');

    handle.stop();
    expect(await result).toBe(0);

    rmSync(cacheDir, { recursive: true, force: true });
  });

  test("a game.project regeneration repeating a startup reason adds no second line", async () => {
    const sourceGeneratedDir = scaffoldWatchableProject();
    const { io, err } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const main: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      detectEditorVersion: () => null,
      resolveInternals: { libraryDataDir: null },
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    expect(unresolvedReasonCount(err())).toBe(1);

    triggerMain?.("change", "game.project");
    await handle.waitForIdle();

    expect(unresolvedReasonCount(err())).toBe(1);

    handle.stop();
    expect(await result).toBe(0);

    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  test("the game.project regeneration reports reachability, as a scene save does", async () => {
    scaffoldTwoWorldProject("/game/alpha.collectionc");

    const { io, out } = captureStreams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const main: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const component: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });

    const cacheDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-ext-cache-"));
    const { onWatchStart, ready } = watchHandle();
    const result = dispatch(["watch", cwd, "--json"], io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      detectEditorVersion: () => null,
      resolveInternals: {
        libraryDataDir: null,
        cacheDir,
        download: async () => {
          throw new Error("this project declares no dependencies");
        },
      },
      onWatchStart,
    });

    const handle = await ready;
    await handle.waitForIdle();

    write("game.project", "[bootstrap]\nmain_collection = /game/beta.collectionc\n\n[project]\n");
    triggerMain?.("change", "game.project");
    await handle.waitForIdle();

    handle.stop();
    expect(await result).toBe(0);

    const events = sceneTypesEvents(out());
    expect(events.length).toBe(2);
    // The startup regeneration deliberately reports nothing and so carries no
    // `warnings` key; a reporting one carries the key even when it is empty.
    expect(Object.hasOwn(events[0] as object, "warnings")).toBe(false);
    expect(Object.hasOwn(events[1] as object, "warnings")).toBe(true);

    rmSync(cacheDir, { recursive: true, force: true });
  });
});

describe("upstream release notice", () => {
  // The preload defaults the suite offline; this block is the one that exercises
  // the feature, so it opts back in and hands the check injected seams only.
  beforeEach(() => {
    delete process.env.DEFOLD_TYPESCRIPT_NO_UPDATE_CHECK;
  });

  afterEach(() => {
    process.env.DEFOLD_TYPESCRIPT_NO_UPDATE_CHECK = "1";
  });

  const PIN = "1.12.4";
  const NEWER = "1.13.1";
  const NOW = 1_000_000_000;
  const DAY = 24 * 60 * 60 * 1000;

  function cachePath(): string {
    return path.join(cwd, ".upstream-cache", "stable.json");
  }

  function seedCache(latestVersion: string, checkedAt = NOW): void {
    const file = cachePath();
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ checkedAt, channel: "stable", latestVersion }));
  }

  function scaffoldPinned(target: string = PIN): void {
    const tsconfig = JSON.stringify(
      { compilerOptions: { strict: true }, include: ["src/**/*.ts"] },
      null,
      2,
    );
    writeFileSync(path.join(cwd, "tsconfig.json"), tsconfig);
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "src", "main.ts"), "export const a = 1;\n");
    writeFileSync(
      path.join(cwd, "package.json"),
      `${JSON.stringify({ "defold-typescript": { "defold-target": target } }, null, 2)}\n`,
    );
    writeFileSync(path.join(cwd, "game.project"), "[project]\n");
  }

  function upstreamInternals(overrides: Record<string, unknown> = {}): {
    internals: Record<string, unknown>;
    channelCalls: string[];
  } {
    const channelCalls: string[] = [];
    return {
      channelCalls,
      internals: {
        detectEditorVersion: () => PIN,
        upstreamCachePath: cachePath(),
        upstreamNow: () => NOW,
        fetchChannelInfo: async (channel: string) => {
          channelCalls.push(channel);
          return { version: NEWER, sha1: "abc123" };
        },
        ...overrides,
      },
    };
  }

  test("build on a version pin behind upstream writes the notice to stderr", async () => {
    scaffoldPinned();
    seedCache(NEWER);
    const { io, err } = captureStreams();
    const { internals } = upstreamInternals();

    const code = await dispatch(["build", cwd], io, internals);

    expect(code).toBe(0);
    expect(err()).toContain(NEWER);
    expect(err()).toContain(`set-target ${NEWER}`);
    expect(err()).toContain("advisory");
  });

  test("a cache level with the pin produces no notice", async () => {
    scaffoldPinned();
    seedCache(PIN);
    const { io, err } = captureStreams();
    const { internals } = upstreamInternals();

    const code = await dispatch(["build", cwd], io, internals);

    expect(code).toBe(0);
    expect(err()).not.toContain("available upstream");
  });

  test("an absent cache produces no notice on this run", async () => {
    scaffoldPinned();
    const { io, err } = captureStreams();
    const { internals } = upstreamInternals();

    const code = await dispatch(["build", cwd], io, internals);

    expect(code).toBe(0);
    expect(err()).not.toContain("available upstream");
  });

  test("--no-update-check suppresses the notice and never reads or refreshes the cache", async () => {
    scaffoldPinned();
    seedCache(NEWER, NOW - DAY * 2);
    const { io, err } = captureStreams();
    const { internals, channelCalls } = upstreamInternals();

    const code = await dispatch(["build", cwd, "--no-update-check"], io, internals);

    expect(code).toBe(0);
    expect(err()).not.toContain("available upstream");
    expect(channelCalls).toEqual([]);
  });

  test("DEFOLD_TYPESCRIPT_NO_UPDATE_CHECK suppresses it the same way", async () => {
    scaffoldPinned();
    seedCache(NEWER, NOW - DAY * 2);
    process.env.DEFOLD_TYPESCRIPT_NO_UPDATE_CHECK = "1";
    {
      const { io, err } = captureStreams();
      const { internals, channelCalls } = upstreamInternals();

      const code = await dispatch(["build", cwd], io, internals);

      expect(code).toBe(0);
      expect(err()).not.toContain("available upstream");
      expect(channelCalls).toEqual([]);
    }
  });

  test("--no-update-check never reaches the spawned bob's argv", async () => {
    scaffoldPinned();
    seedCache(NEWER);
    const spawned: string[][] = [];
    const spawnCwds: string[] = [];
    const { io } = captureStreams();
    const { internals } = upstreamInternals({
      fetchVersionInfo: async () => ({ sha1: "8fd9f9f5c6e1bd91b8c0f0a3a7d2e1c4b5a60798" }),
      defoldIo: {
        cacheDir: "/c",
        probe: () => true,
        javaProbe: () => true,
        spawn: async (argv: string[], spawnCwd: string) => {
          spawned.push(argv);
          spawnCwds.push(spawnCwd);
          return { exitCode: 0 };
        },
        download: async () => {},
      },
    });

    // Placed *before* the path: bob reads its project dir from `rest[1]`, so an
    // unfiltered flag is consumed as the directory rather than merely tagging along.
    await dispatch(["bob", "build", "--no-update-check", cwd], io, internals);

    expect(spawned).toHaveLength(1);
    expect(spawned[0]).not.toContain("--no-update-check");
    expect(spawnCwds[0]).toBe(cwd);
  });

  test("--no-update-check never reaches the engine args after --", async () => {
    scaffoldPinned();
    seedCache(NEWER);
    const projectc = path.join(cwd, "build/default/game.projectc");
    const engine = path.join(cwd, "build", MAC_BUILD_FOLDER, "dmengine");
    const spawned: string[][] = [];
    const { io } = captureStreams();
    const { internals } = upstreamInternals({
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: (p: string) => p === projectc || p === engine,
        spawn: (argv: string[]) => {
          spawned.push(argv);
          return { kill: () => {}, exited: Promise.resolve(0) };
        },
        copyAside: (p: string) => p,
        chmod: () => {},
      },
    });

    // Before the path for the same reason as bob: `run` takes its project dir from
    // the first positional ahead of `--`.
    await dispatch(["run", "--no-update-check", cwd, "--", "--verbose"], io, internals);

    expect(spawned[0]).toEqual([engine, projectc, "--verbose"]);
  });

  test("build --json carries upstreamRelease and no prose", async () => {
    scaffoldPinned();
    seedCache(NEWER);
    const { io, out, err } = captureStreams();
    const { internals } = upstreamInternals();

    const code = await dispatch(["build", cwd, "--json"], io, internals);

    expect(code).toBe(0);
    expect(err()).not.toContain("available upstream");
    const parsed = JSON.parse(out()) as {
      warnings: readonly string[];
      upstreamRelease?: { current: string; latest: string };
    };
    expect(parsed.upstreamRelease).toEqual({ current: PIN, latest: NEWER });
    expect(parsed.warnings.some((w) => w.includes("available upstream"))).toBe(true);
  });

  test("build --json omits upstreamRelease entirely when there is nothing to report", async () => {
    scaffoldPinned();
    seedCache(PIN);
    const { io, out } = captureStreams();
    const { internals } = upstreamInternals();

    const code = await dispatch(["build", cwd, "--json"], io, internals);

    expect(code).toBe(0);
    const parsed = JSON.parse(out()) as Record<string, unknown>;
    expect("upstreamRelease" in parsed).toBe(false);
  });

  test("build --fail-on-drift with a matching editor and a behind-upstream cache exits 0", async () => {
    scaffoldPinned();
    seedCache(NEWER);
    const { io, err } = captureStreams();
    const { internals } = upstreamInternals({ detectEditorVersion: () => PIN });

    const code = await dispatch(["build", cwd, "--fail-on-drift"], io, internals);

    expect(err()).toContain("available upstream");
    expect(code).toBe(0);
  });

  test("watch emits the notice on the same cache state", async () => {
    scaffoldPinned();
    seedCache(NEWER);
    const { io, err } = captureStreams();
    const factory: WatcherFactory = (_dir, _onEvent): Watcher => ({ close() {} });
    const { internals } = upstreamInternals({
      watcherFactory: factory,
      onWatchStart: (h: RunWatchHandle) => h.stop(),
    });

    const code = await dispatch(["watch", cwd], io, internals);

    expect(code).toBe(0);
    expect(err()).toContain("available upstream");
  });

  test("run emits the notice on the same cache state", async () => {
    scaffoldPinned();
    seedCache(NEWER);
    const { io, err } = captureStreams();
    const { internals } = upstreamInternals({
      runInternals: {
        platform: "darwin",
        arch: "arm64",
        probe: () => true,
        spawn: () => ({ kill: () => {}, exited: Promise.resolve(0) }),
        copyAside: (p: string) => p,
        chmod: () => {},
      },
    });

    const code = await dispatch(["run", cwd], io, internals);

    expect(code).toBe(0);
    expect(err()).toContain("available upstream");
  });

  test("bob build emits it; bob status and resolve do not", async () => {
    scaffoldPinned();
    seedCache(NEWER);
    const defoldIo = {
      cacheDir: "/c",
      probe: () => true,
      javaProbe: () => true,
      spawn: async () => ({ exitCode: 0 }),
      download: async () => {},
    };
    const fetchVersionInfo = async () => ({
      sha1: "8fd9f9f5c6e1bd91b8c0f0a3a7d2e1c4b5a60798",
    });

    const build = captureStreams();
    await dispatch(
      ["bob", "build", cwd],
      build.io,
      upstreamInternals({ defoldIo, fetchVersionInfo }).internals,
    );
    expect(build.err()).toContain("available upstream");

    const status = captureStreams();
    await dispatch(
      ["bob", "status", cwd],
      status.io,
      upstreamInternals({ defoldIo, fetchVersionInfo }).internals,
    );
    expect(status.err()).not.toContain("available upstream");

    const resolved = captureStreams();
    await dispatch(["resolve", cwd], resolved.io, upstreamInternals().internals);
    expect(resolved.err()).not.toContain("available upstream");
  });

  test("a channel-pinned project never gets the notice", async () => {
    scaffoldPinned("stable");
    seedCache(NEWER);
    const { io, err } = captureStreams();
    const { internals } = upstreamInternals();

    const code = await dispatch(["build", cwd], io, internals);

    expect(code).toBe(0);
    expect(err()).not.toContain("available upstream");
  });

  test("a stale cache makes exactly one stable fetch and leaves the file refreshed", async () => {
    scaffoldPinned();
    seedCache("1.11.0", NOW - DAY * 2);
    const { io } = captureStreams();
    const { internals, channelCalls } = upstreamInternals();

    const code = await dispatch(["build", cwd], io, internals);

    expect(code).toBe(0);
    expect(channelCalls).toEqual(["stable"]);
    const state = JSON.parse(readFileSync(cachePath(), "utf8")) as {
      checkedAt: number;
      channel: string;
      latestVersion: string;
    };
    expect(state).toEqual({ checkedAt: NOW, channel: "stable", latestVersion: NEWER });
  });

  test("a fresh cache makes no fetch at all", async () => {
    scaffoldPinned();
    seedCache(NEWER, NOW);
    const { io } = captureStreams();
    const { internals, channelCalls } = upstreamInternals();

    const code = await dispatch(["build", cwd], io, internals);

    expect(code).toBe(0);
    expect(channelCalls).toEqual([]);
  });
});

describe("dispatch error lines", () => {
  const REMOVED_FLAG_MESSAGE =
    "--defold-version/--channel were removed; use --defold-target <version|stable|beta|alpha>";

  function ttyStderr(streams: ReturnType<typeof captureStreams>): typeof streams {
    Object.assign(streams.io.stderr, { isTTY: true });
    return streams;
  }

  test("a failure on a terminal stderr carries a bold red error word", () => {
    const { io, err } = ttyStderr(captureStreams());

    const code = dispatch(["build", "--defold-version", "1.0"], io, { env: {} });

    expect(code).toBe(1);
    expect(err()).toBe(`defold-typescript: \x1b[1;31merror\x1b[0m: ${REMOVED_FLAG_MESSAGE}\n`);
  });

  test("--no-color keeps the word and drops the escapes", () => {
    const { io, err } = ttyStderr(captureStreams());

    const code = dispatch(["build", "--defold-version", "1.0", "--no-color"], io, { env: {} });

    expect(code).toBe(1);
    expect(err()).toBe(`defold-typescript: error: ${REMOVED_FLAG_MESSAGE}\n`);
  });

  test("NO_COLOR keeps the word and drops the escapes", () => {
    const { io, err } = ttyStderr(captureStreams());

    const code = dispatch(["build", "--defold-version", "1.0"], io, { env: { NO_COLOR: "1" } });

    expect(code).toBe(1);
    expect(err()).toBe(`defold-typescript: error: ${REMOVED_FLAG_MESSAGE}\n`);
  });

  test("a stderr that is not a terminal gets the plain word", () => {
    const { io, err } = captureStreams();

    const code = dispatch(["build", "--defold-version", "1.0"], io, { env: {} });

    expect(code).toBe(1);
    expect(err()).toBe(`defold-typescript: error: ${REMOVED_FLAG_MESSAGE}\n`);
  });

  test("--json keeps the envelope error free of the word and escapes", () => {
    const { io, out, err } = ttyStderr(captureStreams());

    const code = dispatch(["build", "--defold-version", "1.0", "--json"], io, { env: {} });

    expect(code).toBe(1);
    expect(err()).toBe("");
    expect(JSON.parse(out()).error).toBe(`defold-typescript: ${REMOVED_FLAG_MESSAGE}`);
  });

  test("a per-command failure takes the word after the command prefix", async () => {
    const { io, err } = captureStreams();

    const code = await dispatch(["set-target"], io, { env: {} });

    expect(code).toBe(1);
    expect(err()).toBe(
      "defold-typescript set-target: error: pass a version|stable|beta|alpha token, or --detected, and an optional path.\n",
    );
  });

  test("reload inherits the stderr color decision", async () => {
    const { io, err } = ttyStderr(captureStreams());
    const client: WatchEditorClient = {
      ...makeEditorClient().client,
      resolve: () => Promise.resolve(null),
    };

    const code = await dispatch(["reload", cwd, "--wait", "0"], io, {
      env: {},
      editorClient: client,
    });

    expect(code).toBe(1);
    expect(err()).toBe(
      "defold-typescript reload: \x1b[1;31merror\x1b[0m: no running Defold editor accepted the reload\n",
    );
  });

  test("a warning on a terminal stderr carries a bold yellow warning word", async () => {
    scaffoldUnresolvedDependency(cwd);
    const colored = ttyStderr(captureStreams());
    const plain = ttyStderr(captureStreams());

    const coloredCode = await dispatch(["scene-types", cwd], colored.io, { env: {} });
    const plainCode = await dispatch(["scene-types", cwd, "--no-color"], plain.io, { env: {} });

    expect(coloredCode).toBe(0);
    expect(plainCode).toBe(0);
    const coloredLines = colored.err().split("\n").filter(Boolean);
    expect(coloredLines.length).toBeGreaterThan(0);
    for (const line of coloredLines) {
      expect(line.startsWith("defold-typescript scene-types: \x1b[1;33mwarning\x1b[0m: ")).toBe(
        true,
      );
    }
    expect(colored.err().replaceAll("\x1b[1;33mwarning\x1b[0m", "warning")).toBe(plain.err());
  });

  test("--no-color is a flag, not a positional", async () => {
    const { io, err } = captureStreams();

    const code = await dispatch(["set-target", "--no-color"], io, { env: {} });

    expect(code).toBe(1);
    expect(err()).toBe(
      "defold-typescript set-target: error: pass a version|stable|beta|alpha token, or --detected, and an optional path.\n",
    );
  });
});

describe("view", () => {
  const HSM_IMPORT = 'import { defineMachine } from "@defold-typescript/types/hsm";';
  const ECS_IMPORT = 'import { system, world } from "@defold-typescript/types/ecs";';
  const machineSource = (name: string): string => `defineMachine("${name}")({
  initial: "/off",
  states: {
    off: { on: { TOGGLE: "/on" } },
    on: { on: { TOGGLE: "/off" } },
  },
})`;
  const LAMP = `${HSM_IMPORT}
export const lamp = ${machineSource("lamp")};
`;
  const GARDEN = `${ECS_IMPORT}
export const garden = world(system("move")({ update() {} }));
`;
  // Two machines and three worlds, so a pick is visible against the default first of each, and
  // `lamp` names both a machine and a world.
  const BOTH = `import { defineScript } from "@defold-typescript/types";
${HSM_IMPORT}
${ECS_IMPORT}
export const lampMachine = ${machineSource("lamp")};
export const fanMachine = ${machineSource("fan")};
export default defineScript({
  init() {
    return {
      garden: world(system("move")({ update() {} })),
      pond: world(system("swim")({ update() {} })),
      lamp: world(system("glow")({ update() {} })),
    };
  },
});
`;

  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "dispatch-view-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function writeFile(name: string, text: string): string {
    const file = path.join(dir, name);
    writeFileSync(file, text);
    return file;
  }

  function jsonError(out: string): unknown {
    const lines = out.trim().split("\n");
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? "") as { command: string; ok: boolean; error: string };
    expect(parsed.command).toBe("view");
    expect(parsed.ok).toBe(false);
    return parsed.error;
  }

  test("a missing file exits 1 and names it", async () => {
    const missing = path.join(dir, "absent.ts");
    const { io, out, err } = captureStreams();

    const code = await dispatch(["view", missing], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain(missing);
  });

  test("a missing file argument exits 1 with the usage", async () => {
    const { io, err } = captureStreams();

    const code = await dispatch(["view"], io);

    expect(code).toBe(1);
    expect(err()).toContain("view <file> [name]");
  });

  test("a file with neither a machine nor a world exits 1", async () => {
    const file = writeFile("empty.ts", "export const value = 1;\n");
    const { io, err } = captureStreams();

    const code = await dispatch(["view", file], io);

    expect(code).toBe(1);
    expect(err()).toContain(`${file} defines no machine and creates no world`);
  });

  test("an unknown name exits 1 and lists the machine and world names", async () => {
    const file = writeFile("both.ts", BOTH);
    const { io, err } = captureStreams();

    const code = await dispatch(["view", file, "heron"], io);

    expect(code).toBe(1);
    expect(err()).toContain(
      `no machine or world named "heron" in ${file}; machines: lamp, fan; worlds: garden, pond, lamp`,
    );
  });

  test("a load error exits 1 with its message", async () => {
    const file = writeFile("broken.ts", 'throw new Error("boom at load");\n');
    const { io, err } = captureStreams();

    const code = await dispatch(["view", file], io);

    expect(code).toBe(1);
    expect(err()).toContain("boom at load");
  });

  test("a throw in init exits 1 with its message", async () => {
    const file = writeFile(
      "init.ts",
      `import { defineScript } from "@defold-typescript/types";
export default defineScript({
  init() {
    throw new Error("boom in init");
  },
});
`,
    );
    const { io, err } = captureStreams();

    const code = await dispatch(["view", file], io);

    expect(code).toBe(1);
    expect(err()).toContain("boom in init");
  });

  test("with --json, each error prints one view line", async () => {
    const missing = path.join(dir, "absent.ts");
    const empty = writeFile("empty.ts", "export const value = 1;\n");
    const garden = writeFile("garden.ts", GARDEN);
    const broken = writeFile("broken.ts", 'throw new Error("boom at load");\n');
    const cases: [readonly string[], string][] = [
      [[missing], missing],
      [[empty], "defines no machine and creates no world"],
      [[garden, "lamp"], "worlds: garden"],
      [[broken], "boom at load"],
    ];
    for (const [args, expected] of cases) {
      const { io, out, err } = captureStreams();

      const code = await dispatch(["view", ...args, "--json"], io);

      expect(code).toBe(1);
      expect(err()).toBe("");
      expect(jsonError(out())).toContain(expected);
    }
  });

  test("hsm-view is an unknown command", async () => {
    const lamp = writeFile("lamp.ts", LAMP);
    const { io, out, err } = captureStreams();

    const code = await dispatch(["hsm-view", lamp], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toStartWith("Usage: defold-typescript <");
  });

  const BIND_FAILURE = "listen EACCES: permission denied 127.0.0.1";

  function refusingServe(): () => Promise<never> {
    return () => Promise.reject(new Error(BIND_FAILURE));
  }

  test("a server that cannot start exits 1 with one line and no stack", async () => {
    const lamp = writeFile("lamp.ts", LAMP);
    const { io, out, err } = captureStreams();

    const code = await dispatch(["view", lamp], io, {
      view: { serve: refusingServe() },
    });

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toBe(
      `defold-typescript view: error: could not start the viewer: ${BIND_FAILURE}\n`,
    );
  });

  test("with --json, a server that cannot start prints one view line", async () => {
    const lamp = writeFile("lamp.ts", LAMP);
    const { io, out, err } = captureStreams();

    const code = await dispatch(["view", lamp, "--json"], io, {
      view: { serve: refusingServe() },
    });

    expect(code).toBe(1);
    expect(err()).toBe("");
    expect(jsonError(out())).toContain("could not start the viewer");
  });

  function startingServe(): {
    readonly serve: (options: ServeHsmViewOptions) => Promise<HsmViewServer>;
    readonly calls: ServeHsmViewOptions[];
    readonly closed: () => number;
  } {
    const calls: ServeHsmViewOptions[] = [];
    let closes = 0;
    return {
      calls,
      closed: () => closes,
      serve: async (options) => {
        calls.push(options);
        return {
          url: "http://127.0.0.1:4321",
          close: async () => {
            closes += 1;
          },
        };
      },
    };
  }

  test("a started server prints its URL, then closes once when stopped", async () => {
    const lamp = writeFile("lamp.ts", LAMP);
    const server = startingServe();
    const { io, out, err } = captureStreams();

    const code = await dispatch(["view", lamp], io, {
      view: { serve: server.serve, stopped: Promise.resolve() },
    });

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(out()).toBe(`view: ${lamp} at http://127.0.0.1:4321 (Ctrl+C stops)\n`);
    expect(server.closed()).toBe(1);
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]?.port).toBe(0);
  });

  async function opened(
    file: string,
    name?: string,
  ): Promise<{ tab: string | undefined; machine: string | undefined; world: string | undefined }> {
    const server = startingServe();
    const { io, err } = captureStreams();

    const code = await dispatch(["view", file, ...(name === undefined ? [] : [name])], io, {
      view: { serve: server.serve, stopped: Promise.resolve() },
    });

    expect(err()).toBe("");
    expect(code).toBe(0);
    const call = server.calls[0];
    const snapshot = call?.session.snapshot();
    return { tab: call?.opening?.tab, machine: snapshot?.picked, world: snapshot?.world };
  }

  test("a file with machines and no world opens on the Machines tab", async () => {
    expect(await opened(writeFile("lamp.ts", LAMP))).toEqual({
      tab: "machines",
      machine: "lamp",
      world: undefined,
    });
  });

  test("a file with a world and no machine opens on the Worlds tab", async () => {
    expect(await opened(writeFile("garden.ts", GARDEN))).toEqual({
      tab: "worlds",
      machine: undefined,
      world: "garden",
    });
  });

  test("a file with both and no name opens on the Worlds tab with the first of each", async () => {
    expect(await opened(writeFile("both.ts", BOTH))).toEqual({
      tab: "worlds",
      machine: "lamp",
      world: "garden",
    });
  });

  test("a name matching only a world picks it on the Worlds tab", async () => {
    expect(await opened(writeFile("both.ts", BOTH), "pond")).toEqual({
      tab: "worlds",
      machine: "lamp",
      world: "pond",
    });
  });

  test("a name matching only a machine picks it on the Machines tab", async () => {
    expect(await opened(writeFile("both.ts", BOTH), "fan")).toEqual({
      tab: "machines",
      machine: "fan",
      world: "garden",
    });
  });

  test("a name matching a machine and a world picks both on the Machines tab", async () => {
    // `lamp` is the second-listed world, so a world left at its default would read `garden`.
    expect(await opened(writeFile("both.ts", BOTH), "lamp")).toEqual({
      tab: "machines",
      machine: "lamp",
      world: "lamp",
    });
  });

  test("with --json, a started server prints one view line with its URL and picks", async () => {
    const both = writeFile("both.ts", BOTH);
    const server = startingServe();
    const { io, out } = captureStreams();

    const code = await dispatch(["view", both, "pond", "--json"], io, {
      view: { serve: server.serve, stopped: Promise.resolve() },
    });

    expect(code).toBe(0);
    const lines = out().trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      command: "view",
      ok: true,
      machine: "lamp",
      world: "pond",
      url: "http://127.0.0.1:4321",
    });
    expect(server.closed()).toBe(1);
  });

  test("with --json, a world-only file prints no machine", async () => {
    const garden = writeFile("garden.ts", GARDEN);
    const server = startingServe();
    const { io, out } = captureStreams();

    const code = await dispatch(["view", garden, "--json"], io, {
      view: { serve: server.serve, stopped: Promise.resolve() },
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(out().trim()) as Record<string, unknown>;
    expect(parsed.world).toBe("garden");
    expect("machine" in parsed).toBe(false);
  });
});

describe("export-types", () => {
  const withData = { resolveInternals: { libraryDataDir: LIBRARY_DATA_DIR } };

  function firstNativeTarget() {
    const target = loadVendoredNativeRegistry(LIBRARY_DATA_DIR)[0];
    if (target === undefined) {
      throw new Error("the committed corpus has no native target");
    }
    return target;
  }

  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "dispatch-export-types-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function inDir<T>(run: () => T): Promise<Awaited<T>> {
    const previous = process.cwd();
    process.chdir(dir);
    try {
      return await run();
    } finally {
      process.chdir(previous);
    }
  }

  test("writes the library's curated types into the path and names each file", async () => {
    const { sourceId, declarationPath } = firstNativeTarget();
    const name = path.basename(declarationPath);
    const { io, out, err } = captureStreams();

    const code = await dispatch(["export-types", sourceId, dir], io, withData);

    expect(code).toBe(0);
    expect(err()).toBe("");
    expect(out()).toBe(`defold-typescript export-types: wrote types/${name}\n`);
    expect(readdirSync(dir)).toEqual(["types"]);
    expect(readFileSync(path.join(dir, "types", name), "utf8")).toBe(
      readFileSync(declarationPath, "utf8"),
    );
  });

  test("with no path it writes into the working directory", async () => {
    const { sourceId, declarationPath } = firstNativeTarget();
    const name = path.basename(declarationPath);
    const { io } = captureStreams();

    const code = await inDir(() => dispatch(["export-types", sourceId], io, withData));

    expect(code).toBe(0);
    expect(readdirSync(path.join(dir, "types"))).toEqual([name]);
  });

  test("--json reports the source id and the written files", async () => {
    const { sourceId, declarationPath } = firstNativeTarget();
    const { io, out } = captureStreams();

    const code = await dispatch(
      ["export-types", `https://github.com/owner/${sourceId}/archive/main.zip`, dir, "--json"],
      io,
      withData,
    );

    expect(code).toBe(0);
    expect(JSON.parse(out())).toEqual({
      command: "export-types",
      ok: true,
      written: [`types/${path.basename(declarationPath)}`],
      library: sourceId,
    });
  });

  test("a missing library exits 1 and writes nothing", async () => {
    const { io, out, err } = captureStreams();

    const code = await inDir(() => dispatch(["export-types"], io));

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain("defold-typescript export-types: error: pass a library");
    expect(readdirSync(dir)).toEqual([]);
  });

  test("a missing library under --json reports the error", async () => {
    const { io, out } = captureStreams();

    const code = await inDir(() => dispatch(["export-types", "--json"], io));

    expect(code).toBe(1);
    const parsed = JSON.parse(out()) as { command: string; ok: boolean; error: string };
    expect(parsed).toMatchObject({ command: "export-types", ok: false });
    expect(parsed.error).toContain("pass a library");
  });

  test("an export error exits 1 with its message and writes nothing", async () => {
    const { io, out, err } = captureStreams();

    const code = await dispatch(["export-types", "not-a-library", dir], io, withData);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain('no curated types for "not-a-library"');
    expect(readdirSync(dir)).toEqual([]);
  });

  test("an export error under --json reports the message", async () => {
    const { io, out } = captureStreams();

    const code = await dispatch(["export-types", "not-a-library", dir, "--json"], io, withData);

    expect(code).toBe(1);
    expect(JSON.parse(out())).toEqual({
      command: "export-types",
      ok: false,
      error: 'no curated types for "not-a-library"',
    });
  });
});

describe("dispatch library check fork doc notices", () => {
  let base: string;

  beforeEach(() => {
    base = mkdtempSync(path.join(os.tmpdir(), "dispatch-library-doc-notices-"));
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  // The fixture data folder is `0.61.0`, the folder a 0.61.x CLI reads, with an
  // unpinned comment on a member its fork's upstream documents.
  function writeData(): string {
    const dataDir = path.join(base, "0.61.0");
    copyFixtureDataWithFlushDoc(dataDir, ["\t/**", "\t * Run the queued handlers.", "\t */"]);
    return dataDir;
  }

  const run = (args: string[], io: ReturnType<typeof captureStreams>["io"]) =>
    dispatch(["library", "check", "--data", base, ...args], io, { cliVersion: "0.61.0" });

  const noticeLine = (): string =>
    `github.com/example/fixture-fork: doc: tally.tally.flush prints upstream's doc; keep the fork's with @upstreamDoc ${fixtureFlushPin()}\n`;

  const notice = () => ({
    library: "github.com/example/fixture-fork",
    module: "tally.tally",
    member: "flush",
    kind: "unpinned",
    pin: fixtureFlushPin(),
  });

  test("names the fork comment and the pin that keeps it, and still exits 0", async () => {
    const dataDir = writeData();
    const { io, out, err } = captureStreams();

    const code = await run([], io);

    expect(err()).toBe("");
    expect(out()).toBe(
      `defold-typescript library check: ${dataDir}: 4 libraries, no problems\n${noticeLine()}`,
    );
    expect(code).toBe(0);
  }, 120_000);

  test("--json carries the notice and still reports success", async () => {
    const dataDir = writeData();
    const { io, out } = captureStreams();

    const code = await run(["--json"], io);

    expect(code).toBe(0);
    expect(JSON.parse(out())).toEqual({
      command: "library",
      ok: true,
      written: [],
      subcommand: "check",
      dataFolder: dataDir,
      libraryCount: 4,
      problems: [],
      notices: [notice()],
    });
  }, 120_000);

  test("a folder with a problem exits 1 and lists the notices too", async () => {
    const dataDir = writeData();
    const usage = path.join(
      dataDir,
      "github.com/example/fixture-fork",
      "usage",
      "tally-usage.test-d.ts",
    );
    writeFileSync(usage, `${readFileSync(usage, "utf8")}tally.missing();\n`);
    const { io, out } = captureStreams();

    const code = await run([], io);

    expect(code).toBe(1);
    expect(out()).toMatch(
      /^github\.com\/example\/fixture-fork: compile: usage\/tally-usage\.test-d\.ts:\d+ .*'missing'.*\n/,
    );
    expect(out().endsWith(noticeLine())).toBe(true);

    const json = captureStreams();
    expect(await run(["--json"], json.io)).toBe(1);
    expect(JSON.parse(json.out())).toMatchObject({ ok: false, notices: [notice()] });
  }, 120_000);

  test("a fork that does not print is a problem, and the other forks' notices are still listed", async () => {
    const dataDir = writeData();
    addUnprintableFixtureFork(dataDir);
    const { io, out, err } = captureStreams();

    const code = await run([], io);

    expect(code).toBe(1);
    expect(out()).toMatch(
      /^github\.com\/example\/fixture-fork: print: [^\n]*tally\.broken[^\n]*\n/,
    );
    expect(out().endsWith(noticeLine())).toBe(true);
    expect(err()).toContain(": 1 problem in ");

    const json = captureStreams();
    expect(await run(["--json"], json.io)).toBe(1);
    expect(JSON.parse(json.out())).toMatchObject({
      ok: false,
      problems: [
        {
          library: "github.com/example/fixture-fork",
          check: "print",
          message: expect.stringContaining("tally.broken"),
        },
      ],
      notices: [notice()],
    });
  }, 120_000);
});

describe("dispatch library check", () => {
  const FORK = "declare module 'mylib.core' {\n  export function start(): void;\n}\n";
  const usage = (call: string): string =>
    [
      '/// <reference types="@typescript-to-lua/language-extensions" />',
      '/// <reference types="@defold-typescript/types" />',
      "",
      'import * as core from "mylib.core";',
      "",
      `core.${call}();`,
      "",
    ].join("\n");

  let base: string;

  beforeEach(() => {
    base = mkdtempSync(path.join(os.tmpdir(), "dispatch-library-check-"));
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  // `0.1.0` is the data folder a 0.1.5 CLI reads. `0.2.0` beside it is newer and
  // fails every check, so reading it instead shows up as problems.
  function writeData(call: string): string {
    const dataDir = path.join(base, "0.1.0");
    writeLibraryTargets(dataDir, {
      forks: [
        {
          repo: "https://github.com/owner/mylib",
          ref: "1.0.0",
          authored: "fork/mylib.core.d.ts",
          moduleId: "mylib.core",
          namespace: "mylib.core",
          apiDoc: "api-doc/mylib.core.json",
          parityVerdict: { reason: "no-module-file", note: "a fixture with no upstream" },
        },
      ],
    });
    mkdirSync(path.join(dataDir, "github.com/owner/mylib", "fork"), { recursive: true });
    writeFileSync(path.join(dataDir, "github.com/owner/mylib", "fork", "mylib.core.d.ts"), FORK);
    mkdirSync(path.join(dataDir, "github.com/owner/mylib", "usage"), { recursive: true });
    writeFileSync(
      path.join(dataDir, "github.com/owner/mylib", "usage", "core.test-d.ts"),
      usage(call),
    );
    mkdirSync(path.join(base, "0.2.0", "broken"), { recursive: true });
    writeFileSync(path.join(base, "0.2.0", "broken", "library.json"), "{}");
    return dataDir;
  }

  // One clean fork library per `apiDoc` in `0.1.0`, with the broken `0.2.0` beside it.
  function writeForkData(apiDocs: string[]): void {
    const dataDir = path.join(base, "0.1.0");
    writeLibraryTargets(dataDir, {
      forks: apiDocs.map((apiDoc, index) => ({
        repo: `https://github.com/owner/lib${index}`,
        ref: "1.0.0",
        authored: "fork/main.d.ts",
        moduleId: `lib${index}.main`,
        namespace: `lib${index}.main`,
        apiDoc,
        parityVerdict: { reason: "no-module-file", note: "a fixture with no upstream" },
      })),
    });
    apiDocs.forEach((_, index) => {
      mkdirSync(path.join(dataDir, `github.com/owner/lib${index}`, "fork"), { recursive: true });
      writeFileSync(
        path.join(dataDir, `github.com/owner/lib${index}`, "fork", "main.d.ts"),
        `declare module 'lib${index}.main' {\n  export function start(): void;\n}\n`,
      );
    });
    mkdirSync(path.join(base, "0.2.0", "broken"), { recursive: true });
    writeFileSync(path.join(base, "0.2.0", "broken", "library.json"), "{}");
  }

  const run = (args: string[], io: ReturnType<typeof captureStreams>["io"]) =>
    dispatch(["library", ...args], io, { cliVersion: "0.1.5" });

  test("a clean data folder exits 0 and names the folder and its library count", async () => {
    const dataDir = writeData("start");
    const { io, out, err } = captureStreams();

    const code = await run(["check", "--data", base], io);

    expect(err()).toBe("");
    expect(out()).toBe(`defold-typescript library check: ${dataDir}: 1 library, no problems\n`);
    expect(code).toBe(0);
  });

  test("a compile problem exits 1 and prints it as library, check and message", async () => {
    writeData("stop");
    const { io, out } = captureStreams();

    const code = await run(["check", "--data", base], io);

    expect(code).toBe(1);
    expect(out()).toMatch(
      /^github\.com\/owner\/mylib: compile: usage\/core\.test-d\.ts:6 .*'stop'.*\n$/,
    );
  });

  test("--json reports the subcommand and the problems", async () => {
    const dataDir = writeData("stop");
    const { io, out } = captureStreams();

    const code = await run(["check", "--data", base, "--json"], io);

    expect(code).toBe(1);
    expect(JSON.parse(out())).toEqual({
      command: "library",
      ok: false,
      error: `library check: 1 problem in ${dataDir}`,
      subcommand: "check",
      dataFolder: dataDir,
      problems: [
        {
          library: "github.com/owner/mylib",
          check: "compile",
          message: expect.stringMatching(/^usage\/core\.test-d\.ts:6 .*'stop'/),
        },
      ],
      notices: [],
    });
  });

  test("--json on a clean data folder reports no problems and the library count", async () => {
    const dataDir = writeData("start");
    const { io, out } = captureStreams();

    const code = await run(["check", "--data", base, "--json"], io);

    expect(code).toBe(0);
    expect(JSON.parse(out())).toEqual({
      command: "library",
      ok: true,
      written: [],
      subcommand: "check",
      dataFolder: dataDir,
      libraryCount: 1,
      problems: [],
      notices: [],
    });
  });

  test("--api-doc-out writes the API model of a clean data folder", async () => {
    writeData("start");
    const outDir = path.join(base, "out");
    const { io, err } = captureStreams();

    const code = await run(["check", "--data", base, "--api-doc-out", outDir], io);

    expect(err()).toBe("");
    expect(code).toBe(0);
    expect(readdirSync(outDir)).toEqual(["mylib.core.json"]);
    expect(JSON.parse(readFileSync(path.join(outDir, "mylib.core.json"), "utf8")).elements).toEqual(
      [expect.objectContaining({ name: "start" })],
    );
  });

  test("--api-doc-out with --json lists the files it wrote", async () => {
    writeData("start");
    const outDir = path.join(base, "out");
    const { io, out } = captureStreams();

    const code = await run(["check", "--data", base, "--api-doc-out", outDir, "--json"], io);

    expect(code).toBe(0);
    expect(JSON.parse(out()).written).toEqual([path.join(outDir, "mylib.core.json")]);
  });

  test("--api-doc-out writes nothing when a check fails", async () => {
    writeData("stop");
    const outDir = path.join(base, "out");
    mkdirSync(outDir);
    const { io } = captureStreams();

    const code = await run(["check", "--data", base, "--api-doc-out", outDir], io);

    expect(code).toBe(1);
    expect(readdirSync(outDir)).toEqual([]);
  });

  test("--api-doc-out keeps a model that steps out and back in under its directory", async () => {
    writeForkData(["api-doc/../api-doc/page.json"]);
    const outDir = path.join(base, "out");
    const { io, out, err } = captureStreams();

    const code = await run(["check", "--data", base, "--api-doc-out", outDir, "--json"], io);

    expect(err()).toBe("");
    expect(code).toBe(0);
    expect(readdirSync(outDir)).toEqual(["page.json"]);
    expect(readdirSync(base).sort()).toEqual(["0.1.0", "0.2.0", "out"]);
    expect(JSON.parse(out()).written).toEqual([path.join(outDir, "page.json")]);
  });

  test("--api-doc-out writes nothing when two spellings name one file", async () => {
    writeForkData(["api-doc/nested/../page.json", "api-doc/page.json"]);
    const outDir = path.join(base, "out");
    const { io, err } = captureStreams();

    const code = await run(["check", "--data", base, "--api-doc-out", outDir], io);

    expect(code).toBe(1);
    expect(err()).toContain("api-doc path page.json twice");
    expect(existsSync(outDir)).toBe(false);
  });

  test("--api-doc-out writes nothing when a file is also a folder", async () => {
    writeForkData(["api-doc/a.json", "api-doc/a.json/b.json"]);
    const outDir = path.join(base, "out");
    const { io, err } = captureStreams();

    const code = await run(["check", "--data", base, "--api-doc-out", outDir], io);

    expect(code).toBe(1);
    expect(err()).toContain("a.json as both a file and a folder");
    expect(existsSync(outDir)).toBe(false);
  });

  for (const [what, args, expected] of [
    ["no --data", ["check"], "library check: error: --data needs a directory"],
    ["--data with no value", ["check", "--data"], "library check: error: --data needs a directory"],
    [
      "--api-doc-out with no value",
      ["check", "--data", ".", "--api-doc-out"],
      "library check: error: --api-doc-out needs a directory",
    ],
    [
      "--api-doc-out followed by another flag",
      ["check", "--api-doc-out", "--no-color", "--data", "."],
      "library check: error: --api-doc-out needs a directory",
    ],
    [
      "an unknown sub-verb",
      ["frob", "--data", "."],
      "defold-typescript library add <url> --data <dir>",
    ],
    ["no sub-verb", [], "defold-typescript library check --data <dir>"],
  ] as const) {
    test(`${what} exits 1 with a usage error`, async () => {
      const { io, out, err } = captureStreams();

      const code = await run([...args], io);

      expect(code).toBe(1);
      expect(out()).toBe("");
      expect(err()).toContain(expected);
    });
  }

  test("a --data that holds no data folder for this CLI exits 1, naming the flag", async () => {
    const { io, err } = captureStreams();

    const code = await run(["check", "--data", base], io);

    expect(code).toBe(1);
    expect(err()).toContain(
      `defold-typescript library check: error: --data ${base} holds no data folder`,
    );
  });
});

describe("dispatch library add", () => {
  const TAG_URL = "https://github.com/owner/MyLib/archive/refs/tags/1.2.3.zip";
  const ANNOTATED = "---@class mylib.options\nlocal M = {}\nfunction M.start() end\nreturn M\n";

  let base: string;
  let dataDir: string;

  beforeEach(() => {
    base = mkdtempSync(path.join(os.tmpdir(), "dispatch-library-add-"));
    dataDir = path.join(base, "data", "0.1.0");
    mkdirSync(dataDir, { recursive: true });
    // Newer than this CLI, so landing here shows the flag was not read as `check` reads it.
    mkdirSync(path.join(base, "data", "0.2.0"));
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  const download: DownloadExtensionArchive = async () => ({
    status: "ok",
    bytes: writeZipArchive(
      Object.entries({
        "game.project": "[library]\ninclude_dirs = mylib\n",
        "mylib/mylib.lua": ANNOTATED,
      }).map(([name, text]) => ({ name: `MyLib-1.2.3/${name}`, text })),
    ),
  });

  const run = (args: string[], io: ReturnType<typeof captureStreams>["io"]) =>
    dispatch(["library", "add", ...args], io, {
      cliVersion: "0.1.5",
      resolveInternals: { libraryDataDir: null, download, cacheDir: path.join(base, "cache") },
    });

  const dataFlag = (): string => path.join(base, "data");

  test("writes the folder, then prints it and the next command", async () => {
    const { io, out, err } = captureStreams();
    const code = await run([TAG_URL, "--data", dataFlag()], io);

    expect(err()).toBe("");
    expect(code).toBe(0);
    expect(out()).toBe(
      [
        `defold-typescript library add: wrote ${path.join(dataDir, "github.com/owner/mylib")}`,
        `next: defold-typescript library check --data ${dataFlag()}`,
        "",
      ].join("\n"),
    );
    const reviewed = JSON.parse(
      readFileSync(path.join(dataDir, "github.com/owner/mylib", "reviewed.json"), "utf8"),
    ) as { ref: string; reviews: unknown[] };
    expect(reviewed.ref).toBe("1.2.3");
    expect(reviewed.reviews).toHaveLength(1);
    expect(
      existsSync(path.join(dataDir, "github.com/owner/mylib", "source/mylib/mylib/mylib.lua")),
    ).toBe(true);
    expect(readdirSync(path.join(base, "data", "0.2.0"))).toEqual([]);
  });

  test("prints what is left to do by hand", async () => {
    const { io, out } = captureStreams();
    const native: DownloadExtensionArchive = async () => ({
      status: "ok",
      bytes: writeZipArchive(
        Object.entries({
          "game.project": "[library]\ninclude_dirs = mylib\n",
          "mylib/ext.manifest": "name: mylib\n",
        }).map(([name, text]) => ({ name: `MyLib-1.2.3/${name}`, text })),
      ),
    });

    const code = await dispatch(["library", "add", TAG_URL, "--data", dataFlag()], io, {
      cliVersion: "0.1.5",
      resolveInternals: {
        libraryDataDir: null,
        download: native,
        cacheDir: path.join(base, "cache"),
      },
    });

    expect(code).toBe(0);
    expect(out()).toContain(
      "https://defold-typescript.github.io/library-data/guides/authoring-forked-library-types",
    );
  });

  test("--json reports the library, the folder written and the notes", async () => {
    const { io, out } = captureStreams();

    const code = await run([TAG_URL, "--data", dataFlag(), "--json"], io);

    expect(code).toBe(0);
    expect(JSON.parse(out())).toEqual({
      command: "library",
      ok: true,
      subcommand: "add",
      library: "github.com/owner/mylib",
      dataFolder: dataDir,
      written: [path.join(dataDir, "github.com/owner/mylib")],
      warnings: [],
    });
  });

  test("no URL exits 1 with the usage error", async () => {
    const { io, out, err } = captureStreams();

    const code = await run(["--data", dataFlag()], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain("defold-typescript library add: error: needs a URL");
    expect(readdirSync(dataDir)).toEqual([]);
  });

  test("no --data exits 1 naming the add verb", async () => {
    const { io, err } = captureStreams();

    const code = await run([TAG_URL], io);

    expect(code).toBe(1);
    expect(err()).toContain("library add: error: --data needs a directory");
  });

  test("a library that already exists exits 1 with the addLibrary error", async () => {
    mkdirSync(path.join(dataDir, "github.com/owner/mylib"), { recursive: true });
    const { io, out, err } = captureStreams();

    const code = await run([TAG_URL, "--data", dataFlag()], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain("library folder github.com/owner/mylib already exists");
  });
});

describe("dispatch library review", () => {
  const COMMIT = "0123456789abcdef0123456789abcdef01234567";
  const BAD_URL = "https://github.com/owner/second/archive/2.0.0.zip";

  let base: string;
  let dataDir: string;

  const writeLibrary = (folder: string, ref: string): void => {
    mkdirSync(path.join(dataDir, folder), { recursive: true });
    writeFileSync(
      path.join(dataDir, folder, "library.json"),
      JSON.stringify({ repo: `https://${folder}` }),
    );
    writeFileSync(path.join(dataDir, folder, "reviewed.json"), JSON.stringify({ ref }));
  };

  beforeEach(() => {
    base = mkdtempSync(path.join(os.tmpdir(), "dispatch-library-review-"));
    failing = new Set([BAD_URL]);
    dataDir = path.join(base, "data", "0.1.0");
    writeLibrary("github.com/owner/first", "1.0.0");
    writeLibrary("github.com/owner/second", "2.0.0");
    // Newer than this CLI, so landing here shows the flag was not read as `check` reads it.
    mkdirSync(path.join(base, "data", "0.2.0"));
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  const dataFlag = (): string => path.join(base, "data");
  const reviewedPath = (folder: string): string => path.join(dataDir, folder, "reviewed.json");

  const archiveBytes = writeZipArchive(
    [
      { name: "first-1.0.0/game.project", text: "[library]\ninclude_dirs = first\n" },
      {
        name: "first-1.0.0/first/first.lua",
        text: "local M = {}\nfunction M.go() end\nreturn M\n",
      },
    ],
    { comment: COMMIT },
  );

  let failing: ReadonlySet<string> = new Set([BAD_URL]);

  const download: DownloadExtensionArchive = async (url) => {
    if (failing.has(url)) throw new Error("HTTP 404");
    return { status: "ok", bytes: archiveBytes };
  };

  const run = (args: string[], io: ReturnType<typeof captureStreams>["io"]) =>
    dispatch(["library", "review", ...args], io, {
      cliVersion: "0.1.5",
      resolveInternals: { libraryDataDir: null, download, cacheDir: path.join(base, "cache") },
    });

  test("a named library is recorded, reported and exits 0", async () => {
    const { io, out, err } = captureStreams();
    const untouched = readFileSync(reviewedPath("github.com/owner/second"), "utf8");

    const code = await run(["github.com/owner/first", "--data", dataFlag()], io);

    expect(err()).toBe("");
    expect(code).toBe(0);
    expect(out()).toBe(
      [
        `github.com/owner/first: recorded ${COMMIT}`,
        `defold-typescript library review: ${dataDir}: 1 reviewed, 0 failed`,
        "",
      ].join("\n"),
    );
    expect(readFileSync(reviewedPath("github.com/owner/second"), "utf8")).toBe(untouched);
    expect(readdirSync(path.join(base, "data", "0.2.0"))).toEqual([]);
  });

  test("--json reports each review and added is false on a repeat run", async () => {
    const first = captureStreams();
    expect(await run(["github.com/owner/first", "--data", dataFlag(), "--json"], first.io)).toBe(0);
    expect(JSON.parse(first.out())).toEqual({
      command: "library",
      ok: true,
      subcommand: "review",
      dataFolder: dataDir,
      written: [reviewedPath("github.com/owner/first")],
      reviewed: [{ library: "github.com/owner/first", commit: COMMIT, added: true }],
      failed: [],
    });

    const repeat = captureStreams();
    expect(await run(["github.com/owner/first", "--data", dataFlag(), "--json"], repeat.io)).toBe(
      0,
    );
    expect(JSON.parse(repeat.out())).toEqual({
      command: "library",
      ok: true,
      subcommand: "review",
      dataFolder: dataDir,
      written: [],
      reviewed: [{ library: "github.com/owner/first", commit: COMMIT, added: false }],
      failed: [],
    });
  });

  test("a failed download exits 1, names the library and keeps the others' records", async () => {
    const { io, out, err } = captureStreams();

    const code = await run(["--data", dataFlag()], io);

    expect(code).toBe(1);
    expect(out()).toContain(`github.com/owner/first: recorded ${COMMIT}`);
    expect(err()).toContain("github.com/owner/second: ");
    expect(err()).toContain("HTTP 404");
    expect(err()).toContain("library review: error: ");
    expect(
      JSON.parse(readFileSync(reviewedPath("github.com/owner/first"), "utf8")).reviews,
    ).toHaveLength(1);
    expect(JSON.parse(readFileSync(reviewedPath("github.com/owner/second"), "utf8"))).toEqual({
      ref: "2.0.0",
    });
  });

  test("a failed download fails the library even with a cached copy", async () => {
    const firstUrl = "https://github.com/owner/first/archive/1.0.0.zip";
    expect(await run(["github.com/owner/first", "--data", dataFlag()], captureStreams().io)).toBe(
      0,
    );
    writeLibrary("github.com/owner/first", "1.0.0");
    const restored = readFileSync(reviewedPath("github.com/owner/first"), "utf8");
    failing = new Set([firstUrl]);
    const { io, out, err } = captureStreams();

    const code = await run(["--data", dataFlag()], io);

    expect(code).toBe(1);
    expect(err()).toContain("github.com/owner/first: ");
    expect(err()).toContain("HTTP 404");
    expect(err()).toContain("library review: error: ");
    expect(out()).toContain(`github.com/owner/second: recorded ${COMMIT}`);
    expect(readFileSync(reviewedPath("github.com/owner/first"), "utf8")).toBe(restored);
  });

  test("--json on a failed download exits 1 with both lists", async () => {
    const { io, out } = captureStreams();

    const code = await run(["--data", dataFlag(), "--json"], io);

    expect(code).toBe(1);
    expect(JSON.parse(out())).toEqual({
      command: "library",
      ok: false,
      error: `library review: 1 failed in ${dataDir}`,
      subcommand: "review",
      dataFolder: dataDir,
      reviewed: [{ library: "github.com/owner/first", commit: COMMIT, added: true }],
      failed: [
        { library: "github.com/owner/second", message: expect.stringContaining("HTTP 404") },
      ],
    });
  });

  test("an unknown name exits 1 naming it, with nothing written", async () => {
    const { io, out, err } = captureStreams();

    const code = await run(["nope", "--data", dataFlag()], io);

    expect(code).toBe(1);
    expect(out()).toBe("");
    expect(err()).toContain("library review: error: ");
    expect(err()).toContain("nope");
    expect(JSON.parse(readFileSync(reviewedPath("github.com/owner/first"), "utf8"))).toEqual({
      ref: "1.0.0",
    });
  });

  test("no --data exits 1 naming the review verb", async () => {
    const { io, err } = captureStreams();

    const code = await run([], io);

    expect(code).toBe(1);
    expect(err()).toContain("library review: error: --data needs a directory");
  });
});

describe("dispatch library update", () => {
  const PIN = "0123456789abcdef0123456789abcdef01234567";
  const NEWER = "89abcdef0123456789abcdef0123456789abcdef";
  const REPO = "https://github.com/owner/first";

  let base: string;
  let dataDir: string;

  const luaArchive = (lua: string, comment?: string): Uint8Array =>
    writeZipArchive(
      [
        { name: "first-1.0.0/game.project", text: "[library]\ninclude_dirs = first\n" },
        { name: "first-1.0.0/first/first.lua", text: lua },
      ],
      comment === undefined ? {} : { comment },
    );
  const PINNED_ARCHIVE = luaArchive("local M = {}\nfunction M.go() end\nreturn M\n", PIN);
  const CHANGED_ARCHIVE = luaArchive("local M = {}\nfunction M.go(a) end\nreturn M\n");

  const download: DownloadExtensionArchive = async (url) => {
    if (url === `${REPO}/archive/1.0.0.zip`) return { status: "ok", bytes: PINNED_ARCHIVE };
    if (url === `${REPO}/archive/${NEWER}.zip`) return { status: "ok", bytes: CHANGED_ARCHIVE };
    throw new Error("HTTP 404");
  };

  const forge = (repo: string) => {
    const dated = (sha: string) => ({
      sha,
      date: sha === PIN ? "2026-01-01T00:00:00Z" : "2026-02-01T00:00:00Z",
    });
    return {
      listTags: async () => {
        if (repo !== REPO) throw new Error(`GET ${repo} responded 503`);
        return [
          { name: "1.0.0", sha: PIN },
          { name: "1.1.0", sha: NEWER },
        ];
      },
      readCommit: async (_repo: string, sha: string) => dated(sha),
      readRepo: async () => ({ defaultBranch: "main" }),
      headCommit: async () => NEWER,
    };
  };

  const run = (
    args: string[],
    io: ReturnType<typeof captureStreams>["io"],
    archives: DownloadExtensionArchive = download,
  ) =>
    dispatch(["library", "update", ...args], io, {
      cliVersion: "0.1.5",
      resolveInternals: {
        libraryDataDir: null,
        download: archives,
        forge,
        cacheDir: path.join(base, "cache"),
      },
    });

  const reviewedPath = (folder: string): string => path.join(dataDir, folder, "reviewed.json");
  const reportedDir = (): string => dataDir.split(path.sep).join("/");

  const writeLibrary = (folder: string): void => {
    mkdirSync(path.join(dataDir, folder), { recursive: true });
    writeFileSync(
      path.join(dataDir, folder, "library.json"),
      JSON.stringify({ repo: `https://${folder}` }),
    );
    writeFileSync(reviewedPath(folder), JSON.stringify({ ref: "1.0.0" }));
  };

  beforeEach(async () => {
    base = mkdtempSync(path.join(os.tmpdir(), "dispatch-library-update-"));
    dataDir = path.join(base, "data", "0.1.0");
    writeLibrary("github.com/owner/first");
    const reviewed = await dispatch(
      ["library", "review", "github.com/owner/first", "--data", path.join(base, "data")],
      captureStreams().io,
      {
        cliVersion: "0.1.5",
        resolveInternals: { libraryDataDir: null, download, cacheDir: path.join(base, "cache") },
      },
    );
    expect(reviewed).toBe(0);
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  const dataFlag = (): string => path.join(base, "data");

  test("--json reports a moved library under updated and exits 0", async () => {
    const { io, out } = captureStreams();

    const code = await run(["--data", dataFlag(), "--json"], io);

    expect(code).toBe(0);
    expect(JSON.parse(out())).toEqual({
      command: "library",
      ok: true,
      subcommand: "update",
      dataFolder: reportedDir(),
      written: [`${reportedDir()}/github.com/owner/first/reviewed.json`],
      updated: [
        {
          library: "github.com/owner/first",
          status: "regenerated",
          recorded: [],
          differs: [NEWER],
          written: ["reviewed.json"],
          ref: "1.1.0",
          change: "changed",
          members: { added: [], removed: [], changed: ["first/first.lua#go"] },
        },
      ],
      failed: [],
    });
    expect(JSON.parse(readFileSync(reviewedPath("github.com/owner/first"), "utf8")).ref).toBe(
      "1.1.0",
    );
  });

  test("--json names the file it changed by an absolute forward-slash path", async () => {
    const { io, out } = captureStreams();

    const code = await run(["--data", dataFlag(), "--json"], io, async (url) => {
      if (url === `${REPO}/archive/${NEWER}.zip`) return { status: "ok", bytes: PINNED_ARCHIVE };
      throw new Error("HTTP 404");
    });

    expect(code).toBe(0);
    const { written } = JSON.parse(out()) as { written: string[] };
    expect(written).toHaveLength(1);
    const [changed = ""] = written;
    expect(path.isAbsolute(changed)).toBe(true);
    expect(changed).not.toContain("\\");
    expect(existsSync(changed)).toBe(true);
    expect(path.resolve(changed)).toBe(path.resolve(reviewedPath("github.com/owner/first")));
  });

  test("the plain report names each commit and the counts", async () => {
    const { io, out, err } = captureStreams();

    const code = await run(["github.com/owner/first", "--data", dataFlag()], io);

    expect(err()).toBe("");
    expect(code).toBe(0);
    expect(out()).toBe(
      [
        `github.com/owner/first: differs at ${NEWER}`,
        "github.com/owner/first: moved to 1.1.0 (changed)",
        `defold-typescript library update: ${reportedDir()}: 1 checked, 0 failed`,
        "",
      ].join("\n"),
    );
  });

  test("a failing library exits 1, names it on stderr and still updates the others", async () => {
    writeLibrary("github.com/owner/second");
    const { io, out, err } = captureStreams();

    const code = await run(["--data", dataFlag()], io);

    expect(code).toBe(1);
    expect(err()).toContain("library update: error: ");
    expect(err()).toContain(
      "github.com/owner/second: GET https://github.com/owner/second responded 503",
    );
    expect(out()).toContain(`github.com/owner/first: differs at ${NEWER}`);
  });

  test("--json on a failure exits 1 with both lists", async () => {
    writeLibrary("github.com/owner/second");
    const { io, out } = captureStreams();

    const code = await run(["--data", dataFlag(), "--json"], io);

    expect(code).toBe(1);
    expect(JSON.parse(out())).toMatchObject({
      ok: false,
      error: `library update: 1 failed in ${reportedDir()}`,
      subcommand: "update",
      updated: [{ library: "github.com/owner/first", status: "regenerated" }],
      failed: [{ library: "github.com/owner/second" }],
    });
  });

  test("no --data exits 1 naming the update verb", async () => {
    const { io, err } = captureStreams();

    const code = await run([], io);

    expect(code).toBe(1);
    expect(err()).toContain("library update: error: --data needs a directory");
  });
});

describe("library data from the data repo", () => {
  const DEP_URL = "https://github.com/owner/mylib/archive/main.zip";
  const COMMIT = "1111111111111111111111111111111111111111";
  const DECLARATION = 'declare module "mylib.core" {\n  export const version: "archive";\n}\n';
  const DEPENDENCY = writeZipArchive(
    [
      { name: "mylib-main/mylib/core.lua", text: "return {}\n" },
      { name: "mylib-main/asset/foo.png", text: "png" },
    ],
    { comment: "3333333333333333333333333333333333333333" },
  );

  // A real data folder under `data/`, packed the way GitHub packs the data repo.
  function dataArchive(commit = COMMIT, declaration = DECLARATION): Uint8Array {
    const folder = writeAuthoredLibraryData({ "mylib.core": declaration });
    return writeZipArchive(
      readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
          const file = path.join(entry.parentPath, entry.name);
          const rel = path.relative(folder, file).split(path.sep).join("/");
          return {
            name: `library-data-${commit}/data/0.0.1/${rel}`,
            text: readFileSync(file, "utf8"),
          };
        }),
      { comment: commit },
    );
  }

  function seams(): {
    resolveInternals: { cacheDir: string; download: DownloadExtensionArchive };
    requests: string[];
    serve: (bytes: Uint8Array) => void;
  } {
    const requests: string[] = [];
    let archive = dataArchive();
    return {
      requests,
      serve: (bytes) => {
        archive = bytes;
      },
      resolveInternals: {
        cacheDir: mkdtempSync(path.join(os.tmpdir(), "defold-typescript-data-cache-")),
        download: async (url) => {
          requests.push(url);
          return { status: "ok", bytes: url === DEP_URL ? DEPENDENCY : archive };
        },
      },
    };
  }

  function writeDependentProject(): void {
    writeFileSync(path.join(cwd, "game.project"), `[project]\ndependencies#0 = ${DEP_URL}\n`);
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      `${JSON.stringify({ compilerOptions: { types: ["@defold-typescript/types"] } }, null, 2)}\n`,
    );
  }

  const surface = () =>
    path.join(cwd, ".defold-types", librariesDirName(readCliVersion()), "mylib.core.d.ts");
  const recordedCommit = () => {
    const read = readProjectLock(cwd);
    return read.status === "ok"
      ? read.lock.libraryData?.libraries["github.com/owner/mylib"]
      : undefined;
  };
  // This fixture's data records no reviews, which `resolve` says on every run.
  const unrecordedLine = () =>
    `defold-typescript resolve: ${libraryStatusMessages([{ url: DEP_URL, status: { status: "unrecorded" } }]).notices[0]}`;

  test("resolve prints a matched library from the data repo and records its commit", async () => {
    writeDependentProject();
    const { requests, resolveInternals } = seams();
    const { io, err } = captureStreams();

    const code = await dispatch(["resolve", cwd], io, { resolveInternals });

    expect(failureOutput(err())).toBe(unrecordedLine());
    expect(code).toBe(0);
    expect(requests).toContain(LIBRARY_DATA_MAIN_URL);
    expect(readFileSync(surface(), "utf8")).toBe(DECLARATION);
    expect(recordedCommit()).toBe(COMMIT);
  });

  test("resolve --frozen prints from the cached recorded commit with no data repo request", async () => {
    writeDependentProject();
    const { requests, resolveInternals } = seams();
    expect(await dispatch(["resolve", cwd], captureStreams().io, { resolveInternals })).toBe(0);
    rmSync(path.join(cwd, ".defold-types"), { recursive: true });
    requests.length = 0;
    const { io, err } = captureStreams();

    const code = await dispatch(["resolve", cwd, "--frozen"], io, { resolveInternals });

    expect(failureOutput(err())).toBe(unrecordedLine());
    expect(code).toBe(0);
    expect(requests).toEqual([DEP_URL]);
    expect(readFileSync(surface(), "utf8")).toBe(DECLARATION);
  });

  test("resolve --library-data makes no request for the data repo and records nothing", async () => {
    writeDependentProject();
    const { requests, resolveInternals } = seams();
    const dataBase = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-data-base-"));
    renameSync(
      writeAuthoredLibraryData({ "mylib.core": DECLARATION }),
      path.join(dataBase, "0.0.1"),
    );
    const { io } = captureStreams();

    const code = await dispatch(["resolve", cwd, "--library-data", dataBase], io, {
      resolveInternals,
    });

    expect(code).toBe(0);
    expect(requests).not.toContain(LIBRARY_DATA_MAIN_URL);
    expect(readFileSync(surface(), "utf8")).toBe(DECLARATION);
    expect(recordedCommit()).toBeUndefined();
  });

  test("watch requests the data repo once per game.project change and never while idle", async () => {
    writeFileSync(path.join(cwd, "main.script"), "");
    writeDependentProject();
    const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
    writeFileSync(path.join(sourceGeneratedDir, "label.d.ts"), "declare const __label: unknown;\n");
    const { requests, resolveInternals } = seams();
    let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
    const main: WatcherFactory = (_dir, onEvent): Watcher => {
      triggerMain = (kind, rel) => onEvent({ kind, path: rel });
      return { close() {} };
    };
    const component: WatcherFactory = (): Watcher => ({ close() {} });
    const { onWatchStart, ready } = watchHandle();

    const result = dispatch(["watch", cwd], captureStreams().io, {
      debounceMs: 5,
      watcherFactory: main,
      componentWatcherFactory: component,
      sourceGeneratedDir,
      detectEditorVersion: () => null,
      resolveInternals,
      onWatchStart,
    });
    const handle = await ready;
    await handle?.waitForIdle();
    const mainRequests = () => requests.filter((url) => url === LIBRARY_DATA_MAIN_URL);
    expect(mainRequests()).toEqual([]);

    triggerMain?.("change", "game.project");
    await handle?.waitForIdle();
    expect(mainRequests()).toEqual([LIBRARY_DATA_MAIN_URL]);
    expect(readFileSync(surface(), "utf8")).toBe(DECLARATION);

    await handle?.waitForIdle();
    expect(mainRequests()).toEqual([LIBRARY_DATA_MAIN_URL]);

    handle?.stop();
    expect(await result).toBe(0);
    rmSync(sourceGeneratedDir, { recursive: true, force: true });
  });

  describe("a recorded commit behind newer data", () => {
    const NEWER = "2222222222222222222222222222222222222222";
    const NEWER_DECLARATION =
      'declare module "mylib.core" {\n  export const version: "newer";\n}\n';

    async function recordedBehindNewer() {
      writeDependentProject();
      const { requests, resolveInternals, serve } = seams();
      expect(await dispatch(["resolve", cwd], captureStreams().io, { resolveInternals })).toBe(0);
      serve(dataArchive(NEWER, NEWER_DECLARATION));
      requests.length = 0;
      return { requests, resolveInternals };
    }

    test("resolve holds it and prints a notice with no severity word", async () => {
      const { resolveInternals } = await recordedBehindNewer();
      const { io, out, err } = captureStreams();

      const code = await dispatch(["resolve", cwd], io, { resolveInternals });

      expect(code).toBe(0);
      expect(recordedCommit()).toBe(COMMIT);
      expect(readFileSync(surface(), "utf8")).toBe(DECLARATION);
      expect(err()).toContain(
        "defold-typescript resolve: newer library data changes github.com/owner/mylib;",
      );
      expect(err()).toContain("resolve --update");
      expect(err()).not.toContain("warning: newer library data");
      expect(out()).not.toContain("resolve --update");
    });

    test("--json lists the notice and keeps stdout one JSON object", async () => {
      const { resolveInternals } = await recordedBehindNewer();
      const { io, out, err } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--json"], io, { resolveInternals });

      expect(code).toBe(0);
      const parsed = JSON.parse(out()) as { notices: string[] };
      expect(parsed.notices).toHaveLength(2);
      expect(parsed.notices[0]).toContain("resolve --update");
      expect(err()).not.toContain("resolve --update");
    });

    test("resolve --update moves it and prints the newer declaration", async () => {
      const { resolveInternals } = await recordedBehindNewer();
      const { io, err } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--update"], io, { resolveInternals });

      expect(code).toBe(0);
      expect(recordedCommit()).toBe(NEWER);
      expect(readFileSync(surface(), "utf8")).toBe(NEWER_DECLARATION);
      expect(err()).not.toContain("resolve --update");
    });

    test.each(["--update", "--update=owner/mylib"])(
      "watch holds it and prints the notice, with %s accepted and ignored",
      async (flag) => {
        writeFileSync(path.join(cwd, "main.script"), "");
        const { resolveInternals } = await recordedBehindNewer();
        const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
        writeFileSync(
          path.join(sourceGeneratedDir, "label.d.ts"),
          "declare const __label: unknown;\n",
        );
        let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
        const main: WatcherFactory = (_dir, onEvent): Watcher => {
          triggerMain = (kind, rel) => onEvent({ kind, path: rel });
          return { close() {} };
        };
        const component: WatcherFactory = (): Watcher => ({ close() {} });
        const { onWatchStart, ready } = watchHandle();
        const { io, err } = captureStreams();

        const result = dispatch(["watch", flag, cwd], io, {
          debounceMs: 5,
          watcherFactory: main,
          componentWatcherFactory: component,
          sourceGeneratedDir,
          detectEditorVersion: () => null,
          resolveInternals,
          onWatchStart,
        });
        const handle = await ready;
        await handle?.waitForIdle();
        triggerMain?.("change", "game.project");
        await handle?.waitForIdle();
        handle?.stop();

        expect(await result).toBe(0);
        expect(recordedCommit()).toBe(COMMIT);
        expect(err()).toContain(
          "defold-typescript resolve: newer library data changes github.com/owner/mylib;",
        );
        expect(err()).not.toContain("warning: newer library data");
        rmSync(sourceGeneratedDir, { recursive: true, force: true });
      },
    );
  });

  test.each<[string, string, string[]]>([
    ["--update", "--frozen", ["--frozen"]],
    ["--update", "--library-data", ["--library-data", "."]],
    ["--update=owner/mylib", "--frozen", ["--frozen"]],
    ["--update=owner/mylib", "--library-data", ["--library-data", "."]],
  ])("resolve %s with %s fails and names both flags", async (update, flag, args) => {
    writeDependentProject();
    const { requests, resolveInternals } = seams();
    const { io, err } = captureStreams();

    const code = await dispatch(["resolve", cwd, update, ...args], io, { resolveInternals });

    expect(code).toBe(1);
    expect(err()).toContain("--update");
    expect(err()).toContain(flag);
    expect(requests).toEqual([]);
  });

  describe("a dependency on a branch", () => {
    const WARNING = `defold-typescript resolve: warning: ${DEP_URL}`;

    test("resolve prints the warning and exits 0", async () => {
      writeDependentProject();
      const { resolveInternals } = seams();
      const { io, err } = captureStreams();

      const code = await dispatch(["resolve", cwd], io, { resolveInternals });

      expect(code).toBe(0);
      expect(err()).toContain(WARNING);
      expect(err()).toContain("resolve --pin-urls");
    });

    test("resolve --frozen prints the warning and exits 0", async () => {
      writeDependentProject();
      const { resolveInternals } = seams();
      await dispatch(["resolve", cwd], captureStreams().io, { resolveInternals });
      const { io, err } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--frozen"], io, { resolveInternals });

      expect(code).toBe(0);
      expect(err()).toContain(WARNING);
    });

    test("resolve --json keeps the warning on stderr and reports the ref", async () => {
      writeDependentProject();
      const { resolveInternals } = seams();
      const { io, out, err } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--json"], io, { resolveInternals });

      expect(code).toBe(0);
      expect(err()).toContain(WARNING);
      const parsed = JSON.parse(out()) as { extensions: { url: string; ref: string }[] };
      expect(parsed.extensions.map(({ url, ref }) => [url, ref])).toEqual([[DEP_URL, "branch"]]);
    });

    test("watch prints the warning when game.project changes", async () => {
      writeFileSync(path.join(cwd, "main.script"), "");
      writeDependentProject();
      const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
      writeFileSync(
        path.join(sourceGeneratedDir, "label.d.ts"),
        "declare const __label: unknown;\n",
      );
      const { resolveInternals } = seams();
      let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
      const main: WatcherFactory = (_dir, onEvent): Watcher => {
        triggerMain = (kind, rel) => onEvent({ kind, path: rel });
        return { close() {} };
      };
      const component: WatcherFactory = (): Watcher => ({ close() {} });
      const { onWatchStart, ready } = watchHandle();
      const { io, err } = captureStreams();

      const result = dispatch(["watch", cwd], io, {
        debounceMs: 5,
        watcherFactory: main,
        componentWatcherFactory: component,
        sourceGeneratedDir,
        detectEditorVersion: () => null,
        resolveInternals,
        onWatchStart,
      });
      const handle = await ready;
      await handle?.waitForIdle();

      triggerMain?.("change", "game.project");
      await handle?.waitForIdle();

      expect(err()).toContain(WARNING);
      handle?.stop();
      expect(await result).toBe(0);
      rmSync(sourceGeneratedDir, { recursive: true, force: true });
    });
  });

  describe("--pin-urls", () => {
    const gameProject = () => readFileSync(path.join(cwd, "game.project"), "utf8");
    const PINNED_URL = DEP_URL.replace(
      /[^/]+\.zip$/,
      "3333333333333333333333333333333333333333.zip",
    );

    test("resolve rewrites game.project and reports the move", async () => {
      writeDependentProject();
      const { resolveInternals } = seams();
      const { io, err } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--pin-urls"], io, { resolveInternals });

      expect(code).toBe(0);
      expect(gameProject()).toBe(`[project]\ndependencies#0 = ${PINNED_URL}\n`);
      expect(err()).toContain(PINNED_URL);
      const read = readProjectLock(cwd);
      expect(read.status === "ok" ? read.lock.extensions[PINNED_URL]?.follows : "").toBe(DEP_URL);
    });

    test("resolve --json carries the move in its notices", async () => {
      writeDependentProject();
      const { resolveInternals } = seams();
      const { io, out } = captureStreams();

      await dispatch(["resolve", cwd, "--pin-urls", "--json"], io, { resolveInternals });

      const parsed = JSON.parse(out());
      expect(parsed.extensions[0].url).toBe(PINNED_URL);
      expect(parsed.notices.join("\n")).toContain(PINNED_URL);
    });

    test("with --frozen it fails naming both flags, writing and requesting nothing", async () => {
      writeDependentProject();
      const { requests, resolveInternals } = seams();
      const { io, err } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--pin-urls", "--frozen"], io, {
        resolveInternals,
      });

      expect(code).toBe(1);
      expect(err()).toContain("--pin-urls");
      expect(err()).toContain("--frozen");
      expect(requests).toEqual([]);
      expect(gameProject()).toBe(`[project]\ndependencies#0 = ${DEP_URL}\n`);
    });

    test("off resolve it is accepted and does nothing", async () => {
      writeDependentProject();
      const { io, err } = captureStreams();

      // Ahead of the path, so the flag read as a positional would name the project.
      const code = await dispatch(["scene-types", "--pin-urls", cwd], io);

      expect(failureOutput(err())).toBe("");
      expect(code).toBe(0);
      expect(gameProject()).toBe(`[project]\ndependencies#0 = ${DEP_URL}\n`);
    });

    test("watch never rewrites, with the flag or without it", async () => {
      writeFileSync(path.join(cwd, "main.script"), "");
      writeDependentProject();
      const sourceGeneratedDir = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-src-"));
      writeFileSync(
        path.join(sourceGeneratedDir, "label.d.ts"),
        "declare const __label: unknown;\n",
      );
      const { resolveInternals } = seams();
      let triggerMain: ((kind: "change" | "rename", rel: string) => void) | undefined;
      const main: WatcherFactory = (_dir, onEvent): Watcher => {
        triggerMain = (kind, rel) => onEvent({ kind, path: rel });
        return { close() {} };
      };
      const component: WatcherFactory = (): Watcher => ({ close() {} });
      const { onWatchStart, ready } = watchHandle();

      const result = dispatch(["watch", cwd, "--pin-urls"], captureStreams().io, {
        debounceMs: 5,
        watcherFactory: main,
        componentWatcherFactory: component,
        sourceGeneratedDir,
        detectEditorVersion: () => null,
        resolveInternals,
        onWatchStart,
      });
      const handle = await ready;
      await handle?.waitForIdle();
      triggerMain?.("change", "game.project");
      await handle?.waitForIdle();

      expect(gameProject()).toBe(`[project]\ndependencies#0 = ${DEP_URL}\n`);

      handle?.stop();
      expect(await result).toBe(0);
      rmSync(sourceGeneratedDir, { recursive: true, force: true });
    });
  });

  test("resolve --update=<name> takes the name, not a project path", async () => {
    writeDependentProject();
    const { resolveInternals, serve } = seams();
    expect(await dispatch(["resolve", cwd], captureStreams().io, { resolveInternals })).toBe(0);
    const NEWER = "2222222222222222222222222222222222222222";
    serve(dataArchive(NEWER, 'declare module "mylib.core" {\n  export const v: "newer";\n}\n'));

    const code = await dispatch(["resolve", cwd, "--update=owner/mylib"], captureStreams().io, {
      resolveInternals,
    });

    expect(code).toBe(0);
    expect(recordedCommit()).toBe(NEWER);
  });

  test.each<[string, string[]]>([
    ["text", []],
    ["json", ["--json"]],
  ])(
    "resolve --update=<unknown> exits 1 naming the declared names, requesting and writing nothing: %s",
    async (_label, extra) => {
      writeDependentProject();
      const { requests, resolveInternals } = seams();
      const { io, out, err } = captureStreams();

      const code = await dispatch(["resolve", cwd, "--update=nope", ...extra], io, {
        resolveInternals,
      });

      expect(code).toBe(1);
      expect(`${out()}${err()}`).toContain("nope");
      expect(`${out()}${err()}`).toContain("github.com/owner/mylib");
      expect(requests).toEqual([]);
      expect(existsSync(path.join(cwd, PROJECT_LOCK_FILE))).toBe(false);
      expect(existsSync(path.join(cwd, ".defold-types"))).toBe(false);
    },
  );

  test("export-types reads the data repo through the same seam", async () => {
    const { requests, resolveInternals } = seams();
    const { io, err } = captureStreams();

    const code = await dispatch(["export-types", "https://github.com/owner/mylib", cwd], io, {
      resolveInternals,
    });

    expect(failureOutput(err())).toBe("");
    expect(code).toBe(0);
    expect(requests).toEqual([LIBRARY_DATA_MAIN_URL]);
    expect(readFileSync(path.join(cwd, "types", "mylib.core.d.ts"), "utf8")).toBe(DECLARATION);
  });
});

describe("dispatch resolve library status", () => {
  const REPO = "https://github.com/owner/statuslib";
  const COMMIT_A = "a".repeat(40);
  const COMMIT_B = "b".repeat(40);
  const URL = `${REPO}/archive/${COMMIT_B}.zip`;
  const moduleWith = (...names: readonly string[]) =>
    [
      "local M = {}",
      ...names.map((name) => `function M.${name}() return 1 end`),
      "return M",
      "",
    ].join("\n");
  const archiveOf = (commit: string, source: string) =>
    writeZipArchive([{ name: "statuslib-1/statuslib/core.lua", text: source }], {
      comment: commit,
    });
  const tempDir = () => mkdtempSync(path.join(os.tmpdir(), "defold-typescript-status-"));

  // A fork reviewed at COMMIT_A only, so the archive COMMIT_B serves is unsupported.
  async function unsupportedSetup() {
    const reviewedPath = path.join(tempDir(), "reviewed.zip");
    writeFileSync(reviewedPath, archiveOf(COMMIT_A, moduleWith("start")));
    const { reviews } = recordReview(
      [],
      archiveFingerprint(await defaultReadZip(reviewedPath)),
      COMMIT_A,
    );
    const libraryDataDir = writeAuthoredLibraryData({
      "statuslib.core": 'declare module "statuslib.core" {}\n',
    });
    writeReviewedJson(libraryDataDir, "github.com/owner/statuslib", { ref: "1.0.0", reviews });
    const project = tempDir();
    writeFileSync(path.join(project, "game.project"), `[project]\ndependencies#0 = ${URL}\n`);
    return {
      project,
      internals: {
        resolveInternals: {
          libraryDataDir,
          cacheDir: tempDir(),
          download: async () => ({
            status: "ok" as const,
            bytes: archiveOf(COMMIT_B, moduleWith("start", "added")),
          }),
        },
      },
    };
  }

  test("text mode says warning for an unsupported library and exits 0", async () => {
    const { project, internals } = await unsupportedSetup();
    const { io, err } = captureStreams();

    const code = await dispatch(["resolve", project], io, internals);

    expect(code).toBe(0);
    const line = err()
      .split("\n")
      .find((text) => text.includes(URL) && text.includes("statuslib/core.lua#added"));
    expect(line).toContain("warning");
    expect(line).toContain(COMMIT_A);
  });

  test("--json keeps stdout one object carrying the status", async () => {
    const { project, internals } = await unsupportedSetup();
    const { io, out } = captureStreams();

    const code = await dispatch(["resolve", project, "--json"], io, internals);

    expect(code).toBe(0);
    expect(JSON.parse(out()).extensions[0].libraryStatus).toEqual({
      status: "unsupported",
      closest: COMMIT_A,
      members: ["statuslib/core.lua#added"],
    });
  });

  test("--frozen with an unsupported library exits 0", async () => {
    const { project, internals } = await unsupportedSetup();
    const first = captureStreams();
    expect(await dispatch(["resolve", project], first.io, internals)).toBe(0);
    const { io, out } = captureStreams();

    const code = await dispatch(["resolve", project, "--frozen", "--json"], io, internals);

    expect(code).toBe(0);
    expect(JSON.parse(out()).extensions[0].libraryStatus.status).toBe("unsupported");
  });

  test("--library-data reads a newer sibling of the folder this CLI selects", async () => {
    const { project, internals } = await unsupportedSetup();
    const root = tempDir();
    const folder = path.join(root, "0.55.0");
    cpSync(internals.resolveInternals.libraryDataDir, folder, { recursive: true });
    const archivePath = path.join(tempDir(), "served.zip");
    writeFileSync(archivePath, archiveOf(COMMIT_B, moduleWith("start", "added")));
    const newer = path.join(root, "0.60.0", "github.com/owner/statuslib");
    mkdirSync(newer, { recursive: true });
    writeFileSync(
      path.join(newer, "reviewed.json"),
      JSON.stringify({
        ref: "1.0.0",
        reviews: recordReview([], archiveFingerprint(await defaultReadZip(archivePath)), COMMIT_B)
          .reviews,
      }),
    );
    const { io, out } = captureStreams();

    const code = await dispatch(["resolve", project, "--json", "--library-data", root], io, {
      cliVersion: "0.55.0",
      resolveInternals: {
        cacheDir: internals.resolveInternals.cacheDir,
        download: internals.resolveInternals.download,
      },
    });

    expect(code).toBe(0);
    expect(JSON.parse(out()).extensions[0].libraryStatus).toEqual({
      status: "newer-cli",
      folder: "0.60.0",
    });
  });
});
