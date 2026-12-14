/**
 * The shot check of the Actual Defold Reference series: each article shows the
 * capture of every shot its proofs take, as the docs site renders the article
 * under a subpath deploy base, and the series image folder holds one PNG per
 * shot and no other. It lives
 * apart from `reference-proofs.ts` so the engine runners, which import that
 * module, never load the renderer.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { withBase } from "@defold-typescript/docs-render/base";
import {
  type DocsMarkdown,
  processDocsMarkdown,
} from "@defold-typescript/docs-render/docs-markdown";
import { parseFrontmatter } from "@defold-typescript/docs-render/frontmatter";
import {
  GUIDE_IMG_DIR,
  guideFiles,
  parseArticleName,
} from "@defold-typescript/docs-render/guide-files";
import { REFERENCE_SERIES, seriesProofs } from "./reference-proofs";

interface HastNode {
  readonly type: string;
  readonly tagName?: string;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly children?: readonly HastNode[];
}

function eachImageSrc(node: HastNode, visit: (src: string) => void): void {
  if (node.type === "element" && node.tagName === "img") {
    const src = node.properties?.src;
    if (typeof src === "string") visit(src);
  }
  for (const child of node.children ?? []) eachImageSrc(child, visit);
}

// A non-root base is what tells a `src` the renderer rewrote from one written root-absolute.
const SUBPATH_BASE = "/docs-base/";

/**
 * The shot names (`<name>.png`) whose capture the docs site shows on the guide
 * page at `file` with Markdown `page`: every rendered `img` whose `src`, any `#`
 * hint dropped, sits in the series image folder. The page renders under a
 * subpath deploy base, so a root-absolute `src` that skips the base is not
 * shown, and neither is an image the site does not render, such as one in an
 * HTML comment or a code fence. The base in effect before the call is restored
 * after it.
 */
export async function renderedShots(file: string, page: string): Promise<string[]> {
  const scope = globalThis as { __DOCS_BASE__?: string };
  const outerBase = scope.__DOCS_BASE__;
  scope.__DOCS_BASE__ = SUBPATH_BASE;
  try {
    const rendered: DocsMarkdown = await processDocsMarkdown(parseFrontmatter(page).body, {
      routePrefix: "",
      guidePath: file,
    });
    const prefix = withBase(`/${GUIDE_IMG_DIR}/${REFERENCE_SERIES}/`);
    const names = new Set<string>();
    eachImageSrc(rendered.hast, (src) => {
      const path = src.split("#")[0] as string;
      if (path.startsWith(prefix) && path.endsWith(".png")) names.add(path.slice(prefix.length));
    });
    return [...names].sort();
  } finally {
    if (outerBase === undefined) delete scope.__DOCS_BASE__;
    else scope.__DOCS_BASE__ = outerBase;
  }
}

/**
 * Every way the series under the guide at `guideDir` breaks its shots, one
 * sorted line each: an article that does not show a shot its proofs take, an
 * article that shows a capture none of its proofs takes, a shot with no PNG in
 * the series image folder, and a PNG there that no shot takes. Empty when every
 * shot holds.
 */
export async function shotFindings(guideDir: string): Promise<string[]> {
  const proofs = seriesProofs(guideDir);
  const findings: string[] = [];
  const shots = new Set<string>();
  for (const file of guideFiles(guideDir)) {
    if (!file.startsWith(`${REFERENCE_SERIES}/`)) continue;
    const article = parseArticleName(file.slice(REFERENCE_SERIES.length + 1));
    if (article === undefined) continue;
    const taken = new Set(
      proofs.flatMap((proof) =>
        proof.article === article.slug && proof.expect === "run" && proof.shot !== undefined
          ? [proof.shot]
          : [],
      ),
    );
    const shown = new Set(await renderedShots(file, readFileSync(join(guideDir, file), "utf8")));
    for (const shot of taken) {
      shots.add(shot);
      if (!shown.has(shot)) findings.push(`${file}: does not show shot ${shot}`);
    }
    for (const shot of shown) {
      if (!taken.has(shot)) findings.push(`${file}: shows ${shot}, which no proof in it takes`);
    }
  }
  const imgDir = join(guideDir, GUIDE_IMG_DIR, REFERENCE_SERIES);
  const folder = `${GUIDE_IMG_DIR}/${REFERENCE_SERIES}`;
  const captures = new Set(
    existsSync(imgDir) ? readdirSync(imgDir).filter((name) => name.endsWith(".png")) : [],
  );
  for (const shot of shots) {
    if (!captures.has(shot)) findings.push(`${shot}: no capture in ${folder}`);
  }
  for (const capture of captures) {
    if (!shots.has(capture)) findings.push(`${capture}: a capture no shot takes`);
  }
  return findings.sort();
}
