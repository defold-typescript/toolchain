import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { guideRoute } from "@defold-typescript/docs-render/guide-files";
import { SERIES_GROUPS } from "./__fixtures__/guide-series";
import { GUIDE_GROUPS, groupGuidePages } from "./guide-groups";
import { listGuidePages } from "./guide-loader";

const GUIDE_DIR = join(import.meta.dir, "../../../../packages/docs/guide");

describe("GUIDE_GROUPS", () => {
  test("declares the learning-ordered groups with labels and subtitles, Tutorials first", () => {
    expect(GUIDE_GROUPS.map((g) => g.id)).toEqual([
      "tutorial",
      "typescript",
      "core-concepts",
      "cli",
      "toolchain-workflow",
      "project-configuration",
      "migration",
      "releases",
    ]);
    expect(GUIDE_GROUPS.map((g) => g.label)).toEqual([
      "Tutorials",
      "TypeScript",
      "Core concepts",
      "CLI",
      "Toolchain & workflow",
      "Project configuration",
      "Migration",
      "Releases",
    ]);
    for (const group of GUIDE_GROUPS) {
      expect(group.subtitle.length).toBeGreaterThan(0);
      expect(group.slugs.length).toBeGreaterThan(0);
    }
  });

  // Requirement: the TypeScript-language pages live under their own "TypeScript"
  // category, separate from the Defold-runtime "Core concepts". Pinned so the
  // grouping cannot silently drift back.
  test("groups the TypeScript-language pages under the TypeScript category", () => {
    const ts = GUIDE_GROUPS.find((g) => g.id === "typescript");
    expect(ts).toBeDefined();
    expect(ts?.label).toBe("TypeScript");
    for (const slug of ["typescript-vs-lua", "typescript-gotchas"]) {
      expect(ts?.slugs).toContain(slug);
    }
    // and they are not left behind in Core concepts
    const core = GUIDE_GROUPS.find((g) => g.id === "core-concepts");
    expect(core?.slugs).not.toContain("typescript-vs-lua");
    expect(core?.slugs).not.toContain("typescript-gotchas");
  });
});

describe("groupGuidePages", () => {
  const pages = listGuidePages(GUIDE_DIR);

  test("returns every group, each resolving its slugs to real pages in order", () => {
    const groups = groupGuidePages(pages);
    expect(groups.map((g) => g.id)).toEqual(GUIDE_GROUPS.map((g) => g.id));
    for (const group of groups) {
      const spec = GUIDE_GROUPS.find((g) => g.id === group.id);
      expect(spec).toBeDefined();
      // every declared slug resolves — no missing page silently dropped
      expect(group.pages.map((p) => p.slug)).toEqual(spec?.slugs ?? []);
    }
  });

  test("skips a group slug that has no matching page instead of emitting undefined", () => {
    const groups = groupGuidePages(pages.filter((p) => p.slug !== "debugging"));
    const toolchain = groups.find((g) => g.id === "toolchain-workflow");
    expect(toolchain?.pages.every((p) => p !== undefined)).toBe(true);
    expect(toolchain?.pages.map((p) => p.slug)).not.toContain("debugging");
  });
});

// Each `###` subsection of an Overview's `## Guides` section, with the slug of
// the guide page each `- [label](./<path>)` line opens with, read through the
// route rule the loader and the link rewrite share: `./after.md#top` is
// `after`, a series index `./s/README.md` is `s`. A line opening with any other
// link, or none, lists no page; a `./` target that is no guide page fails
// naming its line.
function overviewGroups(readme: string): { label: string; slugs: string[] }[] {
  const section = readme.split(/^## Guides$/m)[1]?.split(/^## /m)[0] ?? "";
  return section
    .split(/^### /m)
    .slice(1)
    .map((block) => {
      const [heading = "", ...lines] = block.split("\n");
      const slugs = lines.flatMap((line) => {
        const target = /^- \[[^\]]+\]\(\.\/([^)\s#]+)(?:#[^)\s]*)?\)/.exec(line)?.[1];
        if (target === undefined) return [];
        const route = guideRoute(target);
        if (route === undefined || route === "/") {
          throw new Error(`Overview line links no guide page: ${line}`);
        }
        return [route.slice(1)];
      });
      return { label: heading.trim(), slugs };
    });
}

const labelsAndSlugs = (groups: { label: string; slugs: string[] }[]) =>
  groups.map(({ label, slugs }) => ({ label, slugs }));

describe("the Overview reader", () => {
  const overview = (lines: string[]) =>
    ["# Home", "", "## Guides", "", "### Tutorials", "", ...lines, "", "## After", ""].join("\n");

  test("reads a series index link as its series slug, beside a page link", () => {
    const groups = overviewGroups(
      overview(["- [S](./s/README.md) — index", "- [After](./after.md#top)"]),
    );
    expect(groups).toEqual([{ label: "Tutorials", slugs: ["s", "after"] }]);
    expect(groups).toEqual(labelsAndSlugs(SERIES_GROUPS));
  });

  test("an Overview that omits the series does not match the groups", () => {
    const groups = overviewGroups(overview(["- [After](./after.md#top)"]));
    expect(groups).toEqual([{ label: "Tutorials", slugs: ["after"] }]);
    expect(groups).not.toEqual(labelsAndSlugs(SERIES_GROUPS));
  });

  test("skips a line opening with no guide link, and fails on a guide link to no page", () => {
    expect(overviewGroups(overview(["- See [x](https://example.com).", "Prose."]))).toEqual([
      { label: "Tutorials", slugs: [] },
    ]);
    expect(() => overviewGroups(overview(["- [N](./s/notes.md)"]))).toThrow(
      "Overview line links no guide page: - [N](./s/notes.md)",
    );
  });
});

describe("Overview page Guides section", () => {
  // The Overview (docs/guide/README.md) is authored markdown, so its Guides
  // subsections can drift from GUIDE_GROUPS. This pins them: the `## Guides`
  // section's `###` headings equal the group labels in order, and each lists
  // exactly its group's pages, series indexes included, so a page can't be
  // filed under the wrong category (or dropped) without failing here.
  const groups = overviewGroups(readFileSync(join(GUIDE_DIR, "README.md"), "utf8"));

  test("its ### subheadings mirror the GUIDE_GROUPS labels, in order", () => {
    expect(groups.map((group) => group.label)).toEqual(GUIDE_GROUPS.map((g) => g.label));
  });

  test("each ### subsection lists exactly its group's pages, in order", () => {
    expect(groups).toEqual(labelsAndSlugs(GUIDE_GROUPS));
  });
});
