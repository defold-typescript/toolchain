import type { PageProps } from "waku/router";
import { unstable_notFound } from "waku/router/server";
import { renderGuide } from "../../app/lib/content";
import { MarkdownPage } from "../components/markdown-page";
import { guidePage, guideStaticPaths, guideTitle } from "../lib/site";

export default async function GuideRoute({ slug }: PageProps<"/[slug]">) {
  const page = guidePage(slug);
  if (!page) unstable_notFound();
  return <MarkdownPage title={guideTitle(page)} page={await renderGuide(page)} />;
}

export async function getConfig() {
  return {
    render: "static",
    staticPaths: guideStaticPaths(),
  } as const;
}
