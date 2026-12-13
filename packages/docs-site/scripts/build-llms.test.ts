import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LIBRARY_DOCS_URL, withBase } from "@defold-typescript/docs-render/base";
import {
  compactAvailability,
  llmsSignaturesForEntry,
} from "@defold-typescript/docs-render/combined-surface";
import { parseMarkdownFragment } from "@defold-typescript/docs-render/docs-markdown";
import {
  loadCombinedSurface,
  loadSignaturesArtifact,
  versionsWithDiskFixtures,
} from "@defold-typescript/docs-render/toolchain-surface-loader";
import { availabilityLabel, symbolIdentityKey } from "@defold-typescript/types";
import { toHtml } from "hast-util-to-html";
import type { Nodes } from "mdast";
import { newestDataFolder } from "../../cli/src/library/data-folder";
import { readLibraryData } from "../../cli/src/library/library-data";
import { guides } from "../../library-docs/app/lib/guides";
import { OVERLOAD_COVERED_SKIPS } from "../../types/src/emit-dts";
import { renderGuidePage } from "../app/lib/content";
import { listGuidePages } from "../app/lib/guide-loader";
import { SRC_ROOT_FOOTNOTE_ID, SRC_ROOT_FOOTNOTE_LINE } from "../app/lib/src-root-note";
import {
  buildLlmsFull,
  buildLlmsTxt,
  DOCS_DIR,
  GUIDE_DIR,
  LIBRARY_DATA_EXAMPLES,
  LIBRARY_DATA_PARAGRAPH,
  LIBRARY_DATA_SOURCES,
  type LibraryDataExample,
  llmsArtifacts,
  PACKAGE_TARGET,
  PUBLIC_DIR,
  SITE_TARGET,
  stripGuideChrome,
} from "./build-llms";

const TYPES_DIR = join(import.meta.dir, "..", "..", "types");
const LIBRARY_TYPES_DIR = join(import.meta.dir, "..", "..", "library-types");
const LIBRARY_GUIDES_DIR = join(import.meta.dir, "..", "..", "library-docs", "guides");
// Newest-first tracked versions, from the registry the builder itself reads.
const TRACKED_VERSIONS = versionsWithDiskFixtures(TYPES_DIR).map((v) =>
  v.id.replace(/^defold-/, ""),
);
const [NEWEST_VERSION, OLDEST_VERSION] = TRACKED_VERSIONS as [string, string];

// The concatenated guide bodies in llms-full: from `## Guide` to `## API`.
// The per-section `section()` helper stops at the next `## `, which now lands
// on a demoted page H1, so slice the whole region explicitly.
function guideCorpus(full: string): string {
  const start = full.indexOf("## Guide\n");
  const end = full.indexOf("\n## API\n", start);
  return full.slice(start, end === -1 ? undefined : end);
}

// Slice a markdown string from one `## ` heading up to the next `## ` (or EOF).
function section(text: string, heading: string): string {
  const start = text.indexOf(`${heading}\n`);
  if (start === -1) return "";
  const after = start + heading.length;
  const next = text.indexOf("\n## ", after);
  return next === -1 ? text.slice(after) : text.slice(after, next);
}

const LINK = /^- \[.*\]\(.*\)$/gm;

// Every node under `nodes`, depth-first.
function flatten(nodes: Nodes[]): Nodes[] {
  const flat: Nodes[] = [];
  const visit = (node: Nodes): void => {
    flat.push(node);
    if ("children" in node) for (const child of node.children) visit(child);
  };
  for (const node of nodes) visit(node);
  return flat;
}

// Every node of a Markdown string, depth-first, parsed by the docs pipeline's own
// parser so any link or code span form the site would render counts.
function markdownNodes(markdown: string): Nodes[] {
  return flatten(parseMarkdownFragment(markdown));
}

// The destination of every link a reader can follow, in document order: each
// inline link, and each reference link through its definition. The whole string
// is parsed at once, so a reference resolves wherever its definition sits; with a
// `heading`, only the links under that one `## ` heading are returned.
function linkDestinations(markdown: string, heading?: string): string[] {
  const root = parseMarkdownFragment(markdown);
  const definitions = new Map<string, string>();
  for (const node of flatten(root)) {
    if (node.type === "definition" && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
  }
  let scope: Nodes[] = root;
  if (heading !== undefined) {
    const text = (node: Nodes) =>
      flatten([node])
        .map((child) => (child.type === "text" ? child.value : ""))
        .join("");
    const starts = root.flatMap((node, index) =>
      node.type === "heading" && node.depth === 2 && text(node) === heading ? [index] : [],
    );
    if (starts.length !== 1) {
      throw new Error(`expected one \`## ${heading}\` heading, found ${starts.length}`);
    }
    const start = (starts[0] as number) + 1;
    const end = root.findIndex(
      (node, index) => index >= start && node.type === "heading" && node.depth <= 2,
    );
    scope = root.slice(start, end === -1 ? undefined : end);
  }
  return flatten(scope).flatMap((node) => {
    if (node.type === "link") return [node.url];
    if (node.type !== "linkReference") return [];
    const url = definitions.get(node.identifier);
    if (url === undefined) throw new Error(`no definition for [${node.identifier}]`);
    return [url];
  });
}

function codeSpans(markdown: string): string[] {
  return markdownNodes(markdown).flatMap((node) =>
    node.type === "inlineCode" ? [node.value] : [],
  );
}

// The target the script's entry point writes into `dir` under the given environment.
function artifactTarget(env: Record<string, string | undefined>, dir: string) {
  const entry = llmsArtifacts(env).find(([artifactDir]) => artifactDir === dir);
  if (!entry) throw new Error(`no llms artifact for ${dir}`);
  return entry[1];
}

// The package copy's hand-authored head: everything before the curated list.
function packagePreamble(): string {
  const txt = buildLlmsTxt(PACKAGE_TARGET);
  const end = txt.indexOf("## Key docs for agents");
  expect(end).toBeGreaterThan(0);
  return txt.slice(0, end);
}

describe("llms.txt regeneration drift guard", () => {
  test("committed packages/docs/llms.txt matches the package-target build", () => {
    const committed = readFileSync(join(DOCS_DIR, "llms.txt"), "utf8");
    const fresh = buildLlmsTxt(PACKAGE_TARGET);
    if (committed !== fresh) {
      throw new Error(
        "packages/docs/llms.txt is stale — run `bun scripts/build-llms.ts` in packages/docs-site/",
      );
    }
    expect(committed).toBe(fresh);
  });

  test("committed packages/docs/llms-full.txt matches the package-target build", () => {
    const committed = readFileSync(join(DOCS_DIR, "llms-full.txt"), "utf8");
    const fresh = buildLlmsFull(PACKAGE_TARGET);
    if (committed !== fresh) {
      throw new Error(
        "packages/docs/llms-full.txt is stale — run `bun scripts/build-llms.ts` in packages/docs-site/",
      );
    }
    expect(committed).toBe(fresh);
  });

  // The site artifacts are build-generated into the gitignored `public/` tree, so
  // they are never committed and there is no on-disk copy to drift-guard. Assert
  // instead that the site-target build is deterministic and populated purely in
  // memory — never reading an ignored `public/llms*.txt`.
  test("the site-target llms.txt build is deterministic and non-empty in memory", () => {
    const first = buildLlmsTxt(SITE_TARGET);
    expect(first.length).toBeGreaterThan(0);
    expect(buildLlmsTxt(SITE_TARGET)).toBe(first);
  });

  test("the site-target llms-full.txt build is deterministic and non-empty in memory", () => {
    const first = buildLlmsFull(SITE_TARGET);
    expect(first.length).toBeGreaterThan(0);
    expect(buildLlmsFull(SITE_TARGET)).toBe(first);
  });
});

describe("site target — repo-local guide links, Combined engine links", () => {
  test("guide links stay site-absolute; engine API links point at the Combined surface", () => {
    const txt = buildLlmsTxt(SITE_TARGET);
    expect(txt).toContain(`](${withBase("/script-lifecycle")})`);
    expect(txt).toContain(`](${withBase("/api/gui")})`);
    // Combined is canonical now: the site links the unprefixed engine route, and
    // the old /api/combined/<ns> compat route never appears in the map.
    expect(txt).not.toContain(`](${withBase("/api/combined/gui")})`);
  });

  test("leads with the `> ` package.json summary and carries none of the machine preamble", () => {
    const txt = buildLlmsTxt(SITE_TARGET);
    expect(txt).toContain("\n> ");
    expect(txt).not.toContain("## Key docs for agents");
    expect(txt).not.toContain("https://defold.com/llms.txt");
  });

  test("the default target is the site target", () => {
    expect(buildLlmsTxt()).toBe(buildLlmsTxt(SITE_TARGET));
    expect(buildLlmsFull()).toBe(buildLlmsFull(SITE_TARGET));
  });
});

describe("package target — repo-local, cat-able links", () => {
  test("guide links are repo-local, never site-relative", () => {
    const txt = buildLlmsTxt(PACKAGE_TARGET);
    expect(txt).toContain("](guide/script-lifecycle.md)");
    expect(txt).toContain("](guide/README.md)");
    const guideLinks = section(txt, "## Guide").match(LINK) ?? [];
    for (const link of guideLinks) {
      expect(link).not.toMatch(/\]\(\//); // no `](/...` site-relative guide link
    }
  });

  test("API links resolve by category: engine to the llms-full anchor, others to shipped files", () => {
    const txt = buildLlmsTxt(PACKAGE_TARGET);
    // Engine namespaces are the Combined surface: link their `llms-full.txt`
    // anchor rather than a default (single-version) `.d.ts`.
    expect(txt).toContain("](llms-full.txt#gui)");
    expect(txt).toContain("](llms-full.txt#b2d.body)");
    expect(txt).toContain("](llms-full.txt#globals)");
    expect(txt).not.toContain("](@defold-typescript/types/generated/gui.d.ts)");
    // global value types stay a repo-local `.ts` (version-independent).
    expect(txt).toContain("](@defold-typescript/types/src/core-types.ts)");
    // lua-stdlib types are shipped by the external `lua-types` dep; link its
    // repo-local `.d.ts` files (core/<ns>, with base/package/bit overrides).
    expect(txt).toContain("](lua-types/core/math.d.ts)");
    expect(txt).toContain("](lua-types/core/table.d.ts)");
    expect(txt).toContain("](lua-types/core/global.d.ts)"); // base
    expect(txt).toContain("](lua-types/core/modules.d.ts)"); // package
    expect(txt).toContain("](lua-types/jit.d.ts)"); // bit
    // no lua-stdlib namespace should keep a dead `/api/...` site route.
    expect(txt).not.toContain(`](${withBase("/api/base")})`);
  });

  test("machine preamble present on the package copy", () => {
    const txt = buildLlmsTxt(PACKAGE_TARGET);
    expect(txt).toContain("offline knowledge pack");
    expect(txt).toContain("https://defold.com/llms.txt");
    expect(txt).toContain("llms-full: false");
  });

  test("preamble spells out the guide-relative vs package-specifier link convention", () => {
    const txt = buildLlmsTxt(PACKAGE_TARGET);
    expect(txt).toContain("paths under `guide/` are relative to this file");
    expect(txt).toContain(
      "paths starting `@defold-typescript/` or `lua-types/` are package specifiers resolved under `node_modules/`",
    );
  });

  test("the preamble's types paths ship, and one declares `InputAction`", () => {
    const named = [
      ...packagePreamble().matchAll(/@defold-typescript\/types\/src\/([A-Za-z0-9_.-]+\.ts)/g),
    ].map((match) => match[1] as string);
    expect(named.length).toBeGreaterThan(0);
    const typesSrc = join(TYPES_DIR, "src");
    for (const file of named) {
      expect(existsSync(join(typesSrc, file))).toBe(true);
    }
    const pkg = JSON.parse(readFileSync(join(TYPES_DIR, "package.json"), "utf8")) as {
      files: string[];
    };
    expect(pkg.files).toContain("src");
    const declaring = readdirSync(typesSrc).filter(
      (file) =>
        file.endsWith(".ts") &&
        !file.endsWith(".test.ts") &&
        /^export interface InputAction\b/m.test(readFileSync(join(typesSrc, file), "utf8")),
    );
    expect(declaring).toHaveLength(1);
    expect(named).toContain(declaring[0] as string);
  });

  test("every guide anchor the preamble and the library data section link resolves", async () => {
    const linked = [packagePreamble(), section(buildLlmsTxt(PACKAGE_TARGET), "## Library data")];
    const links = linked.flatMap((text) =>
      [...text.matchAll(/\]\(guide\/([a-z0-9-]+\.md)#([^)\s]+)\)/g)].map((match) => ({
        file: match[1] as string,
        anchor: match[2] as string,
      })),
    );
    expect(links.length).toBeGreaterThan(0);
    expect(links).toContainEqual({ file: "resolve.md", anchor: "library-data" });
    const pages = new Map(listGuidePages(GUIDE_DIR).map((page) => [page.file, page]));
    for (const { file, anchor } of links) {
      const page = pages.get(file);
      expect(page).toBeDefined();
      if (!page) continue;
      // Ids come from the site's own render, never a hand slugify, the same
      // way `guide-links.test.ts` resolves authored anchors.
      const html = toHtml((await renderGuidePage(GUIDE_DIR, page)).hast);
      const ids = new Set([...html.matchAll(/<h[1-6][^>]*\sid="([^"]+)"/g)].map((m) => m[1]));
      expect(ids.has(anchor)).toBe(true);
    }
  });

  test("`Key docs for agents` list ordered by agentEntry, unflagged pages excluded", () => {
    const txt = buildLlmsTxt(PACKAGE_TARGET);
    const keyDocs = section(txt, "## Key docs for agents");
    expect(keyDocs).toContain("](guide/agent-runbooks.md)");
    expect(keyDocs).toContain("](guide/messages.md)");
    expect(keyDocs.indexOf("guide/agent-runbooks.md")).toBeLessThan(
      keyDocs.indexOf("guide/messages.md"),
    );
    // an unflagged page is absent from the curated list...
    expect(keyDocs).not.toContain("guide/build.md");
    // ...but still present in the full `## Guide` dump.
    expect(section(txt, "## Guide")).toContain("](guide/build.md)");
  });
});

describe("library data block", () => {
  test("both llms.txt copies carry the paragraph in their header and the section before `## Guide`", () => {
    const site = buildLlmsTxt(SITE_TARGET);
    const pkg = buildLlmsTxt(PACKAGE_TARGET);
    for (const txt of [site, pkg]) {
      const paragraph = txt.indexOf(`\n${LIBRARY_DATA_PARAGRAPH}\n`);
      const heading = txt.indexOf("\n## Library data\n");
      expect(paragraph).toBeGreaterThan(0);
      expect(heading).toBeGreaterThan(paragraph);
      expect(txt.indexOf("\n## Guide\n")).toBeGreaterThan(heading);
    }
    expect(site.indexOf(LIBRARY_DATA_PARAGRAPH)).toBeGreaterThan(site.indexOf("\n> "));
    const keyDocs = pkg.indexOf("\n## Key docs for agents\n");
    expect(pkg.indexOf(LIBRARY_DATA_PARAGRAPH)).toBeLessThan(keyDocs);
    expect(pkg.indexOf("\n## Library data\n")).toBeGreaterThan(keyDocs);
  });

  test("both llms-full.txt copies carry the paragraph before `## Guide`", () => {
    for (const target of [SITE_TARGET, PACKAGE_TARGET]) {
      const full = buildLlmsFull(target);
      const paragraph = full.indexOf(`\n${LIBRARY_DATA_PARAGRAPH}\n`);
      expect(paragraph).toBeGreaterThan(0);
      expect(full.indexOf("\n## Guide\n")).toBeGreaterThan(paragraph);
    }
  });

  test("every library the paragraph names is in library data and sits in its own kind's clause", () => {
    const libraries = new Map(
      readLibraryData(newestDataFolder(LIBRARY_TYPES_DIR)).map((library) => [library.dir, library]),
    );
    expect(LIBRARY_DATA_EXAMPLES.length).toBeGreaterThan(0);
    for (const example of LIBRARY_DATA_EXAMPLES) {
      const library = libraries.get(example.repo);
      expect(library, example.repo).toBeDefined();
      const targets = example.kind === "luals" ? library?.luals : library?.authored;
      expect(targets?.length ?? 0, `${example.repo} as ${example.kind}`).toBeGreaterThan(0);
    }

    // A kind's clause runs from its phrase to the next kind's phrase, or to the paragraph's end.
    const kinds = Object.keys(LIBRARY_DATA_SOURCES) as LibraryDataExample["kind"][];
    const starts = kinds
      .map((kind) => {
        const phrase = LIBRARY_DATA_SOURCES[kind];
        const at = LIBRARY_DATA_PARAGRAPH.indexOf(phrase);
        expect(at, phrase).toBeGreaterThanOrEqual(0);
        expect(LIBRARY_DATA_PARAGRAPH.indexOf(phrase, at + 1), phrase).toBe(-1);
        return { kind, at };
      })
      .sort((a, b) => a.at - b.at);
    const clauses = starts.map(({ kind, at }, index) => ({
      kind,
      text: LIBRARY_DATA_PARAGRAPH.slice(at, starts[index + 1]?.at),
    }));
    for (const kind of kinds) {
      expect(
        LIBRARY_DATA_EXAMPLES.some((example) => example.kind === kind),
        kind,
      ).toBe(true);
    }
    for (const clause of clauses) {
      expect(codeSpans(clause.text).sort(), `the ${clause.kind} clause`).toEqual(
        LIBRARY_DATA_EXAMPLES.filter((example) => example.kind === clause.kind)
          .map((example) => example.name)
          .sort(),
      );
    }
  });

  test("each library data section links the catalog, every library site guide and the resolve section", () => {
    const libraryGuides = guides(LIBRARY_GUIDES_DIR);
    expect(libraryGuides.length).toBeGreaterThan(0);
    const libraryLinks = [
      `${LIBRARY_DOCS_URL}/`,
      ...libraryGuides.map((guide) => `${LIBRARY_DOCS_URL}${guide.route}`),
    ];
    const cases = [
      [SITE_TARGET, "/resolve#library-data"],
      [PACKAGE_TARGET, "guide/resolve.md#library-data"],
    ] as const;
    for (const [target, resolveLink] of cases) {
      const linked = linkDestinations(buildLlmsTxt(target), "Library data").sort();
      expect(linked).toEqual([...libraryLinks, resolveLink].sort());
    }
  });
});

describe("site target honors DOCS_BASE", () => {
  test("under a deploy base, every link is its root-hosted link with the base prefixed", () => {
    // The deploy contract (`deploy-docs.yml` serves under `/<repo>/`), written out
    // rather than through `joinBase`, the function under test.
    const DEPLOY_PREFIX = "/toolchain";
    const rootTxt = buildLlmsTxt(SITE_TARGET);
    const txt = buildLlmsTxt(artifactTarget({ DOCS_BASE: `${DEPLOY_PREFIX}/` }, PUBLIC_DIR));
    for (const heading of ["Guide", "API"]) {
      expect(linkDestinations(rootTxt, heading).length, heading).toBeGreaterThan(0);
    }
    const root = linkDestinations(rootTxt);
    const siteAbsolute = (destination: string) => /^\/(?!\/)/.test(destination);
    for (const destination of root) {
      expect(
        siteAbsolute(destination) || /^[a-z][a-z0-9+.-]*:/i.test(destination),
        destination,
      ).toBe(true);
      // A root link that already starts with the prefix segment would pass the
      // mapping below with the prefix doubled in the deployed copy.
      const prefixed =
        destination === DEPLOY_PREFIX ||
        (destination.startsWith(DEPLOY_PREFIX) &&
          ["/", "?", "#"].includes(destination.charAt(DEPLOY_PREFIX.length)));
      expect(prefixed, destination).toBe(false);
    }
    expect(linkDestinations(txt)).toEqual(
      root.map((destination) =>
        siteAbsolute(destination) ? `${DEPLOY_PREFIX}${destination}` : destination,
      ),
    );
    expect(txt).toContain(`](${DEPLOY_PREFIX}/resolve#library-data)`);
  });

  test("with no deploy base, the site copy links from the domain root", () => {
    const txt = buildLlmsTxt(artifactTarget({}, PUBLIC_DIR));
    expect(txt).toBe(buildLlmsTxt(SITE_TARGET));
    expect(txt).toContain("](/resolve#library-data)");
  });

  test("the package copy ignores the deploy base", () => {
    const txt = buildLlmsTxt(artifactTarget({ DOCS_BASE: "/toolchain/" }, DOCS_DIR));
    expect(txt).toBe(buildLlmsTxt(PACKAGE_TARGET));
    expect(txt).toContain("](guide/resolve.md#library-data)");
  });
});

describe("llms.txt coverage", () => {
  test("one Guide link per guide page, no page dropped", () => {
    const txt = buildLlmsTxt(SITE_TARGET);
    const guideLinks = section(txt, "## Guide").match(LINK) ?? [];
    const pages = listGuidePages(GUIDE_DIR);
    expect(guideLinks.length).toBe(pages.length);
    for (const page of pages) {
      expect(txt).toContain(`](${withBase(page.route)})`);
    }
  });

  test("the API section is non-empty", () => {
    const apiLinks = section(buildLlmsTxt(SITE_TARGET), "## API").match(LINK) ?? [];
    expect(apiLinks.length).toBeGreaterThan(0);
  });
});

// A guide whose series articles sort one way by slug and another by number, so
// a build that orders them by anything but their number reads them out of order.
const SERIES_GUIDE = (() => {
  const dir = mkdtempSync(join(tmpdir(), "llms-series-"));
  const files: Record<string, string> = {
    "README.md": "# Home\n\nThe fixture guide.\n",
    "resolve.md": "# Resolve\n\n## Library data\n",
    "s/README.md": "# The series\n\nSeries index body.\n",
    "s/01-zeta.md": "# Zeta article\n\nZeta body.\n",
    "s/02-alpha.md": "# Alpha article\n\nAlpha body.\n",
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
})();
afterAll(() => rmSync(SERIES_GUIDE, { recursive: true, force: true }));

describe("a guide series in the llms files", () => {
  test("llms.txt lists the series index, then its articles by number", () => {
    const links = section(buildLlmsTxt(SITE_TARGET, SERIES_GUIDE), "## Guide").match(LINK) ?? [];
    const series = links.filter((link) => link.includes("(/s"));
    expect(series).toEqual(["- [S](/s)", "- [Zeta](/s/zeta)", "- [Alpha](/s/alpha)"]);
  });

  test("the package llms.txt links each series page by its file under guide/", () => {
    const links = section(buildLlmsTxt(PACKAGE_TARGET, SERIES_GUIDE), "## Guide").match(LINK) ?? [];
    expect(links.filter((link) => link.includes("(guide/s/"))).toEqual([
      "- [S](guide/s/README.md)",
      "- [Zeta](guide/s/01-zeta.md)",
      "- [Alpha](guide/s/02-alpha.md)",
    ]);
  });

  test("llms-full.txt inlines the series index, then its articles by number", () => {
    const corpus = guideCorpus(buildLlmsFull(SITE_TARGET, SERIES_GUIDE));
    const order = ["### The series", "### Zeta article", "### Alpha article"].map((heading) =>
      corpus.indexOf(heading),
    );
    expect(order.every((at) => at !== -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe("llms-full.txt is the full guide text", () => {
  test("inlines a known guide-page heading, not just the index", () => {
    // agent-runbooks.md's `## Verify...` section shifts +2 to `####` when inlined.
    expect(buildLlmsFull(SITE_TARGET)).toContain("#### Verify against the real API surface");
  });

  test("omits `llms-full: false` pages — no tutorial body", () => {
    expect(buildLlmsFull(SITE_TARGET)).not.toContain("## 05 — The board script");
  });
});

describe("llms-full.txt strips web chrome from inlined guide bodies", () => {
  test("no shields.io badge or logo image survives (package target)", () => {
    const full = buildLlmsFull(PACKAGE_TARGET);
    expect(full).not.toContain("img.shields.io");
    expect(full).not.toContain("defold-typescript logo");
  });

  test("no shields.io badge survives (site target)", () => {
    expect(buildLlmsFull(SITE_TARGET)).not.toContain("img.shields.io");
  });

  test("each page's heading tree nests under `## Guide` (title -> `###`)", () => {
    const full = buildLlmsFull(SITE_TARGET);
    const corpus = guideCorpus(full);
    expect(full).toContain("## Guide"); // structural header unchanged
    // init.md's `# Init` title now sits one level under `## Guide`,
    // and its `## A destination is required` section one deeper still.
    expect(corpus).toContain("### Init");
    expect(corpus).toContain("#### A destination is required");
    // no page title or section stays flat at the structural `##` level.
    expect(corpus).not.toContain("\n# Init\n");
    expect(corpus).not.toContain("\n## Init\n");
  });

  test("code-fence `# ` comments are left intact, never shifted", () => {
    // agent-runbooks.md inlines JSON event samples whose lines open with `# `.
    expect(buildLlmsFull(SITE_TARGET)).toContain('# {"command":"build"');
  });

  test("the chrome strip does not leak into the llms.txt link map", () => {
    for (const target of [PACKAGE_TARGET, SITE_TARGET]) {
      const txt = buildLlmsTxt(target);
      expect(txt).not.toContain("img.shields.io");
    }
    // the index guide is still linked (repo-local path on the package copy).
    expect(buildLlmsTxt(PACKAGE_TARGET)).toContain("](guide/README.md)");
  });
});

describe("stripGuideChrome", () => {
  test("drops a linked-image badge line", () => {
    const input = "# T\n\n[![npm](https://img.shields.io/x)](https://npmjs.com/y)\n\nbody";
    expect(stripGuideChrome(input)).toBe("### T\n\nbody");
  });

  test("drops a standalone image line including a `#attr` src", () => {
    const input = "# T\n\n![logo alt](logo-ver-classic.png#max-width=200)\n\nbody";
    expect(stripGuideChrome(input)).toBe("### T\n\nbody");
  });

  test("shifts the whole heading tree by two levels, preserving relative depth", () => {
    const input = "# Title\n\n## Section\n\n### Sub\n\ntext";
    expect(stripGuideChrome(input)).toBe("### Title\n\n#### Section\n\n##### Sub\n\ntext");
  });

  test("leaves heading-like lines inside code fences untouched", () => {
    const input = "# T\n\n```md\n# a comment\n## Which surface\n```";
    const out = stripGuideChrome(input);
    expect(out.startsWith("### T\n")).toBe(true);
    expect(out).toContain("\n# a comment\n");
    expect(out).toContain("\n## Which surface\n");
    expect(out).not.toContain("### a comment");
    expect(out).not.toContain("#### Which surface");
  });

  test("inline-code backticks in prose do not open a phantom fence", () => {
    // A paragraph that quotes a fence inline (e.g. ```` ```lua ````) is not a
    // code block; a real heading after it must still shift.
    const bt = "`";
    const prose = `${bt.repeat(4)} ${bt.repeat(3)}lua ${bt.repeat(4)} fence talk`;
    const input = `# T\n\n${prose}\n\n## Real Section`;
    const out = stripGuideChrome(input);
    expect(out).toContain(prose); // prose preserved verbatim
    expect(out).toContain("#### Real Section"); // heading still shifted
  });

  test("caps shifted heading depth at H6", () => {
    const input = "# T\n\n##### Deep";
    expect(stripGuideChrome(input)).toBe("### T\n\n###### Deep");
  });

  test("collapses leading blanks and 3+ blank-line runs left by removals", () => {
    const input = "\n\n# T\n\n\n\nbody";
    expect(stripGuideChrome(input)).toBe("### T\n\nbody");
  });
});

describe("llms.txt still links excluded pages", () => {
  test("the tutorial stays in the link map", () => {
    expect(buildLlmsTxt(SITE_TARGET)).toContain(`](${withBase("/tetris-tutorial")})`);
  });
});

describe("llms-full ## API serializes the Combined projection", () => {
  const api = section(buildLlmsFull(SITE_TARGET), "## API");

  test("emits authoritative, declaration-backed signatures (no ref-doc token drift)", () => {
    expect(api).toContain("### compute");
    // the curated shape the drift audit fixed, straight from api-signatures.json
    expect(api).toContain(
      "set_blend_weights(url: SceneComponentAddress | Url, weights?: number[]): void;",
    );
  });

  test("tags each entry with compact machine-readable availability, only when not all-tracked", () => {
    expect(api).toContain(`[since ${NEWEST_VERSION}]`);
    expect(api).toContain(`[through ${OLDEST_VERSION}]`);
    // a universally-present symbol carries a bare signature with no availability tag
    expect(api).toMatch(/^- [^\n[]*;$/m);
  });

  test("prints every generated arm with its entry's availability tag", () => {
    const combined = loadCombinedSurface(TYPES_DIR);
    const misses: string[] = [];
    let taggedOverloads = 0;
    for (const ns of combined.namespaces) {
      const start = api.indexOf(`### ${ns.namespace}\n`);
      const end = api.indexOf("\n### ", start + 1);
      const lines = new Set(
        start === -1 ? [] : api.slice(start, end === -1 ? undefined : end).split("\n"),
      );
      for (const entry of ns.entries) {
        if (!entry.authoritativeSignature || entry.authoredArms) continue;
        const tag = compactAvailability(entry);
        const signatures = llmsSignaturesForEntry(entry);
        if (signatures.length > 1 && tag) taggedOverloads++;
        for (const signature of signatures) {
          if (entry.elementArms?.some((arm) => arm.signature === signature)) continue;
          const line = tag ? `- ${signature} ${tag}` : `- ${signature}`;
          if (!lines.has(line)) misses.push(`${ns.namespace}: ${line}`);
        }
      }
    }
    expect(misses).toEqual([]);
    expect(taggedOverloads).toBeGreaterThan(0);
  });

  test("lists every type each tracked version declares as a whole untagged line under its namespace", () => {
    const signatures = loadSignaturesArtifact(TYPES_DIR);
    const combined = loadCombinedSurface(TYPES_DIR);
    const [newest = {}, ...older] = TRACKED_VERSIONS.map(
      (version) => signatures.versions[version] ?? {},
    );
    const universal = Object.keys(newest).filter(
      (key) =>
        key.split("\u0000")[1] === "TYPEDEF" &&
        older.every((perSymbol) => perSymbol[key] !== undefined),
    );
    expect(universal.length).toBeGreaterThan(0);
    const missing: string[] = [];
    for (const key of universal) {
      const namespace = key.split("\u0000")[0] as string;
      const entry = combined.namespaces
        .find((ns) => ns.namespace === namespace)
        ?.entries.find((candidate) => symbolIdentityKey(candidate.identity) === key);
      const start = api.indexOf(`### ${namespace}\n`);
      const end = api.indexOf("\n### ", start + 1);
      const lines = api.slice(start, end === -1 ? undefined : end).split("\n");
      const [signature] = entry ? llmsSignaturesForEntry(entry) : [];
      if (start === -1 || signature === undefined || !lines.includes(`- ${signature}`)) {
        missing.push(key.split("\u0000").join(" ").trim());
      }
    }
    expect(missing).toEqual([]);
  });

  test("keeps the version-independent namespaces (lua-stdlib, global types) covered", () => {
    expect(api).toContain("### string");
    expect(api).toContain("### Vector3");
  });

  test("emits members as the public identity-name inner form, never the emitter alias", () => {
    // A reserved-name variable prints its public name, not the `const _null` binding.
    expect(api).toContain("- json.null: unknown");
    expect(api).not.toContain("const _null");
    // A branded constant is qualified with its namespace.
    expect(api).toContain(
      '- b2d.body.B2_DYNAMIC_BODY: number & { readonly __brand: "b2d.body.B2_DYNAMIC_BODY" }',
    );
    // Function lines keep their full `function …;` declaration verbatim.
    expect(api).toMatch(/^- function [^\n]*;/m);
  });

  test("lists every arm the shipped b2d_shape.d.ts declares under ### b2d.shape", () => {
    const declared = readFileSync(join(TYPES_DIR, "generated", "b2d_shape.d.ts"), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("function "));
    expect(declared.length).toBeGreaterThan(0);
    const full = section(buildLlmsFull(PACKAGE_TARGET), "## API");
    const start = full.indexOf("### b2d.shape\n");
    expect(start).toBeGreaterThan(-1);
    const end = full.indexOf("\n### ", start + 1);
    const items = full
      .slice(start, end === -1 ? undefined : end)
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2));
    const missing = declared.filter(
      (arm) => !items.some((item) => item === arm || item.startsWith(`${arm} [`)),
    );
    expect(missing).toEqual([]);
  });
});

describe("llms.txt ## API engine links come from the Combined surface", () => {
  const combinedNamespaces = () =>
    loadCombinedSurface(TYPES_DIR).namespaces.map((n) => n.namespace);
  const engineLinkTargets = (txt: string) =>
    (section(txt, "## API").match(LINK) ?? []).map((line) =>
      line.replace(/^- \[.*\]\((.*)\)$/, "$1"),
    );

  test("every Combined engine namespace is linked at its canonical /api/<ns> route", () => {
    const site = buildLlmsTxt(SITE_TARGET);
    const targets = new Set(engineLinkTargets(site));
    for (const ns of combinedNamespaces()) {
      expect(targets.has(withBase(`/api/${ns}`))).toBe(true);
      expect(targets.has(withBase(`/api/combined/${ns}`))).toBe(false);
    }
  });

  test("the package engine anchors resolve to a real `### <namespace>` in llms-full.txt", () => {
    const full = buildLlmsFull(PACKAGE_TARGET);
    const txt = buildLlmsTxt(PACKAGE_TARGET);
    for (const ns of ["gui", "b2d.body", "globals"]) {
      expect(txt).toContain(`](llms-full.txt#${ns})`);
      expect(full).toContain(`\n### ${ns}\n`);
    }
  });

  test("lua-stdlib and global-type links stay present under both targets", () => {
    for (const target of [SITE_TARGET, PACKAGE_TARGET]) {
      const api = section(buildLlmsTxt(target), "## API");
      expect(api).toContain("[string]("); // lua-stdlib
      expect(api).toContain("[Vector3]("); // global-type
    }
  });

  test("llms-full tags a signature-transition arm with [signature transition]", () => {
    const api = section(buildLlmsFull(SITE_TARGET), "## API");
    expect(api).toContain("[signature transition]");
    expect(api).toMatch(/add_mount\([^\n]*\[through 1\.12\.4\] \[signature transition\]/);
  });

  test("llms-full tags a verified deprecation with [deprecated since 1.13.0]", () => {
    const api = section(buildLlmsFull(SITE_TARGET), "## API");
    expect(api).toMatch(/reset_constant\([^\n]*\[deprecated since 1\.13\.0\]/);
  });

  test("the llms-full preamble documents the Combined-vs-exact-vs-.defold-types routing contract", () => {
    const full = buildLlmsFull(SITE_TARGET);
    // unprefixed canonical routes are Combined; each exact version carries its prefix
    expect(full).toContain("/api/<namespace>");
    expect(full).toContain("/api/defold-<version>/<namespace>");
    // the materialized types remain the final callable truth
    expect(full).toContain(".defold-types/<surfaceId>/");
  });
});

describe("llms-full header carries the Combined-surface agent contract", () => {
  const full = buildLlmsFull(SITE_TARGET);
  const header = full.slice(0, full.indexOf("## Guide"));

  test("enumerates the tracked versions", () => {
    for (const version of TRACKED_VERSIONS) expect(header).toContain(version);
  });

  test("instructs agents to resolve the target, filter by availability, and trust .defold-types", () => {
    expect(header).toContain("resolve");
    expect(header).toContain("Availability");
    expect(header).toContain(".defold-types/");
  });

  test("names every tag category compactAvailability may emit", () => {
    expect(header).toContain("[since X]");
    expect(header).toContain("[through X]");
    expect(header).toContain("[X–Y]");
    expect(header).toContain("[versions: …]");
    expect(header).toContain("[signature transition]");
    expect(header).toContain("[deprecated since X]");
    expect(header).toContain("[replaced by namespace.symbol]");
    expect(header).toContain("[Box2D: …]");
  });

  test("defines the no-tag meaning, tag coexistence, and exact-signature scope", () => {
    expect(header).toContain("No tag means");
    expect(header).toContain("every tracked version");
    expect(header).toContain("coexist");
    expect(header).toContain("exact signature");
  });
});

describe("no duplicated version-merge logic", () => {
  test("the builder serializes the shared Combined projection rather than re-merging surfaces", () => {
    const source = readFileSync(join(import.meta.dir, "build-llms.ts"), "utf8");
    // structural guard: the ## API dump is fed by the one shared projection loader
    expect(source).toContain("loadCombinedSurface");
    // and it does not re-derive the availability matrix on its own
    expect(source).not.toContain("deriveAvailabilityMatrix");
  });
});

describe("src/ source-root footnote in the corpus", () => {
  for (const [name, target] of [
    ["package", PACKAGE_TARGET],
    ["site", SITE_TARGET],
  ] as const) {
    test(`the ${name} target defines the note exactly once, before the guide`, () => {
      const full = buildLlmsFull(target);
      const definitions = full
        .split("\n")
        .filter((line) => line.startsWith(`${SRC_ROOT_FOOTNOTE_LINE.slice(0, 12)}`));
      expect(definitions).toEqual([SRC_ROOT_FOOTNOTE_LINE]);
      expect(full.indexOf(SRC_ROOT_FOOTNOTE_LINE)).toBeLessThan(full.indexOf("## Guide\n"));
    });

    test(`the ${name} target keeps the inlined references, all after the definition`, () => {
      const full = buildLlmsFull(target);
      const corpus = guideCorpus(full);
      const references = corpus.split(`[^${SRC_ROOT_FOOTNOTE_ID}]`).length - 1;
      expect(references).toBeGreaterThan(1);
      expect(full.indexOf(SRC_ROOT_FOOTNOTE_LINE)).toBeLessThan(
        full.indexOf(`[^${SRC_ROOT_FOOTNOTE_ID}]`, full.indexOf("## Guide\n")),
      );
    });
  }
});

describe("llms API section line shape", () => {
  const full = buildLlmsFull(PACKAGE_TARGET);
  const api = section(full, "## API");

  // Every symbol form is its own list item. A multi-arm authored override folded
  // into one value would splice arms 2..n in as bare continuation lines, which an
  // agent reads as prose rather than as callable signatures.
  test("every non-blank API line is a list item or a heading", () => {
    const stray = api
      .split("\n")
      .filter((line) => line.trim() !== "")
      .filter((line) => !line.startsWith("- ") && !line.startsWith("#"));
    expect(stray).toEqual([]);
  });

  test("a multi-arm authored symbol contributes one item per arm, once", () => {
    const store = JSON.parse(
      readFileSync(join(TYPES_DIR, "signatures", "msg.json"), "utf8"),
    ) as Record<string, { signatures: string[] }>;
    const arms = store["msg.url"]?.signatures ?? [];
    expect(arms.length).toBeGreaterThan(1);
    // Three ref-doc identities share this one authored arm set: the corpus must
    // carry it once, not once per identity.
    for (const arm of arms) {
      const occurrences = api.split("\n").filter((line) => line.startsWith(`- ${arm}`)).length;
      expect({ arm, occurrences }).toEqual({ arm, occurrences: 1 });
    }
  });
});

describe("llms-full.txt withholds the overloads the declarations withhold", () => {
  const full = buildLlmsFull(PACKAGE_TARGET);
  const start = full.indexOf("### b2d.body\n");
  const end = full.indexOf("\n### ", start + 1);
  const lines = full.slice(start, end === -1 ? undefined : end).split("\n");

  test("b2d.body lists one table-form line per withheld name and no handle form", () => {
    expect(start).not.toBe(-1);
    const fixture = lines.filter((line) => /\bcreate_fixture\(/.test(line));
    const massData = lines.filter((line) => /\bset_mass_data\(/.test(line));
    expect(fixture).toHaveLength(1);
    expect(fixture[0]).toContain("definition: { shape:");
    expect(massData).toHaveLength(1);
    expect(massData[0]).toContain("data: b2d.MassData");
    for (const line of lines) {
      expect(line).not.toContain('Opaque<"b2Shape">, density');
      expect(line).not.toContain('data: Opaque<"b2MassData">');
    }
  });
});

describe("llms-full.txt tags each authored arm with its own availability", () => {
  const api = section(buildLlmsFull(PACKAGE_TARGET), "## API").split("\n");
  const combined = loadCombinedSurface(TYPES_DIR);
  const signatures = loadSignaturesArtifact(TYPES_DIR);
  // Each authored arm and the versions whose `api-signatures.json` fold declares
  // it, read from the artifact rather than from the projection the corpus uses.
  // An authored arm opens with its FQN, so its text names one function.
  const armVersions = new Map<string, { fqn: string; versions: string[] }>();
  for (const version of combined.versions) {
    for (const [key, declaration] of Object.entries(signatures.versions[version] ?? {})) {
      const [, kind, fqn = ""] = key.split("\u0000");
      if (kind !== "FUNCTION" || !OVERLOAD_COVERED_SKIPS.has(fqn)) continue;
      for (const arm of declaration.split("\n")) {
        const seen = armVersions.get(arm) ?? { fqn, versions: [] };
        if (!seen.versions.includes(version)) seen.versions.push(version);
        armVersions.set(arm, seen);
      }
    }
  }
  const entryFor = (fqn: string) =>
    combined.namespaces
      .flatMap((ns) => ns.entries)
      .find((entry) => entry.identity.kind === "FUNCTION" && entry.identity.name === fqn);

  test("each authored arm line ends with its own span tag, or none when universal", () => {
    expect(armVersions.size).toBeGreaterThan(0);
    for (const [arm, { fqn, versions }] of armVersions) {
      const entry = entryFor(fqn);
      if (entry === undefined) throw new Error(`no Combined entry for ${fqn}`);
      const tag = compactAvailability({
        ...entry,
        label: availabilityLabel(versions, combined.versions),
        transition: false,
      });
      const lines = api.filter((line) => line === `- ${arm}` || line.startsWith(`- ${arm} [`));
      expect({ arm, lines }).toEqual({ arm, lines: [tag ? `- ${arm} ${tag}` : `- ${arm}`] });
      expect(lines[0]).not.toContain("[signature transition]");
    }
    expect(
      [...armVersions.values()].some((arm) => arm.versions.length < combined.versions.length),
    ).toBe(true);
  });

  test("the gui.set removal arm reads [since <its store since>]", () => {
    const store = combined.signatureStore?.["gui.set"];
    const gate = store?.since?.findIndex((since) => since !== null) ?? -1;
    const removal = store?.signatures[gate] as string;
    expect(removal).toContain("value: undefined");
    expect(api).toContain(`- ${removal} [since ${store?.since?.[gate]}]`);
  });
});

describe("llms-full.txt tags each Box2D backend form with its own availability", () => {
  const api = section(buildLlmsFull(PACKAGE_TARGET), "## API").split("\n");
  const combined = loadCombinedSurface(TYPES_DIR);
  const signatures = loadSignaturesArtifact(TYPES_DIR);
  const entries = combined.namespaces.flatMap((ns) => ns.entries);
  const backendEntries = entries.filter((entry) => entry.armElements !== undefined);
  const backendFqns = new Set(backendEntries.map((entry) => entry.identity.name));
  // The tagged list items carrying one declaration line.
  const itemsFor = (line: string) =>
    api.filter((item) => item === `- ${line}` || item.startsWith(`- ${line} [`));

  test("each backend line ends with the span of the versions declaring it", () => {
    expect(backendEntries.length).toBe(5);
    let narrower = false;
    for (const entry of backendEntries) {
      const key = symbolIdentityKey(entry.identity);
      for (const line of entry.authoritativeSignature.split("\n")) {
        if (line.trim() === "") continue;
        // Read straight from the artifact, not from the projection the corpus uses.
        const armVersions = combined.versions.filter((version) =>
          signatures.versions[version]?.[key]?.split("\n").includes(line),
        );
        if (armVersions.length < entry.availableIn.length) narrower = true;
        const tag = compactAvailability({
          ...entry,
          label: availabilityLabel(armVersions, combined.versions),
          transition: false,
        });
        expect({ line, items: itemsFor(line) }).toEqual({
          line,
          items: [tag ? `- ${line} ${tag}` : `- ${line}`],
        });
      }
    }
    expect(narrower).toBe(true);
  });

  test("every other identity of those queries keeps its own tag", () => {
    const others = entries.filter(
      (entry) => backendFqns.has(entry.identity.name) && entry.armElements === undefined,
    );
    expect(others.length).toBeGreaterThan(0);
    for (const entry of others) {
      const [line = "", ...rest] = entry.authoritativeSignature
        .split("\n")
        .filter((arm) => arm.trim() !== "");
      expect(rest).toEqual([]);
      const tag = compactAvailability(entry);
      expect({ line, items: itemsFor(line) }).toEqual({
        line,
        items: [tag ? `- ${line} ${tag}` : `- ${line}`],
      });
    }
  });
});
