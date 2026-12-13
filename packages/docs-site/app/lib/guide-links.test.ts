import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { processDocsMarkdown } from "@defold-typescript/docs-render/docs-markdown";
import { parseFrontmatter } from "@defold-typescript/docs-render/frontmatter";
import { guideFiles } from "@defold-typescript/docs-render/guide-files";
import { buildSymbolIndex } from "@defold-typescript/docs-render/symbol-index";
import {
  apiVersionAxis,
  canonicalApiPages,
  windowedApiPages,
} from "@defold-typescript/docs-render/toolchain-surface";
import { versionsWithDiskFixtures } from "@defold-typescript/docs-render/toolchain-surface-loader";
import { resolveVersionWindow } from "@defold-typescript/docs-render/version-window";
import { toHtml } from "hast-util-to-html";
import { apiRouteSet } from "./api-routes";
import { renderGuidePage } from "./content";
import { listGuidePages } from "./guide-loader";
import { articleRouteConfig, guideRouteConfig } from "./guide-routes";

const GUIDE_DIR = join(import.meta.dir, "../../../../packages/docs/guide");
const FIXTURES = join(import.meta.dir, "__fixtures__");
// `api-content`'s own TYPES_DIR is cwd-relative, which resolves differently under
// root `bun test` than under the docs-site build, so the dirs are passed in.
const REAL_TYPES_DIR = join(import.meta.dir, "../../../types");
const REAL_ROUTES_DIR = join(import.meta.dir, "../../src/pages");

// Heading ids are read back out of the rendered page rather than recomputed
// here: the docs pipeline's heading slugger is the only thing that decides what
// a guide anchor resolves to (it slugifies and suffixes duplicates). Re-deriving that mapping in the test would put a second
// model of production between an authored `#anchor` and the id it must match.
const HEADING_ID_RE = /<h[1-6][^>]*\sid="([^"]+)"/g;

// Fenced code shows link syntax as sample text; those targets are illustrations,
// not links the reader can follow.
function stripFences(markdown: string): string {
  const out: string[] = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*(> )?(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) out.push(line);
  }
  return out.join("\n");
}

function linkTargets(markdown: string): string[] {
  return [...stripFences(markdown).matchAll(/\]\(([^)]+)\)/g)].map(
    (m) => (m[1] ?? "").trim().split(/\s+/)[0] ?? "",
  );
}

function isApiRoute(target: string): boolean {
  return target === "/api" || target.startsWith("/api/");
}

// Absolute routes have no on-disk counterpart under the guide directory, so the
// file/anchor walk below cannot speak to them. They are checked instead against
// the routes the site really emits — `/api/...` against `apiRouteSet`, the
// rest against `staticRoutes` — and stay exempt when no route sets are supplied.
// `apiRouteSet` is built from the same static paths the API route files hand
// Waku, so a namespace that stops being built reds the links pointing at it
// rather than shipping a 404.
function isExempt(target: string, checkRoutes: boolean): boolean {
  if (/^https?:\/\//.test(target) || target.startsWith("mailto:")) return true;
  if (!target.startsWith("/")) return false;
  return !checkRoutes;
}

// Every `route#anchor` a symbol heading carries on the canonical and versioned
// API pages, read from the symbol index those pages' tooltips and cross-links
// use. Each page is indexed on its own because a canonical page and its versioned
// copies share symbol keys, and one index would keep only the last route per key.
export function emittedApiAnchors(typesDir: string): Set<string> {
  const pages = canonicalApiPages(typesDir);
  const axis = apiVersionAxis(typesDir);
  for (const version of versionsWithDiskFixtures(typesDir)) {
    const window = resolveVersionWindow(axis, version.id, null);
    if (window) pages.push(...windowedApiPages(window, typesDir));
  }
  const anchors = new Set<string>();
  for (const page of pages) {
    for (const { route } of Object.values(buildSymbolIndex([page]))) {
      if (route.includes("#")) anchors.add(route);
    }
  }
  return anchors;
}

// Waku routes by file, so the top level of `src/pages` is the static route table: each file
// is the page at its own name, `index` is `/`, a leading `_` is a layout rather
// than a page, and a bracketed name takes its paths from its `getConfig`. The
// guide's two, `[slug].tsx` and `[slug]/[article].tsx`, re-export the configs in
// `guide-routes.ts`, so the guide routes here are the paths those configs build,
// and a link to a page no route builds reds. `api.tsx` lands in this set too,
// but no `/api…` target is ever looked up in it: those dispatch to `apiRouteSet`.
export function staticRoutes(routesDir: string, guideDir: string): Set<string> {
  const routes = new Set<string>();
  for (const file of readdirSync(routesDir)) {
    if (!file.endsWith(".tsx")) continue;
    const name = file.slice(0, -".tsx".length);
    if (name.startsWith("_") || name.includes("[")) continue;
    routes.add(name === "index" ? "/" : `/${name}`);
  }
  const pages = listGuidePages(guideDir);
  for (const slug of guideRouteConfig(pages).staticPaths) routes.add(`/${slug}`);
  for (const segments of articleRouteConfig(pages).staticPaths) {
    routes.add(`/${segments.join("/")}`);
  }
  return routes;
}

interface RouteSets {
  api: Set<string>;
  /** The `route#anchor` symbol headings an `/api` fragment may name. */
  apiAnchors: Set<string>;
  static: Set<string>;
  /** The tracked version ids a `?since=` window bound may name. */
  versions: Set<string>;
}

type Renderer = (dir: string, file: string) => Promise<string>;

/** Markdown straight through the pipeline, with none of the per-page transforms. */
const bareRenderer: Renderer = async (dir, file) =>
  toHtml(
    (
      await processDocsMarkdown(parseFrontmatter(readFileSync(join(dir, file), "utf8")).body, {
        routePrefix: "",
      })
    ).hast,
  );

// The site does not render every page the same way: the changelog gets its tag
// dates and the index gets its `Overview` h1, and both change the ids those
// pages emit. Resolving an authored `#anchor` against the bare render would
// check ids the reader never sees.
function siteRenderer(dir: string): Renderer {
  const pages = new Map(listGuidePages(dir).map((page) => [page.file, page]));
  return async (renderDir, file) => {
    const page = pages.get(file);
    if (!page) throw new Error(`no guide page for ${file}`);
    return toHtml((await renderGuidePage(renderDir, page)).hast);
  };
}

async function pageAnchors(dir: string, file: string, render: Renderer): Promise<Set<string>> {
  const html = await render(dir, file);
  return new Set([...html.matchAll(HEADING_ID_RE)].map((m) => m[1] as string));
}

interface Broken {
  page: string;
  target: string;
  reason:
    | "missing file"
    | "unknown anchor"
    | "unknown api anchor"
    | "unknown api route"
    | "unknown route"
    | "unknown version bound";
}

interface CorpusReport {
  broken: Broken[];
  inspected: { page: string; target: string }[];
}

async function checkCorpus(
  dir: string,
  render: Renderer = bareRenderer,
  routes?: RouteSets,
): Promise<CorpusReport> {
  const pages = guideFiles(dir);
  const anchors = new Map<string, Set<string>>();
  for (const page of pages) anchors.set(page, await pageAnchors(dir, page, render));

  const broken: Broken[] = [];
  const inspected: { page: string; target: string }[] = [];
  for (const page of pages) {
    const markdown = readFileSync(join(dir, page), "utf8");
    for (const target of linkTargets(markdown)) {
      if (!target || isExempt(target, routes !== undefined)) continue;
      inspected.push({ page, target });
      // An absolute link names a rendered route, not a file, so this walk cannot
      // read its headings off a guide page. An `/api` fragment is resolved
      // against the symbol anchors the API pages emit; any other route's
      // fragment is left unchecked.
      if (routes !== undefined && target.startsWith("/")) {
        // `/api/<version>/<ns>?since=<version>` is the explicit-window URL the
        // range selector builds, so the query is split off the route before the
        // lookup and its bound is resolved against the tracked axis — a window
        // naming a version the site no longer ships is as dead as a dead route.
        const [pathAndQuery = "", ...fragmentParts] = target.split("#");
        const fragment = fragmentParts.join("#");
        const queryAt = pathAndQuery.indexOf("?");
        const route = queryAt === -1 ? pathAndQuery : pathAndQuery.slice(0, queryAt);
        const since =
          queryAt === -1 ? null : new URLSearchParams(pathAndQuery.slice(queryAt + 1)).get("since");
        if (isApiRoute(target)) {
          if (!routes.api.has(route)) {
            broken.push({ page, target, reason: "unknown api route" });
          } else if (since !== null && !routes.versions.has(since)) {
            broken.push({ page, target, reason: "unknown version bound" });
          } else if (fragment && !routes.apiAnchors.has(`${route}#${fragment}`)) {
            broken.push({ page, target, reason: "unknown api anchor" });
          }
        } else if (!routes.static.has(route)) {
          broken.push({ page, target, reason: "unknown route" });
        }
        continue;
      }
      // A relative target resolves from the linking page's own folder, as the
      // reader's browser and the site's link rewrite both resolve it, so a
      // series article's `../img/` and `./NN-<slug>.md` land where they point.
      const hash = target.indexOf("#");
      const path = hash === -1 ? target : target.slice(0, hash);
      const fragment = hash === -1 ? "" : target.slice(hash + 1);
      const targetPage = path === "" ? page : posix.join(posix.dirname(page), path);
      if (path !== "" && !existsSync(join(dir, targetPage))) {
        broken.push({ page, target, reason: "missing file" });
        continue;
      }
      // A fragment on a non-markdown target is a render directive, not an
      // anchor: `remarkGuideImages` reads `#max-width=` / `#mw=` off image links to
      // size them. Only a `.md` target's fragment names a heading.
      if (!fragment || !targetPage.endsWith(".md")) continue;
      const ids = anchors.get(targetPage);
      if (!ids?.has(fragment)) broken.push({ page, target, reason: "unknown anchor" });
    }
  }
  return { broken, inspected };
}

function format(broken: Broken[]): string {
  return broken.map((b) => `  ${b.page} -> ${b.target} (${b.reason})`).join("\n");
}

// The production path highlights every fence on every guide page; several tests
// read the same report, so it is rendered once.
const API_ROUTES = apiRouteSet(REAL_TYPES_DIR);
const STATIC_ROUTES = staticRoutes(REAL_ROUTES_DIR, GUIDE_DIR);
const TRACKED_VERSION_IDS = new Set(versionsWithDiskFixtures(REAL_TYPES_DIR).map((v) => v.id));
const API_ANCHORS = emittedApiAnchors(REAL_TYPES_DIR);
const siteReport = checkCorpus(GUIDE_DIR, siteRenderer(GUIDE_DIR), {
  api: API_ROUTES,
  apiAnchors: API_ANCHORS,
  static: STATIC_ROUTES,
  versions: TRACKED_VERSION_IDS,
});

describe("docs/guide link and anchor resolution", () => {
  test("every relative link target resolves to a file under the guide directory", async () => {
    const { broken } = await siteReport;
    const missing = broken.filter((b) => b.reason === "missing file");
    if (missing.length > 0) throw new Error(`unresolvable guide links:\n${format(missing)}`);
    expect(missing).toEqual([]);
  });

  test("every link fragment resolves to a heading the renderer really emits", async () => {
    const { broken } = await siteReport;
    const unknown = broken.filter((b) => b.reason === "unknown anchor");
    if (unknown.length > 0) throw new Error(`unresolvable guide anchors:\n${format(unknown)}`);
    expect(unknown).toEqual([]);
  });

  test("every /api link resolves to a route the API route files really emit", async () => {
    const { broken } = await siteReport;
    const unknown = broken.filter((b) => b.reason === "unknown api route");
    if (unknown.length > 0) throw new Error(`unresolvable api routes:\n${format(unknown)}`);
    expect(unknown).toEqual([]);
  });

  test("every /api fragment names a symbol heading the API pages really emit", async () => {
    const { broken, inspected } = await siteReport;
    const unknown = broken.filter((b) => b.reason === "unknown api anchor");
    if (unknown.length > 0) throw new Error(`unresolvable api anchors:\n${format(unknown)}`);
    expect(unknown).toEqual([]);
    expect(inspected.some((i) => isApiRoute(i.target) && i.target.includes("#"))).toBe(true);
  });

  // The anchor set is read off the symbol index for both page families a guide
  // can deep-link, so a versioned link is not judged against canonical anchors.
  test("the emitted anchor set spans canonical and versioned symbol headings", () => {
    const anchors = [...API_ANCHORS];
    expect(anchors.some((a) => /^\/api\/go#/.test(a))).toBe(true);
    expect(anchors.some((a) => /^\/api\/defold-\d+\.\d+\.\d+\/go#/.test(a))).toBe(true);
    expect(anchors.some((a) => /^\/api\/math#/.test(a))).toBe(true);
  });

  // Non-vacuity for the check above, at each route shape it has to understand: a
  // bare namespace, a versioned page, and a global type. Without this a narrowed
  // `isApiRoute` — or a guide that stopped linking the API at all — would leave
  // the check passing over nothing.
  test("the api guard inspected every route shape the guide actually links", async () => {
    const { inspected } = await siteReport;
    const api = inspected.filter((i) => isApiRoute(i.target)).map((i) => i.target);
    expect(api.length).toBeGreaterThan(20);
    expect(api.some((t) => /^\/api\/[a-z_]+$/.test(t))).toBe(true);
    expect(api.some((t) => /^\/api\/defold-\d+\.\d+\.\d+\//.test(t))).toBe(true);
    expect(api).toContain("/api/Vector3");
    // The explicit-window form the runbook documents, so the `since`-bound half
    // of the check above runs against the real corpus rather than over nothing.
    expect(api.some((t) => t.includes("?since="))).toBe(true);
  });

  // The emitted set is what the routes hand Waku as static paths, so it has to carry every
  // shape the guide links — asserted against the enumerators rather than a count,
  // which would drift with the corpus.
  test("the emitted route set spans the index, namespaces and versioned pages", () => {
    expect(API_ROUTES.has("/api")).toBe(true);
    expect(API_ROUTES.has("/api/combined")).toBe(true);
    expect(API_ROUTES.has("/api/go")).toBe(true);
    expect(API_ROUTES.has("/api/combined/go")).toBe(true);
    expect([...API_ROUTES].some((r) => /^\/api\/defold-\d+\.\d+\.\d+$/.test(r))).toBe(true);
    expect([...API_ROUTES].some((r) => /^\/api\/defold-\d+\.\d+\.\d+\/go$/.test(r))).toBe(true);
    // A library's page lives on the library docs site, so a link here to one
    // fails rather than lingers.
    expect(API_ROUTES.has("/api/monarch.monarch")).toBe(false);
  });

  test("every absolute link target resolves to a route the site really serves", async () => {
    const { broken } = await siteReport;
    const unknown = broken.filter((b) => b.reason === "unknown route");
    if (unknown.length > 0) throw new Error(`unresolvable guide routes:\n${format(unknown)}`);
    expect(unknown).toEqual([]);
  });

  // The static set is read off the route directory and the guide directory, so a
  // route file renamed or deleted without its links being fixed reds the check
  // above rather than shipping a 404.
  test("the static route set spans the route files and the guide pages", () => {
    expect(STATIC_ROUTES.has("/libraries")).toBe(false);
    expect(STATIC_ROUTES.has("/get-started")).toBe(true);
    expect(STATIC_ROUTES.has("/guides")).toBe(true);
    expect(STATIC_ROUTES.has("/")).toBe(true);
    expect(STATIC_ROUTES.has("/resolve")).toBe(true);
    // The catch-all and the renderer are not paths anyone can navigate to.
    expect(STATIC_ROUTES.has("/_renderer")).toBe(false);
    expect([...STATIC_ROUTES].some((r) => r.includes("["))).toBe(false);
  });

  test("the static route set tracks the route directory rather than a literal", () => {
    const routesDir = mkdtempSync(join(tmpdir(), "guide-routes-"));
    const guideDir = mkdtempSync(join(tmpdir(), "guide-pages-"));
    try {
      writeFileSync(join(routesDir, "changelog-archive.tsx"), "");
      writeFileSync(join(routesDir, "_renderer.tsx"), "");
      const routes = staticRoutes(routesDir, guideDir);
      expect(routes.has("/changelog-archive")).toBe(true);
      expect(routes.has("/search")).toBe(false);
      expect(routes.has("/_renderer")).toBe(false);
    } finally {
      rmSync(routesDir, { recursive: true, force: true });
      rmSync(guideDir, { recursive: true, force: true });
    }
  });

  test("the static route set takes the guide routes from the route configs", () => {
    const routes = staticRoutes(REAL_ROUTES_DIR, join(FIXTURES, "guide-links-series"));
    for (const route of ["/top", "/s", "/s/first", "/s/second"]) {
      expect(routes.has(route)).toBe(true);
    }
    expect(routes.has("/s/01-first")).toBe(false);
    expect(routes.has("/first")).toBe(false);
  });

  test("the guard actually inspected links across more than one page", async () => {
    const { inspected } = await siteReport;
    expect(inspected.length).toBeGreaterThan(0);
    expect(new Set(inspected.map((i) => i.page)).size).toBeGreaterThan(1);
    expect(inspected.some((i) => i.target.includes("#"))).toBe(true);
    expect(inspected.some((i) => i.target.startsWith("#"))).toBe(true);
  });

  test("the changelog's anchors are the dated ones the site emits, not the authored ones", async () => {
    const site = siteRenderer(GUIDE_DIR);
    const bare = await pageAnchors(GUIDE_DIR, "changelog.md", bareRenderer);
    const production = await pageAnchors(GUIDE_DIR, "changelog.md", site);

    expect(production).not.toEqual(bare);
    expect([...bare].some((id) => !production.has(id))).toBe(true);
  });

  test("the guide README's h1 anchor is the overridden one the site emits", async () => {
    const site = siteRenderer(GUIDE_DIR);
    const bare = await pageAnchors(GUIDE_DIR, "README.md", bareRenderer);
    const production = await pageAnchors(GUIDE_DIR, "README.md", site);

    expect(production).not.toEqual(bare);
    expect([...bare].some((id) => !production.has(id))).toBe(true);
  });

  test("a corpus resolved through the production render accepts only the ids it emits", async () => {
    const dir = join(FIXTURES, "guide-links-production");
    const { broken, inspected } = await checkCorpus(dir, siteRenderer(dir));

    expect(broken.map((b) => `${b.page} ${b.target} ${b.reason}`).sort()).toEqual([
      "page.md ./README.md#fixture-home unknown anchor",
      "page.md ./changelog.md#v999 unknown anchor",
    ]);
    expect(inspected.map((i) => i.target)).toContain("./changelog.md#v999---unreleased");
    expect(inspected.map((i) => i.target)).toContain("./README.md#overview");
  });

  test("a corpus with a dead file link and dead fragments reports each one", async () => {
    const { broken } = await checkCorpus(join(FIXTURES, "guide-links-broken"));
    expect(broken.map((b) => `${b.page} ${b.target} ${b.reason}`).sort()).toEqual([
      "alpha.md #not-a-heading unknown anchor",
      "alpha.md ./missing.md missing file",
      "beta.md ./alpha.md#absent unknown anchor",
    ]);
  });

  // The same corpus walked with a route set: each retired route is reported and
  // its live sibling is not, an `/api` fragment resolves against the symbol
  // anchors rather than a guide heading, and both halves stay opt-in. Driven by
  // synthetic sets so the case holds whatever the real corpus contains.
  test("a dead route is reported on both halves, and only when a route set is supplied", async () => {
    const dir = join(FIXTURES, "guide-links-broken");
    const routes = {
      api: new Set(["/api", "/api/live_module"]),
      apiAnchors: new Set(["/api/live_module#live_modulelive_symbol"]),
      static: new Set(["/libraries"]),
      versions: new Set<string>(),
    };
    const withRoutes = await checkCorpus(dir, bareRenderer, routes);
    expect(
      withRoutes.broken
        .filter((b) => b.reason === "unknown api route")
        .map((b) => `${b.page} ${b.target}`),
    ).toEqual(["alpha.md /api/retired.retired#some-symbol"]);
    expect(
      withRoutes.broken
        .filter((b) => b.reason === "unknown api anchor")
        .map((b) => `${b.page} ${b.target}`),
    ).toEqual(["alpha.md /api/live_module#not-a-symbol"]);
    expect(withRoutes.inspected.map((i) => i.target)).toContain(
      "/api/live_module#live_modulelive_symbol",
    );
    expect(
      withRoutes.broken
        .filter((b) => b.reason === "unknown route")
        .map((b) => `${b.page} ${b.target}`),
    ).toEqual(["alpha.md /retired-route"]);
    expect(withRoutes.inspected.map((i) => i.target)).toContain("/api/live_module");
    expect(withRoutes.inspected.map((i) => i.target)).toContain("/libraries");

    const withoutRoutes = await checkCorpus(dir);
    expect(withoutRoutes.broken.some((b) => b.reason === "unknown api route")).toBe(false);
    expect(withoutRoutes.broken.some((b) => b.reason === "unknown route")).toBe(false);
    expect(withoutRoutes.inspected.some((i) => i.target.startsWith("/"))).toBe(false);
  });

  test("a series page's links and images resolve from the page's own folder", async () => {
    const { broken, inspected } = await checkCorpus(join(FIXTURES, "guide-links-series"));
    expect(broken.map((b) => `${b.page} ${b.target} ${b.reason}`).sort()).toEqual([
      "s/01-first.md ../img/absent.svg missing file",
      "s/01-first.md ./02-second.md#absent unknown anchor",
    ]);
    const targets = inspected.map((i) => `${i.page} ${i.target}`);
    expect(targets).toContain("s/01-first.md ../img/present.svg");
    expect(targets).toContain("s/01-first.md ../top.md#top");
    expect(targets).toContain("s/02-second.md 01-first.md#first-article");
    expect(targets).toContain("top.md ./s/01-first.md#first-article");
  });

  test("the same walk over a sound corpus reports nothing", async () => {
    const { broken, inspected } = await checkCorpus(join(FIXTURES, "guide-links-sound"));
    expect(broken).toEqual([]);
    expect(inspected.length).toBeGreaterThan(0);
  });
});

// The window is a query, not a path segment, so a `?since=` link has to be split
// before the route lookup and its bound checked against the tracked axis. Driven
// by synthetic sets so the case holds whatever the real corpus contains.
describe("explicit-window links", () => {
  test("resolves the route and the `since` bound separately, reporting each failure on its own", async () => {
    const { broken, inspected } = await checkCorpus(
      join(FIXTURES, "guide-links-window"),
      bareRenderer,
      {
        api: new Set(["/api/defold-1.12.4/go"]),
        apiAnchors: new Set(["/api/defold-1.12.4/go#create"]),
        static: new Set<string>(),
        versions: new Set(["defold-1.12.4", "defold-1.12.0"]),
      },
    );
    expect(broken.map((b) => `${b.page} ${b.target} ${b.reason}`).sort()).toEqual([
      "page.md /api/defold-1.12.4/go?since=defold-9.9.9 unknown version bound",
      "page.md /api/defold-1.12.4/retired?since=defold-1.12.0 unknown api route",
    ]);
    // Both sound forms were walked, so the pass above is not a silent skip.
    expect(inspected.map((i) => i.target)).toContain("/api/defold-1.12.4/go?since=defold-1.12.0");
    expect(inspected.map((i) => i.target)).toContain(
      "/api/defold-1.12.4/go?since=defold-1.12.0#create",
    );
  });
});

// The CLI prints absolute links to the published guide, which no markdown walk
// above sees: each one is held to the same route set and rendered heading ids.
const CLI_SRC_DIR = join(import.meta.dir, "../../../cli/src");
const TOOLCHAIN_URL_RE =
  /https:\/\/defold-typescript\.github\.io\/toolchain(\/[\w./-]*)?(?:#([\w-]+))?/g;

interface ToolchainUrl {
  file: string;
  url: string;
  route: string;
  anchor?: string;
}

function cliToolchainUrls(dir: string): ToolchainUrl[] {
  const found: ToolchainUrl[] = [];
  for (const entry of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const file = entry.replaceAll("\\", "/");
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    for (const m of readFileSync(join(dir, file), "utf8").matchAll(TOOLCHAIN_URL_RE)) {
      const route = (m[1] ?? "").replace(/\/+$/, "") || "/";
      found.push({ file, url: m[0], route, ...(m[2] === undefined ? {} : { anchor: m[2] }) });
    }
  }
  return found;
}

describe("toolchain docs URLs in CLI source", () => {
  test("every one names a route the site serves and a heading its page emits", async () => {
    const urls = cliToolchainUrls(CLI_SRC_DIR);
    expect(urls.length).toBeGreaterThan(0);
    const render = siteRenderer(GUIDE_DIR);
    const fileByRoute = new Map(listGuidePages(GUIDE_DIR).map((page) => [page.route, page.file]));
    const broken: string[] = [];
    for (const { file, url, route, anchor } of urls) {
      if (!STATIC_ROUTES.has(route)) {
        broken.push(`${file}: ${url} (unknown route)`);
        continue;
      }
      if (anchor === undefined) continue;
      const page = fileByRoute.get(route);
      const anchors =
        page === undefined ? new Set<string>() : await pageAnchors(GUIDE_DIR, page, render);
      if (!anchors.has(anchor)) broken.push(`${file}: ${url} (unknown anchor)`);
    }
    expect(broken).toEqual([]);
  });
});
