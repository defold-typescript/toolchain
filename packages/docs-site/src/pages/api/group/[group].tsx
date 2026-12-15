import type { PageProps } from "waku/router";
import { unstable_notFound } from "waku/router/server";
import { groupRouteConfig } from "../../../../app/lib/group-routes";
import { API_GROUP_ROUTE, groupIds } from "../../../../app/lib/nav";
import { GroupLanding } from "../../../components/category-landing";
import { navCategories } from "../../../lib/site";

export default function ApiGroupRoute({ group }: PageProps<"/api/group/[group]">) {
  if (!groupIds(navCategories(), API_GROUP_ROUTE).includes(group)) unstable_notFound();
  return <GroupLanding route={`${API_GROUP_ROUTE}/${group}`} />;
}

export async function getConfig() {
  return groupRouteConfig(navCategories(), API_GROUP_ROUTE);
}
