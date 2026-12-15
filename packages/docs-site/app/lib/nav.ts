import { isExternalUrl, LIBRARY_DOCS_URL } from "@defold-typescript/docs-render/base";
import { GET_STARTED_SLUGS } from "./get-started";
import type { GuidePage } from "./guide";
import { GUIDE_GROUPS, type GuideGroup } from "./guide-groups";

export interface NavLink {
  label: string;
  labelHtml: string;
  route?: string;
  children?: NavLink[];
  // Combined-only sidebar count pills (pre-rendered HTML), appended after the
  // label; stripped when the nav is rewritten onto an exact-version surface.
  badgeHtml?: string;
  /** A group's one-line description in inline markdown, shown under its heading on the category landing. */
  subtitle?: string;
}

export interface NavCategory {
  id: string;
  label: string;
  route?: string;
  links: NavLink[];
  // Sidebar-only links to pages another category owns. Kept apart from `links`
  // so the pager and the active-tab match never see them.
  shortcuts?: NavLink[];
}

interface CategorySpec {
  id: string;
  label: string;
  /** Landing ("root node") route, making the sidebar header a selectable link. */
  route?: string;
  /** Flat page membership; omitted for `guides`, which nests via GUIDE_GROUPS. */
  slugs?: string[];
  /** Pages listed under the sidebar's Shortcuts header without joining the category. */
  shortcutSlugs?: string[];
}

export interface Namespace {
  label: string;
  route: string;
  // Pre-rendered Combined-only count-pill HTML for this namespace's sidebar leaf.
  badgeHtml?: string;
}

export interface ReferenceGroups {
  globals: Namespace[];
  globalTypes: Namespace[];
  luaStdlib: Namespace[];
  engine: Namespace[];
}

const FALLBACK_CATEGORY_ID = "guides";

/** Where a Guides group's landing page lives: `<this>/<group id>`. */
export const GUIDE_GROUP_ROUTE = "/guides";
/**
 * Where an API group's landing page lives: `<this>/<group id>`. Its own segment
 * keeps a group id from ever meeting a namespace's `/api/<namespace>` route.
 */
export const API_GROUP_ROUTE = "/api/group";

/** The `[group]` route param of each group whose landing page lives under `groupRoute`. */
export function groupIds(nav: NavCategory[], groupRoute: string): string[] {
  const prefix = `${groupRoute}/`;
  return nav.flatMap((category) =>
    category.links.flatMap((link) =>
      link.children && link.route?.startsWith(prefix) ? [link.route.slice(prefix.length)] : [],
    ),
  );
}

/** The group whose landing page is `route`, with the category that holds it. */
export function findGroup(
  nav: NavCategory[],
  route: string,
): { category: NavCategory; group: NavLink } | undefined {
  for (const category of nav) {
    const group = category.links.find((link) => link.children && link.route === route);
    if (group) return { category, group };
  }
  return undefined;
}

const CATEGORY_MAP: CategorySpec[] = [
  {
    id: "get-started",
    label: "Get started",
    route: "/get-started",
    // Same shared list that seeds the /get-started landing (Overview first).
    slugs: [...GET_STARTED_SLUGS],
    shortcutSlugs: ["changelog"],
  },
  {
    id: "guides",
    label: "Guides",
  },
];

export function humanize(slug: string): string {
  return slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderNavLabel(text: string): string {
  return escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
}

function stripBackticks(text: string): string {
  return text.replace(/`/g, "");
}

function toNavLink(label: string, route: string, badgeHtml?: string): NavLink {
  return {
    label: stripBackticks(label),
    labelHtml: renderNavLabel(label),
    route,
    ...(badgeHtml ? { badgeHtml } : {}),
  };
}

// A group's route is its own landing page, which lists its children as cards.
function toNavGroup(label: string, children: NavLink[], subtitle: string, route: string): NavLink {
  return { label, labelHtml: renderNavLabel(label), route, children, subtitle };
}

/** A guide page's sidebar label: its `toc-title`, else its humanized slug, an article's without its series. */
export function pageLabel(page: GuidePage): string {
  if (page.tocTitle) return page.tocTitle;
  if (page.isIndex) return "Overview";
  return humanize(page.slug.slice(page.slug.lastIndexOf("/") + 1));
}

// A series article is never placed on its own: it is a child of its series
// index's link, in number order, wherever that index is placed.
export function seriesArticles(pages: GuidePage[]): Map<string, GuidePage[]> {
  const bySeries = new Map<string, GuidePage[]>();
  for (const page of pages) {
    if (page.series === undefined || page.position === undefined) continue;
    const articles = bySeries.get(page.series) ?? [];
    articles.push(page);
    bySeries.set(page.series, articles);
  }
  for (const articles of bySeries.values()) {
    articles.sort((a, b) => (a.position as number) - (b.position as number));
  }
  return bySeries;
}

function isArticle(page: GuidePage): boolean {
  return page.position !== undefined;
}

export function buildNav(
  pages: GuidePage[],
  reference: ReferenceGroups = {
    globals: [],
    globalTypes: [],
    luaStdlib: [],
    engine: [],
  },
  groups: readonly GuideGroup[] = GUIDE_GROUPS,
): NavCategory[] {
  const placeable = pages.filter((page) => !isArticle(page));
  const bySlug = new Map(placeable.map((page) => [page.slug, page]));
  const articles = seriesArticles(pages);
  const linkFor = (page: GuidePage): NavLink => {
    const link = toNavLink(pageLabel(page), page.route);
    const children =
      page.series === undefined || isArticle(page) ? undefined : articles.get(page.series);
    return children ? { ...link, children: children.map(linkFor) } : link;
  };
  const claimed = new Set<string>();

  const categories: NavCategory[] = CATEGORY_MAP.map((spec) => {
    if (spec.id === "guides") {
      const links = groups.map((group) => {
        const children: NavLink[] = [];
        for (const slug of group.slugs) {
          const page = bySlug.get(slug);
          if (!page) continue;
          claimed.add(slug);
          children.push(linkFor(page));
        }
        return toNavGroup(
          group.label,
          children,
          group.subtitle,
          `${GUIDE_GROUP_ROUTE}/${group.id}`,
        );
      });
      return { id: spec.id, label: spec.label, route: "/guides", links };
    }
    const links: NavLink[] = [];
    for (const slug of spec.slugs ?? []) {
      const page = bySlug.get(slug);
      if (!page) continue;
      claimed.add(slug);
      links.push(linkFor(page));
    }
    const shortcuts = (spec.shortcutSlugs ?? []).flatMap((slug) => {
      const page = bySlug.get(slug);
      return page ? [linkFor(page)] : [];
    });
    return {
      id: spec.id,
      label: spec.label,
      links,
      ...(spec.route ? { route: spec.route } : {}),
      ...(shortcuts.length > 0 ? { shortcuts } : {}),
    };
  });

  const fallback = categories.find((category) => category.id === FALLBACK_CATEGORY_ID);
  if (fallback) {
    for (const page of placeable) {
      if (claimed.has(page.slug)) continue;
      fallback.links.push(linkFor(page));
    }
  }

  const groupSpecs: [string, string, Namespace[], string][] = [
    [
      "globals",
      "Globals",
      reference.globals,
      "Prefixless globals that Defold exposes to every script.",
    ],
    [
      "global-types",
      "Global types",
      reference.globalTypes,
      "Core value types (`Vector3`, `Quaternion`, `Hash`, …) that Defold exposes as ambient globals. Hand-curated from `@defold-typescript/types` rather than generated from the Defold reference documentation.",
    ],
    [
      "lua-standard",
      "Lua Standard",
      reference.luaStdlib,
      "Pure-Lua and LuaJIT surfaces (`base`, `bit`, …). Types are provided by the `lua-types` dependency and are not re-emitted by `@defold-typescript/types`.",
    ],
    [
      "defold",
      "Defold",
      reference.engine,
      "Namespaces emitted by `@defold-typescript/types` from the pinned Defold reference documentation.",
    ],
  ];
  const referenceLinks = groupSpecs
    .filter(([, , namespaces]) => namespaces.length > 0)
    .map(([id, label, namespaces, subtitle]) =>
      toNavGroup(
        label,
        namespaces.map(({ label, route, badgeHtml }) => toNavLink(label, route, badgeHtml)),
        subtitle,
        `${API_GROUP_ROUTE}/${id}`,
      ),
    );
  categories.push({ id: "api", label: "API", route: "/api", links: referenceLinks });

  // Libraries have their own docs site, so this tab leaves this one and has no
  // pages to list.
  categories.push({ id: "libraries", label: "Libraries", route: LIBRARY_DOCS_URL, links: [] });

  return categories;
}

export function activeCategoryId(route: string, nav: NavCategory[]): string | undefined {
  let best: { id: string; length: number } | undefined;
  const consider = (id: string, rawCandidate: string | undefined) => {
    if (!rawCandidate || isExternalUrl(rawCandidate)) return;
    // A rewritten API route carries the active window's `?since=`; `route` is the
    // bare pathname, so the query is dropped before matching.
    const candidate = rawCandidate.split("?")[0] as string;
    const matches = route === candidate || (candidate !== "/" && route.startsWith(`${candidate}/`));
    if (matches && (!best || candidate.length > best.length)) {
      best = { id, length: candidate.length };
    }
  };
  const visit = (id: string, link: NavLink) => {
    consider(id, link.route);
    for (const child of link.children ?? []) visit(id, child);
  };
  for (const category of nav) {
    consider(category.id, category.route);
    for (const link of category.links) visit(category.id, link);
  }
  // Unmatched /api routes (versioned pages and the /api/<version> index have no
  // nav link) still belong to the engine API category.
  if (!best && (route === "/api" || route.startsWith("/api/"))) {
    return nav.find((c) => c.id === "api")?.id;
  }
  return best?.id;
}
