import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { guideFiles, guideImagePath, guideRoute } from "./guide-files";

const dirs: string[] = [];

function guideDir(files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "guide-files-"));
  dirs.push(dir);
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), "# Page\n");
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("guideFiles", () => {
  test("lists top-level pages and each series index and articles, in reading order", () => {
    const dir = guideDir([
      "a.md",
      "logo.png",
      "img/x.svg",
      "img/notes.md",
      "s/02-second.md",
      "s/README.md",
      "s/01-first.md",
    ]);
    expect(guideFiles(dir)).toEqual(["a.md", "s/README.md", "s/01-first.md", "s/02-second.md"]);
  });

  test("orders articles by their number, not by their slug", () => {
    const dir = guideDir(["s/README.md", "s/03-mid.md", "s/01-zeta.md", "s/02-alpha.md"]);
    expect(guideFiles(dir)).toEqual([
      "s/README.md",
      "s/01-zeta.md",
      "s/02-alpha.md",
      "s/03-mid.md",
    ]);
  });

  test("ignores dotfiles inside a series folder", () => {
    const dir = guideDir(["s/README.md", "s/01-first.md", "s/.DS_Store"]);
    expect(guideFiles(dir)).toEqual(["s/README.md", "s/01-first.md"]);
  });

  test("a gap in the numbers fails naming the file after it", () => {
    const dir = guideDir(["s/README.md", "s/01-a.md", "s/03-b.md"]);
    expect(() => guideFiles(dir)).toThrow("s/03-b.md");
  });

  test("a series that does not start at 01 fails naming its first article", () => {
    const dir = guideDir(["s/README.md", "s/02-a.md"]);
    expect(() => guideFiles(dir)).toThrow("s/02-a.md");
  });

  test("a repeated number fails naming the second file", () => {
    const dir = guideDir(["s/README.md", "s/01-a.md", "s/01-b.md"]);
    expect(() => guideFiles(dir)).toThrow("s/01-b.md");
  });

  test("a repeated slug fails naming the second file", () => {
    const dir = guideDir(["s/README.md", "s/01-a.md", "s/02-a.md"]);
    expect(() => guideFiles(dir)).toThrow("s/02-a.md");
  });

  test("a file that is neither README.md nor NN-<slug>.md fails naming it", () => {
    for (const stray of ["s/notes.md", "s/1-short.md", "s/01-Upper.md", "s/01-a.txt", "s/x.png"]) {
      const dir = guideDir(["s/README.md", "s/01-a.md", stray]);
      expect(() => guideFiles(dir)).toThrow(stray);
    }
  });

  test("a folder inside a series fails naming it", () => {
    const dir = guideDir(["s/README.md", "s/01-a.md", "s/t/01-x.md"]);
    expect(() => guideFiles(dir)).toThrow("s/t");
  });

  test("a top-level page sharing a series name fails naming both, since both claim one route", () => {
    const dir = guideDir(["s.md", "s/README.md", "s/01-a.md"]);
    expect(() => guideFiles(dir)).toThrow(/s\.md.*s\/README\.md|s\/README\.md.*s\.md/);
  });

  test("a series folder with no README.md fails naming the missing index", () => {
    const dir = guideDir(["s/01-a.md"]);
    expect(() => guideFiles(dir)).toThrow("s/README.md");
  });
});

describe("guideRoute", () => {
  test("maps each guide file shape to the route the site serves it at", () => {
    expect(guideRoute("README.md")).toBe("/");
    expect(guideRoute("a.md")).toBe("/a");
    expect(guideRoute("s/README.md")).toBe("/s");
    expect(guideRoute("s/01-first.md")).toBe("/s/first");
    expect(guideRoute("s/12-two-words.md")).toBe("/s/two-words");
  });

  test("a path that is no guide page has no route", () => {
    for (const path of [
      "s/notes.md",
      "s/t/01-x.md",
      "img/x.md",
      "../a.md",
      "a.txt",
      "img/README.md",
    ]) {
      expect(guideRoute(path)).toBeUndefined();
    }
  });
});

describe("guideImagePath", () => {
  test("resolves a relative src from the page's folder into the guide's img/", () => {
    expect(guideImagePath("a.md", "img/x.svg")).toBe("img/x.svg");
    expect(guideImagePath("a.md", "./img/v/x.png#max-width=300")).toBe("img/v/x.png");
    expect(guideImagePath("s/01-first.md", "../img/x.svg")).toBe("img/x.svg");
    expect(guideImagePath("s/README.md", "../img/../img/x.svg#inline")).toBe("img/x.svg");
  });

  test("a src that is not relative, or lands outside img/, has no guide image path", () => {
    for (const [page, src] of [
      ["a.md", "https://example.com/img/x.png"],
      ["a.md", "data:image/png;base64,AA"],
      ["a.md", "/img/x.svg"],
      ["a.md", "//cdn.test/img/x.svg"],
      ["a.md", "#img/x.svg"],
      ["a.md", "logo.png"],
      ["a.md", "img/"],
      ["a.md", "img/../outside.svg"],
      ["s/01-first.md", "img/x.svg"],
      ["s/01-first.md", "../outside.svg"],
      ["s/01-first.md", "../../img/x.svg"],
      ["s/01-first.md", "../img/../outside.svg"],
      ["a.md", "img/sub\\..\\..\\outside.svg"],
      ["s/01-first.md", "../img/sub\\..\\..\\outside.svg"],
      ["a.md", "img\\x.svg"],
      ["a.md", "img/v\\x.svg"],
    ] as const) {
      expect(guideImagePath(page, src)).toBeUndefined();
    }
  });
});
