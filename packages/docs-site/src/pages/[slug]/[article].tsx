import type { PageProps } from "waku/router";
import { unstable_notFound } from "waku/router/server";
import { renderGuide } from "../../../app/lib/content";
import { MarkdownPage } from "../../components/markdown-page";
import { guidePage, guideTitle } from "../../lib/site";

export default async function GuideArticleRoute({ slug, article }: PageProps<"/[slug]/[article]">) {
  const page = guidePage(`${slug}/${article}`);
  if (!page || page.position === undefined) unstable_notFound();
  return <MarkdownPage title={guideTitle(page)} page={await renderGuide(page)} />;
}

export { articleRouteConfig as getConfig } from "../../../app/lib/guide-routes";
