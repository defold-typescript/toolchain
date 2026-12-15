import { API_GROUP_ROUTE, GUIDE_GROUP_ROUTE, groupIds, type NavCategory } from "./nav";

// The `getConfig` of the two group landing routes, `guides/[group]` and
// `api/group/[group]`, kept here so tests run the function Waku calls: Bun
// cannot load a route module, which needs the React server runtime.

/** Every group whose landing page lives under `groupRoute`, by its id. */
export function groupRouteConfig(nav: NavCategory[], groupRoute: string) {
  return { render: "static", staticPaths: groupIds(nav, groupRoute) } as const;
}

/** The route of every group landing page the site builds. */
export function groupRouteSet(nav: NavCategory[]): Set<string> {
  return new Set(
    [GUIDE_GROUP_ROUTE, API_GROUP_ROUTE].flatMap((groupRoute) =>
      groupRouteConfig(nav, groupRoute).staticPaths.map((id) => `${groupRoute}/${id}`),
    ),
  );
}
