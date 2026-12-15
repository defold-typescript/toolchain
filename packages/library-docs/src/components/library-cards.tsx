import { Card, Cards } from "fumadocs-ui/components/card";
import type { ReactNode } from "react";
import type { LibraryIndexCard } from "../../app/lib/library-routes";

/** Library cards, each titled with its styled path in the code face. */
export function LibraryCards({ cards }: { cards: readonly LibraryIndexCard[] }): ReactNode {
  return (
    <Cards>
      {cards.map((card) => (
        <Card
          key={card.href}
          title={
            // biome-ignore lint/security/noDangerouslySetInnerHtml: built from the repo's own library data, escaped
            <span dangerouslySetInnerHTML={{ __html: card.titleHtml }} />
          }
          description={card.description}
          href={card.href}
          data-mono=""
        />
      ))}
    </Cards>
  );
}
