import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse, stringify } from "yaml";
import { resolveBox2dBackend } from "./box2d-backend";
import { CURRENT_STABLE_DEFOLD_VERSION, DEFOLD_VERSIONS } from "./defold-version";

const PROBE_MANIFEST = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "api-probe",
  "project",
  "box2d-v3.appmanifest",
);

const FIXTURES = path.resolve(import.meta.dir, "..", "test", "fixtures", "app-manifest");
// The 1.14.1 editor's `templates/template.appmanifest`, and the same file after
// the editor's "2D: Box2D v3, 3D: off" physics choice is written to it.
const EDITOR_TEMPLATE = path.join(FIXTURES, "template-1.14.1.appmanifest");
const EDITOR_V3 = path.join(FIXTURES, "editor-1.14.1-box2d-v3.appmanifest");

const DESKTOP = ["arm64-osx", "x86_64-osx", "x86_64-linux", "arm64-linux", "x86_64-win32"];

const WEB = ["wasm-web", "wasm_pthread-web"];

interface Manifest {
  platforms: Record<string, { context: Record<string, unknown> }>;
}

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), "defold-typescript-box2d-backend-"));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

function write(rel: string, contents: string): void {
  const target = path.join(cwd, rel);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

function gameProject(manifest?: string): void {
  const nativeExtension =
    manifest === undefined ? "" : `\n[native_extension]\napp_manifest = ${manifest}\n`;
  write("game.project", `[project]\ntitle = probe\n${nativeExtension}`);
}

function editorV3(): Manifest {
  return parse(readFileSync(EDITOR_V3, "utf8")) as Manifest;
}

function changeLibs(
  manifest: Manifest,
  platform: string,
  change: (libs: readonly string[]) => string[],
): void {
  const context = manifest.platforms[platform]?.context;
  if (context === undefined) throw new Error(`the manifest has no ${platform} context`);
  context.libs = change(context.libs as string[]);
}

function renameLib(manifest: Manifest, platform: string, from: string, to: string): void {
  changeLibs(manifest, platform, (libs) => libs.map((lib) => (lib === from ? to : lib)));
}

// What the 1.14.3 editor adds when its 3D physics is set to Box3D
// (`make-physics-setting` in `editor/src/clj/editor/app_manifest.clj`): the
// Box3D libraries and symbol on every platform, and the scalar archives on the
// web ones, because these manifests have no `-msimd128` link flag and list no
// Box3D archive yet.
function selectBox3d(manifest: Manifest): Manifest {
  for (const [platform, { context }] of Object.entries(manifest.platforms)) {
    let box3d = "box3d";
    if (platform === "x86_64-win32") box3d = "libbox3d";
    if (WEB.includes(platform)) box3d = "box3d_nosimd";
    changeLibs(manifest, platform, (libs) => ["physics_3d_box3d", "script_box3d", box3d, ...libs]);
    context.symbols = [...(context.symbols as string[]), "ScriptBox3DExt"];
  }
  for (const platform of WEB) renameLib(manifest, platform, "box2d", "box2d_nosimd");
  return manifest;
}

function useManifest(manifest: Manifest): void {
  gameProject("/physics.appmanifest");
  write("physics.appmanifest", stringify(manifest));
}

describe("resolveBox2dBackend on the manifest the target's editor writes", () => {
  test("the 1.14.1 editor's Box2D v3 manifest builds v3 on 1.14.1", () => {
    gameProject("/physics.appmanifest");
    copyFileSync(EDITOR_V3, path.join(cwd, "physics.appmanifest"));
    expect(resolveBox2dBackend(cwd, "1.14.1")).toBe("v3");
  });

  test("the same manifest is unknown on 1.13.2, which still builds the x86-win32 it leaves out", () => {
    gameProject("/physics.appmanifest");
    copyFileSync(EDITOR_V3, path.join(cwd, "physics.appmanifest"));
    expect(resolveBox2dBackend(cwd, "1.13.2")).toBe("unknown");
  });

  for (const version of DEFOLD_VERSIONS) {
    test(`the probe's v3 manifest builds v3 on ${version}`, () => {
      gameProject("/box2d-v3.appmanifest");
      copyFileSync(PROBE_MANIFEST, path.join(cwd, "box2d-v3.appmanifest"));
      expect(resolveBox2dBackend(cwd, version)).toBe("v3");
    });
  }
});

describe("resolveBox2dBackend on a manifest that also selects Box3D", () => {
  test("Box2D v3 builds v3 when the web platforms link the scalar archive", () => {
    useManifest(selectBox3d(editorV3()));
    expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("v3");
  });

  test("Box2D v3 builds v3 when the web platforms link the SIMD archive", () => {
    const manifest = selectBox3d(editorV3());
    for (const platform of WEB) {
      renameLib(manifest, platform, "box2d_nosimd", "box2d");
      renameLib(manifest, platform, "box3d_nosimd", "box3d");
    }
    useManifest(manifest);
    expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("v3");
  });

  for (const archive of ["box2d", "box2d_nosimd"]) {
    test(`a web platform that links ${archive} without script_box2d is unknown`, () => {
      const manifest = selectBox3d(editorV3());
      renameLib(manifest, "wasm-web", "box2d_nosimd", archive);
      useManifest(manifest);
      expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("v3");

      changeLibs(manifest, "wasm-web", (libs) => libs.filter((lib) => lib !== "script_box2d"));
      useManifest(manifest);
      expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("unknown");
    });
  }

  test("a desktop platform that links the scalar archive is unknown", () => {
    const manifest = selectBox3d(editorV3());
    renameLib(manifest, "arm64-osx", "box2d", "box2d_nosimd");
    useManifest(manifest);
    expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("unknown");
  });

  test("the legacy Box2D builds v2", () => {
    const manifest = selectBox3d(parse(readFileSync(EDITOR_TEMPLATE, "utf8")) as Manifest);
    for (const platform of Object.keys(manifest.platforms)) {
      changeLibs(manifest, platform, (libs) => [...libs, "physics_2d_defold"]);
    }
    useManifest(manifest);
    expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("v2");
  });
});

describe("resolveBox2dBackend selection rules", () => {
  test("a game.project that names no app manifest builds v2", () => {
    gameProject();
    expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("v2");
  });

  test("the editor's template, which selects no physics, builds v2", () => {
    gameProject("/physics.appmanifest");
    copyFileSync(EDITOR_TEMPLATE, path.join(cwd, "physics.appmanifest"));
    expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("v2");
  });

  test("a manifest that selects v3 on the desktop platforms alone is unknown", () => {
    const manifest = editorV3();
    for (const platform of Object.keys(manifest.platforms)) {
      if (!DESKTOP.includes(platform)) delete manifest.platforms[platform];
    }
    useManifest(manifest);
    expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("unknown");
  });

  test("a platform that links script_box2d but keeps script_box2d_defold is unknown", () => {
    const manifest = editorV3();
    const context = manifest.platforms["wasm-web"]?.context;
    if (context === undefined) throw new Error("the editor fixture has no wasm-web context");
    context.excludeLibs = (context.excludeLibs as string[]).filter(
      (lib) => lib !== "script_box2d_defold",
    );
    useManifest(manifest);
    expect(resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toBe("unknown");
  });

  test("a named manifest that does not exist raises an error naming it", () => {
    gameProject("/missing.appmanifest");
    expect(() => resolveBox2dBackend(cwd, CURRENT_STABLE_DEFOLD_VERSION)).toThrow(
      "/missing.appmanifest",
    );
  });
});
