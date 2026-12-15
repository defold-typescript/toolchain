import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { listGuidePages } from "./guide-loader";

const GUIDE_DIR = join(import.meta.dir, "../../../../packages/docs/guide");

describe("listGuidePages", () => {
  // A plain recursive read, not the series rules: any `.md` the loader skips,
  // at any depth outside the shared `img/`, is a page no reader can reach.
  test("returns a page for every .md under docs/guide outside img/", () => {
    const pages = new Set(listGuidePages(GUIDE_DIR).map((page) => page.file));
    const mdFiles = readdirSync(GUIDE_DIR, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".md") && !file.startsWith("img/"));
    expect(mdFiles.length).toBeGreaterThan(0);
    expect(mdFiles.filter((file) => !pages.has(file))).toEqual([]);
    expect(pages.size).toBe(mdFiles.length);
  });

  test("derives a route slug from the filename", () => {
    const pages = listGuidePages(GUIDE_DIR);
    const gettingStarted = pages.find((p) => p.file === "getting-started.md");
    expect(gettingStarted?.slug).toBe("getting-started");
    expect(gettingStarted?.route).toBe("/getting-started");
  });

  test("maps README.md to the site index route", () => {
    const pages = listGuidePages(GUIDE_DIR);
    const index = pages.find((p) => p.file === "README.md");
    expect(index?.route).toBe("/");
    expect(index?.isIndex).toBe(true);
  });

  test("flags `llms-full: false` pages, defaults the rest to included", () => {
    const pages = listGuidePages(GUIDE_DIR);
    const tutorial = pages.find((p) => p.file === "tetris-tutorial.md");
    const gettingStarted = pages.find((p) => p.file === "getting-started.md");
    expect(tutorial?.includeInLlmsFull).toBe(false);
    expect(gettingStarted?.includeInLlmsFull).toBe(true);
  });

  test("populates title from the body H1 and a non-empty summary from the lead paragraph", () => {
    const pages = listGuidePages(GUIDE_DIR);
    const page = pages.find((p) => p.file === "typescript-vs-lua.md");
    expect(page?.title).toBe("TypeScript vs Lua");
    expect(page?.summary?.length).toBeGreaterThan(0);
    expect(page?.summary).toContain("translation cheat sheet");
  });

  test("reads `agent-entry` as a number for a flagged page, undefined otherwise", () => {
    const pages = listGuidePages(GUIDE_DIR);
    const flagged = pages.find((p) => p.file === "agent-runbooks.md");
    const unflagged = pages.find((p) => p.file === "build.md");
    expect(flagged?.agentEntry).toBe(0);
    expect(unflagged?.agentEntry).toBeUndefined();
  });
});
