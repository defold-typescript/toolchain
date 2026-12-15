import { InlineMarkdown } from "@defold-typescript/docs-render/inline-markdown";
import { Card, Cards } from "fumadocs-ui/components/card";
import type { GuidePage } from "../../app/lib/guide";
import { pageLabel } from "../../app/lib/nav";

/**
 * A series index's articles as cards in reading order, each under its sidebar
 * label with its lead-paragraph summary, as a category landing shows its pages.
 */
export function SeriesCards({ articles }: { articles: GuidePage[] }) {
  if (articles.length === 0) return null;
  return (
    <Cards>
      {articles.map((article) => (
        <Card
          key={article.route}
          title={pageLabel(article)}
          description={article.summary ? <InlineMarkdown source={article.summary} /> : undefined}
          href={article.route}
        />
      ))}
    </Cards>
  );
}
