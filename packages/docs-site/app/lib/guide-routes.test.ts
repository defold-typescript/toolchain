import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { listGuidePages } from "./guide-loader";
import { articleRouteConfig, guideRouteConfig } from "./guide-routes";

const FIXTURE_DIR = join(import.meta.dir, "__fixtures__/guide-links-series");
const GUIDE_DIR = join(import.meta.dir, "../../../docs/guide");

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
