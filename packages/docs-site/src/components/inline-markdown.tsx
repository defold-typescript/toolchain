import { renderCardSummary } from "../../app/lib/card-summary";

// Inline markdown from the repo's own guide sources, rendered with links
// flattened so it can sit inside a card's own link.
export function InlineMarkdown({ source }: { source: string }) {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: rendered from the repo's own guide markdown
  return <span dangerouslySetInnerHTML={{ __html: renderCardSummary(source) }} />;
}
