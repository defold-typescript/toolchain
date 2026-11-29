import { readFileSync } from "node:fs";
import * as path from "node:path";
import { type Box2dBuildBackend, readGameProjectSetting } from "@defold-typescript/transpiler";
import { parse } from "yaml";

export const APP_MANIFEST_EXTENSION = ".appmanifest";

// The platform keys the Defold 1.14.1 editor writes into an app manifest
// (`editor.app-manifest/all-platforms`). They cover every non-console platform
// the Bob of each Box2D-backend target builds (`com.dynamo.bob.Platform`, which
// drops x86-win32 at 1.14.0), so a manifest the editor writes always names each.
export const APP_MANIFEST_PLATFORMS: readonly string[] = [
  "x86_64-osx",
  "arm64-osx",
  "x86_64-linux",
  "arm64-linux",
  "x86-win32",
  "x86_64-win32",
  "armv7-android",
  "arm64-android",
  "x86_64-android",
  "arm64-ios",
  "arm64_sim-ios",
  "wasm-web",
  "wasm_pthread-web",
];

const V3_LIBS = ["box2d", "script_box2d"];
const V2_LIBS = ["box2d_defold", "script_box2d_defold"];

function stringsAt(context: unknown, key: string): readonly string[] {
  if (typeof context !== "object" || context === null) return [];
  const value = (context as Record<string, unknown>)[key];
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

// A platform links v3 when it adds both v3 libraries and drops both v2 ones,
// and v2 when it touches none of the four; anything between links a mix the
// declarations cannot type.
function platformBackend(context: unknown): Box2dBuildBackend {
  const libs = stringsAt(context, "libs");
  const excluded = stringsAt(context, "excludeLibs");
  const added = V3_LIBS.filter((lib) => libs.includes(lib)).length;
  const dropped = V2_LIBS.filter((lib) => excluded.includes(lib)).length;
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
 * the editor writes is judged on its own, a platform the manifest omits keeping
 * the default v2, and the project gets a backend only when every platform
 * agrees on it.
 */
export function resolveBox2dBackend(projectRoot: string): Box2dBuildBackend {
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
    APP_MANIFEST_PLATFORMS.map((platform) => platformBackend(contextOf(manifest, platform))),
  );
  const [only] = backends;
  return backends.size === 1 && only !== undefined ? only : "unknown";
}
