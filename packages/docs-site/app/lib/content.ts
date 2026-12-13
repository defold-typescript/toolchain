import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type DocsMarkdown,
  processDocsMarkdown,
} from "@defold-typescript/docs-render/docs-markdown";
import { parseFrontmatter } from "@defold-typescript/docs-render/frontmatter";
import { guideImagePath } from "@defold-typescript/docs-render/guide-files";
import { CHANGELOG_TAG_DATES } from "../generated/changelog-dates";
import { applyChangelogTagDates } from "./changelog-dates";
import type { GuidePage } from "./guide";
import { expandGuideDirectives } from "./guide-directives";
import { listGuidePages } from "./guide-loader";
import { guideSymbolRoutes } from "./guide-symbol-links";

// process.cwd()-relative on purpose: under the Vite/rolldown SSG build the module
// runner does not populate `import.meta.dir`, so an import.meta anchor resolves to
// undefined. The build runs with cwd = packages/docs-site, so the guide sits one
// level up under the docs package.
export const GUIDE_DIR = join(process.cwd(), "../docs/guide");

export function guidePages(): GuidePage[] {
  return listGuidePages(GUIDE_DIR);
}

// The guide README is the site's landing page; its authored h1 names the product
// while the page it renders into is the overview of the docs.
export const INDEX_HEADING = "Overview";

/**
 * Process one guide page exactly as the site does, from an explicit guide
 * directory. Which per-page transforms apply is decided here rather than in the
 * route, so anything checking a rendered page resolves the same ids the reader
 * sees.
 */
export function renderGuidePage(dir: string, page: GuidePage): Promise<DocsMarkdown> {
  let body = expandGuideDirectives(
    parseFrontmatter(readFileSync(join(dir, page.file), "utf8")).body,
  );
  if (page.slug === "changelog") {
    body = applyChangelogTagDates(body, CHANGELOG_TAG_DATES);
  }
  if (page.isIndex) {
    body = body.replace(/^#\s+.+$/m, `# ${INDEX_HEADING}`);
  }
  return processDocsMarkdown(body, {
    routePrefix: "",
    guidePath: page.file,
    readInlineSvg: (src) => readGuideSvg(dir, page.file, src),
    symbolCodeLinks: guideSymbolRoutes(dir),
  });
}

// Only a relative `.svg` under the guide's own `img/` directory is inlined, so a
// page cannot splice arbitrary files from elsewhere on disk into its HTML. The
// `src` resolves from the page's own folder by the rule every guide image
// follows, so a series article reaches the shared `img/` as `../img/`. A `src`
// holding a backslash is refused by that rule before the filesystem is touched,
// since the native `join` below reads `\` as a separator on Windows.
function readGuideSvg(dir: string, pageFile: string, src: string): string | undefined {
  const path = guideImagePath(pageFile, src);
  if (path === undefined || !path.endsWith(".svg")) return undefined;
  const file = join(dir, path);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

export function renderGuide(page: GuidePage): Promise<DocsMarkdown> {
  return renderGuidePage(GUIDE_DIR, page);
}
