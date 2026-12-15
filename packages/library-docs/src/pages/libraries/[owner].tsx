import type { PageProps } from "waku/router";
import { unstable_notFound } from "waku/router/server";
import { libraryFolderPages, libraryStaticPaths } from "../../../app/lib/library-routes";
import { ownerFolderRoute } from "../../../app/lib/nav";
import { FolderLanding } from "../../components/folder-landing";
import { LibraryCards } from "../../components/library-cards";

// The page an owner's sidebar folder opens: a card per library the owner publishes.
export default function OwnerLanding({ owner }: PageProps<"/libraries/[owner]">) {
  const folder = libraryFolderPages().owners.find(
    (candidate) => candidate.route === ownerFolderRoute(owner),
  );
  if (!folder) unstable_notFound();
  return (
    <FolderLanding
      title={folder.title}
      headingHtml={folder.headingHtml}
      {...(folder.note ? { note: folder.note } : {})}
      lead={`Every library by ${folder.title} on this site.`}
    >
      <LibraryCards cards={folder.cards} />
    </FolderLanding>
  );
}

export async function getConfig() {
  return { render: "static", staticPaths: libraryStaticPaths().owners } as const;
}
