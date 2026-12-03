import * as path from "node:path";
import { type PathAliases, readEffectiveTsconfig } from "@defold-typescript/transpiler";
import { readTextFile, toPosix } from "./build-output";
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
  // TypeScript records the folder of the config that declared `paths`, which an
  // inherited `paths` resolves against.
  const base = typeof options.pathsBasePath === "string" ? options.pathsBasePath : cwd;
  const aliases: Record<string, string[]> = {};
  for (const [key, targets] of Object.entries(options.paths)) {
    if (isManagedPathsKey(key)) {
      continue;
    }
    aliases[key] = targets.map((target) => {
      // A target on another drive has no relative form and stays rooted.
      const relative = toPosix(path.relative(cwd, path.resolve(base, target)));
      return relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)
        ? relative
        : `./${relative}`;
    });
  }
  return Object.keys(aliases).length === 0 ? undefined : aliases;
}
