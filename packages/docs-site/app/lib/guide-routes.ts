import { guidePages } from "./content";
import type { GuidePage } from "./guide";

// The `getConfig` of the two guide page routes, kept here so tests run the
// functions Waku calls: Bun cannot load a route module, which needs the React
// server runtime. Each route re-exports its config, and Waku calls it with no
// argument, so the pages default to the real guide.

/** `[slug]`: every guide page but the site index and the series articles, a series index included. */
export function guideRouteConfig(pages: GuidePage[] = guidePages()) {
  const staticPaths = pages
    .filter((page) => !page.isIndex && page.position === undefined)
    .map((page) => page.slug);
  return { render: "static", staticPaths } as const;
}

/** `[slug]/[article]`: every series article, as its series and its slug with the number dropped. */
export function articleRouteConfig(pages: GuidePage[] = guidePages()) {
  const staticPaths = pages.flatMap((page): [string, string][] =>
    page.series !== undefined && page.position !== undefined
      ? [[page.series, page.slug.slice(page.series.length + 1)]]
      : [],
  );
  return { render: "static", staticPaths } as const;
}
