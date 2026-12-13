import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { listGuidePages } from "./guide-loader";

const dirs: string[] = [];

function guideDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "guide-loader-"));
  dirs.push(dir);
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("listGuidePages over a guide series", () => {
  const files = {
    "README.md": "# Home\n",
    "a.md": "# A\n",
    "img/x.svg": "<svg/>",
    "s/README.md": "# The series\n\nWhat the series covers.\n",
    "s/01-first.md": "---\ntoc-title: Opening\n---\n# First article\n",
    "s/02-second.md": "# Second article\n",
  };

  test("serves the index at /<series> and each article at /<series>/<slug>, in order", () => {
    const pages = listGuidePages(guideDir(files));
    expect(pages.map((p) => [p.file, p.slug, p.route])).toEqual([
      ["README.md", "", "/"],
      ["a.md", "a", "/a"],
      ["s/README.md", "s", "/s"],
      ["s/01-first.md", "s/first", "/s/first"],
      ["s/02-second.md", "s/second", "/s/second"],
    ]);
  });

  test("marks series pages with their series and each article with its position", () => {
    const pages = listGuidePages(guideDir(files));
    const byRoute = new Map(pages.map((p) => [p.route, p]));
    expect(byRoute.get("/a")?.series).toBeUndefined();
    expect(byRoute.get("/a")?.position).toBeUndefined();
    expect(byRoute.get("/s")?.series).toBe("s");
    expect(byRoute.get("/s")?.position).toBeUndefined();
    expect(byRoute.get("/s")?.isIndex).toBe(false);
    expect(byRoute.get("/s/first")?.series).toBe("s");
    expect(byRoute.get("/s/first")?.position).toBe(1);
    expect(byRoute.get("/s/second")?.position).toBe(2);
  });

  test("reads an article's frontmatter and body like any other page", () => {
    const pages = listGuidePages(guideDir(files));
    const first = pages.find((p) => p.route === "/s/first");
    expect(first?.tocTitle).toBe("Opening");
    expect(first?.title).toBe("First article");
    expect(pages.find((p) => p.route === "/s")?.summary).toBe("What the series covers.");
  });

  test("a malformed series fails the load naming the file", () => {
    const dir = guideDir({ ...files, "s/04-fourth.md": "# Fourth\n" });
    expect(() => listGuidePages(dir)).toThrow("s/04-fourth.md");
  });
});
