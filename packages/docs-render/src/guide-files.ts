import { readdirSync } from "node:fs";
import { join, posix } from "node:path";

/** The guide's shared image folder: never a series, and holds no pages. */
export const GUIDE_IMG_DIR = "img";

const SERIES_INDEX = "README.md";
const ARTICLE_RE = /^(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const TOP_LEVEL_PAGE_RE = /^[^/]+\.md$/;

/** A series article's two-digit position and route slug, read off its filename. */
export function parseArticleName(name: string): { position: number; slug: string } | undefined {
  const match = ARTICLE_RE.exec(name);
  if (!match) return undefined;
  return { position: Number(match[1]), slug: match[2] as string };
}

function isHidden(name: string): boolean {
  return name.startsWith(".");
}

function seriesFiles(dir: string, series: string): string[] {
  const entries = readdirSync(join(dir, series), { withFileTypes: true })
    .filter((entry) => !isHidden(entry.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  let hasIndex = false;
  const articles: { file: string; position: number; slug: string }[] = [];
  for (const entry of entries) {
    const file = `${series}/${entry.name}`;
    if (entry.isDirectory()) {
      throw new Error(`guide series ${series} holds a folder, ${file}; a series holds pages only`);
    }
    if (entry.name === SERIES_INDEX) {
      hasIndex = true;
      continue;
    }
    const article = parseArticleName(entry.name);
    if (!article) {
      throw new Error(
        `guide series file ${file} is neither ${SERIES_INDEX} nor an NN-<slug>.md article`,
      );
    }
    articles.push({ file, ...article });
  }
  if (!hasIndex) throw new Error(`guide series ${series} has no index, ${series}/${SERIES_INDEX}`);
  const slugs = new Set<string>();
  for (const [index, article] of articles.entries()) {
    const expected = index + 1;
    if (article.position !== expected) {
      const reason =
        article.position === 0
          ? "is numbered 00; numbers start at 01"
          : article.position < expected
            ? `repeats number ${String(article.position).padStart(2, "0")}`
            : `skips number ${String(expected).padStart(2, "0")}`;
      throw new Error(`guide series article ${article.file} ${reason}`);
    }
    if (slugs.has(article.slug)) {
      throw new Error(`guide series article ${article.file} repeats slug ${article.slug}`);
    }
    slugs.add(article.slug);
  }
  return [`${series}/${SERIES_INDEX}`, ...articles.map((article) => article.file)];
}

/**
 * Every guide page under `dir`, as a forward-slash path relative to it, in
 * reading order: the top-level `.md` pages, and for each folder other than
 * `img/` (a guide series) its `README.md` index followed by its `NN-<slug>.md`
 * articles by number. A series whose numbers skip or repeat, that repeats a
 * slug, lacks its index, or holds any other file or folder fails naming the
 * offending path.
 */
export function guideFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !isHidden(entry.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const pageNames = new Set(
    entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name),
  );
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name === GUIDE_IMG_DIR) continue;
      if (pageNames.has(`${entry.name}.md`)) {
        throw new Error(
          `guide page ${entry.name}.md and series index ${entry.name}/${SERIES_INDEX} both claim /${entry.name}`,
        );
      }
      files.push(...seriesFiles(dir, entry.name));
    } else if (entry.name.endsWith(".md")) {
      files.push(entry.name);
    }
  }
  return files;
}

/**
 * The route the docs site serves a guide file at: `README.md` at `/`, a
 * top-level page at `/<name>`, a series index at `/<series>` and an article at
 * `/<series>/<slug>`, the number dropped. `undefined` for a path no guide page
 * can have.
 */
export function guideRoute(file: string): string | undefined {
  if (file === SERIES_INDEX) return "/";
  if (TOP_LEVEL_PAGE_RE.test(file)) return `/${file.slice(0, -".md".length)}`;
  const parts = file.split("/");
  if (parts.length !== 2) return undefined;
  const [series, name] = parts as [string, string];
  if (series === GUIDE_IMG_DIR || series === "." || series === ".." || isHidden(series)) {
    return undefined;
  }
  if (name === SERIES_INDEX) return `/${series}`;
  const article = parseArticleName(name);
  return article ? `/${series}/${article.slug}` : undefined;
}

/**
 * The guide-relative path (`img/<name>`) an image `src` names when it resolves,
 * from the folder of the page at `guidePath`, into the guide's shared `img/`
 * folder; any `#` hint is ignored. `undefined` for a `src` with a scheme, a
 * root-absolute or fragment-only one, one whose path holds a backslash, and one
 * that lands outside `img/`.
 *
 * The check is POSIX, while `readGuideSvg` opens the result with the native
 * `join`, and Windows reads `\` as a separator, so a backslash could pass the
 * check and open a file outside `img/`.
 */
export function guideImagePath(guidePath: string, src: string): string | undefined {
  const hash = src.indexOf("#");
  const path = hash === -1 ? src : src.slice(0, hash);
  if (path === "" || path.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(path)) return undefined;
  if (path.includes("\\")) return undefined;
  const resolved = posix.normalize(posix.join(posix.dirname(guidePath), path));
  const prefix = `${GUIDE_IMG_DIR}/`;
  return resolved.startsWith(prefix) && resolved.length > prefix.length ? resolved : undefined;
}
