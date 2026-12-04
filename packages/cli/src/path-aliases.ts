import * as path from "node:path";
import { type PathAliases, readEffectiveTsconfig } from "@defold-typescript/transpiler";
import { readTextFile, rebasePathsTarget } from "./build-output";
import { isManagedPathsKey } from "./materialize";

/**
 * The project's own tsconfig `paths` aliases, with each target rebased onto the
 * project folder as a `./`-led forward-slash path (a target outside it keeps its
 * `../`), the way the transpile session takes them. The `@defold-typescript/types`
 * keys belong to the toolchain and are left out. Undefined with no tsconfig or
 * no alias of the project's own.
 */
export function readProjectPathAliases(cwd: string): PathAliases | undefined {
  const configPath = path.join(cwd, "tsconfig.json");
  if (readTextFile(configPath) === undefined) {
    return undefined;
  }
  const { options } = readEffectiveTsconfig(configPath, readTextFile);
  if (options.paths === undefined) {
    return undefined;
  }
  // A `baseUrl` in effect, in the root or a config it extends, is where every
  // target resolves from; the parse makes it absolute. Without one, TypeScript
  // records the folder of the config that declared `paths`, which an inherited
  // `paths` resolves against.
  const base =
    typeof options.baseUrl === "string"
      ? options.baseUrl
      : typeof options.pathsBasePath === "string"
        ? options.pathsBasePath
        : cwd;
  const aliases: Record<string, string[]> = {};
  for (const [key, targets] of Object.entries(options.paths)) {
    if (isManagedPathsKey(key)) {
      continue;
    }
    aliases[key] = targets.map((target) => rebasePathsTarget(cwd, base, target));
  }
  return Object.keys(aliases).length === 0 ? undefined : aliases;
}
