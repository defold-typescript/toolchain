import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isExternalUrl, LIBRARY_DOCS_URL } from "@defold-typescript/docs-render/base";
import { processDocsMarkdown } from "@defold-typescript/docs-render/docs-markdown";
import {
  type Heading,
  hastHeadings,
  outlineHeadings,
} from "@defold-typescript/docs-render/headings";
import { renderCanonicalApiPage } from "@defold-typescript/docs-render/toolchain-page";
import { apiVersions } from "@defold-typescript/docs-render/toolchain-surface";
import type { Folder, Item, Node, Root } from "fumadocs-core/page-tree";
import type { TOCItemType } from "fumadocs-core/toc";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SERIES_GROUPS, SERIES_PAGES } from "../../app/lib/__fixtures__/guide-series";
import { versionNamespaceAtom } from "../../app/lib/api-content";
import { apiRouteSet, apiStaticPaths } from "../../app/lib/api-routes";
import { CANONICAL_SURFACE } from "../../app/lib/api-surface-pref";
import { groupRouteSet } from "../../app/lib/group-routes";
import { listGuidePages } from "../../app/lib/guide-loader";
import { API_GROUP_ROUTE, buildNav, type NavCategory, type NavLink } from "../../app/lib/nav";
import { SeriesCards } from "../components/series-cards";
import {
  apiCanonicalHref,
  apiSurfaceConfig,
  guidePage as findGuidePage,
  guideOutline,
  landingFooterItems,
  linkTabs,
  navCategories,
  outline,
  pagerFooterItems,
  pageTree,
  seriesIndexArticles,
  surfaceTrees,
} from "./site";

const TYPES_DIR = join(import.meta.dir, "../../../types");
const GUIDE_DIR = join(import.meta.dir, "../../../docs/guide");

// Newest first, so a version's window is itself and every id after it.
const VERSION_IDS = apiVersions(TYPES_DIR).map((version) => version.id);
const ENGINE = new Set(VERSION_IDS.flatMap((id) => versionNamespaceAtom(id, TYPES_DIR)));
const trees = surfaceTrees(TYPES_DIR, listGuidePages(GUIDE_DIR));

function windowNamespaces(versionId: string): Set<string> {
  return new Set(
    VERSION_IDS.slice(VERSION_IDS.indexOf(versionId)).flatMap((id) =>
      versionNamespaceAtom(id, TYPES_DIR),
    ),
  );
}

function rootFolders(tree: Root): Folder[] {
  return tree.children.filter((node): node is Folder => node.type === "folder");
}

function apiFolder(tree: Root): Folder {
  const folder = rootFolders(tree).find((node) => node.name === "API");
  if (!folder) throw new Error("the tree has no API root folder");
  return folder;
}

function leaves(nodes: Node[]): Item[] {
  return nodes.flatMap((node) => {
    if (node.type === "page") return [node];
    if (node.type === "folder")
      return [...(node.index ? [node.index] : []), ...leaves(node.children)];
    return [];
  });
}

function namespaceOf(url: string): string {
  return url.split("/").pop() ?? "";
}

// A group's landing page shares its last segment with a namespace (`/api/group/globals`
// and `/api/globals`), so it is set aside before matching namespaces.
function engineLeaves(tree: Root): Item[] {
  return leaves(apiFolder(tree).children).filter(
    (item) => !item.url.startsWith(`${API_GROUP_ROUTE}/`) && ENGINE.has(namespaceOf(item.url)),
  );
}

function otherApiLeaves(tree: Root): string[] {
  return leaves(apiFolder(tree).children)
    .filter((item) => !ENGINE.has(namespaceOf(item.url)))
    .map((item) => item.url);
}

function guideFolders(tree: Root): Folder[] {
  return rootFolders(tree).filter((node) => node.name !== "API");
}

describe("surfaceTrees", () => {
  test("holds a canonical tree and one tree per tracked version", () => {
    expect(Object.keys(trees).sort()).toEqual([CANONICAL_SURFACE, ...VERSION_IDS].sort());
  });

  test("the canonical tree links every engine namespace un-prefixed", () => {
    const canonical = trees[CANONICAL_SURFACE] as Root;
    const items = engineLeaves(canonical);
    expect(new Set(items.map((item) => namespaceOf(item.url)))).toEqual(ENGINE);
    for (const item of items) expect(item.url).toBe(`/api/${namespaceOf(item.url)}`);
  });

  test("a version's tree links its window's engine namespaces under that version and drops the rest", () => {
    const oldest = VERSION_IDS[VERSION_IDS.length - 1] as string;
    const owned = windowNamespaces(oldest);
    // The committed corpus gained namespaces after its oldest version, so the
    // oldest tree has something to drop.
    expect(owned.size).toBeLessThan(ENGINE.size);

    for (const versionId of VERSION_IDS) {
      const tree = trees[versionId] as Root;
      const items = engineLeaves(tree);
      expect(new Set(items.map((item) => namespaceOf(item.url)))).toEqual(
        windowNamespaces(versionId),
      );
      for (const item of items) {
        expect(item.url).toBe(`/api/${versionId}/${namespaceOf(item.url)}`);
      }
      expect(apiFolder(tree).index?.url).toBe(`/api/${versionId}`);
    }
  });

  test("every group folder opens its own landing page, in every tree", () => {
    const groupFolder = (tree: Root, name: string) =>
      rootFolders(tree)
        .flatMap((root) => root.children)
        .find((node): node is Folder => node.type === "folder" && node.name === name);
    for (const tree of Object.values(trees)) {
      expect(groupFolder(tree, "Tutorials")?.index?.url).toBe("/guides/tutorial");
      expect(groupFolder(tree, "Defold")?.index?.url).toBe("/api/group/defold");
    }
  });

  test("guide pages and version-independent API pages are the same in every tree", () => {
    const canonical = trees[CANONICAL_SURFACE] as Root;
    for (const versionId of VERSION_IDS) {
      const tree = trees[versionId] as Root;
      expect(guideFolders(tree)).toEqual(guideFolders(canonical));
      expect(otherApiLeaves(tree)).toEqual(otherApiLeaves(canonical));
    }
    expect(otherApiLeaves(canonical).length).toBeGreaterThan(0);
  });
});

describe("linkTabs", () => {
  test("puts each category that leaves the site, and only those, in the top row", () => {
    const tabs = linkTabs(navCategories(TYPES_DIR, listGuidePages(GUIDE_DIR)));
    expect(tabs.map((tab) => tab.url)).toEqual([LIBRARY_DOCS_URL]);
  });
});

describe("landingFooterItems", () => {
  const guides = listGuidePages(GUIDE_DIR);
  const nav = navCategories(TYPES_DIR, guides);
  // A category whose route leaves the site has no landing page here.
  const landings = nav.filter((category) => category.route && !isExternalUrl(category.route));
  // A group landing page links back to its category landing, a static route of its own.
  const builtRoutes = new Set([
    ...guides.map((page) => page.route),
    ...apiRouteSet(TYPES_DIR),
    ...groupRouteSet(nav),
    ...landings.map((category) => category.route as string),
  ]);

  function linkLabels(links: NavLink[]): Map<string, string> {
    const labels = new Map<string, string>();
    const visit = (link: NavLink) => {
      if (link.route) labels.set(link.route, link.label);
      for (const child of link.children ?? []) visit(child);
    };
    for (const link of links) visit(link);
    return labels;
  }

  function firstNavPage(links: NavLink[]): { name: string; url: string } | undefined {
    for (const link of links) {
      if (link.route) return { name: link.label, url: link.route };
      const nested = firstNavPage(link.children ?? []);
      if (nested) return nested;
    }
    return undefined;
  }

  test("covers more than one landing", () => {
    expect(landings.length).toBeGreaterThan(1);
  });

  test("each landing's next page is the first page of its own section", () => {
    for (const category of landings) {
      const first = firstNavPage(category.links);
      expect(first).toBeDefined();
      expect(landingFooterItems(category.id, nav).next).toEqual(first);
    }
  });

  test("the first landing has no previous page, and each other one goes back into the section before it", () => {
    for (const category of landings) {
      const { previous } = landingFooterItems(category.id, nav);
      const index = nav.indexOf(category);
      if (index === 0) {
        expect(previous).toBeUndefined();
        continue;
      }
      const before = linkLabels((nav[index - 1] as NavCategory).links);
      expect(previous).toBeDefined();
      expect(before.get(previous?.url ?? "")).toBe(previous?.name);
    }
  });

  test("links only pages the site builds", () => {
    for (const category of landings) {
      const { previous, next } = landingFooterItems(category.id, nav);
      for (const item of [previous, next]) {
        if (item) expect(builtRoutes.has(item.url)).toBe(true);
      }
    }
  });

  test("a group landing page steps from its category landing into its own first page", () => {
    const tutorials = pagerFooterItems("/guides/tutorial", nav);
    expect(tutorials.previous?.url).toBe("/guides");
    expect(tutorials.next?.url).toBe("/tetris-tutorial");
    for (const route of groupRouteSet(nav)) {
      const { previous, next } = pagerFooterItems(route, nav);
      for (const item of [previous, next]) {
        if (item) expect(builtRoutes.has(item.url)).toBe(true);
      }
    }
  });
});

const goPage = await renderCanonicalApiPage("go", TYPES_DIR);
if (goPage === undefined) throw new Error("namespace go missing from the canonical surface");
const goToc = outline(outlineHeadings(hastHeadings(goPage.hast)));

// Raw HTML parsed by the pipeline's `rehype-raw`, as every page's headings are.
async function outlineOf(html: string): Promise<Heading[]> {
  return outlineHeadings(hastHeadings((await processDocsMarkdown(html, { routePrefix: "" })).hast));
}

function entry(items: TOCItemType[], url: string): TOCItemType {
  const found = items.find((item) => item.url === url);
  if (!found) throw new Error(`no outline entry links ${url}`);
  return found;
}

const markupOf = (item: TOCItemType) =>
  renderToStaticMarkup(createElement(Fragment, null, item.title));

describe("outline", () => {
  test("an overloaded symbol's entry reads its signature in its syntax colors with the overload count, then its chips", () => {
    const markup = markupOf(entry(goToc, "#goget"));
    const TOKEN =
      '<span style="--shiki-light:#[0-9A-F]{6};--shiki-dark:#[0-9A-F]{6}(;font-weight:600)?">';
    const signature = markup.match(
      new RegExp(
        `^<span class="shiki outline-signature">${TOKEN}go\\.</span>${TOKEN}get</span>${TOKEN}\\(</span>` +
          `<span class="api-overload-count">\\d+ overloads</span>${TOKEN}\\)</span></span>`,
      ),
    )?.[0];
    expect(signature).toBeDefined();
    const chips = markup.slice(signature?.length);
    expect(chips.match(/class="api-badge-dot[^"]*"/g)).toEqual([
      'class="api-badge-dot api-badge-dot--changed"',
    ]);
    expect(chips).toMatch(/^<span class="api-badge-dot api-badge-dot--changed"[^>]*>C<\/span>$/);
    expect(chips).toContain('aria-label="Changed"');
  });

  test("a heading with no badge and no chips is its plain text", () => {
    expect(entry(goToc, "#functions").title).toBe("Functions");
  });

  test("an overload heading with no highlighted token reads its text with the overload count in place", async () => {
    const html =
      '<h3 id="f"><code>f(<span class="api-overload-count" data-toc-text="...">2 overloads</span>)</code></h3>';
    expect(markupOf(entry(outline(await outlineOf(html)), "#f"))).toBe(
      'f(<span class="api-overload-count">2 overloads</span>)',
    );
  });

  test("a chip the server emitted inactive starts hidden in the outline", async () => {
    const html =
      '<h3 id="f"><code>f()</code><span class="api-badge-dot api-badge-dot--new" aria-label="New" title="New" style="display:none">N</span><span class="api-badge-dot api-badge-dot--changed" aria-label="Changed" title="Changed">C</span></h3>';
    const markup = markupOf(entry(outline(await outlineOf(html)), "#f"));
    expect(markup).toMatch(
      /<span class="api-badge-dot api-badge-dot--new"[^>]*display:none[^>]*>N/,
    );
    expect(markup).not.toMatch(
      /<span class="api-badge-dot api-badge-dot--changed"[^>]*display:none[^>]*>C/,
    );
  });
});

const guidePage = await processDocsMarkdown(
  "# Tetris\n\n## 04 — Define the tetrominoes: `src/pieces.ts`\n\n### How **a** _shape_ is ~~built~~\n\n### Plain\n\nText.[^1]\n\n[^1]: A note.\n",
  { routePrefix: "" },
);

describe("guideOutline", () => {
  const items = guideOutline(guidePage);

  test("lists the page's H2 to H4 headings, leaving out the hidden footnotes heading", () => {
    expect(items.map((item) => item.depth)).toEqual([2, 3, 3]);
    expect(items.map((item) => item.url)).not.toContain("#footnote-label");
  });

  test("an entry keeps its heading's inline code, bold, italic and struck text", () => {
    expect(items.map(markupOf)).toEqual([
      "<span>04 — Define the tetrominoes: <code>src/pieces.ts</code></span>",
      "<span>How <strong>a</strong> <em>shape</em> is <del>built</del></span>",
      "Plain",
    ]);
  });
});

describe("apiCanonicalHref", () => {
  const { defaultVersionId } = apiSurfaceConfig(TYPES_DIR);
  const routes = apiRouteSet(TYPES_DIR);

  test("points only the default version's namespace pages at their bare route", () => {
    const { versioned } = apiStaticPaths(TYPES_DIR);
    expect(versioned.some(([version]) => version === defaultVersionId)).toBe(true);
    expect(versioned.some(([version]) => version !== defaultVersionId)).toBe(true);
    for (const [version, namespace] of versioned) {
      const href = apiCanonicalHref(`/api/${version}/${namespace}`, TYPES_DIR);
      expect(href).toBe(version === defaultVersionId ? `/api/${namespace}` : null);
    }
  });

  test("points the default version's index at /api, and leaves other routes alone", () => {
    expect(apiCanonicalHref(`/api/${defaultVersionId}`, TYPES_DIR)).toBe("/api");
    expect(apiCanonicalHref("/build", TYPES_DIR)).toBeNull();
    expect(apiCanonicalHref("/api/go", TYPES_DIR)).toBeNull();
  });

  test("names only routes the site builds", () => {
    const candidates = ["/api", ...[...routes].filter((route) => route.startsWith("/api/"))];
    for (const route of candidates) {
      const href = apiCanonicalHref(route, TYPES_DIR);
      if (href !== null) expect(routes.has(href)).toBe(true);
    }
  });
});

describe("guide series routes", () => {
  test("an article is found by its series and slug, never by its slug alone", () => {
    expect(findGuidePage("s/first", SERIES_PAGES)?.file).toBe("s/01-first.md");
    expect(findGuidePage("s", SERIES_PAGES)?.file).toBe("s/README.md");
    expect(findGuidePage("first", SERIES_PAGES)).toBeUndefined();
  });

  test("a series index lists its articles in number order, and no other page lists any", () => {
    const articlesOf = (slug: string) => {
      const page = findGuidePage(slug, SERIES_PAGES);
      if (!page) throw new Error(`no fixture page ${slug}`);
      return seriesIndexArticles(page, SERIES_PAGES).map((article) => article.route);
    };
    expect(articlesOf("s")).toEqual(["/s/first", "/s/second"]);
    expect(articlesOf("s/first")).toEqual([]);
    expect(articlesOf("after")).toEqual([]);
  });

  test("a series index shows a card per article, under its sidebar label, linking to it", () => {
    const index = findGuidePage("s", SERIES_PAGES);
    if (!index) throw new Error("no fixture series index");
    const html = renderToStaticMarkup(
      createElement(SeriesCards, { articles: seriesIndexArticles(index, SERIES_PAGES) }),
    );
    expect([...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1])).toEqual([
      "/s/first",
      "/s/second",
    ]);
    expect(html).toContain("Opening `move`");
    expect(html).toContain("Second");
  });

  test("the sidebar shows a series as a folder that opens on its index and holds its articles", () => {
    const nav = buildNav(
      SERIES_PAGES,
      { globals: [], globalTypes: [], luaStdlib: [], engine: [] },
      SERIES_GROUPS,
    );
    const folders = (nodes: Node[]): Folder[] =>
      nodes.flatMap((node) => (node.type === "folder" ? [node, ...folders(node.children)] : []));
    const series = folders(pageTree(nav).children).find((folder) => folder.index?.url === "/s");
    expect(series?.children.map((node) => (node.type === "page" ? node.url : node.type))).toEqual([
      "/s/first",
      "/s/second",
    ]);
  });
});
