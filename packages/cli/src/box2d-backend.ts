import { readFileSync } from "node:fs";
import * as path from "node:path";
import { type Box2dBuildBackend, readGameProjectSetting } from "@defold-typescript/transpiler";
import { parse } from "yaml";
import { compareSemver } from "./semver";

export const APP_MANIFEST_EXTENSION = ".appmanifest";

const WINDOWS_32 = "x86-win32";
const WINDOWS_PLATFORMS: ReadonlySet<string> = new Set([WINDOWS_32, "x86_64-win32"]);
const WEB_PLATFORMS: ReadonlySet<string> = new Set(["wasm-web", "wasm_pthread-web"]);

// The platform keys the target's Defold editor writes into an app manifest
// (`all-platforms` in `editor/src/clj/editor/app_manifest.clj`), every
// non-console platform its Bob builds: 13 at 1.13.2, and 12 from 1.14.0, which
// drops `x86-win32`. A manifest the editor writes always names each.
function appManifestPlatforms(defoldVersion: string): readonly string[] {
  const platforms = [
    "x86_64-osx",
    "arm64-osx",
    "x86_64-linux",
    "arm64-linux",
    WINDOWS_32,
    "x86_64-win32",
    "armv7-android",
    "arm64-android",
    "x86_64-android",
    "arm64-ios",
    "arm64_sim-ios",
    "wasm-web",
    "wasm_pthread-web",
  ];
  return compareSemver(defoldVersion, "1.14.0") < 0
    ? platforms
    : platforms.filter((platform) => platform !== WINDOWS_32);
}

interface LibrarySpellings {
  readonly other: readonly string[];
  readonly windows: readonly string[];
  readonly web?: readonly string[];
}

// On Windows the editor writes a library through `windows-lib-name`: Bob's
// `AppManifestMigration.WINDOWS_LIBRARY_NAMES` keeps Defold's own libraries
// (`script_box2d`, `script_box2d_defold`) unprefixed and every other name gets
// `lib`. `libs-toggles` and `exclude-libs-toggles` read a selection back from
// each spelling listed here. Both files spell these the same at 1.13.2, 1.14.0
// and 1.14.1.
//
// From 1.14.3 the editor links Box2D v3 on a web platform as `box2d` or as
// `box2d_nosimd`, the archive built without SIMD. When the project also selects
// Box3D, `web-physics-archive` picks the name from the `-msimd128` link flag and
// the archives the manifest already lists.
const V3_LIBS: readonly LibrarySpellings[] = [
  {
    other: ["box2d"],
    windows: ["libbox2d", "libbox2d.lib"],
    web: ["box2d", "box2d_nosimd"],
  },
  {
    other: ["script_box2d"],
    windows: ["script_box2d", "script_box2d.lib", "libscript_box2d.lib"],
  },
];
const V2_LIBS: readonly LibrarySpellings[] = [
  { other: ["box2d_defold"], windows: ["libbox2d_defold"] },
  { other: ["script_box2d_defold"], windows: ["script_box2d_defold"] },
];

function stringsAt(context: unknown, key: string): readonly string[] {
  if (typeof context !== "object" || context === null) return [];
  const value = (context as Record<string, unknown>)[key];
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

function spellingsOn(platform: string, lib: LibrarySpellings): readonly string[] {
  if (WINDOWS_PLATFORMS.has(platform)) return lib.windows;
  if (WEB_PLATFORMS.has(platform)) return lib.web ?? lib.other;
  return lib.other;
}

// A platform links v3 when it adds both v3 libraries and drops both v2 ones,
// and v2 when it touches none of the four; anything between links a mix the
// declarations cannot type.
function platformBackend(platform: string, context: unknown): Box2dBuildBackend {
  const libs = stringsAt(context, "libs");
  const excluded = stringsAt(context, "excludeLibs");
  const added = V3_LIBS.filter((lib) =>
    spellingsOn(platform, lib).some((name) => libs.includes(name)),
  ).length;
  const dropped = V2_LIBS.filter((lib) =>
    spellingsOn(platform, lib).some((name) => excluded.includes(name)),
  ).length;
  if (added === V3_LIBS.length && dropped === V2_LIBS.length) return "v3";
  if (added === 0 && dropped === 0) return "v2";
  return "unknown";
}

function contextOf(manifest: unknown, platform: string): unknown {
  if (typeof manifest !== "object" || manifest === null) return undefined;
  const platforms = (manifest as Record<string, unknown>).platforms;
  if (typeof platforms !== "object" || platforms === null) return undefined;
  const entry = (platforms as Record<string, unknown>)[platform];
  if (typeof entry !== "object" || entry === null) return undefined;
  return (entry as Record<string, unknown>).context;
}

/**
 * The Box2D backend every build of the project links, read from the app
 * manifest `game.project` names under `[native_extension] app_manifest`.
 *
 * A project that names none links Box2D v2 everywhere. Otherwise each platform
 * the `defoldVersion` editor writes is judged on its own, a platform the
 * manifest omits keeping the default v2, and the project gets a backend only
 * when every platform agrees on it.
 */
export function resolveBox2dBackend(projectRoot: string, defoldVersion: string): Box2dBuildBackend {
  let gameProject: string;
  try {
    gameProject = readFileSync(path.join(projectRoot, "game.project"), "utf8");
  } catch {
    return "v2";
  }
  const named = readGameProjectSetting(gameProject, "native_extension", "app_manifest");
  if (named === undefined) return "v2";
  const file = path.join(projectRoot, named.replace(/^\/+/, ""));
  let manifest: unknown;
  try {
    manifest = parse(readFileSync(file, "utf8"));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`cannot read the app manifest ${named} that game.project names: ${reason}`);
  }
  const backends = new Set(
    appManifestPlatforms(defoldVersion).map((platform) =>
      platformBackend(platform, contextOf(manifest, platform)),
    ),
  );
  const [only] = backends;
  return backends.size === 1 && only !== undefined ? only : "unknown";
}
