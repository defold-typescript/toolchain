import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { LibraryMeta } from "@defold-typescript/docs-render/api-surface";
import {
  hashExampleSource,
  parseDefoldApiDoc,
  splitExampleSources,
  type TranslationStore,
} from "@defold-typescript/types";
import { siteDirs } from "./api-content";
import { loadLibraryPageSources } from "./api-surface-loader";
import { loadLibraryExampleTranslations } from "./library-example-store";
import { libraryExampleSurface, libraryExampleTypeErrors } from "./library-example-typecheck";

const codeBlock = (lua: string) =>
  `<div class="codehilite"><pre><code class="language-lua">${lua}</code></pre></div>`;

const doc = {
  info: { namespace: "lib", brief: "", description: "" },
  elements: [
    {
      type: "FUNCTION",
      name: "lib.f",
      brief: "",
      description: "",
      parameters: [{ name: "value", doc: "", types: ["number"] }],
      returnvalues: [{ name: "result", doc: "", types: ["number"] }],
      examples: codeBlock("lib.f(1)"),
    },
    { type: "CONSTANT", name: "lib.null", brief: "", description: "", types: ["userdata"] },
  ],
};
const [hash = ""] = splitExampleSources(codeBlock("lib.f(1)")).map((segment) =>
  hashExampleSource(segment.code),
);

const libraryMeta: LibraryMeta = {
  author: "",
  authorUrl: "",
  commit: "",
  sourceUrl: "",
  importString: 'import * as lib from "lib"',
  license: "MIT",
  authoredHere: true,
  usage: "import",
  portal: { id: "lib", url: "https://defold.com/assets/lib/" },
};
const portalPage = { page: { namespace: "lib", module: parseDefoldApiDoc(doc), libraryMeta }, doc };
const surface = await libraryExampleSurface();

const storeOf = (ts: string, sourceHash: string = hash): TranslationStore => ({
  "lib.f": [{ sourceHash, ts }],
});

describe("libraryExampleTypeErrors", () => {
  test("a body that type-checks against the page's declaration passes", async () => {
    const store = storeOf("const n: number = lib.f(1);");
    expect(await libraryExampleTypeErrors(store, [portalPage], surface)).toEqual([]);
  });

  test("a body calling a member the declaration lacks fails", async () => {
    const errors = await libraryExampleTypeErrors(storeOf("lib.g(1);"), [portalPage], surface);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.startsWith(`lib lib.f:${hash}: TS2339`)).toBe(true);
  });

  test("a body reading a reserved-name constant passes", async () => {
    const store = storeOf("const sentinel = lib.null;");
    expect(await libraryExampleTypeErrors(store, [portalPage], surface)).toEqual([]);
  });

  test("a translated page with no portal declaration fails", async () => {
    const { portal: _portal, ...withoutPortal } = libraryMeta;
    const page = { ...portalPage, page: { ...portalPage.page, libraryMeta: withoutPortal } };
    const store = storeOf("const n: number = lib.f(1);");
    expect(await libraryExampleTypeErrors(store, [page], surface)).toEqual([
      "lib: no declaration to compile its translations against",
    ]);
  });

  test("an entry whose hash matches no example of the page is not compiled", async () => {
    const store = storeOf("lib.g(1);", "0000000000000000");
    expect(await libraryExampleTypeErrors(store, [portalPage], surface)).toEqual([]);
  });
});

describe("committed library translations", () => {
  test("every body compiles against its page's emitted declaration", async () => {
    // Root `bun test` runs from the repo root, so the package directory is passed in.
    const dirs = siteDirs(join(import.meta.dir, "../.."));
    const errors = await libraryExampleTypeErrors(
      loadLibraryExampleTranslations(dirs.dataDir),
      loadLibraryPageSources(dirs),
      surface,
    );
    expect(errors).toEqual([]);
  });
});
