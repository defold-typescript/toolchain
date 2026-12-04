import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  hashExampleSource,
  splitExampleSources,
  type TranslationStore,
} from "@defold-typescript/types";
import { siteDirs } from "./api-content";
import { loadLibraryPageSources } from "./api-surface-loader";
import {
  loadLibraryExampleTranslations,
  partialLibraryTranslations,
  staleLibraryTranslations,
} from "./library-example-store";

const codeBlock = (lua: string) =>
  `<div class="codehilite"><pre><code class="language-lua">${lua}</code></pre></div>`;
const fn = { name: "lib.f", examples: `${codeBlock("lib.f(1)")}${codeBlock("lib.f(2)")}` };
const [first, second] = splitExampleSources(fn.examples).map((segment) =>
  hashExampleSource(segment.code),
);
const other = { name: "lib.f", examples: codeBlock("other.f(3)") };
const entry = (sourceHash: string | undefined) => ({
  sourceHash: sourceHash ?? "",
  ts: "lib.f();",
});

describe("staleLibraryTranslations", () => {
  test("names each entry whose source hash matches none of its function's examples", () => {
    const store: TranslationStore = { "lib.f": [entry("0000000000000000")] };
    expect(staleLibraryTranslations(store, [fn])).toEqual(["lib.f:0000000000000000"]);
  });

  test("names an entry under a function no page carries", () => {
    const store: TranslationStore = { "lib.g": [entry(first)] };
    expect(staleLibraryTranslations(store, [fn])).toEqual([`lib.g:${first}`]);
  });

  test("is empty when every entry matches one of its function's examples", () => {
    const store: TranslationStore = { "lib.f": [entry(first), entry(second)] };
    expect(staleLibraryTranslations(store, [fn])).toEqual([]);
  });
});

describe("partialLibraryTranslations", () => {
  test("names a function the store translates only some examples of", () => {
    const store: TranslationStore = { "lib.f": [entry(first)] };
    expect(partialLibraryTranslations(store, [fn])).toEqual(["lib.f"]);
  });

  test("is empty when every example of the function has a body", () => {
    const store: TranslationStore = { "lib.f": [entry(first), entry(second)] };
    expect(partialLibraryTranslations(store, [fn])).toEqual([]);
  });

  test("is empty for a function with no store entry", () => {
    expect(partialLibraryTranslations({}, [fn])).toEqual([]);
  });

  test("names a function whose matching entry has a blank body", () => {
    for (const ts of ["", "  \n\t"]) {
      const store: TranslationStore = { "lib.f": [entry(first), { sourceHash: second ?? "", ts }] };
      expect(partialLibraryTranslations(store, [fn])).toEqual(["lib.f"]);
    }
  });

  test("skips a function that only shares its name with a translated one", () => {
    const store: TranslationStore = { "lib.f": [entry(first), entry(second)] };
    expect(partialLibraryTranslations(store, [fn, other])).toEqual([]);
    expect(staleLibraryTranslations(store, [fn, other])).toEqual([]);
  });

  test("names a function missing a body even beside one that shares its name", () => {
    const store: TranslationStore = { "lib.f": [entry(first)] };
    expect(partialLibraryTranslations(store, [fn, other])).toEqual(["lib.f"]);
  });
});

describe("committed library translations", () => {
  test("every body sits on an example its page shows, and every translated function is whole", () => {
    // Root `bun test` runs from the repo root, so the package directory is passed in.
    const dirs = siteDirs(join(import.meta.dir, "../.."));
    const store = loadLibraryExampleTranslations(dirs.dataDir);
    const functions = loadLibraryPageSources(dirs).flatMap(({ page }) => page.module.functions);
    expect(staleLibraryTranslations(store, functions)).toEqual([]);
    expect(partialLibraryTranslations(store, functions)).toEqual([]);
  });
});
