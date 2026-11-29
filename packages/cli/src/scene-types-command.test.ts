import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Writable } from "node:stream";
import * as ts from "typescript";
import { ContainedPathError } from "./contained-fs";
import { CURRENT_STABLE_DEFOLD_VERSION } from "./defold-version";
import { dispatch } from "./dispatch";
import { runInit } from "./init";
import { MATERIALIZED_ROOT } from "./materialize";
import {
  createIncompleteReporter,
  runSceneTypes,
  SCENE_ADDRESSES_DECLARATION,
  sceneIndexForBuild,
  sceneObjectsForBuild,
  scriptModulesOf,
  scriptWorldsForBuild,
} from "./scene-types-command";
import { canLinkFiles, linkDir, linkFile } from "./symlink.test-support";
import {
  scaffoldUnresolvedDependency,
  scaffoldUnresolvedDependencyManifest,
  UNRESOLVED_DEPENDENCY_URL,
} from "./unresolved-dependency-fixture";

// The value production reports, not a re-derivation of it: `path.join` here
// would yield a backslash on Windows and disagree with the POSIX path the
// command actually emits.
const DECLARATION_REL = SCENE_ADDRESSES_DECLARATION;

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-scene-types-"));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

function write(rel: string, contents: string): void {
  const target = path.join(cwd, rel);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

function captureStreams(): {
  io: { stdout: NodeJS.WritableStream; stderr: NodeJS.WritableStream };
  out: () => string;
  err: () => string;
} {
  const chunks: Buffer[] = [];
  const errChunks: Buffer[] = [];
  const sink = (collect: Buffer[]): NodeJS.WritableStream =>
    new Writable({
      write(chunk, _enc, cb) {
        collect.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        cb();
      },
    });
  return {
    io: { stdout: sink(chunks), stderr: sink(errChunks) },
    out: () => Buffer.concat(chunks).toString("utf8"),
    err: () => Buffer.concat(errChunks).toString("utf8"),
  };
}

async function run(
  ...args: string[]
): Promise<{ code: number; out: string; err: string; json: () => unknown }> {
  const { io, out, err } = captureStreams();
  const code = await dispatch([...args, cwd], io);
  return { code, out: out(), err: err(), json: () => JSON.parse(out().trim()) };
}

function scaffoldProject(): void {
  // A real `game.project` names the *compiled* boot collection, which is what
  // decides whose paths are offered bare.
  write(
    "game.project",
    "[project]\ntitle = demo\n\n[bootstrap]\nmain_collection = /game/game.collectionc\n",
  );
  write(
    "game/game.collection",
    'collection_instances {\n  id: "player"\n  collection: "/game/player.collection"\n}\n',
  );
  write(
    "game/player.collection",
    'instances {\n  id: "player"\n  prototype: "/game/player.go"\n}\n',
  );
  write(
    "game/player.go",
    'components {\n  id: "controller"\n  component: "/game/player.script"\n}\n',
  );
}

// The generated declaration compiled beside the interfaces it augments, plus a
// probe that names an id. `keyof` is the assertion: the aliases end in
// `(string & {})`, so assignability to them proves nothing.
function probeDiagnostics(probe: string): readonly ts.Diagnostic[] {
  const files: Record<string, string> = {
    "scene-addresses.d.ts": readFileSync(
      path.join(import.meta.dir, "../../types/src/scene-addresses.d.ts"),
      "utf8",
    ),
    "generated.d.ts": readFileSync(path.join(cwd, DECLARATION_REL), "utf8"),
    "probe.ts": probe,
  };
  const host: ts.CompilerHost = {
    fileExists: (fileName) => files[fileName] !== undefined,
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => "",
    getDefaultLibFileName: () => "lib.d.ts",
    getNewLine: () => "\n",
    getSourceFile: (fileName) => {
      const content = files[fileName];
      return content === undefined
        ? undefined
        : ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, false);
    },
    readFile: (fileName) => files[fileName],
    useCaseSensitiveFileNames: () => true,
    writeFile() {},
  };
  const program = ts.createProgram(Object.keys(files), { noLib: true, strict: true }, host);
  return [...program.getSemanticDiagnostics(), ...program.getSyntacticDiagnostics()];
}

// What this suite proves: the declaration's content (through the checker), that
// an unchanged re-run leaves the file's mtime alone, that a scene edit rewrites
// it, the `--json` envelope, the empty-project case, and that `build/` output is
// not read back as project scenes.
//
// Atomic replacement is not among them. Every assertion below reads the
// destination after the verb returns, so swapping `writeIfChanged`'s staged
// write + `renameSync` for a direct `writeFileSync(target, contents)` leaves all
// of it green. That the write lands through a temp file is checked by reading
// the writer, not by this suite.
describe("scene-types verb", () => {
  // The declaration path is reported verbatim in `--json` and on stdout, so it
  // has to be the same string on every OS. `path.join` would make it
  // `.defold-types\scene-addresses.d.ts` on Windows.
  test("reports the declaration path POSIX-style on every platform", () => {
    expect(SCENE_ADDRESSES_DECLARATION).not.toContain("\\");
    expect(SCENE_ADDRESSES_DECLARATION.split("/")).toEqual([
      MATERIALIZED_ROOT,
      "scene-addresses.d.ts",
    ]);
  });

  test("writes the declaration where the project's types live, and the ids reach keyof", async () => {
    scaffoldProject();

    const { code } = await run("scene-types");

    expect(code).toBe(0);
    expect(existsSync(path.join(cwd, DECLARATION_REL))).toBe(true);
    expect(
      probeDiagnostics(
        'const object: keyof SceneGameObjectAddresses = "/player/player";\n' +
          'const component: keyof SceneComponentAddresses = "#controller";\n' +
          "export { object, component };\n",
      ).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")),
    ).toEqual([]);
  });

  test("the Box2D backend the app manifest links reaches Box2dBackend", async () => {
    scaffoldProject();
    write(
      "game.project",
      `${readFileSync(path.join(cwd, "game.project"), "utf8")}\n[native_extension]\napp_manifest = /box2d-v3.appmanifest\n`,
    );
    write(
      "box2d-v3.appmanifest",
      readFileSync(
        path.join(import.meta.dir, "../../api-probe/project/box2d-v3.appmanifest"),
        "utf8",
      ),
    );

    const { code } = await run("scene-types");

    expect(code).toBe(0);
    expect(
      probeDiagnostics('const backend: Box2dBackend = "v3";\nexport { backend };\n').map((d) =>
        ts.flattenDiagnosticMessageText(d.messageText, " "),
      ),
    ).toEqual([]);
  });

  test("an app manifest game.project names but the project lacks fails the command", async () => {
    scaffoldProject();
    write(
      "game.project",
      `${readFileSync(path.join(cwd, "game.project"), "utf8")}\n[native_extension]\napp_manifest = /missing.appmanifest\n`,
    );

    const { code, err } = await run("scene-types");

    expect(code).toBe(1);
    expect(err).toContain("/missing.appmanifest");
  });

  test("a re-run over unchanged scenes leaves the file untouched", async () => {
    scaffoldProject();
    await run("scene-types");
    const first = statSync(path.join(cwd, DECLARATION_REL)).mtimeMs;

    await run("scene-types");

    expect(statSync(path.join(cwd, DECLARATION_REL)).mtimeMs).toBe(first);
  });

  test("editing a scene rewrites the declaration", async () => {
    scaffoldProject();
    await run("scene-types");
    write(
      "game/player.collection",
      'instances {\n  id: "hero"\n  prototype: "/game/player.go"\n}\n',
    );

    const { json } = await run("scene-types", "--json");

    expect(json()).toMatchObject({ ok: true, written: [DECLARATION_REL] });
    expect(readFileSync(path.join(cwd, DECLARATION_REL), "utf8")).toContain('"/player/hero"');
  });

  test("--json reports the declaration path and whether a write happened", async () => {
    scaffoldProject();

    const first = await run("scene-types", "--json");
    expect(first.json()).toMatchObject({
      command: "scene-types",
      ok: true,
      declaration: DECLARATION_REL,
      written: [DECLARATION_REL],
    });

    const second = await run("scene-types", "--json");
    expect(second.json()).toMatchObject({
      command: "scene-types",
      ok: true,
      declaration: DECLARATION_REL,
      written: [],
    });
  });

  test("a project with no scenes still succeeds, and both interfaces stay empty", async () => {
    const { code } = await run("scene-types");

    expect(code).toBe(0);
    expect(
      probeDiagnostics(
        "type AssertNever<T extends never> = T;\n" +
          "type Objects = AssertNever<keyof SceneGameObjectAddresses>;\n" +
          "type Components = AssertNever<keyof SceneComponentAddresses>;\n" +
          "export type { Objects, Components };\n",
      ).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")),
    ).toEqual([]);
  });

  test("a resolved dependency's scenes reach the declaration at their merged path", async () => {
    const url = "https://github.com/Insality/druid/archive/refs/tags/16.zip";
    scaffoldProject();
    write(
      "game.project",
      `[project]\ntitle = demo\ndependencies#0 = ${url}\n\n[bootstrap]\nmain_collection = /game/game.collectionc\n`,
    );
    write(
      "game/game.collection",
      'collection_instances {\n  id: "player"\n  collection: "/game/player.collection"\n}\n' +
        'collection_instances {\n  id: "ui"\n  collection: "/druid/druid.collection"\n}\n',
    );
    write(
      `${MATERIALIZED_ROOT}/dependencies/dependencies.json`,
      JSON.stringify({ dependencies: [{ key: "druid-16", url }] }),
    );
    write(
      `${MATERIALIZED_ROOT}/dependencies/druid-16/druid/druid.collection`,
      'instances {\n  id: "root"\n  prototype: "/druid/druid.go"\n}\n',
    );

    const { code, err } = await run("scene-types");

    expect(code).toBe(0);
    // A whole universe reports nothing: the warning has to fire on a real hole
    // rather than on every project that declares a dependency at all.
    expect(err).toBe("");
    expect(
      probeDiagnostics(
        'const object: keyof SceneGameObjectAddresses = "/ui/root";\nexport { object };\n',
      ).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")),
    ).toEqual([]);
  });

  test("an unresolved dependency is named on stderr, and the declaration is still written", async () => {
    scaffoldUnresolvedDependency(cwd);

    const { code, err } = await run("scene-types");

    expect(code).toBe(0);
    expect(err).toContain("defold-typescript scene-types:");
    expect(err).toContain(UNRESOLVED_DEPENDENCY_URL);
    // The project's own scenes still reach the declaration: a partial universe
    // is a warning, never a refusal to write.
    expect(readFileSync(path.join(cwd, DECLARATION_REL), "utf8")).toContain('"/player/player"');
  });

  test("--json carries the same reasons on the warnings channel", async () => {
    scaffoldUnresolvedDependency(cwd);

    const { code, json, err } = await run("scene-types", "--json");

    expect(code).toBe(0);
    expect(err).toBe("");
    const parsed = json() as { ok: boolean; warnings?: readonly string[] };
    expect(parsed.ok).toBe(true);
    expect(parsed.warnings?.some((warning) => warning.includes(UNRESOLVED_DEPENDENCY_URL))).toBe(
      true,
    );
  });

  test("build reports the holes beside its own warnings", async () => {
    scaffoldUnresolvedDependency(cwd);
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { strict: true }, include: ["src/**/*.ts"] }, null, 2),
    );
    write("src/main.ts", "export const a = 1;\n");

    const { code, err } = await run("build");

    expect(code).toBe(0);
    expect(err).toContain("defold-typescript build:");
    expect(err).toContain(UNRESOLVED_DEPENDENCY_URL);
  });

  test("the build output bob writes is not read back as project scenes", async () => {
    scaffoldProject();
    write(
      "build/default/game/_generated_0.go",
      'components {\n  id: "ghost"\n  component: "/x.script"\n}\n',
    );

    await run("scene-types");

    expect(readFileSync(path.join(cwd, DECLARATION_REL), "utf8")).not.toContain('"#ghost"');
  });

  test("a proxied collection's objects are offered under its socket, never bare", async () => {
    scaffoldProject();
    write(
      "game/loader.go",
      'embedded_components {\n  id: "loader"\n  type: "collectionproxy"\n' +
        '  data: "collection: \\"/levels/level1.collection\\"\\n"\n}\n',
    );
    write(
      "game/game.collection",
      'collection_instances {\n  id: "player"\n  collection: "/game/player.collection"\n}\n' +
        'instances {\n  id: "loader"\n  prototype: "/game/loader.go"\n}\n',
    );
    write(
      "levels/level1.collection",
      'name: "mylevel"\ninstances {\n  id: "enemy"\n  prototype: "/game/player.go"\n}\n',
    );

    const { code } = await run("scene-types");

    expect(code).toBe(0);
    const declaration = readFileSync(path.join(cwd, DECLARATION_REL), "utf8");
    expect(declaration).toContain('"mylevel:/enemy"');
    expect(declaration).not.toContain('"/enemy"');
    expect(
      probeDiagnostics(
        'const qualified: keyof SceneGameObjectAddresses = "mylevel:/enemy";\nexport { qualified };\n',
      ).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")),
    ).toEqual([]);
  });

  test("a standalone .collectionproxy is read as its own document", async () => {
    scaffoldProject();
    write(
      "game/loader.go",
      'components {\n  id: "loader"\n  component: "/levels/level1.collectionproxy"\n}\n',
    );
    write(
      "game/game.collection",
      'collection_instances {\n  id: "player"\n  collection: "/game/player.collection"\n}\n' +
        'instances {\n  id: "loader"\n  prototype: "/game/loader.go"\n}\n',
    );
    write("levels/level1.collectionproxy", 'collection: "/levels/level1.collection"\n');
    write(
      "levels/level1.collection",
      'name: "mylevel"\ninstances {\n  id: "enemy"\n  prototype: "/game/player.go"\n}\n',
    );

    await run("scene-types");

    expect(readFileSync(path.join(cwd, DECLARATION_REL), "utf8")).toContain('"mylevel:/enemy"');
  });

  test("a project with no game.project offers no bare address and names the hole", async () => {
    scaffoldProject();
    rmSync(path.join(cwd, "game.project"));

    const { err } = await run("scene-types");

    expect(readFileSync(path.join(cwd, DECLARATION_REL), "utf8")).not.toContain('"/player/player"');
    expect(err).toContain("game.project");
  });
});

describe("a fresh scaffold", () => {
  test("its starter collection reads completely", () => {
    runInit({ cwd });

    const result = runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION });

    expect(result.incomplete).toEqual([]);
    expect(readFileSync(path.join(cwd, DECLARATION_REL), "utf8")).toContain('"/main": true');
  });
});

describe("script-linked component addresses", () => {
  // The generated declaration compiled from disk, where it and the script it
  // names actually live, so the specifier is checked against the real layout.
  function diskProbeDiagnostics(probe: string): readonly ts.Diagnostic[] {
    write("probe.ts", probe);
    const options: ts.CompilerOptions = {
      noLib: true,
      strict: true,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    };
    const program = ts.createProgram(
      [
        path.join(import.meta.dir, "../../types/src/scene-addresses.d.ts"),
        path.join(cwd, DECLARATION_REL),
        path.join(cwd, "probe.ts"),
      ],
      options,
      ts.createCompilerHost(options),
    );
    return [...program.getSemanticDiagnostics(), ...program.getSyntacticDiagnostics()];
  }

  test("a script address resolves to its source through the build's outDir mapping", async () => {
    // The scene names `/out/wave.ts.script`; only mapping `src/wave.ts`
    // forward through `outDir` reaches it, and a reverse parse of the resource
    // would look for `out/wave.ts` and find nothing.
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { outDir: "out" }, include: ["src/**/*.ts"] }),
    );
    write("game.project", "[bootstrap]\nmain_collection = /main/main.collectionc\n");
    write("main/main.collection", 'instances {\n  id: "logic"\n  prototype: "/main/logic.go"\n}\n');
    write("main/logic.go", 'components {\n  id: "wave"\n  component: "/out/wave.ts.script"\n}\n');
    write(
      "src/wave.ts",
      "declare function defineScript<T>(handlers: T): T;\n" +
        'declare const handlers: { readonly __script: "wave" };\n' +
        "export default defineScript({ on_message: handlers });\n",
    );

    const { code } = await run("scene-types");

    expect(code).toBe(0);
    expect(
      diskProbeDiagnostics(
        'type Wave = SceneComponentAddresses["/logic#wave"];\n' +
          'const marker: Wave["on_message"]["__script"] = "wave";\nexport { marker };\n',
      ).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")),
    ).toEqual([]);
  });

  // The same layout under an `outDir` build rejects: the declaration would link
  // nothing, so the command fails instead of writing one.
  function writeRejectedOutDirProject(outDir: string, defignore: string | undefined): void {
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { outDir }, include: ["src/**/*.ts"] }),
    );
    if (defignore !== undefined) write(".defignore", defignore);
    write("game.project", "[bootstrap]\nmain_collection = /main/main.collectionc\n");
    write("main/main.collection", 'instances {\n  id: "logic"\n  prototype: "/main/logic.go"\n}\n');
    write(
      "main/logic.go",
      `components {\n  id: "wave"\n  component: "/${outDir}/wave.ts.script"\n}\n`,
    );
    write(
      "src/wave.ts",
      "declare function defineScript<T>(handlers: T): T;\n" +
        'declare const handlers: { readonly __script: "wave" };\n' +
        "export default defineScript({ on_message: handlers });\n",
    );
  }

  test.each([
    { outDir: "build", defignore: undefined },
    { outDir: "generated/lua", defignore: "/generated\n" },
  ])(
    "an outDir build rejects ($outDir) fails and writes no declaration",
    async ({ outDir, defignore }) => {
      writeRejectedOutDirProject(outDir, defignore);

      const { code, err } = await run("scene-types");

      expect(code).toBe(1);
      expect(err).toContain('"compilerOptions"."outDir"');
      expect(err).toContain(JSON.stringify(outDir));
      expect(existsSync(path.join(cwd, DECLARATION_REL))).toBe(false);
    },
  );

  test("--json reports a rejected outDir as the envelope's error", async () => {
    writeRejectedOutDirProject("build", undefined);

    const { code, json } = await run("scene-types", "--json");

    expect(code).toBe(1);
    expect((json() as { error?: string }).error).toContain('"compilerOptions"."outDir" is "build"');
    expect(existsSync(path.join(cwd, DECLARATION_REL))).toBe(false);
  });

  // A game object naming `/src/<name>.ts.script`, whose source is written as given.
  // An unlinked script address is the bare `"script"` kind, not a module.
  async function linkedAddressOf(name: string, source: string): Promise<readonly string[]> {
    write("tsconfig.json", JSON.stringify({ include: ["src/**/*.ts"] }));
    write("game.project", "[bootstrap]\nmain_collection = /main/main.collectionc\n");
    write("main/main.collection", 'instances {\n  id: "logic"\n  prototype: "/main/logic.go"\n}\n');
    write(
      "main/logic.go",
      `components {\n  id: "${name}"\n  component: "/src/${name}.ts.script"\n}\n`,
    );
    write(`src/${name}.ts`, source);

    const { code } = await run("scene-types");

    expect(code).toBe(0);
    return diskProbeDiagnostics(
      `const linked: SceneComponentAddresses["/logic#${name}"] = "script";\nexport { linked };\n`,
    ).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
  }

  test("a plain module named as a script leaves its address untyped", async () => {
    expect(
      await linkedAddressOf(
        "wave",
        'declare const handlers: { readonly __script: "wave" };\n' +
          "export default { on_message: handlers };\n",
      ),
    ).toEqual([]);
  });

  test("a gui script source named as a script leaves its address untyped", async () => {
    expect(
      await linkedAddressOf(
        "hud",
        "declare function defineGuiScript<T>(handlers: T): T;\n" +
          'declare const handlers: { readonly __script: "hud" };\n' +
          "export default defineGuiScript({ on_message: handlers });\n",
      ),
    ).toEqual([]);
  });

  test("each source maps only to the resource its detected kind builds", () => {
    write("tsconfig.json", JSON.stringify({ include: ["src/**/*.ts"] }));
    write("src/wave.ts", "export default defineScript({});\n");
    write("src/hud.ts", "export default defineGuiScript({});\n");
    write("src/util.ts", "export const util = 1;\n");
    write("src/post.ts", "export default defineRenderScript({});\n");
    write("src/tool.ts", "export default defineEditorScript({});\n");

    const modules = scriptModulesOf(cwd);

    expect([...modules.keys()].sort()).toEqual(["src/hud.ts.gui_script", "src/wave.ts.script"]);
    expect(modules.get("src/wave.ts.script")).toEndWith("/src/wave");
    expect(modules.get("src/hud.ts.gui_script")).toEndWith("/src/hud");
  });

  test("a project with no tsconfig.json writes a script address as its kind", async () => {
    scaffoldProject();

    const { code } = await run("scene-types");

    expect(code).toBe(0);
    expect(
      probeDiagnostics(
        'const controller: SceneComponentAddresses["/player/player#controller"] = "script";\n' +
          "export { controller };\n",
      ).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")),
    ).toEqual([]);
  });
});

describe("sceneIndexForBuild", () => {
  test("a scene-less project whose walk failed still yields an index", () => {
    scaffoldUnresolvedDependencyManifest(cwd);

    const index = sceneIndexForBuild(
      runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
    );

    expect(index).toBeDefined();
    expect(index?.incomplete.some((reason) => reason.includes(UNRESOLVED_DEPENDENCY_URL))).toBe(
      true,
    );
  });
});

describe("sceneObjectsForBuild", () => {
  test("a scene-less project whose walk failed still yields an object index", () => {
    scaffoldUnresolvedDependencyManifest(cwd);

    const result = runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION });

    // The same no-scenes-and-no-hole condition governs both, so the two cannot
    // disagree about whether there is anything to check.
    expect(sceneObjectsForBuild(result)).toBeDefined();
    expect(sceneIndexForBuild(result)).toBeDefined();
  });

  test("a project with no scenes and no hole offers neither index", () => {
    write("game.project", "[bootstrap]\nmain_collection = /main/main.collectionc\n");

    const result = runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION });

    expect(sceneObjectsForBuild(result)).toBeUndefined();
    expect(sceneIndexForBuild(result)).toBeUndefined();
  });

  test("the index is keyed the way `buildSceneObjectPathIndex` keys it", () => {
    write("game.project", "[bootstrap]\nmain_collection = /main/main.collectionc\n");
    write(
      "main/main.collection",
      'instances {\n  id: "home"\n  prototype: "/main/home.go"\n}\n' +
        'instances {\n  id: "loader"\n  prototype: "/main/loader.go"\n}\n' +
        'collection_instances {\n  id: "world"\n  collection: "/levels/inner.collection"\n}\n',
    );
    write("main/home.go", 'embedded_components {\n  id: "brain"\n  type: "script"\n}\n');
    write(
      "main/loader.go",
      'embedded_components {\n  id: "proxy"\n  type: "collectionproxy"\n' +
        '  data: "collection: \\"/levels/level1.collection\\"\\n"\n}\n',
    );
    write(
      "levels/level1.collection",
      'name: "mylevel"\ninstances {\n  id: "enemy"\n  prototype: "/levels/enemy.go"\n}\n',
    );
    write("levels/enemy.go", 'embedded_components {\n  id: "body"\n  type: "sprite"\n}\n');
    write(
      "levels/inner.collection",
      'instances {\n  id: "gadget"\n  prototype: "/levels/gadget.go"\n}\n',
    );
    write("levels/gadget.go", 'embedded_components {\n  id: "cog"\n  type: "sprite"\n}\n');

    const objects = sceneObjectsForBuild(
      runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
    );

    // A bootstrap object bare, a proxied object socket-qualified, an instanced
    // collection's object composed under the id that instanced it.
    expect(objects?.componentsOf.get("/home")).toEqual(["brain"]);
    expect(objects?.componentsOf.get("mylevel:/enemy")).toEqual(["body"]);
    expect(objects?.componentsOf.get("/world/gadget")).toEqual(["cog"]);
  });
});

describe("scriptWorldsForBuild", () => {
  // One bootstrap world opening a proxy world named `mylevel`: a script hosted
  // in each, plus a gui script the proxy world reaches only through the `.gui`
  // that names it.
  function scaffoldWorlds(outDir?: string): void {
    const prefix = outDir === undefined ? "src" : outDir;
    write(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: outDir === undefined ? {} : { outDir },
        include: ["src/**/*.ts"],
      }),
    );
    write("game.project", "[bootstrap]\nmain_collection = /main/main.collectionc\n");
    write(
      "main/main.collection",
      'instances {\n  id: "loader"\n  prototype: "/main/loader.go"\n}\n' +
        'instances {\n  id: "home"\n  prototype: "/main/home.go"\n}\n',
    );
    write(
      "main/loader.go",
      'embedded_components {\n  id: "loader"\n  type: "collectionproxy"\n' +
        '  data: "collection: \\"/levels/level1.collection\\"\\n"\n}\n',
    );
    write(
      "main/home.go",
      `components {\n  id: "brain"\n  component: "/${prefix}/home.ts.script"\n}\n`,
    );
    write(
      "levels/level1.collection",
      'name: "mylevel"\ninstances {\n  id: "enemy"\n  prototype: "/levels/enemy.go"\n}\n' +
        'instances {\n  id: "hud"\n  prototype: "/levels/hud.go"\n}\n',
    );
    write(
      "levels/enemy.go",
      `components {\n  id: "brain"\n  component: "/${prefix}/enemy.ts.script"\n}\n`,
    );
    write("levels/hud.go", 'components {\n  id: "face"\n  component: "/levels/hud.gui"\n}\n');
    write("levels/hud.gui", `script: "/${prefix}/hud.ts.gui_script"\nnodes {\n  id: "score"\n}\n`);
  }

  function worldsOf(rel: string, outDir?: string): readonly (string | undefined)[] | undefined {
    scaffoldWorlds(outDir);
    return scriptWorldsForBuild(
      runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
      cwd,
    )?.(rel);
  }

  test("a script hosted behind a proxy resolves to that world", () => {
    expect(worldsOf("src/enemy.ts")).toEqual(["mylevel"]);
    expect(worldsOf("src/home.ts")).toEqual([undefined]);
  });

  test("a gui script reaches its world through the .gui that names it", () => {
    expect(worldsOf("src/hud.ts")).toEqual(["mylevel"]);
  });

  test("a script hosted by nothing resolves to no world", () => {
    expect(worldsOf("src/unused.ts")).toEqual([]);
  });

  test("a file is resolved through the same forward mapping the plugin uses", () => {
    // The scenes name `/out/enemy.ts.script`; only mapping the source forward
    // through `outDir` reaches it, and a reverse guess off the output path would
    // look for `out/enemy.ts` and find nothing.
    expect(worldsOf("src/enemy.ts", "out")).toEqual(["mylevel"]);
    expect(worldsOf("src/hud.ts", "out")).toEqual(["mylevel"]);
  });

  test("a project whose scenes host no script at all has no resolver", () => {
    scaffoldProject();
    write("tsconfig.json", JSON.stringify({ include: ["src/**/*.ts"] }));
    rmSync(path.join(cwd, "game/player.go"));
    write("game/player.go", 'embedded_components {\n  id: "sprite"\n  type: "sprite"\n}\n');

    expect(
      scriptWorldsForBuild(
        runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
        cwd,
      ),
    ).toBeUndefined();
  });

  test("an absolute program path resolves exactly as its project-relative name", () => {
    scaffoldWorlds();
    const resolver = scriptWorldsForBuild(
      runSceneTypes({ cwd, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
      cwd,
    );

    expect(resolver?.(path.join(cwd, "src/enemy.ts"))).toEqual(["mylevel"]);
  });
});

// `watch` regenerates on every scene save, so a project that never resolves its
// dependencies would otherwise repeat the same reason on every keystroke.
describe("createIncompleteReporter", () => {
  test("reports a reason once and stays quiet while it persists", () => {
    const report = createIncompleteReporter();
    const reasons = ["druid.zip: is declared by game.project but was not materialized"];

    expect(report(reasons)).toEqual(reasons);
    expect(report(reasons)).toEqual([]);
  });

  test("a newly-appearing reason is reported beside the ones already seen", () => {
    const report = createIncompleteReporter();
    report(["first"]);

    expect(report(["first", "second"])).toEqual(["second"]);
  });

  test("a reason that goes away and comes back is reported again", () => {
    const report = createIncompleteReporter();
    report(["first"]);
    report([]);

    expect(report(["first"])).toEqual(["first"]);
  });
});

describe("runSceneTypes writes only inside the project", () => {
  let tmp: string;
  let proj: string;
  let outside: string;

  beforeEach(() => {
    tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "defold-typescript-contained-scene-")));
    proj = path.join(tmp, "proj");
    outside = path.join(tmp, "outside");
    mkdirSync(path.join(proj, MATERIALIZED_ROOT), { recursive: true });
    mkdirSync(outside, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  test.skipIf(!canLinkFiles)(
    "a link at the declaration path is refused and its target left as it was",
    () => {
      writeFileSync(path.join(outside, "x.d.ts"), "keep\n");
      linkFile("../../outside/x.d.ts", path.join(proj, DECLARATION_REL));

      expect(() =>
        runSceneTypes({ cwd: proj, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
      ).toThrow(ContainedPathError);
      expect(() =>
        runSceneTypes({ cwd: proj, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
      ).toThrow(DECLARATION_REL);
      expect(readFileSync(path.join(outside, "x.d.ts"), "utf8")).toBe("keep\n");
    },
  );

  test("a .defold-types folder link leading outside is refused and writes nothing there", () => {
    rmSync(path.join(proj, MATERIALIZED_ROOT), { recursive: true });
    linkDir(path.join("..", "outside"), path.join(proj, MATERIALIZED_ROOT));

    expect(() =>
      runSceneTypes({ cwd: proj, defoldVersion: CURRENT_STABLE_DEFOLD_VERSION }),
    ).toThrow(ContainedPathError);
    expect(readdirSync(outside)).toEqual([]);
  });
});
