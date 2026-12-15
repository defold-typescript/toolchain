import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { apiPages, libraryNavGroups, siteDirs } from "./api-content";
import { guides } from "./guides";
import { libraryFolderPages, libraryStaticPaths } from "./library-routes";
import { buildNav, GUIDES_ROUTE, type NavLink } from "./nav";

// Root `bun test` runs from the repo root, so the package directory is passed in.
const SITE_ROOT = join(import.meta.dir, "../..");
const REAL_DIRS = siteDirs(SITE_ROOT);
const GUIDE_DIR = join(SITE_ROOT, "guides");

const nav = buildNav(libraryNavGroups(apiPages(REAL_DIRS), REAL_DIRS), guides(GUIDE_DIR));

function folders(links: readonly NavLink[]): NavLink[] {
  return links.flatMap((link) => (link.children ? [link, ...folders(link.children)] : []));
}

// The routes the static build makes for folders, from the same paths each page's
// `getConfig` hands Waku.
function builtFolderRoutes(): Set<string> {
  const paths = libraryStaticPaths(REAL_DIRS, GUIDE_DIR);
  return new Set([
    GUIDES_ROUTE,
    ...paths.owners.map((owner) => `/libraries/${owner}`),
    ...paths.repos.map((segments) => `/libraries/${segments.join("/")}`),
  ]);
}

describe("library sidebar folders", () => {
  test("every folder opens its own page, and the build makes each one", () => {
    const all = folders(nav.flatMap((category) => category.links));
    expect(all.length).toBeGreaterThan(2);
    const built = builtFolderRoutes();
    for (const folder of all) {
      expect(folder.route, folder.label).toBeDefined();
      expect(built.has(folder.route ?? ""), `${folder.label} -> ${folder.route}`).toBe(true);
    }
    expect(new Set(all.map((folder) => folder.route)).size).toBe(all.length);
  });

  test("an owner's page holds a card for each library under its folder, and a repo's a card per module", () => {
    const pages = libraryFolderPages(REAL_DIRS);
    const pageByRoute = new Map(
      [...pages.owners, ...pages.repos].map((page) => [page.route, page]),
    );
    for (const folder of folders(nav.flatMap((category) => category.links))) {
      if (folder.route === GUIDES_ROUTE) continue;
      const page = pageByRoute.get(folder.route ?? "");
      const leafRoutes = (link: NavLink): string[] =>
        link.children ? link.children.flatMap(leafRoutes) : [link.route ?? ""];
      expect(page?.cards.map((card) => card.href).sort(), folder.label).toEqual(
        leafRoutes(folder).sort(),
      );
    }
  });

  test("every owner page has its own lowercase address", () => {
    const owners = libraryStaticPaths(REAL_DIRS, GUIDE_DIR).owners;
    expect(new Set(owners).size).toBe(owners.length);
    for (const owner of owners) expect(owner).toBe(owner.toLowerCase());
  });
});
