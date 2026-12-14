import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseTokenBlock } from "@defold-typescript/docs-render/design-tokens";
import { processDocsMarkdown } from "@defold-typescript/docs-render/docs-markdown";
import { imageMaxWidthStyle } from "@defold-typescript/docs-render/image-style";
import { engineIndexBaseTable } from "@defold-typescript/types";
import type { Element, Nodes as HastNodes } from "hast";
import { toHtml } from "hast-util-to-html";
import { CHANGELOG_TAG_DATES } from "../generated/changelog-dates";
import { applyChangelogTagDates } from "./changelog-dates";
import { renderGuidePage } from "./content";
import { listGuidePages } from "./guide-loader";
import { guideSymbolRoutes } from "./guide-symbol-links";

const GUIDE_DIR = join(import.meta.dir, "../../../docs/guide");
const STYLES = readFileSync(join(import.meta.dir, "../../../docs-render/src/styles.css"), "utf8");
const GUIDE_PAGES = listGuidePages(GUIDE_DIR);

function guidePage(predicate: (file: string) => boolean) {
  const found = GUIDE_PAGES.find((p) => predicate(p.file));
  if (!found) throw new Error("no matching guide page");
  return found;
}

const versionParts = (version: string): number[] =>
  version.replace(/^v/, "").split(".").map(Number);

function newestTag(): string {
  const [newest] = Object.keys(CHANGELOG_TAG_DATES).sort((a, b) => {
    const [x, y] = [versionParts(a), versionParts(b)];
    for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
    return 0;
  });
  if (newest === undefined) throw new Error("no changelog tag dates");
  return newest;
}

describe("renderGuidePage", () => {
  test("the index page is processed with its Overview title", async () => {
    const index = GUIDE_PAGES.find((p) => p.isIndex);
    if (!index) throw new Error("no index guide page");
    const page = await renderGuidePage(GUIDE_DIR, index);
    expect(page.hast.type).toBe("root");
    expect(page.structuredData.headings.length).toBeGreaterThan(0);
    expect(page.toc.find((item) => item.depth === 1)).toEqual({
      title: "Overview",
      url: "#overview",
      depth: 1,
    });
  });

  test("the changelog's headings carry their tag dates", async () => {
    const tag = newestTag();
    const expected = await processDocsMarkdown(
      applyChangelogTagDates(`## ${tag}`, CHANGELOG_TAG_DATES),
      { routePrefix: "" },
    );
    const url = expected.toc[0]?.url ?? "";
    expect(url).toContain(CHANGELOG_TAG_DATES[tag] ?? "no date");
    const changelog = await renderGuidePage(
      GUIDE_DIR,
      guidePage((file) => file === "changelog.md"),
    );
    expect(changelog.toc.map((item) => item.url)).toContain(url);
  });

  test("a guide directive expands before processing", async () => {
    const directive = "<!-- engine-index-base-table -->";
    const page = guidePage((file) =>
      readFileSync(join(GUIDE_DIR, file), "utf8").includes(directive),
    );
    const html = toHtml((await renderGuidePage(GUIDE_DIR, page)).hast);
    const table = toHtml(
      (
        await processDocsMarkdown(engineIndexBaseTable(), {
          routePrefix: "",
          symbolCodeLinks: guideSymbolRoutes(GUIDE_DIR),
        })
      ).hast,
    );
    expect(table).toStartWith("<table");
    expect(html).toContain(table);
    expect(html).not.toContain("engine-index-base-table");
  });
});

const SERIES_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect data-fixture="series-figure"/></svg>';

function seriesGuide(article: string, flatPage = "# A\n"): string {
  const dir = mkdtempSync(join(tmpdir(), "content-series-"));
  seriesDirs.push(dir);
  const files: Record<string, string> = {
    "README.md": "# Home\n",
    "a.md": flatPage,
    "outside.svg": SERIES_SVG,
    "img/x.svg": SERIES_SVG,
    "s/README.md": "# Series\n",
    "s/01-first.md": article,
    "s/02-second.md": "# Second\n",
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

const seriesDirs: string[] = [];
afterAll(() => {
  for (const dir of seriesDirs) rmSync(dir, { recursive: true, force: true });
});

async function renderArticle(article: string): Promise<string> {
  const dir = seriesGuide(article);
  const page = listGuidePages(dir).find((p) => p.route === "/s/first");
  if (!page) throw new Error("no fixture article");
  return toHtml((await renderGuidePage(dir, page)).hast);
}

// Each `img` element in a rendered page, in document order.
function images(node: HastNodes): Element[] {
  const own = node.type === "element" && node.tagName === "img" ? [node] : [];
  return "children" in node ? [...own, ...node.children.flatMap(images)] : own;
}

// A render with the deploy base set the way Vite's `define` sets it for the
// build, cleared afterwards so no other test sees it.
async function underBase<T>(docsBase: string, run: () => Promise<T>): Promise<T> {
  const scope = globalThis as { __DOCS_BASE__?: string };
  scope.__DOCS_BASE__ = docsBase;
  try {
    return await run();
  } finally {
    delete scope.__DOCS_BASE__;
  }
}

async function renderedImages(
  dir: string,
  route: string,
): Promise<{ src: string; style: unknown }[]> {
  const page = listGuidePages(dir).find((p) => p.route === route);
  if (!page) throw new Error(`no fixture page at ${route}`);
  const { hast } = await underBase("/toolchain/", () => renderGuidePage(dir, page));
  return images(hast).map((img) => ({
    src: String(img.properties.src),
    style: img.properties.style,
  }));
}

describe("renderGuidePage images under a deploy base", () => {
  test("a series article's shared image loads from the base on its trailing-slash URL", async () => {
    const dir = seriesGuide("# First\n\n![Board](../img/x.svg#max-width=300)\n");
    const [image, ...rest] = await renderedImages(dir, "/s/first");
    expect(rest).toEqual([]);
    const { pathname } = new URL(image?.src ?? "", "https://docs.test/toolchain/s/first/");
    expect(pathname).toBe("/toolchain/img/x.svg");
    expect(existsSync(join(dir, pathname.slice("/toolchain/".length)))).toBe(true);
    expect(image?.style).toBe(imageMaxWidthStyle("300px"));
  });

  test("a flat page's shared image loads from the base on its trailing-slash URL", async () => {
    const dir = seriesGuide("# First\n", "# A\n\n![Board](img/x.svg)\n");
    const [image, ...rest] = await renderedImages(dir, "/a");
    expect(rest).toEqual([]);
    expect(new URL(image?.src ?? "", "https://docs.test/toolchain/a/").pathname).toBe(
      "/toolchain/img/x.svg",
    );
  });

  test("an external, root-absolute, escaping or non-img/ image keeps its src as written", async () => {
    const written = ["https://example.com/a.png", "/abs.png", "../../x.svg", "../outside.svg"];
    const dir = seriesGuide(
      `# First\n\n${written.map((src) => `![Board](${src})`).join("\n\n")}\n`,
    );
    expect((await renderedImages(dir, "/s/first")).map((image) => image.src)).toEqual(written);
  });

  test("a reference-style shared image loads from the base like a direct one, first definition winning", async () => {
    const dir = seriesGuide(
      [
        "# First",
        "",
        "![Full][Board] ![Collapsed][] ![Shortcut]",
        "",
        "[board]: ../img/x.svg#max-width=300",
        "[collapsed]: ../img/x.svg",
        "[shortcut]: ../img/x.svg",
        "[BOARD]: ../outside.svg",
        "",
      ].join("\n"),
    );
    const rendered = await renderedImages(dir, "/s/first");
    expect(
      rendered.map((image) => new URL(image.src, "https://docs.test/toolchain/s/first/").pathname),
    ).toEqual(["/toolchain/img/x.svg", "/toolchain/img/x.svg", "/toolchain/img/x.svg"]);
    expect(existsSync(join(dir, "img/x.svg"))).toBe(true);
    expect(rendered.map((image) => image.style)).toEqual([
      imageMaxWidthStyle("300px"),
      undefined,
      undefined,
    ]);
  });

  test("a percentage width hint sizes a direct or reference-style shared image and keeps its other fragment parameters as written", async () => {
    const dir = seriesGuide(
      [
        "# First",
        "",
        "![Direct](../img/x.svg#max-width=50%&zo%6Fm=2&label=a%26b) ![Raw][raw] ![Encoded][encoded]",
        "",
        "[raw]: ../img/x.svg#zo%6Fm=2&label=a%26b&max-width=50%",
        "[encoded]: ../img/x.svg#max-width=50%25&zo%6Fm=2&label=a%26b",
        "",
      ].join("\n"),
    );
    const rendered = await renderedImages(dir, "/s/first");
    expect(rendered).toHaveLength(3);
    for (const image of rendered) {
      const url = new URL(image.src, "https://docs.test/toolchain/s/first/");
      expect(url.pathname).toBe("/toolchain/img/x.svg");
      expect(url.hash).toBe("#zo%6Fm=2&label=a%26b");
      expect(image.style).toBe(imageMaxWidthStyle("50%"));
    }
  });

  test("a reference-style external, root-absolute, escaping or non-img/ image keeps its src as written", async () => {
    const written = ["https://example.com/a.png", "/abs.png", "../../x.svg", "../outside.svg"];
    const dir = seriesGuide(
      [
        "# First",
        "",
        written.map((_, index) => `![Board][r${index}]`).join("\n\n"),
        "",
        ...written.map((src, index) => `[r${index}]: ${src}`),
        "",
      ].join("\n"),
    );
    expect((await renderedImages(dir, "/s/first")).map((image) => image.src)).toEqual(written);
  });
});

describe("renderGuidePage on a series article", () => {
  test("inlines an SVG figure from the shared img/ folder above the series", async () => {
    const html = await renderArticle("# First\n\n![Figure](../img/x.svg#inline)\n");
    expect(html).toContain('data-fixture="series-figure"');
  });

  test("never inlines an SVG outside img/, however the path reaches it", async () => {
    for (const src of [
      "../outside.svg",
      "../../x.svg",
      "./x.svg",
      "../img/../outside.svg",
      String.raw`../img/sub\\..\\..\\outside.svg`,
    ]) {
      await expect(renderArticle(`# First\n\n![Figure](${src}#inline)\n`)).rejects.toThrow(
        "no SVG markup",
      );
    }
  });

  test("inlines a reference-style SVG figure, and only from the shared img/ folder", async () => {
    const html = await renderArticle("# First\n\n![Figure][fig]\n\n[fig]: ../img/x.svg#inline\n");
    expect(html).toContain('data-fixture="series-figure"');
    await expect(
      renderArticle("# First\n\n![Figure][fig]\n\n[fig]: ../outside.svg#inline\n"),
    ).rejects.toThrow("no SVG markup");
  });

  test("a percentage width sizes a reference-style inline figure, and only from the shared img/ folder", async () => {
    const html = await renderArticle(
      "# First\n\n![Figure][fig]\n\n[fig]: ../img/x.svg#inline&max-width=50%\n",
    );
    expect(html).toContain('data-fixture="series-figure"');
    expect(html).toContain(`style="${imageMaxWidthStyle("50%")}"`);
    await expect(
      renderArticle("# First\n\n![Figure][fig]\n\n[fig]: ../outside.svg#inline&max-width=50%\n"),
    ).rejects.toThrow("no SVG markup");
  });

  test("resolves the article's links from its own folder", async () => {
    const html = await renderArticle(
      "# First\n\n[n](./02-second.md#second) [i](./README.md) [a](../a.md)\n",
    );
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "/s/second#second",
      "/s",
      "/a",
    ]);
  });
});

function tokensDeclaredUnder(selector: string): Map<string, string> {
  const tokens = new Map<string, string>();
  const escaped = selector.replace(/[[\]"]/g, "\\$&");
  for (const block of STYLES.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "g"))) {
    for (const [name, value] of parseTokenBlock(block[1] ?? "")) tokens.set(name, value);
  }
  return tokens;
}

const page = GUIDE_PAGES.find((p) => p.slug === "vectors-tutorial");
if (!page) throw new Error("guide page vectors-tutorial not found");
const source = readFileSync(join(GUIDE_DIR, page.file), "utf8");
const html = toHtml((await renderGuidePage(GUIDE_DIR, page)).hast);
const figures = [
  ...html.matchAll(/<figure\b[^>]*data-slot="svg-figure"[^>]*>([\s\S]*?)<\/figure>/g),
].map((m) => m[1] ?? "");

describe("vectors-tutorial inline figures", () => {
  test("inlines every .svg#inline reference as a figure", () => {
    const references = source.match(/\]\([^)\s]+\.svg#inline[^)]*\)/g) ?? [];
    expect(references.length).toBeGreaterThan(0);
    expect(figures.length).toBe(references.length);
  });

  test("has no duplicate id on the page", () => {
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(duplicates).toEqual([]);
  });

  test("figures carry no export fonts and no literal colours", () => {
    for (const figure of figures) {
      expect(figure).not.toContain("DejaVu");
      expect(figure).not.toContain("rgb(");
      const withoutFallbacks = figure.replace(/var\(--fig-[a-z-]+, #[0-9a-fA-F]{3,8}\)/g, "");
      expect(withoutFallbacks).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });

  test("every --fig-* token a figure uses has a light value and, unless it aliases a theme token, a dark one", () => {
    const used = new Set(
      figures.flatMap((f) => [...f.matchAll(/var\((--fig-[a-z-]+)/g)].map((m) => m[1])),
    );
    expect(used.size).toBeGreaterThan(0);
    const light = tokensDeclaredUnder(":root");
    const dark = tokensDeclaredUnder('[data-theme="dark"]');
    const followsTheme = (name: string) => light.get(name)?.startsWith("var(--color-") ?? false;
    const missing = [...used].filter(
      (name) => !name || !light.has(name) || !(dark.has(name) || followsTheme(name)),
    );
    expect(missing).toEqual([]);
  });
});
