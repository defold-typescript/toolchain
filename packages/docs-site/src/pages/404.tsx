import { NotFoundPage } from "@defold-typescript/docs-render/not-found";
import { SITE_NAME } from "../lib/site";

// Waku writes this route to `404.html`, which GitHub Pages serves for any
// address the site has no page at.
export default function NotFound() {
  return (
    <NotFoundPage
      siteName={SITE_NAME}
      links={[
        {
          title: "Get started",
          description: "Install the toolchain and set up your first project.",
          href: "/get-started",
        },
        {
          title: "Guides",
          description: "Learn defold-typescript in order, from core concepts to the sharp edges.",
          href: "/guides",
        },
        {
          title: "API",
          description: "Every Defold namespace, typed for TypeScript.",
          href: "/api",
        },
        {
          title: "Search",
          description: "Find a page, function or type by name.",
          href: "/search",
        },
      ]}
    />
  );
}

export async function getConfig() {
  return { render: "static" } as const;
}
