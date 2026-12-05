import { resolve } from "node:path";
import type { ApiPage } from "@defold-typescript/docs-render/api-surface";
import type { TranslationStore } from "@defold-typescript/types";
import { emitExtensionDeclarationFromDoc } from "../../../cli/src/extension-emit";
import { type ExampleSurface, exampleSurfaces } from "../../../types/scripts/example-surfaces";
import {
  compileSurface,
  type ExampleUnit,
  exampleUnit,
  gateCompilerOptions,
} from "../../../types/scripts/example-typecheck";
import { loadApiTargets } from "../../../types/scripts/regen";
import { exampleHashes } from "./library-example-store";

// Kept apart from `library-example-store.ts`, which the site build loads, so the
// TypeScript compiler stays out of that module graph.

const TYPES_ROOT = resolve(import.meta.dirname, "../../../types");

export interface LibraryPageSource {
  readonly page: Pick<ApiPage, "namespace" | "module" | "libraryMeta">;
  readonly doc: unknown;
}

/** The default target's `script` kind surface, the one a library example runs on. */
export async function libraryExampleSurface(): Promise<ExampleSurface> {
  const surfaces = await exampleSurfaces(loadApiTargets().filter((t) => t.default === true));
  const script = surfaces.find((surface) => surface.kind === "script");
  if (!script) throw new Error("the default target has no script kind surface");
  return script;
}

/** Writes the declaration a page's translations compile against. */
export type DeclarationEmitter = (doc: {
  info: { namespace: string };
}) => Promise<{ readonly contents: string }>;

/**
 * Each diagnostic a stored library translation, or the declaration it compiles
 * against, reports. A page's translations are the store entries whose hash
 * matches one of its examples; each compiles against the declaration `resolve`
 * writes for that page, imported the way the page tells a reader to import it.
 * A translated page outside the Asset Portal lane has no such declaration and
 * fails rather than passing unchecked.
 */
export async function libraryExampleTypeErrors(
  store: TranslationStore,
  pages: readonly LibraryPageSource[],
  surface: ExampleSurface,
  emit: DeclarationEmitter = emitExtensionDeclarationFromDoc,
): Promise<string[]> {
  const options = gateCompilerOptions();
  const errors: string[] = [];
  for (const { page, doc } of pages) {
    const units = pageUnits(store, page, surface);
    if (units.length === 0) continue;
    const { namespace, libraryMeta } = page;
    if (libraryMeta?.portal === undefined) {
      errors.push(`${namespace}: no declaration to compile its translations against`);
      continue;
    }
    const { contents } = await emit(doc as { info: { namespace: string } });
    // One level below the types package root, so the declaration's
    // `../src/core-types` import reaches the package's own branded handles.
    const path = resolve(TYPES_ROOT, ".library-example-gate", `${namespace}.d.ts`);
    const compilation = compileSurface(surface, units, options, [{ path, contents }]);
    for (const diagnostic of compilation.declarations.get(path) ?? []) {
      errors.push(`${namespace} declaration: TS${diagnostic.code}: ${diagnostic.text}`);
    }
    for (const unit of units) {
      for (const diagnostic of compilation.units.get(unit.identity) ?? []) {
        errors.push(
          `${namespace} ${unit.fqn}:${unit.sourceHash}: TS${diagnostic.code}: ${diagnostic.text}`,
        );
      }
    }
  }
  return errors.sort();
}

function pageUnits(
  store: TranslationStore,
  page: LibraryPageSource["page"],
  surface: ExampleSurface,
): ExampleUnit[] {
  const importString = page.libraryMeta?.importString ?? "";
  const prefix = importString === "" ? "" : `${importString};\n`;
  const seen = new Set<string>();
  const units: ExampleUnit[] = [];
  for (const fn of page.module.functions) {
    const hashes = new Set(exampleHashes(fn));
    for (const { sourceHash, ts } of store[fn.name] ?? []) {
      const key = `${fn.name}:${sourceHash}`;
      if (!hashes.has(sourceHash) || seen.has(key)) continue;
      seen.add(key);
      units.push(exampleUnit(surface, fn.name, sourceHash, `${prefix}${ts}`));
    }
  }
  return units;
}
