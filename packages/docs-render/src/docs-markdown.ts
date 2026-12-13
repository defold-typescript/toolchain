import { posix } from "node:path";
import { transformerMetaHighlight } from "@shikijs/transformers";
import {
  rehypeCode,
  rehypeCodeDefaultOptions,
  remarkGfm,
  remarkHeading,
  remarkStructure,
  remarkStructureDefaultOptions,
  type StructuredData,
} from "fumadocs-core/mdx-plugins";
import type { TOCItemType } from "fumadocs-core/toc";
import type { Root } from "hast";
import type { Nodes as MdastNodes, Root as MdastRoot, RootContent } from "mdast";
import rehypeRaw from "rehype-raw";
import { remark } from "remark";
import remarkRehype from "remark-rehype";
import type { ShikiTransformer } from "shiki";
import type { PluggableList } from "unified";
import { VFile } from "vfile";
import {
  rehypeApiLinks,
  rehypeApiSignatures,
  rehypeUpstreamMarkers,
  remarkSafeLinks,
} from "./api-plugins";
import { guideRoute } from "./guide-files";
import {
  rehypeGuideComponents,
  remarkCodeMeta,
  remarkCodeTabs,
  remarkGuideAlerts,
  remarkGuideImages,
  remarkGuideMore,
  remarkPlatformBadges,
  remarkSymbolCodeLinks,
  remarkTableBalance,
} from "./guide-plugins";
import { ALERT_TYPES, fenceLanguage } from "./guide-syntax";
import type { SearchRecord } from "./search-route";
import type { SignatureSymbolTarget } from "./signature-brand-links";

/** A page run through the docs pipeline, ready to render. */
export interface RenderedPage {
  hast: Root;
  toc: TOCItemType[];
}

/** A Markdown page run through the docs pipeline, ready to render and to index. */
export interface DocsMarkdown extends RenderedPage {
  structuredData: StructuredData;
}

/** How `processDocsMarkdown` resolves a page's links, figures and code spans. */
export interface DocsMarkdownOptions {
  /** The route a relative `.md` link's slug sits under. */
  routePrefix: string;
  /**
   * The page's path inside the guide (`a.md`, `<series>/01-<slug>.md`). Given,
   * a relative `.md` link resolves from the page's folder to the route
   * `guideRoute` serves that file at; absent, a link names a sibling by its
   * file name alone.
   */
  guidePath?: string | undefined;
  /** The SVG markup an `![caption](….svg#inline)` figure inlines, by its `src`. */
  readInlineSvg?: ((src: string) => string | undefined) | undefined;
  /** Symbol key -> root-absolute `/api` route an inline code span naming it links to. */
  symbolCodeLinks?: ReadonlyMap<string, string> | undefined;
}

// A relative `.md` link (`./other.md#anchor`) names a sibling page, which the
// site serves at `<routePrefix>/<name>`, and `README.md` names the site root.
// With the page's guide path, the link instead resolves from the page's folder,
// so a series article reaches its siblings, its index and the pages above it; a
// path that is no guide page is left as written.
// The route stays root-absolute without the deploy base: the link component that
// renders it adds the base itself.
function guideHref(url: string, routePrefix: string, guidePath: string | undefined): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("/") || url.startsWith("#")) return url;
  const hash = url.indexOf("#");
  const path = hash === -1 ? url : url.slice(0, hash);
  if (!path.endsWith(".md")) return url;
  const fragment = hash === -1 ? "" : url.slice(hash);
  if (guidePath !== undefined) {
    const route = guideRoute(posix.join(posix.dirname(guidePath), path));
    if (route === undefined) return url;
    return `${route === "/" ? "/" : `${routePrefix}${route}`}${fragment}`;
  }
  const name = path.replace(/.*\//, "").replace(/\.md$/, "");
  return `${name === "README" ? "/" : `${routePrefix}/${name}`}${fragment}`;
}

function remarkGuideLinks(options: { routePrefix: string; guidePath?: string | undefined }) {
  const walk = (node: MdastNodes): void => {
    if (node.type === "link" || node.type === "definition") {
      node.url = guideHref(node.url, options.routePrefix, options.guidePath);
    }
    if ("children" in node) for (const child of node.children) walk(child);
  };
  return (tree: MdastRoot): void => walk(tree);
}

const STRUCTURE_TYPES = remarkStructureDefaultOptions.types.filter((type) => type !== "blockquote");

// The plugins every docs page runs, from its Markdown tree to the hast
// `MarkdownBody` renders. A page's own rehype plugins (`page`) run after the
// shared ones and before the upstream `<` is put back, which runs last.
function docsChain(opts: DocsMarkdownOptions, page: PluggableList = []): PluggableList {
  return [
    remarkGfm,
    remarkSafeLinks,
    [remarkGuideLinks, { routePrefix: opts.routePrefix, guidePath: opts.guidePath }],
    [remarkHeading, { customId: false }],
    [remarkStructure, { types: STRUCTURE_TYPES }],
    remarkGuideAlerts,
    remarkGuideMore,
    remarkCodeTabs,
    remarkCodeMeta,
    [remarkGuideImages, { readInlineSvg: opts.readInlineSvg, guidePath: opts.guidePath }],
    remarkPlatformBadges,
    [remarkSymbolCodeLinks, opts.symbolCodeLinks],
    remarkTableBalance,
    [remarkRehype, { allowDangerousHtml: true }],
    rehypeRaw,
    [
      rehypeCode,
      {
        themes: { light: "github-light", dark: "github-dark" },
        transformers: [
          ...(rehypeCodeDefaultOptions.transformers ?? []),
          transformerMetaHighlight(),
          {
            name: "guide-code-language",
            pre(node) {
              const { lang } = this.options;
              if (fenceLanguage(lang)) node.properties["data-code-language"] = lang;
            },
          } satisfies ShikiTransformer,
        ],
      },
    ],
    rehypeGuideComponents,
    ...page,
    rehypeUpstreamMarkers,
  ];
}

/**
 * Markdown to hast, with the page's table of contents and its structured search
 * data. Heading ids are the ones github.com gives the same `.md`, so a link
 * written against the file on GitHub lands on the same heading here.
 *
 * The guide syntax plugins run after `remarkHeading` and `remarkStructure`, so
 * the toc and the search data read the authored text: `remarkStructure` slices
 * the source rather than reading the tree, so no plugin order would keep a
 * marker out of the search data. A blockquote is not collected whole, so the
 * search data takes its paragraphs and tables but never its fences' code and
 * info strings. Raw HTML in the page is parsed into elements.
 */
export async function processDocsMarkdown(
  markdown: string,
  opts: DocsMarkdownOptions,
): Promise<DocsMarkdown> {
  const processor = remark().use(docsChain(opts));
  const file = new VFile(markdown);
  const hast = (await processor.run(processor.parse(file), file)) as unknown as Root;
  return {
    hast,
    toc: file.data.toc ?? [],
    structuredData: file.data.structuredData ?? { headings: [], contents: [] },
  };
}

const fragmentParser = remark().use(remarkGfm).freeze();

/**
 * Markdown parsed as the docs pipeline parses it, for a fragment of a page built
 * as a tree. It lives here rather than beside the API node builders because the
 * browser loads those through the symbol index, and the parser must stay out of
 * that bundle.
 */
export function parseMarkdownFragment(markdown: string): RootContent[] {
  return fragmentParser.parse(markdown).children;
}

/** How `processApiTree` resolves a page's links, figures, code spans and signature tokens. */
export interface ApiTreeOptions extends Partial<DocsMarkdownOptions> {
  /** A signature or type token -> the route, or the route and heading text, it links to. */
  signatureSymbolLinks?: ReadonlyMap<string, SignatureSymbolTarget> | undefined;
}

/**
 * An API page built as an mdast tree, run through the docs pipeline and then the
 * API plugins, which color its signatures. Its search records come from its
 * symbols rather than its text, so the chain skips `remarkStructure`.
 */
export async function processApiTree(
  tree: MdastRoot,
  opts: ApiTreeOptions = {},
): Promise<RenderedPage> {
  const chain = docsChain({ ...opts, routePrefix: opts.routePrefix ?? "" }, [
    rehypeApiSignatures,
    [rehypeApiLinks, { signatureSymbolLinks: opts.signatureSymbolLinks }],
  ]).filter((entry) => (Array.isArray(entry) ? entry[0] : entry) !== remarkStructure);
  const processor = remark().use(chain);
  const file = new VFile();
  const hast = (await processor.run(tree, file)) as unknown as Root;
  return { hast, toc: file.data.toc ?? [] };
}

/** The page outline: the page title is the page's own heading, so it stays out. */
export function pageToc(toc: TOCItemType[]): TOCItemType[] {
  return toc.filter((item) => item.depth >= 2 && item.depth <= 4);
}

// A blockquote's alert or disclosure marker, once its `>` is gone.
const BLOCK_MARKER = new RegExp(`^\\[!(?:${[...ALERT_TYPES, "more"].join("|")})\\][ \\t]*`, "gim");

// A code span, which keeps its text, or a raw HTML tag or comment, which renders
// no text of its own.
const CODE_SPAN_OR_HTML =
  /(`+)[\s\S]*?(?<!`)\1(?!`)|<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g;

// Structured data is Markdown with its links and images already reduced to their
// text. The inline marks left in it would show in a hit's passage, so they go;
// an underscore inside a word stays, keeping `snake_case` names searchable.
// `remarkStructure` slices the authored source, so raw HTML (an `<a id>` anchor)
// arrives as its tags and goes too.
function plainText(markdown: string): string {
  return markdown
    .replace(CODE_SPAN_OR_HTML, (match) => (match.startsWith("`") ? match : " "))
    .replace(/`+/g, "")
    .replace(/[*~]+/g, "")
    .replace(/(?<![A-Za-z0-9])_+|_+(?![A-Za-z0-9])/g, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(BLOCK_MARKER, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A page record holding the text before the first section, titled by the page's
 * `h1`, then one record per section at `<route>#<heading id>`, so a hit opens the
 * section holding its words.
 */
export function docsSearchRecords(route: string, page: DocsMarkdown): SearchRecord[] {
  const titleId = page.toc.find((item) => item.depth === 1)?.url.slice(1);
  const { headings, contents } = page.structuredData;
  const textUnder = (ids: (string | undefined)[]): string =>
    contents
      .filter((entry) => ids.includes(entry.heading))
      .map((entry) => plainText(entry.content))
      .filter((text) => text !== "")
      .join(" ");
  const titleHeading = headings.find((heading) => heading.id === titleId);
  return [
    {
      route,
      title: titleHeading ? plainText(titleHeading.content) : route.replace(/.*\//, ""),
      text: textUnder([undefined, titleId]),
    },
    ...headings
      .filter((heading) => heading.id !== titleId)
      .map((heading) => ({
        route: `${route}#${heading.id}`,
        title: plainText(heading.content),
        text: textUnder([heading.id]),
      })),
  ];
}
