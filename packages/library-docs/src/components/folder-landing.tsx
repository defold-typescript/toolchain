import { DocsBody, DocsPage } from "fumadocs-ui/layouts/docs/page";
import type { ReactNode } from "react";
import { SITE_NAME } from "../lib/site";

/**
 * The page a sidebar folder opens: its heading, a line on what it holds, and a
 * card per page inside it.
 */
export function FolderLanding({
  title,
  headingHtml,
  note,
  lead,
  children,
}: {
  title: string;
  headingHtml: string;
  note?: string;
  lead: ReactNode;
  children: ReactNode;
}): ReactNode {
  return (
    <DocsPage toc={[]}>
      <title>{`${title} | ${SITE_NAME}`}</title>
      <DocsBody>
        <h1>
          {/* biome-ignore lint/security/noDangerouslySetInnerHtml: built from the repo's own library data, escaped */}
          <span dangerouslySetInnerHTML={{ __html: headingHtml }} />
          {note ? <span className="font-normal text-text-faint"> {note}</span> : null}
        </h1>
        <p>{lead}</p>
        {children}
      </DocsBody>
    </DocsPage>
  );
}
