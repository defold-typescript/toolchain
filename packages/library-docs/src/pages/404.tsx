import { NotFoundPage } from "@defold-typescript/docs-render/not-found";
import { TOOLCHAIN_DOCS_URL } from "../../app/lib/toolchain-links";
import { SITE_NAME } from "../lib/site";

// Waku writes this route to `404.html`, which GitHub Pages serves for any
// address the site has no page at.
export default function NotFound() {
  return (
    <NotFoundPage
      siteName={SITE_NAME}
      links={[
        {
          title: "Libraries",
          description: "Every Defold library typed for TypeScript, with its API.",
          href: "/",
        },
        {
          title: "Search",
          description: "Find a library, function or type by name.",
          href: "/search",
        },
        {
          title: "Toolchain docs",
          description: "Set up defold-typescript, follow the guides, and browse the Defold API.",
          href: TOOLCHAIN_DOCS_URL,
        },
      ]}
    />
  );
}

export async function getConfig() {
  return { render: "static" } as const;
}
