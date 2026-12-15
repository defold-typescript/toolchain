import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "@defold-typescript/docs-render/frontmatter";
import {
  guideFiles,
  guideRoute,
  parseArticleName,
} from "@defold-typescript/docs-render/guide-files";
import { deriveGuideMeta } from "@defold-typescript/docs-render/guide-meta";
import type { GuidePage } from "./guide";

// Where a guide file sits in the guide: the site index, a top-level page, or a
// series index or article. The route is the one `guideRoute` gives, so the
// loader and the Markdown link rewrite cannot disagree on where a page lives.
function placement(
  file: string,
): Pick<GuidePage, "slug" | "route" | "isIndex" | "series" | "position"> {
  const route = guideRoute(file);
  if (route === undefined) throw new Error(`guide file ${file} has no route`);
  const isIndex = route === "/";
  const placed: ReturnType<typeof placement> = { slug: route.slice(1), route, isIndex };
  const slash = file.indexOf("/");
  if (slash !== -1) {
    placed.series = file.slice(0, slash);
    const article = parseArticleName(file.slice(slash + 1));
    if (article) placed.position = article.position;
  }
  return placed;
}

/** Every guide page under `dir`, in the order `guideFiles` reads them. */
export function listGuidePages(dir: string): GuidePage[] {
  return guideFiles(dir).map((file) => {
    const { data, body } = parseFrontmatter(readFileSync(join(dir, file), "utf8"));
    const raw = data["toc-title"];
    const page: GuidePage = {
      file,
      ...placement(file),
      includeInLlmsFull: data["llms-full"] !== "false",
    };
    if (typeof raw === "string" && raw.length > 0) page.tocTitle = raw;
    const agentEntry = Number(data["agent-entry"]);
    if (!Number.isNaN(agentEntry)) page.agentEntry = agentEntry;
    const meta = deriveGuideMeta(body);
    if (meta.title) page.title = meta.title;
    if (meta.summary) page.summary = meta.summary;
    return page;
  });
}
