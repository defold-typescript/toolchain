import type { PageProps } from "waku/router";
import { unstable_notFound } from "waku/router/server";
import { renderGuide } from "../../../app/lib/content";
import { MarkdownPage } from "../../components/markdown-page";
import { articleStaticPaths, guidePage, guideTitle } from "../../lib/site";

export default async function GuideArticleRoute({ slug, article }: PageProps<"/[slug]/[article]">) {
  const page = guidePage(`${slug}/${article}`);
  if (!page || page.position === undefined) unstable_notFound();
  return <MarkdownPage title={guideTitle(page)} page={await renderGuide(page)} />;
}

export async function getConfig() {
  return {
    render: "static",
    staticPaths: articleStaticPaths().map(({ slug, article }) => [slug, article]),
  } as const;
}
