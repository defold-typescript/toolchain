import type { PageProps } from "waku/router";
import { unstable_notFound } from "waku/router/server";
import { groupRouteConfig } from "../../../app/lib/group-routes";
import { GUIDE_GROUP_ROUTE, groupIds } from "../../../app/lib/nav";
import { GroupLanding } from "../../components/category-landing";
import { navCategories } from "../../lib/site";

export default function GuideGroupRoute({ group }: PageProps<"/guides/[group]">) {
  if (!groupIds(navCategories(), GUIDE_GROUP_ROUTE).includes(group)) unstable_notFound();
  return <GroupLanding route={`${GUIDE_GROUP_ROUTE}/${group}`} />;
}

export async function getConfig() {
  return groupRouteConfig(navCategories(), GUIDE_GROUP_ROUTE);
}
