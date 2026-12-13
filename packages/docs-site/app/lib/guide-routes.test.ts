import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listGuidePages } from "./guide-loader";
import { articleRouteConfig, guideRouteConfig } from "./guide-routes";

const FIXTURE_DIR = join(import.meta.dir, "__fixtures__/guide-links-series");
const GUIDE_DIR = join(import.meta.dir, "../../../docs/guide");
const RUNNER = join(import.meta.dir, "__fixtures__/print-guide-route-configs.ts");

describe("guide route configs", () => {
  const pages = listGuidePages(FIXTURE_DIR);

  test("the single-segment route builds the series index and every page but the site index and the articles", () => {
    const config = guideRouteConfig(pages);
    expect({ ...config, staticPaths: [...config.staticPaths].sort() }).toEqual({
      render: "static",
      staticPaths: ["s", "top"],
    });
  });

  test("the article route builds every article under its series, its number dropped", () => {
    const config = articleRouteConfig(pages);
    expect({
      ...config,
      staticPaths: [...config.staticPaths].sort((a, b) => a.join("/").localeCompare(b.join("/"))),
    }).toEqual({
      render: "static",
      staticPaths: [
        ["s", "first"],
        ["s", "second"],
      ],
    });
  });

  test("with no argument, as Waku calls them, the configs read the guide beside the working directory", () => {
    const root = mkdtempSync(join(tmpdir(), "guide-routes-"));
    try {
      cpSync(FIXTURE_DIR, join(root, "docs/guide"), { recursive: true });
      mkdirSync(join(root, "docs-site"));
      const child = Bun.spawnSync([process.execPath, RUNNER], {
        cwd: join(root, "docs-site"),
        timeout: 30_000,
      });
      if (child.exitCode !== 0) {
        throw new Error(`route config runner exited ${child.exitCode}: ${child.stderr}`);
      }
      const { guide, article } = JSON.parse(child.stdout.toString()) as {
        guide: { render: string; staticPaths: string[] };
        article: { render: string; staticPaths: [string, string][] };
      };
      expect({ ...guide, staticPaths: [...guide.staticPaths].sort() }).toEqual({
        render: "static",
        staticPaths: ["s", "top"],
      });
      expect({
        ...article,
        staticPaths: [...article.staticPaths].sort((a, b) =>
          a.join("/").localeCompare(b.join("/")),
        ),
      }).toEqual({
        render: "static",
        staticPaths: [
          ["s", "first"],
          ["s", "second"],
        ],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 45_000);

  test("over the real guide, the two configs build every page but the site index exactly once", () => {
    const real = listGuidePages(GUIDE_DIR);
    const routes = [
      ...guideRouteConfig(real).staticPaths.map((slug) => `/${slug}`),
      ...articleRouteConfig(real).staticPaths.map((segments) => `/${segments.join("/")}`),
    ];
    expect(routes.sort()).toEqual(
      real
        .filter((page) => !page.isIndex)
        .map((page) => page.route)
        .sort(),
    );
  });
});
