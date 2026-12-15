import type { PageProps } from "waku/router";
import { unstable_notFound } from "waku/router/server";
import {
  libraryFolderPages,
  libraryStaticPaths,
  renderLibraryListingPage,
} from "../../../../../app/lib/library-routes";
import { ApiMarkdownPage } from "../../../../components/api-markdown-page";
import { FolderLanding } from "../../../../components/folder-landing";
import { LibraryCards } from "../../../../components/library-cards";

// A repo's own page. A library that ships no `.script_api` gets what it ships
// and how a project uses it, in place of an API reference; a repo with several
// typed modules is a sidebar folder, and gets a card per module.
export default async function LibraryRepoRoute(
  params: PageProps<"/libraries/[host]/[owner]/[repo]">,
) {
  const page = await renderLibraryListingPage(params);
  if (page) return <ApiMarkdownPage {...page} />;
  const route = `/libraries/${params.host}/${params.owner}/${params.repo}`;
  const folder = libraryFolderPages().repos.find((candidate) => candidate.route === route);
  if (!folder) unstable_notFound();
  return (
    <FolderLanding
      title={folder.title}
      headingHtml={folder.headingHtml}
      lead="Each module this library ships, with its own API page."
    >
      <LibraryCards cards={folder.cards} />
    </FolderLanding>
  );
}

export async function getConfig() {
  const { listings, repos } = libraryStaticPaths();
  return { render: "static", staticPaths: [...listings, ...repos] } as const;
}
