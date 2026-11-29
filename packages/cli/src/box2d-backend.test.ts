import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { APP_MANIFEST_PLATFORMS, resolveBox2dBackend } from "./box2d-backend";

const PROBE_MANIFEST = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "api-probe",
  "project",
  "box2d-v3.appmanifest",
);

const DESKTOP = ["arm64-osx", "x86_64-osx", "x86_64-linux", "arm64-linux", "x86_64-win32"];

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

interface PlatformContext {
  readonly libs: readonly string[];
  readonly excludeLibs: readonly string[];
}

const V3: PlatformContext = {
  libs: ["physics_2d", "box2d", "script_box2d"],
  excludeLibs: ["physics", "box2d_defold", "script_box2d_defold"],
};

const V2: PlatformContext = { libs: [], excludeLibs: ["physics_3d"] };

function manifestOf(platforms: Readonly<Record<string, PlatformContext>>): string {
  const lines = ["platforms:"];
  for (const [platform, context] of Object.entries(platforms)) {
    lines.push(
      `  ${platform}:`,
      "    context:",
      `      excludeLibs: [${context.excludeLibs.join(", ")}]`,
      "      excludeSymbols: []",
      "      symbols: []",
      `      libs: [${context.libs.join(", ")}]`,
      "      linkFlags: []",
    );
  }
  return `${lines.join("\n")}\n`;
}

function every(context: PlatformContext): Record<string, PlatformContext> {
  return Object.fromEntries(APP_MANIFEST_PLATFORMS.map((platform) => [platform, context]));
}

describe("resolveBox2dBackend", () => {
  test("a game.project that names no app manifest builds v2", () => {
    gameProject();
    expect(resolveBox2dBackend(cwd)).toBe("v2");
  });

  test("a manifest whose every platform links the v3 libraries builds v3", () => {
    gameProject("/physics.appmanifest");
    write("physics.appmanifest", manifestOf(every(V3)));
    expect(resolveBox2dBackend(cwd)).toBe("v3");
  });

  test("the probe's v3 manifest selects v3 on every platform", () => {
    gameProject("/box2d-v3.appmanifest");
    copyFileSync(PROBE_MANIFEST, path.join(cwd, "box2d-v3.appmanifest"));
    expect(resolveBox2dBackend(cwd)).toBe("v3");
  });

  test("a manifest that selects v3 on the desktop platforms alone is unknown", () => {
    gameProject("/desktop.appmanifest");
    write(
      "desktop.appmanifest",
      manifestOf(Object.fromEntries(DESKTOP.map((platform) => [platform, V3]))),
    );
    expect(resolveBox2dBackend(cwd)).toBe("unknown");
  });

  test("a manifest that selects v3 nowhere builds v2", () => {
    gameProject("/no-3d.appmanifest");
    write("no-3d.appmanifest", manifestOf(every(V2)));
    expect(resolveBox2dBackend(cwd)).toBe("v2");
  });

  test("a platform that links script_box2d but keeps script_box2d_defold is unknown", () => {
    gameProject("/half.appmanifest");
    write(
      "half.appmanifest",
      manifestOf({
        ...every(V3),
        "wasm-web": {
          libs: ["physics_2d", "box2d", "script_box2d"],
          excludeLibs: ["physics", "box2d_defold"],
        },
      }),
    );
    expect(resolveBox2dBackend(cwd)).toBe("unknown");
  });

  test("a named manifest that does not exist raises an error naming it", () => {
    gameProject("/missing.appmanifest");
    expect(() => resolveBox2dBackend(cwd)).toThrow("/missing.appmanifest");
  });
});
