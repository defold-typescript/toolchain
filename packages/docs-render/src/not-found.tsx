import { Card, Cards } from "fumadocs-ui/components/card";
import { DocsBody, DocsPage } from "fumadocs-ui/layouts/docs/page";
import type { ReactNode } from "react";

/** A place to pick up from on the not-found page. */
export interface NotFoundLink {
  title: string;
  description: string;
  href: string;
}

/** The not-found page's heading, its reassurance, and the places to pick up from. */
export function NotFoundBody({ links }: { links: readonly NotFoundLink[] }): ReactNode {
  return (
    <>
      <h1>Not Found</h1>
      <p>
        Looks like this page took a wrong turn. The link may be out of date, or the address may have
        a small typo. No worries: everything on the site is in the menu, and these are good places
        to pick up from.
      </p>
      <Cards>
        {links.map((link) => (
          <Card
            key={link.href}
            title={link.title}
            description={link.description}
            href={link.href}
          />
        ))}
      </Cards>
    </>
  );
}

/**
 * What a site shows at an address it has no page for. It renders inside the
 * site's own layout, so the sidebar, search and section tabs stay in reach.
 */
export function NotFoundPage({
  siteName,
  links,
}: {
  siteName: string;
  links: readonly NotFoundLink[];
}): ReactNode {
  return (
    <DocsPage>
      <title>{`Not Found | ${siteName}`}</title>
      <meta name="robots" content="noindex" />
      <DocsBody>
        <NotFoundBody links={links} />
      </DocsBody>
    </DocsPage>
  );
}
