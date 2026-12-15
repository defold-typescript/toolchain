import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { LIBRARY_DOCS_URL } from "@defold-typescript/docs-render/base";
import { SERIES_GROUPS, SERIES_PAGES } from "./__fixtures__/guide-series";
import type { GuidePage } from "./guide";
import { listGuidePages } from "./guide-loader";
import {
  API_GROUP_ROUTE,
  activeCategoryId,
  buildNav,
  findGroup,
  GUIDE_GROUP_ROUTE,
  groupIds,
  type NavCategory,
  type NavLink,
} from "./nav";

const GUIDE_DIR = join(import.meta.dir, "../../../../packages/docs/guide");

function realPages(): GuidePage[] {
  return listGuidePages(GUIDE_DIR);
}

const GLOBALS = [{ label: "globals", route: "/api/globals" }];
const GLOBAL_TYPES = [
  { label: "Vector3", route: "/api/Vector3" },
  { label: "Hash", route: "/api/Hash" },
];
const LUA_STDLIB = [
  { label: "base", route: "/api/base" },
  { label: "bit", route: "/api/bit" },
];
const ENGINE = [
  { label: "camera", route: "/api/camera" },
  { label: "go", route: "/api/go" },
];

function fullNav() {
  return buildNav(realPages(), {
    globals: GLOBALS,
    globalTypes: [],
    luaStdlib: LUA_STDLIB,
    engine: ENGINE,
  });
}

describe("the Libraries entry", () => {
  const libraries = () => fullNav().find((c) => c.id === "libraries");

  test("links out to the library docs site and holds no pages", () => {
    expect(libraries()?.label).toBe("Libraries");
    expect(libraries()?.route).toBe(LIBRARY_DOCS_URL);
    expect(libraries()?.links).toEqual([]);
  });

  test("is never the active category", () => {
    const nav = fullNav();
    expect(activeCategoryId("/api/go", nav)).toBe("api");
    expect(activeCategoryId("/libraries", nav)).toBeUndefined();
    expect(activeCategoryId(LIBRARY_DOCS_URL, nav)).toBeUndefined();
    expect(activeCategoryId(`${LIBRARY_DOCS_URL}/api/monarch`, nav)).toBeUndefined();
  });
});

describe("buildNav", () => {
  test("returns the top-level categories in declared order with declared labels", () => {
    const nav = fullNav();
    expect(nav.map((c) => c.id)).toEqual(["get-started", "guides", "api", "libraries"]);
    expect(nav.map((c) => c.label)).toEqual(["Get started", "Guides", "API", "Libraries"]);
  });

  test("has no lua-stdlib category and links the API category to its index", () => {
    const nav = fullNav();
    expect(nav.find((c) => c.id === "lua-stdlib")).toBeUndefined();
    expect(nav.find((c) => c.id === "api")?.route).toBe("/api");
  });

  test("links the Get started category to its landing so its root node is selectable", () => {
    const nav = fullNav();
    expect(nav.find((c) => c.id === "get-started")?.route).toBe("/get-started");
  });

  test("every guide and reference group carries the subtitle its landing shows", () => {
    const nav = buildNav(realPages(), {
      globals: GLOBALS,
      globalTypes: GLOBAL_TYPES,
      luaStdlib: LUA_STDLIB,
      engine: ENGINE,
    });
    const guides = nav.find((c) => c.id === "guides")?.links ?? [];
    expect(guides.find((group) => group.label === "CLI")?.subtitle).toBe(
      "The command-line verbs you run day to day.",
    );
    const reference = nav.find((c) => c.id === "api")?.links ?? [];
    expect(reference.map((group) => group.label)).toEqual([
      "Globals",
      "Global types",
      "Lua Standard",
      "Defold",
    ]);
    for (const group of [...guides, ...reference]) {
      if (group.children) expect(group.subtitle?.length).toBeGreaterThan(0);
    }
  });

  test("reference links are three group headers in order, each opening its own landing page", () => {
    const reference = fullNav().find((c) => c.id === "api");
    expect(reference?.links.map((l) => l.label)).toEqual(["Globals", "Lua Standard", "Defold"]);
    expect(reference?.links.map((l) => l.route)).toEqual([
      "/api/group/globals",
      "/api/group/lua-standard",
      "/api/group/defold",
    ]);
    for (const header of reference?.links ?? []) {
      expect(header.children?.length).toBeGreaterThan(0);
    }
  });

  test("places a populated Global types group between Globals and Lua Standard", () => {
    const nav = buildNav(realPages(), {
      globals: GLOBALS,
      globalTypes: GLOBAL_TYPES,
      luaStdlib: LUA_STDLIB,
      engine: ENGINE,
    });
    const reference = nav.find((c) => c.id === "api");
    expect(reference?.links.map((l) => l.label)).toEqual([
      "Globals",
      "Global types",
      "Lua Standard",
      "Defold",
    ]);
    const group = reference?.links.find((l) => l.label === "Global types");
    expect(group?.route).toBe("/api/group/global-types");
    expect(group?.children?.map((c) => c.route)).toEqual(["/api/Vector3", "/api/Hash"]);
  });

  test("omits a group header entirely when its namespace list is empty", () => {
    const nav = buildNav(realPages(), {
      globals: [],
      globalTypes: [],
      luaStdlib: LUA_STDLIB,
      engine: ENGINE,
    });
    const reference = nav.find((c) => c.id === "api");
    expect(reference?.links.map((l) => l.label)).toEqual(["Lua Standard", "Defold"]);
  });

  test("each group holds exactly its namespaces, round-tripping order, route, and labelHtml", () => {
    const reference = fullNav().find((c) => c.id === "api");
    const byLabel = (label: string) => reference?.links.find((l) => l.label === label);

    expect(byLabel("Globals")?.children?.map((c) => c.route)).toEqual(["/api/globals"]);
    expect(byLabel("Lua Standard")?.children?.map((c) => c.route)).toEqual([
      "/api/base",
      "/api/bit",
    ]);
    expect(byLabel("Defold")?.children?.map((c) => c.route)).toEqual(["/api/camera", "/api/go"]);

    const defold = byLabel("Defold");
    expect(defold?.children?.map((c) => c.label)).toEqual(["camera", "go"]);
    expect(defold?.children?.every((c) => typeof c.labelHtml === "string")).toBe(true);
  });

  test("engine leaves carry the supplied Namespace.badgeHtml; a bare namespace leaves it unset", () => {
    const nav = buildNav(realPages(), {
      globals: GLOBALS,
      globalTypes: [],
      luaStdlib: LUA_STDLIB,
      engine: [
        { label: "camera", route: "/api/camera", badgeHtml: "<span>PILL</span>" },
        { label: "go", route: "/api/go" },
      ],
    });
    const defold = nav.find((c) => c.id === "api")?.links.find((l) => l.label === "Defold");
    expect(defold?.children?.find((c) => c.label === "camera")?.badgeHtml).toBe(
      "<span>PILL</span>",
    );
    expect(defold?.children?.find((c) => c.label === "go")?.badgeHtml).toBeUndefined();
  });

  test("non-engine reference leaves never gain a badgeHtml", () => {
    const api = fullNav().find((c) => c.id === "api");
    const globals = api?.links.find((l) => l.label === "Globals");
    const lua = api?.links.find((l) => l.label === "Lua Standard");
    for (const leaf of [...(globals?.children ?? []), ...(lua?.children ?? [])]) {
      expect(leaf.badgeHtml).toBeUndefined();
    }
  });

  test("places every guide page route in exactly one category", () => {
    const pages = realPages();
    const nav = buildNav(pages, {
      globals: [],
      globalTypes: [],
      luaStdlib: [],
      engine: [],
    });
    // Guide leaves are nested under group headers, so the collector recurses
    // into children instead of reading category.links alone. A group's own
    // route is its landing page, not a guide page.
    const guideRoutes: string[] = [];
    const collect = (links: NavLink[]) => {
      for (const link of links) {
        if (link.route && !findGroup(nav, link.route)) guideRoutes.push(link.route);
        if (link.children) collect(link.children);
      }
    };
    for (const category of nav) collect(category.links);
    expect(new Set(guideRoutes).size).toBe(guideRoutes.length);
    expect(new Set(guideRoutes)).toEqual(new Set(pages.map((p) => p.route)));
  });

  test("links the Guides category to its /guides landing route", () => {
    const guides = fullNav().find((c) => c.id === "guides");
    expect(guides?.route).toBe("/guides");
  });

  test("names each group's landing page by its id under its category's group route, and finds the group back", () => {
    const nav = fullNav();
    expect(groupIds(nav, GUIDE_GROUP_ROUTE)).toEqual([
      "tutorial",
      "typescript",
      "core-concepts",
      "cli",
      "toolchain-workflow",
      "project-configuration",
      "migration",
      "releases",
    ]);
    expect(groupIds(nav, API_GROUP_ROUTE)).toEqual(["globals", "lua-standard", "defold"]);
    expect(findGroup(nav, "/guides/tutorial")?.group.label).toBe("Tutorials");
    expect(findGroup(nav, "/api/group/defold")?.category.id).toBe("api");
    // A series index holds children too, but it is a guide page, not a group.
    expect(findGroup(nav, "/defold-gotchas")).toBeUndefined();
  });

  test("a group's landing page belongs to its own category's tab", () => {
    const nav = fullNav();
    expect(activeCategoryId("/guides/cli", nav)).toBe("guides");
    expect(activeCategoryId("/api/group/defold", nav)).toBe("api");
  });

  test("nests the Guides pages under eight group headers in learning order, each opening its own landing page", () => {
    const nav = buildNav(realPages(), {
      globals: [],
      globalTypes: [],
      luaStdlib: [],
      engine: [],
    });
    const guides = nav.find((c) => c.id === "guides");
    expect(guides?.links.map((l) => l.label)).toEqual([
      "Tutorials",
      "TypeScript",
      "Core concepts",
      "CLI",
      "Toolchain & workflow",
      "Project configuration",
      "Migration",
      "Releases",
    ]);
    expect(guides?.links.map((l) => l.route)).toEqual([
      "/guides/tutorial",
      "/guides/typescript",
      "/guides/core-concepts",
      "/guides/cli",
      "/guides/toolchain-workflow",
      "/guides/project-configuration",
      "/guides/migration",
      "/guides/releases",
    ]);
    for (const header of guides?.links ?? []) {
      expect(header.children?.length).toBeGreaterThan(0);
    }
    const byLabel = (label: string) => guides?.links.find((l) => l.label === label);
    expect(byLabel("Tutorials")?.children?.map((c) => c.route)).toEqual([
      "/tetris-tutorial",
      "/vectors-tutorial",
      "/state-machines-tutorial",
      "/entity-systems-tutorial",
      "/defold-gotchas",
    ]);
    expect(byLabel("TypeScript")?.children?.map((c) => c.route)).toEqual([
      "/typescript-vs-lua",
      "/typescript-gotchas",
      "/data-structures",
      "/lua-table-constructs",
    ]);
    expect(byLabel("Core concepts")?.children?.map((c) => c.route)).toEqual([
      "/script-lifecycle",
      "/messages",
      "/script-state",
      "/vector-math",
      "/editor-scripts",
      "/state-machines",
      "/entity-systems",
      "/ecs-and-hsm",
    ]);
    expect(byLabel("CLI")?.children?.map((c) => c.route)).toEqual([
      "/init",
      "/init-agents",
      "/upgrade",
      "/set-target",
      "/watch",
      "/reload",
      "/build",
      "/run",
      "/bob",
      "/wall",
      "/resolve",
      "/scene-types",
      "/view",
      "/library",
    ]);
    expect(byLabel("Toolchain & workflow")?.children?.map((c) => c.route)).toEqual([
      "/transpile-diagnostics",
      "/debugging",
      "/agent-runbooks",
      "/helper-scripts",
      "/testing",
      "/terminal-output",
    ]);
    expect(byLabel("Project configuration")?.children?.map((c) => c.route)).toEqual([
      "/pinning-defold-target",
      "/upgrading",
      "/upgrading-defold-versions",
      "/extensions",
      "/shipping-library-types",
    ]);
    expect(byLabel("Migration")?.children?.map((c) => c.route)).toEqual([
      "/api-docs-vs-ts-defold",
      "/migrating-from-ts-defold",
    ]);
    expect(byLabel("Releases")?.children?.map((c) => c.route)).toEqual(["/changelog"]);
  });

  test("the retired per-version upgrade slug survives nowhere in the tree", () => {
    const routes: string[] = [];
    for (const category of fullNav()) {
      for (const link of category.links) {
        if (link.route !== undefined) routes.push(link.route);
        for (const child of link.children ?? []) {
          if (child.route !== undefined) routes.push(child.route);
        }
      }
    }
    expect(routes).toContain("/upgrading-defold-versions");
    expect(routes).not.toContain("/upgrading-to-defold-1-13-0");
  });

  test("maps the index page to / under Get started, labeled Overview", () => {
    const nav = fullNav();
    const getStarted = nav.find((c) => c.id === "get-started");
    const overview = getStarted?.links.find((l) => l.route === "/");
    expect(overview?.label).toBe("Overview");
  });

  test("gives Get started a Changelog shortcut that stays out of its page links", () => {
    const nav = fullNav();
    const getStarted = nav.find((c) => c.id === "get-started");
    expect(getStarted?.shortcuts?.map((l) => [l.label, l.route])).toEqual([
      ["Changelog", "/changelog"],
    ]);
    expect(getStarted?.links.some((l) => l.route === "/changelog")).toBe(false);
    expect(activeCategoryId("/changelog", nav)).toBe("guides");
    for (const category of nav) {
      if (category.id !== "get-started") expect(category.shortcuts).toBeUndefined();
    }
  });

  test("appends an unmapped page to the fallback (guides) category rather than dropping it", () => {
    const synthetic: GuidePage = {
      file: "brand-new-topic.md",
      slug: "brand-new-topic",
      route: "/brand-new-topic",
      isIndex: false,
      includeInLlmsFull: true,
    };
    const nav = buildNav([...realPages(), synthetic], {
      globals: [],
      globalTypes: [],
      luaStdlib: [],
      engine: [],
    });
    const guides = nav.find((c) => c.id === "guides");
    const hit = guides?.links.find((l) => l.route === "/brand-new-topic");
    expect(hit).toBeDefined();
    expect(hit?.label).toBe("Brand New Topic");
  });
});

const NO_REFERENCE = { globals: [], globalTypes: [], luaStdlib: [], engine: [] };

function tutorials(nav: NavCategory[]): NavLink | undefined {
  return nav.find((c) => c.id === "guides")?.links.find((l) => l.label === "Tutorials");
}

describe("guide series in the nav", () => {
  test("a series in a group is its index link with its articles nested in number order", () => {
    const group = tutorials(buildNav(SERIES_PAGES, NO_REFERENCE, SERIES_GROUPS));
    expect(group?.children?.map((link) => link.route)).toEqual(["/s", "/after"]);
    const series = group?.children?.[0];
    expect(series?.label).toBe("S");
    expect(series?.children?.map((link) => link.route)).toEqual(["/s/first", "/s/second"]);
  });

  test("an article is labeled by its toc-title, else by its slug without the series", () => {
    const series = tutorials(buildNav(SERIES_PAGES, NO_REFERENCE, SERIES_GROUPS))?.children?.[0];
    expect(series?.children?.map((link) => link.label)).toEqual(["Opening move", "Second"]);
    expect(series?.children?.[0]?.labelHtml).toBe("Opening <code>move</code>");
  });

  test("a series no group lists joins the fallback category whole, its articles never alone", () => {
    const nav = buildNav(SERIES_PAGES, NO_REFERENCE, []);
    const guides = nav.find((c) => c.id === "guides");
    expect(guides?.links.map((link) => link.route).sort()).toEqual(["/after", "/s"]);
    const series = guides?.links.find((link) => link.route === "/s");
    expect(series?.children?.map((link) => link.route)).toEqual(["/s/first", "/s/second"]);
  });
});

describe("linkFor toc-title rendering", () => {
  function navLinkFor(page: GuidePage): NavLink | undefined {
    const nav = buildNav([...realPages(), page], {
      globals: [],
      globalTypes: [],
      luaStdlib: [],
      engine: [],
    });
    for (const category of nav) {
      const hit = category.links.find((l) => l.route === page.route);
      if (hit) return hit;
    }
    return undefined;
  }

  test("uses a plain tocTitle verbatim for both label and labelHtml", () => {
    const page: GuidePage = {
      file: "add-typescript.md",
      slug: "add-typescript",
      route: "/add-typescript",
      isIndex: false,
      includeInLlmsFull: true,
      tocTitle: "Add TypeScript",
    };
    const link = navLinkFor(page);
    expect(link?.label).toBe("Add TypeScript");
    expect(link?.labelHtml).toBe("Add TypeScript");
  });

  test("strips backticks for label and renders inline code for labelHtml", () => {
    const page: GuidePage = {
      file: "x.md",
      slug: "x",
      route: "/x",
      isIndex: false,
      includeInLlmsFull: true,
      tocTitle: "API docs vs `ts-defold-types`",
    };
    const link = navLinkFor(page);
    expect(link?.label).toBe("API docs vs ts-defold-types");
    expect(link?.labelHtml).toContain("<code>ts-defold-types</code>");
  });

  test("falls back to humanize / Overview when tocTitle is absent", () => {
    const page: GuidePage = {
      file: "brand-new-topic.md",
      slug: "brand-new-topic",
      route: "/brand-new-topic",
      isIndex: false,
      includeInLlmsFull: true,
    };
    const link = navLinkFor(page);
    expect(link?.label).toBe("Brand New Topic");
    expect(link?.labelHtml).toBe("Brand New Topic");

    const nav = fullNav();
    const overview = nav.flatMap((c) => c.links).find((l) => l.route === "/");
    expect(overview?.label).toBe("Overview");
    expect(overview?.labelHtml).toBe("Overview");
  });
});

describe("activeCategoryId", () => {
  const nav = fullNav();

  test("resolves a guide route to its owning category", () => {
    expect(activeCategoryId("/debugging", nav)).toBe("guides");
  });

  test("resolves the /guides landing route to guides via the category route", () => {
    expect(activeCategoryId("/guides", nav)).toBe("guides");
  });

  test("resolves the tutorial route to guides now that it nests under Guides", () => {
    expect(activeCategoryId("/tetris-tutorial", nav)).toBe("guides");
  });

  test("resolves engine and lua-stdlib API subpaths to api via a child route", () => {
    expect(activeCategoryId("/api/base", nav)).toBe("api");
    expect(activeCategoryId("/api/camera", nav)).toBe("api");
    expect(activeCategoryId("/api/globals", nav)).toBe("api");
  });

  test("resolves the API index and versioned API routes to api via the category route", () => {
    expect(activeCategoryId("/api", nav)).toBe("api");
    expect(activeCategoryId("/api/defold-1.9.8/label", nav)).toBe("api");
  });

  test("resolves the versioned API index route to api", () => {
    expect(activeCategoryId("/api/defold-1.9.8", nav)).toBe("api");
  });

  test("resolves an unmatched dotted-slug API route to api via the /api fallback", () => {
    expect(activeCategoryId("/api/persist.persist", nav)).toBe("api");
  });

  test("the /api fallback does not fire for non-api routes", () => {
    expect(activeCategoryId("/debugging", nav)).toBe("guides");
    expect(activeCategoryId("/no-such-page", nav)).toBeUndefined();
  });

  test("resolves the index route to get-started by exact match", () => {
    expect(activeCategoryId("/", nav)).toBe("get-started");
  });
});
