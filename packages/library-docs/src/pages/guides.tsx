import { InlineMarkdown } from "@defold-typescript/docs-render/inline-markdown";
import { Card, Cards } from "fumadocs-ui/components/card";
import { guides } from "../../app/lib/guides";
import { FolderLanding } from "../components/folder-landing";

export default function GuidesLanding() {
  return (
    <FolderLanding
      title="Guides"
      headingHtml="Guides"
      lead="How the library types on this site are written and kept up to date."
    >
      <Cards>
        {guides().map((guide) => (
          <Card
            key={guide.route}
            title={guide.title}
            description={guide.summary ? <InlineMarkdown source={guide.summary} /> : undefined}
            href={guide.route}
          />
        ))}
      </Cards>
    </FolderLanding>
  );
}

export async function getConfig() {
  return { render: "static" } as const;
}
