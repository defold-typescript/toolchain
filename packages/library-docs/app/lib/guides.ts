import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type DocsMarkdown,
  processDocsMarkdown,
} from "@defold-typescript/docs-render/docs-markdown";
import { deriveGuideMeta } from "@defold-typescript/docs-render/guide-meta";

export interface Guide {
  slug: string;
  route: string;
  title: string;
  /** The lead paragraph's first sentence, as inline Markdown: the guide's card text. */
  summary?: string;
  markdown: string;
}

export function guides(dir: string = join(process.cwd(), "guides")): Guide[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => {
      const markdown = readFileSync(join(dir, file), "utf8");
      const title = /^#\s+(.+?)\s*$/m.exec(markdown)?.[1];
      if (title === undefined) throw new Error(`guide ${file} has no # heading`);
      const slug = file.replace(/\.md$/, "");
      const { summary } = deriveGuideMeta(markdown);
      return { slug, route: `/guides/${slug}`, title, ...(summary ? { summary } : {}), markdown };
    });
}

// Our own text, so unlike a library page it skips `escapeUpstreamText`.
export function processGuide(guide: Guide): Promise<DocsMarkdown> {
  return processDocsMarkdown(guide.markdown, { routePrefix: "/guides" });
}
