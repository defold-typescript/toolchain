import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  hashExampleSource,
  lookupExampleTranslations,
  splitExampleSources,
  type TranslationStore,
} from "@defold-typescript/types";

// Hand-written TypeScript for library examples, keyed by function name and pinned
// by the hash of the Lua each body replaces, the shape the engine store in
// `@defold-typescript/types` uses. It is docs-only: nothing but the library
// pages reads it.
export const LIBRARY_TRANSLATIONS_FILE = "library-example-translations.json";

interface ExampleFunction {
  name: string;
  examples?: string;
}

export function loadLibraryExampleTranslations(dataDir: string): TranslationStore {
  const path = join(dataDir, LIBRARY_TRANSLATIONS_FILE);
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as TranslationStore;
}

export function exampleHashes(fn: ExampleFunction): string[] {
  return splitExampleSources(fn.examples ?? "").map((segment) => hashExampleSource(segment.code));
}

/**
 * Each stored body no page shows the Lua of, as `<function>:<sourceHash>`: the
 * page re-synced to a different upstream example, or the function is gone.
 */
export function staleLibraryTranslations(
  store: TranslationStore,
  functions: readonly ExampleFunction[],
): string[] {
  const shown = new Map<string, Set<string>>();
  for (const fn of functions) {
    const hashes = shown.get(fn.name) ?? new Set<string>();
    for (const hash of exampleHashes(fn)) hashes.add(hash);
    shown.set(fn.name, hashes);
  }
  const stale = new Set<string>();
  for (const [name, entries] of Object.entries(store)) {
    for (const { sourceHash } of entries) {
      if (shown.get(name)?.has(sourceHash) !== true) stale.add(`${name}:${sourceHash}`);
    }
  }
  return [...stale].sort();
}

/**
 * Each function the store translates that still renders as Lua because some
 * example has no body: a page shows TypeScript for a function only when every
 * one of its examples resolves.
 *
 * A function counts as translated once a stored hash matches one of its
 * examples, not merely because its name has entries: every library page shares
 * one store keyed by name, so a translation on one page must not demand one for
 * an unrelated function of the same name on another. A blank body counts as
 * missing, since the page would render an empty TypeScript block.
 */
export function partialLibraryTranslations(
  store: TranslationStore,
  functions: readonly ExampleFunction[],
): string[] {
  const partial = new Set<string>();
  for (const fn of functions) {
    const entries = store[fn.name];
    if (entries === undefined || !fn.examples) continue;
    const hashes = exampleHashes(fn);
    if (!hashes.some((hash) => entries.some((entry) => entry.sourceHash === hash))) continue;
    const bodies = lookupExampleTranslations(store, fn.name, hashes);
    if (bodies === null || bodies.some((body) => body.trim() === "")) partial.add(fn.name);
  }
  return [...partial].sort();
}
